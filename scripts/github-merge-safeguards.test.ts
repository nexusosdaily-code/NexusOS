import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error Standalone Node read-only utility has no declaration file.
import { checkSafeguards, publishedJobNames, protectionDrift, readProtection, main } from "./check-github-merge-safeguards.mjs";

const source = readFileSync(".github/workflows/p2p-wave-vault.yml", "utf8");
// Independent snapshot of the documented live configuration, not generated from YAML.
const names = [
  "Types and isolated release build",
  "Disposable PostgreSQL and native browser safeguards",
];
const protection = () => ({
  required_status_checks: {
    strict: true, contexts: [...names],
    checks: names.map(context => ({ context, app_id: 15368 })),
  },
  enforce_admins: { enabled: false },
});

describe("merge safeguard drift (offline, no database)", () => {
  it("compares the real workflow names with independently recorded requirements", () => {
    expect(publishedJobNames(source)).toEqual(names);
    expect(protectionDrift(publishedJobNames(source), protection())).toEqual([]);
  });

  it.each(names)("detects a renamed workflow job: %s", name => {
    const errors = protectionDrift(publishedJobNames(source.replace(name, `${name} renamed`)), protection());
    expect(errors).toContain(`Missing required workflow check: ${name} renamed`);
    expect(errors).toContain(`Required context has no workflow job (possibly renamed): ${name}`);
  });

  it.each(names)("detects a removed requirement: %s", name => {
    const live = protection();
    live.required_status_checks.contexts = names.filter(context => context !== name);
    live.required_status_checks.checks = live.required_status_checks.checks.filter(check => check.context !== name);
    expect(protectionDrift(names, live)).toContain(`Missing required workflow check: ${name}`);
  });

  it.each([null, -1, 42, undefined, "15368"])("rejects unbound/wrong producing app %s", appId => {
    const live = protection();
    (live.required_status_checks.checks[1] as any).app_id = appId;
    expect(protectionDrift(names, live).join("\n")).toContain("expected GitHub Actions app 15368");
  });

  it("does not accept the legacy contexts list as proof of app binding", () => {
    const live = protection();
    live.required_status_checks.checks = [];
    expect(protectionDrift(names, live)).toHaveLength(2);
  });

  it("requires strict checks and preserves the administrator override", () => {
    const live = protection();
    live.enforce_admins.enabled = true;
    live.required_status_checks.strict = false;
    expect(protectionDrift(names, live).join("\n")).toMatch(/Strict status checks[\s\S]*Administrator override/);
  });

  it.each([null, {}, { required_status_checks: null }, {
    required_status_checks: { contexts: names },
  }])("fails explicitly for missing/malformed protection: %j", live => {
    expect(() => protectionDrift(names, live)).toThrow("NOT VERIFIED");
  });

  it("parses YAML names, falls back to job IDs and ignores step names", () => {
    expect(publishedJobNames("jobs:\n  build:\n    name: 'Quoted: job'\n    steps:\n      - name: not a check\n  fallback:\n    runs-on: ubuntu-latest\n")).toEqual(["Quoted: job", "fallback"]);
  });

  it.each([
    "jobs: {}", "jobs: [build]", "jobs:\n  a:\n    name: '${{ matrix.name }}'",
    "jobs:\n  a:\n    strategy:\n      matrix: {os: [linux]}",
    "jobs:\n  a:\n    uses: owner/repo/.github/workflows/test.yml@main",
    "jobs:\n  a: {name: same}\n  b: {name: same}",
    "jobs:\n  a: {}\n  a: {}",
  ])("fails closed for ambiguous or unsupported workflow names", yaml => {
    expect(() => publishedJobNames(yaml)).toThrow();
  });
});

describe("live branch-protection transport", () => {
  it("performs only one GET and compares the actual API response", () => {
    const execute = vi.fn(() => JSON.stringify(protection()));
    expect(checkSafeguards({ source, execute })).toContain("PASS:");
    expect(execute).toHaveBeenCalledExactlyOnceWith("gh", [
      "api", "--hostname", "github.com", "--method", "GET",
      "-H", "Accept: application/vnd.github+json",
      "-H", "X-GitHub-Api-Version: 2022-11-28",
      "repos/nexusosdaily-code/NexusOS/branches/main/protection",
    ], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
  });

  it("fails when live protection disagrees, not just when the local fixture disagrees", () => {
    const live = protection();
    live.required_status_checks.checks[0].app_id = 42;
    expect(() => checkSafeguards({ source, execute: () => JSON.stringify(live) })).toThrow("Wrong producing app");
  });

  it.each([401, 403, 404, 429, 500])("reports HTTP %s as unavailable, never success", status => {
    const execute = () => { throw Object.assign(new Error("sensitive detail"), { stderr: `gh: denied (HTTP ${status})` }); };
    expect(() => readProtection("owner/repo", "main", execute)).toThrow(`HTTP ${status}`);
    expect(() => checkSafeguards({ source, execute })).toThrow("NOT VERIFIED");
    expect(() => readProtection("owner/repo", "main", execute)).not.toThrow("sensitive detail");
  });

  it("handles missing CLI, network failure and invalid JSON explicitly", () => {
    expect(() => readProtection("o/r", "main", () => { throw { code: "ENOENT" }; })).toThrow("not installed");
    expect(() => readProtection("o/r", "main", () => { throw new Error(); })).toThrow("NOT VERIFIED");
    expect(() => readProtection("o/r", "main", () => "not JSON")).toThrow("invalid protection JSON");
  });

  it("encodes branch names and rejects invalid repositories without making requests", () => {
    const execute = vi.fn(() => JSON.stringify(protection()));
    checkSafeguards({ repo: "owner/repo", branch: "release/next", source, execute });
    expect(execute.mock.calls[0][1].at(-1)).toContain("release%2Fnext/protection");
    execute.mockClear();
    expect(() => checkSafeguards({ repo: "../escape", source, execute })).toThrow("Expected --repo");
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns nonzero for command usage errors", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(main(["--unknown"])).toBe(1);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("Usage:"));
    } finally {
      log.mockRestore();
    }
  });
});
