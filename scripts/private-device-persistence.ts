/**
 * OFFLINE SYNTHETIC CANDIDATE ONLY. Never import into the application.
 * The key and rollback anchor must be retained independently of replaceable state.
 * This interface does not implement a trusted OS keystore or hardware counter.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createSyntheticDeviceRegistry } from "./private-device-lifecycle";

export const DEVICE_STATE_LIMITS = Object.freeze({ bytes: 131_072, events: 256 });
export type DeviceStateAnchor = Readonly<{ revision: number; digest: string }>;
export type SyntheticStateStore = {
  readCheckpoint(): Uint8Array | null;
  readAnchor(): DeviceStateAnchor | null;
  writeCheckpoint(bytes: Uint8Array): void;
  /** Trusted compare-and-set; must reject a changed expected anchor. */
  advanceAnchor(expected: DeviceStateAnchor | null, next: DeviceStateAnchor): void;
};
type Event =
  | { kind: "compare"; peerId: string; newPin: string; previousPin: string | null }
  | { kind: "revoke"; peerId: string; pin: string };
type Registry = ReturnType<typeof createSyntheticDeviceRegistry>;
const bad = (): never => { throw new Error("Synthetic device state refused"); };
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const same = (a: DeviceStateAnchor | null, b: DeviceStateAnchor | null) =>
  a === null || b === null ? a === b : a.revision === b.revision && a.digest === b.digest;
function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== fields.length ||
      fields.some(field => !Object.prototype.hasOwnProperty.call(record, field))) return bad();
  return record;
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) bad();
}
function pin(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) bad();
}
function anchor(value: unknown): DeviceStateAnchor {
  const record = object(value, ["revision", "digest"]);
  if (!Number.isSafeInteger(record.revision) || (record.revision as number) < 1 ||
      (record.revision as number) > DEVICE_STATE_LIMITS.events + 1) return bad();
  pin(record.digest);
  return Object.freeze({ revision: record.revision as number, digest: record.digest });
}
function binary(value: unknown, exact?: number): Buffer {
  if (typeof value !== "string" || value.length > DEVICE_STATE_LIMITS.bytes ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return bad();
  const result = Buffer.from(value, "base64");
  if (result.toString("base64") !== value || (exact !== undefined && result.length !== exact)) return bad();
  return result;
}
function bounded(bytes: Uint8Array): Buffer {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > DEVICE_STATE_LIMITS.bytes) return bad();
  return Buffer.from(bytes);
}
function aad(verifierId: string, revision: number): Buffer {
  return Buffer.from(JSON.stringify(["wnsp-synthetic-device-state-1", verifierId, revision]));
}
function encodeState(key: Buffer, verifierId: string, events: Event[], revision: number): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(verifierId, revision));
  const plaintext = Buffer.from(JSON.stringify({ events }));
  try {
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return bounded(Buffer.from(JSON.stringify({
      schema: 1, verifierId, revision, iv: iv.toString("base64"),
      ciphertext: ciphertext.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
    })));
  } finally { plaintext.fill(0); }
}
function decodeState(bytes: Buffer, key: Buffer, verifierId: string, expected: DeviceStateAnchor): Event[] {
  if (digest(bytes) !== expected.digest) return bad();
  const packet = object(JSON.parse(bytes.toString("utf8")),
    ["schema", "verifierId", "revision", "iv", "ciphertext", "tag"]);
  if (packet.schema !== 1 || packet.verifierId !== verifierId || packet.revision !== expected.revision) return bad();
  const decipher = createDecipheriv("aes-256-gcm", key, binary(packet.iv, 12));
  decipher.setAAD(aad(verifierId, expected.revision));
  decipher.setAuthTag(binary(packet.tag, 16));
  const plaintext = Buffer.concat([decipher.update(binary(packet.ciphertext)), decipher.final()]);
  try {
    const state = object(JSON.parse(plaintext.toString("utf8")), ["events"]);
    if (!Array.isArray(state.events) || state.events.length > DEVICE_STATE_LIMITS.events ||
        expected.revision !== state.events.length + 1) return bad();
    return state.events.map((entry: unknown): Event => {
      if (!entry || typeof entry !== "object" || !("kind" in entry)) return bad();
      if (entry.kind === "compare") {
        const event = object(entry, ["kind", "peerId", "newPin", "previousPin"]);
        identifier(event.peerId); pin(event.newPin);
        if (event.previousPin !== null) pin(event.previousPin);
        return { kind: "compare", peerId: event.peerId, newPin: event.newPin, previousPin: event.previousPin };
      }
      const event = object(entry, ["kind", "peerId", "pin"]);
      if (event.kind !== "revoke") return bad();
      identifier(event.peerId); pin(event.pin);
      return { kind: "revoke", peerId: event.peerId, pin: event.pin };
    });
  } finally { plaintext.fill(0); }
}
function apply(registry: Registry, event: Event) {
  return event.kind === "compare"
    ? registry.confirmIndependentComparison(event.peerId, event.newPin, event.previousPin)
    : registry.revoke(event.peerId, event.pin);
}

/**
 * Explicit initialize refuses ANY existing material; restore refuses missing state.
 * Adapters are synchronous trusted boundaries. No automatic reset or key generation.
 */
export function openSyntheticPersistentDevices(
  store: SyntheticStateStore, participantLocalKey: Uint8Array, verifierId: string,
  mode: "initialize" | "restore",
) {
  identifier(verifierId);
  if (!(participantLocalKey instanceof Uint8Array) || participantLocalKey.length !== 32 ||
      !["initialize", "restore"].includes(mode)) return bad();
  const key = Buffer.from(participantLocalKey);
  const registry = createSyntheticDeviceRegistry();
  const openSessions = new Set<ReturnType<Registry["openSession"]>>();
  let localAnchor: DeviceStateAnchor | null = null, events: Event[] = [];
  let failed = false, busy = false, closed = false;
  function lock() {
    failed = true;
    for (const session of openSessions) session.close();
    openSessions.clear();
    key.fill(0);
  }
  function current() {
    if (failed || closed || busy) return bad();
    try {
      if (!same(anchor(store.readAnchor()), localAnchor)) return bad();
    } catch { lock(); return bad(); }
  }
  function persist(next: Event[]) {
    const revision = next.length + 1;
    const checkpoint = encodeState(key, verifierId, next, revision);
    const nextAnchor = Object.freeze({ revision, digest: digest(checkpoint) });
    // Reserve the exact next digest FIRST. If the following file write tears or
    // fails, old ciphertext no longer matches the retained anchor on restart.
    // If anchor reservation itself fails, no durable change is acknowledged.
    if (!same(store.readAnchor(), localAnchor)) return bad();
    store.advanceAnchor(localAnchor, nextAnchor);
    if (!same(anchor(store.readAnchor()), nextAnchor)) return bad();
    store.writeCheckpoint(new Uint8Array(checkpoint));
    const stored = store.readCheckpoint();
    if (stored === null || digest(bounded(stored)) !== nextAnchor.digest ||
        !same(anchor(store.readAnchor()), nextAnchor)) return bad();
    localAnchor = nextAnchor;
    events = next;
  }
  try {
    const checkpoint = store.readCheckpoint(), retained = store.readAnchor();
    if (mode === "initialize") {
      if (checkpoint !== null || retained !== null) return bad();
      persist([]);
    } else {
      if (checkpoint === null || retained === null) return bad();
      localAnchor = anchor(retained);
      events = decodeState(bounded(checkpoint), key, verifierId, localAnchor);
      for (const event of events) apply(registry, event);
    }
  } catch { lock(); return bad(); }

  function mutation(event: Event) {
    current();
    if (events.length >= DEVICE_STATE_LIMITS.events) return bad();
    // Validate/replay the proposed history before modifying live state.
    const candidate = createSyntheticDeviceRegistry();
    for (const previous of events) apply(candidate, previous);
    apply(candidate, event);
    busy = true;
    try {
      const result = apply(registry, event);
      persist([...events, { ...event }]);
      return result;
    } catch { lock(); return bad(); }
    finally {
      // Core invalidation closes sessions; remove those handles on trust changes.
      for (const session of openSessions) {
        if (session.context.peerId === event.peerId) openSessions.delete(session);
      }
      busy = false;
    }
  }
  return Object.freeze({
    confirmIndependentComparison(peerId: string, newPin: string, previousPin: string | null) {
      identifier(peerId); pin(newPin);
      if (previousPin !== null) pin(previousPin);
      return mutation({ kind: "compare", peerId, newPin, previousPin });
    },
    revoke(peerId: string, expectedPin: string) {
      identifier(peerId); pin(expectedPin);
      return mutation({ kind: "revoke", peerId, pin: expectedPin });
    },
    /** Read-only evidence for the offline retry candidate, not new authority.
     * A historical tombstone does not grant access to a replacement device.
     * Cleanup outcomes are not in this legacy journal and must remain unknown.
     */
    readRevocationEvidence(peerId: string, expectedPin: string) {
      identifier(peerId); pin(expectedPin);
      current();
      try {
        const checkpoint = store.readCheckpoint();
        if (checkpoint === null || !localAnchor ||
            digest(bounded(checkpoint)) !== localAnchor.digest ||
            !same(anchor(store.readAnchor()), localAnchor)) return bad();
        return events.some(event => event.kind === "revoke" &&
          event.peerId === peerId && event.pin === expectedPin)
          ? Object.freeze({ ...localAnchor }) : null;
      } catch { lock(); return bad(); }
    },
    openSession(...args: Parameters<Registry["openSession"]>) {
      current();
      if (typeof args[1] !== "function") return bad();
      const stop = args[1];
      const session = registry.openSession(args[0], () => {
        openSessions.delete(session);
        stop();
      });
      openSessions.add(session);
      return Object.freeze({
        context: session.context,
        verify(...input: Parameters<typeof session.verify>) { current(); return session.verify(...input); },
        assertPrivateUseAllowed(now: number) { current(); return session.assertPrivateUseAllowed(now); },
        close() { openSessions.delete(session); return session.close(); },
      });
    },
    close() {
      closed = true;
      let cleanupFailures = 0;
      for (const session of openSessions) cleanupFailures += session.close().cleanupFailures;
      openSessions.clear(); key.fill(0);
      return Object.freeze({ cleanupFailures });
    },
  });
}
