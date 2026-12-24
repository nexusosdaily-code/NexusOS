// Subprocess-only fixture. The parent supplies disposable paths and synthetic
// faults; the ordinary CLI never reads these controls from its environment.
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, resolve } from "node:path";

const options = JSON.parse(process.argv[2]);
const originalWrite = fs.writeFile;
let storageFaultArmed = options.storageFault?.phase === "initial";
if (options.storageFault) {
  // Subprocess-local interception only: keep the runner's real filesystem path
  // and native browser APIs. Real EACCES/EISDIR cases are not mocked.
  fs.writeFile = async (path, data, ...args) => {
    const target = resolve(String(path));
    if (dirname(target) === resolve(options.directory) &&
      /^attempt-[\da-f-]+\.json\.tmp$/.test(basename(target))) {
      const { status, attemptId, error, completedEngines } = JSON.parse(String(data));
      process.send?.({ stage: `report:${status}`, attemptId });
      if (status === "FAIL") {
        process.send?.({ stage: "benchmark-rejected", error, completedEngines });
      }
      if (storageFaultArmed && options.storageFault.kind === "directory") {
        await fs.mkdir(target, { recursive: true });
      } else if (storageFaultArmed && options.storageFault.kind === "unwritable") {
        // Atomic replacement ignores the old file's mode. Deny creation in the
        // disposable parent instead, so the real temporary write gets EACCES.
        await fs.chmod(options.directory, 0o500);
      } else if (storageFaultArmed && options.storageFault.kind === "partial") {
        // Actually truncate/write the disposable destination before simulating
        // disk exhaustion. Even a leading PASS token is not valid evidence.
        await originalWrite(path, String(data).slice(0, 32), ...args);
        process.send?.({ stage: "partial-write", text: await fs.readFile(path, "utf8") });
        throw Object.assign(new Error("Synthetic partial report write"), { code: "ENOSPC" });
      }
    }
    return originalWrite(path, data, ...args);
  };
  syncBuiltinESMExports();
}
const { runBrowserStreamingBenchmark } = await import("../benchmark-browser-wls-streaming.ts");
await runBrowserStreamingBenchmark({
  directory: options.directory,
  args: options.args ?? ["chromium"],
  entryPoint: options.entryPoint,
  deadlineMs: options.deadlineMs,
  async onStage(stage, detail) {
    process.send?.({ stage, ...detail });
    if (options.storageFault?.phase === "final" && stage === "page") {
      // Parent must independently observe live descendants/listener before the
      // destination is broken. An IPC ack releases this bounded parent wait.
      const keepAlive = setInterval(() => {}, 1_000);
      try {
        await new Promise(resolve => process.once("message", message => {
          if (message === "continue-storage") resolve();
          else throw new Error("Unexpected storage fixture acknowledgement");
        }));
      } finally { clearInterval(keepAlive); }
      storageFaultArmed = true;
      process.send?.({ stage: "storage-armed" });
    }
    if (options.pause === stage) {
      // A bare unresolved top-level await lets Node exit with code 13. Keep an
      // actual event-loop handle until the parent resumes or kills this attempt.
      const keepAlive = setInterval(() => {}, 1_000);
      let resume;
      try {
        await new Promise(resolve => {
          resume = message => {
            if (message?.resume === stage) resolve();
          };
          process.on("message", resume);
        });
      } finally {
        process.off("message", resume);
        clearInterval(keepAlive);
      }
    }
    if (options.stopNative && stage === "page") {
      // Playwright owns this detached process group, not an application browser.
      process.kill(-detail.pid, "SIGSTOP");
      process.send?.({ stage: "stopped", ...detail });
    }
  },
});
