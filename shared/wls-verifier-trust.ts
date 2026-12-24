import { portableCanonical, portableDigest, type PortablePin } from "./wls-portable-proof";

export const TRUST_FILE_BYTES = 128 * 1024;
const MAX_LIFETIME = 30 * 86_400_000;
const id = /^[0-9a-f]{64}$/;
const spki = /^3059301306072a8648ce3d020106082a8648ce3d03010703420004[0-9a-f]{128}$/;
const signature = /^[0-9a-f]{128}$/;
const encoder = new TextEncoder();

type Issuer = Omit<PortablePin, "kind" | "revoked"> & { keyId: string; revokedAt?: string };
export type TrustSnapshot = {
  version: 1; channel: string; sequence: number; issuedAt: string; expiresAt: string; issuers: Issuer[];
};
type Approval = { keyId: string; signature: string };
export type TrustEnvelope = { snapshot: TrustSnapshot; approvals: Approval[] };
export type TrustAnchor = {
  channel: string;
  // Provisioned by the authenticated app release, not by a proof or update file.
  roots: Readonly<Record<string, string>>;
};
const authenticated = new WeakMap<TrustSnapshot, string>();

function requireTrust(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fields = (v: unknown, names: string) => record(v) && Object.keys(v).sort().join(",") === names;
const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const match = (v: unknown, pattern: RegExp): v is string => typeof v === "string" && pattern.test(v);
const time = (v: unknown): v is string => match(v, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, pair => Number.parseInt(pair, 16));
const p256 = (s: string) => crypto.subtle.importKey("spki", unhex(s), {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
const malformed = "The trust update has an invalid format.";

export const trustSigningBytes = (snapshot: TrustSnapshot) =>
  encoder.encode(portableCanonical(["NEXUS-WLS-VERIFIER-TRUST", snapshot]));

function parseEnvelope(text: string): TrustEnvelope {
  requireTrust(text.length <= TRUST_FILE_BYTES && encoder.encode(text).length <= TRUST_FILE_BYTES, "The trust update is too large.");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error(malformed); }
  requireTrust(record(parsed) && fields(parsed, "approvals,snapshot") && record(parsed.snapshot), malformed);
  const {snapshot: s, approvals} = parsed;
  requireTrust(fields(s, "channel,expiresAt,issuedAt,issuers,sequence,version") && s.version === 1 &&
    match(s.channel, /^[a-z][a-z0-9-]{0,31}$/) && Number.isSafeInteger(s.sequence) && (s.sequence as number) >= 1 &&
    time(s.issuedAt) && time(s.expiresAt) && s.issuedAt < s.expiresAt &&
    Date.parse(s.expiresAt) - Date.parse(s.issuedAt) <= MAX_LIFETIME &&
    Array.isArray(s.issuers) && s.issuers.length <= 256 && Array.isArray(approvals) &&
    approvals.length >= 2 && approvals.length <= 3, malformed);
  let previous = "";
  for (const entry of s.issuers) {
    requireTrust(record(entry) && fields(entry, [
      "keyId", "notBefore", ...(owns(entry, "retiredAt") ? ["retiredAt"] : []),
      ...(owns(entry, "revokedAt") ? ["revokedAt"] : []), "spki",
    ].join(",")) && match(entry.keyId, id) && entry.keyId > previous &&
      match(entry.spki, spki) && time(entry.notBefore) &&
      (!owns(entry, "retiredAt") || (time(entry.retiredAt) && entry.notBefore < entry.retiredAt)) &&
      (!owns(entry, "revokedAt") || (time(entry.revokedAt) && entry.revokedAt <= s.issuedAt)), malformed);
    previous = entry.keyId;
  }
  previous = "";
  for (const approval of approvals) {
    requireTrust(record(approval) && fields(approval, "keyId,signature") && match(approval.keyId, id) &&
      approval.keyId > previous && match(approval.signature, signature), malformed);
    previous = approval.keyId;
  }
  requireTrust(portableCanonical(parsed) === text, "Trust update encoding is not canonical.");
  return parsed as unknown as TrustEnvelope;
}

/** Authenticity is separate from time: an expired saved checkpoint still enforces the rollback floor. */
export async function authenticateTrust(text: string, anchor: TrustAnchor, reserved: ReadonlySet<string>): Promise<TrustSnapshot> {
  const {snapshot, approvals} = parseEnvelope(text);
  requireTrust(snapshot.channel === anchor.channel, "This trust update is for a different verifier channel.");
  const roots = Object.entries(anchor.roots);
  requireTrust(roots.length === 3, "The installed verifier trust anchors are invalid.");
  const keys = new Map(await Promise.all(roots.map(async ([keyId, key]) => {
    requireTrust(match(keyId, id) && match(key, spki) && !reserved.has(keyId) &&
      await portableDigest(key) === keyId, "The installed verifier trust anchors are invalid.");
    return [keyId, await p256(key)] as const;
  })));
  const bytes = trustSigningBytes(snapshot);
  for (const approval of approvals) {
    const key = keys.get(approval.keyId);
    requireTrust(key && await crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, key, unhex(approval.signature), bytes),
      "This trust update lacks valid approvals from the independent trust signers.");
  }
  for (const issuer of snapshot.issuers) {
    requireTrust(!keys.has(issuer.keyId) && !reserved.has(issuer.keyId) &&
      await portableDigest(issuer.spki) === issuer.keyId, "This trust update contains an invalid or reserved issuer key.");
    await p256(issuer.spki);
    Object.freeze(issuer);
  }
  Object.freeze(snapshot.issuers);
  Object.freeze(snapshot);
  authenticated.set(snapshot, portableCanonical(anchor.roots));
  return snapshot;
}

export function checkTrustAdvance(current: TrustSnapshot, next: TrustSnapshot) {
  requireTrust(authenticated.has(current) && authenticated.get(current) === authenticated.get(next) && current.channel === next.channel,
    "The trust checkpoints are not authenticated for the same channel.");
  requireTrust(next.sequence >= current.sequence, "This trust update would roll back the installed checkpoint.");
  if (next.sequence === current.sequence) {
    requireTrust(portableCanonical(next) === portableCanonical(current), "This trust update conflicts with the installed checkpoint.");
    return;
  }
  requireTrust(next.issuedAt >= current.issuedAt, "This trust update predates the installed checkpoint.");
  const byId = new Map(next.issuers.map(entry => [entry.keyId, entry]));
  for (const entry of current.issuers) {
    const later = byId.get(entry.keyId);
    requireTrust(later && later.spki === entry.spki && later.notBefore === entry.notBefore &&
      (!entry.retiredAt || entry.retiredAt === later.retiredAt) && (!entry.revokedAt || entry.revokedAt === later.revokedAt),
    "This trust update would erase issuer history or weaken an existing restriction.");
  }
}

export function trustFreshness(snapshot: TrustSnapshot, now = Date.now()): "current" | "expired" | "not-yet-valid" {
  return !Number.isFinite(now) || now < Date.parse(snapshot.issuedAt) ? "not-yet-valid" :
    now >= Date.parse(snapshot.expiresAt) ? "expired" : "current";
}

// Managed issuance is enabled only in synthetic rehearsal builds at present.
export function managedPin(snapshot: TrustSnapshot, keyId: string, now = Date.now()): PortablePin | undefined {
  requireTrust(authenticated.has(snapshot), "The issuer trust checkpoint is not authenticated.");
  const issuer = snapshot.issuers.find(item => item.keyId === keyId);
  if (!issuer) return undefined;
  requireTrust(!issuer.revokedAt, "The issuer key was revoked. No proofs signed by this key are trusted.");
  requireTrust(trustFreshness(snapshot, now) === "current",
    "The issuer trust checkpoint is expired or not yet valid. Import a current signed trust update.");
  return {spki: issuer.spki, kind: "synthetic", notBefore: issuer.notBefore, retiredAt: issuer.retiredAt};
}
