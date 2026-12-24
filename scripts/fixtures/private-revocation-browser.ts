/**
 * NATIVE BROWSER SYNTHETIC FIXTURE ONLY. Not an application integration or a port
 * of the Node outbox's independent rollback-anchor guarantees.
 * Wire types refer to the real encrypted-frame candidate; crypto is WebCrypto.
 */
import type { DeliveryPolicy, Acceptance } from "../private-revocation-delivery-protocol";
import type { RevocationChallenge } from "../private-revocation-notices";

const fail = (): never => { throw new Error("Synthetic browser revocation refused"); };
const utf8 = new TextEncoder(), decode = new TextDecoder("utf-8", { fatal: true });
const encode = (value: unknown) => utf8.encode(JSON.stringify(value));
const toHex = (value: ArrayBuffer | Uint8Array) =>
  Array.from(value instanceof Uint8Array ? value : new Uint8Array(value), b => b.toString(16).padStart(2, "0")).join("");
function fromHex(value: unknown, size: number): Uint8Array {
  if (typeof value !== "string" || value.length !== size * 2 || !/^[a-f0-9]+$/.test(value)) return fail();
  return Uint8Array.from(value.match(/../g)!, b => parseInt(b, 16));
}
function exact(value: unknown, fields: string[]): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== fields.length ||
      fields.some(field => !Object.prototype.hasOwnProperty.call(value, field))) return fail();
  return value as Record<string, any>;
}
function clock(value: number) { if (!Number.isSafeInteger(value) || value < 0) fail(); }
function policy(value: unknown): DeliveryPolicy {
  const p = exact(value, ["subjectId", "recipientId", "targetDevicePin", "authorityPin", "receiptPin"]);
  for (const id of [p.subjectId, p.recipientId]) {
    if (typeof id !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) fail();
  }
  for (const pin of [p.targetDevicePin, p.authorityPin, p.receiptPin]) fromHex(pin, 32);
  if (p.subjectId === p.recipientId || new Set([p.targetDevicePin, p.authorityPin, p.receiptPin]).size !== 3) fail();
  return Object.freeze({ subjectId: p.subjectId, recipientId: p.recipientId,
    targetDevicePin: p.targetDevicePin, authorityPin: p.authorityPin, receiptPin: p.receiptPin });
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const random = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (bytes: Uint8Array) => toHex(await crypto.subtle.digest("SHA-256", bytes));
const linkDomain = (direction: string) => `wnsp-offline-revocation-link-v1:${direction}`;
function inputBytes(input: number[], max = 16_384): Uint8Array {
  if (!Array.isArray(input) || input.length < 1 || input.length > max ||
      input.some(b => !Number.isInteger(b) || b < 0 || b > 255)) return fail();
  return Uint8Array.from(input);
}
async function seal(key: CryptoKey, domain: string, value: unknown): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData: utf8.encode(domain), tagLength: 128,
  }, key, encode(value)));
  const ciphertext = encrypted.slice(0, -16), tag = encrypted.slice(-16);
  const result = encode({ schema: 1, iv: toHex(iv),
    ciphertext: btoa(String.fromCharCode(...ciphertext)), tag: toHex(tag) });
  if (result.length > 16_384) fail();
  return result;
}
async function open(key: CryptoKey, domain: string, bytes: Uint8Array) {
  const raw = decode.decode(bytes), packet = exact(JSON.parse(raw), ["schema", "iv", "ciphertext", "tag"]);
  if (packet.schema !== 1 || typeof packet.ciphertext !== "string" || !same(packet, JSON.parse(raw)) ||
      decode.decode(encode(packet)) !== raw) return fail();
  const iv = fromHex(packet.iv, 12), tag = fromHex(packet.tag, 16);
  const ciphertext = Uint8Array.from(atob(packet.ciphertext), c => c.charCodeAt(0));
  if (btoa(String.fromCharCode(...ciphertext)) !== packet.ciphertext) return fail();
  const merged = new Uint8Array(ciphertext.length + 16);
  merged.set(ciphertext); merged.set(tag, ciphertext.length);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv, additionalData: utf8.encode(domain), tagLength: 128,
  }, key, merged);
  return JSON.parse(decode.decode(plaintext));
}
const noticeBytes = (c: RevocationChallenge) => encode([
  "wnsp-offline-revocation-notice-v1", c.schema, c.action, c.subjectId, c.recipientId,
  c.targetDevicePin, c.authorityPin, c.nonce, c.issuedAt, c.expiresAt,
]);
function challenge(value: unknown, expected: DeliveryPolicy): RevocationChallenge {
  const c = exact(value, ["schema", "action", "subjectId", "recipientId", "targetDevicePin",
    "authorityPin", "nonce", "issuedAt", "expiresAt"]);
  fromHex(c.nonce, 32); clock(c.issuedAt); clock(c.expiresAt);
  const { receiptPin: _receiptPin, ...p } = expected;
  if (c.schema !== 1 || c.action !== "revoke-device" || c.expiresAt - c.issuedAt !== 300_000 ||
      Object.entries(p).some(([k, v]) => c[k] !== v)) return fail();
  return { schema: 1, action: "revoke-device", ...p, nonce: c.nonce,
    issuedAt: c.issuedAt, expiresAt: c.expiresAt };
}
async function verify(publicKeyHex: string, signature: string, signed: Uint8Array, pin: string) {
  const der = fromHex(publicKeyHex, 44);
  if (await digest(der) !== pin) return fail();
  const key = await crypto.subtle.importKey("spki", der, "Ed25519", false, ["verify"]);
  if (!await crypto.subtle.verify("Ed25519", key, fromHex(signature, 64), signed)) fail();
}
type Pending = { deliveryId: string; attemptId: string; startedAt: number;
  noticeDigest: string | null; challenge: RevocationChallenge | null };
type State = { role: string; policy: DeliveryPolicy | null; clock: number; attempts: number;
  prepared: number; revoked: boolean; accepted: boolean; cleanupFailures: number | null;
  pending: Pending | null; seen: string[] };

/** CryptoKeys are structured-cloned into ephemeral IndexedDB, never exported private. */
export async function createParticipant(role: "sender" | "recipient", mode: "initialize" | "restore") {
  if (!isSecureContext || !crypto.subtle || !["sender", "recipient"].includes(role) ||
      !["initialize", "restore"].includes(mode)) return fail();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("synthetic-revocation", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("fixture");
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error());
  });
  const read = (id: string) => new Promise<any>((resolve, reject) => {
    const transaction = db.transaction("fixture", "readonly");
    const request = transaction.objectStore("fixture").get(id);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error());
  });
  let abortNextWrite = false;
  type StorageFailure = "quota-before-write" | "write-after-first-put";
  let storageFailure: StorageFailure | null = null;
  // Test-only observations survive fail-closed disposal; no keys or wire payloads.
  const storageEvidence = { injected: 0, aborted: 0, queuedWrites: 0, errorName: "",
    receiptsSigned: 0, receiptsIssued: 0, acknowledgementsIssued: 0 };
  type Boundary = "before-commit" | "transaction-open" | "after-commit" | "receipt-signed";
  let armed: Boundary | null = null, reached: Boundary | null = null;
  // Synthetic protocol metadata only; never keys or an issued operation result.
  let crashCandidate: State | null = null;
  async function boundary(point: Boundary) {
    if (armed !== point) return;
    armed = null; reached = point;
    // The owning runner must kill this browser, not release this operation.
    await new Promise<void>(() => {});
  }
  const write = (values: Record<string, unknown>, expected: number | undefined) => new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("fixture", "readwrite"), store = transaction.objectStore("fixture");
    let injected = false;
    const request = store.get("revision");
    request.onsuccess = () => {
      if (abortNextWrite || request.result !== expected) {
        abortNextWrite = false; transaction.abort(); return;
      }
      const fault = storageFailure;
      storageFailure = null;
      try {
        if (fault === "quota-before-write") throw new DOMException("Synthetic quota injection", "QuotaExceededError");
        for (const [id, value] of Object.entries(values)) {
          store.put(value, id);
          if (fault === "write-after-first-put") {
            storageEvidence.queuedWrites++;
            throw new DOMException("Synthetic write injection", "UnknownError");
          }
        }
      } catch (error) {
        if (fault) {
          injected = true; storageEvidence.injected++;
          storageEvidence.errorName = error instanceof DOMException ? error.name : "other";
        }
        transaction.abort(); return;
      }
      if (armed === "transaction-open") {
        armed = null; reached = "transaction-open";
        // Keep this real transaction active after queuing writes. Do not let
        // auto-commit turn an in-flight interruption into a post-commit test.
        const keepAlive = () => {
          const pending = store.get("revision");
          pending.onsuccess = keepAlive;
        };
        keepAlive();
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      if (injected) storageEvidence.aborted++;
      reject(new Error());
    };
    // Request errors bubble before onabort. Report failure only once the real
    // transaction has finished aborting, including any already-queued writes.
    transaction.onerror = () => {};
  });
  let key: CryptoKey, signing: CryptoKeyPair, link: CryptoKey | undefined, state: State, revision: number;
  let closed = false, busy = false;
  // Releasable test-only gate, distinct from the irreversible crash boundaries.
  // Park after run's early revision check and encryption, before opening IDB.
  let commitGate: { reached: boolean; wait: Promise<void>; release: () => void } | null = null;
  try {
    if (mode === "initialize") {
      if (await read("revision") !== undefined || await read("key") !== undefined) return fail();
      key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      signing = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]) as CryptoKeyPair;
      state = { role, policy: null, clock: 0, attempts: 0, prepared: 0,
        revoked: false, accepted: false, cleanupFailures: null, pending: null, seen: [] };
      revision = 1;
      await write({ key, signing, revision, checkpoint: Array.from(await seal(key,
        `synthetic-browser-state-v1:${role}:${revision}`, state)) }, undefined);
    } else {
      key = await read("key"); signing = await read("signing"); link = await read("link");
      revision = await read("revision"); clock(revision);
      if (!revision || !key || !signing) return fail();
      state = await open(key, `synthetic-browser-state-v1:${role}:${revision}`,
        inputBytes(await read("checkpoint")));
      if (state.role !== role) return fail();
    }
    if (!(key instanceof CryptoKey) || key.extractable || key.type !== "secret" ||
        key.algorithm.name !== "AES-GCM" || !same([...key.usages].sort(), ["decrypt", "encrypt"]) ||
        !(signing.privateKey instanceof CryptoKey) || signing.privateKey.extractable ||
        signing.privateKey.type !== "private" || signing.privateKey.algorithm.name !== "Ed25519" ||
        !same(signing.privateKey.usages, ["sign"]) ||
        !(signing.publicKey instanceof CryptoKey) || signing.publicKey.type !== "public" ||
        signing.publicKey.algorithm.name !== "Ed25519" || !same(signing.publicKey.usages, ["verify"]) ||
        (state.policy && (!(link instanceof CryptoKey) || link.extractable ||
          link.type !== "secret" || link.algorithm.name !== "AES-GCM" ||
          !same([...link.usages].sort(), ["decrypt", "encrypt"])))) return fail();
    const probe = encode(["synthetic-key-pair-check", role]);
    if (!await crypto.subtle.verify("Ed25519", signing.publicKey,
      await crypto.subtle.sign("Ed25519", signing.privateKey, probe), probe)) return fail();
  } catch { db.close(); return fail(); }
  const publicKeyDerHex = toHex(await crypto.subtle.exportKey("spki", signing.publicKey));
  const keyPin = await digest(fromHex(publicKeyDerHex, 44));
  if (state.policy && keyPin !== (role === "sender" ? state.policy.authorityPin : state.policy.receiptPin)) {
    db.close(); return fail();
  }
  async function persist(next: State, extra: Record<string, unknown> = {}) {
    const nextRevision = revision + 1;
    const checkpoint = Array.from(await seal(key, `synthetic-browser-state-v1:${role}:${nextRevision}`, next));
    try {
      if (armed) crashCandidate = next;
      await boundary("before-commit");
      if (commitGate) {
        commitGate.reached = true;
        await commitGate.wait;
        commitGate = null;
      }
      await write({ ...extra, revision: nextRevision, checkpoint }, revision);
      await boundary("after-commit");
      if (await read("revision") !== nextRevision || !same(await read("checkpoint"), checkpoint)) return fail();
      state = next; revision = nextRevision;
    } catch { closed = true; db.close(); return fail(); }
  }
  async function run<T>(now: number, operation: () => Promise<T>): Promise<T> {
    if (closed || busy) return fail();
    clock(now);
    if (now < state.clock) return fail();
    busy = true;
    try {
      if (await read("revision") !== revision) return fail();
      return await operation();
    } catch { return fail(); } finally { busy = false; }
  }
  const requirePolicy = () => { if (!state.policy || !link) return fail(); return state.policy; };
  const wrap = async (direction: string, value: unknown) =>
    Array.from(await seal(link!, linkDomain(direction), value));
  return Object.freeze({
    publicKeyDerHex, keyPin,
    configure(input: DeliveryPolicy, linkBytes: number[]) {
      return run(0, async () => {
        if (state.policy) return fail();
        const p = policy(input);
        if (keyPin !== (role === "sender" ? p.authorityPin : p.receiptPin)) return fail();
        const raw = inputBytes(linkBytes, 32);
        if (raw.length !== 32) return fail();
        link = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
        await persist({ ...state, policy: p }, { link });
        return true;
      });
    },
    request(now: number) {
      return run(now, async () => {
        const p = requirePolicy();
        if (role !== "sender" || state.accepted || state.attempts >= 8 ||
            (state.pending && now < state.pending.startedAt + 1000)) return fail();
        const deliveryId = state.pending?.deliveryId ?? random(), attemptId = random();
        await persist({ ...state, clock: now, attempts: state.attempts + 1,
          pending: { deliveryId, attemptId, startedAt: now, noticeDigest: null, challenge: null } });
        return wrap("to-recipient", { kind: "request", deliveryId, attemptId, policy: p,
          issuedAt: now, expiresAt: now + 300_000 });
      });
    },
    challenge(frame: number[], now: number) {
      return run(now, async () => {
        const p = requirePolicy();
        if (role !== "recipient") return fail();
        const r = exact(await open(link!, linkDomain("to-recipient"), inputBytes(frame)),
          ["kind", "deliveryId", "attemptId", "policy", "issuedAt", "expiresAt"]);
        fromHex(r.deliveryId, 32); fromHex(r.attemptId, 32); clock(r.issuedAt); clock(r.expiresAt);
        if (r.kind !== "request" || !same(policy(r.policy), p) || r.issuedAt > now || now >= r.expiresAt ||
            r.expiresAt <= r.issuedAt || r.expiresAt - r.issuedAt > 300_000) return fail();
        const id = `${r.deliveryId}:${r.attemptId}`;
        if (state.seen.includes(id) || state.seen.length >= 256) return fail();
        const { receiptPin: _receiptPin, ...revocationPolicy } = p;
        const c: RevocationChallenge = { schema: 1, action: "revoke-device", ...revocationPolicy,
          nonce: random(), issuedAt: now, expiresAt: now + 300_000 };
        await persist({ ...state, clock: now, seen: [...state.seen, id],
          pending: { deliveryId: r.deliveryId, attemptId: r.attemptId, startedAt: now,
            noticeDigest: null, challenge: c } });
        return wrap("to-authority", { kind: "challenge", deliveryId: r.deliveryId, attemptId: r.attemptId, challenge: c });
      });
    },
    notice(frame: number[], now: number) {
      return run(now, async () => {
        const p = requirePolicy(), pending = state.pending;
        if (role !== "sender" || !pending || pending.noticeDigest) return fail();
        const r = exact(await open(link!, linkDomain("to-authority"), inputBytes(frame)),
          ["kind", "deliveryId", "attemptId", "challenge"]);
        const c = challenge(r.challenge, p);
        if (r.kind !== "challenge" || r.deliveryId !== pending.deliveryId || r.attemptId !== pending.attemptId ||
            c.issuedAt < pending.startedAt || c.issuedAt > now || now >= c.expiresAt) return fail();
        const signature = toHex(await crypto.subtle.sign("Ed25519", signing.privateKey, noticeBytes(c)));
        const notice = encode({ challenge: c, publicKeyDerHex, signature });
        await persist({ ...state, clock: now, prepared: state.prepared + 1,
          pending: { ...pending, noticeDigest: await digest(notice), challenge: c } });
        return wrap("to-recipient", { kind: "notice", deliveryId: pending.deliveryId,
          attemptId: pending.attemptId, noticeHex: toHex(notice) });
      });
    },
    receive(frame: number[], now: number, simulateCleanupFailure = false) {
      return run(now, async () => {
        const p = requirePolicy(), pending = state.pending;
        if (role !== "recipient" || !pending?.challenge) return fail();
        const r = exact(await open(link!, linkDomain("to-recipient"), inputBytes(frame)),
          ["kind", "deliveryId", "attemptId", "noticeHex"]);
        if (r.kind !== "notice" || r.deliveryId !== pending.deliveryId || r.attemptId !== pending.attemptId ||
            typeof r.noticeHex !== "string" || r.noticeHex.length > 8192 || r.noticeHex.length % 2) return fail();
        const notice = fromHex(r.noticeHex, r.noticeHex.length / 2);
        const packet = exact(JSON.parse(decode.decode(notice)), ["challenge", "publicKeyDerHex", "signature"]);
        const c = challenge(packet.challenge, p);
        if (!same(c, pending.challenge) || now < c.issuedAt || now >= c.expiresAt ||
            decode.decode(encode({ challenge: c, publicKeyDerHex: packet.publicKeyDerHex,
              signature: packet.signature })) !== decode.decode(notice)) return fail();
        await verify(packet.publicKeyDerHex, packet.signature, noticeBytes(c), p.authorityPin);
        const invalidatedSessions = state.revoked ? 0 : 1;
        const cleanupFailures = !state.revoked && simulateCleanupFailure ? 1 : 0;
        await persist({ ...state, clock: now, pending: null, revoked: true, cleanupFailures });
        const body: Acceptance = { schema: 1, action: "revoked", deliveryId: pending.deliveryId,
          attemptId: pending.attemptId, noticeDigest: await digest(notice), policy: p, acceptedAt: now,
          invalidatedSessions, cleanupFailures, cleanupScope: "this-acceptance-only" };
        const signature = toHex(await crypto.subtle.sign("Ed25519", signing.privateKey,
          encode(["wnsp-offline-revocation-receipt-v1", body])));
        storageEvidence.receiptsSigned++;
        await boundary("receipt-signed");
        const receipt = await wrap("to-authority", { kind: "receipt", receipt: { body, publicKeyDerHex, signature } });
        storageEvidence.receiptsIssued++;
        return receipt;
      });
    },
    accept(frame: number[], now: number) {
      return run(now, async () => {
        const p = requirePolicy(), pending = state.pending;
        if (role !== "sender" || state.accepted || !pending?.noticeDigest) return fail();
        const r = exact(await open(link!, linkDomain("to-authority"), inputBytes(frame)), ["kind", "receipt"]);
        const packet = exact(r.receipt, ["body", "publicKeyDerHex", "signature"]);
        const b = exact(packet.body, ["schema", "action", "deliveryId", "attemptId", "noticeDigest",
          "policy", "acceptedAt", "invalidatedSessions", "cleanupFailures", "cleanupScope"]);
        clock(b.acceptedAt); clock(b.invalidatedSessions); clock(b.cleanupFailures);
        if (r.kind !== "receipt" || b.schema !== 1 || b.action !== "revoked" ||
            !same(policy(b.policy), p) || b.deliveryId !== pending.deliveryId ||
            b.attemptId !== pending.attemptId || b.noticeDigest !== pending.noticeDigest ||
            b.acceptedAt < pending.startedAt || b.acceptedAt >= pending.challenge!.expiresAt ||
            b.acceptedAt > now || b.invalidatedSessions > 32 || b.cleanupFailures > b.invalidatedSessions ||
            b.cleanupScope !== "this-acceptance-only") return fail();
        await verify(packet.publicKeyDerHex, packet.signature,
          encode(["wnsp-offline-revocation-receipt-v1", b]), p.receiptPin);
        await persist({ ...state, clock: now, accepted: true, cleanupFailures: b.cleanupFailures });
        storageEvidence.acknowledgementsIssued++;
        return true;
      });
    },
    status() {
      if (closed || busy) return fail();
      return Object.freeze({ role, configured: !!state.policy, accepted: state.accepted, revoked: state.revoked,
        attempts: state.attempts, prepared: state.prepared, cleanupFailures: state.cleanupFailures,
        cleanupHistoryUncertain: state.prepared > 1, privateKeysExtractable: signing.privateKey.extractable,
        localKeyExtractable: key.extractable, revision });
    },
    async storageProbe() {
      if (closed || busy) return fail();
      const checkpoint = await read("checkpoint");
      return { checkpoint, keyExportRefused: await crypto.subtle.exportKey("raw", key).then(() => false, () => true),
        signingExportRefused: await crypto.subtle.exportKey("pkcs8", signing.privateKey).then(() => false, () => true),
        linkExportRefused: link ? await crypto.subtle.exportKey("raw", link).then(() => false, () => true) : null };
    },
    injectStorageFailureForTest(fault: StorageFailure) {
      if (closed || busy || armed || abortNextWrite || storageFailure ||
          !["quota-before-write", "write-after-first-put"].includes(fault)) return fail();
      storageFailure = fault;
    },
    storageEvidenceForTest() { return { ...storageEvidence }; },
    abortNextCommitForTest() { if (closed || busy) return fail(); abortNextWrite = true; },
    armCommitGateForTest() {
      if (closed || busy || armed || commitGate) return fail();
      let release!: () => void;
      const wait = new Promise<void>(resolve => { release = resolve; });
      commitGate = { reached: false, wait, release };
    },
    commitGateReachedForTest() { return commitGate?.reached === true; },
    releaseCommitGateForTest() {
      if (closed || !busy || !commitGate?.reached) return fail();
      commitGate.release();
    },
    armCrashBoundaryForTest(point: Boundary) {
      if (closed || busy || armed || reached ||
          !["before-commit", "transaction-open", "after-commit", "receipt-signed"].includes(point)) return fail();
      armed = point;
    },
    crashBoundaryForTest() { return reached; },
    protocolStateForTest() {
      if (closed || busy) return fail();
      return { clock: state.clock, pending: state.pending, seen: state.seen };
    },
    async committedStateForTest() {
      if (closed || busy) return fail();
      const storedRevision = await read("revision");
      if (storedRevision !== revision) return fail();
      // Read back the encrypted commit, not merely the restored in-memory copy.
      // Synthetic protocol metadata only; CryptoKeys never leave this fixture.
      return open(key, `synthetic-browser-state-v1:${role}:${storedRevision}`,
        inputBytes(await read("checkpoint")));
    },
    crashCandidateForTest() {
      if (closed || !busy || !reached || !crashCandidate) return fail();
      return { clock: crashCandidate.clock, pending: crashCandidate.pending, seen: crashCandidate.seen };
    },
    close() { if (busy) return fail(); closed = true; db.close(); },
  });
}
