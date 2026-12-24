/**
 * Wave Agreement — shared rules for the guided agreement workflow.
 *
 * Two or more registered participants draft, amend and sign the same text.
 * Signatures reuse the existing contract-signing flow (ML-DSA-65, key held by
 * NexusOS for each account). When every participant has signed the same final
 * version, the agreement is linked into each participant's own agreement chain
 * by its wavelength anchor, and one WLS-CORE-TEXT/1 program describes the final
 * text, every signature and each chain link, for the shared build/proof
 * workflow (Launch build → private receipt → .wlsproof → WLS Verifier).
 *
 * Nothing here involves money, wallets or fees.
 */
import { BAND_RULE_SOURCE } from "./wls-band-rule";
import { prepareWlsCoreTextBuild, WLS_CORE_TEXT_PROFILE, WLS_TEXT_WINDOW } from "./wls-core-text";
import { PORTABLE_PROGRAM_BYTES, portableCanonical, portableDigest } from "./wls-portable-proof";
import { VM_MAX_SOURCE_LENGTH } from "./vm-security";

/** Same limit as one Photonic Ledger entry, so the whole final text can be replayed in WLS. */
export const AGREEMENT_MAX_CHARACTERS = 4096;
export const AGREEMENT_TITLE_MAX = 120;
export const AGREEMENT_NOTE_MAX = 500;
export const AGREEMENT_COMMENT_MAX = 2000;
/** Including the person who starts the agreement. */
export const AGREEMENT_MAX_PARTICIPANTS = 8;
export const AGREEMENT_MAX_VERSIONS = 50;
export const AGREEMENT_MAX_COMMENTS = 200;
export const AGREEMENT_PROOF_PROFILE = WLS_CORE_TEXT_PROFILE;
export const AGREEMENT_LINK_DOMAIN = "NEXUS-WAVE-AGREEMENT-LINK-V1";
export const AGREEMENT_ZERO_HASH = "0".repeat(64);

export const AGREEMENT_PROVES =
  "This program replays the final agreement text in WLS and derives its wavelength anchor. It states the text's SHA-256 fingerprint, " +
  "every participant's signature receipt for that same fingerprint, and each participant's chain link (previous anchor, link fingerprints), " +
  "and checks that every signature names the final fingerprint and every link carries the replayed anchor.";
export const AGREEMENT_DOES_NOT_PROVE =
  "Not proven by this program: legal enforceability; that each person personally holds a key (NexusOS holds each account's signing key); " +
  "the ML-DSA-65 signatures themselves (each participant checks their own contract .wlsproof in the Verifier); the SHA-256 fingerprint " +
  "(WLS has no hash function, so it is stated, not recomputed; the page checks it before offering the proof, and the anchor alone does not fix character order); earlier chain links (taken as given); and secrecy (agreements are not " +
  "end-to-end encrypted). No money, wallet or fee is involved.";

export type AgreementDiffLine = { kind: "same" | "added" | "removed"; text: string };

/** Characters are Unicode code points, exactly as JavaScript string iteration counts them. */
export const agreementCharacters = (text: string) => [...text].length;

export function agreementTextProblem(text: unknown): string | null {
  if (typeof text !== "string" || !text.trim()) return "Write or upload the agreement text first.";
  if (agreementCharacters(text) > AGREEMENT_MAX_CHARACTERS)
    return `Agreements can be at most ${AGREEMENT_MAX_CHARACTERS.toLocaleString("en")} characters, so the whole text can be replayed in a WLS proof.`;
  return null;
}

/**
 * Wavelength anchor of a text: the mean of the canonical CE table value
 * 380 + (code % 128) × 3.125 nm over every character. Computed with exactly the
 * arithmetic the WLS program uses, so the replayed value matches bit for bit.
 */
export function agreementAnchorNm(text: string): number {
  const chars = [...text];
  if (!chars.length) throw new Error("Empty text has no wavelength anchor");
  let tableSum = 0;
  for (const ch of chars) tableSum += ch.charCodeAt(0) % 128;
  return (chars.length * 380 + tableSum * 3.125) / chars.length;
}

/** Canonical bytes of one participant's chain link (bound to their signer key); its SHA-256 is the link fingerprint. */
export function agreementLinkMessage(link: {
  agreementId: string; version: number; contentHash: string; anchorNm: number; signerKeyId: string;
  position: number; previousAnchorNm: number | null; previousLinkHash: string;
}) {
  return portableCanonical({ domain: AGREEMENT_LINK_DOMAIN, agreementId: link.agreementId, version: link.version,
    contentHash: link.contentHash, anchorNm: link.anchorNm, signerKeyId: link.signerKeyId, position: link.position,
    previousAnchorNm: link.previousAnchorNm, previousLinkHash: link.previousLinkHash });
}
export const agreementLinkHash = (link: Parameters<typeof agreementLinkMessage>[0]) => portableDigest(agreementLinkMessage(link));

/** Line-by-line change view. Falls back to "all removed, all added" for very large inputs. */
export function agreementLineDiff(before: string, after: string): AgreementDiffLine[] {
  const a = before.split("\n"), b = after.split("\n");
  if (a.length * b.length > 400_000)
    return [...a.map(text => ({ kind: "removed" as const, text })), ...b.map(text => ({ kind: "added" as const, text }))];
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: AgreementDiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i] }); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: "removed", text: a[i++] });
    else out.push({ kind: "added", text: b[j++] });
  }
  while (i < a.length) out.push({ kind: "removed", text: a[i++] });
  while (j < b.length) out.push({ kind: "added", text: b[j++] });
  return out;
}

export type AgreementProofSignature = {
  receiptId: string; signerKeyId: string; contentHash: string; signedAt: string; blockNumber: number; blockHash: string;
};
export type AgreementProofLink = {
  signerKeyId: string; position: number; anchorNm: number; previousAnchorNm: number | null;
  previousLinkHash: string; linkHash: string;
};
/** Everything the final proof program states. Usernames and wave addresses are deliberately absent. */
export type AgreementProofBundle = {
  agreementId: string; version: number; text: string; contentHash: string; anchorNm: number;
  signatures: AgreementProofSignature[]; links: AgreementProofLink[];
};

const HEX = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const num = (x: number) => {
  if (!Number.isFinite(x) || x < 0) throw new Error("Unsupported number");
  const text = String(x);
  if (Number(text) !== x || /e/i.test(text)) throw new Error("Unsupported number");
  return text;
};
function quote(text: string): string {
  return `"${[...text].map(ch => {
    if (ch === "\\") return "\\\\";
    if (ch === '"') return '\\"';
    if (ch === "\n") return "\\n";
    if (ch === "\r") return "\\r";
    if (ch === "\t") return "\\t";
    const code = ch.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f || (code >= 0xd800 && code <= 0xdfff)) return `\\u${code.toString(16).padStart(4, "0")}`;
    return ch;
  }).join("")}"`;
}
const body = (source: string) => source.replace(/^WLS-CORE\/1\n/, "").trimEnd();

function checkBundle(b: AgreementProofBundle) {
  if (!ID.test(b.agreementId) || !Number.isSafeInteger(b.version) || b.version < 1) throw new Error("Invalid agreement");
  if (agreementTextProblem(b.text) || !HEX.test(b.contentHash)) throw new Error("Invalid agreement text");
  if (b.signatures.length < 2 || b.signatures.length > AGREEMENT_MAX_PARTICIPANTS || b.links.length !== b.signatures.length)
    throw new Error("Invalid signature set");
  for (const s of b.signatures)
    if (!ID.test(s.receiptId) || !HEX.test(s.signerKeyId) || !HEX.test(s.contentHash) || !HEX.test(s.blockHash) ||
        !Number.isSafeInteger(s.blockNumber) || s.blockNumber < 0 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s.signedAt))
      throw new Error("Invalid signature");
  for (const l of b.links)
    if (!HEX.test(l.signerKeyId) || !HEX.test(l.previousLinkHash) || !HEX.test(l.linkHash) || !Number.isSafeInteger(l.position) ||
        l.position < 1 || (l.position === 1) !== (l.previousAnchorNm === null))
      throw new Error("Invalid chain link");
}

/** WLS-CORE-TEXT/1 source for a final agreement. Pure text generation; nothing is sent anywhere. */
export function agreementProofSource(b: AgreementProofBundle): string {
  checkBundle(b);
  const lines = [
    WLS_CORE_TEXT_PROFILE,
    "∿ Wave Agreement final record: replayed text anchor, stated fingerprint, signatures and chain links.",
    body(BAND_RULE_SOURCE),
    "field readAnchor(text) {",
    "n := text_length(text)",
    "tableSum := 0",
    `propagate over text_windows(n, ${WLS_TEXT_WINDOW}) {`,
    `stop := item + ${WLS_TEXT_WINDOW}`,
    "resonate when stop > n {",
    "stop := n",
    "}",
    "tableSum := tableSum + text_code_sum(text, item, stop, 128)",
    "}",
    "collapse { characters: n, anchorNm: (n * 380 + tableSum * 3.125) / n }",
    "}",
    "field agreement() {",
    `finalHash := ${quote(b.contentHash)}`,
    `r := readAnchor(${quote(b.text)})`,
    "anchor := r.anchorNm",
    "signed := 0",
    "linked := 0",
  ];
  b.signatures.forEach((s, i) => lines.push(
    `s${i} := { receiptId: ${quote(s.receiptId)}, signerKeyId: ${quote(s.signerKeyId)}, contentSha256: ${quote(s.contentHash)}, signedAt: ${quote(s.signedAt)}, blockNumber: ${num(s.blockNumber)}, blockHash: ${quote(s.blockHash)} }`,
    `resonate when s${i}.contentSha256 == finalHash {`, "signed := signed + 1", "}",
  ));
  b.links.forEach((l, i) => lines.push(
    `l${i} := { signerKeyId: ${quote(l.signerKeyId)}, position: ${num(l.position)}, anchorNm: ${num(l.anchorNm)}, previousAnchorNm: ${l.previousAnchorNm === null ? "\"none\"" : num(l.previousAnchorNm)}, previousLinkSha256: ${quote(l.previousLinkHash)}, linkSha256: ${quote(l.linkHash)} }`,
    `resonate when l${i}.anchorNm == anchor && l${i}.signerKeyId == s${i}.signerKeyId {`, "linked := linked + 1", "}",
  ));
  const n = b.signatures.length;
  lines.push(
    `collapse { kind: "wave-agreement-final", agreementId: ${quote(b.agreementId)}, version: ${num(b.version)}, characters: r.characters, contentSha256: finalHash, anchorNm: anchor, storedAnchorNm: ${num(b.anchorNm)}, anchorMatches: anchor == ${num(b.anchorNm)}, band: band(anchor).name, participants: ${n}, signatures: { ${b.signatures.map((_, i) => `s${i}: s${i}`).join(", ")} }, links: { ${b.links.map((_, i) => `l${i}: l${i}`).join(", ")} }, allSignedFinal: signed == ${n}, allLinkedByAnchor: linked == ${n}, proves: ${quote(AGREEMENT_PROVES)}, notProven: ${quote(AGREEMENT_DOES_NOT_PROVE)} }`,
    "}",
    "print(agreement())",
    "",
  );
  return lines.join("\n");
}

/**
 * Host-side check that WLS cannot do: the stated SHA-256 fingerprint really is
 * the fingerprint of the stated text. The wavelength anchor is an average, so
 * rearranged characters share it; only the fingerprint binds the exact text.
 */
export async function agreementFingerprintMatches(b: Pick<AgreementProofBundle, "text" | "contentHash">) {
  return typeof b.text === "string" && (await portableDigest(b.text)) === b.contentHash;
}

/** Fingerprint check plus WLS replay; use this before offering a proof. */
export async function prepareAgreementProof(b: AgreementProofBundle): Promise<AgreementProofPlan> {
  if (!(await agreementFingerprintMatches(b)))
    return { ok: false, reason: "The agreement text does not match its signed fingerprint, so no proof is offered." };
  return planAgreementProof(b);
}

export type AgreementProofPlan = { ok: true; source: string; program: string; cycles: number } | { ok: false; reason: string };

/** Builds the program and refuses unless a local WLS run reproduces the final record exactly. */
export function planAgreementProof(b: AgreementProofBundle): AgreementProofPlan {
  let source: string;
  try { source = agreementProofSource(b); }
  catch { return { ok: false, reason: "This agreement record contains a value that cannot be written into a WLS program." }; }
  if (source.length > VM_MAX_SOURCE_LENGTH) return { ok: false, reason: "This agreement is too long for a WLS proof (64 KB program source limit)." };
  let prepared;
  try { prepared = prepareWlsCoreTextBuild(source); }
  catch { return { ok: false, reason: "This agreement could not be prepared as a WLS proof program." }; }
  if (new TextEncoder().encode(prepared.program).length > PORTABLE_PROGRAM_BYTES)
    return { ok: false, reason: "This agreement is too long for a portable WLS proof (256 KiB compiled program limit)." };
  let run;
  try { run = prepared.run(); }
  catch (error) {
    return { ok: false, reason: /cycle safety limit/.test((error as Error).message)
      ? "Replaying this agreement would exceed the 2,048-cycle VM limit, so no proof is offered."
      : "The WLS replay of this agreement did not complete, so no proof is offered." };
  }
  let r: any;
  try { r = JSON.parse(run.result.output.at(-1) ?? "null"); } catch { r = null; }
  const ok = !!r && r.kind === "wave-agreement-final" && r.agreementId === b.agreementId && r.version === b.version &&
    r.contentSha256 === b.contentHash && r.anchorMatches === true && r.storedAnchorNm === b.anchorNm &&
    r.characters === agreementCharacters(b.text) && r.allSignedFinal === true && r.allLinkedByAnchor === true &&
    r.participants === b.signatures.length;
  if (!ok) return { ok: false, reason: "The WLS replay does not match this final agreement, so no proof is offered." };
  return { ok: true, source, program: prepared.program, cycles: run.cycles };
}
