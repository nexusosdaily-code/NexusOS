/** Synthetic process-only controls; no app, API, browser install or private keys. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { bounded } from "./private-revocation-browser-process";
import { processIdentity, verifyNativeOwnership } from "./private-revocation-browser-native";

const profile = "/disposable/synthetic-profile";
const supervisor = { pid: 120, parent: 100, start: "1", executable: "/node",
  file: { dev: 1, ino: 1 },
  args: ["/node", "/disposable/launch.cjs"] };
function browser(engine: "firefox" | "webkit") {
  return { pid: 121, parent: 120, start: "2",
    file: { dev: 1, ino: 2 },
    executable: engine === "firefox" ? "/engine/firefox" : "/engine/minibrowser-gtk/bin/MiniBrowser",
    args: engine === "firefox" ? ["firefox", "-profile", profile, "-juggler-pipe"]
      : ["MiniBrowser", `--user-data-dir=${profile}`, "--inspector-pipe"] };
}
const record = { supervisorPid: 120, browserPid: 121, state: "running" };
describe("native browser ownership refusals", () => {
  for (const engine of ["firefox", "webkit"] as const) {
    const verify = (p = browser(engine), r = record, s = supervisor) =>
      verifyNativeOwnership(engine, profile, 100, r, s, p, "/engine");
    it(`${engine}: accepts only the native owned process with the exact profile and pipe`, () => {
      expect(() => verify()).not.toThrow();
      expect(() => verify({ ...browser(engine), pid: 999 })).toThrow();
      expect(() => verify({ ...browser(engine), parent: 999 })).toThrow();
      expect(() => verify(browser(engine), record, { ...supervisor, parent: 999 })).toThrow();
      expect(() => verify(browser(engine), { ...record, state: "exited" })).toThrow();
      expect(() => verify({ ...browser(engine), executable: "/bin/sh" })).toThrow();
      expect(() => verify({ ...browser(engine), executable: `/elsewhere/${engine === "firefox" ? "firefox" : "MiniBrowser"}` })).toThrow();
      expect(() => verify({ ...browser(engine), args: [] })).toThrow();
      expect(() => verify({ ...browser(engine), args: browser(engine).args.map(arg => arg.replace(profile, "/real/profile")) })).toThrow();
      expect(() => verify({ ...browser(engine), args: browser(engine).args.filter(arg => !arg.endsWith("pipe")) })).toThrow();
      expect(() => verify({ ...browser(engine), args: [...browser(engine).args, ...browser(engine).args] })).toThrow();
    });
  }
});

describe.skipIf(process.platform !== "linux")("owned supervisor exit evidence", () => {
  for (const crash of [false, true]) {
    it(crash ? "records native SIGKILL, not supervisor exit or disconnect" : "records actual native clean exit", async () => {
      const root = await mkdtemp(join(tmpdir(), "revocation-process-control-"));
      const metadata = join(root, "lifecycle.json");
      assert.equal((await stat(root)).mode & 0o777, 0o700);
      const helper = fileURLToPath(new URL("./private-revocation-browser-supervisor.cjs", import.meta.url));
      const child = spawn(process.execPath, ["-e",
        `require(${JSON.stringify(helper)}).supervise(${JSON.stringify({
          executablePath: process.execPath, metadata,
        })}, ["-e", "setTimeout(() => process.exit(0), 4000)"]);`],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
      const exited = once(child, "exit");
      let ownedPid: number | undefined;
      try {
        const running = await bounded((async () => {
          for (;;) {
            const value = await readFile(metadata, "utf8").then(JSON.parse).catch(() => null);
            if (value) return value;
            await delay(10);
          }
        })());
        ownedPid = running.browserPid;
        assert.equal(running.state, "running");
        assert.equal(running.supervisorPid, child.pid);
        const owner = await processIdentity(child.pid!), native = await processIdentity(ownedPid!);
        assert.equal(owner.parent, process.pid);
        assert.equal(native.parent, child.pid);
        assert.equal(native.executable, owner.executable);
        assert.ok(native.start);
        if (crash) process.kill(ownedPid!, "SIGKILL");
        await bounded(exited);
        const outcome = JSON.parse(await readFile(metadata, "utf8"));
        assert.equal(outcome.browserPid, ownedPid);
        assert.equal(outcome.state, "exited");
        assert.equal(outcome.code, crash ? null : 0);
        assert.equal(outcome.signal, crash ? "SIGKILL" : null);
        assert.throws(() => process.kill(ownedPid!, 0), (e: NodeJS.ErrnoException) => e.code === "ESRCH");
        assert.throws(() => process.kill(child.pid!, 0), (e: NodeJS.ErrnoException) => e.code === "ESRCH");
        assert.equal((await stat(metadata)).mode & 0o777, 0o600);
      } finally {
        if (ownedPid) { try { process.kill(ownedPid, "SIGKILL"); } catch {} }
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await bounded(exited);
        await rm(root, { recursive: true, force: true });
      }
    }, 10_000);
  }
  it("refuses missing and invalid process IDs", async () => {
    await expect(processIdentity(-1)).rejects.toThrow();
    await expect(processIdentity(0)).rejects.toThrow();
    await expect(processIdentity(Number.NaN)).rejects.toThrow();
    const self = await processIdentity(process.pid);
    expect(self.executable.startsWith("/")).toBe(true);
    expect(dirname(self.executable)).not.toBe(".");
  });
});
