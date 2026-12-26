/** Linux owned-descendant supervision, including detached browser processes. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export function probeEnvironment() {
  return Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME"]
    .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
}

async function identity(pid: number) {
  try {
    const text = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
    return { start: fields[19], parent: Number(fields[1]),
      alive: fields[0] !== "Z" && fields[0] !== "X" };
  } catch (error) {
    // A process can disappear after /proc enumeration or during the read.
    // Linux may report either a missing file or a vanished process.
    if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

export async function superviseProbe(file: string, args: string[], deadlineMs: number) {
  assert(process.platform === "linux", "strict soak cleanup requires Linux /proc");
  const owned = new Map<number, string>();
  const child = spawn(process.execPath, ["--import", "tsx", file, ...args], {
    env: probeEnvironment(), stdio: ["ignore", "inherit", "inherit"], detached: true,
  });
  let outcome: { code: number | null; signal: string | null } | undefined;
  let launchFailed = false;
  child.on("error", () => { launchFailed = true; });
  child.on("exit", (code, signal) => { outcome = { code, signal }; });
  let stopped = false;
  const interrupt = () => { stopped = true; };
  process.on("SIGTERM", interrupt);
  process.on("SIGINT", interrupt);
  const discover = async () => {
    // Some managed Linux hosts omit task/*/children. PPID from stat also
    // discovers children spawned on non-main threads and separate groups.
    const snapshot = new Map<number, NonNullable<Awaited<ReturnType<typeof identity>>>>();
    for (const entry of await readdir("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      const info = await identity(Number(entry));
      if (info?.alive) snapshot.set(Number(entry), info);
    }
    const root = child.pid && snapshot.get(child.pid);
    if (root && child.pid && !owned.has(child.pid)) owned.set(child.pid, root.start);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [pid, info] of snapshot) {
        const parent = snapshot.get(info.parent);
        if (!owned.has(pid) && parent && owned.get(info.parent) === parent.start) {
          owned.set(pid, info.start);
          changed = true;
        }
      }
      assert(owned.size < 2048, "probe exceeded descendant budget");
    }
  };
  const alive = async () => {
    const result: number[] = [];
    for (const [pid, start] of owned) {
      const info = await identity(pid);
      if (info?.alive && info.start === start) result.push(pid);
    }
    return result;
  };
  const signal = async (kind: NodeJS.Signals) => {
    for (const pid of (await alive()).reverse()) {
      try { process.kill(pid, kind); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
  };
  const started = performance.now();
  let failed = false;
  try {
    while (!outcome && !launchFailed && !stopped && performance.now() - started < deadlineMs) {
      await discover();
      await delay(200);
    }
    failed = stopped || launchFailed || !outcome || outcome.code !== 0 || outcome.signal !== null;
  } catch {
    failed = true;
  } finally {
    // Discover from still-owned descendants as well as the runner, including
    // separate process groups; never kill by executable name or shared port.
    await discover();
    if (failed) await signal("SIGTERM");
    for (let i = 0; i < 20 && (await alive()).length; i++) await delay(100);
    if ((await alive()).length) {
      failed = true; // Emergency cleanup can never produce PASS.
      await signal("SIGKILL");
      for (let i = 0; i < 30 && (await alive()).length; i++) await delay(100);
    }
    process.off("SIGTERM", interrupt);
    process.off("SIGINT", interrupt);
  }
  assert.equal((await alive()).length, 0, "owned probe descendants survived cleanup");
  assert(!failed, "probe failed, was interrupted, exceeded its deadline, or required forced cleanup");
}
