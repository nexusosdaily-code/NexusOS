import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import type { Page } from "playwright-core";
import {
  assessRetainedMemory, MEMORY_CHECKPOINT_CYCLES, MEMORY_SOAK_CYCLES,
  openMemoryDiagnostics, type MemorySample,
} from "./wls-verifier-memory-diagnostics";

type ApprovalGate = {
  remaining: number;
  entered: number;
  completed: number;
  pending: number;
  releases: Array<(reject: boolean) => void>;
};
declare global {
  interface Window { approvalGate: ApprovalGate }
}

// Only the isolated browser-check build installs this transform. App polling
// stays untouched: count only the verification client's initial/final reads.
// Start the REAL authenticated IndexedDB read, then delay its returned promise.
// No crypto, checkpoint, approved-view WeakMap or deadline is replaced.
export function pendingApprovalPlugin(): Plugin {
  return {
    name: "synthetic-pending-approval-check",
    enforce: "pre",
    transform(code, id) {
      if (id !== resolve("artifacts/wls-verifier/src/verifier-client.ts")) return;
      const original = 'import { bundledPins, readTrustCheckpoint } from "./verifier-trust-client";';
      assert.equal(code.split(original).length, 2, "Approval gate must wrap the real trust-read import");
      return code.replace(original,
        'import { bundledPins, readTrustCheckpoint as nativeReadTrustCheckpoint } from "./verifier-trust-client";') + `
async function readTrustCheckpoint() {
  const nativeRead = nativeReadTrustCheckpoint();
  const gate = window.approvalGate;
  const hold = gate && gate.remaining > 0 && --gate.remaining === 0;
  // Attach rejection handling immediately, even when delivery is paused.
  const observed = nativeRead.then(value => ({value}), error => ({error}));
  if (hold) {
    gate.entered++;
    gate.pending++;
    let rejectDelayed = false;
    try {
      rejectDelayed = await new Promise(resolve => gate.releases.push(resolve));
      const result = await observed;
      if (rejectDelayed) throw new Error("Synthetic delayed trust read failed.");
      if ("error" in result) throw result.error;
      return result.value;
    } finally {
      gate.pending--;
      gate.completed++;
    }
  }
  return nativeRead;
}
`;
    },
  };
}

export async function checkPendingApprovals(options: {
  page: Page;
  engine: string;
  lookupText: string;
  acceptanceText: string;
  freshText: string;
  workersStopped: () => Promise<void>;
  nativeCounts: () => {created: number; closed: number};
}) {
  const {page, engine, workersStopped} = options;
  const reportPath = resolve(`generated-artifacts/wls-verification-approvals-${engine}.json`);
  const diagnostics = await openMemoryDiagnostics(page, engine);
  const nativeBaseline = options.nativeCounts();
  const samples: MemorySample[] = [];
  const status = (value: string) => page.getByTestId("status-authenticity").getByText(value, {exact:true}).waitFor();
  const choose = (text: string) => page.getByTestId("input-proof").setInputFiles({
    name:"disposable-approval.wlsproof", mimeType:"application/json", buffer:Buffer.from(text),
  });
  let cycles = 0, lookups = 0, readbacks = 0, staleRejected = 0, finalFreshProof = false;
  let verdict: ReturnType<typeof assessRetainedMemory> | null = null;
  const report = () => ({
    engine, scope:"disposable managed trust; authenticated local reads; loopback-only assets; no uploads or telemetry",
    cycles, plannedCycles:MEMORY_SOAK_CYCLES, lookups, readbacks, staleRejected,
    nativeCreated:options.nativeCounts().created - nativeBaseline.created,
    nativeClosed:options.nativeCounts().closed - nativeBaseline.closed,
    diagnostics:diagnostics.support, samples, verdict, finalFreshProof,
    workload:{lookupBytes:Buffer.byteLength(options.lookupText), acceptanceBytes:Buffer.byteLength(options.acceptanceText),
      outstandingBeforeRelease:4, gate:"pending initial issuer lookup or final approval readback promise; not held worker events"},
    boundary:"page retained JS after releasing approvals and native worker closure; not process RAM or physical-device evidence",
  });
  const sample = async (cycle: number) => {
    const value = await diagnostics.sample(cycle, "retained");
    if (value) samples.push(value);
  };
  const fresh = async () => {
    await choose(options.freshText);
    await page.getByTestId("button-verify").click();
    await status("verified");
    await workersStopped();
    assert.match(await page.getByTestId("text-issuer").innerText(), /Synthetic issuer/i);
    return page.getByTestId("details-proof").innerText();
  };
  const release = async (reject: boolean) => {
    const expected = await page.evaluate(reject => {
      const gate = window.approvalGate;
      const expected = gate.completed + gate.releases.length;
      const releases = gate.releases.splice(0);
      for (const release of releases) release(reject);
      return expected;
    }, reject);
    await page.waitForFunction(expected =>
      window.approvalGate.completed === expected && window.approvalGate.pending === 0, expected);
    // Drain the old async handlers and React's scheduled updates, not just the gate.
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(await page.evaluate(() => window.approvalGate.releases.length), 0);
  };
  const arm = async (phase: "lookup" | "readback") => {
    const expected = await page.evaluate(phase => {
      const gate = window.approvalGate;
      if (gate.remaining !== 0) throw new Error("Previous approval gate was not reached");
      gate.remaining = phase === "lookup" ? 1 : 2;
      return gate.entered + 1;
    }, phase);
    await choose(phase === "lookup" ? options.lookupText : options.acceptanceText);
    await page.getByTestId("button-verify").click();
    await page.waitForFunction(expected => window.approvalGate.entered === expected, expected);
    await status("pending");
    assert.equal(await page.getByTestId("button-cancel-verification").isVisible(), true);
    assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
    assert.equal(await page.evaluate(() => window.verificationProbe.release), null,
      "Approval evidence must not be a held native pin/result event");
  };
  try {
    await page.evaluate(() => {
      window.verificationProbe.hold = false;
      window.verificationProbe.holdPin = false;
      window.approvalGate = {remaining:0, entered:0, completed:0, pending:0, releases:[]};
    });
    // Both gates need an unchanged-trust positive control. The same original
    // native result/read must complete successfully, without re-verification.
    for (const phase of ["lookup", "readback"] as const) {
      await arm(phase);
      await release(false);
      await status("verified"); await workersStopped();
      // Rehearsal managed pins intentionally retain the synthetic issuer label.
      // Distinguish the exact proof by its issued date/claims, not that badge.
      const proof = JSON.parse(phase === "lookup" ? options.lookupText : options.acceptanceText);
      assert((await page.getByTestId("details-proof").innerText()).includes(proof.issuedAt));
    }
    await fresh();
    await sample(0);
    for (let cycle = 1; cycle <= MEMORY_SOAK_CYCLES; cycle++) {
      const phase = cycle % 2 ? "lookup" : "readback";
      await arm(phase);
      // Keep several genuinely outstanding promises alive across later attempts.
      // Cancellation must stop native work BEFORE those promises are released.
      await page.getByTestId("button-cancel-verification").click();
      await status("not verified");
      assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
      await workersStopped();
      if (phase === "lookup") lookups++; else readbacks++;
      assert.equal(await page.evaluate(() => window.approvalGate.pending), (cycle - 1) % 4 + 1);
      if (cycle % 4 === 0) {
        const freshClaims = await fresh(); // newer approved view exists before old approvals resolve/reject
        const pinMessages = await page.evaluate(() => window.verificationProbe.pinMessages);
        await release(cycle % 8 === 0);
        await status("verified");
        assert.equal(await page.getByTestId("details-proof").innerText(), freshClaims,
          "A late managed result must not replace the newly selected synthetic proof");
        assert.equal(await page.getByTestId("text-error").count(), 0, "A stale rejection must not replace the fresh result");
        assert.equal(await page.getByTestId("button-audit").isEnabled(), true);
        assert.equal(await page.evaluate(() => window.verificationProbe.pinMessages), pinMessages,
          "A cancelled issuer lookup must never post a pin after release");
        await workersStopped();
        staleRejected += 4;
      }
      cycles = cycle;
      if (cycle % MEMORY_CHECKPOINT_CYCLES === 0) await sample(cycle);
    }
    if (samples.length) verdict = assessRetainedMemory(samples);
    await fresh();
    await page.getByTestId("button-replay").click();
    await page.getByTestId("status-replay").getByText("match", {exact:true}).waitFor();
    await workersStopped();
    finalFreshProof = true;
    return report();
  } finally {
    // Do not leave fixture closures holding any delayed read on a failed run.
    await release(false).catch(() => {});
    writeFileSync(reportPath, JSON.stringify(report(), null, 2) + "\n");
    await diagnostics.close();
  }
}
