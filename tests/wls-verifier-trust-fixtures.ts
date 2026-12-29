import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { portableCanonical, type PortableProof } from "../shared/wls-portable-proof";
import { trustSigningBytes, type TrustEnvelope, type TrustSnapshot } from "../shared/wls-verifier-trust";
import { portableKeyId, sealPortableProof } from "../server/wls-portable-issuer";

function disposableKey() {
  const {publicKey, privateKey} = generateKeyPairSync("ec", {namedCurve: "prime256v1"});
  const spki = publicKey.export({format: "der", type: "spki"}).toString("hex");
  return {keyId: portableKeyId(spki), spki, privateKey};
}

export function signTrustFixture(snapshot: TrustSnapshot, approvers: {keyId: string; privateKey: KeyObject}[]): TrustEnvelope {
  const bytes = trustSigningBytes(snapshot);
  const approvals = approvers.map(({keyId, privateKey}) => ({keyId,
    signature: sign("sha256", bytes, {key: privateKey, dsaEncoding: "ieee-p1363"}).toString("hex"),
  })).sort((a, b) => a.keyId < b.keyId ? -1 : 1);
  return {snapshot, approvals};
}

export function verifierTrustFixtures(now = Date.now()) {
  const roots = [disposableKey(), disposableKey(), disposableKey()];
  const anchor = {channel: "rehearsal", roots: Object.fromEntries(roots.map(r => [r.keyId, r.spki]))};
  const a = disposableKey(), b = disposableKey();
  const hour = 3_600_000;
  const time = (offset: number) => new Date(now + offset * hour).toISOString();
  const old = {keyId: a.keyId, spki: a.spki, notBefore: time(-96)};
  const replacement = {keyId: b.keyId, spki: b.spki, notBefore: time(-1)};
  const retired = {...old, retiredAt: time(-1)};
  const revoked = {...retired, revokedAt: time(-0.25)};
  const ordered = (...keys: TrustSnapshot["issuers"]) => keys.sort((a, b) => a.keyId < b.keyId ? -1 : 1);
  const initial: TrustSnapshot = {version: 1, channel: anchor.channel, sequence: 1, issuedAt: time(-72), expiresAt: time(96), issuers: [old]};
  const rotated: TrustSnapshot = {...initial, sequence: 2, issuedAt: time(-2), expiresAt: time(101), issuers: ordered(retired, replacement)};
  const compromised: TrustSnapshot = {...rotated, sequence: 3, issuedAt: time(-0.25), expiresAt: time(102), issuers: ordered(revoked, replacement)};
  const text = (s: TrustSnapshot, signers = roots.slice(0, 2)) => portableCanonical(signTrustFixture(s, signers));

  function proof(kind: "build" | "file", key: ReturnType<typeof disposableKey>, issuedAt: string) {
    const {signature, ...sample} = JSON.parse(readFileSync(`artifacts/wls-verifier/src/samples/${kind}.wlsproof`, "utf8")) as PortableProof;
    if (sample.kind === "build") sample.claim.recordedAt = issuedAt;
    return sealPortableProof({...sample, issuedAt, keyId: key.keyId}, key.privateKey);
  }
  const savedProofs = {
    "old-build": proof("build", a, time(-3)), "old-file": proof("file", a, time(-3)),
    "at-cutoff": proof("build", a, time(-1)),
    "new-build": proof("build", b, time(-0.5)), "new-file": proof("file", b, time(-0.5)),
  };
  return {anchor, roots, issuer: a, initial, rotated, compromised, savedProofs, text, time, now};
}
