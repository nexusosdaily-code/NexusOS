import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-expect-error Standalone Node summary utility.
import { summarizeDependencyWorkers } from "./summarize-dependency-workers.mjs";
// @ts-expect-error Exact fixture surface used to detect summary expectation drift.
import { programs, completeCases } from "./collection-complete-cases.mjs";

const fixture = JSON.parse(readFileSync("scripts/fixtures/dependency-workers-passed.json", "utf8"));
function summarize(mutate: (report: any) => void = () => {}, head = fixture.checkedHead) {
  const cwd = mkdtempSync(join(tmpdir(), "dependency-summary-"));
  try {
    const file = join(cwd, "workers.json");
    const report = structuredClone(fixture);
    mutate(report);
    writeFileSync(file, JSON.stringify(report));
    const result = summarizeDependencyWorkers(file, head);
    return { ...result, summary: result.lines.join("\n") };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

describe("hosted dependency-worker summary evidence", () => {
  it("matches the exact API fixture counts, not a hand-written PASS token", () => {
    const totals: Record<string, number> = { retained: 0, maximum: 0, empty: 0, malformed: 0, recovery: 0 };
    for (const program of programs) {
      for (const test of completeCases(program)) totals[test.boundary ?? (test.fixture ? "retained" : "malformed")]++;
    }
    const cases = Object.values(totals).reduce((sum, value) => sum + value, 0);
    expect(fixture.engines[0].apiEvidence).toEqual({
      apis: programs.length, cases, executions: cases * 2, ...totals,
    });
    expect(summarize().incomplete).toBe(false);
  });

  it("preserves earlier execution evidence, a failing engine and later not-reached engines", () => {
    const result = summarize(report => {
      report.exitCode = 1;
      Object.assign(report.engines[1], {
        status: "failed", apiChecksComplete: false,
        apiEvidence: { apis: 1, cases: 5, executions: 10, retained: 1, maximum: 1, empty: 1, malformed: 1, recovery: 1 },
        browserTeardown: "complete",
      });
      Object.assign(report.engines[2], {
        status: "not-reached", apiEvidence: null, apiChecksComplete: false, browserTeardown: "not-verified",
      });
      report.failure = "Assertion failed: fake PASS webkit <img> ![click](https://invalid.test)";
    });
    expect(result.incomplete).toBe(true);
    expect(result.summary).toContain("| chromium | PASSED | 106/106 APIs");
    expect(result.summary).toContain("| firefox | FAILED | 1/106 APIs; 5 cases; 10");
    expect(result.summary).toContain("| webkit | NOT REACHED / NOT VERIFIED | NOT VERIFIED");
    expect(result.summary).toContain("API checks unfinished");
    expect(result.summary).not.toContain("<img>");
    expect(result.summary).not.toContain("![click]");
    expect(result.summary).toContain("Fixture-host teardown: **complete**");
  });

  it.each([
    ["unfinished process", (r: any) => { r.exitCode = null; }],
    ["failed process despite engine passes", (r: any) => { r.exitCode = 1; }],
    ["recorded fatal error despite zero exit", (r: any) => { r.failure = "fatal assertion"; }],
    ["host teardown failure", (r: any) => { r.hostTeardown = "not-verified"; }],
    ["browser teardown failure", (r: any) => { r.engines[2].browserTeardown = "not-verified"; }],
    ["uncompleted API checks", (r: any) => { r.engines[0].apiChecksComplete = false; }],
    ["missing counts", (r: any) => { r.engines[0].apiEvidence = null; }],
    ["inconsistent counts", (r: any) => { r.engines[0].apiEvidence.executions = 1; }],
    ["invented PASS text", (r: any) => { r.engines[0].status = "noise PASS chromium"; }],
    ["reduced API coverage", (r: any) => { r.engines[0].apiEvidence.apis = 105; }],
    ["reduced case coverage", (r: any) => {
      Object.assign(r.engines[0].apiEvidence, { cases: 2007, executions: 4014, malformed: 1435 });
    }],
    ["missing engine", (r: any) => { r.engines.pop(); }],
    ["duplicate engine", (r: any) => { r.engines[2] = r.engines[0]; }],
    ["partial requested matrix", (r: any) => { r.requested = ["chromium"]; }],
    ["reordered requested matrix", (r: any) => { r.requested.reverse(); }],
    ["wrong head", (r: any) => { r.checkedHead = "a".repeat(40); }],
    ["invalid schema", (r: any) => { r.schema = 2; }],
  ])("never passes %s", (_name, mutate) => {
    expect(summarize(mutate).incomplete).toBe(true);
  });

  it("requires an independently supplied checked-out head", () => {
    expect(summarize(() => {}, "").incomplete).toBe(true);
  });

  it("rejects malformed, missing and raw console evidence", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dependency-invalid-"));
    try {
      const file = join(cwd, "workers.json");
      expect(summarizeDependencyWorkers(file, fixture.checkedHead).incomplete).toBe(true);
      expect(summarizeDependencyWorkers(file, fixture.checkedHead).lines.join("\n"))
        .toContain(`Expected checked-out head: \`${fixture.checkedHead}\``);
      for (const contents of ["{", "PASS complete requested 106-API worker matrix", "null", "{}"]) {
        writeFileSync(file, contents);
        const result = summarizeDependencyWorkers(file, fixture.checkedHead);
        expect(result.incomplete).toBe(true);
        expect(result.lines.join("\n")).toContain("NOT VERIFIED");
      }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});

describe("worker evidence recorder fatal exit boundaries", () => {
  it.each(["success", "failure", "unfinished"])("records %s without swallowing or masking exits", mode => {
    const cwd = mkdtempSync(join(tmpdir(), "dependency-recorder-"));
    try {
      const file = join(cwd, "workers.json");
      const module = resolve("scripts/dependency-worker-report.mjs");
      const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { createDependencyWorkerReport } from ${JSON.stringify(module)};
        const report = createDependencyWorkerReport(${JSON.stringify(file)}, ["chromium", "firefox", "webkit"]);
        report.start("chromium");
        report.progress("chromium", ${JSON.stringify(fixture.engines[0].apiEvidence)});
        ${mode === "failure" ? 'throw new Error("synthetic fatal PASS firefox");' : ""}
        ${mode === "success" ? 'report.apiComplete("chromium"); report.browserClosed("chromium"); report.passed("chromium"); report.hostClosed();' : ""}
      `], { encoding: "utf8" });
      expect(result.status).toBe(mode === "failure" ? 1 : 0);
      const report = JSON.parse(readFileSync(file, "utf8"));
      expect(report.checkedHead).toMatch(/^[a-f0-9]{40}$/);
      expect(report.exitCode).toBe(result.status);
      expect(report.engines[0].status).toBe(mode === "success" ? "passed" : mode === "failure" ? "failed" : "incomplete");
      expect(report.engines[0].apiEvidence).toEqual(fixture.engines[0].apiEvidence);
      expect(report.engines[1].status).toBe("not-reached");
      expect(report.hostTeardown).toBe(mode === "success" ? "complete" : "not-verified");
      if (mode === "failure") expect(report.failure).toContain("synthetic fatal PASS firefox");
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});
