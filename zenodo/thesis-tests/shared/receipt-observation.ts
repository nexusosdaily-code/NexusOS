import type { ComparisonReport } from "./transaction-reconciliation";
import { verifyFinanceEvidence } from "./internal-finance";
import { FINANCE_LINK_SCHEMA } from "./wls-finance-link";
import { BUILD_LINK_SCHEMA, buildBlockHashInput, hasBuildBlockShape } from "./wls-build-link";
import { CHAIN_RECEIPT_KINDS, RECEIPT_LINK_SCHEMA, verifyChainReceiptEvidence } from "./wls-chain-receipt";
import { FILE_PROOF_DOMAIN, fileBlockBytes, portableCanonical, portableDigest } from "./wls-portable-proof";
import { CONTRACT_LINK_SCHEMA, contractBlockHash, isContractBlock, verifyContractEvidence } from "./wls-contract-signature";
import {
  FAMILY_RECEIPT_KINDS, FAMILY_RECEIPT_LABEL, FAMILY_RECEIPT_LINK_SCHEMA,
  familyBlockHash, isFamilyBlock, isFamilyReceiptKind, verifyFamilyReceiptEvidence,
} from "./wls-family-receipt";

/**
 * Shared, browser-local comparison of any saved receipt, proof or block link
 * against a recorded public Explorer observation. Reads no network and stores
 * nothing. Signature checks for .wlsproof files remain in the WLS Verifier.
 */
export const OBSERVATION_KINDS = ["finance", ...CHAIN_RECEIPT_KINDS, "wls_build", "wls_file", "wls_contract", ...FAMILY_RECEIPT_KINDS] as const;
export type ObservationKind = typeof OBSERVATION_KINDS[number];
export const OBSERVATION_LABEL: Record<ObservationKind, string> = {
  finance: "Financial record", external_funding: "External Bitcoin funding receipt",
  verified_lightning: "Verified Lightning payment", wls_build: "WLS build", wls_file: "File acknowledgement",
  wls_contract: "Contract signature", ...FAMILY_RECEIPT_LABEL,
};
export type ObservationSubject = {
  kind: ObservationKind; receiptId: string;
  /** "evidence" is a complete public receipt (.wlsfinance / .wlsreceipt / saved observation). */
  source: "evidence" | "proof" | "block-link";
  expected: { record?: Record<string, unknown>; block?: Record<string, unknown> };
};
export class ObservationInputError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 256 * 1024;
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown) => typeof v === "string" && UUID.test(v) ? v : null;

function parse(text: string): Record<string, any> {
  if (new TextEncoder().encode(text).length > MAX) throw new ObservationInputError("This file is larger than 256 KiB and was not read.");
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new ObservationInputError("This is not a readable receipt, proof or block-link file."); }
  if (!obj(v)) throw new ObservationInputError("This is not a readable receipt, proof or block-link file.");
  return v;
}

/** Identifies which public Explorer record a saved file refers to. */
export function observationSubject(text: string): ObservationSubject {
  const o = parse(text);
  if (typeof o.signature === "string" && obj(o.claim) && obj(o.payload)) {
    if (o.kind === "finance" && id(o.claim.receiptId) && obj(o.payload.record))
      return { kind: "finance", receiptId: o.claim.receiptId, source: "proof", expected: { record: o.payload.record } };
    if (o.kind === "receipt" && (CHAIN_RECEIPT_KINDS as readonly unknown[]).includes(o.claim.receiptKind) && id(o.claim.receiptId) && obj(o.payload.record))
      return { kind: o.claim.receiptKind, receiptId: o.claim.receiptId, source: "proof", expected: { record: o.payload.record } };
    if (o.kind === "file" && Array.isArray(o.payload.chain) && obj(o.payload.chain[0]) && id(o.payload.chain[0].receiptId))
      return { kind: "wls_file", receiptId: o.payload.chain[0].receiptId, source: "proof", expected: { block: o.payload.chain[0] } };
    if (o.kind === "contract" && id(o.claim.receiptId) && obj(o.payload.record))
      return { kind: "wls_contract", receiptId: o.claim.receiptId, source: "proof", expected: { record: o.payload.record } };
    if (o.kind === "family_receipt" && isFamilyReceiptKind(o.claim.family) && id(o.claim.receiptId) && obj(o.payload.record))
      return { kind: o.claim.family, receiptId: o.claim.receiptId, source: "proof", expected: { record: o.payload.record } };
    if (o.kind === "build") throw new ObservationInputError("A build .wlsproof is not linked to a public block by itself. Choose the build's block-link file (wls-build-block-link.wlslink) instead.");
    throw new ObservationInputError("This proof type has no public Explorer record.");
  }
  if (typeof o.schema === "string" && obj(o.block)) {
    const kind = o.schema === FINANCE_LINK_SCHEMA ? "finance" : o.schema === BUILD_LINK_SCHEMA ? "wls_build"
      : o.schema === CONTRACT_LINK_SCHEMA ? "wls_contract"
      : o.schema === FAMILY_RECEIPT_LINK_SCHEMA && isFamilyReceiptKind(o.family) ? o.family
      : o.schema === RECEIPT_LINK_SCHEMA && (CHAIN_RECEIPT_KINDS as readonly unknown[]).includes(o.receiptKind) ? o.receiptKind as ObservationKind : null;
    if (kind && id(o.block.receiptId)) return { kind, receiptId: o.block.receiptId, source: "block-link", expected: { block: o.block } };
    throw new ObservationInputError("This block-link file is not supported.");
  }
  if (obj(o.record) && id(o.record.receiptId) && obj(o.block)) {
    const kind: ObservationKind | null = o.kind === "internal_finance" ? "finance"
      : (OBSERVATION_KINDS as readonly unknown[]).includes(o.kind) && o.kind !== "finance" ? o.kind : null;
    if (kind) return { kind, receiptId: o.record.receiptId, source: "evidence", expected: { record: o.record, block: o.block } };
  }
  throw new ObservationInputError("Choose a saved receipt, .wlsproof or block-link file from NexusOS.");
}

/** True when the existing finance case workflow (.wlscompare) applies. */
export const usesFinanceCase = (s: ObservationSubject) => s.kind === "finance" && s.source === "evidence";

async function blockIntact(kind: ObservationKind, block: Record<string, any>) {
  try {
    if (kind === "wls_build") return hasBuildBlockShape(block) && await portableDigest(buildBlockHashInput(block)) === block.hash;
    if (kind === "wls_contract") {
      if (!isContractBlock(block)) return false;
      const { hash, ...unsigned } = block;
      return await contractBlockHash(unsigned) === hash;
    }
    if (kind === "wls_file") {
      const { hash, ...unsigned } = block;
      return await portableDigest(fileBlockBytes({ domain: FILE_PROOF_DOMAIN, ...unsigned })) === hash;
    }
    if (isFamilyReceiptKind(kind)) {
      if (!isFamilyBlock(block) || block.family !== kind) return false;
      const { hash, ...unsigned } = block;
      return await familyBlockHash(unsigned) === hash;
    }
    const { hash, ...unsigned } = block;
    return await portableDigest(portableCanonical(unsigned)) === hash;
  } catch { return false; }
}
async function observedIntact(kind: ObservationKind, o: Record<string, any>) {
  try {
    if (kind === "finance") { await verifyFinanceEvidence(o); return true; }
    if (kind === "external_funding" || kind === "verified_lightning") { await verifyChainReceiptEvidence(o); return true; }
    if (kind === "wls_contract") { await verifyContractEvidence(o); return true; }
    if (isFamilyReceiptKind(kind)) { await verifyFamilyReceiptEvidence(o); return true; }
    return o.kind === kind && obj(o.block) && o.block.receiptId === o.record?.receiptId && await blockIntact(kind, o.block);
  } catch { return false; }
}

type Finding = ComparisonReport["findings"][number];
const show = (v: unknown) => v === undefined ? "Absent" : typeof v === "string" ? v : JSON.stringify(v);
function diff(expected: unknown, observed: unknown, path: string, out: Finding[]) {
  if (obj(expected) && obj(observed)) {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(observed)])) diff(expected[key], observed[key], `${path}.${key}`, out);
    return;
  }
  if (portableCanonical(expected ?? null) !== portableCanonical(observed ?? null)) out.push({
    path, expected: show(expected), observed: show(observed), provenance: "Saved participant file compared with the recorded Explorer observation",
    nextAction: "Keep both files. Check the same receipt in Explorer again and in the WLS Verifier; do not repeat the transaction.",
  } as Finding);
}
function report(status: ComparisonReport["status"], findings: Finding[], kind: ObservationKind): ComparisonReport {
  return { status, findings, bundleDigest: null, writesPerformed: 0, checks: {
    serviceAssertion: "The Explorer record is the service's public assertion. A match shows the saved file and that record agree, not independent authority.",
    wlsExecution: kind === "wls_build" ? "Build replay is checked separately in the WLS Verifier." : "No WLS execution is compared for this receipt type.",
    independentChecking: "Explorer, Spectral Mirror and the Verifier share this comparison. Agreement is not independent consensus.",
    externalSettlement: kind === "verified_lightning" || kind === "external_funding" || kind === "lightning_tx"
      ? "Provider settlement is not re-checked here. The record is not proof of custody or Bitcoin confirmation."
      : "No external settlement is involved or implied.",
  } };
}

/** Field-by-field comparison of a saved file against an Explorer observation (or its absence). */
export async function compareObservation(subjectText: string, observedText: string): Promise<ComparisonReport> {
  const subject = observationSubject(subjectText);
  if (subject.expected.block && !await blockIntact(subject.kind, subject.expected.block)) return report("mismatch", [{
    path: "block.hash", expected: "Saved block matches its own hash", observed: "Saved block was altered",
    provenance: "Saved participant file", nextAction: "Download the original file from NexusOS again; this copy was changed.",
  } as Finding], subject.kind);
  if (!observedText) return report("missing-evidence", [{
    path: "observation", expected: `Explorer record for receipt ${subject.receiptId}`, observed: "Absent",
    provenance: "No observation supplied", nextAction: "Reconnect so the Explorer record is recorded, or choose a saved observation.",
  } as Finding], subject.kind);
  const o = parse(observedText);
  const observedKind = o.kind === "internal_finance" ? "finance" : o.kind;
  if (observedKind !== subject.kind || o.record?.receiptId !== subject.receiptId) return report("mismatch", [{
    path: "receiptId", expected: `${OBSERVATION_LABEL[subject.kind]} ${subject.receiptId}`,
    observed: `${typeof observedKind === "string" ? observedKind : "unknown"} ${show(o.record?.receiptId)}`,
    provenance: "Recorded Explorer observation", nextAction: "Choose the observation recorded for this exact receipt.",
  } as Finding], subject.kind);
  if (!await observedIntact(subject.kind, o)) return report("mismatch", [{
    path: "observation", expected: "Explorer record whose block hash and commitment recompute", observed: "Altered or malformed observation",
    provenance: "Recorded Explorer observation", nextAction: "Record the Explorer observation again; do not rely on this copy.",
  } as Finding], subject.kind);
  const findings: Finding[] = [];
  if (subject.expected.record && subject.kind !== "wls_build" && subject.kind !== "wls_file") diff(subject.expected.record, o.record, "record", findings);
  if (subject.expected.block) diff(subject.expected.block, o.block, "block", findings);
  if (!findings.length) return report("matched", [], subject.kind);
  const conflicting = subject.expected.block && o.block && (subject.expected.block.blockNumber ?? subject.expected.block.number) ===
    (o.block.blockNumber ?? o.block.number) && subject.expected.block.hash !== o.block.hash;
  return report(conflicting ? "conflicting-histories" : "mismatch", findings, subject.kind);
}
