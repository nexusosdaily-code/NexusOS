import { beforeEach, expect, it } from "vitest";
import { LambdaStateMachine, type LedgerBlock } from "@/utils/lambda-state";
import { loadPhotonicLedger, savePhotonicLedger, PHOTONIC_LEDGER_MAX_PAYLOAD } from "./photonic-ledger-store";
import { LEDGER_PROOF_PROFILE, ledgerBlockProofSource, planLedgerBlockProof } from "./photonic-ledger-proof";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { prepareBuild } from "@shared/wls-build-launch";
import { prepareWlsCoreTextBuild, WLS_CORE_TEXT_PROFILE } from "@shared/wls-core-text";
import { BAND_RULE_SOURCE } from "@shared/wls-band-rule";
import { WDM_RULE_SOURCE } from "@shared/wls-wdm-rule";
import { COHERENCE_RULE_SOURCE } from "@shared/wls-coherence-rule";
import { VM_MAX_CYCLES } from "@shared/vm-security";

beforeEach(() => { localStorage.clear(); });
const body = (s: string) => s.replace(/^WLS-CORE\/1\n/, "").trimEnd();
const printed = (output: string[]) => JSON.parse(output.at(-1)!);

/**
 * The previous WLS-CORE/1 generator, kept here as the reference: one program line
 * per character, with the character codes supplied by the host.
 */
function unrolledSource(block: LedgerBlock, previousAnchorNm: number): string {
  const lines = ["WLS-CORE/1", body(BAND_RULE_SOURCE), body(WDM_RULE_SOURCE), body(COHERENCE_RULE_SOURCE),
    "ceBaseNm := 380", "ceStepNm := 3.125",
    "field within3dp(stored, exact) {", "d := stored - exact", "resonate when d < 0 {", "d := 0 - d", "}", "collapse d <= 0.0005", "}"];
  block.transactions.forEach((tx, i) => {
    const codes = [...tx.payload].map(ch => ch.charCodeAt(0));
    const stored = tx.spectralFingerprint.mean_lambda_nm;
    lines.push(`field tx${i}() {`, "lambdaSum := 0", "codeSum := 0");
    for (const code of codes) lines.push(`lambdaSum := lambdaSum + (ceBaseNm + (${code} % 128) * ceStepNm)`, `codeSum := codeSum + ${code}`);
    lines.push(`mean := lambdaSum / ${codes.length}`,
      `collapse { characters: ${codes.length}, meanLambdaNm: mean, storedMeanLambdaNm: ${stored}, storedMeanMatches: within3dp(${stored}, mean), wdm: wdm(mean), oam: codeSum % 50, band: band(mean).name }`, "}");
  });
  lines.push("field block() {", "anchorSum := 0");
  block.transactions.forEach((_, i) => lines.push(`t${i} := tx${i}()`, `anchorSum := anchorSum + t${i}.storedMeanLambdaNm`));
  lines.push(`anchorNm := anchorSum / ${block.transactions.length}`, `link := check(anchorNm, ${previousAnchorNm})`,
    `collapse { transactions: { ${block.transactions.map((_, i) => `t${i}: t${i}`).join(", ")} }, anchorNm: anchorNm, storedAnchorMatches: within3dp(${block.blockWavelengthAnchor}, anchorNm), driftNm: link.drift, coherent: link.within }`,
    "}", "print(block())", "");
  return lines.join("\n");
}

function chainOf(...payloads: string[]) {
  const machine = new LambdaStateMachine();
  for (const p of payloads) machine.commitBlock([machine.compileTransaction(p)]);
  return machine.getChain();
}

it("exports a reloaded block as a WLS build that the Verifier replay reproduces exactly", () => {
  const commits = [
    { payload: "Kia ora", timestamp: 1796191568000 },
    { payload: 'He said "kia ora"\\ ā 🌊\t', timestamp: 1796191569000 },
  ];
  expect(savePhotonicLedger(commits)).toBeNull();
  const { machine } = loadPhotonicLedger();
  const chain = machine.getChain();
  const plan = planLedgerBlockProof(chain, 2);
  if (!plan.ok) throw new Error(plan.reason);
  expect(LEDGER_PROOF_PROFILE).toBe(WLS_CORE_TEXT_PROFILE);
  // The program the server would record is the one the Verifier replays.
  expect(prepareWlsCoreTextBuild(plan.source).program).toBe(plan.program);
  const replay = executePortableBuild(plan.program, LEDGER_PROOF_PROFILE);
  expect(replay.cycles).toBe(plan.cycles);
  const result = printed(replay.result.output);
  expect(result).toMatchObject({
    kind: "photonic-ledger-demonstration-block", blockIndex: 2, previousAnchorNm: chain[1].blockWavelengthAnchor,
    storedAnchorNm: chain[2].blockWavelengthAnchor, storedAnchorMatches: true, coherent: chain[2].isValidated,
  });
  const t0 = result.transactions.t0, tx = chain[2].transactions[0];
  expect(t0.payload).toBe(tx.payload);
  expect(`Ψ(${t0.wdm},${t0.oam},H)`).toBe(tx.psiChannel);
  expect(t0.band).toBe(tx.spectralFingerprint.band);
  expect(t0.storedMeanMatches).toBe(true);
  expect(result.notProven).toMatch(/real time/);
  expect(result.notProven).toMatch(/transaction ID and block fingerprint/);
  // Device time, transaction ID and fingerprint are not in the program.
  expect(plan.program).not.toContain(String(commits[1].timestamp));
  expect(plan.program).not.toContain(tx.txId);
  // The payload is read by WLS, not written out as one line per character.
  expect(plan.source).toContain("text_code_sum(payload, item, stop, 128)");
  expect(plan.source).not.toMatch(/lambdaSum \+ \(ceBaseNm \+ \(\d+/);
});

it("reuses the migrated WLS rule sources verbatim", () => {
  const source = ledgerBlockProofSource(chainOf("WNSP")[1], 380);
  for (const rule of [BAND_RULE_SOURCE, WDM_RULE_SOURCE, COHERENCE_RULE_SOURCE]) expect(source).toContain(body(rule));
});

it("gives exactly the same block values as the previous unrolled WLS-CORE/1 proof for short text", () => {
  const payloads = ["Kia ora", 'He said "kia ora"\\ ā 🌊\t', "a".repeat(129), "\ud800 lone", "𝔘nicode 😀😀 é e\u0301", "~\u007f\u0001x"];
  const chain = chainOf(...payloads);
  for (let i = 1; i < chain.length; i++) {
    const legacy = prepareBuild("WLS-CORE/1", unrolledSource(chain[i], chain[i - 1].blockWavelengthAnchor)).run();
    const plan = planLedgerBlockProof(chain, i);
    if (!plan.ok) throw new Error(plan.reason);
    const looped = printed(executePortableBuild(plan.program, LEDGER_PROOF_PROFILE).result.output);
    const old = printed(legacy.result.output);
    const { payload, ...rest } = looped.transactions.t0;
    expect(payload).toBe(payloads[i - 1]);
    expect(rest).toEqual(old.transactions.t0);
    for (const key of ["anchorNm", "storedAnchorMatches", "driftNm", "coherent"]) expect(looped[key], key).toEqual(old[key]);
  }
});

it("proves entries at the full 4,096-character ledger limit within the 2,048-cycle budget", () => {
  const full = [
    "a".repeat(PHOTONIC_LEDGER_MAX_PAYLOAD),
    "ā🌊x".repeat(1024),                                   // 4,096 UTF-16 units, 3,072 characters
    '"\\'.repeat(PHOTONIC_LEDGER_MAX_PAYLOAD / 2),         // every character needs escaping
    "x" + "\u0001".repeat(PHOTONIC_LEDGER_MAX_PAYLOAD - 1), // longest escape form
  ];
  const chain = chainOf(...full);
  for (let i = 1; i < chain.length; i++) {
    expect(full[i - 1].length).toBe(PHOTONIC_LEDGER_MAX_PAYLOAD);
    const plan = planLedgerBlockProof(chain, i);
    if (!plan.ok) throw new Error(`${i}: ${plan.reason}`);
    expect(plan.cycles).toBeLessThanOrEqual(VM_MAX_CYCLES);
    const replay = executePortableBuild(plan.program, LEDGER_PROOF_PROFILE);
    expect(replay.cycles).toBe(plan.cycles);
    const result = printed(replay.result.output);
    const tx = chain[i].transactions[0];
    expect(result.transactions.t0.payload).toBe(full[i - 1]);
    expect(result.transactions.t0.characters).toBe([...full[i - 1]].length);
    expect(`Ψ(${result.transactions.t0.wdm},${result.transactions.t0.oam},H)`).toBe(tx.psiChannel);
    expect(result.storedAnchorMatches).toBe(true);
  }
});

it("refuses the genesis block, entries over the limits and blocks that do not match", () => {
  const machine = new LambdaStateMachine();
  machine.commitBlock([machine.compileTransaction("a".repeat(PHOTONIC_LEDGER_MAX_PAYLOAD))]);
  machine.commitBlock([machine.compileTransaction("a".repeat(PHOTONIC_LEDGER_MAX_PAYLOAD + 1))]);
  // Several full entries in one block exceed the cycle budget: still refused, never truncated.
  machine.commitBlock(Array.from({ length: 4 }, () => machine.compileTransaction("b".repeat(PHOTONIC_LEDGER_MAX_PAYLOAD))));
  const chain = machine.getChain();
  expect(planLedgerBlockProof(chain, 0)).toMatchObject({ ok: false, reason: expect.stringMatching(/genesis/) });
  expect(planLedgerBlockProof(chain, 1).ok).toBe(true);
  expect(planLedgerBlockProof(chain, 2)).toMatchObject({ ok: false, reason: expect.stringMatching(/4,096-character/) });
  expect(planLedgerBlockProof(chain, 3)).toMatchObject({ ok: false, reason: expect.stringMatching(/2,048-cycle/) });
  const altered = chain.map(b => ({ ...b }));
  altered[1] = { ...altered[1], isValidated: !altered[1].isValidated };
  expect(planLedgerBlockProof(altered, 1)).toMatchObject({ ok: false, reason: expect.stringMatching(/does not match/) });
  expect(planLedgerBlockProof(chain, 9).ok).toBe(false);
});

it("leaves the WLS-CORE/1 profile unchanged: the old unrolled program still stops after 129 characters", () => {
  const chain = chainOf("a".repeat(129), "a".repeat(130));
  expect(prepareBuild("WLS-CORE/1", unrolledSource(chain[1], chain[0].blockWavelengthAnchor)).run().cycles).toBeLessThanOrEqual(VM_MAX_CYCLES);
  expect(() => prepareBuild("WLS-CORE/1", unrolledSource(chain[2], chain[1].blockWavelengthAnchor)).run()).toThrow();
  // The new looped program is not a WLS-CORE/1 build.
  expect(() => prepareBuild("WLS-CORE/1", ledgerBlockProofSource(chain[1], chain[0].blockWavelengthAnchor)).run()).toThrow();
});

it("changes the replayed result when the WLS rules change, so the answer comes from the program", () => {
  const source = ledgerBlockProofSource(chainOf("Kia ora")[1], 380);
  const edited = prepareWlsCoreTextBuild(source.replace("ceStepNm := 3.125", "ceStepNm := 3.5")).run();
  const original = prepareWlsCoreTextBuild(source).run();
  expect(printed(edited.result.output).transactions.t0.storedMeanMatches).toBe(false);
  expect(printed(original.result.output).transactions.t0.storedMeanMatches).toBe(true);
  // Reading a different window changes the OAM channel: the codes come from the WLS text functions.
  const shifted = prepareWlsCoreTextBuild(source.replace("text_code_sum(payload, item, stop, 65536)", "text_code_sum(payload, item, stop, 65536) + 1")).run();
  expect(printed(shifted.result.output).transactions.t0.oam).toBe((printed(original.result.output).transactions.t0.oam + 1) % 50);
});
