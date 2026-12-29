/**
 * Credential-free Vite/Chromium retention regression. Never imports API/storage.
 * node_modules/.bin/node --import tsx scripts/probe-development-source-cache.ts
 * Control and fixed children have identical 1 GiB heap caps, actual application
 * CSS/editor, native HMR, and private-path guards. Only the cache policy differs.
 * Reports contain counters, not source, cookies, heap snapshots or API data.
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { previewWatchIgnores } from "./probe-development-workspace";
import { memoryTrend, smallReport, soakOptions } from "./development-soak-policy";
import { probeEnvironment, superviseProbe } from "./development-soak-process";

const options = soakOptions(process.argv[2] === "--child" ? [] :
  process.argv.slice(2).filter(arg => arg !== "--run" && !arg.startsWith("--fixture-root=")));
const sessionRoot = process.argv.find(arg => arg.startsWith("--fixture-root="))?.slice("--fixture-root=".length);
const output = path.resolve("generated-artifacts/development-source-cache", options.soak ? "soak" : ".");
const MiB = 1024 * 1024;
const rounds = 20;
const limits = { heapGrowth: 32 * MiB, rssGrowth: 128 * MiB, modulesGrowth: 2 };

async function child() {
  const mode = process.argv[3];
  const { createServer: createViteServer } = await import("vite");
  const config = (await import("../vite.config")).default;
  const { previewSourceCache } = await import("../server/vite-source-cache");
  const { createPreviewEntryVersion } = await import("../server/vite-entry-version");
  const { isForbiddenRequestPath } = await import("../server/request-path-security");
  const { previewApiClientVersion } = await import("../server/vite-preview-client");
  const { developmentHmr } = await import("../server/vite-hmr");
  await mkdir(path.resolve(".cache/development-memory"), { recursive: true });
  const fixture = await mkdtemp(path.join(sessionRoot ?? path.resolve(".cache/development-memory"), "source-"));
  // Retransform the real 80 KiB editor module, not just a one-line counter.
  // All its imports use the app's existing aliases; the original is untouched.
  const editorSource = await readFile("artifacts/nexusos/src/pages/learn.tsx", "utf8");
  const file = path.join(fixture, "revision.tsx");
  const style = path.join(fixture, "revision.css");
  const toolRoot = path.join(fixture, ".local");
  await mkdir(toolRoot);
  let nativeToolEvents = 0;
  const observer = watch(toolRoot, () => nativeToolEvents++);
  let toolWrites = 0;
  const retained: number[][] = [];
  await writeFile(style, ":root { --retention-revision: 0; }");
  const source = (revision: number) =>
    `import "/src/__memory_revision.css";\n${editorSource}\n(globalThis as any).__memoryRevision = ${revision}; if (import.meta.hot) import.meta.hot.accept();`;
  await writeFile(file, source(0));
  const versionEntry = createPreviewEntryVersion();
  const cacheDir = path.join(fixture, "optimizer");
  let vite: Awaited<ReturnType<typeof createViteServer>>;
  const http = createServer((req, res) => {
    let policyUrl = req.url ?? "/";
    // Same generated-JS-only exception as Preview, but this child's optimizer
    // must use its own disk cache, never the running Preview's cache.
    const depsPrefix = `/@fs${cacheDir}/deps/`;
    if (policyUrl.startsWith(depsPrefix)) {
      const name = policyUrl.slice(depsPrefix.length);
      if (/^[^/?]+\.(?:js|map)(?:\?.*)?$/.test(name))
        policyUrl = "/node_modules/.vite/preview/deps/" + name;
    }
    if (isForbiddenRequestPath(policyUrl, true)) return void res.writeHead(403).end();
    if (req.url?.startsWith("/api/") || req.url?.startsWith("/ws") && req.url !== "/ws/vite-hmr")
      return void res.writeHead(401).end('{"error":"isolated probe has no API"}');
    vite.middlewares(req, res, async error => {
      if (error) return void res.writeHead(500).end("transform failed");
      try {
        const template = versionEntry(await readFile("artifacts/nexusos/index.html", "utf8"));
        const html = await vite.transformIndexHtml(req.url ?? "/", template);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
      } catch { res.writeHead(500).end("HTML transform failed"); }
    });
  });
  const transforms: Record<string, number> = {};
  let viteToolEvents = 0;
  vite = await createViteServer({
    ...config, configFile: false, envFile: false, logLevel: "error",
    cacheDir,
    plugins: [
      ...(config.plugins ?? []),
      ...(mode !== "control" ? [previewSourceCache()] : []),
      previewApiClientVersion(path.resolve("lib/api-client-react")),
      {
        name: "disposable-source-retention-fixture",
        resolveId(id) {
          if (id === "/src/__memory_revision.tsx") return file;
          // A public synthetic stylesheet backed by a native watched file.
          // Do not expose the private fixture's filesystem URL or change denies.
          if (id === "/src/__memory_revision.css") return "\0retention-style.css";
        },
        async load(id) {
          if (id === "\0retention-style.css") {
            this.addWatchFile(style);
            return await readFile(style, "utf8");
          }
        },
        transform(_code, id) {
          const key = id === file ? "fixture" : id === "\0retention-style.css" ? "style" :
            id.includes("/src/index.css") ? "css" : undefined;
          if (key) transforms[key] = (transforms[key] ?? 0) + 1;
        },
      },
    ],
    server: {
      middlewareMode: true, hmr: developmentHmr(http),
      watch: { ignored: await previewWatchIgnores() },
      fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/server/**", "**/scripts/**", "**/.local/**", "**/.agents/**"] },
    },
    appType: "custom",
  });
  vite.watcher.on("all", (_event, file) => {
    if (file.startsWith(toolRoot + path.sep)) viteToolEvents++;
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert(address && typeof address !== "string");
  process.on("message", async (message: { command: string; phase?: string; revision?: number }) => {
    try {
      if (message.command === "sample") {
        // Give completed async transforms a turn to release temporary state.
        await delay(50);
        global.gc!();
        const graph = vite.environments.client.moduleGraph;
        const modules = [...graph.idToModuleMap.values()];
        process.send?.({
          type: "sample", phase: message.phase, elapsedMs: Math.round(performance.now()), ...process.memoryUsage(),
          nativeToolEvents, toolWrites, viteToolEvents,
          modules: modules.length,
          cssVariants: modules.filter(m => m.id?.includes("/src/index.css")).length,
          retainedTransformBytes: modules.reduce((n, m) => n + (m.transformResult?.code.length ?? 0), 0),
          watchedDirectories: Object.keys(vite.watcher.getWatched()).length,
          transforms: { ...transforms },
        });
      } else if (message.command === "edit") {
        await writeFile(file, source(message.revision!));
        await writeFile(style, `:root { --retention-revision: ${message.revision}; }`);
        process.send?.({ type: "written" });
      } else if (message.command === "tools") {
        // Reuse fixed names: no growing on-disk fixture or report inventory.
        for (let i = 0; i < 8; i++) {
          const name = path.join(toolRoot, `tool-${i}.ts`);
          await writeFile(name, "export const synthetic = 1;");
          await writeFile(name + ".pending", "export const synthetic = 2;");
          await rename(name + ".pending", name);
          await rm(name);
          toolWrites += 4;
        }
        if (mode === "slow-leak") {
          // Deliberately retain 1 MiB per tick, not source or a heap snapshot.
          retained.push(new Array(128 * 1024).fill(message.revision));
        }
        process.send?.({ type: "written" });
      } else if (message.command === "close") {
        observer.close();
        await vite.close();
        http.closeAllConnections();
        await new Promise<void>(resolve => http.close(() => resolve()));
        await rm(fixture, { recursive: true, force: true });
        process.exit(0);
      }
    } catch (error) {
      process.send?.({ type: "error", name: error instanceof Error ? error.name : "Error" });
    }
  });
  process.send?.({ type: "ready", port: address.port });
}

async function parent() {
  await mkdir(output, { recursive: true });
  const { openVerifierBrowser } = await import("./wls-verifier-browser-engine");
  const browser = await openVerifierBrowser("chromium");
  const results: Record<string, any> = {};
  try {
    for (const mode of options.soak ? ["control", "fixed", "slow-leak"] : ["control", "fixed"]) {
      const env = probeEnvironment();
      const proc = fork(import.meta.filename, ["--child", mode, `--fixture-root=${sessionRoot}`], {
        env: { ...env, NODE_ENV: "development", REPL_ID: "isolated-retention-probe" },
        execArgv: ["--expose-gc", "--max-old-space-size=1024", "--import", "tsx"],
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      proc.stdout?.resume(); proc.stderr?.resume();
      const receive = () => new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error("retention child response deadline")), 60_000);
        const message = (value: any) => finish(value.type === "error" ? new Error(value.name) : undefined, value);
        const exit = (code: number | null) => finish(new Error(`retention child exited ${code}`));
        const finish = (error?: Error, value?: any) => {
          clearTimeout(timer); proc.off("message", message); proc.off("exit", exit);
          error ? reject(error) : resolve(value);
        };
        proc.once("message", message); proc.once("exit", exit);
      });
      const command = async (command: string, extra = {}) => {
        const pending = receive(); proc.send({ command, ...extra }); return pending;
      };
      let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
      const samples: any[] = [];
      const errors: string[] = [];
      const failures: string[] = [];
      const report = async (verdict: string) => writeFile(path.join(output, `${mode}.json`),
        smallReport({ verdict, mode, expectedPlateau: mode === "fixed", rounds, limits, options, samples, errors, failures,
          trend: samples.filter(s => s.phase.startsWith("soak-")).length >= 8
            ? memoryTrend(samples.filter(s => s.phase.startsWith("soak-"))) : undefined }));
      const timedMode = options.soak && mode !== "control";
      // Slow-leak sensitivity is compressed, never another multi-hour wait.
      const ticks = mode === "slow-leak" ? 20 : options.ticks;
      const intervalMs = mode === "slow-leak" ? 1000 : options.intervalMs;
      const watchdog = setTimeout(() => proc.kill("SIGKILL"),
        150_000 + (timedMode ? ticks * Math.max(intervalMs, 10_000) : 0));
      try {
        const ready = await receive();
        context = await browser.newContext();
        const origin = `http://127.0.0.1:${ready.port}`;
        await context.route("**/*", route => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort());
        const page = await context.newPage();
        page.on("pageerror", error => { if (errors.length < 20) errors.push(error.name); });
        page.on("response", response => {
          if (failures.length < 20 && response.status() >= 400 && !new URL(response.url()).pathname.startsWith("/api/"))
            failures.push(`${new URL(response.url()).pathname}:${response.status()}`);
        });
        const sample = async (phase: string) => {
          const value = await command("sample", { phase });
          samples.push(value); await report("RUNNING");
          console.log(JSON.stringify({ mode, ...value })); return value;
        };
        await page.goto(origin + "/ce-se-pipeline", { waitUntil: "networkidle" });
        await page.getByTestId("code-input").waitFor({ state: "visible" });
        await page.evaluate(async () => { await import(/* @vite-ignore */ "/src/__memory_revision.tsx"); });
        await page.waitForFunction(() => (globalThis as any).__memoryRevision === 0);
        // Warm the same CSS request kind used in the measured loop.
        await page.evaluate(async () => { const r = await fetch("/src/index.css?v=warm"); if (!r.ok) throw new Error("CSS warmup"); await r.text(); });
        const baseline = await sample("warm-editor");
        const started = performance.now();
        for (let i = 1; i <= (timedMode ? ticks * 4 : rounds); i++) {
          // Browser request, not transformRequest: exercise the actual middleware.
          await page.evaluate(async revision => {
            const r = await fetch(`/src/index.css?v=reload-${revision}`);
            if (!r.ok || !(await r.text()).includes("vite")) throw new Error("CSS transform missing");
          }, i);
          if (i % 4 === 0) {
            if (timedMode) {
              await delay(Math.max(0, started + i / 4 * intervalMs - performance.now()));
              await command("tools", { revision: i });
            }
            await command("edit", { revision: i });
            await page.waitForFunction(revision => (globalThis as any).__memoryRevision === revision, i);
            await page.waitForFunction(revision =>
              getComputedStyle(document.documentElement).getPropertyValue("--retention-revision").trim() === String(revision), i);
            await page.reload({ waitUntil: "networkidle" });
            await page.getByTestId("code-input").waitFor({ state: "visible" });
            await page.evaluate(async () => { await import(/* @vite-ignore */ "/src/__memory_revision.tsx"); });
            await sample(`${timedMode ? "soak" : "burst"}-${i / 4}`);
          }
        }
        await context.close();
        await delay(500);
        const final = await sample("closed-post-GC");
        await delay(1000);
        const idle = await sample("settled-post-GC");
        assert.deepEqual(errors, [], "CE–SE must render without JS exceptions");
        assert.deepEqual(failures, [], "all browser modules must load successfully");
        assert(final.transforms.fixture >= 6, "native source edits must actually transform");
        assert(final.transforms.style >= 6, "native stylesheet edits must actually transform");
        for (const privatePath of ["/.env", "/server/index.ts", "/scripts/probe-development-memory.ts"]) {
          const response = await fetch(origin + privatePath);
          assert.equal(response.status, 403, "private paths must remain denied");
          await response.body?.cancel();
        }
        if (mode !== "control") {
          const trend = timedMode ? memoryTrend(samples.filter(s => s.phase.startsWith("soak-"))) : undefined;
          if (timedMode) {
            assert(final.nativeToolEvents > baseline.nativeToolEvents, "native observer must see tool changes");
            assert.equal(final.toolWrites, ticks * 32);
            assert.equal(final.viteToolEvents, 0, "tool changes must remain ignored by Vite");
            assert(final.transforms.fixture >= ticks + 1, "source HMR must continue for the entire soak");
            assert(performance.now() - started >= ticks * intervalMs, "soak must run for the requested duration");
            assert.equal(trend!.plateau, mode === "fixed", "trend must distinguish plateau from slow retention");
            if (mode === "slow-leak") {
              assert(trend!.heap.delta > 4 * MiB && trend!.heap.perHour > 16 * MiB,
                "slow-leak sensitivity must come from post-GC heap growth");
              assert(final.heapUsed - baseline.heapUsed < limits.heapGrowth,
                "slow leak must be detected below the existing short-test heap budget");
            }
          }
          for (const value of samples.slice(1)) {
            assert.equal(value.cssVariants, 1, "cache-busters must not retain CSS compiler variants");
            assert(value.modules <= baseline.modules + limits.modulesGrowth, "module graph must plateau");
            if (mode === "fixed") assert(value.heapUsed <= baseline.heapUsed + limits.heapGrowth, "post-GC heap must plateau");
            assert(value.rss <= baseline.rss + limits.rssGrowth, "RSS must remain bounded");
          }
        } else {
          assert(final.cssVariants >= rounds, "control must retain distinct CSS IDs");
          assert(final.heapUsed - baseline.heapUsed > 150 * MiB,
            "control must reproduce compiler retention, not merely extra URL strings");
        }
        results[mode] = { baseline, final, idle,
          trend: timedMode ? memoryTrend(samples.filter(s => s.phase.startsWith("soak-"))) : undefined };
        await report("PASS");
      } catch (error) { await report("FAIL"); throw error; }
      finally {
        try {
          await context?.close();
        } finally {
          try {
            if (proc.exitCode === null && proc.signalCode === null) {
              const exited = once(proc, "exit");
              if (proc.connected) proc.send({ command: "close" }); else proc.kill("SIGTERM");
              let forced = false;
              const force = setTimeout(() => { forced = true; proc.kill("SIGKILL"); }, 10_000);
              try {
                const [code, signal] = await exited;
                assert(!forced && code === 0 && signal === null, "retention child must exit cleanly");
              } finally { clearTimeout(force); }
            } else {
              assert.equal(proc.exitCode, 0, "retention child died before cleanup");
            }
          } finally {
            clearTimeout(watchdog);
          }
        }
      }
    }
    await writeFile(path.join(output, "summary.json"), smallReport({ verdict: "PASS", options, results }));
  } finally { await browser.close(); }
}
if (process.argv[2] === "--child") await child();
else if (process.argv.includes("--run")) await parent();
else {
  const root = path.resolve(".cache/development-memory");
  await mkdir(root, { recursive: true });
  const lock = path.join(root, "source-cache.lock");
  // Never race another run's caches or overwrite its evidence.
  await mkdir(lock);
  let fixtureRoot: string | undefined;
  try {
    fixtureRoot = await mkdtemp(path.join(root, "session-"));
    await mkdir(output, { recursive: true });
    for (const name of ["control", "fixed", "slow-leak", "summary"])
      await rm(path.join(output, name + ".json"), { force: true });
    await superviseProbe(import.meta.filename,
      ["--run", `--fixture-root=${fixtureRoot}`, ...process.argv.slice(2)],
      options.durationMs + 12 * 60_000);
  } catch {
    await writeFile(path.join(output, "summary.json"), smallReport({ verdict: "FAIL", options }));
    throw new Error("Development retention probe failed; see numeric reports");
  } finally {
    if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true });
    await rm(lock, { recursive: true, force: true });
  }
}
