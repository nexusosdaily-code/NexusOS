/**
 * Isolated Vite-only memory probe. Never imports the API server or its storage.
 * Run with the pinned Node and tsx, e.g.:
 * node_modules/.bin/node --import tsx scripts/probe-development-memory.ts
 * Optional arguments: navigation count, idle seconds, final stable idle seconds.
 * Always includes disposable workspace-change bursts; --workspace-bursts-only
 * runs just those native watcher/HMR controls without the quiet-page comparison.
 * Results contain counts and memory sizes, not page contents or heap snapshots.
 * For live multi-tab HMR edits and restart recovery, run the separate bounded
 * check: npm run test:browser-development-hmr. Keep HMR off in this comparison.
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { previewWatchIgnores, probeWorkspaceChanges, workspaceWatcherChild } from "./probe-development-workspace";

const outputRoot = path.resolve("generated-artifacts/development-memory");
const boundedCss = "artifacts/nexusos/src/index.css";

async function child() {
  const mode = process.argv[3];
  if (mode.startsWith("workspace-")) return workspaceWatcherChild(mode);
  const { createServer: createViteServer } = await import("vite");
  const config = (await import("../vite.config")).default;
  const cssPath = path.resolve(boundedCss);
  const template = await readFile("artifacts/nexusos/index.html", "utf8");
  const versionEntry = (await import("../artifacts/api-server/server/vite-entry-version")).createPreviewEntryVersion();
  const { previewSourceCache } = await import("../artifacts/api-server/server/vite-source-cache");
  let documents = 0;
  const vite = await createViteServer({
    ...config,
    configFile: false,
    envDir: false,
    cacheDir: path.join(outputRoot, "cache-" + mode),
    logLevel: "error",
    plugins: [
      {
        name: "probe-unbounded-css-control",
        enforce: "pre",
        async load(id) {
          if (mode === "unbounded-random" && id.split("?")[0] === cssPath) {
            return (await readFile(cssPath, "utf8"))
              .replace('@import "tailwindcss" source("../");', '@import "tailwindcss";')
              .replace(/^@source .*;\n/gm, "");
          }
        },
      },
      ...(config.plugins ?? []),
      ...(mode === "bounded-stable" ? [previewSourceCache()] : []),
    ],
    server: {
      middlewareMode: true,
      hmr: false,
      watch: mode === "unbounded-random" ? {} : { ignored: await previewWatchIgnores() },
    },
    appType: "custom",
  });
  const http = createServer((req, res) => {
    if (req.url?.startsWith("/api/") || req.url?.startsWith("/ws")) {
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"error":"probe has no API"}');
      return;
    }
    vite.middlewares(req, res, async () => {
      try {
        const html = mode === "bounded-stable" ? versionEntry(template) : template.replace(
          'src="/src/main.tsx"', `src="/src/main.tsx?v=probe-${++documents}"`);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
        res.end(await vite.transformIndexHtml(req.url ?? "/", html));
      } catch {
        res.writeHead(500).end("probe transform failed");
      }
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert(address && typeof address !== "string");
  const sample = (phase: string) => {
    // Only the disposable probe child exposes GC; never attach to a live heap.
    (globalThis as typeof globalThis & { gc?: () => void }).gc?.();
    const graph = vite.environments.client.moduleGraph;
    const memory = process.memoryUsage();
    process.send?.({
      type: "sample", phase, elapsedMs: Math.round(performance.now()), ...memory,
      modules: graph.idToModuleMap.size,
      entryVariants: [...graph.idToModuleMap.keys()].filter(id => id.includes("/src/main.tsx")).length,
      watchedDirectories: Object.keys(vite.watcher.getWatched()).length,
    });
  };
  process.on("message", async (message: { command: string; phase?: string }) => {
    if (message.command === "sample") sample(message.phase ?? "sample");
    if (message.command === "close") {
      await vite.close();
      http.closeAllConnections();
      http.close();
      process.exit(0);
    }
  });
  process.send?.({ type: "ready", port: address.port });
}

async function parent() {
  if (process.argv.slice(2).some(arg => arg === "--soak" || arg === "--soak-smoke")) {
    // One canonical long-lived native editor/CSS harness; this probe remains
    // the entry point for the independent workspace watcher controls as well.
    await import("./probe-development-source-cache");
    return;
  }
  const burstsOnly = process.argv[2] === "--workspace-bursts-only";
  const rounds = Number(burstsOnly ? 1 : process.argv[2] ?? 60);
  const idleSeconds = Number(process.argv[3] ?? 60);
  const stableIdleSeconds = Number(process.argv[4] ?? idleSeconds);
  assert(Number.isInteger(rounds) && rounds > 0 && rounds <= 500);
  assert(Number.isFinite(idleSeconds) && idleSeconds >= 0 && idleSeconds <= 600);
  assert(Number.isFinite(stableIdleSeconds) && stableIdleSeconds >= idleSeconds && stableIdleSeconds <= 900);
  await mkdir(outputRoot, { recursive: true });
  const { openVerifierBrowser } = await import("./wls-verifier-browser-engine");
  const browser = await openVerifierBrowser("chromium");
  try {
    for (const mode of burstsOnly ? [] : ["unbounded-random", "bounded-random", "bounded-stable"]) {
      const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME"]
        .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
      const proc = fork(import.meta.filename, ["--child", mode], {
        // Synthetic ID enables the same development-only plugins, not a real
        // account, credential, hostname or integration.
        env: { ...env, NODE_ENV: "development", REPL_ID: "isolated-memory-probe" },
        execArgv: ["--expose-gc", "--max-old-space-size=1536", "--import", "tsx"],
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      // Do not retain or log source or tool output; the child reports only counters.
      proc.stdout?.resume();
      proc.stderr?.resume();
      const samples: unknown[] = [];
      const receive = () => new Promise<any>((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error("probe response deadline")), 120_000);
        const onMessage = (value: any) => finish(undefined, value);
        const onExit = (code: number | null) => finish(new Error(`probe child exited ${code}`));
        const finish = (error?: Error, value?: any) => {
          clearTimeout(timeout);
          proc.off("message", onMessage);
          proc.off("exit", onExit);
          error ? reject(error) : resolve(value);
        };
        proc.once("message", onMessage);
        proc.once("exit", onExit);
      });
      let context;
      try {
        const ready = await receive();
        assert.equal(ready.type, "ready");
        const origin = `http://127.0.0.1:${ready.port}`;
        context = await browser.newContext();
        await context.route("**/*", route => {
          const url = new URL(route.request().url());
          return url.origin === origin ? route.continue() : route.abort();
        });
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", e => errors.push(e.name));
        const sample = async (phase: string) => {
          const pending = receive();
          proc.send({ command: "sample", phase });
          const value = await pending;
          samples.push(value);
          console.log(JSON.stringify({ mode, ...value }));
          await writeFile(path.join(outputRoot, mode + ".json"), JSON.stringify({
            mode, rounds, idleSeconds, stableIdleSeconds, samples, errors,
          }, null, 2));
          return value;
        };
        await sample("cold");
        await delay(idleSeconds * 1000);
        await sample("idle-before-load");
        for (let i = 0; i < rounds; i++) {
          const route = ["/auth", "/", "/wls-files", "/ce-se-pipeline"][i % 4];
          await page.goto(origin + route, { waitUntil: "networkidle", timeout: 60_000 });
          if ((i + 1) % 10 === 0 || i === 0) await sample(`navigation-${i + 1}`);
        }
        await context.close();
        context = undefined;
        await sample("browser-closed");
        const afterLoadIdle = mode === "bounded-stable" ? stableIdleSeconds : idleSeconds;
        for (let seconds = 0; seconds < afterLoadIdle; seconds += 30) {
          await delay(Math.min(30, afterLoadIdle - seconds) * 1000);
          await sample(`idle-after-load-${Math.min(seconds + 30, afterLoadIdle)}s`);
        }
        const final = await sample("idle-after-load");
        assert.deepEqual(errors, [], "probe pages must render without JavaScript exceptions");
        assert(final.modules > 0, "the actual application modules must have loaded");
        assert.equal(final.entryVariants, mode === "bounded-stable" ? 1 : rounds,
          "stable entry versioning must stop per-document module retention; controls must remain sensitive");
      } finally {
        await context?.close();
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
    await probeWorkspaceChanges(browser);
  } finally {
    await browser.close();
  }
}

if (process.argv[2] === "--child") await child();
else await parent();
