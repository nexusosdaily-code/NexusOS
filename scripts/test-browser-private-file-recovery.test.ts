import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const runner = resolve("scripts/test-browser-private-file-recovery.mjs");
const diagnostic = "PRIVATE_DIAGNOSTIC_PAYLOAD secret=synthetic-secret /private/synthetic-file";
const noPass = "No native browser recovery was verified";
const skip = (name: string) => `${name}: SKIP (browser executable unavailable)`;
const fail = (name: string, stage: string) =>
  `${name}: FAIL (${stage}; details suppressed to avoid material disclosure)`;
const pass = (name: string) =>
  `${name} 123.4.5: PASS (separate-context and full-process restart recovery; ` +
  `creator process exited before fresh launch; exact fixed content; ` +
  `14/14 rejections; quiet recovery; ` +
  `no identity/service-state restoration; isolation negative controls passed; synthetic memory-only hand-off, ` +
  `not secure backup export/import or physical-device custody evidence)`;

type Event = { engine?: string; event: string; launch?: number };

// Only this child gets a loader: the actual runner source is neither copied nor
// edited. Replace its three external boundaries, not its argument handling,
// existence check, failure accounting, stage labels, or shutdown/restart logic.
// No Playwright, application entry, credentials, server or browser is loaded.
async function run(args: string[], modes: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "recovery-runner-test-"));
  const trace = join(directory, "events.jsonl");
  const adapter = join(directory, "adapters.mjs");
  const loader = join(directory, "loader.mjs");
  const bootstrap = join(directory, "bootstrap.mjs");
  const present = join(directory, "present-browser");
  const absent = join(directory, "absent-browser");
  try {
    await writeFile(present, "disposable existence marker, never executed\n");
    await writeFile(adapter, `
import { appendFileSync } from "node:fs";
import { EventEmitter } from "node:events";
const modes = ${JSON.stringify(modes)};
const diagnostic = ${JSON.stringify(diagnostic)};
const record = (event, engine, launch) => appendFileSync(${JSON.stringify(trace)},
  JSON.stringify({ event, engine, launch }) + "\\n");
const reject = () => { throw new Error(diagnostic); };
function engine(name) {
  let launches = 0;
  return {
    executablePath: () => modes[name] === "missing" ? ${JSON.stringify(absent)} : ${JSON.stringify(present)},
    launchServer: async () => {
      const launch = ++launches;
      record("launch", name, launch);
      if (modes[name] === "launch" || (modes[name] === "restart-launch" && launch === 2)) reject();
      const child = new EventEmitter();
      Object.assign(child, {
        pid: modes[name] === "reused-pid" ? 1001 : 1000 + launch,
        exitCode: null, signalCode: null,
      });
      const browser = new EventEmitter();
      let connected = true;
      let closes = 0;
      Object.assign(browser, {
        name, launch,
        isConnected: () => connected,
        version: () => "123.4.5",
      });
      thisBrowser.set(name, browser);
      return {
        process: () => child,
        wsEndpoint: () => name,
        close: async () => {
          record("close", name, launch);
          if (["exit-before-disconnect", "disconnect-before-exit"].includes(modes[name])) {
            const exit = () => {
              child.exitCode = 0;
              record("exit", name, launch);
              child.emit("exit", 0);
            };
            const disconnect = () => {
              connected = false;
              record("disconnected", name, launch);
              browser.emit("disconnected");
            };
            const [first, second] = modes[name] === "exit-before-disconnect"
              ? [exit, disconnect] : [disconnect, exit];
            // close() resolves before either notification. Separate event-loop
            // turns expose code that waits for just one lifecycle boundary.
            setImmediate(() => {
              first();
              setImmediate(second);
            });
            record("close-resolved", name, launch);
            return;
          }
          const firstCreatorClose = launch === 1 && ++closes === 1;
          // Settle both awaited events, but lie about the surviving state.
          // A second close behaves normally so finally must finish cleanup.
          if (firstCreatorClose && modes[name] === "creator-alive") {
            child.emit("exit", 0, diagnostic);
            connected = false;
            browser.emit("disconnected", diagnostic);
            return;
          }
          child.exitCode = 0;
          child.emit("exit", 0, diagnostic);
          if (firstCreatorClose && modes[name] === "connection-alive") {
            browser.emit("disconnected", diagnostic);
            return;
          }
          connected = false;
          browser.emit("disconnected", diagnostic);
          record("closed", name, launch);
          if (modes[name] === "cleanup") reject();
        },
      };
    },
    connect: async () => {
      const browser = thisBrowser.get(name);
      record("connect", name, browser.launch);
      return browser;
    },
  };
}
const thisBrowser = new Map();
export const chromium = engine("chromium"), firefox = engine("firefox"), webkit = engine("webkit");
export async function build() {
  record("build");
  return { outputFiles: [{ text: "synthetic in-memory bundle" }] };
}
export async function checkRecoveryGuards(browser) {
  record("guards", browser.name, browser.launch);
  if (modes[browser.name] === "guards") reject();
}
export async function checkRecoveryBrowser(browser, bundle, restart) {
  record(restart ? "restart" : "recovery", browser.name, browser.launch);
  if (modes[browser.name] === "recovery") reject();
  if (restart) {
    const freshBrowser = await restart();
    record("restarted", freshBrowser.name, freshBrowser.launch);
    if (modes[browser.name] === "restart-recovery") reject();
  }
  return { rejectionCases: 14 };
}
`);
    await writeFile(loader, `
const runner = ${JSON.stringify(pathToFileURL(runner).href)};
const adapter = ${JSON.stringify(pathToFileURL(adapter).href)};
export async function resolve(specifier, context, nextResolve) {
  if (context.parentURL === runner && [
    "playwright-core", "esbuild", "./private-file-recovery-browser-harness.mjs",
  ].includes(specifier)) return { url: adapter, shortCircuit: true };
  return nextResolve(specifier, context);
}
`);
    await writeFile(bootstrap, `
import { register } from "node:module";
register(${JSON.stringify(pathToFileURL(loader).href)});
`);
    const child = spawn(process.execPath, ["--import", bootstrap, runner, ...args], {
      // Deliberately do not inherit application secrets or Node loader options.
      env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, 10_000);
    try {
      const [code, signal] = await once(child, "close");
      expect(timedOut).toBe(false);
      expect(signal).toBeNull();
      expect(stdout + stderr).not.toContain(diagnostic);
      let events: Event[] = [];
      try {
        events = (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      return { code, stdout: stdout.trimEnd(), stderr: stderr.trimEnd(), events };
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await once(child, "close");
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("private-file recovery runner subprocess verdicts (not native-browser evidence)", () => {
  // Firefox/WebKit have no host Chromium override, so these are deterministic
  // absent-path checks regardless of what browsers are installed on the host.
  it.each(["firefox", "webkit"])("missing %s fails by default even when another engine passes", async engine => {
    const result = await run(["chromium", engine], { [engine]: "missing" });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(`${pass("chromium")}\n${skip(engine)}`);
    expect(result.stderr).toBe("");
    expect(result.events.filter(event => event.engine === engine)).toEqual([]);
  });

  it.each(["firefox", "webkit"])("--allow-missing permits an absent %s only with another success", async engine => {
    const result = await run([engine, "chromium", "--allow-missing"], { [engine]: "missing" });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${skip(engine)}\n${pass("chromium")}`);
    expect(result.stderr).toBe("");
    expect(result.events.filter(event => event.engine === engine)).toEqual([]);
  });

  it.each([{ flags: [] }, { flags: ["--allow-missing"] }])("zero successful engines fails with flags $flags", async ({ flags }) => {
    const result = await run(["firefox", "webkit", ...flags], { firefox: "missing", webkit: "missing" });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(`${skip("firefox")}\n${skip("webkit")}`);
    expect(result.stderr).toBe(noPass);
    expect(result.events).toEqual([{ event: "build" }]);
  });

  const stages = [
    ["launch", "launch"],
    ["guards", "isolation negative control"],
    ["recovery", "separate-context recovery"],
    ["restart-launch", "full-process restart recovery"],
    ["restart-recovery", "full-process restart recovery"],
  ];
  for (const engine of ["chromium", "firefox", "webkit"]) {
    for (const [mode, stage] of stages) {
      it.each([{ flags: [] }, { flags: ["--allow-missing"] }])(`${engine} ${mode} fails, never skips, with flags $flags`, async ({ flags }) => {
        // A passing prefix prevents the zero-success rule masking a failure
        // incorrectly downgraded to SKIP.
        const prefix = engine === "firefox" ? "webkit" : "firefox";
        const result = await run([prefix, engine, ...flags], { [engine]: mode });
        expect(result.code).toBe(1);
        expect(result.stdout).toBe(pass(prefix));
        expect(result.stderr).toBe(fail(engine, stage));
        expect(result.events).toContainEqual({ event: "launch", engine, launch: 1 });
        const closes = result.events.filter(event => event.engine === engine && event.event === "close");
        expect(closes).toHaveLength(mode === "launch" ? 0 : mode === "restart-recovery" ? 2 : 1);
      });
    }
  }

  it("reports no verified recovery when the only present engine fails", async () => {
    const result = await run(["webkit", "--allow-missing"], { webkit: "guards" });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`${fail("webkit", "isolation negative control")}\n${noPass}`);
  });

  it("keeps cleanup diagnostics private and cleanup failure fatal", async () => {
    const result = await run(["firefox", "webkit", "--allow-missing"], { webkit: "cleanup" });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(pass("firefox"));
    expect(result.stderr).toBe([
      fail("webkit", "full-process restart recovery"), fail("webkit", "browser cleanup"),
    ].join("\n"));
  });

  for (const engine of ["chromium", "firefox", "webkit"]) {
    for (const mode of ["creator-alive", "reused-pid", "connection-alive"]) {
      it.each([{ flags: [] }, { flags: ["--allow-missing"] }])(
        `${engine} rejects ${mode} and cleans up with flags $flags`,
        async ({ flags }) => {
          // Another success must not hide this failure, even with missing
          // engines allowed. No real browser child or connection is created.
          const prefix = engine === "firefox" ? "webkit" : "firefox";
          const result = await run([prefix, engine, ...flags], { [engine]: mode });
          expect(result.code).toBe(1);
          expect(result.stdout).toBe(pass(prefix));
          expect(result.stderr).toBe(fail(engine, "full-process restart recovery"));
          expect(result.events.filter(event => event.engine === engine)).toEqual([
            { event: "launch", engine, launch: 1 },
            { event: "connect", engine, launch: 1 },
            { event: "guards", engine, launch: 1 },
            { event: "recovery", engine, launch: 1 },
            { event: "restart", engine, launch: 1 },
            { event: "close", engine, launch: 1 },
            ...(mode === "reused-pid" ? [
              { event: "closed", engine, launch: 1 },
              { event: "launch", engine, launch: 2 },
              { event: "close", engine, launch: 2 },
              { event: "closed", engine, launch: 2 },
            ] : [
              { event: "close", engine, launch: 1 },
              { event: "closed", engine, launch: 1 },
            ]),
          ]);
        },
      );
    }
  }

  it("default selection verifies all three engines and both process lifecycles", async () => {
    const result = await run([]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(["chromium", "firefox", "webkit"].map(pass).join("\n"));
    expect(result.stderr).toBe("");
    for (const engine of ["chromium", "firefox", "webkit"]) {
      expect(result.events.filter(event => event.engine === engine)).toEqual([
        { event: "launch", engine, launch: 1 },
        { event: "connect", engine, launch: 1 },
        { event: "guards", engine, launch: 1 },
        { event: "recovery", engine, launch: 1 },
        { event: "restart", engine, launch: 1 },
        { event: "close", engine, launch: 1 },
        { event: "closed", engine, launch: 1 },
        { event: "launch", engine, launch: 2 },
        { event: "connect", engine, launch: 2 },
        { event: "restarted", engine, launch: 2 },
        { event: "close", engine, launch: 2 },
        { event: "closed", engine, launch: 2 },
      ]);
    }
  });

  for (const engine of ["chromium", "firefox", "webkit"]) {
    it.each(["exit-before-disconnect", "disconnect-before-exit"])(
      `${engine} waits for both asynchronous shutdown events with %s`,
      async mode => {
        const result = await run([engine], { [engine]: mode });
        expect(result.code).toBe(0);
        expect(result.stdout).toBe(pass(engine));
        expect(result.stderr).toBe("");
        const notifications = mode === "exit-before-disconnect"
          ? ["exit", "disconnected"] : ["disconnected", "exit"];
        const shutdown = (launch: number) =>
          ["close", "close-resolved", ...notifications].map(event => ({ event, engine, launch }));
        // A successful verdict rules out premature assertions; the complete
        // trace also forbids launching the replacement before both events and
        // requires the replacement's own asynchronous shutdown to finish.
        expect(result.events).toEqual([
          { event: "build" },
          { event: "launch", engine, launch: 1 },
          { event: "connect", engine, launch: 1 },
          { event: "guards", engine, launch: 1 },
          { event: "recovery", engine, launch: 1 },
          { event: "restart", engine, launch: 1 },
          ...shutdown(1),
          { event: "launch", engine, launch: 2 },
          { event: "connect", engine, launch: 2 },
          { event: "restarted", engine, launch: 2 },
          ...shutdown(2),
        ]);
      },
      15_000,
    );
  }

  it.each([["safari"], ["firefox", "firefox"], ["--unknown"], ["webkit", "safari"]])(
    "rejects invalid arguments %j before build or launch without echoing them", async (...args) => {
      const result = await run(args);
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe("Use chromium, firefox, webkit and optionally --allow-missing");
      expect(result.events).toEqual([]);
    },
  );
});
