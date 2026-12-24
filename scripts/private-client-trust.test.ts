import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createPeerGate, dtlsFingerprint, makePeerProof, publicKeyPin, releaseBytes, sha256, verifyRelease,
  type ReleaseManifest, type SessionContext,
} from "./private-client-trust";

const now = 1_800_000_000_000;
const founder = generateKeyPairSync("ed25519");
const reviewer = generateKeyPairSync("ed25519");
const peer = generateKeyPairSync("ed25519");
const operator = generateKeyPairSync("ed25519");
const signature = (bytes: Buffer, key = founder.privateKey) => sign(null, bytes, key).toString("hex");

function releaseFixture(sequence = 2) {
  const artifact = Buffer.from("synthetic client: never evaluate this archive");
  const manifest: ReleaseManifest = {
    schema: 1, release: `synthetic-${sequence}`, sequence, sourceCommit: "a".repeat(40),
    artifactSha256: sha256(artifact), notBefore: now - 1_000, expiresAt: now + 60_000,
  };
  const bytes = releaseBytes(manifest);
  return {
    pkg: { artifact, manifest, founderSignature: signature(bytes), reviewerSignature: signature(bytes, reviewer.privateKey) },
    policy: { founderKey: founder.publicKey, reviewerKey: reviewer.publicKey, pinnedManifestSha256: sha256(bytes), minimumSequence: 2 },
  };
}

describe("offline synthetic client-release verification", () => {
  it("accepts only exact pinned bytes with both approvals; never executes them", () => {
    const { pkg, policy } = releaseFixture();
    expect(verifyRelease(pkg, policy, now)).toBe(true);
  });
  it("refuses operator-modified bytes before any execution or delivery callback", () => {
    const { pkg, policy } = releaseFixture();
    const execute = vi.fn();
    expect(() => {
      verifyRelease({ ...pkg, artifact: Buffer.from("exfiltrate plaintext") }, policy, now);
      execute();
    }).toThrow("Client bytes changed");
    expect(execute).not.toHaveBeenCalled();
  });
  it("refuses rehashed modified client even when the founder signs it", () => {
    const { pkg, policy } = releaseFixture();
    const artifact = Buffer.from("modified synthetic bytes");
    const manifest = { ...pkg.manifest, artifactSha256: sha256(artifact) };
    const bytes = releaseBytes(manifest);
    const changed = { ...pkg, artifact, manifest, founderSignature: signature(bytes) };
    expect(() => verifyRelease(changed, policy, now)).toThrow("not locally pinned");
    // Even if a local pin is advanced prematurely, old reviewer approval is invalid.
    expect(() => verifyRelease(changed, { ...policy, pinnedManifestSha256: sha256(bytes) }, now)).toThrow("Both release approvals");
  });
  it.each(["founderSignature", "reviewerSignature"] as const)("requires %s from its fixed trust anchor", field => {
    const { pkg, policy } = releaseFixture();
    for (const forged of ["", "00".repeat(64), signature(releaseBytes(pkg.manifest), operator.privateKey)]) {
      expect(() => verifyRelease({ ...pkg, [field]: forged }, policy, now)).toThrow("Both release approvals");
    }
  });
  it("rejects a founder signature reused as the reviewer signature and duplicate anchors", () => {
    const { pkg, policy } = releaseFixture();
    expect(() => verifyRelease({ ...pkg, reviewerSignature: pkg.founderSignature }, policy, now)).toThrow("approvals");
    expect(() => verifyRelease(pkg, { ...policy, reviewerKey: founder.publicKey }, now)).toThrow("distinct key");
  });
  it("rejects unapproved new updates, then accepts a separately locally pinned update", () => {
    const old = releaseFixture();
    const next = releaseFixture(3);
    expect(() => verifyRelease(next.pkg, old.policy, now)).toThrow("not locally pinned");
    expect(verifyRelease(next.pkg, next.policy, now)).toBe(true);
  });
  it("refuses a validly signed older release, including one accidentally repinned", () => {
    const older = releaseFixture(1);
    expect(() => verifyRelease(older.pkg, releaseFixture().policy, now)).toThrow("not locally pinned");
    expect(() => verifyRelease(older.pkg, older.policy, now)).toThrow("rollback");
  });
  it.each([now - 1_001, now + 60_000])("refuses unavailable/expired releases at %i", time => {
    const { pkg, policy } = releaseFixture();
    expect(() => verifyRelease(pkg, policy, time)).toThrow("not current");
  });
  it("binds source revision and uses fixed field order", () => {
    const { pkg, policy } = releaseFixture();
    const reversed = Object.fromEntries(Object.entries(pkg.manifest).reverse()) as ReleaseManifest;
    expect(releaseBytes(reversed)).toEqual(releaseBytes(pkg.manifest));
    expect(() => verifyRelease({ ...pkg, manifest: { ...pkg.manifest, sourceCommit: "b".repeat(40) } }, policy, now)).toThrow("not locally pinned");
  });
  it.each([
    { schema: 2 }, { sequence: 0 }, { sequence: 2.5 }, { artifactSha256: "not-a-hash" },
    { release: "../client" }, { sourceCommit: "main" }, { notBefore: NaN }, { expiresAt: now - 2_000 },
  ])("rejects malformed manifest %j", patch => {
    expect(() => releaseBytes({ ...releaseFixture().pkg.manifest, ...patch } as ReleaseManifest)).toThrow();
  });
  it("rejects invalid local policies and clock rather than falling back", () => {
    const { pkg, policy } = releaseFixture();
    expect(() => verifyRelease(pkg, { ...policy, minimumSequence: NaN }, now)).toThrow();
    expect(() => verifyRelease(pkg, { ...policy, pinnedManifestSha256: "" }, now)).toThrow();
    expect(() => verifyRelease(pkg, policy, NaN)).toThrow();
    expect(() => publicKeyPin(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey)).toThrow("Ed25519");
  });
  it("exposes the boundary: replacing the verifier's trusted policy defeats this model", () => {
    const { pkg } = releaseFixture();
    const attackerReviewer = generateKeyPairSync("ed25519");
    const bytes = releaseBytes(pkg.manifest);
    expect(verifyRelease({
      ...pkg, founderSignature: signature(bytes, operator.privateKey),
      reviewerSignature: signature(bytes, attackerReviewer.privateKey),
    }, {
      founderKey: operator.publicKey, reviewerKey: attackerReviewer.publicKey,
      pinnedManifestSha256: sha256(bytes), minimumSequence: 2,
    }, now)).toBe(true);
    // Thus a same-origin verifier/policy, or merely distinct keys, is not independence.
  });
});

const description = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
const context: SessionContext = {
  purpose: "private-call", sessionId: "synthetic-session", verifierId: "alice", peerId: "bob",
  nonce: "b".repeat(64), role: "answer",
};
const proof = () => makePeerProof(context, description, now + 60_000, peer.privateKey);
const gate = (expected = context) => createPeerGate(expected, publicKeyPin(peer.publicKey));

describe("independent peer-pin and session binding (synthetic only)", () => {
  it.each(["file", "private-call", "broadcast"] as const)("accepts verified %s descriptions once", purpose => {
    const expected = { ...context, purpose };
    const accept = gate(expected);
    const signed = makePeerProof(expected, description, now + 60_000, peer.privateKey);
    expect(accept(signed, description, now)).toBe(true);
    expect(() => accept(signed, description, now)).toThrow("consumed");
  });
  it("blocks operator-signed key replacement before synthetic payload delivery", () => {
    const deliver = vi.fn();
    const forged = makePeerProof(context, description, now + 60_000, operator.privateKey);
    expect(() => { gate()(forged, description, now); deliver("synthetic private content"); }).toThrow("substitution");
    expect(deliver).not.toHaveBeenCalled();
  });
  it("refuses a copied peer public key with an operator signature", () => {
    const forged = proof();
    forged.signature = "00".repeat(64);
    expect(() => gate()(forged, description, now)).toThrow("signature");
  });
  it.each([
    { sessionId: "other-session" }, { verifierId: "mallory" }, { peerId: "mallory" },
    { nonce: "c".repeat(64) }, { role: "offer" as const }, { purpose: "file" as const },
  ])("rejects replay into a different local context %j", patch => {
    expect(() => gate({ ...context, ...patch })(proof(), description, now)).toThrow("Wrong peer, session, role or challenge");
  });
  it.each([
    description.replace(/AB/g, "CD"),
    description + "a=sendonly\r\n",
  ])("refuses replaced fingerprint or altered SDP", changed => {
    expect(() => gate()(proof(), changed, now)).toThrow("description changed");
  });
  it("rejects tampered signed claims even when changed to the locally expected context", () => {
    const tampered = proof();
    tampered.binding.nonce = "c".repeat(64);
    expect(() => gate({ ...context, nonce: "c".repeat(64) })(tampered, description, now)).toThrow("signature");
  });
  it.each([now, now - 1, now + 300_001])("rejects expired or overlong peer proof %i", expiry => {
    const signed = makePeerProof(context, description, expiry, peer.privateKey);
    expect(() => gate()(signed, description, now)).toThrow("not current");
  });
  it("rejects malformed keys, missing pins and malformed signatures", () => {
    expect(() => createPeerGate(context, "")).toThrow();
    expect(() => gate()({ ...proof(), publicKeyDerHex: "00" }, description, now)).toThrow();
    expect(() => gate()({ ...proof(), signature: "" }, description, now)).toThrow("signature");
  });
  it.each([
    "v=0\r\n", description.replace("sha-256", "sha-1"),
    description + description.replace(/AB/g, "CD"), "a".repeat(65_537),
  ])("rejects missing, unsupported, conflicting or oversized fingerprints", invalid => {
    expect(() => dtlsFingerprint(invalid)).toThrow();
  });
  it("normalises fingerprint hex and permits repeated identical fingerprints", () => {
    expect(dtlsFingerprint(description + description.toLowerCase())).toBe("ab".repeat(32));
  });
});
