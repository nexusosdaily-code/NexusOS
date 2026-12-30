import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  createPeerGate, makePeerProof, publicKeyPin, releaseBytes, sha256, verifyRelease,
  type ReleaseManifest,
} from "./private-client-trust";

// Ephemeral synthetic keys only. No secrets, filesystem writes, network or app imports.
const founder = generateKeyPairSync("ed25519");
const reviewer = generateKeyPairSync("ed25519");
const peer = generateKeyPairSync("ed25519");
const operator = generateKeyPairSync("ed25519");
const now = 1_800_000_000_000;
const artifact = Buffer.from("synthetic offline client archive; never executed");
const manifest: ReleaseManifest = {
  schema: 1, release: "synthetic-2", sequence: 2, sourceCommit: "a".repeat(40),
  artifactSha256: sha256(artifact), notBefore: now - 1_000, expiresAt: now + 60_000,
};
const bytes = releaseBytes(manifest);
const pkg = {
  artifact, manifest,
  founderSignature: sign(null, bytes, founder.privateKey).toString("hex"),
  reviewerSignature: sign(null, bytes, reviewer.privateKey).toString("hex"),
};
const policy = {
  founderKey: founder.publicKey, reviewerKey: reviewer.publicKey,
  pinnedManifestSha256: sha256(bytes), minimumSequence: 2,
};
assert.equal(verifyRelease(pkg, policy, now), true);
assert.throws(() => verifyRelease({ ...pkg, artifact: Buffer.from("operator-modified client") }, policy, now), /bytes changed/);
assert.throws(() => verifyRelease({ ...pkg, reviewerSignature: sign(null, bytes, operator.privateKey).toString("hex") }, policy, now), /approvals/);

const context = { purpose: "private-call" as const, sessionId: "synthetic-session", verifierId: "alice", peerId: "bob", nonce: "b".repeat(64), role: "answer" as const };
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
const proof = makePeerProof(context, sdp, now + 60_000, peer.privateKey);
const gate = () => createPeerGate(context, publicKeyPin(peer.publicKey));
assert.throws(() => gate()(makePeerProof(context, sdp, now + 60_000, operator.privateKey), sdp, now), /substitution/);
assert.throws(() => gate()(proof, sdp.replace(/AB/g, "CD"), now), /description changed/);
assert.throws(() => createPeerGate({ ...context, nonce: "c".repeat(64) }, publicKeyPin(peer.publicKey))(proof, sdp, now), /challenge/);
const acceptOnce = gate();
assert.equal(acceptOnce(proof, sdp, now), true);
assert.throws(() => acceptOnce(proof, sdp, now), /consumed/);
console.log("SYNTHETIC ONLY: approved bytes accepted; modified client, forged update approval, substituted peer key, changed SDP and replay refused.");
console.log("No live integration or independently controlled release infrastructure is established.");
