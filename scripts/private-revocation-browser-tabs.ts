/** Same-origin tabs in disposable contexts only; never starts the application. */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import type { Browser } from "playwright-core";
import { call, createRevocationParticipant, denied, quiet, type RevocationFixture } from "./private-revocation-browser-harness";
import { publicKeyPin } from "./private-client-trust";
import { openFrame, verifyAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";

const now = 1_800_000_200_000;
type Operation = "challenge" | "notice" | "receive" | "accept";

async function snapshot(p: RevocationFixture) {
  return {
    status: await call(p, "status"),
    protocol: await call(p, "protocolStateForTest"),
    checkpoint: (await call(p, "storageProbe")).checkpoint,
  };
}

async function park(p: RevocationFixture, method: Operation, frame: number[]) {
  await call(p, "armCommitGateForTest");
  await p.page.evaluate(({ method, frame, now }) => {
    const w = window as any;
    w.__tabOperation = { outcome: "pending" };
    void w.participant[method](frame, now).then(
      (value: unknown) => { w.__tabOperation = { outcome: "returned", value }; },
      (error: unknown) => {
        w.__tabOperation = { outcome: error instanceof Error &&
          error.message === "Synthetic browser revocation refused" ? "refused" : "unexpected-error" };
      });
  }, { method, frame, now });
  await p.page.waitForFunction(() => (window as any).participant.commitGateReachedForTest());
  assert.deepEqual(await p.page.evaluate(() => (window as any).__tabOperation), { outcome: "pending" });
}

async function release(p: RevocationFixture) {
  await call(p, "releaseCommitGateForTest");
  await p.page.waitForFunction(() => (window as any).__tabOperation.outcome !== "pending");
  return p.page.evaluate(() => (window as any).__tabOperation);
}

export async function checkRevocationTabs(browser: Browser, bundle: string, stage: (name: string) => void) {
  let cases = 0;
  for (const racing of [false, true]) {
    for (const method of ["challenge", "notice", "receive", "accept"] as const) {
      stage(`same-profile tabs: ${method}, ${racing ? "competing writes" : "already-stale handle"}`);
      const a = await createRevocationParticipant(browser, bundle, "sender");
      let b: Awaited<ReturnType<typeof createRevocationParticipant>> | undefined;
      try {
        b = await createRevocationParticipant(browser, bundle, "recipient");
        const policy: DeliveryPolicy = {
          subjectId: "synthetic-tabs-sender", recipientId: "synthetic-tabs-recipient",
          targetDevicePin: publicKeyPin(generateKeyPairSync("ed25519").publicKey),
          authorityPin: a.pin, receiptPin: b.pin,
        };
        const link = randomBytes(32), bytes = Array.from(link);
        assert.equal(await call(a, "configure", policy, bytes), true);
        assert.equal(await call(b, "configure", policy, bytes), true);
        const request = await call(a, "request", now);
        let frame = request;
        if (method !== "challenge") frame = await call(b, "challenge", frame, now);
        if (method === "receive" || method === "accept") frame = await call(a, "notice", frame, now);
        if (method === "accept") frame = await call(b, "receive", frame, now);
        const winner = method === "challenge" || method === "receive" ? b : a;
        // Explicitly restore BOTH handles from the same committed revision.
        await call(winner, "close");
        const pin = (await winner.load("restore")).keyPin;
        const stale = await winner.restoreTab();
        assert.notEqual(winner.page, stale.page);
        assert.equal(winner.context, stale.context);
        assert.equal(winner.page.url(), stale.page.url());
        assert.equal(await stale.page.evaluate(() => (window as any).participant.keyPin), pin);
        const before = await snapshot(winner);
        assert.deepEqual(await snapshot(stale), before);

        let result: any;
        if (racing) {
          // Both reach persist AFTER the early run() revision check. Neither
          // can commit or emit output while parked. Release in a known order;
          // the loser's only remaining CAS is inside its IDB write transaction.
          await park(winner, method, frame);
          await park(stale, method, frame);
          assert.deepEqual(await winner.page.evaluate(() => (window as any).__tabOperation), { outcome: "pending" });
          const committed = await release(winner);
          assert.equal(committed.outcome, "returned");
          result = committed.value;
        } else {
          result = await call(winner, method, frame, now);
        }
        if (method === "accept") assert.equal(result, true);
        else assert.ok(Array.isArray(result) && result.length > 0, "Winner must return an actual encrypted frame");
        const winning = await snapshot(winner);
        assert.equal(winning.status.revision, before.status.revision + 1);
        assert.notDeepEqual(winning.checkpoint, before.checkpoint);
        assert.equal(winning.protocol.clock, now);
        if (method === "challenge") {
          const wire = openFrame(link, "to-authority", Uint8Array.from(result)) as any;
          assert.deepEqual(winning.protocol.pending.challenge, wire.challenge);
          assert.equal(winning.protocol.seen.length, before.protocol.seen.length + 1);
          assert.equal(winning.protocol.pending.attemptId, wire.attemptId);
        } else if (method === "notice") {
          const wire = openFrame(link, "to-recipient", Uint8Array.from(result)) as any;
          assert.equal(winning.status.prepared, before.status.prepared + 1);
          assert.equal(winning.status.accepted, false);
          assert.equal(winning.protocol.pending.noticeDigest,
            createHash("sha256").update(Buffer.from(wire.noticeHex, "hex")).digest("hex"));
        } else if (method === "receive") {
          assert.equal(winning.status.revoked, true);
          assert.equal(winning.protocol.pending, null);
          const wire = openFrame(link, "to-authority", Uint8Array.from(result)) as any;
          assert.equal(verifyAcceptance(wire.receipt, policy).body.invalidatedSessions, 1);
        } else {
          assert.equal(winning.status.accepted, true);
          assert.equal(winning.status.cleanupFailures, 0);
        }
        if (racing) {
          assert.deepEqual(await release(stale), { outcome: "refused" },
            "A losing transaction must not issue a frame, receipt or true acknowledgement");
          await denied(stale, "status"); // Failed persistence closes this handle.
        } else {
          await denied(stale, method, frame, now);
        }
        assert.deepEqual(await snapshot(winner), winning, "Stale operation changed committed state");
        await call(stale, "close");
        assert.equal((await stale.load("restore")).keyPin, pin);
        assert.deepEqual(await snapshot(stale), winning, "Restore lost the winning commit");
        await denied(stale, method, frame, now);
        if (method === "accept") await denied(stale, "request", now + 1000);
        assert.deepEqual(await snapshot(stale), winning, "Replay changed the winning state");
        // Complete the exchange using only the winning output. This also
        // verifies that a challenge/notice winner is usable, not just stored.
        if (method === "challenge") frame = await call(a, "notice", result, now);
        if (method === "notice") frame = result;
        if (method === "challenge" || method === "notice") frame = await call(b, "receive", frame, now);
        if (method === "receive") frame = result;
        if (method !== "accept") assert.equal(await call(a, "accept", frame, now), true);
        assert.equal((await call(a, "status")).accepted, true);
        assert.equal((await call(b, "status")).revoked, true);
        await quiet(a); await quiet(b);
        cases++;
      } finally {
        await a.context.close();
        await b?.context.close();
      }
    }
  }
  assert.equal(cases, 8);
  return cases;
}
