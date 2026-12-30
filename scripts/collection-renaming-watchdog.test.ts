import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const runner = fileURLToPath(new URL("../tests/browser/collection-renaming/watchdog-enclosing.mjs", import.meta.url));
type ProcessEntry = { pid: number; parent: number; group: number; state: string; command: string };
type Ready = { event: string; pid: number; hang: string; origins: string[] };

async function processes(): Promise<ProcessEntry[]> {
  const entries = await readdir("/proc");
  const results = await Promise.all(entries.filter(name => /^\d+$/.test(name)).map(async name => {
    try {
      const stat = await readFile(`/proc/${name}/stat`, "utf8");
      const end = stat.lastIndexOf(")");
      const fields = stat.slice(end + 2).split(" ");
      return { pid: Number(name), parent: Number(fields[1]), group: Number(fields[2]), state: fields[0], command: stat.slice(stat.indexOf("(") + 1, end) };
    } catch (error) {
      if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
      throw error;
    }
  }));
  return results.filter((entry): entry is ProcessEntry => entry !== null);
}

function killGroup(pid: number | undefined) {
  if (!pid) return;
  try { process.kill(-pid, "SIGKILL"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function descendants(table: ProcessEntry[], pid: number) {
  const found = new Set([pid]);
  let size: number;
  do {
    size = found.size;
    for (const entry of table) if (found.has(entry.parent)) found.add(entry.pid);
  } while (size !== found.size);
  return table.filter(entry => found.has(entry.pid));
}

async function livePort(origin: string) {
  const socket = createConnection({ host: "127.0.0.1", port: Number(new URL(origin).port) });
  socket.on("error", () => {});
  try {
    socket.setTimeout(1_000, () => socket.destroy(new Error("Listener probe timed out")));
    await once(socket, "connect");
  } finally { socket.destroy(); }
}

async function releasedPort(origin: string) {
  const port = Number(new URL(origin).port);
  const socket = createConnection({ host: "127.0.0.1", port });
  socket.on("error", () => {});
  try {
    socket.setTimeout(1_000, () => socket.destroy(new Error("Listener probe timed out")));
    await assert.rejects(once(socket, "connect"), (error: NodeJS.ErrnoException) => error.code === "ECONNREFUSED");
  } finally { socket.destroy(); }
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

for (const hang of ["transport", "teardown"]) {
  it(`fails the enclosing verdict and kills real browser descendants/listeners when ${hang} hangs`, async () => {
    // Linux /proc is independent process evidence. Do not silently skip an
    // unavailable native browser or replace it with a fake child process.
    const child = spawn(`${root}node_modules/.bin/node`, [runner, hang], {
      cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NO_COLOR: "1" },
    });
    let output = "", outerExpired = false, nestedPid: number | undefined;
    let observed: ProcessEntry[] = [];
    child.stdout!.on("data", chunk => { output += chunk; });
    child.stderr!.on("data", chunk => { output += chunk; });
    const closed = once(child, "close");
    const ready = new Promise<Ready>(resolve => child.on("message", (message: Ready) => {
      if (message.event === "watchdog-child-spawned") nestedPid = message.pid;
      if (message.event === "watchdog-hang-ready") resolve(message);
    }));
    const emergencyCleanup = async () => {
      const table = await processes();
      const owned = nestedPid ? descendants(table, nestedPid) : [];
      const ids = new Set([...owned, ...observed].map(entry => entry.pid));
      for (const entry of [...owned, ...observed]) {
        if (ids.has(entry.group)) killGroup(entry.group);
      }
      killGroup(nestedPid);
      killGroup(child.pid);
    };
    const timer = setTimeout(() => {
      outerExpired = true;
      void emergencyCleanup();
    }, 35_000);
    try {
      const first = await Promise.race([
        ready,
        closed.then(() => { throw new Error(`Exited before native hang readiness:\n${output}`); }),
      ]);
      expect(first.event).toBe("watchdog-hang-ready");
      expect(first.hang).toBe(hang);
      nestedPid = first.pid;
      expect(Number.isInteger(nestedPid)).toBe(true);
      const before = descendants(await processes(), nestedPid!).filter(entry => entry.state !== "Z");
      observed = before;
      expect(before.some(entry => entry.pid === nestedPid)).toBe(true);
      const browsers = before.filter(entry => /chrom(e|ium)/i.test(entry.command));
      expect(browsers.length, JSON.stringify(before)).toBeGreaterThan(1);
      expect(new Set(first.origins).size).toBe(3);
      await Promise.all(first.origins.map(livePort));
      const [code, signal] = await closed;
      expect(outerExpired, output).toBe(false);
      expect(signal, output).toBeNull();
      expect(code, output).toBe(1);
      expect(output).toContain("WATCHDOG EXPIRED chromium no-reply");
      expect(output).toContain("Nested lifecycle watchdog expired; not an accepted native child-timeout rejection");
      expect(output).not.toMatch(/\b(?:CONTROL|PASS)\b|LIFECYCLE (?:CHECK|MATRIX|CLEANUP)/);
      expect(output).not.toContain("Expected nested lifecycle failure:");
      if (hang === "transport") expect(output).not.toContain("LIFECYCLE REJECT");
      else expect(output).toContain("LIFECYCLE REJECT chromium no-reply:");

      const deadline = Date.now() + 3_000;
      let remaining: ProcessEntry[];
      do {
        const table = await processes();
        remaining = table.filter(entry => entry.state !== "Z" &&
          (entry.group === nestedPid || entry.group === child.pid || before.some(old => old.pid === entry.pid)));
        if (remaining.length) await new Promise(resolve => setTimeout(resolve, 25));
      } while (remaining.length && Date.now() < deadline);
      expect(remaining, "Running browser/runner descendants survived watchdog expiry").toEqual([]);
      await Promise.all(first.origins.map(releasedPort));
    } finally {
      clearTimeout(timer);
      await emergencyCleanup();
      if (child.exitCode === null && child.signalCode === null) await closed;
    }
  }, 40_000);
}
