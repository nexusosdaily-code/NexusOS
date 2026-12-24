import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COLLECTION_V0_1_PROGRAM_IDS, MAP_PROGRAM_IDS } from "../shared/wls-library-catalogue";

const root = fileURLToPath(new URL("../", import.meta.url));
const node = path.join(root, "node_modules/.bin/node");
const engines = ["chromium", "firefox", "webkit"];
type Event = { event: string; engine?: string; checks?: string[]; url?: string; method?: string; programIds?: string[]; pattern?: string; serviceWorkers?: unknown };
let directory: string;
let executable: string;
const contextMutations = [
  { name: "missing option", call: "browser.newContext({})", serviceWorkers: undefined },
  { name: "allow option", call: 'browser.newContext({ serviceWorkers: "allow" })', serviceWorkers: "allow" },
  { name: "missing options argument", call: "browser.newContext()", serviceWorkers: undefined },
];
const mutatedExecutables = new Map<string, string>();

async function compileRunner(destination: string, mutation?: { from: string; to: string }) {
  // Compile the unchanged real entrypoint, replacing only the Vite and
  // Playwright boundaries and observing the real HTTP sentinel. Its argument parsing, assertions, PASS logging,
  // unavailable error wrapping, sentinel and cleanup all remain real.
  // Negative controls change only disposable compilation input, never the real
  // runner file, to detect weakened interception and context-option contracts.
  const bundle = await build({
    absWorkingDir: root,
    entryPoints: ["scripts/test-browser-locked-packages.ts"],
    bundle: true, platform: "node", format: "esm", target: "node22", write: false,
    plugins: [{
      name: "disposable-runner-boundaries",
      setup(builder) {
        if (mutation) builder.onLoad({ filter: /scripts\/test-browser-locked-packages\.ts$/ }, async args => {
          const source = await readFile(args.path, "utf8");
          expect(source.split(mutation.from)).toHaveLength(2);
          return { contents: source.replace(mutation.from, mutation.to), loader: "ts" };
        });
        const standins = path.join(root, "tests/browser/locked-packages/runner-standins.ts");
        builder.onResolve({ filter: /^(vite|playwright-core)$/ }, () => ({
          path: standins,
        }));
        builder.onResolve({ filter: /^node:http$/ }, args =>
          args.importer === standins ? undefined : { path: standins });
      },
    }],
  });
  await writeFile(destination, bundle.outputFiles[0].text);
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "locked-runner-controls-"));
  executable = path.join(directory, "runner.mjs");
  await compileRunner(executable);
  for (const [index, mutation] of contextMutations.entries()) {
    for (const affectedEngine of ["all", ...engines]) {
      const target = path.join(directory, `runner-context-${index}-${affectedEngine}.mjs`);
      await compileRunner(target, {
        from: 'browser.newContext({ serviceWorkers: "block" })',
        // Keep earlier engines unchanged so a real prior PASS cannot conceal
        // the later engine's option-contract failure.
        to: affectedEngine === "all" ? mutation.call
          : `(name === ${JSON.stringify(affectedEngine)} ? ${mutation.call} : browser.newContext({ serviceWorkers: "block" }))`,
      });
      mutatedExecutables.set(`${mutation.name}:${affectedEngine}`, target);
    }
  }
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function run(args: string[], modes: Record<string, string> = {}, entrypoint = executable) {
  const work = await mkdtemp(path.join(directory, "case-"));
  const trace = path.join(work, "events.jsonl");
  const child = spawn(node, [entrypoint, ...args], {
    cwd: root,
    // No secrets, app configuration, inherited NODE_OPTIONS, library-path or
    // browser overrides. No browser executable/cache is used or modified.
    env: {
      HOME: work, TMPDIR: work, NO_COLOR: "1",
      LOCKED_RUNNER_TRACE: trace, LOCKED_RUNNER_MODES: JSON.stringify(modes),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, 10_000);
  try {
    const [code, signal] = await once(child, "close");
    expect(timedOut, `Runner did not exit naturally:\n${output}`).toBe(false);
    expect(signal, output).toBeNull();
    expect(typeof code, output).toBe("number");
    let events: Event[] = [];
    try {
      events = (await readFile(trace, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const isSentinelLifecycle = (event: Event) => ["sentinel-listening", "sentinel-close"].includes(event.event);
    const sentinelEvents = events.filter(isSentinelLifecycle);
    // Every injected build failure stops before sentinel creation. Setup and
    // browser failures still require both actual listening and actual closure.
    expect(sentinelEvents, output).toEqual(events.some(event => event.event === "build") && !modes.build
      ? [{ event: "sentinel-listening" }, { event: "sentinel-close" }]
      : []);
    if (sentinelEvents.length) expect(events.at(-1), output).toEqual({ event: "sentinel-close" });
    return { code, output, events: events.filter(event => !isSentinelLifecycle(event)) };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "close");
    }
    await rm(work, { recursive: true, force: true });
  }
}

const launches = (events: Event[]) => events.filter(event => event.event === "launch").map(event => event.engine);
const passes = (output: string) => [...output.matchAll(/^PASS (\w+) /gm)].map(match => match[1]);
function expectFailure(result: Awaited<ReturnType<typeof run>>, passed: string[] = []) {
  expect(result.code, result.output).not.toBe(0);
  expect(passes(result.output), result.output).toEqual(passed);
  if (!passed.length) expect(result.output).not.toMatch(/\bPASS\b/);
}

describe("Locked package runner reporting (stand-ins, not native browser coverage)", () => {
  for (const engine of engines) {
    it(`requires catch-all HTTP and WebSocket interception before ${engine} page creation`, async () => {
      const result = await run([engine], { [engine]: "interception-contract" });
      expect(result.code, result.output).toBe(0);
      expect(passes(result.output)).toEqual([engine]);
      expect(result.events).toEqual([
        { event: "build" }, { event: "launch", engine },
        { event: "http-registration", engine, pattern: "**/*" },
        { event: "websocket-registration", engine, pattern: "**/*" },
        { event: "interception-ready", engine }, { event: "evaluate", engine },
        { event: "context-close", engine }, { event: "browser-close", engine },
      ]);
    });
  }

  for (const [api, label] of [["route", "HTTP"], ["routeWebSocket", "WebSocket"]]) {
    for (const omitted of [false, true]) {
      it(`rejects a disposable runner with ${omitted ? "omitted" : "narrowed"} ${label} interception before handler invocation`, async () => {
        // Mutate only an in-memory compilation input, never the production
        // runner. No browser or actual forbidden network request is needed.
        const mutant = path.join(directory, `${api}-${omitted ? "omitted" : "narrowed"}.mjs`);
        const registration = `await context.${api}("**/*",`;
        await compileRunner(mutant, {
          from: registration,
          to: omitted ? `if (false) ${registration}` : `await context.${api}("**/index.html",`,
        });
        const result = await run(["chromium", "firefox"], { chromium: "interception-contract" }, mutant);
        expectFailure(result);
        expect(result.output).toContain(omitted
          ? `${label} interception must be registered before newPage`
          : `${label} interception must register the catch-all pattern`);
        expect(result.output).not.toContain("unavailable");
        expect(result.events).toEqual([
          { event: "build" }, { event: "launch", engine: "chromium" },
          ...(api === "routeWebSocket" ? [
            { event: "http-registration", engine: "chromium", pattern: "**/*" },
          ] : []),
          ...(api === "route" && omitted ? [
            { event: "websocket-registration", engine: "chromium", pattern: "**/*" },
          ] : []),
          { event: "browser-close", engine: "chromium" },
        ]);
      });
    }
  }
  describe("service-worker option contract (not native service-worker isolation evidence)", () => {
    it.each(engines)("requires block from the unchanged runner for %s", async engine => {
      const result = await run([engine], { [engine]: "service-worker-options" });
      expect(result.code, result.output).toBe(0);
      expect(passes(result.output)).toEqual([engine]);
      expect(result.events).toEqual([
        { event: "build" }, { event: "launch", engine },
        { event: "service-worker-options", engine, serviceWorkers: "block" },
        { event: "evaluate", engine },
        { event: "context-close", engine }, { event: "browser-close", engine },
      ]);
    });

    for (const mutation of contextMutations) {
      for (const priorPass of [false, true]) {
        for (const cleanupFails of [false, true]) {
          it.each(engines)(`rejects ${mutation.name} for %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}${cleanupFails ? " with browser-close failure" : ""}`, async engine => {
            const priorEngine = engines.find(candidate => candidate !== engine)!;
            const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
            const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
            const result = await run(requested, {
              [engine]: `service-worker-options${cleanupFails ? "+browser-close" : ""}`,
            }, mutatedExecutables.get(`${mutation.name}:${priorPass ? engine : "all"}`)!);
            // run() requires natural exit and actual sentinel listening/closure.
            // No service-worker registration or native browser behavior is exercised.
            expectFailure(result, priorPass ? [priorEngine] : []);
            const optionDiagnostic = "Runner context must block service workers (option contract only)";
            expect(result.output).toContain(cleanupFails
              ? `Synthetic ${engine} browser close failure`
              : optionDiagnostic);
            // A rejecting browser finally masks the assertion, but must not
            // erase the option-rejection trace or turn a prior PASS into success.
            if (cleanupFails) expect(result.output).not.toContain(optionDiagnostic);
            expect(result.output).not.toContain("unavailable");
            expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
              ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
              : []);
            expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
            expect(result.events).toEqual([
              { event: "build" },
              ...(priorPass ? [
                { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
                { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
              ] : []),
              { event: "launch", engine },
              { event: "service-worker-options", engine, ...(mutation.serviceWorkers === undefined
                ? {} : { serviceWorkers: mutation.serviceWorkers }) },
              { event: "browser-close", engine },
            ]);
          });
        }
      }
    }
  });
  const brokenBuilds = [
    { mode: "rejected", diagnostic: "Synthetic Vite build rejected" },
    ...["wls-library.ts", "wls-collection-vm.ts", "wls-map-vm.ts"].flatMap(file => [
      { mode: `missing-anchor:${file}`, diagnostic: `Observer anchor changed in ${path.join(root, "shared", file)}` },
      { mode: `missing-observer:${file}`, diagnostic: "Source loader and both VM observers must be installed" },
    ]),
    { mode: "array-bundle", diagnostic: "AssertionError" },
    { mode: "missing-output", diagnostic: "AssertionError" },
    { mode: "invalid-output", diagnostic: "TypeError" },
    { mode: "invalid-asset", diagnostic: "TypeError" },
  ];
  for (const args of [[], engines]) {
    for (const { mode, diagnostic } of brokenBuilds) {
      it(`rejects build ${mode} before any engine launch (${args.join(",") || "default"})`, async () => {
        const result = await run(args, { build: mode });
        expectFailure(result);
        expect(result.output).toContain(diagnostic);
        expect(result.output).not.toContain("unavailable");
        expect(launches(result.events)).toEqual([]);
        expect(result.events).toEqual([{ event: "build" }]);
      });
    }
  }

  for (const mode of ["missing", "host-library"]) {
    it(`default Chromium ${mode} is unavailable without falling back to another engine`, async () => {
      const result = await run([], { chromium: mode });
      // run() requires natural exit and the actual sentinel's listening/close events.
      expectFailure(result);
      expect(result.output).toContain("Requested chromium unavailable; install its Playwright browser and host libraries. Not a pass.");
      expect(result.output).toContain(mode === "missing"
        ? "Executable doesn't exist at /disposable/chromium/browser"
        : "error while loading shared libraries: libFixtureMissing.so");
      expect(launches(result.events)).toEqual(["chromium"]);
      expect(result.events).toEqual([{ event: "build" }, { event: "launch", engine: "chromium" }]);
    });
  }

  for (const engine of engines) {
    for (const mode of ["missing", "host-library"]) {
      it(`${engine} ${mode} is unavailable, never a pass`, async () => {
        const result = await run([engine], { [engine]: mode });
        expectFailure(result);
        expect(result.output).toContain(`Requested ${engine} unavailable; install its Playwright browser and host libraries. Not a pass.`);
        expect(result.output).toContain(mode === "missing"
          ? `Executable doesn't exist at /disposable/${engine}/browser`
          : "error while loading shared libraries: libFixtureMissing.so");
        expect(result.events).toEqual([{ event: "build" }, { event: "launch", engine }]);
      });
    }
  }

  for (const engine of engines) {
    for (const pathname of ["/", "/index.html"]) {
      for (const method of ["GET", "HEAD"]) {
        for (const priorPass of [false, true]) {
          const deliveryMode = `delivery-rejection-${pathname === "/" ? "root" : "index"}-${method}`;
          it.each([deliveryMode, `${deliveryMode}+browser-close`])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
            const priorEngine = engines.find(candidate => candidate !== engine)!;
            const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
            const result = await run(priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine], {
              [engine]: mode,
            });
            // run() requires natural exit and actual sentinel closure, even if
            // browser cleanup masks the original delivery rejection.
            expectFailure(result, priorPass ? [priorEngine] : []);
            expect(result.output).toContain(mode.includes("browser-close")
              ? `Synthetic ${engine} browser close failure`
              : `Synthetic ${engine} route.fulfill delivery failure`);
            expect(result.output).not.toContain("unavailable");
            expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
              ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
              : []);
            expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
            const navigation = result.events.find(event => event.event === "local-navigation");
            expect(navigation?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
            const url = new URL(pathname, navigation!.url).href;
            // Fulfillment, not an abort or forwarded request, must fail. Exact
            // ordering also excludes affected-engine cleanup success or later launches.
            expect(result.events).toEqual([
              { event: "build" },
              ...(priorPass ? [
                { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
                { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
              ] : []),
              { event: "launch", engine },
              { event: "local-navigation", engine, url: navigation!.url },
              { event: "evaluate", engine },
              { event: deliveryMode, engine, url, method },
              { event: "fulfill-attempt", engine, url, method },
              { event: "browser-close", engine },
            ]);
          });
        }
      }
    }

    for (const request of [
      { mode: "local-missing-asset", pathname: "/missing.js", method: "GET", search: "" },
      ...["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"].map(method => ({
        mode: `local-method-${method}`, pathname: "/index.html", method, search: "",
      })),
      ...["GET", "HEAD"].map(method => ({
        mode: `local-query-${method}`, pathname: "/index.html", method, search: "?synthetic=1",
      })),
    ]) {
      for (const priorPass of [false, true]) {
        it.each([request.mode, `${request.mode}+browser-close`])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
          const priorEngine = engines.find(candidate => candidate !== engine)!;
          const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
          const result = await run(priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine], {
            [engine]: mode,
          });
          // run() verifies natural exit and the real sentinel's closure, even
          // when a cleanup rejection masks the forbidden-request assertion.
          expectFailure(result, priorPass ? [priorEngine] : []);
          expect(result.output).toContain(mode.includes("browser-close")
            ? `Synthetic ${engine} browser close failure`
            : "No API, socket or external attempts");
          expect(result.output).not.toContain("unavailable");
          expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
            ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
            : []);
          const navigation = result.events.find(event => event.event === "local-navigation");
          expect(navigation?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
          const url = new URL(request.pathname + request.search, navigation!.url).href;
          if (!mode.includes("browser-close")) expect(result.output).toContain(url);
          expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
          // A valid asset and empty query isolate the method gate; GET and an
          // existing asset isolate the other gates. Require the actual handler
          // abort, not merely the stand-in's defensive fulfill rejection.
          expect(result.events).toEqual([
            { event: "build" },
            ...(priorPass ? [
              { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
              { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
            ] : []),
            { event: "launch", engine },
            { event: "local-navigation", engine, url: navigation!.url },
            { event: "evaluate", engine },
            { event: request.mode, engine, url, method: request.method },
            { event: "request-abort", engine },
            { event: "browser-close", engine },
          ]);
        });
      }
    }

    for (const priorPass of [false, true]) {
      it.each(["forwarded-request", "forwarded-request+browser-close"])(`rejects ${engine} %s from real sentinel arrivals after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and actual sentinel listening/closure,
        // including when browser cleanup replaces the arrivals diagnostic.
        expectFailure(result, priorPass ? [priorEngine] : []);
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : "No requests forwarded, even to the loopback sentinel");
        if (!mode.includes("browser-close")) {
          expect(result.output).toContain("/synthetic-forwarded-request");
        }
        expect(result.output).not.toContain("No API, socket or external attempts");
        expect(result.output).not.toContain("unavailable");
        const checks = Array.from({ length: 7 }, (_, i) => `synthetic reporting control ${i + 1}`);
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? checks.map(check => `  PASS ${check}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // No forbidden route/socket events: the actual HTTP 403 precedes valid
        // evidence, then browser finally cleanup, never successful context cleanup
        // or a launch of the remaining requested engine.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: "forwarded-request", engine }, { event: "sentinel-arrival", engine },
          { event: "forwarded-response-403", engine },
          { event: "forwarded-evidence", engine, checks },
          { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      for (const blocked of ["forbidden-request", "forbidden-websocket"]) {
        it.each([blocked, `${blocked}+browser-close`])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
          const priorEngine = engines.find(candidate => candidate !== engine)!;
          const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
          const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
          const result = await run(requested, { [engine]: mode });
          // run() requires natural exit and the actual sentinel's listening/close
          // events, even if rejecting browser cleanup replaces the diagnostic.
          expectFailure(result, priorPass ? [priorEngine] : []);
          expect(result.output).toContain(mode.includes("browser-close")
            ? `Synthetic ${engine} browser close failure`
            : "No API, socket or external attempts");
          if (!mode.includes("browser-close")) {
            expect(result.output).toContain(blocked === "forbidden-request"
              ? "https://blocked.invalid/synthetic-request"
              : "wss://blocked.invalid/synthetic-socket");
          }
          expect(result.output).not.toContain("unavailable");
          expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
            ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
            : []);
          expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
          // Trace both injection and the real handler's abort/close callback:
          // browser finally cleanup must follow, without context success cleanup.
          expect(result.events).toEqual([
            { event: "build" },
            ...(priorPass ? [
              { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
              { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
            ] : []),
            { event: "launch", engine }, { event: "evaluate", engine },
            { event: blocked, engine },
            { event: blocked === "forbidden-request" ? "request-abort" : "socket-close", engine },
            { event: "browser-close", engine },
          ]);
        });
      }
      it.each(["request-abort-rejection", "request-abort-rejection+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and actual sentinel listening/closure,
        // including when browser cleanup masks the rejected cancellation.
        expectFailure(result, priorPass ? [priorEngine] : []);
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : `Synthetic ${engine} route.abort failure`);
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // Require the registered handler to attempt cancellation, not a direct
        // evaluate rejection. Failed abort must not record successful cancellation
        // or reach context success cleanup, PASS reporting or a later launch.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: "forbidden-request", engine },
          { event: "request-abort-attempt", engine },
          { event: "browser-close", engine },
        ]);
      });
      it.each(["sentinel-arrival", "sentinel-arrival+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"} despite otherwise-valid evidence`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and the real sentinel's listening/close events.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // Browser cleanup may mask the arrival assertion, but never its actual
        // server-side trace or the consumed response before valid evidence.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : "No requests forwarded, even to the loopback sentinel");
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "sentinel-arrival", engine },
          { event: "sentinel-response-consumed", engine }, { event: "evaluate", engine },
          // The arrival assertion precedes context.close; browser finally cleanup
          // must still run, and no later requested engine may launch.
          { event: "browser-close", engine },
        ]);
      });
      it.each(["sentinel-upgrade", "sentinel-upgrade+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"} despite otherwise-valid evidence`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural nonzero exit and actual sentinel closure, not
        // timeout-driven cleanup. Browser close may mask the arrival assertion.
        expectFailure(result, priorPass ? [priorEngine] : []);
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : "No requests forwarded, even to the loopback sentinel");
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "sentinel-upgrade", engine },
          { event: "sentinel-socket-destroy", engine }, { event: "sentinel-socket-close", engine },
          // Await the actual server socket close before returning valid evidence.
          // No ordinary HTTP arrival or intercepted forbidden-attempt callback
          // may substitute for the upgrade handler, and no later engine launches.
          { event: "evaluate", engine }, { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["navigation-rejection", "navigation-rejection+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"} without running readiness or evidence`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and the actual HTTP sentinel's listening/close events.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // Rejecting browser cleanup may mask the navigation diagnostic, but
        // never the rejection trace or turn this engine into a pass.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : `Synthetic ${engine} page.goto navigation failure`);
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // Readiness and evaluate would succeed if reached. Neither may execute
        // after navigation fails, and no later requested engine may launch.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "navigation-rejection", engine },
          { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["readiness-timeout", "readiness-timeout+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"} without evaluating evidence`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() also requires natural exit and real sentinel listening/closure.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // A rejecting finally can replace the readiness diagnostic. Require
        // the cleanup diagnostic and the readiness rejection trace in that case.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : `Synthetic ${engine} page.waitForFunction fixture readiness timeout`);
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // The affected engine must never reach evaluate, even though the stand-in
        // would return valid collection evidence if it were called.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "readiness-timeout", engine },
          { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["version", "version+browser-close"])(`rejects ${engine} %s after valid evidence and ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and the real sentinel's listening/close events.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // A rejecting finally can replace the version diagnostic. Require the
        // cleanup diagnostic in that case and both failure traces below.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : `Synthetic ${engine} browser.version failure`);
        expect(result.output).not.toContain("unavailable");
        // Only the earlier successful engine may report its seven check groups.
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // evaluate returns the normal, valid manifest/source digests and checks.
        // Identification fails before context.close, but browser finally cleanup
        // and the real sentinel's listening/close events (checked by run) must hold.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: "version", engine }, { event: "browser-close", engine },
        ]);
      });
    }

    for (const { mode, diagnostic } of [
      { mode: "new-context", diagnostic: "newContext" },
      { mode: "route-setup", diagnostic: "route setup" },
      { mode: "websocket-setup", diagnostic: "routeWebSocket setup" },
      { mode: "new-page", diagnostic: "newPage" },
      { mode: "new-context+browser-close", diagnostic: "browser close" },
      { mode: "route-setup+browser-close", diagnostic: "browser close" },
      { mode: "websocket-setup+browser-close", diagnostic: "browser close" },
      { mode: "new-page+browser-close", diagnostic: "browser close" },
    ]) {
      for (const priorPass of [false, true]) {
        it(`rejects ${engine} ${mode} after ${priorPass ? "a prior engine PASS" : "no prior PASS"} and closes the browser and sentinel`, async () => {
          const priorEngine = engines.find(candidate => candidate !== engine)!;
          const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
          const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
          const result = await run(requested, { [engine]: mode });
          expectFailure(result, priorPass ? [priorEngine] : []);
          const [setupMode] = mode.split("+");
          // A rejecting finally replaces the setup error. Require its diagnostic
          // and the setup trace below, rather than requiring both error messages.
          expect(result.output).toContain(`Synthetic ${engine} ${diagnostic} failure`);
          expect(result.output).not.toContain("unavailable");
          // A previous engine's success must not hide any extra check-group
          // PASS from the engine whose setup failed.
          expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
            ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
            : []);
          expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
          expect(result.events).toEqual([
            { event: "build" },
            ...(priorPass ? [
              { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
              { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
            ] : []),
            { event: "launch", engine }, { event: setupMode, engine },
            { event: "browser-close", engine },
          ]);
        });
      }
    }

    for (const mode of ["context-close", "browser-close", "context-close+browser-close"]) {
      for (const priorPass of [false, true]) {
        it(`rejects ${engine} ${mode} after valid evidence and ${priorPass ? "a prior engine PASS" : "no prior PASS"} and closes the sentinel`, async () => {
          const priorEngine = engines.find(candidate => candidate !== engine)!;
          const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
          const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
          const result = await run(requested, { [engine]: mode });
          // run() requires natural exit and actual HTTP sentinel listening/closure.
          expectFailure(result, priorPass ? [priorEngine] : []);
          // Browser cleanup masks a rejected context.close. Require the surviving
          // diagnostic and the context rejection trace, not both error messages.
          expect(result.output).toContain(`Synthetic ${engine} ${mode === "context-close" ? "context" : "browser"} close failure`);
          expect(result.output).not.toContain("unavailable");
          expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
            ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
            : []);
          expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
          expect(result.events).toEqual([
            { event: "build" },
            ...(priorPass ? [
              { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
              { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
            ] : []),
            { event: "launch", engine }, { event: "evaluate", engine },
            { event: "context-close", engine },
            ...(mode.includes("context-close") ? [{ event: "context-close-rejection", engine }] : []),
            { event: "browser-close", engine },
          ]);
        });
      }
    }

    for (const [kind, ids, otherIds] of [
      ["collection", COLLECTION_V0_1_PROGRAM_IDS, MAP_PROGRAM_IDS],
      ["map", MAP_PROGRAM_IDS, COLLECTION_V0_1_PROGRAM_IDS],
    ] as const) {
      const membershipCases = [
        { suffix: "empty", programIds: [] },
        { suffix: "omitted", programIds: ids.slice(0, -1) },
        { suffix: "duplicate", programIds: [ids[0], ids[0], ...ids.slice(2)] },
        { suffix: "extra-duplicate", programIds: [...ids, ids[0]] },
        { suffix: "wrong-catalogue", programIds: [otherIds[0], ...ids.slice(1)] },
        { suffix: "missing-list", programIds: undefined },
      ];
      for (const priorPass of [false, true]) {
        for (const cleanupFails of [false, true]) {
          it.each(membershipCases)(`rejects ${engine} ${kind} source membership $suffix after ${priorPass ? "a prior engine PASS" : "no prior PASS"}${cleanupFails ? " with browser-close failure" : ""}`, async ({ suffix, programIds }) => {
            const priorEngine = engines.find(candidate => candidate !== engine)!;
            const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
            const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
            const mutation = `${kind}-programs-${suffix}`;
            const result = await run(requested, { [engine]: mutation + (cleanupFails ? "+browser-close" : "") });
            expectFailure(result, priorPass ? [priorEngine] : []);
            expect(result.output).toContain(cleanupFails
              ? `Synthetic ${engine} browser close failure`
              : `Browser/Node ${kind} source catalogue membership`);
            expect(result.output).not.toContain("unavailable");
            const checks = Array.from({ length: 7 }, (_, i) => `synthetic reporting control ${i + 1}`);
            expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
              ? checks.map(check => `  PASS ${check}`) : []);
            expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
            // run() also proves natural process exit and real sentinel closure.
            // Failure still closes the browser, even when that close rejects.
            expect(result.events).toEqual([
              { event: "build" },
              ...(priorPass ? [
                { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
                { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
              ] : []),
              { event: "launch", engine }, { event: "evaluate", engine },
              { event: mutation, engine, checks, ...(programIds ? { programIds } : {}) },
              { event: "browser-close", engine },
            ]);
          });
        }
      }
      it(`accepts reordered exact ${kind} source membership for ${engine}`, async () => {
        const result = await run([engine], { [engine]: `${kind}-programs-reordered` });
        expect(result.code, result.output).toBe(0);
        expect(passes(result.output)).toEqual([engine]);
        expect(result.output.match(/^  PASS /gm)).toHaveLength(7);
        expect(result.events).toContainEqual({
          event: `${kind}-programs-reordered`, engine,
          checks: Array.from({ length: 7 }, (_, i) => `synthetic reporting control ${i + 1}`),
          programIds: [...ids].reverse(),
        });
        expect(result.events.slice(-2)).toEqual([
          { event: "context-close", engine }, { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["map-manifest-digest", "map-manifest-digest+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and the real sentinel's listening/closure.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // A rejecting finally may replace the parity diagnostic, but not the
        // trace proving mapLocked.manifestSha256 was corrupted before return.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : "Browser/Node map manifest SHA-256 parity");
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: "map-manifest-digest", engine }, { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["collection-manifest-digest", "collection-source-digest", "map-digest", "check-count"])(`rejects ${engine} %s+browser-close after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: `${mode}+browser-close` });
        // run() requires natural exit and the real sentinel's listening/closure.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // The rejecting finally replaces the evidence assertion diagnostic. The
        // trace must still prove corrupt or shortened evidence was returned.
        expect(result.output).toContain(`Synthetic ${engine} browser close failure`);
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: mode, engine, ...(mode === "check-count" ? {
            checks: Array.from({ length: 6 }, (_, i) => `synthetic reporting control ${i + 1}`),
          } : {}) },
          { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it(`rejects ${engine} check-count+browser-close after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async () => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: "check-count+browser-close" });
        // run() requires natural exit and the real sentinel's listening/closure.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // Cleanup masks the assertion diagnostic, so require the actual shortened list below.
        expect(result.output).toContain(`Synthetic ${engine} browser close failure`);
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          {
            event: "check-count", engine,
            checks: Array.from({ length: 6 }, (_, i) => `synthetic reporting control ${i + 1}`),
          },
          { event: "browser-close", engine },
        ]);
      });
    }

    for (const priorPass of [false, true]) {
      it.each(["assertion", "assertion+browser-close"])(`rejects ${engine} %s after ${priorPass ? "a prior engine PASS" : "no prior PASS"}`, async mode => {
        const priorEngine = engines.find(candidate => candidate !== engine)!;
        const laterEngine = engines.find(candidate => candidate !== engine && candidate !== priorEngine)!;
        const requested = priorPass ? [priorEngine, engine, laterEngine] : [engine, laterEngine];
        const result = await run(requested, { [engine]: mode });
        // run() requires natural exit and actual HTTP sentinel listening/closure.
        expectFailure(result, priorPass ? [priorEngine] : []);
        // Browser cleanup replaces the evaluate rejection diagnostic. Require
        // the surviving error and the explicit rejection trace, not both errors.
        expect(result.output).toContain(mode.includes("browser-close")
          ? `Synthetic ${engine} browser close failure`
          : "Synthetic browser assertion: map entries differ");
        expect(result.output).not.toContain("unavailable");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(priorPass
          ? Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`)
          : []);
        expect(launches(result.events)).toEqual(priorPass ? [priorEngine, engine] : [engine]);
        // Unlike corrupt-evidence cases, evaluate itself rejects before the
        // runner can inspect evidence or reach context.close or any PASS output.
        expect(result.events).toEqual([
          { event: "build" },
          ...(priorPass ? [
            { event: "launch", engine: priorEngine }, { event: "evaluate", engine: priorEngine },
            { event: "context-close", engine: priorEngine }, { event: "browser-close", engine: priorEngine },
          ] : []),
          { event: "launch", engine }, { event: "evaluate", engine },
          { event: "assertion-rejection", engine }, { event: "browser-close", engine },
        ]);
      });
    }

    for (const [mode, error] of [
      ["collection-manifest-digest", "Browser/Node manifest SHA-256 parity"],
      ["collection-source-digest", "Browser/Node source SHA-256 parity: string.contains"],
      ["map-digest", "Browser/Node map source SHA-256 parity: map.empty"],
      ["check-count", "AssertionError"],
    ]) {
      it(`rejects ${engine} ${mode} without printing PASS and closes the browser`, async () => {
        const result = await run([engine], { [engine]: mode });
        expectFailure(result);
        expect(result.output).toContain(error);
        expect(result.output).not.toContain("unavailable");
        expect(result.events).toEqual([
          { event: "build" }, { event: "launch", engine },
          { event: "evaluate", engine },
          ...(["collection-manifest-digest", "collection-source-digest", "map-digest"].includes(mode)
            ? [{ event: mode, engine }] : []),
          ...(mode === "check-count" ? [{
            event: "check-count", engine,
            checks: Array.from({ length: 6 }, (_, i) => `synthetic reporting control ${i + 1}`),
          }] : []),
          { event: "browser-close", engine },
        ]);
      });
    }
  }

  for (const args of [["safari"], ["Firefox"], ["__proto__"], ["chromium", "invalid"], ["--help"]]) {
    it(`rejects invalid arguments ${JSON.stringify(args)} before building or launching`, async () => {
      const result = await run(args);
      expectFailure(result);
      expect(result.output).toContain(`Unknown browser: ${args.at(-1)}`);
      expect(result.events).toEqual([]);
    });
  }

  it("defaults to Chromium only, with no Firefox/WebKit verdict or launches", async () => {
    // Both other engines would fail if accidentally selected by default.
    const result = await run([], { firefox: "missing", webkit: "host-library" });
    expect(result.code, result.output).toBe(0);
    expect(passes(result.output)).toEqual(["chromium"]);
    expect(result.output).not.toMatch(/firefox|webkit/i);
    expect(launches(result.events)).toEqual(["chromium"]);
    expect(result.output.match(/^  PASS /gm)).toHaveLength(7);
    expect(result.events.slice(-2)).toEqual([
      { event: "context-close", engine: "chromium" }, { event: "browser-close", engine: "chromium" },
    ]);
  });

  it.each(engines)("reports only explicitly requested %s on successful stand-in execution", async engine => {
    const result = await run([engine]);
    expect(result.code, result.output).toBe(0);
    expect(passes(result.output)).toEqual([engine]);
    expect(launches(result.events)).toEqual([engine]);
    expect(result.output).toContain(`PASS ${engine} stand-in-only:`);
    expect(result.output.match(/^  PASS /gm)).toHaveLength(7);
  });

  it.each(["firefox", "webkit"])("a prior Chromium PASS cannot cover unavailable %s", async engine => {
    const result = await run(["chromium", engine], { [engine]: "missing" });
    expectFailure(result, ["chromium"]);
    expect(result.output).toContain(`Requested ${engine} unavailable`);
    expect(result.output).toContain("Not a pass.");
    expect(launches(result.events)).toEqual(["chromium", engine]);
  });

  for (const priorEngine of ["firefox", "webkit"]) {
    for (const mode of ["missing", "host-library"]) {
      it(`a prior ${priorEngine} PASS cannot cover unavailable Chromium (${mode}) or launch a later engine`, async () => {
        const laterEngine = engines.find(engine => engine !== priorEngine && engine !== "chromium")!;
        const result = await run([priorEngine, "chromium", laterEngine], { chromium: mode });
        // run() requires natural exit and the actual sentinel's listening/close events.
        expectFailure(result, [priorEngine]);
        expect(result.output).toContain("Requested chromium unavailable; install its Playwright browser and host libraries. Not a pass.");
        expect(result.output).toContain(mode === "missing"
          ? "Executable doesn't exist at /disposable/chromium/browser"
          : "error while loading shared libraries: libFixtureMissing.so");
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(
          Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`),
        );
        expect(launches(result.events)).toEqual([priorEngine, "chromium"]);
        expect(result.events).toEqual([
          { event: "build" },
          { event: "launch", engine: priorEngine },
          { event: "evaluate", engine: priorEngine },
          { event: "context-close", engine: priorEngine },
          { event: "browser-close", engine: priorEngine },
          { event: "launch", engine: "chromium" },
        ]);
      });
    }
  }

  for (const [priorEngine, unavailableEngine] of [["firefox", "webkit"], ["webkit", "firefox"]]) {
    for (const mode of ["missing", "host-library"]) {
      it(`a prior ${priorEngine} PASS cannot cover unavailable ${unavailableEngine} (${mode}) or launch Chromium last`, async () => {
        const result = await run([priorEngine, unavailableEngine, "chromium"], { [unavailableEngine]: mode });
        // run() requires natural exit and the actual sentinel's listening/close events.
        expectFailure(result, [priorEngine]);
        expect(result.output).toContain(`Requested ${unavailableEngine} unavailable; install its Playwright browser and host libraries. Not a pass.`);
        expect(result.output).toContain(mode === "missing"
          ? `Executable doesn't exist at /disposable/${unavailableEngine}/browser`
          : `${unavailableEngine}: error while loading shared libraries: libFixtureMissing.so`);
        expect(result.output).toContain(`PASS ${priorEngine} stand-in-only:`);
        expect(result.output.match(/^  PASS .*$/gm) ?? []).toEqual(
          Array.from({ length: 7 }, (_, i) => `  PASS synthetic reporting control ${i + 1}`),
        );
        expect(launches(result.events)).toEqual([priorEngine, unavailableEngine]);
        expect(result.events).toEqual([
          { event: "build" },
          { event: "launch", engine: priorEngine },
          { event: "evaluate", engine: priorEngine },
          { event: "context-close", engine: priorEngine },
          { event: "browser-close", engine: priorEngine },
          { event: "launch", engine: unavailableEngine },
        ]);
      });
    }
  }

  it("does not silently fall back to Chromium or report later engines after a launch failure", async () => {
    const result = await run(["firefox", "webkit", "chromium"], { firefox: "missing" });
    expectFailure(result);
    expect(launches(result.events)).toEqual(["firefox"]);
  });
});
