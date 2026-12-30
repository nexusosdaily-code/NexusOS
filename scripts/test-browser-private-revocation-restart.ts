/**
 * Synthetic engine process/profile tests. No app/API traffic or private-key export.
 * Only loopback DevTools or native pipe control, no fixture/application HTTP server.
 * Profiles are owner-only, short-lived, never copied and deleted after child exit.
 * Run: node --import tsx scripts/test-browser-private-revocation-restart.ts [chromium firefox webkit]
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, stat, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";
import { launchRevocationProfile, BrowserCleanupUnverified } from "./private-revocation-browser-process";
import { mountRevocationFixture, call, denied, quiet, type RevocationFixture } from "./private-revocation-browser-harness";
import { publicKeyPin } from "./private-client-trust";
import { openFrame, verifyAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";
import { openSyntheticRevocationOutbox } from "./private-revocation-outbox";
import type { SyntheticStateStore, DeviceStateAnchor } from "./private-device-persistence";
import { checkRevocationCrashes, checkRevocationStorageFailures, UnsafeAcknowledgedRevocation } from "./private-revocation-browser-crashes";

type Session = Awaited<ReturnType<typeof launchRevocationProfile>>;
const engines = { chromium, firefox, webkit };
const names = process.argv.slice(2);
if (!names.length) names.push(...Object.keys(engines));
if (names.some(name => !Object.hasOwn(engines, name)) || new Set(names).size !== names.length) {
  console.error("Use chromium, firefox and/or webkit"); process.exit(1);
}
for (const name of names as (keyof typeof engines)[]) {
const executable = name === "chromium" && existsSync("/repl/tools/bin/chromium")
  ? "/repl/tools/bin/chromium" : engines[name].executablePath();
if (!existsSync(executable)) {
  console.error(`${name} restart: FAIL (browser executable unavailable; no crash coverage)`);
  process.exitCode = 1; continue;
}
let root: string | undefined, stage = "fixture build", failed = false, version = "", cleanupSafe = true;
let crashes = 0;
const sessions: Session[] = [], pids = new Set<number>();
const now = 1_800_000_000_000;
function memory(): SyntheticStateStore {
  let checkpoint: Uint8Array | null = null, anchor: DeviceStateAnchor | null = null;
  return {
    readCheckpoint: () => checkpoint?.slice() ?? null,
    readAnchor: () => anchor && { ...anchor },
    writeCheckpoint: bytes => { checkpoint = bytes.slice(); },
    advanceAnchor: (expected, next) => {
      assert.equal(JSON.stringify(anchor), JSON.stringify(expected)); anchor = { ...next };
    },
  };
}
try {
  const built = await build({ entryPoints: ["scripts/fixtures/private-revocation-browser.ts"],
    bundle: true, write: false, platform: "browser", format: "iife", globalName: "RevocationBrowser",
    target: "es2022", logLevel: "silent", metafile: true });
  assert.deepEqual(Object.keys(built.metafile.inputs), ["scripts/fixtures/private-revocation-browser.ts"]);
  const bundle = built.outputFiles[0].text;
  root = await mkdtemp(join(tmpdir(), "wnsp-revocation-restart-"));
  assert.equal((await stat(root)).mode & 0o777, 0o700);
  const profiles = await Promise.all(["sender-", "recipient-", "abort-", "empty-"].map(async prefix => {
    const path = await mkdtemp(join(root!, prefix));
    assert.equal((await stat(path)).mode & 0o777, 0o700);
    return path;
  }));
  async function newProfile(prefix: string) {
    const path = await mkdtemp(join(root!, prefix));
    assert.equal((await stat(path)).mode & 0o777, 0o700);
    return path;
  }
  async function launch(profile: string) {
    try { return await launchRevocationProfile(executable, profile, name); }
    catch (error) {
      // Crash assertions may deliberately reclassify restoration failures as
      // UNSAFE. Keep cleanup safety independently of that public verdict.
      if (error instanceof BrowserCleanupUnverified) cleanupSafe = false;
      throw error;
    }
  }
  async function open(profile: string, role: "sender" | "recipient", mode: "initialize" | "restore") {
    const process = await launch(profile);
    sessions.push(process);
    assert.equal(pids.has(process.pid), false, "Restart must have a distinct process identity");
    pids.add(process.pid);
    version = process.browser.version();
    const fixture = await mountRevocationFixture(process.context, bundle, role);
    const initial = await fixture.load(mode);
    return { process, fixture, pin: initial.keyPin };
  }
  async function capture(fixture: RevocationFixture) {
    const status = await call(fixture, "status"), storage = await call(fixture, "storageProbe");
    assert.equal(storage.keyExportRefused && storage.signingExportRefused, true);
    assert.equal(storage.linkExportRefused, status.configured ? true : null);
    assert.equal(status.privateKeysExtractable || status.localKeyExtractable, false);
    await quiet(fixture);
    return { status, checkpoint: storage.checkpoint };
  }
  stage = "independent persistent profiles";
  let a = await open(profiles[0], "sender", "initialize"), b = await open(profiles[1], "recipient", "initialize");
  const senderPin = a.pin, recipientPin = b.pin;
  assert.notEqual(senderPin, recipientPin);
  const policy: DeliveryPolicy = { subjectId: "synthetic-restart-sender", recipientId: "synthetic-restart-recipient",
    targetDevicePin: publicKeyPin(generateKeyPairSync("ed25519").publicKey),
    authorityPin: senderPin, receiptPin: recipientPin };
  const link = randomBytes(32), linkBytes = Array.from(link);
  await call(a.fixture, "configure", policy, linkBytes); await call(b.fixture, "configure", policy, linkBytes);
  await a.fixture.page.evaluate(() => localStorage.setItem("restart-canary", "sender-only"));
  assert.equal(await b.fixture.page.evaluate(() => localStorage.length), 0);
  const request1 = await call(a.fixture, "request", now), challenge1 = await call(b.fixture, "challenge", request1, now);
  const notice1 = await call(a.fixture, "notice", challenge1, now);

  stage = "clean exit and pending-state restart";
  const pendingA = await capture(a.fixture), pendingB = await capture(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);
  assert.equal(a.fixture.page.isClosed() && b.fixture.page.isClosed(), true);
  a = await open(profiles[0], "sender", "restore"); b = await open(profiles[1], "recipient", "restore");
  assert.equal(a.pin, senderPin); assert.equal(b.pin, recipientPin);
  assert.deepEqual(await capture(a.fixture), pendingA); assert.deepEqual(await capture(b.fixture), pendingB);
  assert.equal(await a.fixture.page.evaluate(() => localStorage.getItem("restart-canary")), "sender-only");
  assert.equal(await b.fixture.page.evaluate(() => localStorage.length), 0);
  await denied(a.fixture, "notice", challenge1, now);
  const receipt1 = await call(b.fixture, "receive", notice1, now, true);
  const signed1 = openFrame(link, "to-authority", Uint8Array.from(receipt1)) as any;
  assert.equal(verifyAcceptance(signed1.receipt, policy).body.cleanupFailures, 1);
  assert.equal((await call(a.fixture, "status")).accepted, false); // Receipt intentionally lost.

  stage = "lost-receipt restart with durable recipient revocation";
  const lostA = await capture(a.fixture), lostB = await capture(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);
  a = await open(profiles[0], "sender", "restore"); b = await open(profiles[1], "recipient", "restore");
  assert.equal(a.pin, senderPin); assert.equal(b.pin, recipientPin);
  assert.deepEqual(await capture(a.fixture), lostA); assert.deepEqual(await capture(b.fixture), lostB);
  assert.equal(lostB.status.revoked, true); assert.equal(lostB.status.cleanupFailures, 1);
  assert.equal(lostA.status.accepted, false);
  await denied(b.fixture, "receive", notice1, now);
  const next = now + 1000, request2 = await call(a.fixture, "request", next);
  await denied(a.fixture, "accept", receipt1, next);
  await denied(b.fixture, "challenge", request1, next);
  const challenge2 = await call(b.fixture, "challenge", request2, next);
  assert.notEqual((openFrame(link, "to-authority", Uint8Array.from(challenge1)) as any).challenge.nonce,
    (openFrame(link, "to-authority", Uint8Array.from(challenge2)) as any).challenge.nonce);
  await denied(a.fixture, "notice", challenge1, next);
  const notice2 = await call(a.fixture, "notice", challenge2, next);
  const receipt2 = await call(b.fixture, "receive", notice2, next);
  const signed2 = openFrame(link, "to-authority", Uint8Array.from(receipt2)) as any;
  assert.equal(verifyAcceptance(signed2.receipt, policy).body.cleanupFailures, 0);
  await call(a.fixture, "accept", receipt2, next); // Restored authority AND receipt keys were used.
  const acceptedA = await capture(a.fixture), acceptedB = await capture(b.fixture);
  assert.equal(acceptedA.status.accepted && acceptedA.status.cleanupHistoryUncertain, true);
  stage = "terminal acceptance and cleanup uncertainty survive another restart";
  await Promise.all([a.process.stop(), b.process.stop()]);
  a = await open(profiles[0], "sender", "restore"); b = await open(profiles[1], "recipient", "restore");
  assert.equal(a.pin, senderPin); assert.equal(b.pin, recipientPin);
  assert.deepEqual(await capture(a.fixture), acceptedA); assert.deepEqual(await capture(b.fixture), acceptedB);
  await denied(a.fixture, "request", next + 1000);
  await denied(a.fixture, "accept", receipt2, next);
  await denied(b.fixture, "receive", notice2, next);
  await quiet(a.fixture); await quiet(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);

  stage = "aborted commit followed by real process restart";
  let c = await open(profiles[2], "recipient", "initialize");
  const authority = generateKeyPairSync("ed25519");
  const abortPolicy = { ...policy, authorityPin: publicKeyPin(authority.publicKey), receiptPin: c.pin };
  await call(c.fixture, "configure", abortPolicy, linkBytes);
  const outbox = openSyntheticRevocationOutbox(memory(), randomBytes(32), policy.subjectId, "initialize");
  const id = outbox.enqueue(abortPolicy, now), nodeRequest = outbox.beginAttempt(id, link, now);
  const nodeChallenge = await call(c.fixture, "challenge", Array.from(nodeRequest), now);
  const nodeNotice = outbox.prepareNotice(id, Uint8Array.from(nodeChallenge), link, authority.privateKey, now);
  const beforeAbort = await capture(c.fixture), abortPin = c.pin;
  await call(c.fixture, "abortNextCommitForTest");
  await denied(c.fixture, "receive", Array.from(nodeNotice), now);
  assert.equal(outbox.inspect(id, now).state, "awaiting-receipt");
  await quiet(c.fixture); await c.process.stop();
  c = await open(profiles[2], "recipient", "restore");
  assert.equal(c.pin, abortPin); assert.deepEqual(await capture(c.fixture), beforeAbort);
  assert.equal(beforeAbort.status.revoked, false);
  const committedReceipt = await call(c.fixture, "receive", Array.from(nodeNotice), now);
  assert.equal(outbox.acceptReceipt(id, Uint8Array.from(committedReceipt), link, now).accepted, true);
  const afterCommit = await capture(c.fixture);
  await c.process.stop();
  c = await open(profiles[2], "recipient", "restore");
  assert.deepEqual(await capture(c.fixture), afterCommit);
  await denied(c.fixture, "receive", Array.from(nodeNotice), now);
  await quiet(c.fixture); await c.process.stop(); outbox.close();

  stage = "owned browser crash boundaries";
  const crashProfiles = await Promise.all(["crash-sender-", "crash-recipient-", "commit-sender-", "commit-recipient-"]
    .map(newProfile));
  ({ crashes } = await checkRevocationCrashes({
    profiles: crashProfiles as [string, string, string, string], open, capture, policy,
    expiryProfiles: [await newProfile("expiry-sender-"), await newProfile("expiry-recipient-")],
    stage: value => { stage = value; },
  }));
  for (const fault of ["quota-before-write", "write-after-first-put"] as const) {
    const failureProfiles = await Promise.all(["storage-sender-", "storage-recipient-"].map(newProfile));
    const result = await checkRevocationStorageFailures({
      profiles: failureProfiles as [string, string], fault, open, capture, policy,
      stage: value => { stage = value; },
    });
    crashes += result.crashes;
  }

  stage = "missing/corrupt stored keys refuse restoration after forced termination";
  for (const key of ["key", "signing", "link"]) {
    for (const damage of ["missing", "corrupt"]) {
      stage = `damaged-key control: ${key}/${damage} initialize`;
      const path = await newProfile(`damaged-${key}-${damage}-`);
      const original = await open(path, "recipient", "initialize");
      const damagedPolicy = { ...policy, receiptPin: original.pin };
      await call(original.fixture, "configure", damagedPolicy, linkBytes);
      const beforeDamage = await capture(original.fixture);
      await original.fixture.page.evaluate(async ({ key, damage }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open("synthetic-revocation", 1);
          r.onsuccess = () => resolve(r.result); r.onerror = () => reject(new Error());
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("fixture", "readwrite"), store = tx.objectStore("fixture");
            if (damage === "missing") store.delete(key); else store.put("synthetic-corrupt-key", key);
            tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(new Error());
          });
        } finally { db.close(); }
      }, { key, damage });
      await quiet(original.fixture);
      await original.process.terminateForTest(); crashes++;
      stage = `damaged-key control: ${key}/${damage} restore refusal`;
      const process = await launch(path); sessions.push(process);
      assert.equal(pids.has(process.pid), false); pids.add(process.pid);
      const fixture = await mountRevocationFixture(process.context, bundle, "recipient");
      await assert.rejects(() => fixture.load("restore"),
        error => error instanceof Error && error.message.includes("Synthetic browser revocation refused"));
      stage = `damaged-key control: ${key}/${damage} unchanged records`;
      const records = await fixture.page.evaluate(async key => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open("synthetic-revocation", 1);
          r.onsuccess = () => resolve(r.result); r.onerror = () => reject(new Error());
        });
        try {
          const [damaged, revision, checkpoint] = await Promise.all([key, "revision", "checkpoint"].map(id =>
            new Promise<any>((resolve, reject) => {
            const r = db.transaction("fixture", "readonly").objectStore("fixture").get(id);
            r.onsuccess = () => resolve(r.result); r.onerror = () => reject(new Error());
          })));
          return { damageUnchanged: damaged === undefined || damaged === "synthetic-corrupt-key",
            missing: damaged === undefined, revision, checkpoint };
        } finally { db.close(); }
      }, key);
      stage = `damaged-key control: ${key}/${damage} no replacement`;
      assert.equal(records.damageUnchanged, true,
        "Restoration must not replace missing or corrupt keys");
      assert.equal(records.missing, damage === "missing");
      stage = `damaged-key control: ${key}/${damage} revision unchanged`;
      assert.equal(records.revision, beforeDamage.status.revision);
      stage = `damaged-key control: ${key}/${damage} checkpoint unchanged`;
      assert.deepEqual(records.checkpoint, beforeDamage.checkpoint);
      stage = `damaged-key control: ${key}/${damage} quiet and clean stop`;
      await quiet(fixture); await process.stop();
    }
  }

  stage = "empty profile refuses restoration without creating replacement keys";
  const emptyProcess = await launch(profiles[3]); sessions.push(emptyProcess);
  assert.equal(pids.has(emptyProcess.pid), false); pids.add(emptyProcess.pid);
  const empty = await mountRevocationFixture(emptyProcess.context, bundle, "sender");
  await assert.rejects(() => empty.load("restore"),
    error => error instanceof Error && error.message.includes("Synthetic browser revocation refused"));
  assert.equal(await empty.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("synthetic-revocation", 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error());
    });
    try {
      return await new Promise<number>((resolve, reject) => {
        const request = db.transaction("fixture", "readonly").objectStore("fixture").count();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error());
      });
    } finally { db.close(); }
  }), 0);
  await quiet(empty);
  stage = "persistent-context I/O detection negative controls";
  await empty.page.evaluate(async () => {
    await fetch("/api/forbidden").catch(() => {});
    try { new WebSocket("ws://127.0.0.1:1"); } catch {}
    console.log("synthetic-restart-control");
  });
  await assert.rejects(() => quiet(empty));
  const controls = await empty.page.evaluate(() => (window as any).__revocationIO);
  assert.equal(controls.requests, 1); assert.equal(controls.sockets + empty.evidence.sockets, 1);
  assert.equal(empty.evidence.console, 1);
  await emptyProcess.stop();
} catch (error) {
  failed = true;
  if (error instanceof BrowserCleanupUnverified) cleanupSafe = false;
  console.error(error instanceof UnsafeAcknowledgedRevocation
    ? `${name} restart: UNSAFE (acknowledged revocation lost after owned browser termination; details suppressed)`
    : `${name} restart: FAIL (${stage}; details suppressed)`);
} finally {
  try {
    // Try every owned child even if another cleanup fails. Never delete profiles
    // unless every exit has been awaited and verified.
    const cleanup = await Promise.allSettled(sessions.map(session => session.dispose()));
    assert.equal(cleanupSafe, true, "Never remove profiles after an unverified launch cleanup");
    assert.ok(cleanup.every(result => result.status === "fulfilled"));
    if (root) {
      await rm(root, { recursive: true, force: true });
      await assert.rejects(() => access(root!));
    }
  } catch {
    failed = true; console.error(`${name} restart: FAIL (process/profile cleanup; details suppressed)`);
  }
}
if (failed) process.exitCode = 1;
else console.log(`${name} ${version}: PASS (${pids.size} distinct verified browser processes; clean exit before ` +
  `normal profile reopen; ${crashes} explicit owned-child SIGKILL exits checked separately; ` +
  "pending/lost-receipt/accepted/aborted states survive restarts and bounded crashes; original non-exportable " +
  "keys remain usable; replay refusals; cleanup uncertainty retained; empty-profile restore refused; " +
  "post-crash expiry refused at expiresAt and expiresAt+1 without committed-state changes; fresh recovery; " +
  "missing/corrupt AES/signing/link keys refuse restore without replacement; " +
  "injected quota/write failures refuse new receipts/acknowledgements and retain prior acknowledged state " +
  "(synthetic fault injection, not actual disk-exhaustion evidence); " +
  "quiet fixture I/O and negative controls; disposable profiles deleted)");
}
