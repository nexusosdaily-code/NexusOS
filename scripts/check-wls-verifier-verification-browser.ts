import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, readFile, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { resolve, join } from "node:path";
import { build } from "vite";
import type { Browser, BrowserContext, Page, Worker as WorkerHandle } from "playwright-core";
import { resourceFixtures } from "./fixtures/wls-verifier-resource-fixtures";
import { portableCanonical, verifyPortableProof } from "../shared/wls-portable-proof";
import { openVerifierBrowser, verifierEngines, type VerifierEngine } from "./wls-verifier-browser-engine";
import {
  assessRetainedMemory, MEMORY_CHECKPOINT_CYCLES, MEMORY_SOAK_CYCLES,
  openMemoryDiagnostics, type MemorySample,
} from "./wls-verifier-memory-diagnostics";

import { verifierTrustFixtures } from "../tests/wls-verifier-trust-fixtures";
import { sealPortableProof } from "../server/wls-portable-issuer";
import { authenticateTrust } from "../shared/wls-verifier-trust";
import { checkPendingApprovals, pendingApprovalPlugin } from "./wls-verifier-approval-soak";

declare global {
  interface Window {
    verificationProbe: {created:number; terminated:number; held:number; hold:boolean; holdPin:boolean; release:(() => void) | null; ticks:number; largeTicks:number[]; pinMessages:number};
    terminationFault: {created:number; terminated:number; suppressedCalls:number; releases:Record<number, () => void>; held:number; heldEventType:string | null; releaseEvent:(() => void) | null};
    lateCloseFault: {created:number; terminated:number; releases:(() => void)[]; releaseAttempts:number[]};
  }
}
// All disposable faults and the ordinary application use this exact barrier.
// Only native close events observed before teardown satisfy its unchanged 5s deadline.
function observeWorkerClosure(page: Page, origin: string) {
  const native = {created:0, closed:0};
  page.on("worker", worker => {
    native.created++;
    assert.equal(new URL(worker.url()).origin, origin);
    worker.once("close", () => native.closed++);
  });
  return {
    native,
    async stopped() {
      const deadline = Date.now() + 5000;
      while (native.closed !== native.created && Date.now() < deadline) await delay(25);
      assert.equal(native.closed, native.created, "Native worker close required before context teardown");
    },
  };
}

async function checkMissingTermination(browser: Browser, engine: VerifierEngine, origin: string,
  routeLoopback: (context: BrowserContext) => Promise<void>, proof: string,
  attempts = 1, suppressedAttempts = [1],
  scenario: "successful verification" | "cancellation" | "cancellation after verification" | "selection" = "successful verification") {
  const cancellation = scenario === "cancellation" || scenario === "cancellation after verification";
  const pendingFault = cancellation || scenario === "selection";
  assert(suppressedAttempts.length > 0);
  assert.equal(new Set(suppressedAttempts).size, suppressedAttempts.length);
  assert(suppressedAttempts.every(attempt => Number.isInteger(attempt) && attempt >= 1 && attempt <= attempts));
  if (pendingFault) {
    assert.equal(attempts, 1, "Pending invalidation fault must stay isolated");
    assert.deepEqual(suppressedAttempts, [1], "Suppress only the original pending worker");
  }
  // Separate context: this shim never reaches the ordinary application/soak run.
  const context = await browser.newContext({serviceWorkers:"block"});
  let contextClosed = false;
  context.once("close", () => {contextClosed = true;});
  try {
    await routeLoopback(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const closure = observeWorkerClosure(page, origin);
    const workers: {worker:WorkerHandle; closed:boolean}[] = [];
    page.on("worker", worker => {
      const record = {worker, closed:false};
      workers.push(record);
      worker.once("close", () => {record.closed = true;});
    });
    await page.addInitScript(({suppressedAttempts, scenario}) => {
      const state = {created:0, terminated:0, suppressedCalls:0, releases:{} as Record<number, () => void>,
        held:0, heldEventType:null as string | null, releaseEvent:null as (() => void) | null};
      Object.assign(window, {terminationFault:state});
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        private stopped = false;
        private suppress: boolean;
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          const attempt = ++state.created;
          this.suppress = suppressedAttempts.includes(attempt);
          if (this.suppress) state.releases[attempt] = () => {
            this.suppress = false;
            NativeWorker.prototype.terminate.call(this);
            delete state.releases[attempt];
          };
        }
        terminate() {
          if (!this.stopped) {this.stopped = true; state.terminated++;}
          // Successful jobs call terminate twice. Suppress each selected worker,
          // including repeat calls, not merely its first terminate call.
          if (this.suppress) {state.suppressedCalls++; return;}
          super.terminate();
        }
        set onmessage(handler: ((this: Worker, ev: MessageEvent) => unknown) | null) {
          super.onmessage = handler ? event => {
            if (this.suppress && (((scenario === "cancellation" || scenario === "selection") && event.data?.type === "pin") ||
                (scenario === "cancellation after verification" && event.data?.type === "verified"))) {
              if (!event.isTrusted) throw new Error("Expected an original native worker event");
              if (event.data.type === "pin" && !/^[a-f0-9]{64}$/.test(event.data.keyId))
                throw new Error("Expected a native pin-request payload");
              if (event.data.type === "verified" &&
                  (event.data.view?.authenticity !== "verified" || event.data.view?.integrity !== "verified"))
                throw new Error("Expected a successful native crypto result");
              if (state.held !== 0) throw new Error("Only one native event may be held");
              state.held++;
              state.heldEventType = event.data.type;
              // Deliver the original event to the original application callback.
              // Redispatching or manufacturing an event would test the shim instead.
              state.releaseEvent = () => {state.releaseEvent=null; handler.call(this, event);};
            } else handler.call(this, event);
          } : null;
        }
      };
    }, {suppressedAttempts, scenario});
    await page.goto(origin);
    assert.deepEqual(errors, [], "Disposable termination shim must initialize without browser exceptions");
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await page.getByTestId("input-proof").setInputFiles({
        name:`synthetic-termination-control-${attempt}.wlsproof`, mimeType:"application/json", buffer:Buffer.from(proof),
      });
      await page.getByTestId("status-authenticity").getByText("pending", {exact:true}).waitFor();
      const workerReady = page.waitForEvent("worker");
      await page.getByTestId("button-verify").click();
      const worker = await workerReady;
      if (pendingFault) {
        await page.waitForFunction(() => window.terminationFault.releaseEvent !== null);
        assert.deepEqual(await page.evaluate(() => ({
          held:window.terminationFault.held, heldEventType:window.terminationFault.heldEventType,
          terminated:window.terminationFault.terminated, suppressedCalls:window.terminationFault.suppressedCalls,
        })), {held:1, heldEventType:scenario === "cancellation after verification" ? "verified" : "pin",
          terminated:0, suppressedCalls:0},
        "Hold the selected native phase before UI invalidation or any attempted termination");
        if (scenario === "selection") {
          // Exercise real sample selection, not the explicit Cancel action.
          await page.getByTestId("button-sample-build").click();
          await page.waitForFunction(() =>
            document.querySelector('[data-testid="button-verify"]')?.hasAttribute("disabled") === false);
          await page.getByTestId("status-authenticity").getByText("pending", {exact:true}).waitFor();
          assert.equal(await page.getByTestId("text-error").count(), 0);
        } else {
          await page.getByTestId("button-cancel-verification").click();
          await page.getByTestId("text-error").filter({hasText:/cancelled/}).waitFor();
          await page.getByTestId("status-authenticity").getByText("not verified", {exact:true}).waitFor();
        }
        assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
      } else {
        await page.getByTestId("status-authenticity").getByText("verified", {exact:true}).waitFor();
      }
      assert.equal(workers.length, attempt, "Each real proof attempt must create exactly one observed worker");
      assert.equal(workers[attempt - 1].worker, worker);
      const calls = await page.evaluate(() => ({
        created:window.terminationFault.created, terminated:window.terminationFault.terminated,
      }));
      assert.deepEqual(calls, {created:attempt, terminated:attempt},
        "Every completed or invalidated attempt must receive termination even when native terminations are suppressed");
      if (!suppressedAttempts.includes(attempt)) {
        const deadline = Date.now() + 5000;
        while (!workers[attempt - 1].closed && Date.now() < deadline) await delay(25);
        assert.equal(workers[attempt - 1].closed, true, "Unsuppressed workers must close normally before the barrier");
      }
    }
    const calls = await page.evaluate(() => ({
      created:window.terminationFault.created, terminated:window.terminationFault.terminated,
      suppressedCalls:window.terminationFault.suppressedCalls,
      held:window.terminationFault.held, heldEventType:window.terminationFault.heldEventType,
      eventPending:window.terminationFault.releaseEvent !== null,
    }));
    assert.equal(calls.created, attempts, "Every sequential attempt must create a native worker");
    assert.equal(calls.terminated, attempts, "Counter-only cleanup would incorrectly pass this fixture");
    assert(calls.suppressedCalls > 0, "Application must have attempted termination");
    assert.equal(calls.held, pendingFault ? 1 : 0);
    assert.equal(calls.heldEventType, pendingFault ? scenario === "cancellation after verification" ? "verified" : "pin" : null);
    assert.equal(calls.eventPending, pendingFault);
    const closedByAttempt = workers.map(record => record.closed);
    assert.deepEqual(closedByAttempt, workers.map((_, index) => !suppressedAttempts.includes(index + 1)),
      "Only selected workers may remain live; later successful workers must not hide them");
    const beforeCleanup = {...closure.native};
    const rejectionStages = [];
    for (let released = 0; released < suppressedAttempts.length; released++) {
      const liveAttempts = suppressedAttempts.slice(released);
      const expectedClosed = workers.map((_, index) => !liveAttempts.includes(index + 1));
      assert.deepEqual(workers.map(record => record.closed), expectedClosed);
      const started = Date.now();
      await assert.rejects(closure.stopped(), error =>
        error instanceof assert.AssertionError &&
        error.message.includes("Native worker close required before context teardown"));
      const rejectedAfterMs = Date.now() - started;
      assert(rejectedAfterMs >= 5000, "The shared native-close barrier must retain its full five-second deadline");
      assert.equal(contextClosed, false, "Fault must be rejected before context cleanup");
      assert.equal(page.isClosed(), false, "Fault must be rejected before page cleanup");
      assert.deepEqual(closure.native, {created:attempts, closed:attempts - liveAttempts.length});
      assert.deepEqual(workers.map(record => record.closed), expectedClosed);
      for (const attempt of liveAttempts) {
        assert.equal(await workers[attempt - 1].worker.evaluate("1 + 1"), 2,
          `Suppressed native worker ${attempt} must still be live after barrier rejection`);
      }
      rejectionStages.push({liveAttempts, rejectedAfterMs, native:{...closure.native},
        closedByAttempt:workers.map(record => record.closed)});
      if (pendingFault) {
        await page.evaluate(() => window.terminationFault.releaseEvent!());
        assert.equal(await page.evaluate(() => window.terminationFault.releaseEvent === null), true);
        await page.getByTestId("status-authenticity").getByText(
          scenario === "selection" ? "pending" : "not verified", {exact:true}).waitFor();
        if (cancellation) await page.getByTestId("text-error").filter({hasText:/cancelled/}).waitFor();
        assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
        assert.equal(await workers[liveAttempts[0] - 1].worker.evaluate("1 + 1"), 2,
          "Releasing an invalidated event must not hide the live worker");
      }
      // Release exactly one worker. The next iteration must still reject any
      // remaining live worker; page/context teardown can never supply evidence.
      const attempt = liveAttempts[0];
      await page.evaluate(attempt => window.terminationFault.releases[attempt](), attempt);
      const deadline = Date.now() + 5000;
      while (!workers[attempt - 1].closed && Date.now() < deadline) await delay(25);
      assert.equal(workers[attempt - 1].closed, true, "The explicitly terminated worker must close before teardown");
      assert.deepEqual(workers.map(record => record.closed),
        workers.map((_, index) => !liveAttempts.slice(1).includes(index + 1)));
      assert.equal(contextClosed, false);
      assert.equal(page.isClosed(), false);
    }
    await closure.stopped();
    assert.equal(contextClosed, false);
    assert.equal(page.isClosed(), false);
    assert.deepEqual(closure.native, {created:attempts, closed:attempts});
    assert(workers.every(record => record.closed), "Explicit termination must close every remaining worker");
    assert.equal(await page.evaluate(() => Object.keys(window.terminationFault.releases).length), 0);
    assert.deepEqual(errors, [], "Fault must not be a browser/script exception");
    console.log(JSON.stringify({engine, scenario, scope:scenario === "selection"
      ? "disposable selection missing-termination fixture" : scenario === "cancellation after verification"
      ? "disposable post-crypto cancellation missing-termination fixture" : scenario === "cancellation"
      ? "disposable cancellation missing-termination fixture" : attempts === 1
      ? "disposable missing-termination fixture" : suppressedAttempts.length > 1
      ? "disposable sequential multiple-live-workers fixture" : "disposable sequential partial-closure fixture",
      fixtureOutcome:"rejected as expected by native-close barrier", rejectionStages,
      attempts, suppressedAttempts, closedByAttempt,
      calls, beforeCleanup, afterExplicitTermination:{...closure.native},
      rejectedBeforeContextCleanup:true, cleanupBeforeContextClose:true,
      applicationOutcome:"not assessed by this fixture"}));
  } finally {await context.close();}
}
async function checkLateWorkerClosure(browser: Browser, engine: VerifierEngine, origin: string,
  routeLoopback: (context: BrowserContext) => Promise<void>, proof: string,
  failureAfterRetention?: {assertion?: assert.AssertionError; teardown?: "page" | "context"; releaseFailure?:boolean}) {
  const context = await browser.newContext({serviceWorkers:"block"});
  let contextClosed = false;
  context.once("close", () => {contextClosed = true;});
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let page: Page | undefined;
  let closure: ReturnType<typeof observeWorkerClosure> | undefined;
  const workers: {worker:WorkerHandle; closedAt:number | null}[] = [];
  let originalFailure: unknown;
  try {
    await routeLoopback(context);
    page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    closure = observeWorkerClosure(page, origin);
    page.on("worker", worker => {
      const record = {worker, closedAt:null as number | null};
      workers.push(record);
      worker.once("close", () => {record.closedAt = performance.now();});
    });
    await page.addInitScript(({releaseFailure}) => {
      const state = {created:0, terminated:0, releases:[] as (() => void)[], releaseAttempts:[] as number[]};
      window.lateCloseFault = state;
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        private stopped = false;
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          state.created++;
          const attempt = state.created;
          state.releases.push(() => {
            state.releaseAttempts.push(attempt);
            if (releaseFailure && attempt === 1) throw new Error("Intentional first worker release failure");
            NativeWorker.prototype.terminate.call(this);
          });
        }
        terminate() {
          if (!this.stopped) {this.stopped = true; state.terminated++;}
          // Retain both real proof workers until the control explicitly releases them.
        }
      };
    }, {releaseFailure:failureAfterRetention?.releaseFailure === true});
    await page.goto(origin);
    for (let attempt = 1; attempt <= 2; attempt++) {
      await page.getByTestId("input-proof").setInputFiles({
        name:`synthetic-late-close-${attempt}.wlsproof`, mimeType:"application/json", buffer:Buffer.from(proof),
      });
      await page.getByTestId("status-authenticity").getByText("pending", {exact:true}).waitFor();
      await page.getByTestId("button-verify").click();
      await page.getByTestId("status-authenticity").getByText("verified", {exact:true}).waitFor();
    }
    assert.equal(workers.length, 2);
    assert.deepEqual(await page.evaluate(() => ({
      created:window.lateCloseFault.created, terminated:window.lateCloseFault.terminated,
    })), {created:2, terminated:2}, "Counter-only cleanup would incorrectly pass");
    assert.deepEqual(closure.native, {created:2, closed:0});
    for (const {worker} of workers) assert.equal(await worker.evaluate("1 + 1"), 2);
    // Only the opt-in disposable run enters this branch. Both real proof
    // workers are retained and responsive before deliberately failing a real
    // fixture assertion. Save its identity for the outer preservation check.
    if (failureAfterRetention) {
      try {
        assert.equal(closure.native.closed, 2, "Intentional retained-worker fixture assertion");
      } catch (error) {
        assert(error instanceof assert.AssertionError);
        failureAfterRetention.assertion = error;
        throw error;
      }
    }

    const started = performance.now();
    // Observe settlement immediately, not after awaiting the delayed release.
    // The independent watchdog bounds even a broken barrier without changing it.
    const pending = Promise.race([
      closure.stopped().then(
        () => ({kind:"resolved" as const, at:performance.now(), error:null}),
        error => ({kind:"rejected" as const, at:performance.now(), error}),
      ),
      new Promise<{kind:"watchdog"; at:number; error:null}>(done => {
        watchdog = setTimeout(() => done({kind:"watchdog", at:performance.now(), error:null}), 11_000);
      }),
    ]);
    await delay(2500);
    await page.evaluate(() => window.lateCloseFault.releases[0]());
    const outcome = await pending;
    clearTimeout(watchdog);
    assert.equal(outcome.kind, "rejected", "Late progress must neither satisfy nor indefinitely extend the barrier");
    assert(outcome.error instanceof assert.AssertionError &&
      outcome.error.message.includes("Native worker close required before context teardown"),
    "Require the shared native-close assertion, not a browser or watchdog error");
    assert.notEqual(workers[0].closedAt, null, "First worker must close natively during the shared wait");
    const partialCloseAfterMs = workers[0].closedAt! - started;
    const rejectedAfterMs = outcome.at - started;
    // Actual native-event time, not timer intent, establishes useful separation.
    // Allow 1.5s scheduling slack, still at least 750ms before a reset deadline.
    assert(partialCloseAfterMs >= 2000 && partialCloseAfterMs <= 3500,
      `Partial native close must occur partway through the original wait: ${partialCloseAfterMs}ms`);
    assert(rejectedAfterMs >= 5000 && rejectedAfterMs <= 6500,
      `Require the original five-second deadline with scheduling tolerance: ${rejectedAfterMs}ms`);
    assert(rejectedAfterMs <= partialCloseAfterMs + 5000 - 750,
      "Rejection must precede a progress-reset deadline by a clear margin");
    assert.equal(contextClosed, false);
    assert.equal(page.isClosed(), false);
    assert.deepEqual(closure.native, {created:2, closed:1});
    assert.equal(workers[1].closedAt, null);
    assert.equal(await workers[1].worker.evaluate("1 + 1"), 2,
      "Remaining worker must be demonstrably live after rejection and before teardown");
    const beforeCleanup = {...closure.native};
    await page.evaluate(() => window.lateCloseFault.releases[1]());
    await closure.stopped();
    assert(workers.every(record => record.closedAt !== null));
    assert.deepEqual(closure.native, {created:2, closed:2});
    assert.equal(contextClosed, false);
    assert.equal(page.isClosed(), false);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({engine, scope:"disposable late-progress native-close fixture",
      fixtureOutcome:"rejected against original deadline", partialCloseAfterMs, rejectedAfterMs,
      resetDeadlineAfterMs:partialCloseAfterMs + 5000, schedulingToleranceMs:1500,
      beforeCleanup, afterExplicitTermination:{...closure.native},
      remainingWorkerLiveBeforeCleanup:true, cleanupBeforeContextClose:true,
      applicationOutcome:"not assessed by this fixture"}));
  } catch (error) {
    originalFailure = error;
    throw error;
  } finally {
    clearTimeout(watchdog);
    const releasedAttempts: number[] = [];
    const beforeCleanup = closure ? {...closure.native} : null;
    let teardownSubstituted = false;
    const cleanupFailures: {stage:string; attempt:number | null; error:unknown}[] = [];
    const recordCleanupFailure = (stage: string, attempt: number | null, error: unknown) => {
      cleanupFailures.push({stage, attempt, error});
      console.error(`Late-progress failure cleanup failed: ${stage} (worker ${attempt ?? "all"})`, error);
    };
    try {
      // Await each retained worker's native close while the page/context are
      // still open. Context teardown must never supply this evidence.
      for (let index = 0; index < workers.length; index++) {
        if (workers[index].closedAt !== null) continue;
        try {
          assert(page && closure);
          assert.equal(contextClosed, false, "Failure cleanup requires an open context");
          assert.equal(page.isClosed(), false, "Failure cleanup requires an open page");
          if (failureAfterRetention?.teardown) {
            // Sensitivity only: teardown must never replace explicit release.
            teardownSubstituted = true;
            if (failureAfterRetention.teardown === "page") await page.close();
            else await context.close();
          } else {
            releasedAttempts.push(index + 1);
            await page.evaluate(index => window.lateCloseFault.releases[index](), index);
          }
          assert.equal(contextClosed, false, "Failure cleanup requires an open context");
          assert.equal(page.isClosed(), false, "Failure cleanup requires an open page");
          const deadline = Date.now() + 5000;
          while (workers[index].closedAt === null && Date.now() < deadline) await delay(25);
          assert.notEqual(workers[index].closedAt, null,
            `Failure cleanup must natively close explicitly released worker ${index + 1} before teardown`);
          assert.equal(contextClosed, false, "Failure cleanup requires an open context");
          assert.equal(page.isClosed(), false, "Failure cleanup requires an open page");
          if (failureAfterRetention) {
            assert.deepEqual(workers.map(record => record.closedAt !== null),
              workers.map((_, attempt) => attempt <= index &&
                !(failureAfterRetention.releaseFailure && attempt === 0)),
            "Releasing one retained worker must not close the other");
            for (const record of workers.slice(index + 1)) {
              assert.equal(await record.worker.evaluate("1 + 1"), 2,
                "Not-yet-released worker must remain natively responsive during failure cleanup");
            }
          }
        } catch (error) {
          // A failed release, evaluation, or close assertion must not skip
          // explicit cleanup of any later retained worker.
          recordCleanupFailure("worker release/close", index + 1, error);
        }
      }
      if (closure) {
        try {await closure.stopped();}
        catch (error) {recordCleanupFailure("native close barrier", null, error);}
      }
      if (failureAfterRetention && originalFailure === failureAfterRetention.assertion) {
        assert(page && closure);
        assert.equal(contextClosed, false, "Failure cleanup requires an open context");
        assert.equal(page.isClosed(), false, "Failure cleanup requires an open page");
        assert.deepEqual(beforeCleanup, {created:2, closed:0});
        assert.deepEqual(releasedAttempts, [1, 2]);
        const expectedClosed = failureAfterRetention.releaseFailure ? [false, true] : [true, true];
        assert.deepEqual(closure.native, {created:2, closed:expectedClosed.filter(Boolean).length});
        assert.deepEqual(workers.map(record => record.closedAt !== null), expectedClosed);
        assert.equal(contextClosed, false);
        assert.equal(page.isClosed(), false);
        console.log(JSON.stringify({engine, scope:"disposable late-progress assertion-failure cleanup",
          originalAssertionPreserved:true, releaseFailure:failureAfterRetention.releaseFailure === true,
          beforeCleanup, releasedAttempts,
          pageReleaseAttempts:await page.evaluate(() => window.lateCloseFault.releaseAttempts),
          cleanupFailures:cleanupFailures.map(({stage, attempt, error}) => ({
            stage, attempt, message:error instanceof Error ? error.message : String(error),
          })),
          afterExplicitTermination:{...closure.native}, closedByAttempt:workers.map(record => record.closedAt !== null),
          pageOpen:true, contextOpen:true, applicationOutcome:"not assessed by this fixture"}));
      }
    } catch (cleanupError) {
      if (failureAfterRetention?.teardown) {
        console.log(JSON.stringify({engine, scope:"failure cleanup teardown substitution rejected",
          teardown:failureAfterRetention.teardown, teardownSubstituted, beforeCleanup,
          releasedAttempts, afterTeardown:closure ? {...closure.native} : null,
          closedByAttempt:workers.map(record => record.closedAt !== null),
          pageOpen:page ? !page.isClosed() : null, contextOpen:!contextClosed,
          originalAssertionPreserved:originalFailure === failureAfterRetention.assertion,
          code:cleanupError instanceof assert.AssertionError ? cleanupError.code : null,
          message:cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}));
      }
      recordCleanupFailure("cleanup evidence", null, cleanupError);
    } finally {
      try {await context.close();} catch (teardownError) {
        recordCleanupFailure("context teardown", null, teardownError);
      }
    }
    // Never replace the original fixture failure with a secondary cleanup error.
    if (originalFailure === undefined && cleanupFailures.length) {
      throw new AggregateError(cleanupFailures.map(failure => failure.error), "Late-progress cleanup failed");
    }
  }
}
// Disposable synthetic proofs only; no API, participant files, device, telemetry or publication.
const selected = process.argv[2] ?? "chromium";
if (!["chromium", "webkit", "all"].includes(selected)) throw new Error("Use chromium, webkit, or all.");
const cleanupModes = ["--late-close-cleanup-failure", "--late-close-cleanup-page-teardown",
  "--late-close-cleanup-context-teardown"];
const releaseFailureOnly = process.argv[3] === "--late-close-release-failure";
const failureCleanupOnly = cleanupModes.includes(process.argv[3]) || releaseFailureOnly;
const teardown = process.argv[3] === cleanupModes[1] ? "page" as const
  : process.argv[3] === cleanupModes[2] ? "context" as const : undefined;
if (process.argv[3] && !failureCleanupOnly) throw new Error("Unknown verification check mode");
if (failureCleanupOnly && selected === "all") throw new Error("Run each failure control in a separate process");
const suite = await resourceFixtures();
const trust = verifierTrustFixtures();
const trustBaseline = trust.text(trust.initial);
await authenticateTrust(trustBaseline, trust.anchor, new Set(Object.keys(suite.pins)));
const managedProof = (name: string) => {
  const {signature: _signature, ...proof} = JSON.parse(suite.cases.find(f => f.name === name)!.text);
  proof.keyId = trust.issuer.keyId;
  proof.issuedAt = trust.time(-3);
  if (proof.kind === "build") proof.claim.recordedAt = proof.issuedAt;
  return sealPortableProof(proof, trust.issuer.privateKey);
};
const out = resolve(`generated-artifacts/wls-verification-worker-check${failureCleanupOnly ? `-failure-${selected}-${teardown ?? "explicit"}` : ""}`);
mkdirSync(out, {recursive:true});
await build({
  configFile: resolve("artifacts/wls-verifier/vite.config.ts"), mode:"verifier-release",
  define: {__WLS_PREVIEW_PIN__:JSON.stringify(suite.pins),
    __WLS_TRUST_REHEARSAL__:JSON.stringify({anchor:trust.anchor, baseline:trustBaseline})},
  plugins: [pendingApprovalPlugin()],
  build: {outDir:out},
});
const failures: string[] = [];
const server = createServer((req, res) => {
  const name = new URL(req.url!, "http://localhost").pathname.slice(1) || "index.html";
  if (req.method !== "GET" || !/^(?:index\.html|favicon\.svg|assets\/[\w.-]+\.(?:js|css))$/.test(name)) {
    failures.push(`${req.method} ${name}`); res.writeHead(403).end(); return;
  }
  readFile(join(out, name), (error, content) => {
    if (error) {res.writeHead(404).end(); return;}
    res.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" :
      name.endsWith(".svg") ? "image/svg+xml" : "text/html");
    res.end(content);
  });
});
server.listen(0, "127.0.0.1"); await once(server, "listening");
const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
if (failureCleanupOnly) console.log(JSON.stringify({scope:"failure cleanup loopback server", origin}));
try {
  for (const engine of selected === "all" ? verifierEngines : [selected as VerifierEngine]) {
    const reportPath = resolve(`generated-artifacts/wls-verification-memory-${engine}.json`);
    if (!failureCleanupOnly) {
      rmSync(reportPath, {force:true});
      rmSync(resolve(`generated-artifacts/wls-verification-approvals-${engine}.json`), {force:true});
    }
    const browser = await openVerifierBrowser(engine);
    let context: BrowserContext | undefined;
    try {
      const routeLoopback = async (target: BrowserContext) => {
        await target.route("**/*", route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin || route.request().method() !== "GET") {
            failures.push(route.request().url()); return route.abort();
          }
          return route.continue();
        });
      };
      if (failureCleanupOnly) {
        const injected: {assertion?: assert.AssertionError; teardown?: "page" | "context"; releaseFailure?:boolean} = {
          teardown, releaseFailure:releaseFailureOnly,
        };
        try {
          await checkLateWorkerClosure(browser, engine, origin, routeLoopback, suite.cases[0].text, injected);
          assert.fail("The intentional fixture assertion must escape cleanup");
        } catch (error) {
          assert(error instanceof assert.AssertionError);
          assert.equal(error, injected.assertion, "Cleanup must preserve the exact original assertion object");
          assert.deepEqual(failures, [], "Failure control must use only loopback GET assets");
          console.log(JSON.stringify({engine, scope:"failure cleanup original error",
            name:error.name, code:error.code, message:error.message, sameObject:true}));
          throw error;
        }
      }
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text);
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text, 3, [2]);
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text, 5, [2, 4]);
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text, 1, [1], "cancellation");
      await checkLateWorkerClosure(browser, engine, origin, routeLoopback, suite.cases[0].text);
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text, 1, [1],
        "cancellation after verification");
      await checkMissingTermination(browser, engine, origin, routeLoopback, suite.cases[0].text, 1, [1], "selection");
      context = await browser.newContext({serviceWorkers:"block", viewport:{width:390,height:844}});
      await routeLoopback(context);
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      // Observe native closes BEFORE any worker starts. Counters alone only prove
      // terminate() calls. Never use context.close() to satisfy this barrier.
      const closure = observeWorkerClosure(page, origin);
      const pageErrors: string[] = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      const workersStopped = async () => {
        await closure.stopped();
        const calls = await page.evaluate(() => ({
          created: window.verificationProbe.created, terminated: window.verificationProbe.terminated,
          held: window.verificationProbe.release !== null,
        }));
        assert.equal(calls.created, closure.native.created, "Every constructed worker must be observed natively");
        assert.equal(calls.created, calls.terminated, "Every native worker must receive terminate()");
        assert.equal(calls.held, false, "Harness must not retain an old native result");
      };
      // Real workers and real native MessageEvents. Holding delivery never substitutes the crypto result.
      await page.addInitScript(() => {
        const state = {created:0, terminated:0, held:0, hold:false, holdPin:false, release:null as null | (() => void), ticks:0, largeTicks:[] as number[], pinMessages:0};
        Object.assign(window, {verificationProbe:state});
        setInterval(() => state.ticks++, 10);
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
          private stopped = false;
          private largeStart: number | undefined;
          constructor(url: string | URL, options?: WorkerOptions) {super(url, options); state.created++;}
          postMessage(message: any, transfer: Transferable[]): void;
          postMessage(message: any, options?: StructuredSerializeOptions): void;
          postMessage(message: any, transfer?: any) {
            if (message?.type === "pin") state.pinMessages++;
            if (message?.type === "verify" && message.file.size > 300_000) this.largeStart = state.ticks;
            super.postMessage(message, transfer ?? []);
          }
          terminate() {if (!this.stopped) {this.stopped=true; state.terminated++;} super.terminate();}
          set onmessage(handler: ((this: Worker, ev: MessageEvent) => unknown) | null) {
            super.onmessage = handler ? event => {
              if (!event.isTrusted) throw new Error("Expected a native worker MessageEvent");
              if (event.data?.type === "verified" && this.largeStart !== undefined)
                state.largeTicks.push(state.ticks - this.largeStart);
              if ((state.hold && event.data?.type === "verified") || (state.holdPin && event.data?.type === "pin")) {
                if (event.data.type === "verified") state.held++;
                state.release = () => {state.release=null; handler.call(this, event);};
              } else handler.call(this, event);
            } : null;
          }
        };
      });
      await page.goto(origin);
      const status = (text: string) => page.getByTestId("status-authenticity").getByText(text, {exact:true}).waitFor();
      const choose = (text: string) => page.getByTestId("input-proof").setInputFiles({
        name:"synthetic.wlsproof", mimeType:"application/json", buffer:Buffer.from(text),
      });
      let verified = 0, rejected = 0;
      for (const fixture of suite.cases) {
        await choose(fixture.text);
        if (fixture.name === "proof-over-768KiB") {
          await page.getByTestId("text-error").filter({hasText:/limit/}).waitFor(); rejected++; continue;
        }
        await page.getByTestId("button-verify").click();
        if (fixture.expected === "verified") {await status("verified"); verified++;}
        else {
          await page.getByTestId("text-error").filter({hasText:fixture.expected}).waitFor();
          await status("not verified"); rejected++;
        }
      }
      const large = suite.cases.find(f => f.name === "file-1000-blocks")!;
      const hostile = JSON.parse(large.text);
      hostile.payload.chain[999].commitment = "b".repeat(64);
      const deeplyNested = portableCanonical({
        version:1, kind:"finance", keyId:Object.keys(suite.pins)[0], issuedAt:"2026-01-01T12:00:00.000Z",
        signature:"0".repeat(128),
        claim:{receiptId:"00000000-0000-4000-8000-000000000000", recordDigest:"0".repeat(64), recordVersion:1},
        payload:{record:{receiptId:"00000000-0000-4000-8000-000000000000", nested:"NEST"}},
      }).replace('"NEST"', "[".repeat(20_000) + "0" + "]".repeat(20_000));
      for (const text of [portableCanonical(hostile), large.text + "\n",
        deeplyNested]) {
        await assert.rejects(verifyPortableProof(text, suite.pins, suite.now));
        await choose(text); await page.getByTestId("button-verify").click();
        await page.getByTestId("text-error").waitFor(); await status("not verified"); rejected++;
      }
      // Pause a native successful large-chain result while the page remains interactive.
      const arm = async () => {
        await page.evaluate("verificationProbe.hold = true");
        await choose(large.text); await page.getByTestId("button-verify").click();
        await page.waitForFunction(() => window.verificationProbe.release !== null);
      };
      const release = () => page.evaluate("verificationProbe.release()");
      await arm();
      const before = await page.evaluate<number>("verificationProbe.ticks");
      await page.waitForFunction(before => window.verificationProbe.ticks >= before + 5, before);
      await page.getByTestId("button-cancel-verification").click();
      await release(); await status("not verified");
      assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
      await arm();
      await page.getByTestId("button-sample-build").click();
      await page.getByTestId("button-verify").waitFor({state:"visible"});
      await status("pending");
      // A cancelled old result cannot replace a newer, independently verified selection.
      await page.evaluate("verificationProbe.hold = false");
      await page.getByTestId("button-verify").click(); await status("verified");
      await release(); await status("verified");
      await page.getByTestId("button-replay").click();
      await page.getByTestId("status-replay").getByText("match", {exact:true}).waitFor();
      await arm();
      await page.getByTestId("text-error").filter({hasText:/time limit/}).waitFor();
      await release(); await status("not verified");
      await workersStopped();
      const diagnostics = await openMemoryDiagnostics(page, engine);
      const memorySamples: MemorySample[] = [];
      const started = Date.now();
      let completedCycles = 0;
      let memoryVerdict: ReturnType<typeof assessRetainedMemory> | null = null;
      let sensitivity = "unsupported diagnostic; no retained-memory verdict";
      let finalFreshProof = false;
      const saveReport = () => writeFileSync(reportPath, JSON.stringify({
        engine, scope: "disposable synthetic issuer; loopback-only assets; no telemetry or uploads",
        diagnostics: diagnostics.support, cycles: completedCycles, plannedCycles: MEMORY_SOAK_CYCLES,
        elapsedMs: Date.now() - started, nativeCreated:closure.native.created, nativeClosed:closure.native.closed, memorySamples, memoryVerdict,
        sensitivity, finalFreshProof, unexpectedRequests:failures, pageErrors,
        workload: { validBytes:Buffer.byteLength(large.text), hostileBytes:Buffer.byteLength(hostileText),
          completedValid:completedCycles, completedHostile:completedCycles, completedCancelled:completedCycles,
          cancellations:"alternating native pin-request and held native verified-result delivery" },
        boundary: "desktop engine only; not process RAM, physical-phone evidence or an unbounded-session guarantee",
      }, null, 2) + "\n");
      const sampleMemory = async (cycle: number, phase: MemorySample["phase"]) => {
        const sample = await diagnostics.sample(cycle, phase);
        if (sample) memorySamples.push(sample);
        return sample;
      };
      // Select a small fixture at each idle checkpoint, releasing the page's
      // intentionally current File/view as well as any harness-held MessageEvent.
      const idle = async () => {
        await choose(suite.cases[0].text); await status("pending");
        await workersStopped();
        await delay(150);
      };
      const hostileText = portableCanonical(hostile);
      try {
        // Warm both gates before baseline. Uncancelled controls must accept
        // their original native events; otherwise a broken gate could fake safety.
        for (let cycle = -2; cycle <= MEMORY_SOAK_CYCLES; cycle++) {
          if (cycle === 0) {
            await idle();
            memorySamples.length = 0;
            const baseline = await sampleMemory(0, "retained");
            if (baseline) {
              // Native positive control: a retained 16 MiB array must be visible
              // and rejected, then released before the actual run. No fake metrics.
              await page.evaluate("window.__memorySensitivity = new Array(2 * 1024 * 1024).fill(42)");
              const retained = await diagnostics.sample(MEMORY_SOAK_CYCLES, "retained");
              assert(retained && retained.usedJSHeapBytes - baseline.usedJSHeapBytes > 8 * 1024 * 1024,
                "Native heap diagnostic must detect deliberate retention");
              assert.throws(() => assessRetainedMemory(Array.from({length:7}, (_, index) => ({
                ...retained, cycle:index * 4,
                usedJSHeapBytes:index === 0 ? baseline.usedJSHeapBytes : retained.usedJSHeapBytes,
              }))), /above warm baseline/);
              await page.evaluate("delete window.__memorySensitivity");
              const recovered = await diagnostics.sample(0, "retained");
              assert(recovered && recovered.usedJSHeapBytes - baseline.usedJSHeapBytes < 4 * 1024 * 1024,
                "Sensitivity-control allocation must be released");
              memorySamples[0] = recovered;
              sensitivity = "native 16 MiB retained array detected/rejected; released before baseline";
            }
            continue;
          }
          await page.evaluate("verificationProbe.hold = false");
          await choose(large.text); await page.getByTestId("button-verify").click();
          await status("verified");
          await sampleMemory(cycle, "peak");
          await workersStopped();
          await choose(cycle % 2 === 0 ? hostileText : large.text + "\n");
          await page.getByTestId("button-verify").click();
          await page.getByTestId("text-error").waitFor(); await status("not verified");
          await workersStopped();
          if (cycle % 2 === 0) {
            await arm(); // cancellation after native crypto completed, with its real result held
            await sampleMemory(cycle, "peak");
            if (cycle > 0) await page.getByTestId("button-cancel-verification").click();
            else await page.evaluate("verificationProbe.hold = false");
            await release();
          } else {
            // Cancel at the native pin request, before approving crypto work.
            await page.evaluate("verificationProbe.hold = false; verificationProbe.holdPin = true");
            await choose(large.text); await page.getByTestId("button-verify").click();
            await page.waitForFunction(() => window.verificationProbe.release !== null);
            if (cycle > 0) await page.getByTestId("button-cancel-verification").click();
            await page.evaluate("verificationProbe.holdPin = false");
            await release();
          }
          await status(cycle > 0 ? "not verified" : "verified");
          if (cycle > 0) assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
          await idle();
          if (cycle > 0) completedCycles = cycle;
          if (cycle > 0 && cycle % MEMORY_CHECKPOINT_CYCLES === 0) await sampleMemory(cycle, "retained");
          saveReport();
        }
        if (memorySamples.length) memoryVerdict = assessRetainedMemory(memorySamples);
        // Final fresh proof and replay must work in the SAME page, not a reset context.
        await page.evaluate("verificationProbe.hold = false");
        await choose(suite.cases[0].text); await page.getByTestId("button-verify").click();
        await status("verified"); await page.getByTestId("button-replay").click();
        await page.getByTestId("status-replay").getByText("match", {exact:true}).waitFor();
        await workersStopped();
        finalFreshProof = true;
        assert.deepEqual(pageErrors, [], "No browser exceptions during the long session");
      } finally {
        saveReport();
        await diagnostics.close();
      }
      const counts = await page.evaluate<{created:number;terminated:number;held:number;largeTicks:number[]}>("verificationProbe");
      assert.equal(counts.created, counts.terminated, "Every completed/cancelled native worker was terminated");
      assert.equal(counts.held, 3 + 1 + MEMORY_SOAK_CYCLES / 2);
      assert(counts.largeTicks.length >= 4 && counts.largeTicks.every(ticks => ticks > 0),
        "Page heartbeat must advance during actual large-proof worker execution, not only while results are held");
      const approvals = await checkPendingApprovals({page, engine, workersStopped,
        nativeCounts:() => ({...closure.native}),
        lookupText:managedProof("file-1000-blocks"), acceptanceText:managedProof("program-256KiB"),
        freshText:suite.cases[0].text});
      const finalCounts = await page.evaluate(() => ({
        created:window.verificationProbe.created, terminated:window.verificationProbe.terminated,
      }));
      assert.equal(finalCounts.created, finalCounts.terminated);
      assert.equal(finalCounts.created, closure.native.created);
      assert.equal(closure.native.created, closure.native.closed);
      assert.deepEqual(pageErrors, [], "No exceptions after pending approvals resolve or reject");
      assert.deepEqual(failures, []);
      console.log(JSON.stringify({engine, scope:"ordinary unchanged application", applicationOutcome:"passed",
        verified, rejected, nativeWorkers:finalCounts.created,
        nativeClosed:closure.native.closed, soakCycles:completedCycles, memoryVerdict, memoryDiagnostics:diagnostics.support,
        localReport:reportPath, finalFreshProof, approvals,
        cancellation:"rejected held native result", selection:"old result ignored; fresh proof/replay accepted",
        responsiveness:"page heartbeat advanced during each large-chain worker run; controls stayed usable while results were pending",
        boundary:"desktop engine only; no physical-phone timing or RAM claim"}));
    } finally {await context?.close(); await browser.close();}
  }
} finally {
  await new Promise<void>(done => server.close(() => done()));
  rmSync(out, {recursive:true, force:true});
}
