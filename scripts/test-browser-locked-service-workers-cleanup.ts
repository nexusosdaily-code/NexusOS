import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCleanupLoopControl } from "./test-browser-locked-service-workers-cleanup-loop";

const root = fileURLToPath(new URL("../", import.meta.url));
const engines = process.argv.slice(2);
if (!engines.length) engines.push("chromium");
for (const engine of engines) assert.ok(["chromium", "firefox", "webkit"].includes(engine), `Unknown engine: ${engine}`);

// Fault injection, NOT native isolation evidence. Copy the real dependency
// graph and wrap setup/cleanup methods, rejecting cleanup AFTER resources close.
// Keep all runner loops, probes, verdicts, finally blocks and reporting intact.
function replaceOnce(source: string, from: string, to: string) {
  assert.equal(source.split(from).length, 2, `Cleanup fixture anchor must be unique: ${from}`);
  return source.replace(from, to);
}

type Fault = {
  name: string;
  context: string;
  assets: boolean;
  sentinel: boolean;
  browser: boolean;
  probe: boolean;
  setup?: "context" | "page";
};
const cases: readonly Fault[] = [
  { name: "positive-context", context: "positive", assets: false, sentinel: false, browser: false, probe: false },
  { name: "late-context", context: "csp-only", assets: false, sentinel: false, browser: false, probe: false },
  { name: "context-and-assets", context: "positive", assets: true, sentinel: false, browser: false, probe: false },
  { name: "browser", context: "", assets: false, sentinel: false, browser: true, probe: false },
  { name: "probe-and-context", context: "positive", assets: false, sentinel: false, browser: false, probe: true },
  { name: "probe-and-servers", context: "", assets: true, sentinel: true, browser: false, probe: true },
  { name: "probe-and-all-cleanup", context: "positive", assets: true, sentinel: true, browser: false, probe: true },
  { name: "context-setup-and-servers", context: "", assets: true, sentinel: true, browser: false, probe: false, setup: "context" },
  { name: "page-setup-and-all-cleanup", context: "positive", assets: true, sentinel: true, browser: false, probe: false, setup: "page" },
  { name: "probe-and-delayed-cleanup", context: "", assets: true, sentinel: true, browser: false, probe: true },
];
type Event = { event: string; control?: string; resource?: string; listening?: boolean; port?: number };

async function run(engine: string, fault: Fault) {
  const parent = path.join(root, "generated-artifacts");
  await mkdir(parent, { recursive: true });
  const work = await mkdtemp(path.join(parent, "worker-cleanup-fault-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const scripts = path.join(work, "scripts");
    const fixtures = path.join(work, "tests/browser/locked-packages");
    await mkdir(scripts, { recursive: true });
    await mkdir(fixtures, { recursive: true });
    const trace = path.join(work, "events.jsonl");
    const delayed = fault.name === "probe-and-delayed-cleanup";
    const observer = `import { appendFileSync } from "node:fs";
const observe = (event: string, detail = {}) => appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ event, ...detail }) + "\\n");
const fault = ${JSON.stringify(fault)};
`;
    const synchronization = `
// Injected lifecycle/diagnostic evidence only: hold the callback AFTER native
// closure. IPC provides a bounded parent checkpoint, not a sleep-based race.
let helperSettled = false;
let fastRejected!: () => void;
const fastRejection = new Promise<void>(resolve => { fastRejected = resolve; });
let releaseDelayed!: () => void;
const delayedRelease = new Promise<void>(resolve => { releaseDelayed = resolve; });
process.on("message", message => {
  if (message === "checkpoint") setImmediate(() => {
    observe("delayed-close-checkpoint");
    process.send!({ event: "checkpoint", settled: helperSettled });
  });
  if (message === "release-delayed-close") {
    releaseDelayed();
    process.disconnect();
  }
});
`;
    for (const file of ["policy.ts", "service-workers.ts", "service-worker.js", "sentinel-service-worker.js"]) {
      await writeFile(path.join(fixtures, file), await readFile(path.join(root, "tests/browser/locked-packages", file)));
    }
    let helper = await readFile(path.join(root, "tests/browser/locked-packages/native-service-worker-control.ts"), "utf8");
    if (delayed) {
      helper = replaceOnce(helper, "export async function runNativeServiceWorkerControl(", "async function nativeControl(");
      helper += `
export async function runNativeServiceWorkerControl(...args: Parameters<typeof nativeControl>) {
  try { return await nativeControl(...args); }
  catch (error) {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors.map((failure: Error) => failure.message), [
      "INJECTED original probe failure",
      "INJECTED cleanup assets close failure",
      "INJECTED cleanup sentinel close failure",
    ], "Original and both cleanup diagnostics survive in order");
    assert.equal(error.cause, error.errors[0]);
    observe("aggregate-diagnostics-preserved");
    throw error;
  } finally {
    helperSettled = true;
    observe("helper-settled");
  }
}
`;
    }
    helper = replaceOnce(helper, '  let context: Awaited', `
  for (const [resource, server] of [["assets", assets], ["sentinel", sentinel]] as const) {
    server.on("listening", () => observe("server-listening", {
      control, resource, port: (server.address() as { port: number }).port,
    }));
    server.on("close", () => observe("server-closed", { control, resource, listening: server.listening }));
    const nativeClose = server.close.bind(server);
    server.close = ((callback: (error?: Error) => void) => {
      observe("server-close-attempt", { control, resource });
      return nativeClose(error => {
        ${delayed ? `
        if (resource === "sentinel") {
          observe("delayed-close-held", { control, resource, listening: server.listening });
          void (async () => {
            await fastRejection;
            process.send!({ event: "delayed-close-ready" });
            await delayedRelease;
            observe("delayed-close-completed", { control, resource });
            observe("injected-sentinel-rejection", { control, resource });
            callback(error ?? new Error("INJECTED cleanup sentinel close failure"));
          })();
          return;
        }` : ""}
        if (!error && control === (fault.context || "positive") &&
          (resource === "assets" ? fault.assets : fault.sentinel)) {
          observe("injected-" + resource + "-rejection", { control, resource });
          error = new Error("INJECTED cleanup " + resource + " close failure");
        }
        callback(error);
        ${delayed ? 'if (resource === "assets") fastRejected();' : ""}
      });
    }) as typeof server.close;
  }
  let context: Awaited`);
    helper = replaceOnce(helper, '    const errors: string[] = [];', `
    observe("context-created", { control });
    context.on("close", () => observe("context-closed", { control }));
    const nativeClose = context.close.bind(context);
    context.close = async () => {
      observe("context-close-attempt", { control });
      await nativeClose();
      if (control === fault.context) {
        observe("injected-context-rejection", { control });
        throw new Error("INJECTED cleanup context close failure");
      }
    };
    const nativeNewPage = context.newPage.bind(context);
    context.newPage = async () => {
      observe("page-create-attempt", { control });
      if (fault.setup === "page") {
        observe("injected-setup-rejection", { control });
        throw new Error("INJECTED original page setup failure");
      }
      const page = await nativeNewPage();
      observe("page-created", { control });
      return page;
    };
    const errors: string[] = [];`);
    helper = replaceOnce(helper, '    context = await browser.newContext(', `
    observe("context-create-attempt", { control,
      listening: assets.listening && sentinel.listening });
    context = await browser.newContext(`);
    helper = replaceOnce(helper, '    let evidence: Awaited', `
    observe("probe-start", { control });
    let evidence: Awaited`);
    helper = replaceOnce(helper, '      assert.equal(evidence.registrations, 0);', `
      if (fault.probe && control === "positive") {
        observe("injected-probe-rejection", { control });
        throw new Error("INJECTED original probe failure");
      }
      assert.equal(evidence.registrations, 0);`);
    await writeFile(path.join(fixtures, "native-service-worker-control.ts"), observer +
      (delayed ? synchronization : "") + helper);
    let runner = await readFile(path.join(root, "scripts/test-browser-locked-service-workers.ts"), "utf8");
    runner = replaceOnce(runner, 'import { spawn } from "node:child_process";', `
// A tripwire, not a replacement child result: cleanup faults must prevent the
// package-runner branch altogether. Never launch a second fixture or the app.
const spawn = (..._args: unknown[]): never => {
  observe("unexpected-package-runner");
  throw new Error("Cleanup fault escaped the real runner gate");
};`);
    runner = replaceOnce(runner, '    version = browser.version();', `
    browser.on("disconnected", () => observe("browser-disconnected"));
    const nativeNewContext = browser.newContext.bind(browser);
    browser.newContext = async (...args: Parameters<typeof browser.newContext>) => {
      if (fault.setup === "context") {
        observe("injected-setup-rejection", { control: "positive" });
        throw new Error("INJECTED original context setup failure");
      }
      return nativeNewContext(...args);
    };
    const nativeClose = browser.close.bind(browser);
    browser.close = async () => {
      observe("browser-close-attempt");
      await nativeClose();
      if (fault.browser) {
        observe("injected-browser-rejection");
        throw new Error("INJECTED cleanup browser close failure");
      }
    };
    version = browser.version();`);
    await writeFile(path.join(scripts, "test-browser-locked-service-workers.ts"), observer + runner);
    child = spawn(path.join(root, "node_modules/.bin/node"), [
      path.join(root, "node_modules/tsx/dist/cli.mjs"),
      path.join(scripts, "test-browser-locked-service-workers.ts"), engine,
    ], {
      cwd: root,
      // Native host prerequisites only; no app secrets, .env, participant
      // profiles, preload hooks, NODE_OPTIONS or stand-in configuration.
      env: Object.fromEntries(["HOME", "PATH", "TMPDIR", "LD_LIBRARY_PATH",
        "PLAYWRIGHT_BROWSERS_PATH", "PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS",
        "MOZ_DISABLE_CONTENT_SANDBOX", "XDG_RUNTIME_DIR", "DISPLAY"]
        .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]!])),
      stdio: delayed ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child?.kill("SIGKILL"); }, 45_000);
    let code: number | null, signal: string | null;
    try {
      // Attach the close listener before synchronization so unexpected exits
      // cannot be missed. Every IPC wait races this bounded child lifetime.
      const closed = once(child, "close");
      if (delayed) {
        const nextMessage = () => Promise.race([
          once(child!, "message").then(([message]) => message),
          closed.then(() => { throw new Error(`Delayed-close child exited before handshake:\n${output}`); }),
        ]);
        assert.deepEqual(await nextMessage(), { event: "delayed-close-ready" });
        const checkpoint = nextMessage();
        child.send("checkpoint");
        assert.deepEqual(await checkpoint, { event: "checkpoint", settled: false },
          "Helper must remain pending after prompt rejection and an event-loop checkpoint");
        const held: Event[] = (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
        assert.equal(held.filter(e => e.event === "server-closed").length, 2,
          "Both real servers must close before testing the delayed callback");
        assert.equal(held.filter(e => e.event === "injected-assets-rejection").length, 1);
        assert.equal(held.filter(e => e.event === "helper-settled").length, 0);
        assert.equal(held.filter(e => e.event === "delayed-close-completed").length, 0);
        child.send("release-delayed-close");
      }
      [code, signal] = await closed;
    }
    finally { clearTimeout(timer); }
    assert.equal(timedOut, false, `Cleanup must exit naturally, not hang:\n${output}`);
    assert.equal(signal, null, output);
    assert.equal(code, 1, output);
    assert.doesNotMatch(output, new RegExp(`^PASS ${engine} .* native service-worker:`, "m"));
    assert.doesNotMatch(output, /unavailable|ReferenceError|__name|timed out|unexpected-package-runner|Cleanup fault escaped/);
    const events: Event[] = (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const matching = (event: string, control?: string, resource?: string) => events.filter(e =>
      e.event === event && (control === undefined || e.control === control) &&
      (resource === undefined || e.resource === resource));
    assert.equal(matching("unexpected-package-runner").length, 0, output);
    assert.equal(matching("browser-close-attempt").length, 1);
    assert.equal(matching("browser-disconnected").length, 1);
    const controls = matching("context-created").map(event => event.control!);
    assert.deepEqual(controls, fault.setup === "context" ? [] : fault.setup || fault.probe || fault.context === "positive" ? ["positive"] :
      ["positive", "sensitivity", "context-only", "csp-only", "sentinel-http", "sentinel-websocket"]);
    for (const control of controls) {
      assert.equal(matching("context-closed", control).length, 1, `${control}: real context closed`);
      assert.equal(matching("context-close-attempt", control).length,
        control === fault.context && !fault.probe && !fault.setup ? 2 : 1,
        `${control}: rejected normal close must retry through the real finally`);
    }
    // Setup can fail before context-created. Account for servers independently
    // rather than silently skipping their lifecycle assertions in that case.
    const serverControls = [...new Set(matching("server-listening").map(event => event.control!))];
    assert.deepEqual(serverControls, fault.setup ? ["positive"] : controls);
    for (const control of serverControls) {
      for (const resource of ["assets", "sentinel"]) {
        assert.equal(matching("server-listening", control, resource).length, 1);
        assert.equal(matching("server-close-attempt", control, resource).length, 1,
          `${control}: both real servers must be attempted despite other failures`);
        assert.equal(matching("server-closed", control, resource).length, 1);
        assert.equal(matching("server-closed", control, resource)[0].listening, false);
        if (fault[resource as "assets" | "sentinel"] && control === (fault.context || "positive")) {
          assert.ok(events.indexOf(matching("server-closed", control, resource)[0]) <
            events.indexOf(matching(`injected-${resource}-rejection`, control, resource)[0]),
          `${resource}: cleanup rejection must follow real server closure`);
        }
      }
    }
    for (const event of matching("server-listening")) {
      await assert.rejects(fetch(`http://127.0.0.1:${event.port}/control.html`, { signal: AbortSignal.timeout(1_000) }),
        (error: Error & { cause?: { code?: string } }) => error.cause?.code === "ECONNREFUSED",
        `${event.control} ${event.resource}: real socket must refuse connections`);
    }
    assert.equal(matching("injected-context-rejection").length, fault.context ? (fault.probe || fault.setup ? 1 : 2) : 0);
    assert.equal(matching("injected-assets-rejection").length, fault.assets ? 1 : 0);
    assert.equal(matching("injected-sentinel-rejection").length, fault.sentinel ? 1 : 0);
    assert.equal(matching("injected-probe-rejection").length, fault.probe ? 1 : 0);
    assert.equal(matching("injected-browser-rejection").length, fault.browser ? 1 : 0);
    assert.equal(matching("injected-setup-rejection").length, fault.setup ? 1 : 0);
    if (fault.setup) {
      assert.equal(matching("context-create-attempt").length, 1);
      assert.equal(matching("context-create-attempt")[0].listening, true,
        "Both local servers must already listen before context creation");
      const rejection = events.indexOf(matching("injected-setup-rejection")[0]);
      for (const event of matching("server-listening")) {
        assert.ok(events.indexOf(event) < rejection, "Both servers listen before setup rejects");
      }
      for (const event of matching("server-close-attempt")) {
        assert.ok(events.indexOf(event) > rejection, "Both servers close after setup rejects");
      }
      assert.equal(matching("page-create-attempt").length, fault.setup === "page" ? 1 : 0);
      assert.equal(matching("page-created").length, 0, "Setup must fail before any page exists");
      assert.equal(matching("probe-start").length, 0, "Setup must fail before any worker probe");
      assert.equal(matching("context-close-attempt").length, fault.setup === "page" ? 1 : 0);
      assert.equal(matching("context-closed").length, fault.setup === "page" ? 1 : 0);
    }
    if (delayed) {
      for (const event of ["delayed-close-held", "delayed-close-checkpoint",
        "delayed-close-completed", "aggregate-diagnostics-preserved", "helper-settled"]) {
        assert.equal(matching(event).length, 1, `${event}: exactly once`);
      }
      const position = (event: string) => events.findIndex(e => e.event === event);
      assert.ok(position("injected-assets-rejection") < position("delayed-close-checkpoint"));
      assert.ok(position("delayed-close-checkpoint") < position("delayed-close-completed"));
      assert.ok(position("delayed-close-completed") < position("aggregate-diagnostics-preserved"));
      assert.ok(position("aggregate-diagnostics-preserved") < position("helper-settled"));
    }
    // Every diagnostic must survive, not merely whichever rejection won a race.
    if (fault.context) assert.match(output, /INJECTED cleanup context close failure/);
    if (fault.assets) assert.match(output, /INJECTED cleanup assets close failure/);
    if (fault.sentinel) assert.match(output, /INJECTED cleanup sentinel close failure/);
    if (fault.probe || fault.setup) {
      const primary = fault.setup ? `INJECTED original ${fault.setup} setup failure` : "INJECTED original probe failure";
      assert.ok(output.includes(primary), output);
      assert.match(output, /AggregateError/);
      assert.ok(output.indexOf(primary) <
        output.indexOf("INJECTED cleanup"), "Original failure must remain the primary diagnostic");
    }
    if (fault.browser) {
      assert.match(output, new RegExp(`FAIL ${engine} browser cleanup`));
      assert.match(output, /INJECTED cleanup browser close failure/);
      assert.doesNotMatch(output, /\bPASS\b/, "Browser cleanup must discard all queued success lines");
    } else {
      assert.match(output, new RegExp(fault.setup || fault.probe || fault.context === "positive"
        ? `FAIL ${engine} native service-worker prerequisite/positive control\\. Not a pass\\.`
        : `FAIL ${engine} native ${fault.context}\\. Not a pass\\.`));
      assert.doesNotMatch(output, new RegExp(`^PASS ${engine} .* native ${fault.context}:`, "m"));
      if (fault.setup || fault.probe || fault.context === "positive") assert.doesNotMatch(output, /\bPASS\b/);
      else assert.match(output, new RegExp(`^PASS ${engine} .* native positive:`, "m"),
        "Earlier successful controls must not bypass the final failure gate");
    }
    console.log(`PASS injected cleanup control ${engine} ${fault.name}: exit 1, no final engine PASS or package-runner launch; all created contexts/browser and both local servers closed (not isolation evidence)`);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "close");
    }
    await rm(work, { recursive: true, force: true });
  }
}

await runCleanupLoopControl();
for (const engine of engines) {
  for (const fault of cases) await run(engine, fault);
}
