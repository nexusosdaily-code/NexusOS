import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
// @ts-expect-error Standalone Node CI utility has no declaration file.
import { publicRegistryLock } from "./prepare-public-ci-lock.mjs";

const workflow = readFileSync(".github/workflows/p2p-wave-vault.yml", "utf8");
const script = resolve("scripts/summarize-safeguards.mjs");

describe("pull-request safeguard boundaries", () => {
  it("pins every action to a full upstream commit with a readable release version", () => {
    const actions = [...workflow.matchAll(/^\s*(?:-\s+)?uses:\s*(.+)$/gm)]
      .map(match => match[1].trim());
    expect(actions).toHaveLength(7);
    for (const action of actions) {
      expect(action).toMatch(/^actions\/(?:checkout|setup-node|upload-artifact)@[a-f0-9]{40} # v\d+\.\d+\.\d+$/);
    }
    for (const [action, count] of [
      ["checkout", 2], ["setup-node", 2], ["upload-artifact", 3],
    ] as const) {
      const refs = actions.filter(ref => ref.startsWith(`actions/${action}@`));
      expect(refs).toHaveLength(count);
      expect(new Set(refs).size).toBe(1);
    }
    expect(workflow).toContain("docs/github-safeguards.md#updating-action-pins");
  });

  it("uses unprivileged PRs, bounded jobs and a read-only checkout without secrets", () => {
    expect(workflow).toContain("  pull_request:");
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).toContain("permissions:\n  contents: read");
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(2);
    expect(workflow.match(/timeout-minutes: \d+/g)).toHaveLength(2);
    expect(workflow).toContain("cancel-in-progress: true");
    expect(workflow).toContain('WNSP_PUBLISH_BUILD: "1"');
    expect(workflow).toContain("127.0.0.1:1/forbidden");
    expect(workflow).not.toMatch(/secrets\.|id-token:|npm run (?:start|dev|db:push)/);
  });

  it("runs the heavy build only once and installs the isolated fixture prerequisites", () => {
    expect(workflow.match(/run: npm run build\n/g)).toHaveLength(1);
    expect(workflow).toContain("run: npm run check:types");
    expect(workflow).not.toMatch(/run:.*(?:test:all|test:client|check:release-wave-vault)/);
    expect(workflow).toContain("--config vitest.p2p-security.config.ts");
    expect(workflow).toContain("run: npm run test:browser-wave-vault");
    const manifest = JSON.parse(readFileSync("package.json", "utf8"));
    expect(manifest.scripts["test:browser-wave-vault"])
      .toBe("node_modules/.bin/node scripts/test-wave-vault-browsers.mjs");
    const runner = readFileSync("scripts/test-wave-vault-browsers.mjs", "utf8");
    expect(runner).toContain('"--config", "vitest.wave-vault-security.config.ts"');
    expect(runner).toContain("verifyWaveVaultBrowserReport(JSON.parse(readFileSync(reportPath");
    expect(workflow).toContain("run: npm run test:browser-live-video");
    expect(workflow).toContain("postgresql-16");
    expect(workflow).toContain("/usr/lib/postgresql/16/bin");
    expect(workflow).toContain("install --with-deps chromium firefox webkit");
    expect(workflow).toContain("WNSP_TEST_CHROMIUM_PATH");
    expect(workflow).toContain("if: ${{ always() }}");
    expect(workflow.match(/run: corepack enable && pnpm install --frozen-lockfile\n/g)).toHaveLength(2);
  });

  it("requires separate Firefox and WebKit locked-package checks after the matching install", () => {
    const config = parse(workflow);
    const job = config.jobs.safeguards;
    expect(job["runs-on"]).toBe("ubuntu-24.04");
    const steps = job.steps;
    const install = steps.findIndex((step: any) =>
      step.run === "node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit");
    expect(install).toBeGreaterThanOrEqual(0);
    for (const engine of ["firefox", "webkit"]) {
      const matches = steps.filter((step: any) =>
        step.run === `npm run test:browser-locked-packages -- ${engine}`);
      expect(matches).toHaveLength(1);
      const step = matches[0];
      expect(steps.indexOf(step)).toBeGreaterThan(install);
      expect(step.if).toBe("${{ !cancelled() }}");
      for (const scope of [config, job, steps[install], step]) {
        expect(scope["continue-on-error"]).toBeUndefined();
        expect(scope.env ?? {}).not.toHaveProperty("PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS");
      }
    }
  });

  it.each(["chromium", "firefox", "webkit"])(
    "requires independent, fatal %s native service-worker controls after the matching install",
    engine => {
      const config = parse(workflow);
      const job = config.jobs.safeguards;
      expect(job["runs-on"]).toBe("ubuntu-24.04");
      const steps = job.steps;
      const install = steps.findIndex((step: any) =>
        step.run === "node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit");
      expect(install).toBeGreaterThanOrEqual(0);
      const matches = steps.filter((step: any) =>
        step.run === `npm run test:browser-locked-service-workers -- ${engine}`);
      expect(matches).toHaveLength(1);
      const step = matches[0];
      expect(step.name.toLowerCase()).toContain(engine);
      expect(steps.indexOf(step)).toBeGreaterThan(install);
      // Unlike the default success() condition, this still reports later
      // engines when an earlier control fails, without making failure optional.
      expect(step.if).toBe("${{ !cancelled() }}");
      for (const scope of [config, job, steps[install], step]) {
        expect(scope["continue-on-error"]).toBeUndefined();
        expect(scope.env ?? {}).not.toHaveProperty("PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS");
      }
    },
  );

  it("requires the complete collection matrix on Linux and retains failure screenshots", () => {
    const config = parse(workflow);
    const job = config.jobs.safeguards;
    expect(job["runs-on"]).toBe("ubuntu-24.04");
    expect(job["continue-on-error"]).toBeUndefined();
    const steps = job.steps;
    const install = steps.findIndex((step: any) =>
      step.run === "node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit");
    const collection = steps.findIndex((step: any) =>
      step.run === "npm run test:browser-collections");
    expect(install).toBeGreaterThanOrEqual(0);
    expect(collection).toBeGreaterThan(install);
    expect(steps[collection].if).toBe("${{ !cancelled() }}");
    expect(steps[collection]["continue-on-error"]).toBeUndefined();
    for (const scope of [config, job, steps[collection]]) {
      expect(scope.env ?? {}).not.toHaveProperty("PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS");
    }
    const upload = steps.findIndex((step: any) =>
      step.with?.path === "generated-artifacts/collections/");
    expect(upload).toBeGreaterThan(collection);
    expect(steps[upload].uses).toMatch(/^actions\/upload-artifact@[a-f0-9]{40}$/);
    expect(steps[upload].if).toBe("${{ failure() }}");
    expect(steps[upload].with).toMatchObject({
      name: "collection-browser-screenshots",
      "if-no-files-found": "warn",
      "retention-days": 7,
    });
  });
});

describe("public runner registry portability", () => {
  it("changes only known proxy prefixes, preserving all locked package metadata", () => {
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
    const converted = publicRegistryLock(lock);
    expect(converted).not.toBe(lock);
    for (const [key, value] of Object.entries(converted.packages) as [string, any][]) {
      const original = lock.packages[key];
      expect({ ...value, resolved: original.resolved }).toEqual(original);
      if (value.resolved) expect(new URL(value.resolved).origin).toBe("https://registry.npmjs.org");
    }
    expect(publicRegistryLock(converted)).toEqual(converted);
    expect(Object.keys(converted)).toEqual(Object.keys(lock));
  });

  it("refuses unknown hosts, credentials, unexpected paths and missing integrity", () => {
    for (const resolved of [
      "https://evil.invalid/npm/pkg/-/pkg-1.0.0.tgz",
      "http://package-firewall.replit.local/unexpected/pkg.tgz",
      "http://secret@package-firewall.replit.local/npm/pkg.tgz",
      "http://package-firewall.replit.local/npm/pkg.tgz?token=secret",
    ]) {
      expect(() => publicRegistryLock({ lockfileVersion: 3, packages: {
        pkg: { version: "1.0.0", integrity: "sha512-fixture", resolved },
      } })).toThrow();
    }
    expect(() => publicRegistryLock({ lockfileVersion: 3, packages: {
      pkg: { version: "1.0.0", resolved: "http://package-firewall.replit.local/npm/pkg.tgz" },
    } })).toThrow();
  });
});

describe("safeguard results summary", () => {
  const workerReport = JSON.parse(readFileSync("scripts/fixtures/dependency-workers-passed.json", "utf8"));
  function run(reports: Record<string, unknown>, workers: unknown = workerReport) {
    const cwd = mkdtempSync(join(tmpdir(), "safeguard-summary-"));
    try {
      mkdirSync(join(cwd, "generated-artifacts/ci"), { recursive: true });
      for (const [suite, report] of Object.entries(reports)) {
        writeFileSync(join(cwd, `generated-artifacts/ci/${suite}.json`), JSON.stringify(report));
      }
      if (workers !== null) {
        writeFileSync(join(cwd, "generated-artifacts/ci/dependency-workers.json"), JSON.stringify(workers));
      }
      const summaryPath = join(cwd, "summary.md");
      const result = spawnSync(process.execPath, [script], {
        cwd, encoding: "utf8",
        env: { GITHUB_STEP_SUMMARY: summaryPath, WNSP_CHECKED_HEAD: workerReport.checkedHead },
      });
      return { ...result, summary: readFileSync(summaryPath, "utf8") };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
  const report = (statuses: string[], success = true) => ({
    success, testResults: [{ assertionResults: statuses.map(status => ({
      status, fullName: `${status} engine <test>`,
    })) }],
  });

  it("reports unavailable engines as skipped, not passed", () => {
    const good = report(["passed"]);
    const result = run({ p2p: good, "wave-vault": report(["passed", "pending", "skipped"]), "live-video": good });
    expect(result.status).toBe(0);
    expect(result.summary).toContain("| wave-vault | 1 | 0 | 2 |");
    expect(result.summary).toContain("SKIPPED/NOT VERIFIED: wave-vault:");
    expect(result.summary).not.toContain("<test>");
  });

  it("fails when a fixture report is absent rather than silently passing", () => {
    const result = run({ p2p: report(["passed"]) });
    expect(result.status).toBe(1);
    expect(result.summary).toContain("| wave-vault | — | Report unavailable | NOT VERIFIED |");
  });

  it("fails for test failures, suite-level failures, and empty reports", () => {
    const good = report(["passed"]);
    for (const bad of [report(["failed"], false), report(["passed"], false), report([])]) {
      expect(run({ p2p: bad, "wave-vault": good, "live-video": good }).status).toBe(1);
    }
  });

  it("fails with green Vitest suites if worker evidence is absent or failed", () => {
    const good = report(["passed"]);
    for (const workers of [null, { ...workerReport, exitCode: 1 }]) {
      const result = run({ p2p: good, "wave-vault": good, "live-video": good }, workers);
      expect(result.status).toBe(1);
      expect(result.summary).toContain("## Hosted dependency-worker safeguards");
      expect(result.summary).toContain("NOT VERIFIED");
    }
  });

  it("keeps a successful hosted worker matrix separate from Vitest totals", () => {
    const good = report(["passed"]);
    const result = run({ p2p: good, "wave-vault": good, "live-video": good });
    expect(result.status).toBe(0);
    expect(result.summary).toContain(`Checked head: \`${workerReport.checkedHead}\``);
    expect(result.summary).toContain("106/106 APIs; 2008 cases; 4016");
    expect(result.summary).toContain("Hosted dependency-worker result: **PASSED**");
    expect(result.summary).toContain("| p2p | 1 | 0 | 0 |");
  });
});
