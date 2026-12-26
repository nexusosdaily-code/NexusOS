import { describe, it, expect } from "vitest";
import { createHash, createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { financeCanonical, FINANCE_DOMAIN, type FinanceEvidence } from "@shared/internal-finance";
import { portableCanonical, verifyPortableProof, type PortablePins } from "@shared/wls-portable-proof";
import { checkFinanceBlockLink, FINANCE_LINK_SCHEMA } from "@shared/wls-finance-link";
import { deriveLiveIssuerKey, financePortableIssuer, liveContractIssuer, portableKeyId, sealPortableProof, type LiveIssuerPins, type PortableIssuer } from "./wls-portable-issuer";

const digest = (v: unknown) => createHash("sha256").update(financeCanonical(v)).digest("hex");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function transfer(): FinanceEvidence {
  const receiptId = randomUUID();
  const e: FinanceEvidence = {
    version: 1, kind: "internal_finance", nonce: "a".repeat(64),
    record: { version: 1, domain: FINANCE_DOMAIN, receiptId, operation: "transfer",
      recordedAt: "2026-11-27T00:00:00.000Z", from: "NXT-OWNER", to: "NXT-RECIPIENT",
      amountUnits: "50000000000", asset: "NXT", feeUnits: "0",
      effects: [{ address: "NXT-OWNER", asset: "NXT", deltaUnits: "-50000000000" },
        { address: "NXT-RECIPIENT", asset: "NXT", deltaUnits: "50000000000" }],
      authorisation: { kind: "authenticated_wallet_owner", requestDigest: "b".repeat(64) },
      terms: { internalSatsPerNxt: "1000", externalSettlement: false } },
    block: { version: 1, blockNumber: 7, receiptId, commitment: "", previousHash: "c".repeat(64), hash: "" },
  };
  e.block.commitment = digest({ nonce: e.nonce, receipt: e.record });
  const { hash: _, ...unsigned } = e.block;
  e.block.hash = digest(unsigned);
  return e;
}
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
const keyId = portableKeyId(spki);
const pins: PortablePins = { [keyId]: { spki, kind: "pilot", notBefore: "2026-01-01T00:00:00.000Z" } };
const at = Date.parse("2026-11-28T00:00:00.000Z");

function issue(e: FinanceEvidence) {
  const record = JSON.parse(JSON.stringify(e.record));
  return sealPortableProof({ version: 1, kind: "finance", keyId, issuedAt: "2026-11-27T01:00:00.000Z",
    claim: { receiptId: e.record.receiptId, recordVersion: e.version, recordDigest: sha(portableCanonical(record)) },
    payload: { record } }, privateKey);
}
const link = (e: FinanceEvidence) => portableCanonical({ schema: FINANCE_LINK_SCHEMA, opening: e.nonce, block: e.block });

describe("signed financial .wlsproof and block link", () => {
  it("verifies the signed record and matches it to its Explorer block", async () => {
    const e = transfer();
    const view = await verifyPortableProof(issue(e), pins, at);
    expect(view).toMatchObject({ kind: "finance", authenticity: "verified", inclusion: "not-claimed" });
    const match = await checkFinanceBlockLink(link(e), view.financeClaim!, view.financeRecord);
    expect(match).toMatchObject({ number: 7, hash: e.block.hash, commitment: e.block.commitment });
  });
  it("rejects a changed signed record, a forged signature and an altered payload", async () => {
    const e = transfer();
    const proof = JSON.parse(issue(e));
    proof.payload.record.amountUnits = "1";
    await expect(verifyPortableProof(portableCanonical(proof), pins, at)).rejects.toThrow(/record does not match/);
    proof.payload.record.amountUnits = e.record.amountUnits; proof.claim.recordDigest = "f".repeat(64);
    await expect(verifyPortableProof(portableCanonical(proof), pins, at)).rejects.toThrow(/signature/);
  });
  it("rejects a block link from another receipt, a wrong opening or a rehashed block", async () => {
    const e = transfer();
    const view = await verifyPortableProof(issue(e), pins, at);
    const other = transfer();
    await expect(checkFinanceBlockLink(link(other), view.financeClaim!, view.financeRecord)).rejects.toThrow(/different financial receipt/);
    const wrongOpening = { ...e, nonce: "d".repeat(64) };
    await expect(checkFinanceBlockLink(link(wrongOpening), view.financeClaim!, view.financeRecord)).rejects.toThrow(/does not commit/);
    const moved = { ...e, block: { ...e.block, blockNumber: 8 } };
    await expect(checkFinanceBlockLink(link(moved), view.financeClaim!, view.financeRecord)).rejects.toThrow(/does not commit/);
    await expect(checkFinanceBlockLink(JSON.stringify({ schema: "wls-build-block-link/1", opening: e.nonce, block: e.block }),
      view.financeClaim!, view.financeRecord)).rejects.toThrow(/not a supported/);
  });
});

describe("financial proofs signed by the pinned live issuer", () => {
  const seed = "7c1e94b2a05fd83e6b29c0a17f4d58e3b96a2c0f51e7d84a3b0c69f2e15d78a4";
  const { spki: liveSpki } = deriveLiveIssuerKey(seed);
  const liveId = portableKeyId(liveSpki);
  const notBefore = "2026-11-01T00:00:00.000Z";
  const pinned: LiveIssuerPins = { version: 1, issuers: { [liveId]: { spki: liveSpki, notBefore } } };
  const prod = { REPLIT_DEPLOYMENT: "1", WLS_LIVE_ISSUER_SEED: seed };
  const releasePins: PortablePins = { [liveId]: { spki: liveSpki, kind: "pilot", notBefore } };
  const sealWith = (issuer: PortableIssuer, e: FinanceEvidence) => {
    const record = JSON.parse(JSON.stringify(e.record));
    return issuer.seal({ version: 1, kind: "finance", keyId: issuer.keyId, issuedAt: "2026-11-27T01:00:00.000Z",
      claim: { receiptId: e.record.receiptId, recordVersion: e.version, recordDigest: sha(portableCanonical(record)) },
      payload: { record } });
  };

  it("verifies with the released live pin and matches the block link", async () => {
    const e = transfer();
    const live = liveContractIssuer(prod, pinned, at)!;
    expect(live.keyId).toBe(liveId);
    const view = await verifyPortableProof(sealWith(live, e), releasePins, at);
    expect(view).toMatchObject({ kind: "finance", authenticity: "verified" });
    await expect(checkFinanceBlockLink(link(e), view.financeClaim!, view.financeRecord))
      .resolves.toMatchObject({ number: 7, hash: e.block.hash });
    // Without the released pin (or with it revoked) the same proof is refused.
    await expect(verifyPortableProof(sealWith(live, e), pins, at)).rejects.toThrow(/not trusted/);
    await expect(verifyPortableProof(sealWith(live, e), { [liveId]: { ...releasePins[liveId], revoked: true } }, at))
      .rejects.toThrow(/not trusted/);
  });
  it("is not available outside the published deployment", () => {
    // The test runner is neither the published deployment nor carries the live seed.
    const issuer = financePortableIssuer();
    if (issuer) expect(issuer.pin.kind).toBe("pilot");
    expect(liveContractIssuer({ WLS_LIVE_ISSUER_SEED: seed }, pinned, at)).toBeUndefined();
  });
});
