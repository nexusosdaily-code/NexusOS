import { describe, it, expect } from "vitest";
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { portableCanonical, verifyPortableProof, type PortablePins } from "@shared/wls-portable-proof";
import {
  CONTRACT_PUBLIC_PROFILE, CONTRACT_SCHEME, checkContractBlockLink, contractBlockHash, contractBlockLink, contractContentHash,
  contractPrivateCommitment, contractRecordCommitment, contractSignatureMessage, contractSignerKeyId, verifyAnyPortableProof,
  verifyContractEvidence, verifyContractProof, verifyContractSignedRecord,
  type ContractBlock, type ContractEvidence, type ContractPublicRecord, type ContractSignedRecord,
} from "@shared/wls-contract-signature";
import { compareObservation, observationSubject } from "@shared/receipt-observation";
import { deriveLiveIssuerKey, liveContractIssuer, portableKeyId, sealPortableProof, type LiveIssuerPins } from "./wls-portable-issuer";
import { configuredLatticeSecret, latticeSignerStrict, LatticeSecretUnavailable } from "./lattice-identity";
import { contractSignatureService, sealContractProof } from "./wls-contract-signatures";
import { checkLegacyWnspSignature, legacyWnspSignature } from "../../nexusos/src/lib/legacy-wnsp-sig";

const SECRET = "test-contract-secret-0123456789";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
const keyId = portableKeyId(spki);
const pins: PortablePins = { [keyId]: { spki, kind: "pilot", notBefore: "2026-01-01T00:00:00.000Z" } };
const issuer = { keyId, pin: pins[keyId], seal: (p: any) => sealPortableProof(p, privateKey) } as any;
const at = Date.now() + 60_000;

const keys = new Map<string, ReturnType<typeof latticeSignerStrict>>();
function signerFor(userId: string) {
  if (!keys.has(userId)) keys.set(userId, latticeSignerStrict(userId, 540.25, SECRET));
  return keys.get(userId)!;
}
async function signAs(userId: string, content: string, receiptId = randomUUID(), signedAt = "2026-11-29T10:00:00.000Z") {
  const key = signerFor(userId);
  const contentHash = await contractContentHash(content), signerKeyId = await contractSignerKeyId(key.publicKey);
  const signed: ContractSignedRecord = { version: 1, receiptId, contentHash, signedAt, scheme: CONTRACT_SCHEME,
    custody: "operator_custodial", signerKeyId, publicKey: key.publicKey,
    signature: key.sign(contractSignatureMessage({ receiptId, signerKeyId, contentHash, signedAt })) };
  const opening = randomBytes(32).toString("hex");
  const record: ContractPublicRecord = { version: 1, profile: CONTRACT_PUBLIC_PROFILE, receiptId, contentHash, signedAt,
    scheme: CONTRACT_SCHEME, privateCommitment: await contractPrivateCommitment(opening, signed) };
  const unsigned = { version: 1 as const, number: 17, receiptId, previousHash: "0".repeat(64), commitment: await contractRecordCommitment(record) };
  const block: ContractBlock = { ...unsigned, hash: await contractBlockHash(unsigned) };
  const evidence: ContractEvidence = { version: 1, kind: "wls_contract", record, block };
  return { signed, record, opening, block, evidence };
}

describe("contract signatures: forgery resistance", () => {
  it("accepts the genuine account signature", async () => {
    const { signed } = await signAs("user-a", "Terms v1");
    await expect(verifyContractSignedRecord(signed)).resolves.toBeTruthy();
  });
  it("rejects changed content", async () => {
    const { signed } = await signAs("user-a", "Terms v1");
    const changed = { ...signed, contentHash: await contractContentHash("Terms v2") };
    await expect(verifyContractSignedRecord(changed)).rejects.toThrow(/does not match this contract/);
  });
  it("rejects a signature presented under a different account's key", async () => {
    const { signed } = await signAs("user-a", "Terms v1");
    const other = signerFor("user-b").publicKey;
    // Swapping in another key with its own fingerprint still fails the lattice check.
    const swapped = { ...signed, publicKey: other, signerKeyId: await contractSignerKeyId(other) };
    await expect(verifyContractSignedRecord(swapped)).rejects.toThrow(/ML-DSA-65/);
    // Claiming another fingerprint for the same key is caught before signature checking.
    await expect(verifyContractSignedRecord({ ...signed, signerKeyId: "f".repeat(64) })).rejects.toThrow(/fingerprint/);
  });
  it("derives a different key per account and refuses a different account's signature over identical text", async () => {
    const a = await signAs("user-a", "Same text"), b = await signAs("user-b", "Same text");
    expect(a.signed.publicKey).not.toBe(b.signed.publicKey);
    const mixed = { ...a.signed, signature: b.signed.signature };
    await expect(verifyContractSignedRecord(mixed)).rejects.toThrow(/ML-DSA-65/);
  });
  it("rejects a replayed signature under a new receipt or time", async () => {
    const { signed } = await signAs("user-a", "Terms v1");
    await expect(verifyContractSignedRecord({ ...signed, receiptId: randomUUID() })).rejects.toThrow(/ML-DSA-65/);
    await expect(verifyContractSignedRecord({ ...signed, signedAt: "2026-11-30T10:00:00.000Z" })).rejects.toThrow(/ML-DSA-65/);
  });
});

describe("contract signatures: fail closed without the signing secret", () => {
  it("never signs with a missing, short or fallback secret", () => {
    expect(configuredLatticeSecret({})).toBeNull();
    expect(configuredLatticeSecret({ SESSION_SECRET: "short" })).toBeNull();
    // The retired variable is never read again.
    expect(configuredLatticeSecret({ WNSP_LATTICE_SECRET: SECRET })).toBeNull();
    const root = "synthetic-session-root-for-tests-only-0123456789";
    const derived = configuredLatticeSecret({ SESSION_SECRET: root });
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain(root);
    expect(configuredLatticeSecret({ SESSION_SECRET: root, WNSP_LATTICE_SECRET: SECRET })).toBe(derived);
    expect(() => latticeSignerStrict("user-a", 540, null)).toThrow(LatticeSecretUnavailable);
  });
  it("refuses before touching the database", async () => {
    let connected = false;
    const service = contractSignatureService({ connect: async () => { connected = true; throw new Error("must not connect"); } } as any,
      { secret: () => null });
    await expect(service.sign({ id: "user-a", spectralNm: 540 }, { requestId: randomUUID(), content: "x" }))
      .rejects.toBeInstanceOf(LatticeSecretUnavailable);
    expect(connected).toBe(false);
  });
});

describe("contract signatures: offline WLS Verifier round trip", () => {
  it("verifies the .wlsproof and opens its block link without a network", async () => {
    const { signed, record, opening, block, evidence } = await signAs("user-a", "Offline terms");
    await verifyContractEvidence(evidence);
    const proof = await sealContractProof(issuer, record, signed);
    const view = await verifyAnyPortableProof(proof, pins, at);
    expect(view.kind).toBe("contract");
    if (view.kind !== "contract") throw new Error("unreachable");
    expect(view.contractSigned.signerKeyId).toBe(signed.signerKeyId);
    expect(view.contractRecord.contentHash).toBe(await contractContentHash("Offline terms"));
    const link = portableCanonical(contractBlockLink(block, opening));
    await expect(checkContractBlockLink(link, view.contractClaim, { record: view.contractRecord, signed: view.contractSigned }))
      .resolves.toMatchObject({ number: 17, hash: block.hash, linkage: "opened" });
  });
  it("rejects tampered proofs, wrong openings and foreign links", async () => {
    const a = await signAs("user-a", "Offline terms"), b = await signAs("user-a", "Other terms");
    const proof = JSON.parse(await sealContractProof(issuer, a.record, a.signed));
    proof.payload.record.contentHash = b.record.contentHash;
    await expect(verifyContractProof(portableCanonical(proof), pins, at)).rejects.toThrow();
    const view = await verifyContractProof(await sealContractProof(issuer, a.record, a.signed), pins, at);
    const payload = { record: view.contractRecord, signed: view.contractSigned };
    await expect(checkContractBlockLink(portableCanonical(contractBlockLink(a.block, "e".repeat(64))), view.contractClaim, payload))
      .rejects.toThrow(/signer and signature/);
    await expect(checkContractBlockLink(portableCanonical(contractBlockLink(b.block, b.opening)), view.contractClaim, payload))
      .rejects.toThrow(/different contract/);
    const moved = { ...a.block, number: 18 };
    await expect(checkContractBlockLink(portableCanonical(contractBlockLink(moved, a.opening)), view.contractClaim, payload))
      .rejects.toThrow(/block hash/);
    await expect(verifyContractProof(await sealContractProof(issuer, a.record, a.signed), {}, at)).rejects.toThrow(/not trusted/);
  });
  it("keeps every existing proof format on the unchanged verifier", async () => {
    const { signed, record } = await signAs("user-a", "x");
    const proof = await sealContractProof(issuer, record, signed);
    // The pinned portable verifier does not learn the new kind; the dispatcher routes it.
    await expect(verifyPortableProof(proof, pins, at)).rejects.toThrow();
    const other = JSON.parse(proof); other.kind = "file";
    await expect(verifyAnyPortableProof(portableCanonical(other), pins, at)).rejects.toThrow();
  });
});

describe("contract signatures: Explorer record privacy and comparison", () => {
  it("publishes only the receipt, fingerprint, time and blinded commitment", async () => {
    const { evidence, signed } = await signAs("user-secret-account", "Private clause: account 42");
    const text = JSON.stringify(evidence);
    expect(Object.keys(evidence.record).sort()).toEqual(["contentHash", "privateCommitment", "profile", "receiptId", "scheme", "signedAt", "version"]);
    for (const leak of ["user-secret-account", "Private clause", signed.publicKey, signed.signerKeyId, signed.signature.slice(0, 64)])
      expect(text).not.toContain(leak);
  });
  it("compares a proof and block link with the Explorer observation", async () => {
    const { signed, record, opening, block, evidence } = await signAs("user-a", "Compared terms");
    const proof = await sealContractProof(issuer, record, signed);
    expect(observationSubject(proof)).toMatchObject({ kind: "wls_contract", receiptId: record.receiptId, source: "proof" });
    expect((await compareObservation(proof, JSON.stringify(evidence))).status).toBe("matched");
    expect((await compareObservation(portableCanonical(contractBlockLink(block, opening)), JSON.stringify(evidence))).status).toBe("matched");
    const other = await signAs("user-a", "Different terms", record.receiptId);
    expect((await compareObservation(proof, JSON.stringify(other.evidence))).status).not.toBe("matched");
  });
});

describe("legacy WNSP-SIG-v1 strings", () => {
  it("still checks old strings, and anyone can reproduce one from public data", async () => {
    const legacy = await legacyWnspSignature("alice", "Old contract");
    expect(legacy.startsWith("WNSP-SIG-v1::alice::")).toBe(true);
    expect((await checkLegacyWnspSignature("alice", legacy, "Old contract")).consistent).toBe(true);
    expect((await checkLegacyWnspSignature("alice", legacy, "Changed contract")).consistent).toBe(false);
    // Reproducible without any secret: this is why the format proves no identity.
    expect(await legacyWnspSignature("alice", "Old contract")).toBe(legacy);
  });
});

describe("contract signatures: live issuer held as a pinned secret", () => {
  const seed = "3f9a0c7be41d86a25f0e9b13c7d42a68e5b1f03c9d7a46e2b80f5c1d3a97e64b";
  const { spki: liveSpki } = deriveLiveIssuerKey(seed);
  const liveId = portableKeyId(liveSpki);
  const notBefore = "2026-06-01T00:00:00.000Z";
  const pinned: LiveIssuerPins = { version: 1, issuers: { [liveId]: { spki: liveSpki, notBefore } } };
  const prod = { REPLIT_DEPLOYMENT: "1", WLS_LIVE_ISSUER_SEED: seed };
  const now = Date.parse("2026-11-30T00:00:00.000Z");

  it("derives a stable P-256 key and refuses malformed seeds", () => {
    expect(deriveLiveIssuerKey(seed).spki).toBe(liveSpki);
    expect(liveSpki).toMatch(/^3059301306072a8648ce3d020106082a8648ce3d03010703420004[0-9a-f]{128}$/);
    expect(deriveLiveIssuerKey(seed.replace("3f", "4e")).spki).not.toBe(liveSpki);
    for (const bad of ["", "ab", seed.slice(1), "ab".repeat(40), seed + " ", "0123456789abcdef".repeat(3)]) expect(() => deriveLiveIssuerKey(bad)).toThrow();
  });
  it("issues only on the published deployment with a pinned, unrestricted key", () => {
    expect(liveContractIssuer(prod, pinned, now)?.keyId).toBe(liveId);
    expect(liveContractIssuer({ ...prod, REPLIT_DEPLOYMENT: undefined }, pinned, now)).toBeUndefined();
    expect(liveContractIssuer({ REPLIT_DEPLOYMENT: "1" }, pinned, now)).toBeUndefined();
    expect(liveContractIssuer(prod, { version: 1, issuers: {} }, now)).toBeUndefined();
    expect(liveContractIssuer({ ...prod, WLS_LIVE_ISSUER_SEED: seed.replace("3f", "4e") }, pinned, now)).toBeUndefined();
    expect(liveContractIssuer({ ...prod, WLS_LIVE_ISSUER_SEED: "not-hex" }, pinned, now)).toBeUndefined();
    const entry = pinned.issuers[liveId];
    expect(liveContractIssuer(prod, { version: 1, issuers: { [liveId]: { ...entry, revoked: true } } }, now)).toBeUndefined();
    expect(liveContractIssuer(prod, { version: 1, issuers: { [liveId]: { ...entry, retiredAt: "2026-07-01T00:00:00.000Z" } } }, now)).toBeUndefined();
    expect(liveContractIssuer(prod, { version: 1, issuers: { [liveId]: { ...entry, spki: spki } } }, now)).toBeUndefined();
    expect(liveContractIssuer(prod, pinned, Date.parse(notBefore) - 1)).toBeUndefined();
  });
  it("produces contract proofs the verifier accepts only with the released pin", async () => {
    const live = liveContractIssuer(prod, pinned, now)!;
    const { signed, record } = await signAs("user-a", "Live terms");
    const proof = await sealContractProof(live, record, signed);
    const releasePins: PortablePins = { [liveId]: { spki: liveSpki, kind: "pilot", notBefore } };
    await expect(verifyAnyPortableProof(proof, releasePins, Date.now() + 60_000)).resolves.toMatchObject({ kind: "contract" });
    await expect(verifyAnyPortableProof(proof, pins, Date.now() + 60_000)).rejects.toThrow(/not trusted/);
    await expect(verifyAnyPortableProof(proof, { [liveId]: { ...releasePins[liveId], revoked: true } }, Date.now() + 60_000))
      .rejects.toThrow(/not trusted/);
  });
});
