import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

export const workflowPath = ".github/workflows/p2p-wave-vault.yml";
export const actionsAppId = 15368;

// Fail closed if a future workflow needs matrix/reusable-workflow expansion:
// these names cannot be inferred safely without consulting published check runs.
export function publishedJobNames(source) {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length) throw new Error(`Invalid workflow YAML: ${document.errors[0].message}`);
  const workflow = document.toJS({ maxAliasCount: 100 });
  const jobs = workflow?.jobs;
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs) || !Object.keys(jobs).length) {
    throw new Error("Workflow has no jobs; safeguards are NOT VERIFIED.");
  }
  const names = Object.entries(jobs).map(([id, job]) => {
    const name = job?.name ?? id;
    if (typeof name !== "string" || !name.trim() || name.includes("${{") ||
        job?.strategy?.matrix || job?.uses) {
      throw new Error(`Job ${id} has a dynamic, matrix or reusable-workflow name; published checks are NOT VERIFIED.`);
    }
    return name;
  });
  if (new Set(names).size !== names.length) throw new Error("Workflow publishes duplicate job names.");
  return names;
}

export function protectionDrift(names, protection) {
  const errors = [];
  const status = protection?.required_status_checks;
  if (!Array.isArray(status?.checks) || !Array.isArray(status?.contexts) ||
      !status.checks.every(check => typeof check?.context === "string") ||
      !status.contexts.every(context => typeof context === "string")) {
    throw new Error("Branch protection required checks are missing or malformed; safeguards are NOT VERIFIED.");
  }
  for (const name of names) {
    const bindings = status.checks.filter(check => check.context === name);
    if (!status.contexts.includes(name) || !bindings.length) {
      errors.push(`Missing required workflow check: ${name}`);
    }
    if (bindings.some(check => check.app_id !== actionsAppId)) {
      errors.push(`Wrong producing app for ${name}: expected GitHub Actions app ${actionsAppId}.`);
    }
  }
  for (const context of new Set([...status.contexts, ...status.checks.map(check => check.context)])) {
    if (!names.includes(context)) errors.push(`Required context has no workflow job (possibly renamed): ${context}`);
  }
  if (status.strict !== true) errors.push("Strict status checks must require branches to be up to date.");
  if (protection?.enforce_admins?.enabled !== false) {
    errors.push("Administrator override is not preserved (enforce_admins.enabled must be false).");
  }
  return errors;
}

export function readProtection(repo, branch, execute = execFileSync) {
  const endpoint = `repos/${repo}/branches/${encodeURIComponent(branch)}/protection`;
  let output;
  try {
    output = execute("gh", [
      "api", "--hostname", "github.com", "--method", "GET",
      "-H", "Accept: application/vnd.github+json",
      "-H", "X-GitHub-Api-Version: 2022-11-28", endpoint,
    ], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const status = String(error.stderr ?? "").match(/HTTP (\d{3})/)?.[1];
    const reason = status === "401" || status === "403"
      ? `HTTP ${status}: authentication/permission denied (or API rate limit); repository Administration: read access is needed`
      : status === "404"
        ? "HTTP 404: branch protection is absent or inaccessible to this credential"
        : error.code === "ENOENT"
          ? "GitHub CLI (gh) is not installed"
          : status ? `GitHub API returned HTTP ${status}` : "GitHub CLI failed or timed out; check authentication and network access";
    // Never echo arbitrary CLI output, which may contain sensitive details.
    throw new Error(`${repo}:${branch}: ${reason}. Safeguards are NOT VERIFIED; no protections were changed.`);
  }
  try {
    return JSON.parse(output);
  } catch {
    throw new Error("GitHub returned invalid protection JSON; safeguards are NOT VERIFIED.");
  }
}

export function checkSafeguards({ repo = "nexusosdaily-code/NexusOS", branch = "main",
  source = readFileSync(new URL(`../${workflowPath}`, import.meta.url), "utf8"),
  execute = execFileSync } = {}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(repo) ||
      !branch || /[\x00-\x1f]/.test(branch)) {
    throw new Error("Expected --repo OWNER/REPO and a nonempty --branch.");
  }
  const names = publishedJobNames(source);
  const errors = protectionDrift(names, readProtection(repo, branch, execute));
  if (errors.length) throw new Error(`Merge safeguard drift for ${repo}:${branch}:\n- ${errors.join("\n- ")}\nNo protections were changed.`);
  return `PASS: ${repo}:${branch}: ${names.length} workflow checks required from GitHub Actions app ${actionsAppId}; strict checks on; administrator override preserved. Read-only inspection.`;
}

export function main(args = process.argv.slice(2)) {
  try {
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!["--repo", "--branch"].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith("--")) {
        throw new Error("Usage: npm run check:github-merge-safeguards -- [--repo OWNER/REPO] [--branch main]");
      }
      options[args[i].slice(2)] = args[i + 1];
    }
    console.log(checkSafeguards(options));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
