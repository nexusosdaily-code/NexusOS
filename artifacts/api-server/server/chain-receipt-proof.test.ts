import { describe, it, expect } from "vitest";
import { createHash, createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { portableCanonical, verifyPortableProof, type PortablePins } from "@shared/wls-portable-proof";
import { checkReceiptBlockLink, receiptBlockLink, verifyChainReceiptEvidence, type ChainReceiptEvidence } from "@shared/wls-chain-receipt";
import { compareObservation, observationSubject } from "@shared/receipt-observation";
import { buildBlockHashInput, BUILD_LINK_SCHEMA } from "@shared/wls-build-link";
import { FILE_PROOF_DOMAIN, fileBlockBytes } from "@shared/wls-portable-proof";
import { deriveLiveIssuerKey, liveContractIssuer, portableKeyId, receiptPortableIssuer, sealPortableProof, type LiveIssuerPins } from "./wls-portable-issuer";
import { signReceiptProof } from "./chain-receipts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const digest = (v: unknown) => sha(portableCanonical(v));
function block(receiptId: string, commitment: string, blockNumber = 11) {
  const unsigned = { version: 1 as const, blockNumber, receiptId, commitment, previousHash: "c".repeat(64) };
  return { ...unsigned, hash: digest(unsigned) };
}
function external(): ChainReceiptEvidence {
  const receiptId = randomUUID(), nonce = "a".repeat(64);
  const record = { version: 1 as const, profile: "prospective_bitcoin_entitlement" as const, receiptId,
    operation: "funding_verified" as const, address: "NXT-PAYER-0001", asset: "BTC" as const,
    network: "bitcoin-mainnet" as const, amountSats: "25000", feeSats: "0", priorReceiptId: null };
  return { version: 1, kind: "external_funding", record, nonce, block: block(receiptId, digest({ nonce, receipt: record })) };
}
function lightning(): ChainReceiptEvidence {
  const receiptId = randomUUID(), privateCommitment = "e".repeat(64);
  const record = { version: 1 as const, profile: "verified_lightning_public_v1" as const, receiptId,
    operation: "lightning_payment" as const, address: "NXT-PAYER-0001", asset: "BTC" as const,
    network: "bitcoin-mainnet" as const, amountSats: "1200", feeSats: "3", settlement: "provider_settled" as const,
    fundingReservationReceiptId: null, privateCommitment };
  return { version: 1, kind: "verified_lightning", record, nonce: null, block: block(receiptId, privateCommitment) };
}

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
const keyId = portableKeyId(spki);
const pins: PortablePins = { [keyId]: { spki, kind: "pilot", notBefore: "2026-01-01T00:00:00.000Z" } };
const issuer = { keyId, pin: pins[keyId], seal: (p: any) => sealPortableProof(p, privateKey) } as any;
const at = Date.now() + 60_000;
const link = (e: ChainReceiptEvidence) => portableCanonical(receiptBlockLink(e));

for (const [name, make] of [["external funding", external], ["verified Lightning", lightning]] as const) {
  describe(`${name} signed .wlsproof and block link`, () => {
    it("signs, verifies offline and matches its Explorer block", async () => {
      const e = make();
      await verifyChainReceiptEvidence(e);
      const view = await verifyPortableProof(signReceiptProof(issuer, e), pins, at);
      expect(view).toMatchObject({ kind: "receipt", authenticity: "verified", inclusion: "not-claimed" });
      expect(view.receiptClaim).toMatchObject({ receiptKind: e.kind, receiptId: e.record.receiptId });
      const match = await checkReceiptBlockLink(link(e), view.receiptClaim!, view.receiptRecord);
      expect(match).toMatchObject({ kind: e.kind, number: 11, hash: e.block.hash,
        linkage: e.kind === "external_funding" ? "opened" : "issuer_signed" });
    });
    it("rejects tampered records, signatures, links and blocks", async () => {
      const e = make();
      const proof = JSON.parse(signReceiptProof(issuer, e));
      proof.payload.record.amountSats = "1";
      await expect(verifyPortableProof(portableCanonical(proof), pins, at)).rejects.toThrow(/does not match/);
      proof.payload.record.amountSats = e.record.amountSats; proof.claim.recordDigest = "f".repeat(64);
      await expect(verifyPortableProof(portableCanonical(proof), pins, at)).rejects.toThrow(/signature/);
      const view = await verifyPortableProof(signReceiptProof(issuer, e), pins, at);
      await expect(checkReceiptBlockLink(link(make()), view.receiptClaim!, view.receiptRecord)).rejects.toThrow(/different receipt/);
      const moved = { ...e, block: { ...e.block, blockNumber: 12 } } as ChainReceiptEvidence;
      await expect(checkReceiptBlockLink(link(moved), view.receiptClaim!, view.receiptRecord)).rejects.toThrow(/block hash/);
      const recommitted = { ...e, block: block(e.record.receiptId, "d".repeat(64)) } as ChainReceiptEvidence;
      await expect(checkReceiptBlockLink(link(recommitted), view.receiptClaim!, view.receiptRecord)).rejects.toThrow(/does not commit/);
      const otherKind = JSON.parse(link(e)); otherKind.receiptKind = e.kind === "external_funding" ? "verified_lightning" : "external_funding";
      await expect(checkReceiptBlockLink(portableCanonical(otherKind), view.receiptClaim!, view.receiptRecord)).rejects.toThrow(/different receipt type/);
    });
    it("compares the saved proof field by field with an Explorer observation", async () => {
      const e = make();
      const proof = signReceiptProof(issuer, e);
      expect(observationSubject(proof)).toMatchObject({ kind: e.kind, receiptId: e.record.receiptId, source: "proof" });
      expect((await compareObservation(proof, JSON.stringify(e))).status).toBe("matched");
      expect((await compareObservation(link(e), JSON.stringify(e))).status).toBe("matched");
      expect((await compareObservation(proof, "")).status).toBe("missing-evidence");
      // A different public record for the same receipt shows the exact differing field.
      const changed = structuredClone(e) as any;
      changed.record.address = "NXT-OTHER-0002";
      if (e.kind === "external_funding") changed.block = block(e.record.receiptId, digest({ nonce: e.nonce, receipt: changed.record }));
      const report = await compareObservation(proof, JSON.stringify(changed));
      expect(report.status).not.toBe("matched");
      expect(report.findings.map(f => f.path)).toContain("record.address");
      // An external observation whose record no longer opens its block is rejected, not compared.
      // Lightning records are bound only by the issuer signature, so the changed field itself is reported.
      const forged = structuredClone(e) as any; forged.record.amountSats = "999";
      expect((await compareObservation(proof, JSON.stringify(forged))).findings[0].path)
        .toBe(e.kind === "external_funding" ? "observation" : "record.amountSats");
    });
  });
}

describe("WLS build and file acknowledgement observations", () => {
  it("matches a build block link and detects a changed block", async () => {
    const receiptId = randomUUID();
    const unsigned = { version: 2 as const, number: 4, receiptId, previousHash: "1".repeat(64), commitment: "2".repeat(64), proofCommitment: "3".repeat(64) };
    const b = { ...unsigned, hash: sha(buildBlockHashInput(unsigned)) };
    const buildLink = portableCanonical({ schema: BUILD_LINK_SCHEMA, opening: "4".repeat(64), block: b });
    const observed = JSON.stringify({ version: 1, kind: "wls_build", record: { receiptId }, block: b });
    expect(observationSubject(buildLink)).toMatchObject({ kind: "wls_build", receiptId });
    expect((await compareObservation(buildLink, observed)).status).toBe("matched");
    const u2 = { ...unsigned, previousHash: "5".repeat(64) };
    const other = JSON.stringify({ version: 1, kind: "wls_build", record: { receiptId }, block: { ...u2, hash: sha(buildBlockHashInput(u2)) } });
    const report = await compareObservation(buildLink, other);
    expect(report.status).toBe("conflicting-histories");
    expect(report.findings.map(f => f.path)).toEqual(expect.arrayContaining(["block.previousHash", "block.hash"]));
    const tampered = portableCanonical({ schema: BUILD_LINK_SCHEMA, opening: "4".repeat(64), block: { ...b, number: 5 } });
    expect((await compareObservation(tampered, observed)).findings[0].path).toBe("block.hash");
  });
  it("matches a file acknowledgement proof chain head and points builds to their block link", async () => {
    const receiptId = randomUUID();
    const unsigned = { version: 1, number: 9, receiptId, previousHash: "6".repeat(64), commitment: "7".repeat(64) };
    const head = { ...unsigned, hash: sha(fileBlockBytes({ domain: FILE_PROOF_DOMAIN, ...unsigned })) };
    const proof = JSON.stringify({ version: 1, kind: "file", keyId, issuedAt: "x", signature: "s",
      claim: { domain: FILE_PROOF_DOMAIN, targetHash: head.hash, checkpointHash: head.hash, checkpointNumber: 9 }, payload: { chain: [head] } });
    const observed = JSON.stringify({ version: 1, kind: "wls_file", record: { receiptId }, block: head });
    expect((await compareObservation(proof, observed)).status).toBe("matched");
    expect((await compareObservation(proof, observed.replace(head.commitment, "8".repeat(64)))).findings[0].path).toBe("observation");
    expect(() => observationSubject(JSON.stringify({ version: 2, kind: "build", signature: "s", claim: {}, payload: {} })))
      .toThrow(/block-link file/);
  });

  it("uses the pinned live issuer for chain/P2P receipt proofs in published deployments", async () => {
    const seed = "0123456789abcdef".repeat(4);
    const { spki } = deriveLiveIssuerKey(seed);
    const liveId = portableKeyId(spki);
    const pins: LiveIssuerPins = { version: 1, issuers: { [liveId]: { spki, notBefore: "2026-12-01T00:00:00.000Z" } } };
    const at = Date.now();
    const liveIssuer = liveContractIssuer({ REPLIT_DEPLOYMENT: "1", WLS_LIVE_ISSUER_SEED: seed }, pins, at);
    expect(liveIssuer?.keyId).toBe(liveId);
    const evidence = lightning();
    const proof = signReceiptProof(liveIssuer!, evidence);
    const verified = await verifyPortableProof(proof, { [liveId]: liveIssuer!.pin }, Date.now());
    expect(verified.kind).toBe("receipt");
    expect(verified.receiptClaim?.receiptId).toBe(evidence.record.receiptId);
    expect(typeof receiptPortableIssuer).toBe("function");
  });
});
