import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, firefox, type BrowserServer, type BrowserContext, type Page } from "playwright-core";
import { nativeP2PDeadlineMs } from "./p2p-integrity-budget";

const bounded = <T>(job: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([job, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms);
  })]).finally(() => clearTimeout(timer));
};

function descendants(roots: number[]): number[] {
  const rows = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 5000 })
    .trim().split("\n").map(line => line.trim().split(/\s+/).map(Number));
  const all = new Set(roots);
  for (let changed = true; changed;) {
    changed = false;
    for (const [pid, parent] of rows) if (all.has(parent) && !all.has(pid)) { all.add(pid); changed = true; }
  }
  return [...all];
}
function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error: any) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

export function assertMixedP2PTransfer(sender: any, receiver: any, size: number, digest: string) {
  for (const state of [sender, receiver]) {
    assert.equal(state.error, null);
    assert.equal(state.complete, true, "Both native peers must complete");
    assert.equal(state.candidates?.[0], "host");
    assert.ok(["host", "prflx"].includes(state.candidates?.[1]), "No server-reflexive or relay candidate");
  }
  assert.equal(sender.reads, Math.ceil(size / 65536), "Exactly one bounded source-reading pass");
  assert.equal(receiver.reads, 0);
  assert.equal(receiver.blobSize, size);
  assert.equal(receiver.checkedBytes, size, "Entire receiver Blob independently readable");
  assert.equal(receiver.digest, digest, "Independent Node SHA-256 must match received bytes");
  assert.equal(sender.sentMode, "SHA-256");
  assert.equal(receiver.receipt, null);
  assert.deepEqual(sender.wireReceipt, { type: "end", sha256: digest });
}

/** Two launchServer calls: separate native browser processes, profiles, pages and workers. */
export async function auditMixedP2P(options: {
  origin: string; assets: Set<string>; workerPath: string; source: string;
  size: number; digest: string; env: Record<string, string>; downloadedEnv: Record<string, string>;
  results: Record<string, any>[];
}) {
  const { origin, size } = options;
  for (const engines of [[chromium, firefox], [firefox, chromium]]) {
    const direction = engines.map(engine => engine.name()).join("→");
    const result: Record<string, any> = { direction, size, status: "RUNNING", phase: "launch", stages: [] };
    options.results.push(result);
    const servers: BrowserServer[] = [], contexts: BrowserContext[] = [], pages: Page[] = [];
    const active = [new Set<unknown>(), new Set<unknown>()], workerURLs: string[][] = [[], []];
    const errors: string[] = [], unexpected: string[] = [];
    let failure: unknown;
    console.log(`Independent native P2P: ${direction}, ${size} bytes`);
    try {
      for (const [index, engine] of engines.entries()) {
        const server = await engine.launchServer({ timeout: 30_000,
          env: engine === chromium ? options.env : options.downloadedEnv,
          ...(engine === chromium ? { executablePath: "/repl/tools/bin/chromium",
            args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
        servers.push(server);
        const browser = await engine.connect(server.wsEndpoint(), { timeout: 30_000 });
        const context = await bounded(browser.newContext({ serviceWorkers: "block" }), 30_000, "Context creation");
        contexts.push(context);
        await context.route("**/*", route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin || !(url.pathname === "/" || options.assets.has(url.pathname))) {
            unexpected.push(url.href); return route.abort();
          }
          return route.continue();
        });
        const page = await bounded(context.newPage(), 30_000, "Page creation"); pages.push(page);
        page.on("worker", worker => {
          active[index].add(worker); workerURLs[index].push(worker.url());
          worker.on("close", () => active[index].delete(worker));
        });
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(origin, { timeout: 30_000 });
        await page.waitForFunction("typeof window.p2pParticipantStart === 'function'", undefined, { timeout: 30_000 });
        result[index === 0 ? "senderVersion" : "receiverVersion"] = browser.version();
      }
      assert.notEqual(servers[0].process().pid, servers[1].process().pid);
      result.independentProcesses = true;
      await pages[0].locator("#native-source").setInputFiles(options.source, { timeout: 30_000 });
      for (const baseline of [true, false]) {
        result.phase = baseline ? "native cross-browser RTC baseline" : "file transfer";
        const stage: Record<string, any> = { baseline, status: "RUNNING", signals: [0, 0] };
        result.stages.push(stage);
        const run = async () => {
          await pages[1].evaluate(({ baseline, size }) =>
            (window as any).p2pParticipantStart("receiver", baseline, size), { baseline, size });
          await pages[0].evaluate(({ baseline, size }) =>
            (window as any).p2pParticipantStart("sender", baseline, size), { baseline, size });
          const states: any[] = [];
          for (;;) {
            for (let index = 0; index < 2; index++) {
              const state = await pages[index].evaluate(() => (window as any).p2pParticipantState());
              states[index] = state; stage[index === 0 ? "sender" : "receiver"] = state;
              assert.equal(state.error, null, `${direction} ${result.phase}: ${state.error}`);
              for (const signal of state.signals) {
                assert.ok(++stage.signals[index] <= 128, "Bounded signaling count");
                assert.ok(JSON.stringify(signal).length <= 65536, "Bounded signaling payload");
                await pages[1 - index].evaluate(value => (window as any).p2pParticipantSignal(value), signal);
              }
            }
            if (states.every(state => state.complete)) break;
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          for (const state of states) {
            assert.equal(state.candidates?.[0], "host");
            assert.ok(["host", "prflx"].includes(state.candidates?.[1]));
          }
          if (!baseline) assertMixedP2PTransfer(states[0], states[1], size, options.digest);
          await Promise.all(pages.map(page => page.evaluate(() => (window as any).p2pParticipantClose())));
          for (const page of pages) assert.equal(await page.evaluate(() => (window as any).p2pParticipantState().closed), true);
          stage.status = "PASS";
        };
        // A stalled automation call cannot outlive the native transfer deadline.
        await bounded(run(), baseline ? 65_000 : nativeP2PDeadlineMs(size) + 10_000, result.phase);
        console.log(`${direction}: ${result.phase} passed`);
      }
      for (let tries = 0; active.some(workers => workers.size) && tries < 100; tries++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.deepEqual(active.map(workers => workers.size), [0, 0], "Workers close before contexts");
      assert.deepEqual(workerURLs.map(urls => urls.length), [1, 0], "Only sender hashes in a real worker");
      assert.ok(workerURLs.flat().every(url => new URL(url, origin).pathname === options.workerPath));
      assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
      result.workers = workerURLs.map(urls => urls.length);
      result.remainingWorkersBeforeContextClose = active.map(workers => workers.size);
    } catch (error) {
      failure = error; result.error = String(error);
      result.finalStates = await Promise.all(pages.map(async page => {
        try { return await bounded(page.evaluate(() => (window as any).p2pParticipantState()), 2000, "Failure diagnostics"); }
        catch (error) { return { diagnosticError: String(error) }; }
      }));
      const stage = result.stages.at(-1);
      if (stage) stage.status = "FAIL";
    }
    finally {
      result.phaseAtCleanup = result.phase;
      let pids = servers.map(server => server.process().pid!);
      try { pids = descendants(pids); } catch (error) {
        failure = new AggregateError([failure, error].filter(Boolean), "Could not inspect native descendants");
      }
      try {
        await bounded(Promise.all(contexts.map(context => context.close())), 10_000, "Context cleanup");
        await bounded(Promise.all(servers.map(server => server.close())), 10_000, "Browser process cleanup");
      } catch (error) {
        failure = new AggregateError([failure, error].filter(Boolean), "Native audit cleanup failed");
        await Promise.allSettled(servers.map(server => bounded(server.kill(), 5000, "Emergency browser kill")));
        for (const pid of pids.filter(alive)) {
          try { process.kill(pid, "SIGKILL"); } catch (error: any) { if (error.code !== "ESRCH") throw error; }
        }
      }
      for (let tries = 0; pids.some(alive) && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 50));
      result.survivingPids = pids.filter(alive);
      result.remainingWorkersAfterContextClose = active.map(workers => workers.size);
      if (result.survivingPids.length || active.some(workers => workers.size)) {
        failure = new Error(`Native processes/workers survived cleanup: ${JSON.stringify(result)}`);
        // Forced cleanup is recorded as failure, never native shutdown evidence.
        result.forcedCleanup = true;
        for (const pid of result.survivingPids) {
          try { process.kill(pid, "SIGKILL"); } catch (error: any) { if (error.code !== "ESRCH") throw error; }
        }
      }
      result.status = failure ? "FAIL" : "PASS";
      if (failure) result.error = String(failure);
    }
  }
  assert.deepEqual(options.results.map(result => result.direction), ["chromium→firefox", "firefox→chromium"]);
  assert.ok(options.results.every(result => result.status === "PASS"),
    `Independent native browser audit failed: ${JSON.stringify(options.results)}`);
}
