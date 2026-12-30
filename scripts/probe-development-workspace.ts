/**
 * Native Vite watcher/HMR probe in a disposable miniature workspace.
 * No application server, database, installed tool or real app source is changed.
 */
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright-core";

const outputRoot = path.resolve("generated-artifacts/development-memory");
const treeNames = [".local", ".agents", ".git", "attached_assets",
  "generated-artifacts", ".migration-backup", "dist"];
const bursts = 5;
const writesPerTree = 3;
const operations = ["rewrite", "add", "unlink", "atomic-rename"] as const;
type Operation = typeof operations[number];
const fileNames = ["tool.ts", "tsconfig.json"] as const;
function burstFiles(operation: Operation, burst: number) {
  return treeNames.flatMap(tree => Array.from({ length: writesPerTree }, (_, write) =>
    fileNames.map(file => `${tree}/disposable-tool/${operation}-${burst}-${write}/${file}`)).flat());
}
function fileContents(file: string, version: number) {
  return file.endsWith(".json") ? JSON.stringify({
    compilerOptions: { strict: version % 2 === 0 }, probe: version,
  }) : `export const version = ${version};`;
}
const settleMs = 1500;
const initialColor = "rgb(12, 34, 56)";
const updatedColor = "rgb(65, 43, 21)";
const MiB = 1024 * 1024;
const limits = { heapGrowth: 32 * MiB, rssGrowth: 96 * MiB, heap: 256 * MiB, rss: 512 * MiB };

/** Read the real policy without importing vite.ts (which imports storage).
 * Fail closed if its declaration changes rather than silently testing a copy.
 */
export async function previewWatchIgnores() {
  const source = await readFile("artifacts/api-server/server/vite.ts", "utf8");
  const matches = [...source.matchAll(/\bignored:\s*(\[[^\]]*\])/g)];
  assert.equal(matches.length, 1, "expected one literal preview watcher ignore list");
  const ignored: unknown = JSON.parse(matches[0][1].replace(/,\s*]/g, "]"));
  assert(Array.isArray(ignored) && ignored.every(item => typeof item === "string"));
  assert.deepEqual(ignored, treeNames.map(tree => `**/${tree}/**`),
    "update the disposable tree coverage when the preview ignore policy changes");
  return ignored as string[];
}

function source(version: number) {
  return `import "./style.css";
document.querySelector("#app").textContent = "source-${version}";
if (import.meta.hot) import.meta.hot.accept();
`;
}

// Imported CSS uses js-update frames in Vite; linked stylesheets use css-update.
// Count only native updates targeting this fixture's stylesheet, not any update.
function countStyleUpdates(payload: unknown, counts: Record<string, number>) {
  if (!payload || typeof payload !== "object" || !("type" in payload) ||
    payload.type !== "update" || !("updates" in payload) || !Array.isArray(payload.updates)) return;
  for (const update of payload.updates) {
    if (update.path === "/src/style.css" &&
      (update.type === "css-update" ||
        (update.type === "js-update" && update.acceptedPath === "/src/style.css"))) {
      const key = `${update.type}:${update.path}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
}

export async function workspaceWatcherChild(mode: string) {
  const ignored = await previewWatchIgnores();
  await mkdir(outputRoot, { recursive: true });
  // Do not put the watched fixture below generated-artifacts: the real policy
  // would then correctly ignore the *entire* workspace, including app sources.
  const fixtureRoot = path.resolve(".cache/development-memory");
  await mkdir(fixtureRoot, { recursive: true });
  const workspace = await mkdtemp(path.join(fixtureRoot, "workspace-"));
  const root = path.join(workspace, "artifacts/nexusos");
  let vite: Awaited<ReturnType<typeof import("vite").createServer>> | undefined;
  const http = createServer((req, res) => {
    if (!vite) return void res.writeHead(503).end();
    vite.middlewares(req, res, error => void res.writeHead(error ? 500 : 404).end());
  });
  const events: Record<string, number> = {};
  const nativeFileEvents: Record<string, number> = {};
  const viteEvents: Record<string, number> = {};
  const transforms: Record<string, number> = {};
  const messages: Record<string, number> = {};
  const styleUpdates: Record<string, number> = {};
  const increment = (target: Record<string, number>, key: string) =>
    target[key] = (target[key] ?? 0) + 1;
  let native: ReturnType<typeof watch> | undefined;
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(workspace, "tsconfig.json"), '{"compilerOptions":{"target":"ES2022"}}');
    await writeFile(path.join(root, "index.html"),
      '<!doctype html><html><body><main id="app"></main><script type="module" src="/src/main.ts"></script></body></html>');
    await writeFile(path.join(root, "src/main.ts"), source(0));
    await writeFile(path.join(root, "src/style.css"), `#app { color: ${initialColor}; }`);
    // Create directories before either watcher starts. Only the measured file
    // operations may supply evidence, not parent-directory creation events.
    for (const operation of operations) {
      for (let burst = 1; burst <= bursts; burst++) {
        for (const file of burstFiles(operation, burst)) {
          const absolute = path.join(workspace, file);
          await mkdir(path.dirname(absolute), { recursive: true });
          if (operation !== "add") await writeFile(absolute, fileContents(file, 0));
        }
      }
    }
    const classify = (file: string) => {
      const relative = path.relative(workspace, path.resolve(file)).split(path.sep).join("/");
      return treeNames.find(tree => relative.startsWith(tree + "/")) ??
        (relative === "artifacts/nexusos/src/style.css" ? "app-style" :
          relative.startsWith("artifacts/nexusos/src/") ? "app-source" : "other");
    };
    // An independent native observer proves that ignored writes really happened.
    native = watch(workspace, { recursive: true }, (event, filename) => {
      if (filename) {
        const relative = filename.toString().split(path.sep).join("/");
        increment(events, `${classify(path.join(workspace, relative))}:${event}`);
        increment(nativeFileEvents, `${relative}:${event}`);
      }
    });
    native.on("error", error => { throw error; });
    const { createServer: createViteServer } = await import("vite");
    const { previewSourceCache } = await import("../server/vite-source-cache");
    vite = await createViteServer({
      root, configFile: false, envDir: false,
      cacheDir: path.join(workspace, "node_modules/.vite"),
      logLevel: "silent",
      // Match the app config: do not inherit the legacy parent PostCSS file.
      css: { postcss: { plugins: [] } },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [previewSourceCache(), {
        name: "count-native-transforms",
        transform(_code, id) { increment(transforms, classify(id.split("?")[0])); },
      }],
      server: {
        middlewareMode: true, hmr: { server: http },
        watch: { ignored: mode === "workspace-bounded" ? ignored : [] },
        fs: { allow: [workspace, path.resolve(path.dirname(fileURLToPath(import.meta.resolve("vite"))), "../client")] },
      },
      appType: "spa",
    });
    // Vite normally watches only its app root. Register the synthetic workspace
    // as well, as workspace plugins do; the native ignored filter still applies.
    vite.watcher.add(workspace);
    vite.watcher.on("all", (event, file) => increment(viteEvents, `${classify(file)}:${event}`));
    const send = vite.ws.send.bind(vite.ws);
    vite.ws.send = ((...args: Parameters<typeof send>) => {
      const payload = args[0];
      increment(messages, typeof payload === "string" ? payload :
        typeof payload === "object" && payload !== null && "type" in payload ? String(payload.type) : "custom");
      countStyleUpdates(payload, styleUpdates);
      return send(...args);
    }) as typeof vite.ws.send;
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const address = http.address();
    assert(address && typeof address !== "string");
    // Let initial add events finish before the parent begins measurements.
    await delay(settleMs);
    process.on("message", async (message: {
      command: string; phase?: string; version?: number; operation?: Operation;
    }) => {
      try {
        if (message.command === "sample") {
          (globalThis as typeof globalThis & { gc?: () => void }).gc?.();
          process.send?.({
            type: "sample", phase: message.phase, elapsedMs: Math.round(performance.now()), ...process.memoryUsage(),
            modules: vite!.environments.client.moduleGraph.idToModuleMap.size,
            watchedDirectories: Object.keys(vite!.watcher.getWatched()).length,
            nativeEvents: { ...events }, nativeFileEvents: { ...nativeFileEvents }, viteEvents: { ...viteEvents },
            transforms: { ...transforms }, messages: { ...messages }, styleUpdates: { ...styleUpdates },
          });
        } else if (message.command === "burst") {
          assert(operations.includes(message.operation!));
          assert(Number.isInteger(message.version) && message.version! >= 1 && message.version! <= bursts);
          const operation = message.operation!;
          for (const file of burstFiles(operation, message.version!)) {
            const absolute = path.join(workspace, file);
            const contents = fileContents(file, message.version!);
            if (operation === "unlink") {
              await unlink(absolute);
              await assert.rejects(readFile(absolute), { code: "ENOENT" });
            } else {
              if (operation === "atomic-rename") {
                // Real same-directory atomic replacement, not a rewritten
                // destination or a synthetic watcher notification.
                const before = await stat(absolute);
                await writeFile(absolute + ".pending", contents, { flag: "wx" });
                await rename(absolute + ".pending", absolute);
                const after = await stat(absolute);
                assert.notEqual(after.ino, before.ino, "atomic replacement must replace the destination inode");
                await assert.rejects(readFile(absolute + ".pending"), { code: "ENOENT" });
              } else {
                await writeFile(absolute, contents, { flag: operation === "add" ? "wx" : "w" });
              }
              assert.equal(await readFile(absolute, "utf8"), contents);
            }
          }
          process.send?.({ type: "written" });
        } else if (message.command === "edit") {
          await writeFile(path.join(root, "src/main.ts"), source(message.version!));
          process.send?.({ type: "written" });
        } else if (message.command === "edit-style") {
          await writeFile(path.join(root, "src/style.css"), `#app { color: ${updatedColor}; }`);
          process.send?.({ type: "written" });
        } else if (message.command === "close") {
          await cleanup();
          process.exit(0);
        }
      } catch (error) {
        process.send?.({ type: "error", name: error instanceof Error ? error.name : "Error",
          message: error instanceof Error ? error.message : String(error) });
      }
    });
    process.send?.({ type: "ready", port: address.port });
  } catch (error) {
    await cleanup();
    throw error;
  }
  async function cleanup() {
    native?.close();
    await vite?.close();
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
    await rm(workspace, { recursive: true, force: true });
  }
}

type Sample = {
  type: string; phase: string; heapUsed: number; rss: number; modules: number;
  nativeEvents: Record<string, number>; viteEvents: Record<string, number>;
  nativeFileEvents: Record<string, number>;
  transforms: Record<string, number>; messages: Record<string, number>;
  documentNavigations: number; documentRequests: number; browserMessages: Record<string, number>;
  styleUpdates: Record<string, number>; browserStyleUpdates: Record<string, number>; computedColor: string;
};
const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

export async function probeWorkspaceChanges(browser: Browser) {
  for (const mode of ["workspace-unignored-control", "workspace-bounded"]) {
    const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME"]
      .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
    const proc = fork(path.resolve("scripts/probe-development-memory.ts"), ["--child", mode], {
      env: { ...env, NODE_ENV: "development" },
      execArgv: ["--expose-gc", "--max-old-space-size=512", "--import", "tsx"],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    proc.stdout?.resume();
    proc.stderr?.resume();
    const receive = receiver(proc);
    const samples: Sample[] = [];
    const errors: string[] = [];
    const failedResponses: Record<string, number> = {};
    let documentNavigations = 0, documentRequests = 0;
    const browserMessages: Record<string, number> = {};
    const browserStyleUpdates: Record<string, number> = {};
    const context = await browser.newContext();
    const report = async (status: string) => writeFile(path.join(outputRoot, `${mode}.json`),
      JSON.stringify({ mode, status, scope: "disposable miniature workspace, native Vite and Chromium",
        bursts, writesPerTree, operations, settleMs, limits, samples, errors, failedResponses }, null, 2));
    try {
      const ready = await receive();
      assert.equal(ready.type, "ready");
      const origin = `http://127.0.0.1:${ready.port}`;
      await context.route("**/*", route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.name));
      page.on("response", response => {
        if (response.status() >= 400) {
          const key = `${new URL(response.url()).pathname}:${response.status()}`;
          failedResponses[key] = (failedResponses[key] ?? 0) + 1;
        }
      });
      page.on("framenavigated", frame => { if (frame === page.mainFrame()) documentNavigations++; });
      page.on("request", request => { if (request.isNavigationRequest()) documentRequests++; });
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
        const message = JSON.parse(payload.toString());
        browserMessages[message.type] = (browserMessages[message.type] ?? 0) + 1;
        countStyleUpdates(message, browserStyleUpdates);
      }));
      const command = async (command: string, extra = {}) => {
        const pending = receive();
        proc.send({ command, ...extra });
        const result = await pending;
        assert.notEqual(result.type, "error", `child command ${command} failed: ${result.message ?? ""}`);
        return result;
      };
      const sample = async (phase: string) => {
        const result = await command("sample", { phase });
        const value: Sample = { ...result, documentNavigations, documentRequests,
          pageReloads: Math.max(0, documentNavigations - 1),
          browserMessages: { ...browserMessages }, browserStyleUpdates: { ...browserStyleUpdates },
          computedColor: await page.locator("#app").evaluate(element => getComputedStyle(element).color) };
        samples.push(value);
        await report("running");
        console.log(JSON.stringify({ mode, ...value }));
        return value;
      };
      await page.goto(origin, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.querySelector("#app")?.textContent === "source-0");
      // A source edit proves the HMR socket and native watcher are live before
      // measuring zero activity; otherwise a disconnected client could pass.
      await command("edit", { version: 1 });
      await page.waitForFunction(() => document.querySelector("#app")?.textContent === "source-1");
      await delay(settleMs);
      const baseline = await sample("warm-source-control");
      assert((baseline.browserMessages.update ?? 0) > 0, "native browser must receive HMR");
      for (let burst = 1; burst <= bursts; burst++) {
        for (const operation of operations) {
          const previous = samples.at(-1)!;
          await command("burst", { version: burst, operation });
          await delay(settleMs);
          const current = await sample(`workspace-${operation}-${burst}`);
          for (const file of burstFiles(operation, burst)) {
            // Node's recursive fs.watch can report an overwritten destination as
            // change rather than rename. The child separately proves replacement
            // by inode; neither a staging event nor a sibling file is sufficient.
            const events = operation === "atomic-rename" ? ["change", "rename"] :
              [operation === "rewrite" ? "change" : "rename"];
            assert(events.some(event => (current.nativeFileEvents[`${file}:${event}`] ?? 0) >
              (previous.nativeFileEvents[`${file}:${event}`] ?? 0)),
            `${operation}: ${file} must produce an independent native destination event`);
            if (operation === "atomic-rename") {
              const stagedKey = `${file}.pending:rename`;
              assert((current.nativeFileEvents[stagedKey] ?? 0) > (previous.nativeFileEvents[stagedKey] ?? 0),
                `${file} must also produce independent native staging rename events`);
            }
          }
          if (mode === "workspace-bounded") {
            assert.deepEqual(current.viteEvents, baseline.viteEvents, "ignored writes must not reach Vite");
            assert.deepEqual(current.transforms, baseline.transforms, "ignored writes must not rebuild modules");
            assert.deepEqual(current.messages, baseline.messages, "ignored writes must not send HMR or reloads");
            assert.deepEqual(current.browserMessages, baseline.browserMessages, "browser must remain quiet");
            assert.equal(current.documentNavigations, baseline.documentNavigations, "no page reloads");
            assert.equal(current.documentRequests, baseline.documentRequests, "no reload attempts");
            assert.equal(current.modules, baseline.modules, "no retained module growth");
            assert(current.heapUsed <= baseline.heapUsed + limits.heapGrowth && current.heapUsed < limits.heap,
              "post-GC heap must stay bounded across bursts");
            assert(current.rss <= baseline.rss + limits.rssGrowth && current.rss < limits.rss,
              "RSS must stay bounded across bursts");
          } else {
            assert((current.messages["full-reload"] ?? 0) > (previous.messages["full-reload"] ?? 0),
              `${operation}: unignored tsconfig files must invalidate Vite in every burst`);
            assert((current.browserMessages["full-reload"] ?? 0) > (previous.browserMessages["full-reload"] ?? 0),
              `${operation}: browser must receive reload instructions in every burst`);
            assert(current.documentNavigations > previous.documentNavigations,
              `${operation}: unignored control must actually reload in every burst`);
            assert(current.documentRequests > previous.documentRequests,
              `${operation}: unignored control must request a new document`);
            assert(total(current.transforms) > total(previous.transforms),
              `${operation}: unignored control must retransform modules`);
          }
        }
      }
      const afterBursts = samples.at(-1)!;
      if (mode === "workspace-unignored-control") {
        assert((afterBursts.messages["full-reload"] ?? 0) >= bursts,
          "unignored tsconfig bursts must repeatedly invalidate Vite");
        assert((afterBursts.browserMessages["full-reload"] ?? 0) >= bursts,
          "browser must actually receive repeated reload instructions");
        assert(afterBursts.documentNavigations >= baseline.documentNavigations + bursts,
          "negative control must actually reload the page after every burst");
        assert(total(afterBursts.transforms) > total(baseline.transforms),
          "negative control must actually retransform modules");
      }
      await command("edit", { version: 2 });
      await page.waitForFunction(() => document.querySelector("#app")?.textContent === "source-2");
      await delay(settleMs);
      const edited = await sample("real-source-after-bursts");
      assert((edited.browserMessages.update ?? 0) > (afterBursts.browserMessages.update ?? 0),
        "app source changes must still reach the browser after tool bursts");
      assert(total(edited.transforms) > total(afterBursts.transforms), "source edit must transform");
      assert.equal(edited.documentNavigations, afterBursts.documentNavigations, "source update must use HMR");
      assert.equal(edited.computedColor, initialColor, "original stylesheet must actually be applied");
      // Edit only the disposable CSS, after both workspace bursts and the TS
      // control have settled. Chromium must apply it through Vite's native HMR.
      await command("edit-style");
      await page.waitForFunction(expected =>
        getComputedStyle(document.querySelector("#app")!).color === expected, updatedColor);
      await delay(settleMs);
      const styled = await sample("real-stylesheet-after-bursts");
      assert.equal(styled.computedColor, updatedColor, "CSS edit must change Chromium computed style");
      assert((styled.nativeEvents["app-style:change"] ?? 0) > (edited.nativeEvents["app-style:change"] ?? 0),
        "stylesheet write must produce an independent native filesystem event");
      assert((styled.viteEvents["app-style:change"] ?? 0) > (edited.viteEvents["app-style:change"] ?? 0),
        "stylesheet change must reach Vite's native watcher");
      assert((styled.transforms["app-style"] ?? 0) > (edited.transforms["app-style"] ?? 0),
        "stylesheet edit must transform the CSS module");
      assert(total(styled.styleUpdates) > total(edited.styleUpdates),
        "server must send a native update targeting /src/style.css");
      assert(total(styled.browserStyleUpdates) > total(edited.browserStyleUpdates),
        "Chromium must receive a native update targeting /src/style.css");
      assert.equal(styled.documentNavigations, edited.documentNavigations, "CSS HMR must not reload the document");
      assert.equal(styled.documentRequests, edited.documentRequests, "CSS HMR must not attempt a document reload");
      assert.equal(styled.messages["full-reload"] ?? 0, edited.messages["full-reload"] ?? 0,
        "CSS HMR must not send a full-reload instruction");
      assert.equal(styled.browserMessages["full-reload"] ?? 0, edited.browserMessages["full-reload"] ?? 0,
        "CSS HMR must not deliver a full-reload instruction");
      assert.equal(await page.locator("#app").textContent(), "source-2", "CSS HMR must preserve source state");
      assert.deepEqual(errors, []);
      assert.deepEqual(failedResponses, {}, "fixture modules must load successfully");
      await report("passed");
    } catch (error) {
      await report("failed");
      throw error;
    } finally {
      try {
        await context.close();
      } finally {
        if (proc.exitCode === null && proc.signalCode === null) {
          const exited = once(proc, "exit");
          if (proc.connected) proc.send({ command: "close" });
          else proc.kill("SIGTERM");
          const force = setTimeout(() => proc.kill("SIGKILL"), 10_000);
          await exited;
          clearTimeout(force);
        }
      }
    }
  }
}

function receiver(proc: ChildProcess) {
  return () => new Promise<any>((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("workspace probe response deadline")), 30_000);
    const onMessage = (value: unknown) => finish(undefined, value);
    const onExit = (code: number | null) => finish(new Error(`workspace probe child exited ${code}`));
    const finish = (error?: Error, value?: unknown) => {
      clearTimeout(timeout);
      proc.off("message", onMessage);
      proc.off("exit", onExit);
      error ? reject(error) : resolve(value);
    };
    proc.once("message", onMessage);
    proc.once("exit", onExit);
  });
}
