import { expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { superviseProbe, probeEnvironment } from "./development-soak-process";

const disappearingProcess = vi.hoisted(() => ({ code: "", injected: false }));
vi.mock("node:fs/promises", async importOriginal => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    readFile: (...args: Parameters<typeof original.readFile>) => {
      if (disappearingProcess.code && args[0] === `/proc/${process.pid}/stat`) {
        const code = disappearingProcess.code;
        disappearingProcess.code = "";
        disappearingProcess.injected = true;
        return Promise.reject(Object.assign(new Error("synthetic exited process"), { code }));
      }
      return original.readFile(...args);
    },
  };
});

it.each(["ENOENT", "ESRCH"])("handles %s when a process exits during native discovery", async code => {
  disappearingProcess.code = code;
  disappearingProcess.injected = false;
  try {
    await superviseProbe(path.resolve("scripts/development-soak-policy.ts"), [], 10_000);
    expect(disappearingProcess.injected).toBe(true);
  } finally { disappearingProcess.code = ""; }
}, 15_000);

it("does not forward application secrets or runtime overrides", () => {
  expect(Object.keys(probeEnvironment()).every(key =>
    ["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME"].includes(key))).toBe(true);
  expect(probeEnvironment()).not.toHaveProperty("NODE_OPTIONS");
  expect(probeEnvironment()).not.toHaveProperty("DATABASE_URL");
});

it("accepts a clean native child exit", async () => {
  await superviseProbe(path.resolve("scripts/development-soak-policy.ts"), [], 10_000);
}, 15_000);

it("kills an owned detached descendant on deadline and never reports success", async () => {
  await mkdir(path.resolve("generated-artifacts"), { recursive: true });
  const dir = await mkdtemp(path.resolve("generated-artifacts/soak-process-"));
  const file = path.join(dir, "fixture.mjs");
  const pidFile = path.join(dir, "pid");
  await writeFile(file, `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const p = spawn(process.execPath, ["-e", 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'],
  { detached: true, stdio: "ignore", env: {} });
writeFileSync(${JSON.stringify(pidFile)}, String(p.pid));
process.on("SIGTERM",()=>{});
setInterval(()=>{},1000);
`);
  try {
    await expect(superviseProbe(file, [], 2500)).rejects.toThrow("probe failed");
    const pid = Number(await readFile(pidFile, "utf8"));
    // Zombies have already exited and cannot hold memory, workers or ports.
    const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
    expect(!stat || stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z "), `remaining process: ${stat}`).toBe(true);
  } finally {
    // Independent emergency cleanup must not turn failed supervision into PASS.
    const pid = Number(await readFile(pidFile, "utf8").catch(() => "0"));
    if (pid > 0) {
      try { process.kill(pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 15_000);
