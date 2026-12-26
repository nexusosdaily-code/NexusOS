/**
 * Turns one Photonic Ledger demonstration block into a WLS-CORE-TEXT/1 build
 * program, so it can go through the shared workflow: launch → private receipt
 * → consented proof export → WLS Verifier replay. No second proof system.
 *
 * The program reuses the migrated Stage 3 rule sources verbatim (band name,
 * WDM channel, coherence check) and states the remaining ledger arithmetic in
 * WLS: the character-table wavelength sum and its mean, the OAM sum, and the
 * block anchor average. The payload is read by WLS itself, 256 characters at a
 * time inside a loop, with the bounded WLS-CORE-TEXT/1 text functions, so
 * entries up to the 4,096-character ledger limit fit in the 2,048-cycle budget.
 *
 * Before a proof is offered, the page runs the exact program locally and
 * refuses unless every value it derives matches the block shown. Values the
 * page rounds to 3 decimals are carried as stored numbers and checked by WLS
 * to be within 0.0005 nm of the exact result.
 */
import { BAND_RULE_SOURCE } from "@shared/wls-band-rule";
import { WDM_RULE_SOURCE } from "@shared/wls-wdm-rule";
import { COHERENCE_RULE_SOURCE } from "@shared/wls-coherence-rule";
import { prepareWlsCoreTextBuild, WLS_CORE_TEXT_PROFILE, WLS_TEXT_WINDOW } from "@shared/wls-core-text";
import { PORTABLE_PROGRAM_BYTES } from "@shared/wls-portable-proof";
import { VM_MAX_SOURCE_LENGTH } from "@shared/vm-security";
import type { LedgerBlock } from "@/utils/lambda-state";
import { PHOTONIC_LEDGER_MAX_PAYLOAD } from "./photonic-ledger-store";

export const LEDGER_PROOF_PROFILE = WLS_CORE_TEXT_PROFILE;

export const LEDGER_PROOF_PROVES =
  "This payload, under these WLS rules, gives exactly this demonstration block: mean wavelength, WDM and OAM channel numbers, band, block anchor and coherence with the stated previous anchor.";
export const LEDGER_PROOF_DOES_NOT_PROVE =
  "Not proven: acceptance by any network or other device, the real time (the device clock sets the timestamp), the previous block's anchor (taken as given), 3-decimal rounding, and the transaction ID and block fingerprint (still computed by host code). Demonstration block only; no money, wallet or fee is involved.";

export type LedgerProofPlan =
  | { ok: true; source: string; program: string; cycles: number }
  | { ok: false; reason: string };

const body = (source: string) => source.replace(/^WLS-CORE\/1\n/, "");
const num = (x: number) => {
  if (!Number.isFinite(x)) throw new Error("Non-finite value");
  const text = String(x);
  if (Number(text) !== x || text.startsWith("-")) throw new Error("Unsupported number");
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

/** WLS-CORE-TEXT/1 source for one block. Pure text generation; nothing is sent anywhere. */
export function ledgerBlockProofSource(block: LedgerBlock, previousAnchorNm: number): string {
  const lines: string[] = [
    WLS_CORE_TEXT_PROFILE,
    "∿ Photonic Ledger demonstration block, generated on the visitor's device.",
    body(BAND_RULE_SOURCE).trimEnd(),
    body(WDM_RULE_SOURCE).trimEnd(),
    body(COHERENCE_RULE_SOURCE).trimEnd(),
    "ceBaseNm := 380",
    "ceStepNm := 3.125",
    "field within3dp(stored, exact) {",
    "d := stored - exact",
    "resonate when d < 0 {",
    "d := 0 - d",
    "}",
    "collapse d <= 0.0005",
    "}",
    "∿ Reads the payload in windows: sum of (code % 128) for the character table, and sum of codes for OAM.",
    "field readPayload(payload) {",
    "n := text_length(payload)",
    "tableSum := 0",
    "codeSum := 0",
    `propagate over text_windows(n, ${WLS_TEXT_WINDOW}) {`,
    `stop := item + ${WLS_TEXT_WINDOW}`,
    "resonate when stop > n {",
    "stop := n",
    "}",
    "tableSum := tableSum + text_code_sum(payload, item, stop, 128)",
    "codeSum := codeSum + text_code_sum(payload, item, stop, 65536)",
    "}",
    "collapse { n: n, tableSum: tableSum, codeSum: codeSum }",
    "}",
  ];
  block.transactions.forEach((tx, i) => {
    const stored = num(tx.spectralFingerprint.mean_lambda_nm);
    lines.push(
      `field tx${i}() {`,
      `payload := ${quote(tx.payload)}`,
      "r := readPayload(payload)",
      // Every term 380 + k·3.125 is a multiple of 1/8, so this equals the per-character sum exactly.
      "lambdaSum := r.n * ceBaseNm + r.tableSum * ceStepNm",
      "mean := lambdaSum / r.n",
      `collapse { payload: payload, characters: r.n, meanLambdaNm: mean, storedMeanLambdaNm: ${stored}, storedMeanMatches: within3dp(${stored}, mean), wdm: wdm(mean), oam: r.codeSum % 50, band: band(mean).name }`,
      "}",
    );
  });
  const anchor = num(block.blockWavelengthAnchor);
  lines.push("field block() {", "anchorSum := 0");
  block.transactions.forEach((_, i) => lines.push(`t${i} := tx${i}()`, `anchorSum := anchorSum + t${i}.storedMeanLambdaNm`));
  lines.push(
    `anchorNm := anchorSum / ${block.transactions.length}`,
    `link := check(anchorNm, ${num(previousAnchorNm)})`,
    `collapse { kind: "photonic-ledger-demonstration-block", blockIndex: ${block.blockIndex}, transactions: { ${block.transactions.map((_, i) => `t${i}: t${i}`).join(", ")} }, previousAnchorNm: ${num(previousAnchorNm)}, anchorNm: anchorNm, storedAnchorNm: ${anchor}, storedAnchorMatches: within3dp(${anchor}, anchorNm), driftNm: link.drift, coherent: link.within, proves: ${quote(LEDGER_PROOF_PROVES)}, notProven: ${quote(LEDGER_PROOF_DOES_NOT_PROVE)} }`,
    "}",
    "print(block())",
    "",
  );
  return lines.join("\n");
}

type TxResult = { payload: string; characters: number; storedMeanLambdaNm: number; storedMeanMatches: boolean; wdm: number; oam: number; band: string };
type BlockResult = { blockIndex: number; transactions: Record<string, TxResult>; storedAnchorNm: number; storedAnchorMatches: boolean; coherent: boolean };

function readResult(line: string | undefined): BlockResult | null {
  try { return JSON.parse(line ?? "null") as BlockResult | null; } catch { return null; }
}

/**
 * Builds the program and checks, by running it locally, that WLS derives
 * exactly the block shown. Refuses with a plain reason otherwise.
 */
export function planLedgerBlockProof(chain: readonly LedgerBlock[], blockIndex: number): LedgerProofPlan {
  const block = chain.find(b => b.blockIndex === blockIndex);
  if (!block) return { ok: false, reason: "This block is not in the ledger on this device." };
  if (block.blockIndex === 0) return { ok: false, reason: "The genesis block is a fixed starting point, not computed from a payload, so there is nothing to prove." };
  const previous = chain.find(b => b.blockIndex === blockIndex - 1);
  if (!previous) return { ok: false, reason: "The previous block is missing, so the link cannot be checked." };
  if (block.transactions.some(tx => tx.payload.length > PHOTONIC_LEDGER_MAX_PAYLOAD))
    return { ok: false, reason: `This payload is longer than the ${PHOTONIC_LEDGER_MAX_PAYLOAD.toLocaleString("en")}-character ledger entry limit, so no proof is offered.` };
  let source: string;
  try { source = ledgerBlockProofSource(block, previous.blockWavelengthAnchor); }
  catch { return { ok: false, reason: "This block contains a value that cannot be written into a WLS program." }; }
  if (source.length > VM_MAX_SOURCE_LENGTH) return { ok: false, reason: "This payload is too long for a WLS proof (64 KB program source limit)." };
  let prepared;
  try { prepared = prepareWlsCoreTextBuild(source); }
  catch { return { ok: false, reason: "This payload is too long or unusual for a WLS proof program." }; }
  if (new TextEncoder().encode(prepared.program).length > PORTABLE_PROGRAM_BYTES)
    return { ok: false, reason: "This payload is too long for a portable WLS proof (256 KiB compiled program limit)." };
  let run;
  try { run = prepared.run(); }
  catch (error) {
    return { ok: false, reason: /cycle safety limit/.test((error as Error).message)
      ? "This payload cannot be proven: replaying it would exceed the 2,048-cycle VM limit."
      : "The WLS replay of this block did not complete, so no proof is offered." };
  }
  // The program prints the block result once; read that run's value instead of running it again.
  const r = readResult(run.result.output.at(-1));
  const psi = (t: TxResult) => `Ψ(${t.wdm},${t.oam},H)`;
  const matches = !!r && r.blockIndex === block.blockIndex && r.storedAnchorMatches === true &&
    r.storedAnchorNm === block.blockWavelengthAnchor && r.coherent === block.isValidated &&
    block.transactions.every((tx, i) => {
      const t = r!.transactions[`t${i}`];
      return !!t && t.payload === tx.payload && t.storedMeanMatches === true &&
        t.storedMeanLambdaNm === tx.spectralFingerprint.mean_lambda_nm &&
        psi(t) === tx.psiChannel && t.band === tx.spectralFingerprint.band;
    });
  if (!matches) return { ok: false, reason: "The WLS replay does not match this block as shown, so no proof is offered." };
  return { ok: true, source, program: prepared.program, cycles: run.cycles };
}
