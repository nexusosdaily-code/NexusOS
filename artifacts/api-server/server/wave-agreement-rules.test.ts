import { describe, expect, it } from "vitest";
import { CE_TABLE } from "@shared/wnsp-model";
import {
  AGREEMENT_MAX_CHARACTERS, agreementAnchorNm, agreementLineDiff, agreementTextProblem, planAgreementProof, type AgreementProofBundle,
} from "@shared/wave-agreement";
import { executePortableBuild } from "@shared/wls-portable-replay";

const id = "11111111-1111-4111-8111-111111111111";
const hex = (c: string) => c.repeat(64);
function bundle(text: string, n = 2): AgreementProofBundle {
  const anchorNm = agreementAnchorNm(text);
  const signatures = Array.from({ length: n }, (_, i) => ({ receiptId: `${i}1111111-1111-4111-8111-111111111111`, signerKeyId: hex("abcdef12"[i]),
    contentHash: hex("9"), signedAt: "2026-12-08T10:00:00.000Z", blockNumber: 40 + i, blockHash: hex("c") }));
  const links = signatures.map((s, i) => ({ signerKeyId: s.signerKeyId, position: i + 1, anchorNm,
    previousAnchorNm: i ? 512.5 : null, previousLinkHash: hex("0"), linkHash: hex("d") }));
  return { agreementId: id, version: 3, text, contentHash: hex("9"), anchorNm, signatures, links };
}

describe("wave agreement rules", () => {
  it("computes the anchor exactly as the canonical character table mean", () => {
    const text = 'Kia ora — "agree" 🌊\n';
    const chars = [...text];
    const mean = chars.reduce((s, ch) => s + CE_TABLE[ch.charCodeAt(0) % 128], 0) / chars.length;
    expect(agreementAnchorNm(text)).toBeCloseTo(mean, 9);
  });

  it("limits text to 4,096 characters counted by code point", () => {
    expect(agreementTextProblem("  ")).toMatch(/Write or upload/);
    expect(agreementTextProblem("🌊".repeat(AGREEMENT_MAX_CHARACTERS))).toBeNull();
    expect(agreementTextProblem("a".repeat(AGREEMENT_MAX_CHARACTERS + 1))).toMatch(/4,096/);
  });

  it("shows a readable line change view", () => {
    expect(agreementLineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual([
      { kind: "same", text: "a" }, { kind: "removed", text: "b" }, { kind: "added", text: "B" }, { kind: "same", text: "c" }, { kind: "added", text: "d" }]);
  });

  it("produces a proof the Verifier replay reproduces, even at the full length with eight participants", () => {
    const text = [...'Clause "one" — ā 🌊\\\n'.repeat(300)].slice(0, AGREEMENT_MAX_CHARACTERS).join("");
    const plan = planAgreementProof(bundle(text, 8));
    if (!plan.ok) throw new Error(plan.reason);
    const replay = JSON.parse(executePortableBuild(plan.program, "WLS-CORE-TEXT/1").result.output.at(-1)!);
    expect(replay).toMatchObject({ allSignedFinal: true, allLinkedByAnchor: true, anchorMatches: true, participants: 8, characters: AGREEMENT_MAX_CHARACTERS });
    expect(replay.notProven).toMatch(/legal enforceability/);
    expect(replay.notProven).toMatch(/not\s+end-to-end encrypted/);
  });

  it("refuses a proof when a signature names other text, a link carries another anchor, or the stated anchor is wrong", () => {
    const b = bundle("We agree.");
    expect(planAgreementProof(b).ok).toBe(true);
    expect(planAgreementProof({ ...b, signatures: [b.signatures[0], { ...b.signatures[1], contentHash: hex("8") }] }).ok).toBe(false);
    expect(planAgreementProof({ ...b, links: [b.links[0], { ...b.links[1], anchorNm: b.anchorNm + 1 }] }).ok).toBe(false);
    expect(planAgreementProof({ ...b, anchorNm: b.anchorNm + 0.125 }).ok).toBe(false);
    expect(planAgreementProof({ ...b, signatures: b.signatures.slice(0, 1), links: b.links.slice(0, 1) }).ok).toBe(false);
  });
});
