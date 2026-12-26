import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

// Synthetic reporting/control-flow evidence ONLY, not native portability or
// resource-release evidence. Exercise the actual runner loop with disposable
// engine/control/child doubles. No browser, server, app or participant data.
type CleanupFailure = "browser-close" | "both-browser-close" | "positive-context" | "later-context";

async function runCleanupLoopScenario(failure: CleanupFailure) {
  const bothFail = failure === "both-browser-close";
  const parent = path.join(root, "generated-artifacts");
  await mkdir(parent, { recursive: true });
  const work = await mkdtemp(path.join(parent, "worker-cleanup-loop-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const trace = path.join(work, "events.jsonl");
    await writeFile(path.join(work, "doubles.ts"), `
import { appendFileSync } from "node:fs";
import { EventEmitter } from "node:events";
const observe = (event: string, engine: string, control?: string) =>
  appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ event, engine, control }) + "\\n");
const failure = ${JSON.stringify(failure)};
const engine = (name: string) => ({
  async launch() {
    observe("launch", name);
    return {
      name,
      version: () => "synthetic-cleanup-loop",
      async close() {
        observe("close", name);
        if (failure === "both-browser-close" || (name === "firefox" && failure === "browser-close")) {
          observe("cleanup-rejection", name);
          throw new Error("SYNTHETIC INJECTED " + name + " cleanup rejection");
        }
      },
    };
  },
});
export const chromium = engine("chromium");
export const firefox = engine("firefox");
export const webkit = engine("webkit");
export type NativeControl = string;
export async function runNativeServiceWorkerControl(browser: { name: string }, control: string) {
  observe("control", browser.name, control);
  // Synthetic rejection at the native-control boundary only: no real context
  // exists here, so this is not evidence of native teardown or isolation.
  if (browser.name === "firefox" &&
      ((failure === "positive-context" && control === "positive") ||
       (failure === "later-context" && control === "csp-only"))) {
    observe("context-cleanup-rejection", browser.name, control);
    throw new Error("INJECTED first-engine context cleanup rejection");
  }
  return { outcome: "synthetic control only", sentinelSupported: true };
}
// The package child is also synthetic: never start the app or another browser.
export function spawn(_executable: string, args: string[]) {
  const name = args[args.length - 1];
  observe("package-child", name);
  const child = new EventEmitter();
  queueMicrotask(() => child.emit("close", 0));
  return child;
}
`);
    let runner = await readFile(path.join(root, "scripts/test-browser-locked-service-workers.ts"), "utf8");
    // Replace dependencies only; keep the real loop, finally, success buffering,
    // per-engine gate and final exit status verbatim.
    for (const [from, to] of [
      ['import { spawn } from "node:child_process";', 'import { spawn } from "./doubles";'],
      ['from "playwright-core";', 'from "./doubles";'],
      ['from "../tests/browser/locked-packages/native-service-worker-control";', 'from "./doubles";'],
    ]) {
      assert.equal(runner.split(from).length, 2, `Loop fixture anchor must be unique: ${from}`);
      runner = runner.replace(from, to);
    }
    const entry = path.join(work, "runner.ts");
    await writeFile(entry, runner);
    // Deliberately reverse catalogue order so sorting requested engines fails.
    const requested = ["firefox", "chromium"];
    child = spawn(path.join(root, "node_modules/.bin/node"), [
      path.join(root, "node_modules/tsx/dist/cli.mjs"), entry, ...requested,
    ], {
      cwd: work,
      // No app secrets, NODE_OPTIONS, preloads, browser profiles or .env.
      env: Object.fromEntries(["PATH", "TMPDIR"].filter(key => process.env[key] !== undefined)
        .map(key => [key, process.env[key]!])),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr!.setEncoding("utf8").on("data", chunk => { output += chunk; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child?.kill("SIGKILL"); }, 15_000);
    let code: number | null, signal: string | null;
    try { [code, signal] = await once(child, "close"); }
    finally { clearTimeout(timer); }
    assert.equal(timedOut, false, `Synthetic loop must exit naturally:\n${output}`);
    assert.equal(signal, null, output);
    assert.equal(code, 1, `Synthetic cleanup failures must produce exit 1:\n${output}`);
    const events = (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const controls = ["positive", "sensitivity", "context-only", "csp-only", "sentinel-http", "sentinel-websocket"];
    assert.deepEqual(events, requested.flatMap(engine => {
      const attempted = engine === "firefox" && failure === "positive-context"
        ? ["positive"] : controls;
      return [
        { event: "launch", engine },
        ...attempted.flatMap(control => [
          { event: "control", engine, control },
          ...(engine === "firefox" &&
            ((failure === "positive-context" && control === "positive") ||
             (failure === "later-context" && control === "csp-only"))
            ? [{ event: "context-cleanup-rejection", engine, control }] : []),
        ]),
        { event: "close", engine },
        ...(bothFail ? [{ event: "cleanup-rejection", engine }] : engine === "firefox"
          ? failure === "browser-close" ? [{ event: "cleanup-rejection", engine }] : []
          : [{ event: "package-child", engine }]),
      ];
    }), `${failure}: exact engine-scoped rejections; first browser cleanup precedes second engine in requested order`);
    if (failure === "browser-close" || bothFail) {
      assert.match(output, /^FAIL firefox browser cleanup/m);
      assert.match(output, /SYNTHETIC INJECTED firefox cleanup rejection/);
      assert.doesNotMatch(output, /^PASS firefox\b/m, "Failed browser cleanup must discard queued control successes");
    } else {
      assert.match(output, /INJECTED first-engine context cleanup rejection/);
      assert.match(output, failure === "positive-context"
        ? /^FAIL firefox native service-worker prerequisite\/positive control\. Not a pass\./m
        : /^FAIL firefox native csp-only\. Not a pass\./m);
      assert.doesNotMatch(output, /^FAIL firefox browser cleanup/m,
        "Context rejection must not be confused with browser.close failure");
      if (failure === "positive-context") assert.doesNotMatch(output, /^PASS firefox\b/m);
      else {
        assert.equal((output.match(/^PASS firefox .* native positive:/gm) ?? []).length, 1,
          "Later context rejection must exercise already-buffered successes");
        assert.doesNotMatch(output, /^PASS firefox .* native csp-only:/m);
      }
    }
    const finalPasses = [...output.matchAll(/^PASS (\w+) .* native service-worker:/gm)].map(match => match[1]);
    assert.deepEqual(finalPasses, bothFail ? [] : ["chromium"],
      "Only engines with successful controls and cleanup earn a final PASS");
    if (bothFail) {
      assert.deepEqual([...output.matchAll(/^FAIL (\w+) browser cleanup/gm)].map(match => match[1]),
        requested, "Both cleanup failures must be diagnosed exactly once in requested order");
      assert.match(output, /SYNTHETIC INJECTED chromium cleanup rejection/);
      assert.doesNotMatch(output, /\bPASS\b/, "Neither failed engine may emit queued or final PASS output");
      assert.equal(events.filter(event => event.event === "package-child").length, 0,
        "Neither failed cleanup may reach the package-child gate");
    } else {
      assert.doesNotMatch(output, /^FAIL chromium\b/m);
      assert.equal((output.match(/^PASS chromium .* native positive:/gm) ?? []).length, 1);
    }
    console.log(`PASS synthetic multi-engine cleanup loop (${failure}): both browser cleanups attempted in requested order, ${bothFail ? "both failures diagnosed, no package child or runner PASS" : "chromium alone earns final PASS"}, exit 1 (not native cleanup/isolation or portability evidence)`);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "close");
    }
    await rm(work, { recursive: true, force: true });
  }
}

export async function runCleanupLoopControl() {
  for (const failure of ["browser-close", "both-browser-close", "positive-context", "later-context"] as const) {
    await runCleanupLoopScenario(failure);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCleanupLoopControl();
}
