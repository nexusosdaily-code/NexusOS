/**
 * OFFLINE SYNTHETIC PROTOTYPE ONLY. Not imported by the application.
 * The verifier, policy, clock and peer pins must come from outside operator control.
 * Verifying a hash with code/pins supplied by the same website establishes no trust.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

export const sha256 = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");

export function publicKeyPin(key: KeyObject): string {
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") {
    throw new Error("An Ed25519 public key is required");
  }
  return sha256(key.export({ type: "spki", format: "der" }));
}

function requireHash(value: string) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Invalid SHA-256");
}
function requireText(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) {
    throw new Error("Invalid binding identifier");
  }
}
function requireTime(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid time");
}
function validSignature(bytes: Buffer, signature: string, key: KeyObject): boolean {
  publicKeyPin(key);
  if (typeof signature !== "string" || !/^[a-f0-9]{128}$/.test(signature)) return false;
  return verify(null, bytes, key, Buffer.from(signature, "hex"));
}
function signedBytes(domain: string, fields: unknown[]) {
  return Buffer.from(JSON.stringify([domain, ...fields]), "utf8");
}

export type ReleaseManifest = {
  schema: 1;
  release: string;
  sequence: number;
  sourceCommit: string;
  artifactSha256: string;
  notBefore: number;
  expiresAt: number;
};

export function releaseBytes(manifest: ReleaseManifest): Buffer {
  if (manifest.schema !== 1 || !Number.isSafeInteger(manifest.sequence) || manifest.sequence < 1) {
    throw new Error("Invalid release version");
  }
  requireText(manifest.release);
  if (!/^[a-f0-9]{40}$/.test(manifest.sourceCommit)) throw new Error("Invalid source commit");
  requireHash(manifest.artifactSha256);
  requireTime(manifest.notBefore); requireTime(manifest.expiresAt);
  if (manifest.notBefore >= manifest.expiresAt) throw new Error("Invalid release lifetime");
  // Fixed-order, domain-separated fields; object insertion order is irrelevant.
  return signedBytes("wnsp-offline-release-demo-v1", [
    manifest.schema, manifest.release, manifest.sequence, manifest.sourceCommit,
    manifest.artifactSha256, manifest.notBefore, manifest.expiresAt,
  ]);
}

export type ReleasePackage = {
  manifest: ReleaseManifest;
  artifact: Uint8Array;
  founderSignature: string;
  reviewerSignature: string;
};
export type ReleasePolicy = {
  founderKey: KeyObject;
  reviewerKey: KeyObject;
  pinnedManifestSha256: string;
  minimumSequence: number;
};

/** Check bytes BEFORE execution. Does not install, fetch, evaluate or approve updates. */
export function verifyRelease(pkg: ReleasePackage, policy: ReleasePolicy, now: number): true {
  requireTime(now);
  requireHash(policy.pinnedManifestSha256);
  if (!Number.isSafeInteger(policy.minimumSequence) || policy.minimumSequence < 1) {
    throw new Error("Invalid local rollback floor");
  }
  if (publicKeyPin(policy.founderKey) === publicKeyPin(policy.reviewerKey)) {
    throw new Error("Independent reviewer must use a distinct key");
  }
  const bytes = releaseBytes(pkg.manifest);
  if (sha256(bytes) !== policy.pinnedManifestSha256) throw new Error("Release not locally pinned");
  if (pkg.manifest.sequence < policy.minimumSequence) throw new Error("Release rollback refused");
  if (now < pkg.manifest.notBefore || now >= pkg.manifest.expiresAt) throw new Error("Release not current");
  if (sha256(pkg.artifact) !== pkg.manifest.artifactSha256) throw new Error("Client bytes changed");
  if (!validSignature(bytes, pkg.founderSignature, policy.founderKey) ||
      !validSignature(bytes, pkg.reviewerSignature, policy.reviewerKey)) {
    throw new Error("Both release approvals are required");
  }
  return true;
}

export type SessionContext = {
  purpose: "file" | "private-call" | "broadcast";
  sessionId: string;
  verifierId: string;
  peerId: string;
  nonce: string;
  role: "offer" | "answer";
};
type PeerBinding = SessionContext & {
  schema: 1;
  descriptionSha256: string;
  dtlsFingerprint: string;
  expiresAt: number;
};
export type PeerProof = {
  binding: PeerBinding;
  publicKeyDerHex: string;
  signature: string;
};

/** Bounded demo SDP profile, not a production WebRTC SDP parser. */
export function dtlsFingerprint(description: string): string {
  if (typeof description !== "string" || Buffer.byteLength(description) > 65_536) {
    throw new Error("Invalid session description");
  }
  const lines = description.split(/\r?\n/).filter(line => line.startsWith("a=fingerprint:"));
  if (!lines.length || lines.length > 16) throw new Error("Missing or excessive fingerprints");
  const fingerprints = lines.map(line => {
    const match = /^a=fingerprint:sha-256 ((?:[a-fA-F0-9]{2}:){31}[a-fA-F0-9]{2})$/.exec(line);
    if (!match) throw new Error("Unsupported fingerprint");
    return match[1].split(":").join("").toLowerCase();
  });
  if (new Set(fingerprints).size !== 1) throw new Error("Conflicting fingerprints");
  return fingerprints[0];
}

function bindingBytes(binding: PeerBinding): Buffer {
  if (binding.schema !== 1 || !["offer", "answer"].includes(binding.role)) throw new Error("Invalid peer binding");
  if (!["file", "private-call", "broadcast"].includes(binding.purpose)) throw new Error("Invalid session purpose");
  for (const id of [binding.sessionId, binding.verifierId, binding.peerId]) requireText(id);
  requireHash(binding.nonce); requireHash(binding.descriptionSha256); requireHash(binding.dtlsFingerprint);
  requireTime(binding.expiresAt);
  return signedBytes("wnsp-offline-peer-demo-v1", [
    binding.schema, binding.purpose, binding.sessionId, binding.verifierId, binding.peerId, binding.nonce,
    binding.role, binding.descriptionSha256, binding.dtlsFingerprint, binding.expiresAt,
  ]);
}

/** Only synthetic callers generate keys here; no application key custody changes. */
export function makePeerProof(
  context: SessionContext, description: string, expiresAt: number, privateKey: KeyObject,
): PeerProof {
  const binding: PeerBinding = {
    ...context, schema: 1, descriptionSha256: sha256(description),
    dtlsFingerprint: dtlsFingerprint(description), expiresAt,
  };
  return {
    binding,
    publicKeyDerHex: createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("hex"),
    signature: sign(null, bindingBytes(binding), privateKey).toString("hex"),
  };
}

/**
 * One-use local challenge. The peer pin must have been compared via an already
 * known independent channel, never TOFU or this website's account/key lookup.
 * Real integration must gate setRemoteDescription AND all private payload/capture.
 */
export function createPeerGate(expected: SessionContext, independentlyVerifiedPeerPin: string) {
  requireHash(independentlyVerifiedPeerPin);
  for (const id of [expected.sessionId, expected.verifierId, expected.peerId]) requireText(id);
  requireHash(expected.nonce);
  if (!["offer", "answer"].includes(expected.role)) throw new Error("Invalid expected role");
  if (!["file", "private-call", "broadcast"].includes(expected.purpose)) throw new Error("Invalid expected purpose");
  const context = { ...expected };
  let consumed = false;
  return (proof: PeerProof, receivedDescription: string, now: number): true => {
    if (consumed) throw new Error("Challenge already consumed");
    requireTime(now);
    if (typeof proof.publicKeyDerHex !== "string" || !/^[a-f0-9]{88}$/.test(proof.publicKeyDerHex)) {
      throw new Error("Invalid peer key encoding");
    }
    const key = createPublicKey({ key: Buffer.from(proof.publicKeyDerHex, "hex"), format: "der", type: "spki" });
    if (publicKeyPin(key) !== independentlyVerifiedPeerPin) throw new Error("Peer key substitution refused");
    const binding = proof.binding;
    const bytes = bindingBytes(binding);
    if (Object.entries(context).some(([name, value]) => binding[name as keyof SessionContext] !== value)) {
      throw new Error("Wrong peer, session, role or challenge");
    }
    // Explicit bounded validity; a replay into another local challenge still fails.
    if (binding.expiresAt <= now || binding.expiresAt - now > 300_000) throw new Error("Peer proof not current");
    if (sha256(receivedDescription) !== binding.descriptionSha256 ||
        dtlsFingerprint(receivedDescription) !== binding.dtlsFingerprint) {
      throw new Error("Signaling description changed");
    }
    if (!validSignature(bytes, proof.signature, key)) throw new Error("Invalid peer signature");
    consumed = true;
    return true;
  };
}
