/**
 * Opt-in, credential-free native Chromium retention profile. Numeric evidence
 * only: no tracing, screenshots, heap snapshots, console text or page contents.
 * Uses the existing disposable source-cache child without changing its checks.
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { memoryTrend, MiB, smallReport } from "./development-soak-policy";
import { probeEnvironment, superviseProbe } from "./development-soak-process";
import { rendererLimits, rendererOptions, rendererTrend, type RendererPoint } from "./development-renderer-policy";
import { TargetHeaps } from "./development-renderer-targets";

const internal = process.argv.includes("--run");
const rootArg = process.argv.find(a => a.startsWith("--fixture-root="));
const options = rendererOptions(process.argv.slice(2).filter(a => a !== "--run" && a !== rootArg));
const output = path.resolve("generated-artifacts/development-renderer", options.smoke ? "smoke" : "soak");

async function stat(pid: number) {
  try {
    const text = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
    if (fields[0] === "Z" || fields[0] === "X") return undefined;
    // RSS page size is read from smaps_rollup below, not assumed to be 4 KiB.
    return { parent: Number(fields[1]), start: fields[19] };
  } catch (error) {
    if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

/** Require both ancestry and start-time identity before accepting native RSS. */
async function ownedMemory(root: number, start: string, rendererIds: number[]) {
  const snapshot = new Map<number, NonNullable<Awaited<ReturnType<typeof stat>>>>();
  for (const entry of await readdir("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const info = await stat(Number(entry));
    if (info) snapshot.set(Number(entry), info);
  }
  assert.equal(snapshot.get(root)?.start, start, "browser process identity changed");
  const owned = new Set([root]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, info] of snapshot) {
      if (!owned.has(pid) && owned.has(info.parent)) { owned.add(pid); changed = true; }
    }
    assert(owned.size < 2048, "browser descendant budget");
  }
  assert(rendererIds.length > 0 && rendererIds.every(pid => owned.has(pid)),
    "CDP renderers must belong to the disposable browser");
  let ownedRss = 0, rendererRss = 0;
  for (const pid of owned) {
    let rss: number;
    try {
      const text = await readFile(`/proc/${pid}/smaps_rollup`, "utf8");
      const match = /^Rss:\s+(\d+) kB$/m.exec(text);
      assert(match, "native RSS unavailable");
      rss = Number(match[1]) * 1024;
    } catch (error) {
      // Transient utility process exits are OK; a missing renderer is not.
      if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "") && !rendererIds.includes(pid)) continue;
      throw error;
    }
    assert.equal((await stat(pid))?.start, snapshot.get(pid)?.start, "RSS process identity changed");
    ownedRss += rss;
    if (rendererIds.includes(pid)) rendererRss += rss;
  }
  return { ownedRss, rendererRss, rendererCount: rendererIds.length };
}

async function run() {
  const results: Record<string, {
    mainEditor: ReturnType<typeof rendererTrend>; targetEvidence: ReturnType<TargetHeaps["evidence"]>;
  }> = {};
  for (const mode of ["stable", "slow-leak", "worker-leak", "frame-leak"]) {
    const samples: RendererPoint[] = [], serverSamples: any[] = [];
    let targets: TargetHeaps | undefined;
    let heapCapability = "unverified";
    let stage = "fixture-start";
    const report = async (verdict: string) => writeFile(path.join(output, mode + ".json"), smallReport({
      verdict, mode, stage, options, limits: rendererLimits, heapCapability,
      evidenceScope: "separate main editor, owned worker and OOPIF post-GC V8 heaps; all owned renderer RSS and owned-browser RSS; not server memory",
      targetEvidence: targets?.evidence() ?? [
        { kind: "worker", verdict: "UNVERIFIED", targets: [] },
        { kind: "frame", verdict: "UNVERIFIED", targets: [] },
      ],
      samples, renderer: samples.length >= 8 ? rendererTrend(samples) : null,
      serverEvidence: { samples: serverSamples,
        trend: serverSamples.length >= 8 ? memoryTrend(serverSamples) : null,
        provesRendererBounded: false },
    }));
    const proc = fork(path.resolve("scripts/probe-development-source-cache.ts"),
      ["--child", "fixed", rootArg!], {
        env: { ...probeEnvironment(), NODE_ENV: "development", REPL_ID: "isolated-renderer-probe" },
        execArgv: ["--expose-gc", "--max-old-space-size=1024", "--import", "tsx"],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
    const receive = () => new Promise<any>((resolve, reject) => {
      const finish = (error?: Error, value?: any) => {
        clearTimeout(timer); proc.off("message", message); proc.off("exit", exit);
        error ? reject(error) : resolve(value);
      };
      const message = (value: any) => finish(value.type === "error" ? new Error("fixture command failed") : undefined, value);
      const exit = () => finish(new Error("fixture exited before response"));
      const timer = setTimeout(() => finish(new Error("fixture response deadline")), 60_000);
      proc.once("message", message); proc.once("exit", exit);
    });
    const command = async (command: string, extra = {}) => {
      const pending = receive(); proc.send({ command, ...extra }); return pending;
    };
    let browserServer: Awaited<ReturnType<typeof chromium.launchServer>> | undefined;
    let browser: Awaited<ReturnType<typeof chromium.connect>> | undefined;
    // Independent cross-site frame fixture; no application data or credentials.
    const frameServer = createServer((req, res) => {
      if (req.url !== "/frame") { res.writeHead(404).end(); return; }
      res.setHeader("Content-Type", "text/html");
      res.end("<!doctype html><title>Numeric retention control</title>");
    });
    try {
      const ready = await receive();
      frameServer.listen(0, "127.0.0.1");
      await once(frameServer, "listening");
      const frameOrigin = `http://localhost:${(frameServer.address() as { port: number }).port}`;
      stage = "browser-start";
      browserServer = await chromium.launchServer({
        env: probeEnvironment(), timeout: 20_000,
        ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--site-per-process"],
      });
      const browserPid = browserServer.process().pid!;
      const browserStart = (await stat(browserPid))!.start;
      browser = await chromium.connect(browserServer.wsEndpoint());
      const context = await browser.newContext({ serviceWorkers: "block" });
      context.setDefaultTimeout(30_000);
      const origin = `http://127.0.0.1:${ready.port}`;
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && url.pathname === "/__renderer-worker.js")
          return route.fulfill({ contentType: "text/javascript", body: "globalThis.onmessage = () => postMessage(1); postMessage(1);" });
        if (url.href === frameOrigin + "/frame") return route.continue();
        return url.origin === origin && !url.pathname.startsWith("/api/") ?
          route.continue() : route.abort();
      });
      const page = await context.newPage();
      let pageErrors = 0, failedModules = 0;
      page.on("pageerror", () => pageErrors++);
      page.on("response", r => { if (r.status() >= 400 && !new URL(r.url()).pathname.startsWith("/api/")) failedModules++; });
      stage = "editor-load";
      await page.goto(origin + "/ce-se-pipeline", { waitUntil: "networkidle" });
      const editor = page.getByTestId("code-input");
      await editor.waitFor({ state: "visible" });
      await page.evaluate(async () => { await import(/* @vite-ignore */ ("/src/" + "__memory_revision.tsx")); });
      await page.waitForFunction(() => (globalThis as any).__memoryRevision === 0);
      const cdp = await context.newCDPSession(page);
      const system = await browser.newBrowserCDPSession();
      stage = "target-fixtures";
      // evaluate() has no Playwright action timeout. Bound fixture startup
      // explicitly as well as retaining the whole owned-process deadline.
      let fixtureTimer: ReturnType<typeof setTimeout>;
      try { await Promise.race([page.evaluate(async frameOrigin => {
        await new Promise<void>((resolve, reject) => {
          const worker = new Worker("/__renderer-worker.js");
          (globalThis as any).__retentionWorker = worker;
          worker.onmessage = () => resolve();
          worker.onerror = () => reject(new Error("worker fixture failed"));
        });
        await new Promise<void>((resolve, reject) => {
          const frame = document.createElement("iframe");
          frame.src = frameOrigin + "/frame";
          frame.onload = () => resolve();
          frame.onerror = () => reject(new Error("frame fixture failed"));
          document.body.append(frame);
        });
      }, frameOrigin), new Promise<never>((_, reject) => {
        fixtureTimer = setTimeout(() => reject(new Error("target fixture deadline")), 30_000);
      })]); } finally { clearTimeout(fixtureTimer!); }
      const { targetInfo } = await system.send("Target.getTargetInfo", {
        targetId: (await cdp.send("Target.getTargetInfo")).targetInfo.targetId,
      });
      assert(targetInfo.browserContextId, "owned context identity required");
      targets = new TargetHeaps(system, targetInfo.browserContextId, {
        worker: origin + "/__renderer-worker.js", frame: frameOrigin + "/frame",
      });
      await targets.discover();
      // Detect unsupported commands once. Protocol/target failures never become
      // a fabricated zero measurement or a passing RSS-only heap claim.
      stage = "heap-capability";
      try {
        await cdp.send("HeapProfiler.collectGarbage");
        const usage = await cdp.send("Runtime.getHeapUsage");
        assert(Number.isFinite(usage.usedSize) && usage.usedSize > 0);
        heapCapability = "post-GC Runtime.getHeapUsage.usedSize";
      } catch (error) {
        if (!/wasn't found|not supported|not found/i.test(String(error))) throw error;
        heapCapability = "unsupported";
      }
      const interact = async (revision: number) => {
        await editor.fill(`// local synthetic edit ${revision}\nlet value = ${revision % 2};`);
        assert(await editor.inputValue() === `// local synthetic edit ${revision}\nlet value = ${revision % 2};`);
        await page.evaluate(async revision => {
          const response = await fetch(`/src/index.css?v=renderer-${revision}`);
          if (!response.ok) throw new Error("CSS request failed");
          await response.arrayBuffer();
        }, revision);
        await command("edit", { revision });
        await page.waitForFunction(revision => (globalThis as any).__memoryRevision === revision, revision);
        await page.waitForFunction(revision =>
          getComputedStyle(document.documentElement).getPropertyValue("--retention-revision").trim() === String(revision), revision);
      };
      // Warm imports, editor state and CSS/HMR before measured samples.
      stage = "warmup";
      for (let i = 1; i <= 3; i++) await interact(i);
      const ticks = mode !== "stable" ? 20 : options.ticks;
      const intervalMs = mode !== "stable" ? 1000 : options.intervalMs;
      const started = performance.now();
      stage = "sampling";
      for (let tick = 0; tick < ticks; tick++) {
        await delay(Math.max(0, started + (tick + 1) * intervalMs - performance.now()));
        await interact(tick + 4);
        if (mode === "slow-leak") await page.evaluate(() => {
          // Plain JS numbers force retained V8 heap, not external ArrayBuffer
          // storage. The finite loop caps the synthetic leak at 20 MiB.
          ((globalThis as any).__rendererLeak ??= []).push(new Array(128 * 1024).fill(42));
        });
        await targets.discover();
        if (mode === "worker-leak") await targets.allocate("worker");
        if (mode === "frame-leak") await targets.allocate("frame");
        let heapUsed: number | null = null;
        if (heapCapability !== "unsupported") {
          await cdp.send("HeapProfiler.collectGarbage");
          heapUsed = (await cdp.send("Runtime.getHeapUsage")).usedSize;
          assert(Number.isFinite(heapUsed) && heapUsed > 0);
        }
        const processes = await system.send("SystemInfo.getProcessInfo");
        const rss = await ownedMemory(browserPid, browserStart,
          processes.processInfo.filter(p => p.type === "renderer").map(p => p.id));
        samples.push({ elapsedMs: performance.now() - started, heapUsed, ...rss });
        await targets.sample(performance.now() - started);
        const server = await command("sample", { phase: "renderer-independent" });
        // Select numeric fields explicitly; never persist IPC error/page text.
        serverSamples.push({ elapsedMs: server.elapsedMs, heapUsed: server.heapUsed, rss: server.rss, modules: server.modules });
        await report("RUNNING");
      }
      assert.equal(pageErrors, 0, "native editor must have no page errors");
      assert.equal(failedModules, 0, "native modules must load");
      stage = "trend-assertions";
      const trend = rendererTrend(samples);
      assert.equal(trend.verdict, mode === "slow-leak" ? "GROWTH" : "BOUNDED_WINDOW",
        "renderer evidence must distinguish stable interactions from the slow leak");
      if (mode === "slow-leak") {
        assert(trend.heapSupported && trend.heap!.delta > 4 * MiB && trend.heap!.perHour > 16 * MiB,
          "sensitivity must come from native post-GC renderer heap");
        assert(samples.at(-1)!.heapUsed! - samples[0].heapUsed! < rendererLimits.heapGrowth,
          "slow leak must be detected below the short-run heap allowance");
        assert(memoryTrend(serverSamples).plateau, "browser leak control must not depend on server growth");
      } else for (const point of samples) {
        assert(point.heapUsed! - samples[0].heapUsed! <= rendererLimits.heapGrowth, "renderer heap budget");
        assert(point.rendererRss - samples[0].rendererRss <= rendererLimits.rssGrowth, "renderer RSS budget");
        assert(point.ownedRss - samples[0].ownedRss <= rendererLimits.rssGrowth, "owned browser RSS budget");
      }
      for (const category of targets.evidence()) {
        const leaking = mode === category.kind + "-leak";
        for (const target of category.targets) {
          assert(target.samples.length === ticks, "target appeared after baseline");
          if (target.verdict === "UNVERIFIED") continue;
          const syntheticLeak = leaking && target.source === "synthetic-control";
          assert.equal(target.verdict, syntheticLeak ? "GROWTH" : "BOUNDED_WINDOW",
            "independent target control must distinguish stable heaps from leaks");
          if (syntheticLeak) {
            assert(target.heap && target.heap.delta > 4 * MiB && target.heap.perHour > 16 * MiB,
              "sensitivity requires native target heap growth");
            assert(memoryTrend(serverSamples).plateau, "target leak must not depend on server growth");
          }
          for (const point of target.samples)
            assert(point.heapUsed! - target.samples[0].heapUsed! < rendererLimits.heapGrowth,
              "target heap must stay below short-run allowance");
        }
      }
      results[mode] = { mainEditor: trend, targetEvidence: targets.evidence() };
      await targets.close();
      await context.close();
      stage = "window-finished";
      await report("PASS");
    } catch {
      await report("FAIL");
      throw new Error("Renderer retention profile failed; see numeric evidence");
    } finally {
      try {
        try { await browser?.close(); }
        finally { await browserServer?.close(); }
      } finally {
        frameServer.closeAllConnections();
        if (frameServer.listening) await new Promise<void>(resolve => frameServer.close(() => resolve()));
        if (proc.exitCode === null && proc.signalCode === null) {
          const exited = once(proc, "exit");
          const force = setTimeout(() => proc.kill("SIGKILL"), 10_000);
          try {
            if (proc.connected) proc.send({ command: "close" }); else proc.kill("SIGTERM");
            const [code, signal] = await exited;
            assert(code === 0 && signal === null, "fixture must exit cleanly");
          } finally { clearTimeout(force); }
        } else assert.equal(proc.exitCode, 0, "fixture died before cleanup");
      }
    }
  }
  await writeFile(path.join(output, "summary.json"), smallReport({
    verdict: "PASS", options, rendererEvidence: results,
    targetCoverage: (["worker", "frame"] as const).map(kind => ({
      kind, verdict: results.stable.targetEvidence.find(t => t.kind === kind)?.syntheticControl === "BOUNDED_WINDOW" &&
        results[kind + "-leak"].targetEvidence.find(t => t.kind === kind)?.syntheticControl === "GROWTH" ?
        "VERIFIED_CONTROLS" : "UNVERIFIED",
    })),
    scope: "bounded native Chromium window only; missing worker/OOPIF categories remain UNVERIFIED; server plateau and main heap do not cover them",
  }));
}

if (internal) {
  assert(rootArg, "supervised fixture root required");
  await run();
} else {
  const root = path.resolve(".cache/development-memory");
  await mkdir(root, { recursive: true });
  const lock = path.join(root, "source-cache.lock");
  await mkdir(lock);
  let fixture: string | undefined;
  try {
    fixture = await mkdtemp(path.join(root, "renderer-"));
    await mkdir(output, { recursive: true });
    for (const name of ["stable", "slow-leak", "worker-leak", "frame-leak", "summary"]) await rm(path.join(output, name + ".json"), { force: true });
    await superviseProbe(import.meta.filename,
      ["--run", `--fixture-root=${fixture}`, ...process.argv.slice(2)], options.durationMs + 6 * 60_000);
  } catch {
    await writeFile(path.join(output, "summary.json"), smallReport({ verdict: "FAIL", options }));
    throw new Error("Renderer profile failed, timed out, or required emergency cleanup");
  } finally {
    if (fixture) await rm(fixture, { recursive: true, force: true });
    await rm(lock, { recursive: true, force: true });
  }
}
