import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const engines = process.argv.slice(2);
if (!engines.length) engines.push("chromium");
for (const engine of engines) assert.ok(["chromium", "firefox", "webkit"].includes(engine), `Unknown engine: ${engine}`);

// Copy the real runner and its small local dependency graph. Only the synthetic
// worker asset changes; inserted observers record real events without replacing
// Playwright, HTTP, serviceWorker, timers, assertions or the runner's control flow.
function replaceOnce(source: string, from: string, to: string) {
  assert.equal(source.split(from).length, 2, `Observer anchor must be unique: ${from}`);
  return source.replace(from, to);
}

type Event = { event: string; [key: string]: unknown };
async function run(engine: string, fixture: string) {
  const parent = path.join(root, "generated-artifacts");
  await mkdir(parent, { recursive: true });
  const work = await mkdtemp(path.join(parent, "native-worker-failure-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const scripts = path.join(work, "scripts");
    const fixtures = path.join(work, "tests/browser/locked-packages");
    await mkdir(scripts, { recursive: true });
    await mkdir(fixtures, { recursive: true });
    const trace = path.join(work, "events.jsonl");
    const observer = `import { appendFileSync } from "node:fs";
const observe = (event: string, detail = {}) => appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ event, ...detail }) + "\\n");
let probeStarted = 0;\n`;
    for (const file of ["policy.ts", "service-workers.ts"]) {
      await writeFile(path.join(fixtures, file), await readFile(path.join(root, "tests/browser/locked-packages", file)));
    }
    await writeFile(path.join(fixtures, "service-worker.js"),
      await readFile(path.join(root, "tests/browser/locked-packages", fixture)));
    let helper = await readFile(path.join(root, "tests/browser/locked-packages/native-service-worker-control.ts"), "utf8");
    helper = replaceOnce(helper, '  const sentinel = createServer',
      `  assets.on("listening", () => observe("assets-listening", { address: assets.address() }));
  assets.on("close", () => observe("assets-closed", { listening: assets.listening }));
  const sentinel = createServer`);
    helper = replaceOnce(helper, '  let context: Awaited',
      `  sentinel.on("listening", () => observe("sentinel-listening", { address: sentinel.address() }));
  sentinel.on("close", () => observe("sentinel-closed", { listening: sentinel.listening }));
  let context: Awaited`);
    helper = replaceOnce(helper, '    const errors: string[] = [];',
      `    observe("context-created", { control });
    context.on("close", () => observe("context-closed"));
    await context.addInitScript(() => {
      (window as any).__fixturePings = [];
      navigator.serviceWorker.addEventListener("message", event => {
        (window as any).__fixturePings.push(event.data);
      });
    });
    const errors: string[] = [];`);
    helper = replaceOnce(helper, '    // Preserve the probe/normal-close failure first, then every cleanup error.',
      `    observe("probe-finished", { elapsed: performance.now() - probeStarted });
    if (context) {
      try {
        observe("native-state", await context.pages()[0].evaluate(async () => ({
          states: (await navigator.serviceWorker.getRegistrations()).map(r => ({
            active: r.active?.state, installing: r.installing?.state, waiting: r.waiting?.state,
          })),
          pings: (window as any).__fixturePings,
        })));
      } catch (error) { observe("observation-failed", { error: String(error) }); }
    }
    observe("arrivals", { arrivals, forbidden, sentinelArrivals });
    // Preserve the probe/normal-close failure first, then every cleanup error.`);
    helper = replaceOnce(helper, '    let evidence: Awaited',
      `    probeStarted = performance.now();
    let evidence: Awaited`);
    await writeFile(path.join(fixtures, "native-service-worker-control.ts"), observer + helper);
    let runner = await readFile(path.join(root, "scripts/test-browser-locked-service-workers.ts"), "utf8");
    runner = replaceOnce(runner, '    version = browser.version();',
      `    browser.on("disconnected", () => observe("browser-disconnected"));
    version = browser.version();`);
    await writeFile(path.join(scripts, "test-browser-locked-service-workers.ts"), observer + runner);
    const started = performance.now();
    child = spawn(path.join(root, "node_modules/.bin/node"), [
      path.join(root, "node_modules/tsx/dist/cli.mjs"),
      path.join(scripts, "test-browser-locked-service-workers.ts"), engine,
    ], {
      cwd: root,
      // Allow only native host prerequisites, never app credentials, profiles,
      // NODE_OPTIONS, preload hooks, .env or runner stand-in configuration.
      env: Object.fromEntries(["HOME", "PATH", "TMPDIR", "LD_LIBRARY_PATH",
        "PLAYWRIGHT_BROWSERS_PATH", "PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS",
        "MOZ_DISABLE_CONTENT_SANDBOX", "XDG_RUNTIME_DIR", "DISPLAY"]
        .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]!])),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child?.kill("SIGKILL"); }, 25_000);
    let code: number | null, signal: string | null;
    try { [code, signal] = await once(child, "close"); }
    finally { clearTimeout(timer); }
    const elapsed = performance.now() - started;
    assert.equal(timedOut, false, `Runner must exit naturally within the outer deadline:\n${output}`);
    assert.equal(signal, null, output);
    assert.equal(code, 1, output);
    assert.match(output, new RegExp(`FAIL ${engine} native service-worker prerequisite/positive control\\. Not a pass\\.`));
    assert.doesNotMatch(output, /\bPASS\b|native (?:sensitivity|context-only|csp-only)|real package-runner service-worker policy/);
    const expectedDiagnostic = fixture === "service-worker-invalid-reply.js" ? /Invalid worker reply/
      : /Native service-worker probe timed out\. Not a pass\.|Positive registration failed:/;
    assert.match(output, expectedDiagnostic);
    assert.doesNotMatch(output, /unavailable|__name|ReferenceError|Positive worker cleanup failed/);
    const events: Event[] = (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.event), [
      "assets-listening", "sentinel-listening", "context-created", "probe-finished", "native-state",
      "arrivals", "context-closed", "assets-closed", "sentinel-closed", "browser-disconnected",
    ], JSON.stringify(events));
    assert.equal(events[2].control, "positive");
    const probeElapsed = events[3].elapsed as number;
    assert.ok(probeElapsed < 12_000, `Ten-second native probe deadline plus scheduling tolerance: ${probeElapsed}ms`);
    assert.deepEqual(events[5], {
      event: "arrivals", arrivals: ["GET /control.html", "GET /service-worker.js"],
      forbidden: [], sentinelArrivals: [],
    });
    assert.equal(events[7].listening, false);
    assert.equal(events[8].listening, false);
    // Confirm both real sockets are no longer listening, not just close logs.
    for (const event of events.slice(0, 2)) {
      const { port } = event.address as { port: number };
      await assert.rejects(fetch(`http://127.0.0.1:${port}/control.html`, { signal: AbortSignal.timeout(1_000) }),
        /fetch failed/);
    }
    if (fixture === "service-worker-no-reply.js") {
      assert.match(output, /Native service-worker probe timed out\. Not a pass\./);
      assert.ok(probeElapsed >= 10_000, `Silent worker must reach the actual probe deadline: ${probeElapsed}ms`);
      assert.deepEqual(events[4], {
        event: "native-state", states: [{ active: "activated" }], pings: ["fixture-ping-received"],
      });
    } else if (fixture === "service-worker-invalid-reply.js") {
      assert.doesNotMatch(output, /Native service-worker probe timed out|Positive registration failed/);
      assert.ok(probeElapsed < 10_000, `Invalid reply must reject before the native deadline: ${probeElapsed}ms`);
      assert.deepEqual(events[4], {
        event: "native-state", states: [{ active: "activated" }], pings: ["fixture-invalid-reply-sent"],
      });
    } else {
      assert.ok(elapsed < 20_000, `Installation failure must not hang: ${elapsed}ms`);
      assert.deepEqual(events[4], { event: "native-state", states: [], pings: ["fixture-install-rejected"] });
    }
    console.log(`PASS failure control ${engine} ${fixture}: prerequisite rejected in ${Math.round(elapsed)}ms; no engine PASS/blocking claim; native context, browser and both servers closed`);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "close");
    }
    await rm(work, { recursive: true, force: true });
  }
}

for (const engine of engines) {
  for (const fixture of ["service-worker-no-reply.js", "service-worker-install-fails.js",
    "service-worker-invalid-reply.js"]) {
    await run(engine, fixture);
  }
}
