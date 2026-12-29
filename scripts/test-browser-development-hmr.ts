/**
 * Bounded, credential-free native HMR check:
 * npm run test:browser-development-hmr
 *
 * Unlike probe-development-memory.ts (deterministic, HMR disabled), this uses
 * three independent contexts, real file watching/WebSockets and disposable
 * app sources. No app config, API server, receipt data or live APIs are loaded.
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { ViteDevServer } from "vite";

const output = path.resolve("generated-artifacts/development-hmr");
const tabs = 3;
const edits = 4;
const deadline = 15_000;

async function run() {
  // These imports run only after the process environment has been narrowed.
  const { createServer: createViteServer } = await import("vite");
  const { developmentHmr } = await import("../server/vite-hmr");
  const { createPreviewEntryVersion } = await import("../server/vite-entry-version");
  const { previewSourceCache } = await import("../server/vite-source-cache");
  const { openVerifierBrowser } = await import("./wls-verifier-browser-engine");
  const viteEnvironmentUrl = "/@fs" + fileURLToPath(new URL("../client/env.mjs", import.meta.resolve("vite")));
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "summary.json"), JSON.stringify({ verdict: "RUNNING", engine: "chromium", tabs, edits }));
  const root = await mkdtemp(path.join(output, "fixture-"));
  let vite: ViteDevServer | undefined;
  let http: ReturnType<typeof createServer> | undefined;
  let browser: Browser | undefined;
  let restarting = false;
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const forbidden: string[] = [];
  const snapshots: unknown[] = [];
  const nativeEvents: { event: string; file: string }[] = [];
  const updateFrames: unknown[] = [];
  const source = (revision: number) => `
import { message } from "./message";
const render = (value: string) => {
  document.querySelector("#result")!.textContent = "entry-${revision}:" + value;
};
render(message);
if (import.meta.hot) {
  import.meta.hot.accept("./message", next => { if (next) render(next.message); });
  import.meta.hot.accept();
}
`;
  const stop = async () => {
    await vite?.close();
    vite = undefined;
    if (http) {
      http.closeAllConnections();
      await new Promise<void>((resolve, reject) => http!.close(error => error ? reject(error) : resolve()));
      http = undefined;
    }
  };
  try {
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "index.html"),
      '<!doctype html><title>Disposable HMR fixture</title><p id="result"></p><script type="module" src="/src/main.tsx"></script>');
    await writeFile(path.join(root, "src/main.tsx"), source(0));
    await writeFile(path.join(root, "src/message.ts"), 'export const message = "message-0";');
    const start = async (port = 0) => {
      // Mirror the real entry-version lifetime: once per server, HTML read anew.
      const versionEntry = createPreviewEntryVersion();
      http = createServer((req, res) => {
        vite!.middlewares(req, res, async () => {
          if (req.url?.split("?")[0] !== "/") {
            res.writeHead(404).end();
            return;
          }
          try {
            const template = versionEntry(await readFile(path.join(root, "index.html"), "utf8"));
            const html = await vite!.transformIndexHtml("/", template);
            res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store",
              // Vite's reconnect polling runs in a native blob worker.
              "Content-Security-Policy": "default-src 'none'; script-src 'self'; worker-src blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'" }).end(html);
          } catch {
            res.writeHead(500).end("fixture transform failed");
          }
        });
      });
      vite = await createViteServer({
        configFile: false, envFile: false, root, appType: "custom",
        cacheDir: path.join(root, "cache"), logLevel: "error",
        plugins: [previewSourceCache()],
        optimizeDeps: { noDiscovery: true, include: [] },
        server: {
          middlewareMode: true, hmr: developmentHmr(http),
          fs: { strict: true, allow: [root],
            deny: [".env", ".env.*", "*.{crt,pem}", "**/server/**", "**/scripts/**", "**/.local/**", "**/.agents/**"] },
        },
      });
      vite.watcher.on("all", (event, file) => {
        if (file.startsWith(path.join(root, "src/")))
          nativeEvents.push({ event, file: path.basename(file) });
      });
      http.listen(port, "127.0.0.1");
      await once(http, "listening");
      const address = http.address();
      assert(address && typeof address !== "string");
      return address.port;
    };
    const port = await start();
    const origin = `http://127.0.0.1:${port}`;
    browser = await openVerifierBrowser("chromium");
    const states: {
      page: Page; connections: number; closes: number; updates: number;
      versions: Set<string>; documents: number;
    }[] = [];
    for (let tab = 0; tab < tabs; tab++) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      contexts.push(context);
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || !["/", "/@vite/client", "/src/main.tsx", "/src/message.ts",
          viteEnvironmentUrl].includes(url.pathname)) {
          forbidden.push(url.pathname);
          return route.abort();
        }
        return route.continue();
      });
      await context.routeWebSocket("**/*", socket => {
        const url = new URL(socket.url());
        if (url.origin !== origin.replace("http:", "ws:") || url.pathname !== "/ws/vite-hmr") {
          forbidden.push(url.pathname);
          socket.close();
        } else socket.connectToServer();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(deadline);
      page.setDefaultNavigationTimeout(deadline);
      const state = { page, connections: 0, closes: 0, updates: 0, versions: new Set<string>(), documents: 0 };
      states.push(state);
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("request", request => {
        if (request.isNavigationRequest()) state.documents++;
        const url = new URL(request.url());
        if (url.pathname !== "/src/main.tsx") return;
        const version = url.searchParams.get("v");
        assert(version, "every entry request must retain the server cache-buster");
        state.versions.add(version);
        for (const key of url.searchParams.keys()) {
          assert(["v", "t"].includes(key), `unexpected entry query: ${key}`);
        }
      });
      page.on("websocket", socket => {
        socket.on("framereceived", event => {
          const payload = JSON.parse(String(event.payload));
          if (payload.type === "connected") state.connections++;
          if (payload.type === "update") {
            state.updates++;
            updateFrames.push(payload.updates);
          }
          if (payload.type === "error") errors.push("Vite error payload");
        });
        socket.on("socketerror", () => { if (!restarting) errors.push("unexpected HMR socket error"); });
        socket.on("close", () => { state.closes++; if (!restarting) errors.push("unexpected HMR disconnect"); });
      });
      await page.goto(origin);
    }
    const waitFor = async (condition: () => boolean, label: string) => {
      const until = Date.now() + deadline;
      while (!condition()) {
        assert(Date.now() < until, `deadline: ${label}`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    const rendered = async (value: string) => {
      await Promise.all(states.map(({ page }) => page.waitForFunction(
        expected => document.querySelector("#result")?.textContent === expected, value, { timeout: deadline })));
    };
    const sample = (phase: string) => {
      const entries = [...vite!.environments.client.moduleGraph.idToModuleMap.keys()]
        .filter(id => id.split("?")[0] === path.join(root, "src/main.tsx"));
      assert.equal(entries.length, 1, `${phase}: only one retained entry variant per server`);
      assert.deepEqual(errors, [], phase);
      assert.deepEqual(forbidden, [], "only disposable fixture traffic is allowed");
      for (const state of states) assert.equal(state.versions.size, 1, `${phase}: stable entry cache-buster`);
      snapshots.push({ phase, entryVariants: entries.length,
        tabs: states.map(state => ({ connections: state.connections, closes: state.closes,
          updates: state.updates, documents: state.documents, entryVersions: state.versions.size })) });
    };
    await rendered("entry-0:message-0");
    await waitFor(() => states.every(state => state.connections === 1), "all HMR handshakes");
    // Document identity proves source changes arrived through HMR, not reloads.
    await Promise.all(states.map(({ page }) => page.evaluate(() => {
      (window as any).__hmrDocument = "original-document";
    })));
    for (let revision = 1; revision <= edits; revision++) {
      // These are independent human edits, not a write burst. Chokidar drops
      // repeat change events for the same file within its 50 ms throttle.
      // Faster canonical transforms must not make the fixture outrun it.
      await new Promise(resolve => setTimeout(resolve, 75));
      await writeFile(path.join(root, "src/message.ts"), `export const message = "message-${revision}";`);
      await rendered(`entry-${revision - 1}:message-${revision}`);
      await writeFile(path.join(root, "src/main.tsx"), source(revision));
      await rendered(`entry-${revision}:message-${revision}`);
      for (const state of states) {
        assert.equal(await state.page.evaluate(() => (window as any).__hmrDocument), "original-document");
        assert.equal(state.documents, 1, "edits must not cause a full reload");
        assert.equal(state.closes, 0, "edits must preserve the native HMR connection");
      }
      sample(`edit-${revision}`);
    }
    await waitFor(() => states.every(state => state.updates >= edits * 2), "native update frames");
    // Reload all three used contexts repeatedly, without disabling browser caches.
    for (let round = 0; round < 3; round++) {
      restarting = true; // Explicit reloads intentionally replace their sockets.
      await Promise.all(states.map(({ page }) => page.reload()));
      await rendered(`entry-${edits}:message-${edits}`);
      await waitFor(() => states.every(state => state.connections === round + 2), "reload HMR handshakes");
      restarting = false;
      // Normal navigation closes the old socket; this phase expects that.
      sample(`reload-${round}`);
    }
    const oldVersions = states.map(state => [...state.versions][0]);
    const previousConnections = states.map(state => state.connections);
    restarting = true;
    await stop();
    for (const state of states) state.versions.clear();
    await start(port);
    // Vite's native disconnect/ping/reload path, not a test-issued navigation.
    await waitFor(() => states.every((state, i) => state.connections > previousConnections[i]), "restart recovery");
    await rendered(`entry-${edits}:message-${edits}`);
    for (const [index, state] of states.entries()) {
      assert.notEqual([...state.versions][0], oldVersions[index], "restart must refresh entry version");
    }
    restarting = false;
    sample("restart");
    await writeFile(path.join(root, "src/message.ts"), 'export const message = "after-restart";');
    await rendered(`entry-${edits}:after-restart`);
    sample("post-restart-edit");
    restarting = true; // Explicit navigation/teardown closes are expected.
    await Promise.all(states.map(({ page }) => page.reload()));
    await rendered(`entry-${edits}:after-restart`);
    await waitFor(() => states.every((state, i) => state.connections === previousConnections[i] + 2),
      "post-restart reload HMR handshakes");
    sample("post-restart-reload");
    await writeFile(path.join(output, "summary.json"), JSON.stringify({
      verdict: "PASS", engine: "chromium", tabs, edits, snapshots, nativeEvents, updateFrames,
    }, null, 2));
    console.log(`PASS: ${tabs} independent tabs, ${edits * 2 + 1} source edits, reloads and restart recovery`);
  } catch (error) {
    await writeFile(path.join(output, "summary.json"), JSON.stringify({
      verdict: "FAIL", errors, forbidden, snapshots, nativeEvents, updateFrames,
      browserValues: await Promise.all(contexts.map(async context =>
        context.pages()[0]?.locator("#result").textContent().catch(() => null))),
      failure: String(error),
    }, null, 2));
    throw error;
  } finally {
    restarting = true;
    await Promise.all(contexts.map(context => context.close()));
    await browser?.close();
    await stop();
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--isolated") {
  await run();
} else {
  const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME"]
    .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
  const child = fork(import.meta.filename, ["--isolated"], {
    env: { ...env, NODE_ENV: "development" }, execArgv: ["--import", "tsx"],
    detached: true, stdio: "inherit",
  });
  const timer = setTimeout(() => {
    console.error("FAIL: native HMR check exceeded its 120-second deadline");
    process.kill(-child.pid!, "SIGKILL");
  }, 120_000);
  const [code] = await once(child, "exit");
  clearTimeout(timer);
  process.exitCode = code === 0 ? 0 : 1;
}
