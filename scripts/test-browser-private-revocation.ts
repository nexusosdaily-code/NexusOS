/**
 * Standalone local synthetic test. No app startup, HTTP server, credentials,
 * HAR, traces, profiles, screenshots or private-key export.
 * Run: node --import tsx scripts/test-browser-private-revocation.ts [chromium firefox webkit]
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { once } from "node:events";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { chromium, firefox, webkit, type Browser } from "playwright-core";
import { createRevocationParticipant, call, denied, quiet } from "./private-revocation-browser-harness";
import { checkRevocationTabs } from "./private-revocation-browser-tabs";
import { publicKeyPin } from "./private-client-trust";
import { openSyntheticPersistentDevices, type SyntheticStateStore,
  type DeviceStateAnchor } from "./private-device-persistence";
import { createSyntheticRevocationReceiver } from "./private-revocation-notices";
import { openSyntheticRevocationOutbox } from "./private-revocation-outbox";
import { openFrame, sealFrame, verifyAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";

const engines = { chromium, firefox, webkit };
const names = process.argv.slice(2);
if (!names.length) names.push(...Object.keys(engines));
if (names.some(name => !Object.hasOwn(engines, name)) || new Set(names).size !== names.length) {
  console.error("Use chromium, firefox and/or webkit"); process.exit(1);
}
const built = await build({
  entryPoints: ["scripts/fixtures/private-revocation-browser.ts"], bundle: true, write: false,
  platform: "browser", format: "iife", globalName: "RevocationBrowser", target: "es2022",
  logLevel: "silent", metafile: true,
});
assert.deepEqual(Object.keys(built.metafile.inputs), ["scripts/fixtures/private-revocation-browser.ts"],
  "Browser bundle must not import application, Node or storage modules");
const bundle = built.outputFiles[0].text;
const now = 1_800_000_000_000;

async function participant(browser: Browser, role: "sender" | "recipient") {
  return createRevocationParticipant(browser, bundle, role);
}
type Participant = Awaited<ReturnType<typeof participant>>;
function memory(): SyntheticStateStore {
  let checkpoint: Uint8Array | null = null, anchor: DeviceStateAnchor | null = null;
  return {
    readCheckpoint: () => checkpoint?.slice() ?? null,
    readAnchor: () => anchor && { ...anchor },
    writeCheckpoint: bytes => { checkpoint = bytes.slice(); },
    advanceAnchor: (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(anchor)) throw new Error("Fixture CAS refused");
      anchor = { ...next };
    },
  };
}
let failures = 0, passes = 0;
for (const name of names) {
  const engine = engines[name as keyof typeof engines];
  const executablePath = name === "chromium" && existsSync("/repl/tools/bin/chromium")
    ? "/repl/tools/bin/chromium" : engine.executablePath();
  if (!existsSync(executablePath)) {
    console.error(`${name}: FAIL (browser executable unavailable)`); failures++; continue;
  }
  let server: Awaited<ReturnType<typeof engine.launchServer>> | undefined, browser: Browser | undefined;
  const participants: Participant[] = [];
  let stage = "launch";
  try {
    server = await engine.launchServer({ executablePath, headless: true, timeout: 30_000,
      ...(name === "chromium" ? { args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
    browser = await engine.connect(server.wsEndpoint());
    await checkRevocationTabs(browser, bundle, value => { stage = value; });
    stage = "isolation control bootstrap";
    const guard = await participant(browser, "sender"); participants.push(guard);
    stage = "isolation control probes";
    await guard.page.evaluate(async () => {
      await fetch("/api/forbidden").catch(() => {});
      try { new WebSocket("ws://127.0.0.1:1"); } catch {}
      console.log("synthetic-guard-control");
    });
    stage = "isolation control detection";
    await assert.rejects(() => quiet(guard));
    stage = `isolation control console count ${guard.evidence.console}`;
    assert.equal(guard.evidence.console, 1);
    const controlCounts = await guard.page.evaluate(() => (window as any).__revocationIO);
    stage = "isolation control request/socket counters";
    assert.equal(controlCounts.requests, 1);
    // Playwright socket routing may install its interceptor after init scripts.
    // Either blocking layer must detect the attempt; neither may silently miss it.
    assert.equal(controlCounts.sockets + guard.evidence.sockets, 1);
    await guard.context.close();

    stage = "native separate-context exchange";
    const a = await participant(browser, "sender"), b = await participant(browser, "recipient");
    participants.push(a, b);
    const target = generateKeyPairSync("ed25519");
    const policy: DeliveryPolicy = { subjectId: "synthetic-sender", recipientId: "synthetic-recipient",
      targetDevicePin: publicKeyPin(target.publicKey), authorityPin: a.pin, receiptPin: b.pin };
    const link = randomBytes(32), linkArray = Array.from(link);
    stage = "sender key configuration";
    await call(a, "configure", policy, linkArray); await call(b, "configure", policy, linkArray);
    stage = "separate-context storage canaries";
    await a.page.evaluate(() => {
      localStorage.setItem("synthetic-sender-canary", "not-a-key");
      sessionStorage.setItem("synthetic-sender-canary", "not-a-grant");
      document.cookie = "synthetic_sender=canary; SameSite=Strict";
    });
    assert.equal(await b.page.evaluate(() =>
      localStorage.length === 0 && sessionStorage.length === 0 && document.cookie === ""), true);
    stage = "native request";
    const request = await call(a, "request", now);
    stage = "native challenge";
    const challenge = await call(b, "challenge", request, now);
    stage = "native signed notice";
    const notice = await call(a, "notice", challenge, now);
    assert.equal((await call(a, "status")).accepted, false);
    assert.equal((await call(b, "status")).revoked, false);
    stage = "native acceptance receipt";
    const firstReceipt = await call(b, "receive", notice, now, true); // Deliberately dropped.
    stage = "Node verifies native receipt";
    const parsedReceipt = openFrame(link, "to-authority", Uint8Array.from(firstReceipt)) as any;
    assert.equal(verifyAcceptance(parsedReceipt.receipt, policy).body.cleanupFailures, 1);
    stage = "native replay refusals";
    await denied(b, "receive", notice, now);
    await denied(b, "challenge", request, now);
    assert.equal((await call(a, "status")).accepted, false);
    stage = "encrypted storage and quiet browser checks";
    for (const p of [a, b]) {
      stage = "native key export refusals";
      const probe = await call(p, "storageProbe"), visible = Buffer.from(probe.checkpoint).toString();
      assert.equal(probe.keyExportRefused && probe.signingExportRefused, true);
      for (const forbidden of [policy.subjectId, policy.recipientId, a.pin, b.pin, "cleanupFailures"]) {
        assert.equal(visible.includes(forbidden), false);
      }
      stage = `quiet browser counts ${Object.values(p.evidence).join("/")} ${p.errorKinds.join(",")}`;
      await quiet(p);
    }
    stage = "reload reconnect and lost receipt";
    await call(a, "close"); await call(b, "close");
    assert.equal((await a.load("restore")).keyPin, a.pin);
    assert.equal((await b.load("restore")).keyPin, b.pin);
    assert.equal((await call(b, "status")).revoked, true);
    assert.equal((await call(a, "status")).accepted, false);
    const next = now + 1000, request2 = await call(a, "request", next);
    await denied(a, "accept", firstReceipt, next);
    const challenge2 = await call(b, "challenge", request2, next);
    assert.notEqual((openFrame(link, "to-authority", Uint8Array.from(challenge2)) as any).challenge.nonce,
      (openFrame(link, "to-authority", Uint8Array.from(challenge)) as any).challenge.nonce);
    await denied(a, "notice", challenge, next);
    const notice2 = await call(a, "notice", challenge2, next), receipt2 = await call(b, "receive", notice2, next);
    const forged = openFrame(link, "to-authority", Uint8Array.from(receipt2)) as any;
    forged.receipt.signature = "00".repeat(64);
    await denied(a, "accept", Array.from(sealFrame(link, "to-authority", forged)), next);
    await call(a, "accept", receipt2, next);
    assert.equal((await call(a, "status")).cleanupHistoryUncertain, true);
    await denied(a, "accept", receipt2, next);
    await denied(b, "receive", notice2, next);
    await quiet(a); await quiet(b);

    stage = "actual Node sender to native recipient interoperability";
    const c = await participant(browser, "recipient"); participants.push(c);
    const nodeAuthority = generateKeyPairSync("ed25519");
    const nodePolicy = { ...policy, authorityPin: publicKeyPin(nodeAuthority.publicKey), receiptPin: c.pin };
    await call(c, "configure", nodePolicy, linkArray);
    const outbox = openSyntheticRevocationOutbox(memory(), randomBytes(32), nodePolicy.subjectId, "initialize");
    const id = outbox.enqueue(nodePolicy, now), nodeRequest = outbox.beginAttempt(id, link, now);
    const browserChallenge = await call(c, "challenge", Array.from(nodeRequest), now);
    const nodeNotice = outbox.prepareNotice(id, Uint8Array.from(browserChallenge), link, nodeAuthority.privateKey, now);
    const browserReceipt = await call(c, "receive", Array.from(nodeNotice), now);
    assert.equal(outbox.acceptReceipt(id, Uint8Array.from(browserReceipt), link, now).accepted, true);
    outbox.close(); await quiet(c);

    stage = "native sender to actual Node revocation gate interoperability";
    const d = await participant(browser, "sender"); participants.push(d);
    const gatePolicy = { ...policy, authorityPin: d.pin };
    await call(d, "configure", gatePolicy, linkArray);
    const gateRequest = openFrame(link, "to-recipient", Uint8Array.from(await call(d, "request", now))) as any;
    const devices = openSyntheticPersistentDevices(memory(), randomBytes(32), policy.recipientId, "initialize");
    devices.confirmIndependentComparison(policy.subjectId, policy.targetDevicePin, null);
    const { receiptPin: _receiptPin, ...pinnedGatePolicy } = gatePolicy;
    const gate = createSyntheticRevocationReceiver(pinnedGatePolicy, devices);
    const nativeNotice = await call(d, "notice", Array.from(sealFrame(link, "to-authority", {
      kind: "challenge", deliveryId: gateRequest.deliveryId, attemptId: gateRequest.attemptId,
      challenge: gate.issueChallenge(now),
    })), now);
    const payload = openFrame(link, "to-recipient", Uint8Array.from(nativeNotice)) as any;
    assert.equal(gate.accept(Buffer.from(payload.noticeHex, "hex"), now).accepted, true);
    assert.throws(() => devices.openSession({ purpose: "private-call", role: "offer",
      peerId: policy.subjectId, verifierId: policy.recipientId, sessionId: "fixture" }, () => {}));
    gate.close(); devices.close(); await quiet(d);

    stage = "aborted browser commit cannot emit receipt";
    const e = await participant(browser, "recipient"); participants.push(e);
    const failPolicy = { ...nodePolicy, receiptPin: e.pin };
    await call(e, "configure", failPolicy, linkArray);
    const failBox = openSyntheticRevocationOutbox(memory(), randomBytes(32), failPolicy.subjectId, "initialize");
    const failId = failBox.enqueue(failPolicy, now), failRequest = failBox.beginAttempt(failId, link, now);
    const failChallenge = await call(e, "challenge", Array.from(failRequest), now);
    const failNotice = failBox.prepareNotice(failId, Uint8Array.from(failChallenge), link, nodeAuthority.privateKey, now);
    await call(e, "abortNextCommitForTest");
    await denied(e, "receive", Array.from(failNotice), now);
    assert.equal(failBox.inspect(failId, now).state, "awaiting-receipt");
    await e.load("restore");
    assert.equal((await call(e, "status")).revoked, false);
    failBox.close(); await quiet(e);

    stage = "cleanup";
    for (const p of participants.slice(1)) { await quiet(p); await p.context.close(); }
    const version = browser.version();
    const child = server.process(), exited = child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve() : once(child, "exit");
    const disconnected = browser.isConnected()
      ? new Promise<void>(resolve => browser!.once("disconnected", () => resolve())) : Promise.resolve();
    await Promise.all([server.close(), exited, disconnected]);
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    server = undefined;
    passes++;
    console.log(`${name} ${version}: PASS (native WebCrypto; separate contexts; encrypted IndexedDB reload; ` +
      `8 same-profile multi-tab stale-handle/transaction-race cases; ` +
      `lost receipt/reconnect/replay/forgery/aborted commit; Node interoperability both directions; ` +
      `non-exportable fixture keys; zero unexpected I/O; negative controls passed; browser process exited)`);
  } catch {
    console.error(`${name}: FAIL (${stage}; details suppressed)`); failures++;
  } finally {
    for (const p of participants) await p.context.close().catch(() => {});
    if (server) {
      try {
        const child = server.process(), exited = child.exitCode !== null || child.signalCode !== null
          ? Promise.resolve() : once(child, "exit");
        await Promise.all([server.close(), exited]);
      } catch { failures++; console.error(`${name}: FAIL (browser cleanup; details suppressed)`); }
    }
  }
}
if (!passes || failures) process.exitCode = 1;
