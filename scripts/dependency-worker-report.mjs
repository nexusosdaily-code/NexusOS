import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { execFileSync } from "node:child_process";

// Opt-in observation only: never catch a harness failure or change its exit code.
export function createDependencyWorkerReport(file, requested) {
  if (!file) return;
  const report = {
    schema: 1,
    checkedHead: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    requested: [...requested],
    engines: requested.map(engine => ({
      engine, status: "not-reached", apiEvidence: null,
      apiChecksComplete: false, browserTeardown: "not-verified",
    })),
    hostTeardown: "not-verified",
    exitCode: null,
  };
  mkdirSync(dirname(file), { recursive: true });
  const save = () => writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  const update = (engine, values) => {
    Object.assign(report.engines.find(result => result.engine === engine), values);
    save();
  };
  save();
  process.on("uncaughtExceptionMonitor", error => {
    report.failure = String(error?.stack ?? error);
    save();
  });
  process.on("exit", code => {
    report.exitCode = code;
    for (const result of report.engines) {
      if (result.status === "running") result.status = code === 0 ? "incomplete" : "failed";
    }
    save();
  });
  return {
    start: engine => update(engine, { status: "running" }),
    progress: (engine, evidence) => update(engine, { apiEvidence: evidence }),
    apiComplete: engine => update(engine, { apiChecksComplete: true }),
    browserClosed: engine => update(engine, { browserTeardown: "complete" }),
    passed: engine => update(engine, { status: "passed" }),
    hostClosed: () => { report.hostTeardown = "complete"; save(); },
  };
}
