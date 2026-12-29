import { useState, useRef, useEffect, useMemo } from "react";
import { consumeVmSource, receiveVmTabSource } from "@/lib/vm-source-handoff";
import { usePageMeta } from "@/hooks/use-page-meta";
import { useSuppressFloatingTools } from "@/lib/floating-tools-visibility";
import { Link } from "wouter";
import { ArrowLeft, Cpu, Play, StepForward, RotateCcw, Zap, Radio, Database, Activity, FlaskConical, ShieldCheck, CheckCircle2, XCircle, Copy } from "lucide-react";
import { RhythmGrid } from "@/components/spectral-visuals";
import { encodeVMName } from "@shared/wnsp-model";
import { useToast } from "@/hooks/use-toast";
import { assertVmSource, assertLegacyExecutionSource, assertBrowserInstructions, VM_MAX_CYCLES } from "@shared/vm-security";
import { usesWlsCore } from "@shared/wls-core-parser";
import { compileWlsCore, WlsCoreExecution, type CoreProgram, type CoreValue } from "@shared/wls-core-runtime";
import {
  assertCoreProgramLaneTypes,
  compileWlsSpectralGap,
  compileWlsSpectralGapStrict,
  hasWlsSpectralGapHeader,
  runWlsSpectralGap,
  SpectralLaneTypeError,
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  WlsSpectralGapHost,
  type SpectralGapCoreProgram,
  type SpectralLaneDiagnostic,
} from "@shared/wls-spectral-gap-runtime";
import {
  WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
  WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE,
  type WlsStandaloneSelfAuditResult,
} from "@shared/wls-spectral-gap-self-verifier";
import { compilePythonWavelength, translatePython, PYTHON_SUBSET_VERSION } from "@shared/wavelength-python";
import { executePythonWavelength, PythonVMError } from "@shared/wavelength-python-vm";
import { isPythonModule, compilePythonModule, moduleExports, MODULE_PROFILE } from "@shared/wls-python-module";
import { runModuleInWorker } from "@/lib/wls-module-runner";
import { LaunchReviewedBuild } from "@/components/launch-reviewed-build";
import { WlsChannelLab } from "@/components/wls-channel-lab";
import { SourceCharacterMapPanel } from "@/components/source-character-map-panel";
import { EXTENDED_BUILD_PROFILE, extendedBuildSample, hasExtendedBuildHeader, WLS_BUILD_SAMPLE } from "@shared/wls-build-contract";
import { BuildProfileCapabilityError, prepareBuild } from "@shared/wls-build-launch";
import { contractAppBand, contractAppColor } from "@shared/wls-contract-app-label-rule";

function nmToColor(nm: number): string {
  return contractAppColor(nm);
}
function nmToBand(nm: number): string {
  return contractAppBand(nm);
}
function ceEncode(name: string): { nm: number; psi: string; band: string } {
  return encodeVMName(name);
}

interface Ins { off: number; op: number; mnem: string; args: string; nm?: number; ch?: string; cmt: string; gateThreshold?: number; gateHigh?: number; gateLow?: number; qSym?: string; coreProgram?: CoreProgram; spectralGapProgram?: SpectralGapCoreProgram; pythonSource?: string; moduleSource?: string; }

function compileWLS(src: string): Ins[] {
  if (hasWlsSpectralGapHeader(src)) {
    assertVmSource(src);
    const spectral = compileWlsSpectralGap(src);
    return spectral.core.code.map((instruction, index) => ({
      off: index * 8, op: 0x20, mnem: instruction.op,
      args: JSON.stringify(instruction), cmt: `${WLS_SPECTRAL_GAP_RUNTIME_PROFILE} · source line ${instruction.line}`,
      ...(index === 0 ? { coreProgram: spectral.core, spectralGapProgram: spectral } : {}),
    }));
  }
  if (src.startsWith("# WLS-PY/1\n") || src.startsWith("# WLS-PY/1\r\n")) {
    const translated = translatePython(src);
    return compilePythonWavelength(translated).map((i, index) => ({
      off: index * 8, op: 0x21, mnem: i.op, args: JSON.stringify(i.args),
      nm: i.nm, cmt: `WLS-PY/1 · Python line ${i.line}`,
      ...(index === 0 ? {pythonSource: translated} : {}),
    }));
  }
  if (isPythonModule(src)) {
    const code = compilePythonModule(src);
    // Empty modules still have an explicit initialization record.
    return (code.length ? code : [{ op: "PASS", line: 1 }]).map((i, index) => ({
      off: index * 8, op: 0x22, mnem: i.op, args: JSON.stringify(i),
      cmt: `${MODULE_PROFILE} · Python line ${i.line}`,
      ...(index === 0 ? { moduleSource: src } : {}),
    }));
  }
  const extended = hasExtendedBuildHeader(src);
  if (!extended) assertVmSource(src);
  if (src.startsWith(`// ${PYTHON_SUBSET_VERSION} `)) {
    return compilePythonWavelength(src).map((i, index) => ({
      off: index * 8, op: 0x21, mnem: i.op, args: JSON.stringify(i.args),
      nm: i.nm, cmt: `WLS-PY/1 · Python line ${i.line}`,
      ...(index === 0 ? { pythonSource: src } : {}),
    }));
  }
  if (!extended) assertLegacyExecutionSource(src);
  if (!src.trim()) return [];
  if (extended || usesWlsCore(src)) {
    const program = extended ? prepareBuild(EXTENDED_BUILD_PROFILE,src).core! : compileWlsCore(src);
    assertCoreProgramLaneTypes(program);
    return program.code.map((instruction, index) => ({
      off: index * 8, op: 0x20, mnem: instruction.op,
      args: JSON.stringify(instruction), cmt: `${extended ? EXTENDED_BUILD_PROFILE : "WLS-CORE/1"} · source line ${instruction.line}`,
      ...(index === 0 ? { coreProgram: program } : {}),
    }));
  }
  const ins: Ins[] = [];
  let off = 0;
  function add(op: number, mnem: string, args: string, cmt: string, nm?: number, ch?: string, extra?: Partial<Ins>) {
    ins.push({ off, op, mnem, args, nm, ch, cmt, ...extra });
    if (op !== 0x00) off += 8;
  }
  for (const raw of src.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("//") || line.startsWith(";") || line.startsWith("#")) continue;
    const mGate = line.match(/^GATE\(load\s*>\s*(\d+)\s*→\s*(\d+\.?\d*)nm\s*:\s*(\d+\.?\d*)nm\)/);
    if (mGate) {
      const thr = parseInt(mGate[1]); const hi = parseFloat(mGate[2]); const lo = parseFloat(mGate[3]);
      add(0x09, "GATE", `load>${thr} → ${hi}nm : ${lo}nm`, `nonlinear switch · threshold at load=${thr}`, undefined, undefined, { gateThreshold: thr, gateHigh: hi, gateLow: lo });
      continue;
    }
    const m1 = line.match(/^@emit\((\d+\.?\d*)nm,\s*(Ψ\([^)]+\))\)/);
    if (m1) { add(0x03, "EMIT", `λ=${m1[1]}nm  ${m1[2]}`, `emit on ${nmToBand(parseFloat(m1[1]))} band`, parseFloat(m1[1]), m1[2]); continue; }
    const m2 = line.match(/^tune\((\d+\.?\d*)nm\)/);
    if (m2) { add(0x01, "TUNE", `λ=${m2[1]}nm`, `receiver → ${nmToBand(parseFloat(m2[1]))} band`, parseFloat(m2[1])); continue; }
    const m3 = line.match(/^agent\s+(\w+)/);
    if (m3) { const e = ceEncode(m3[1]); add(0x0A, "AGENT", `"${m3[1]}"  ${e.psi}`, `AI agent λ=${e.nm}nm`, e.nm, e.psi); continue; }
    const m4 = line.match(/^fn\s+(\w+)/);
    if (m4) { const e = ceEncode(m4[1]); add(0x07, "LABEL", `${m4[1]}  ${e.psi}`, `fn → λ=${e.nm}nm`, e.nm, e.psi); continue; }
    const m5 = line.match(/^node\.register\("([^"]+)"/);
    if (m5) { const e = ceEncode(m5[1]); add(0x0A, "AGENT", `"${m5[1]}"  ${e.psi}  PUBLIC`, `spectral network node`, e.nm, e.psi); continue; }
    const m6 = line.match(/^oscillate\(([^)]+)\)/);
    if (m6) { add(0x06, "OCS", m6[1].trim(), "non-blocking wave loop"); continue; }
    const m7 = line.match(/^broadcast\(([^)]+)\)/);
    if (m7) { const e = ceEncode(m7[1].replace(/[^a-zA-Z]/g, "") || "data"); add(0x05, "BROAD", m7[1].trim(), `broadcast λ=${e.nm}nm`, e.nm); continue; }
    const m8 = line.match(/^@(\d+\.?\d*)nm\s+let\s+(\w+)\s*:=/);
    if (m8) { add(0x02, "PUSH", `@${m8[1]}nm  "${m8[2]}"`, `bind at λ=${m8[1]}nm`, parseFloat(m8[1])); continue; }
    const m9 = line.match(/^\s*emit\s+(.+)/);
    if (m9) { const e = ceEncode(m9[1].replace(/[^a-zA-Z]/g, "") || "out"); add(0x03, "EMIT", m9[1].trim(), `â† create quantum · λ=${e.nm}nm`, e.nm, undefined, { qSym: "â†" }); continue; }
    // ── WLS v2.0 keywords ──────────────────────────────────────────────────
    // channel / field declarations → PUSH (initialise |0⟩)
    const mChan = line.match(/^\s*(?:channel|field)\s+(\w+)\s*(?::=|=)\s*(.*)/);
    if (mChan) { const e = ceEncode(mChan[1]); add(0x02, "PUSH", `"${mChan[1]}"  |0⟩  ${e.psi}`, `â†|0⟩: initialise Fock vacuum at λ=${e.nm}nm`, e.nm, e.psi, { qSym: "|0⟩" }); continue; }
    // absorb → annihilation operator â
    const mAbs = line.match(/^\s*absorb\s*\(?(.+?)\)?$/);
    if (mAbs) { const e = ceEncode(mAbs[1].replace(/[^a-zA-Z]/g, "") || "ch"); add(0x0C, "ANNIH", mAbs[1].trim(), `â annihilate · λ=${e.nm}nm`, e.nm, undefined, { qSym: "â" }); continue; }
    // observe → number operator n̂ = â†â
    const mObs = line.match(/^\s*(?:\w+\s*:=\s*)?observe\s*\(?(.+?)\)?$/);
    if (mObs) { const e = ceEncode(mObs[1].replace(/[^a-zA-Z]/g, "") || "ch"); add(0x0D, "NHAT", mObs[1].trim(), `n̂ = â†â · measure occupation · λ=${e.nm}nm`, e.nm, undefined, { qSym: "n̂" }); continue; }
    // collapse → extract classical value (wavefunction terminates)
    const mColl = line.match(/^\s*collapse\s*\(?(.+?)\)?$/);
    if (mColl) { const e = ceEncode(mColl[1].replace(/[^a-zA-Z]/g, "") || "ch"); add(0x0E, "COLL", mColl[1].trim(), `collapse |n⟩ → classical value · λ=${e.nm}nm`, e.nm, undefined, { qSym: "⟨n|" }); continue; }
    // entangle → create Bell state |Φ⁺⟩ across two channels
    const mEnt = line.match(/^\s*entangle\s*\((.+?),\s*(.+?)\)/);
    if (mEnt) { const e1 = ceEncode(mEnt[1]); add(0x0F, "ENTGL", `${mEnt[1]} ⊗ ${mEnt[2]}`, `|Φ⁺⟩=(|00⟩+|11⟩)/√2 · λ=${e1.nm}nm`, e1.nm, e1.psi, { qSym: "|Φ⁺⟩" }); continue; }
    // resonate when → conditional on Fock state (JMPZ)
    if (line.match(/^\s*resonate\s+when\b/)) { add(0x08, "JMPZ", line.replace(/^\s*resonate\s+when\s+/, "").trim(), "photon path branch · resonance condition", undefined, undefined, { qSym: "?λ" }); continue; }
    // propagate over → non-blocking wave loop (OCS)
    if (line.match(/^\s*propagate\s+over\b/)) { add(0x06, "OCS", line.replace(/^\s*propagate\s+over\s+/, "").trim(), "non-blocking wave propagation", undefined, undefined, { qSym: "∿" }); continue; }
    // ∿ inline comment → skip
    if (line.startsWith("∿")) continue;
    if (line.startsWith("?λ ")) { add(0x08, "JMPZ", line.slice(3).trim(), "photon path branch"); continue; }
    if (line === "}" || line.match(/^end\b/)) { add(0xFE, "RET", "", "scope end — wave collapses"); continue; }
    throw new Error("Unsupported contract instruction; no logging-only EXEC fallback is allowed.");
  }
  add(0xFF, "HALT", "", "wavefunction terminated");
  assertBrowserInstructions(ins);
  return ins;
}

interface VMState {
  core?: WlsCoreExecution;
  error?: string;
  pc: number;
  registers: { nm: number; name: string; value: string; band: string; fockN: number }[];
  agents: { name: string; nm: number; psi: string; status: "ACTIVE" | "IDLE" }[];
  output: { text: string; nm?: number; type: "emit" | "broad" | "sys" | "agent" | "gate" | "proof" | "annih" | "nhat" | "coll" | "entgl" }[];
  tuned: number;
  halted: boolean;
  cycleCount: number;
  gateResult?: { routed: number; band: string; load: number; threshold: number };
}

function freshState(): VMState {
  return { pc: 0, registers: [], agents: [], output: [], tuned: 520, halted: false, cycleCount: 0 };
}

function extractSelfVerifierAudit(
  core: WlsCoreExecution | undefined,
  spectralGapProgram: SpectralGapCoreProgram | undefined,
): WlsStandaloneSelfAuditResult | null {
  if (!core || !spectralGapProgram || !core.halted || core.error !== null) return null;
  if (!core.result || typeof core.result !== "object" || Array.isArray(core.result)) return null;
  const r = core.result as Record<string, CoreValue>;
  if (r.profile !== WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE) return null;
  return {
    profile: WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
    runtimeProfile: WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
    laneCheckProfile: WLS_SPECTRAL_LANE_CHECK_PROFILE,
    passed: r.passed === true,
    gridBoundariesOk: r.gridBoundariesOk === true,
    ulp512TransitionOk: r.ulp512TransitionOk === true,
    negativeRejectionsOk: r.negativeRejectionsOk === true,
    laneIsolationOk: r.laneIsolationOk === true,
    merkleAnchorsOk: r.merkleAnchorsOk === true,
    tupleBijectionOk: r.tupleBijectionOk === true,
    merkleRoot: String(r.merkleRoot ?? ""),
    checksPassed: Number(r.checksPassed ?? 0),
    checksTotal: Number(r.checksTotal ?? 0),
    cycleCount: core.cycleCount,
    staticLaneDiagnostics: spectralGapProgram.laneCheck.diagnostics.length,
  };
}

function stepVM(state: VMState, ins: Ins[], channelLoad: number): VMState {
  if (state.halted) return state;
  if (state.cycleCount >= VM_MAX_CYCLES) return { ...state, halted: true };
  if (ins[0]?.pythonSource || ins[0]?.moduleSource) throw new Error("This Python profile uses Run All in its bounded Python engine; single-step is not supported.");
  if (ins[0]?.coreProgram) {
    const core = state.core ?? new WlsCoreExecution(
      ins[0].coreProgram,
      ins[0].spectralGapProgram ? { capabilities: new WlsSpectralGapHost().capabilities } : undefined,
    );
    core.step();
    const output: VMState["output"] = core.output.map(text => ({ text, type: "sys" }));
    if (core.halted) output.push({
      text: core.error ? `Execution failed: ${core.error}` : `Result: ${JSON.stringify(core.result)} · HALT (${core.cycleCount} cycles)`,
      type: "sys",
    });
    return {
      ...state, core, error: core.error ?? undefined, halted: core.halted,
      pc: core.pc, cycleCount: core.cycleCount, output,
      registers: [...core.variables].map(([name, value]) => {
        const encoded = ceEncode(name);
        return { name, nm: encoded.nm, band: encoded.band, value: JSON.stringify(value), fockN: typeof value === "string" ? core.channels.get(value) ?? 0 : 0 };
      }),
    };
  }
  if (state.cycleCount >= VM_MAX_CYCLES) return { ...state, halted: true };
  if (state.halted || state.pc >= ins.length) return { ...state, halted: true };
  const i = ins[state.pc];
  const s = { ...state, pc: state.pc + 1, cycleCount: state.cycleCount + 1 };
  s.registers = [...state.registers];
  s.agents = [...state.agents];
  s.output = [...state.output];

  switch (i.op) {
    case 0x01:
      s.tuned = i.nm ?? s.tuned;
      s.output.push({ text: `TUNE → ${i.nm}nm  [${nmToBand(i.nm ?? s.tuned)}]`, nm: i.nm, type: "sys" });
      break;
    case 0x02: {
      s.registers = [...s.registers.filter(r => r.nm !== (i.nm ?? s.tuned))];
      const regName = i.args.match(/"([^"]+)"/)?.[1] ?? "val";
      const isVacuum = i.qSym === "|0⟩";
      s.registers.push({ nm: i.nm ?? s.tuned, name: regName, value: `@${i.nm}nm`, band: nmToBand(i.nm ?? s.tuned), fockN: 0 });
      s.output.push({ text: isVacuum ? `PUSH "${regName}"  |0⟩ ← vacuum initialised  @${i.nm}nm` : `PUSH "${regName}" → register @${i.nm}nm`, nm: i.nm, type: "sys" });
      break;
    }
    case 0x03: {
      const emitNm = i.nm ?? s.tuned;
      s.registers = s.registers.map(r => r.nm === emitNm ? { ...r, fockN: r.fockN + 1 } : r);
      const regAfter = s.registers.find(r => r.nm === emitNm);
      s.output.push({ text: `â†  EMIT  ${i.args}  ${regAfter ? `|${regAfter.fockN - 1}⟩→|${regAfter.fockN}⟩` : ""}`, nm: i.nm, type: "emit" });
      break;
    }
    case 0x0C: {
      const anhNm = i.nm ?? s.tuned;
      const anhReg = s.registers.find(r => r.nm === anhNm);
      if (anhReg && anhReg.fockN > 0) {
        s.registers = s.registers.map(r => r.nm === anhNm ? { ...r, fockN: Math.max(0, r.fockN - 1) } : r);
        const after = s.registers.find(r => r.nm === anhNm);
        s.output.push({ text: `â   ANNIH  ${i.args}  |${anhReg.fockN}⟩→|${after?.fockN ?? 0}⟩  value absorbed`, nm: i.nm, type: "annih" });
      } else {
        s.output.push({ text: `â   ANNIH  ${i.args}  â|0⟩ = 0  (vacuum — nothing to absorb)`, nm: i.nm, type: "annih" });
      }
      break;
    }
    case 0x0D: {
      const obsNm = i.nm ?? s.tuned;
      const obsReg = s.registers.find(r => r.nm === obsNm);
      const n = obsReg?.fockN ?? 0;
      s.output.push({ text: `n̂   NHAT  ${i.args}  n̂|${n}⟩ = ${n}·|${n}⟩  (state preserved)`, nm: i.nm, type: "nhat" });
      break;
    }
    case 0x0E: {
      const collNm = i.nm ?? s.tuned;
      const collReg = s.registers.find(r => r.nm === collNm);
      const cn = collReg?.fockN ?? 0;
      s.registers = s.registers.map(r => r.nm === collNm ? { ...r, fockN: 0 } : r);
      s.output.push({ text: `⟨n| COLL  ${i.args}  |${cn}⟩ → classical ${cn}  (wavefunction collapsed)`, nm: i.nm, type: "coll" });
      break;
    }
    case 0x0F: {
      s.output.push({ text: `|Φ⁺⟩ ENTGL  ${i.args}  (|00⟩+|11⟩)/√2  Bell state created`, nm: i.nm, type: "entgl" });
      break;
    }
    case 0x04:
      s.output.push({ text: `PHASE shift applied → channel coherence updated`, type: "sys" });
      break;
    case 0x05:
      s.output.push({ text: `[BROAD] → ${i.args}`, nm: i.nm, type: "broad" });
      break;
    case 0x06:
      s.output.push({ text: `OCS oscillate(${i.args})  [non-blocking wave loop]`, type: "sys" });
      break;
    case 0x07:
      s.output.push({ text: `LABEL fn ${i.args}  [${i.cmt}]`, nm: i.nm, type: "sys" });
      break;
    case 0x08:
      s.output.push({ text: `?λ ${i.args}  [photon branch evaluated]`, type: "sys" });
      break;
    case 0x09: {
      const thr = i.gateThreshold ?? 5;
      const hiNm = i.gateHigh ?? 468;
      const loNm = i.gateLow ?? 648;
      const fired = channelLoad > thr;
      const routedNm = fired ? hiNm : loNm;
      const routedBand = nmToBand(routedNm);
      s.gateResult = { routed: routedNm, band: routedBand, load: channelLoad, threshold: thr };
      s.output.push({
        text: `GATE  load=${channelLoad} ${fired ? ">" : "≤"} ${thr}  →  ${routedNm}nm [${routedBand}]  ${fired ? "HIGH-LOAD PATH" : "LOW-LOAD PATH"}`,
        nm: routedNm, type: "gate"
      });
      s.output.push({
        text: `      same ψ_in · different load · different output · this is computation`,
        nm: routedNm, type: "proof"
      });
      break;
    }
    case 0x0A: {
      const aName = i.args.match(/"([^"]+)"/)?.[1] ?? "agent";
      if (!s.agents.find(a => a.name === aName)) {
        s.agents.push({ name: aName, nm: i.nm ?? s.tuned, psi: i.ch ?? `Ψ(0,0,H)`, status: "ACTIVE" });
      }
      s.output.push({ text: `AGENT "${aName}" registered at ${i.ch}  λ=${i.nm}nm`, nm: i.nm, type: "agent" });
      break;
    }
    case 0x0B:
      throw new Error("Unsupported EXEC instruction; logging is not execution.");
    case 0xFE:
      s.output.push({ text: `RET  [wave collapses — scope end]`, type: "sys" });
      break;
    case 0xFF:
      s.output.push({ text: `HALT  [wavefunction terminated · ${s.cycleCount} cycles]`, type: "sys" });
      s.halted = true;
      break;
    default:
      break;
  }
  return s;
}

const COMPUTATION_PROOF_SRC = `// COMPUTATION PROOF v1.0
// Claim: same ψ_in, different channel state → different output
// This cannot be achieved by lookup or linear filtering.
//
// Three requirements demonstrated:
//   1. State-dependent output   (GATE reads live channelLoad)
//   2. Non-commutative T        (PUSH then GATE ≠ GATE then PUSH)
//   3. Nonlinearity             (threshold switch — not linear filter)

tune(520nm)

// Bind identical probe signal at LOGIC band
// ψ_in is the same every time — "birdsong" at 520nm
@520nm let ψ_in := probe("birdsong", @520nm)
emit ψ_in

// GATE: nonlinear threshold on channel load
// High load (>5): route to AUTH band  — higher authority, higher energy
// Low load  (≤5): route to STORAGE   — lower authority, lower energy
// Adjust the Channel Load slider to see output diverge
GATE(load > 5 → 468nm : 648nm)

// T1: compress result into authority register
@468nm let auth_path   := AuthBand.compress(ψ_in)
// T2: expand result into storage register
@648nm let store_path  := StorageBand.expand(ψ_in)

// Non-commutativity proof:
// compress(expand(ψ)) ≠ expand(compress(ψ))
// AUTH→STORAGE path ≠ STORAGE→AUTH path
emit auth_path
emit store_path`;

const SAMPLES = [
  { label: "AI Agent",          color: "#a78bfa", src: `tune(540nm)

@emit(541.2nm, Ψ(41,12,V))
agent ReasoningCore {
  @468nm identity := TrustLayer.connect()
  @648nm memory   := VectorStore.new()
  @501nm stream   := StreamParser.new()

  oscillate(Ψ(41,12,V), 0Hz) {
    ?λ identity.verify():
      @540nm let prompt := tune(Ψ(41,12,V))
      @540nm let result := model.infer(prompt)
      emit result
    }
  }
}

node.register("ReasoningCore", @541.2nm)` },
  { label: "Governance Vote",   color: "#2563eb", src: `tune(468nm)

@emit(469.4nm, Ψ(23,44,V))
fn submitProposal(param, newValue, proposerKey) {
  @468nm let proposal := GovernanceRegistry.create()
  emit proposal.id
}

@emit(471.0nm, Ψ(24,0,V))
fn castVote(proposalId, voteYes, voterKey) {
  @468nm let voter  := TrustLayer.verify(voterKey)
  @540nm let weight := SpectralAuth.bandWeight(voter.band)
  @648nm let record := VoteStore.append(proposalId, voteYes, weight)
  emit record
}` },
  { label: "P2P Transfer",      color: "#06b6d4", src: `tune(501nm)

@emit(501.7nm, Ψ(31,17,V))
agent StreamParser {
  @501nm pipeline := ChunkEngine.new(size=512)
  @648nm store    := VectorStore.new()

  oscillate(Ψ(31,17,V), 0Hz) {
    @501nm let chunk   := tune(Ψ(31,17,V))
    @648nm let written := store.append(chunk.data, chunk.seq)
    broadcast(written.ack)
  }
}

node.register("StreamParser", @501.7nm)` },
  { label: "Spectral Wallet",   color: "#ca8a04", src: `tune(468nm)

@emit(468.3nm, Ψ(23,83,V))
agent TrustLayer {
  @648nm ledger  := SpectralDB.connect("transactions")
  @468nm session := SessionStore.new()

  oscillate(Ψ(23,83,V), 0Hz) {
    @468nm let fee := PhysicsEngine.calcFee(req.sender.nm, req.amount)
    @648nm let tx  := ledger.write({ from: req.sender.psi, to: req.recipient.psi, amount: req.amount, fee })
    broadcast(tx)
  }
}

node.register("TrustLayer", @468.3nm)` },
  { label: "Computation Proof", color: "#10b981", src: COMPUTATION_PROOF_SRC },
  { label: "Fock State — â†â", color: "#f59e0b", src: `∿ WLS v2.0 — Fock state execution model
∿ [â,â†]=1 · vacuum |0⟩ is the starting state of every channel
∿ emit = â† (creation)   absorb = â (annihilation)   observe = n̂ = â†â

∿ Declare channels — initialise each to vacuum |0⟩
channel sender   := |0⟩      ∿ AUTH band  468nm
channel receiver := |0⟩      ∿ AUTH band  471nm
channel fee      := |0⟩      ∿ LOGIC band 541nm

∿ Load 5 quanta into sender (apply â† five times)
emit sender
emit sender
emit sender
emit sender
emit sender

∿ Observe occupation without destroying — n̂|5⟩ = 5·|5⟩
observe(sender)

∿ Transfer 3 quanta: absorb from sender, emit into receiver
absorb(sender)
absorb(sender)
absorb(sender)
emit receiver
emit receiver
emit receiver

∿ Observe final states
observe(sender)
observe(receiver)

∿ Deduct 1 quantum for fee
absorb(sender)
emit fee
observe(fee)

∿ Collapse fee channel to classical value
collapse(fee)` },
  { label: "Pure build example", color: "#38bdf8", src: WLS_BUILD_SAMPLE },
  { label: "Python build example", color: "#38bdf8", src: "# WLS-PY/1\nresult = 2 + 3\nprint(result)" },
  { label: "Extended build example", color: "#38bdf8", src: extendedBuildSample },
];

export default function WnspVMPage() {
  useSuppressFloatingTools();
  const { toast } = useToast();
  usePageMeta({
    title: "WNSP Virtual Machine — Browser-Native Bytecode Interpreter",
    description: "The WNSP VM is a browser-native bytecode interpreter for WavelengthScript. Execute instructions step-by-step with each Ψ channel acting as a spectral register. No installation required.",
    canonical: "https://wnsp.io/wnsp-vm",
    ogTitle: "WNSP VM — Browser-Native Bytecode Interpreter",
    ogDescription: "Step-through WavelengthScript bytecode in your browser. Ψ channel registers. Physics-enforced execution. Run CE→SE pipeline output directly.",
    twitterTitle: "WNSP Virtual Machine",
    twitterDescription: "Browser-native WNSP bytecode interpreter. Ψ registers. Step-debug WavelengthScript programs. No install.",
  });
  const [src, setSrc] = useState(SAMPLES[0].src);
  const [instructions, setInstructions] = useState<Ins[]>([]);
  const [vm, setVm] = useState<VMState>(freshState());
  const [loaded, setLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [channelLoad, setChannelLoad] = useState(3);
  const runRef = useRef(false);
  const runEpoch = useRef(0);
  const outputRef = useRef<HTMLDivElement>(null);
  const isProof = src === COMPUTATION_PROOF_SRC;
  const [handoffNotice, setHandoffNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [compileError, setCompileError] = useState<{ message: string; diagnostics?: readonly SpectralLaneDiagnostic[] } | null>(null);
  const [entryField, setEntryField] = useState("");
  const [fieldArgs, setFieldArgs] = useState("[]");
  const [localChannels, setLocalChannels] = useState("{}");
  const coreProgram = instructions[0]?.coreProgram;
  const spectralGapProgram = instructions[0]?.spectralGapProgram;
  const pythonSource = instructions[0]?.pythonSource;
  const moduleSource = instructions[0]?.moduleSource;
  const launchProfile = hasExtendedBuildHeader(src) ? EXTENDED_BUILD_PROFILE :
    src.startsWith("# WLS-PY/1\n") || src.startsWith("# WLS-PY/1\r\n") ? "WLS-PY/1" : "WLS-CORE/1";
  const launchReview = useMemo(() => {
    if (!loaded || (!coreProgram && !(pythonSource && launchProfile === "WLS-PY/1"))) return null;
    try {
      return { program: prepareBuild(launchProfile, src).program };
    } catch (error) {
      return { warning: error instanceof BuildProfileCapabilityError ? error.message :
        "This program could not be prepared for the effect-free server launch profile." };
    }
  }, [coreProgram, pythonSource, loaded, launchProfile, src]);
  const moduleRun = useRef<ReturnType<typeof runModuleInWorker> | null>(null);
  const [moduleClock, setModuleClock] = useState("");
  const [moduleResult, setModuleResult] = useState<Awaited<ReturnType<typeof runModuleInWorker>["promise"]> | null>(null);
  const moduleEntries = useMemo(() => moduleSource ? moduleExports(compilePythonModule(moduleSource)) : [], [moduleSource]);
  useEffect(() => () => moduleRun.current?.cancel(), []);
  function replaceSource(source: string) {
    moduleRun.current?.cancel(); setModuleResult(null);
    setModuleClock("");
    runEpoch.current++;
    runRef.current = false; setRunning(false);
    setSrc(source); setLoaded(false); setInstructions([]); setVm(freshState());
    setHandoffNotice(null); setCompileError(null); setEntryField(""); setFieldArgs("[]"); setLocalChannels("{}");
  }

  function preparedState(state: VMState): VMState {
    if (!coreProgram || state.core) return state;
    if (fieldArgs.length > 65_536 || localChannels.length > 65_536) throw new Error("VM inputs exceed the 64 KB safety limit");
    const args = JSON.parse(fieldArgs), channels = JSON.parse(localChannels);
    if (!Array.isArray(args)) throw new Error("Field arguments must be a JSON array");
    if (!channels || typeof channels !== "object" || Array.isArray(channels) ||
      Object.values(channels).some(value => typeof value !== "number")) throw new Error("Local channels must be a JSON object of numeric occupations");
    const core = new WlsCoreExecution(coreProgram, {
      invocation: entryField ? { name: entryField, args: args as CoreValue[] } : undefined,
      channels,
      ...(spectralGapProgram ? { capabilities: new WlsSpectralGapHost().capabilities } : {}),
    });
    return { ...state, core, pc: core.pc };
  }

  useEffect(() => {
    function acceptSource(source: string) {
      moduleRun.current?.cancel(); setModuleResult(null);
      setModuleClock("");
      runEpoch.current++;
      runRef.current = false;
      setRunning(false);
      setSrc(source);
      setVm(freshState());
      setLoaded(false);
      setInstructions([]);
      setCompileError(null);
      setEntryField(""); setFieldArgs("[]"); setLocalChannels("{}");
      try {
        const program = compileWLS(source);
        setInstructions(program);
        setLoaded(true);
        setHandoffNotice({ error: false, text: `Program received from the WavelengthScript Compiler and compiled for this VM. ${program[0]?.pythonSource ? "Select Run All to execute the bounded Python profile locally; single-step is not supported for this profile." : "Select Step or Run All to execute locally."} No program has run yet.` });
      } catch (error) {
        if (error instanceof SpectralLaneTypeError) {
          setCompileError({ message: error.message, diagnostics: error.diagnostics });
        }
        setHandoffNotice({ error: true, text: `Program received, but it cannot run in this VM: ${(error as Error).message} Encoding previews are not executable programs. Edit the source or return to the Compiler.` });
      }
    }
    const source = consumeVmSource();
    if (source !== null) acceptSource(source);
    const dispose = receiveVmTabSource(acceptSource, text => setHandoffNotice({ error: true, text }));
    return () => { dispose(); runEpoch.current++; runRef.current = false; };
  }, []);

  function loadProgram() {
    moduleRun.current?.cancel(); setModuleResult(null);
    setModuleClock("");
    runEpoch.current++;
    runRef.current = false;
    setRunning(false);
    setCompileError(null);
    let ins: Ins[];
    try { ins = compileWLS(src); }
    catch (error) {
      setLoaded(false);
      setInstructions([]);
      setCompileError(
        error instanceof SpectralLaneTypeError
          ? { message: error.message, diagnostics: error.diagnostics }
          : { message: (error as Error).message },
      );
      toast({ title: "Compilation stopped", description: (error as Error).message, variant: "destructive" });
      return;
    }
    setInstructions(ins);
    setEntryField(""); setFieldArgs("[]"); setLocalChannels("{}");
    setVm(freshState());
    setLoaded(true);
    setRunning(false);
    runRef.current = false;
  }

  function step(current?: VMState, ins?: Ins[]) {
    let s: VMState;
    try { s = preparedState(current ?? vm); }
    catch (error) {
      toast({ title: "Execution stopped", description: (error as Error).message, variant: "destructive" });
      return current ?? vm;
    }
    const i = ins ?? instructions;
    setHandoffNotice(null);
    const next = stepVM(s, i, channelLoad);
    setVm(next);
    setTimeout(() => outputRef.current?.scrollTo({ top: 99999, behavior: "smooth" }), 50);
    return next;
  }

  async function runAll() {
    if (!loaded) return;
    const epoch = ++runEpoch.current;
    if (moduleSource) {
      setHandoffNotice(null); setModuleResult(null); setRunning(true);
      try {
        if (fieldArgs.length > 65_536) throw new Error("Arguments exceed 64 KB");
        const args = JSON.parse(fieldArgs);
        if (!Array.isArray(args)) throw new Error("Arguments must be a JSON array");
        const now = moduleClock.trim() === "" ? undefined : Number(moduleClock);
        if (now !== undefined && (!Number.isFinite(now) || now < 0)) throw new Error("Clock must be non-negative epoch seconds, or empty to deny");
        moduleRun.current = runModuleInWorker(moduleSource, { invocation: entryField ? { name: entryField, args } : undefined, now });
        const result = await moduleRun.current.promise;
        if (epoch !== runEpoch.current) return;
        setModuleResult(result);
        setVm({ ...freshState(), pc: instructions.length, halted: true, cycleCount: result.cycles,
          output: [...result.output.map(text => ({ text, type: "emit" as const })),
            { text: result.invoked ? `${result.invoked} returned:\n${JSON.stringify(result.result, null, 2)}` : "Module initialized; function bodies were not invoked.",
              type: "emit" as const },
            { text: `${MODULE_PROFILE} · HALT (${result.cycles} shared work units)`, type: "sys" }] });
      } catch (error) {
        if (epoch !== runEpoch.current) return;
        setVm({ ...freshState(), halted: true, error: (error as Error).message,
          output: [{ text: `Execution failed: ${(error as Error).message}`, type: "sys" }] });
      } finally { if (epoch === runEpoch.current) setRunning(false); }
      return;
    }
    if (pythonSource) {
      setHandoffNotice(null);
      try {
        const result = executePythonWavelength(pythonSource);
        setVm({
          ...freshState(), pc: instructions.length, halted: true, cycleCount: result.cycles,
          registers: Object.entries(result.variables).map(([name, value]) => {
            const e = ceEncode(name);
            return { name, nm: e.nm, band: e.band, value: JSON.stringify(value), fockN: 0 };
          }),
          output: [...result.output.map(text => ({ text, type: "emit" as const })),
            { text: `WLS-PY/1 · HALT (${result.cycles} cycles)`, type: "sys" }],
        });
      } catch (error) {
        const diagnostics = error instanceof PythonVMError ? error.diagnostics : undefined;
        const message = (error as Error).message;
        setVm({
          ...freshState(), halted: true, error: message, cycleCount: diagnostics?.cycles ?? 0,
          output: [...(diagnostics?.output ?? []).map(text => ({ text, type: "emit" as const })),
            { text: `Execution failed: ${message}`, type: "sys" }],
        });
      }
      runRef.current = false; setRunning(false);
      return;
    }
    runRef.current = true;
    setRunning(true);
    let s: VMState;
    try { s = preparedState(vm); }
    catch (error) {
      setRunning(false); runRef.current = false;
      toast({ title: "Execution stopped", description: (error as Error).message, variant: "destructive" });
      return;
    }
    const i = instructions;
    setHandoffNotice(null);
    while (!s.halted && s.pc < i.length && runRef.current && runEpoch.current === epoch) {
      s = stepVM(s, i, channelLoad);
      setVm({ ...s });
      await new Promise(r => setTimeout(r, 60));
    }
    if (runEpoch.current === epoch) {
      setRunning(false);
      runRef.current = false;
    }
  }

  function reset() {
    moduleRun.current?.cancel(); setModuleResult(null);
    runEpoch.current++;
    setVm(freshState());
    runRef.current = false;
    setRunning(false);
  }

  function runSelfVerifier() {
    moduleRun.current?.cancel(); setModuleResult(null);
    setModuleClock("");
    runEpoch.current++;
    runRef.current = false;
    setRunning(false);
    setHandoffNotice(null);
    setCompileError(null);
    setEntryField(""); setFieldArgs("[]"); setLocalChannels("{}");
    setSrc(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
    try {
      assertVmSource(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
      const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
      const ins: Ins[] = compiled.core.code.map((instruction, index) => ({
        off: index * 8, op: 0x20, mnem: instruction.op,
        args: JSON.stringify(instruction), cmt: `${WLS_SPECTRAL_GAP_RUNTIME_PROFILE} · source line ${instruction.line}`,
        ...(index === 0 ? { coreProgram: compiled.core, spectralGapProgram: compiled } : {}),
      }));
      const { vm: core } = runWlsSpectralGap(compiled);
      const output: VMState["output"] = core.output.map(text => ({ text, type: "sys" }));
      if (core.halted) {
        output.push({
          text: core.error ? `Execution failed: ${core.error}` : `Result: ${JSON.stringify(core.result)} · HALT (${core.cycleCount} cycles)`,
          type: "sys",
        });
      }
      setInstructions(ins);
      setLoaded(true);
      setVm({
        ...freshState(),
        core,
        error: core.error ?? undefined,
        halted: core.halted,
        pc: core.pc,
        cycleCount: core.cycleCount,
        output,
        registers: [...core.variables].map(([name, value]) => {
          const encoded = ceEncode(name);
          return { name, nm: encoded.nm, band: encoded.band, value: JSON.stringify(value), fockN: typeof value === "string" ? core.channels.get(value) ?? 0 : 0 };
        }),
      });
    } catch (error) {
      setLoaded(false);
      setInstructions([]);
      setVm(freshState());
      setCompileError(
        error instanceof SpectralLaneTypeError
          ? { message: error.message, diagnostics: error.diagnostics }
          : { message: (error as Error).message },
      );
      toast({ title: "Self-verifier stopped", description: (error as Error).message, variant: "destructive" });
    }
  }

  const selfVerifierAudit = useMemo(
    () => extractSelfVerifierAudit(vm.core, spectralGapProgram),
    [vm.core, vm.halted, vm.error, spectralGapProgram],
  );

  const auditChecks = selfVerifierAudit
    ? [
        {
          id: "grid-boundaries",
          label: "Grid boundaries",
          ok: selfVerifierAudit.gridBoundariesOk,
          detail: "51-bit IEEE-754 Bins 0 & 127 across [380, 780) nm",
        },
        {
          id: "ulp-512",
          label: "512 nm ULP transition",
          ok: selfVerifierAudit.ulp512TransitionOk,
          detail: "Bin 42 exponent e=8 → e=9 boundary",
        },
        {
          id: "negative-rejections",
          label: "Negative rejections",
          ok: selfVerifierAudit.negativeRejectionsOk,
          detail: "Off-grid, half-ULP, guard-band & non-finite inputs",
        },
        {
          id: "lane-isolation",
          label: "Lane isolation",
          ok: selfVerifierAudit.laneIsolationOk,
          detail: "Orthogonal Lanes 1, 2, 4, 5 & zero-copy slicing",
        },
        {
          id: "merkle-anchors",
          label: "Merkle anchors",
          ok: selfVerifierAudit.merkleAnchorsOk,
          detail: "Deterministic SHA-256 & order-sensitive root",
        },
        {
          id: "tuple-bijection",
          label: "59-bit tuple & frame",
          ok: selfVerifierAudit.tupleBijectionOk,
          detail: "Aux-byte, 59-bit tuple & WLSHT001 frame bijection",
        },
      ]
    : [];

  const cur = loaded ? instructions[vm.pc] : null;
  const opcodeColor: Record<string, string> = {
    TUNE: "#06b6d4", PUSH: "#a78bfa", EMIT: "#f59e0b", BROAD: "#f97316",
    OCS: "#16a34a", LABEL: "#8b00ff", JMPZ: "#dc2626", AGENT: "#0ea5e9",
    GATE: "#10b981", EXEC: "#6b7280", RET: "#4b5563", HALT: "#374151",
    ANNIH: "#06b6d4", NHAT: "#10b981", COLL: "#e879f9", ENTGL: "#f43f5e",
  };

  const loadColor = channelLoad > 5 ? "#10b981" : "#ca8a04";
  const loadBand = channelLoad > 5 ? "HIGH → AUTH band (468nm)" : "LOW → STORAGE band (648nm)";

  return (
    <div className="min-h-screen bg-black text-white flex flex-col" style={{ fontFamily: "monospace" }}>
      <div className="border-b border-white/10 px-6 py-4 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <Link href="/nexus-command">
            <button className="text-white/30 hover:text-white/60 transition-colors" aria-label="Back to Nexus Command"><ArrowLeft size={15} /></button>
          </Link>
          <div className="flex items-center gap-2">
            <Cpu size={13} className="text-violet-400" />
            <h1 className="text-sm font-bold tracking-wider text-violet-400">WNSP Virtual Machine</h1>
            <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
          </div>
          <span className="text-white/20 text-[10px]">Execute WavelengthScript bytecode · Ψ channels as Fock registers · [â,â†]=1 execution model</span>
        </div>
        <div className="flex items-center gap-2">
          {loaded && !vm.halted && <span className="text-[8px] px-2 py-1 rounded border border-emerald-400/30 text-emerald-400/60">PC: {vm.pc}/{instructions.length}</span>}
          {vm.halted && <span className="text-[8px] px-2 py-1 rounded border border-amber-400/30 text-amber-400/60">{vm.error ? "FAILED" : "HALTED"} · {vm.cycleCount} cycles</span>}
          {running && <span className="text-[8px] px-2 py-1 rounded border border-cyan-400/30 text-cyan-400/60 animate-pulse">EXECUTING…</span>}
        </div>
      </div>

      <div className="flex-1 overflow-hidden flex flex-col p-4 gap-4">
        <Link href="/wavelength-lang" className="text-xs text-cyan-300 underline">← WavelengthScript Compiler</Link>
        <WlsChannelLab />
        {handoffNotice && <p role={handoffNotice.error ? "alert" : "status"}
          className={`rounded-lg border p-3 text-sm ${handoffNotice.error ? "border-red-400/40 text-red-200" : "border-cyan-400/30 text-cyan-100"}`}>
          {handoffNotice.text}
        </p>}
        {pythonSource && <p className="text-cyan-200 text-xs p-4" role="note">
          WLS-PY/1: bounded Python computation. Use Run All; single-step is not supported. No imports, network or wallet access.
          {" "}For the shared receipt and Verifier workflow, compile the Python build example with its explicit <code># WLS-PY/1</code> source header.
          Translated compiler output remains local; it is not the original Python source required for a server launch.
        </p>}
        {moduleSource && (
          <section className="rounded-xl border border-cyan-400/30 p-3 space-y-3 text-xs" aria-label="Python module execution">
            <p className="text-cyan-200"><strong>WLS-PY/2 · Protocol module</strong> — local browser worker, exact integers and binary64 floats. No network, filesystem or wallet authority.</p>
            <p className="text-white/60">Choose an exported function to execute its body. Selecting Module initializes definitions only. Maximum 500,000 shared work units, 4,096 items per collection, 8 MiB cumulative allocation and a 5-second worker deadline. Single-step is not supported.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label>Entry point
                <select data-testid="select-vm-module-entry" value={entryField}
                  onChange={event => { reset(); setEntryField(event.target.value); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1">
                  <option value="">Module / initialize definitions only</option>
                  {moduleEntries.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              <label>Arguments · JSON array
                <textarea data-testid="textarea-vm-module-arguments" value={fieldArgs} maxLength={65_536}
                  onChange={event => { reset(); setFieldArgs(event.target.value); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1" />
              </label>
              <label>Optional frozen clock · epoch seconds
                <input data-testid="input-vm-module-clock" value={moduleClock} placeholder="Empty denies clock access"
                  onChange={event => { reset(); setModuleClock(event.target.value); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1" />
                <button className="text-cyan-300 underline mt-1" onClick={() => { reset(); setModuleClock(String(Date.now() / 1000)); }}>Use current time for this run</button>
              </label>
            </div>
            <p className="text-white/60">Class.method entries construct the class with its defaults. For custom construction or keyword arguments, add a Python wrapper function. The explicit clock is frozen throughout a run so hashes and frames can be reproduced. Module execution does not transmit packets or validate physical hardware.</p>
            {running && <button onClick={() => { reset(); setHandoffNotice({ error: false, text: "Module worker cancelled; no result was accepted." }); }} className="border rounded p-2 text-amber-200">Cancel module execution</button>}
            {moduleResult && <div data-testid="module-execution-result" className="space-y-2">
              <p>{moduleResult.invoked ? `Executed: ${moduleResult.invoked}` : "Initialized only"} · {moduleResult.cycles} work units · {moduleResult.allocatedBytes} allocated bytes</p>
              <pre className="overflow-auto max-h-64 whitespace-pre-wrap">{JSON.stringify(moduleResult.result, null, 2)}</pre>
              <details><summary>Dependency execution evidence</summary><pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(moduleResult.dependencies, null, 2)}</pre></details>
            </div>}
          </section>
        )}
        {coreProgram && (
          <section className="rounded-xl border border-cyan-400/30 p-3 space-y-3 text-xs" aria-label="Structured WLS execution">
            <p className="text-cyan-200">
              <strong>{spectralGapProgram ? `${WLS_SPECTRAL_GAP_RUNTIME_PROFILE} · Spectral-gap executable language` : "WLS-CORE/1 · Executable language"}</strong> — bounded local software execution, not a live wallet, on-chain governance or a network connection.
            </p>
            {spectralGapProgram && (
              <p className="text-emerald-300 text-[11px]" data-testid="vm-lane-check-passed">
                Static lane-brand check passed ({WLS_SPECTRAL_LANE_CHECK_PROFILE} · 0 lane violations). Runtime fail-closed handle checks remain active.
              </p>
            )}
            <p className="text-white/60">Module runs define fields without calling their bodies. To execute a body, choose its name and supply its parameters in order. External service calls require an explicitly connected capability and otherwise fail.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label>Entry point
                <select data-testid="select-vm-field" value={entryField}
                  onChange={event => { setEntryField(event.target.value); reset(); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1">
                  <option value="">Module / top-level statements</option>
                  {[...coreProgram.fields].map(([name, field]) => <option key={name} value={name}>{name}({field.params.join(", ")})</option>)}
                </select>
              </label>
              <label>Arguments · JSON array
                <textarea data-testid="textarea-vm-arguments" value={fieldArgs} maxLength={65_536}
                  onChange={event => { setFieldArgs(event.target.value); reset(); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1" />
              </label>
              <label>Local channel occupations · JSON object
                <textarea data-testid="textarea-vm-channels" value={localChannels} maxLength={65_536}
                  onChange={event => { setLocalChannels(event.target.value); reset(); }}
                  className="block w-full bg-black border border-white/30 rounded p-2 mt-1" />
              </label>
            </div>
          </section>
        )}
        {compileError && (
          <div role="alert" data-testid="vm-compile-error" className="border border-red-500/40 bg-red-950/20 rounded-xl p-3 space-y-2 text-xs text-red-200">
            <p className="font-bold">
              {compileError.diagnostics?.length
                ? `Compile-time lane check failed (${WLS_SPECTRAL_LANE_CHECK_PROFILE}) — rejected before any VM instruction executed`
                : "Compilation stopped"}
            </p>
            {compileError.diagnostics?.length ? (
              <ul className="space-y-1 font-mono text-[11px]" data-testid="vm-lane-diagnostics">
                {compileError.diagnostics.map((d, idx) => (
                  <li key={`${d.code}-${d.line}-${idx}`}>
                    <span className="text-amber-300 font-bold">Line {d.line}</span>{" "}
                    <span className="text-red-300">[{d.code}]</span>{" "}
                    <span className="text-white/70">({d.operation}):</span> {d.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{compileError.message}</p>
            )}
          </div>
        )}
        {vm.error && <p role="alert" className="border border-red-500/40 rounded p-3 text-sm text-red-200">{vm.error}</p>}
        {/* Sample picker & one-click self-verifier */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={runSelfVerifier}
            className="flex items-center gap-1.5 text-[10px] font-bold px-3 py-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/80 hover:bg-emerald-500/20 transition-all"
            data-testid="button-run-wls-self-verifier"
          >
            <ShieldCheck size={12} /> Run WLS Self-Verifier
          </button>
          <span className="text-white/20 text-[9px] uppercase tracking-widest">Load program:</span>
          {SAMPLES.map(s => (
            <button key={s.label}
              onClick={() => replaceSource(s.src)}
              className="text-[9px] px-2.5 py-1 rounded-full border transition-all"
              style={{ borderColor: s.color + "40", color: s.color, background: s.color + "10" }}
              data-testid={`button-sample-${s.label.toLowerCase().replace(/\s+/g, "-")}`}
            >{s.label}</button>
          ))}
        </div>

        {/* Structured WLS-CORE-GAP/1 self-verifier audit output */}
        {selfVerifierAudit && (
          <section
            aria-label="WLS self-verifier audit output"
            data-testid="wls-self-verifier-audit"
            className={`rounded-xl border p-3.5 space-y-3 text-xs flex-shrink-0 ${
              selfVerifierAudit.passed
                ? "border-emerald-400/40 bg-emerald-950/20"
                : "border-red-500/40 bg-red-950/20"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <ShieldCheck size={14} className={selfVerifierAudit.passed ? "text-emerald-400" : "text-red-400"} />
                <span className="font-bold text-white/90">{selfVerifierAudit.profile}</span>
                <span
                  data-testid="wls-self-verifier-status"
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    selfVerifierAudit.passed
                      ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                      : "border-red-400/50 bg-red-500/15 text-red-300"
                  }`}
                >
                  {selfVerifierAudit.passed ? "PASS" : "FAIL"} · {selfVerifierAudit.checksPassed}/{selfVerifierAudit.checksTotal} checks
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap text-[10px] text-white/60">
                <span>{selfVerifierAudit.runtimeProfile}</span>
                <span>·</span>
                <span>{selfVerifierAudit.laneCheckProfile} ({selfVerifierAudit.staticLaneDiagnostics} violations)</span>
                <span>·</span>
                <span>{selfVerifierAudit.cycleCount} cycles</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {auditChecks.map(check => (
                <div
                  key={check.id}
                  data-testid={`audit-check-${check.id}`}
                  className={`rounded-lg border p-2.5 space-y-1 ${
                    check.ok
                      ? "border-emerald-400/30 bg-black/40"
                      : "border-red-500/40 bg-red-950/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-bold text-[11px] text-white/90">{check.label}</span>
                    <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${check.ok ? "text-emerald-300" : "text-red-300"}`}>
                      {check.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                      {check.ok ? "PASS" : "FAIL"}
                    </span>
                  </div>
                  <p className="text-[10px] text-white/55 leading-snug">{check.detail}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-[11px]">
              <span className="text-white/50 uppercase tracking-wider text-[9px] flex-shrink-0">Merkle root (SHA-256):</span>
              <code data-testid="wls-self-verifier-merkle-root" className="text-cyan-300 font-mono break-all select-all flex-1">
                {selfVerifierAudit.merkleRoot}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(selfVerifierAudit.merkleRoot).then(
                    () => toast({ title: "Copied Merkle root", description: selfVerifierAudit.merkleRoot }),
                    () => toast({ title: "Copy failed", description: "Select the hash text to copy manually.", variant: "destructive" }),
                  );
                }}
                className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded border border-white/15 text-white/60 hover:text-white/90 hover:border-white/30 transition-colors flex-shrink-0"
                data-testid="button-copy-merkle-root"
              >
                <Copy size={10} /> Copy
              </button>
            </div>

            <p className="text-[10px] text-white/45">
              Executed locally in {selfVerifierAudit.runtimeProfile} under strict {selfVerifierAudit.laneCheckProfile} with zero foreign-language dependencies. Verifies deterministic software encoding, lane isolation, and structural Merkle anchoring only — not a cryptographic primitive.
            </p>
          </section>
        )}

        {/* Computation Proof channel load control */}
        {isProof && (
          <div className="border border-emerald-400/20 rounded-xl px-4 py-3 flex flex-wrap items-center gap-3 sm:gap-6 flex-shrink-0" style={{ background: "rgba(16,185,129,0.04)" }}>
            <div className="flex items-center gap-2 flex-shrink-0">
              <FlaskConical size={11} className="text-emerald-400" />
              <span className="text-emerald-400 text-[9px] uppercase tracking-widest font-bold">Computation Proof</span>
            </div>
            <div className="flex items-center gap-3 flex-1 min-w-[180px]">
              <span className="text-white/40 text-[9px] flex-shrink-0">Channel Load:</span>
              <input
                type="range" min={0} max={10} step={1} value={channelLoad}
                onChange={e => { setChannelLoad(parseInt(e.target.value)); if (loaded) reset(); }}
                className="flex-1 accent-emerald-400"
                data-testid="slider-channel-load"
              />
              <span className="font-bold text-[11px] flex-shrink-0" style={{ color: loadColor }}>{channelLoad}/10</span>
            </div>
            <div className="text-[9px] flex-shrink-0" style={{ color: loadColor }}>{loadBand}</div>
            <div className="text-white/20 text-[8px] flex-shrink-0">Same ψ_in · vary load · watch output diverge</div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-5 gap-4 min-h-0">
          {/* Left: source + controls */}
          <div className="lg:col-span-2 flex flex-col gap-3 min-h-0 min-w-0">
            <div className="border border-white/10 rounded-xl overflow-hidden flex-1 flex flex-col min-h-[200px] lg:min-h-0" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="px-3 py-2 border-b border-white/5 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
                <span className="text-white/30 text-[9px] uppercase tracking-widest">WavelengthScript Source</span>
                <button onClick={loadProgram} data-testid="button-vm-compile" className="flex items-center gap-1.5 text-[9px] px-2.5 py-1 rounded-lg border border-violet-400/40 text-violet-400 hover:border-violet-400/70 transition-all">
                  <Cpu size={9} /> Compile & Load
                </button>
              </div>
              <textarea
                className="flex-1 min-h-[160px] bg-transparent p-3 text-[11px] text-white/80 outline-none resize-none font-mono leading-relaxed lg:min-h-0"
                value={src}
                onChange={e => replaceSource(e.target.value)}
                spellCheck={false}
                data-testid="textarea-vm-source"
              />
            </div>
            <SourceCharacterMapPanel source={src} label="VM source" fileStem="wnsp-vm" testId="vm-character-map" />

            {/* Controls */}
            <div className="flex flex-wrap gap-2">
              <button onClick={() => step()} disabled={!loaded || vm.halted || running || !!pythonSource || !!moduleSource}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-cyan-400/40 text-cyan-400 text-[10px] font-bold hover:border-cyan-400/70 disabled:opacity-30 transition-all"
                data-testid="button-vm-step">
                <StepForward size={11} /> Step
              </button>
              <button onClick={runAll} disabled={!loaded || vm.halted || running}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-400/40 text-emerald-400 text-[10px] font-bold hover:border-emerald-400/70 disabled:opacity-30 transition-all"
                data-testid="button-vm-run">
                <Play size={11} /> {running ? "Running…" : "Run All"}
              </button>
              <button onClick={reset} className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/15 text-white/40 text-[10px] hover:text-white/60 transition-all"
                data-testid="button-vm-reset">
                <RotateCcw size={11} /> Reset
              </button>
            </div>

            {/* Spectral grid of source code */}
            {src.trim() && (
              <div className="overflow-hidden">
                <RhythmGrid text={src.slice(0, 80)} title="Source Spectral Grid" showWavelengthData={false} />
              </div>
            )}

            {/* Gate result panel — only for computation proof */}
            {isProof && vm.gateResult && (
              <div className="border rounded-xl p-3 space-y-2" style={{ borderColor: nmToColor(vm.gateResult.routed) + "40", background: nmToColor(vm.gateResult.routed) + "08" }}>
                <div className="text-[9px] uppercase tracking-widest text-white/30 mb-1 flex items-center gap-1"><FlaskConical size={9} /> Gate Decision</div>
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full" style={{ background: nmToColor(vm.gateResult.routed) }} />
                  <span className="text-[10px] font-bold" style={{ color: nmToColor(vm.gateResult.routed) }}>{vm.gateResult.routed}nm · {vm.gateResult.band}</span>
                </div>
                <div className="text-[9px] text-white/40">load={vm.gateResult.load} {vm.gateResult.load > vm.gateResult.threshold ? ">" : "≤"} threshold={vm.gateResult.threshold}</div>
                <div className="text-[8px] text-white/25 border-t border-white/5 pt-2 mt-1">
                  Identical ψ_in. Channel load changed. Output diverged.<br />
                  A lookup returns the same value. This did not.
                </div>
              </div>
            )}

            {/* Registers */}
            <div className="border border-white/10 rounded-xl p-3" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="text-white/25 text-[9px] uppercase tracking-widest mb-2 flex items-center gap-1"><Database size={9} /> Fock Registers ({vm.registers.length})</div>
              {vm.registers.length === 0 ? (
                <div className="text-white/15 text-[9px]">No registers bound — vacuum |0,0,…⟩</div>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {vm.registers.map(r => {
                    const col = nmToColor(r.nm);
                    const bars = Math.min(r.fockN, 6);
                    return (
                      <div key={`${r.name}-${r.nm}`} className="flex items-center gap-2 text-[9px]">
                        <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: col }} />
                        <span className="font-bold w-14 flex-shrink-0" style={{ color: col }}>{r.nm}nm</span>
                        <span className="text-white/40 flex-shrink-0 w-16 truncate">{r.name}</span>
                        {/* |n⟩ Fock state */}
                        <span className="font-mono font-bold text-[10px] flex-shrink-0" style={{ color: r.fockN === 0 ? "#374151" : col }}>|{r.fockN}⟩</span>
                        {/* occupation bars */}
                        <div className="flex gap-px flex-shrink-0">
                          {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="w-1.5 h-1.5 rounded-sm" style={{ background: i < bars ? col : col + "18" }} />
                          ))}
                        </div>
                        <span className="text-white/15 text-[8px] ml-auto">[{r.band}]</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Agents */}
            <div className="border border-white/10 rounded-xl p-3" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="text-white/25 text-[9px] uppercase tracking-widest mb-2 flex items-center gap-1"><Radio size={9} /> Agent Registry ({vm.agents.length})</div>
              {vm.agents.length === 0 ? (
                <div className="text-white/15 text-[9px]">No agents registered</div>
              ) : (
                <div className="space-y-1">
                  {vm.agents.map(a => (
                    <div key={a.name} className="flex items-center gap-2 text-[9px]">
                      <div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: nmToColor(a.nm) }} />
                      <span className="font-bold" style={{ color: nmToColor(a.nm) }}>{a.name}</span>
                      <span className="text-white/25">{a.psi}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Middle: instruction list */}
          <div className="lg:col-span-2 flex flex-col min-h-0 min-w-0">
            <div className="border border-white/10 rounded-xl overflow-hidden flex flex-col min-h-0" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="px-3 py-2 border-b border-white/5 flex-shrink-0">
                <span className="text-white/30 text-[9px] uppercase tracking-widest">Instruction Stream — {instructions.length} instructions</span>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5 min-h-0">
                {instructions.length === 0 ? (
                  <div className="text-white/15 text-[10px] text-center py-16">Load a program to see instructions</div>
                ) : instructions.map((i, idx) => {
                  const isCurrent = loaded && idx === vm.pc && !vm.halted;
                  const isDone = loaded && idx < vm.pc;
                  const col = opcodeColor[i.mnem] ?? "#6b7280";
                  const isHalt = i.op === 0xFF;
                  const isGate = i.op === 0x09;
                  return (
                    <div key={idx}
                      className={`flex items-start gap-2 px-2 py-1 rounded text-[9px] transition-all ${isCurrent ? "border border-violet-400/40" : isGate ? "border border-emerald-400/20" : "border border-transparent"}`}
                      style={{ background: isCurrent ? "rgba(139,0,255,0.12)" : isGate ? "rgba(16,185,129,0.05)" : isDone ? "rgba(255,255,255,0.01)" : "transparent" }}
                      data-testid={`instruction-${idx}`}
                    >
                      <span className="text-white/20 w-8 flex-shrink-0 text-right font-mono">{idx.toString().padStart(3, "0")}</span>
                      {isCurrent && <span className="text-violet-400 flex-shrink-0">▶</span>}
                      <span className={`font-bold flex-shrink-0 w-12 ${isDone ? "opacity-40" : ""}`} style={{ color: col }}>{i.mnem}</span>
                      <span className="text-white/50 break-all whitespace-pre-wrap flex-1">{i.args}</span>
                      {i.nm && <div className="w-2 h-2 rounded-full flex-shrink-0 mt-0.5" style={{ background: nmToColor(i.nm), opacity: isDone ? 0.3 : 1 }} />}
                      {isHalt && <Zap size={9} className="text-amber-400/50 flex-shrink-0" />}
                      {isGate && !isDone && <FlaskConical size={9} className="text-emerald-400/60 flex-shrink-0" />}
                    </div>
                  );
                })}
              </div>
              {launchReview?.warning
                ? <p className="border-t border-white/10 p-3 text-xs text-amber-200" role="status">
                    {launchReview.warning} Use Run All to test locally, or compile a Python, Pure or Extended build example for a server receipt.
                  </p>
                : launchReview?.program && !entryField && fieldArgs === "[]" && localChannels === "{}"
                ? <LaunchReviewedBuild snapshot={{ profile:launchProfile, source: src, program: launchReview.program }}
                    unavailable="Compile a supported effect-free build to launch." />
                : <p className="border-t border-white/10 p-3 text-xs text-gray-400">
                    Launch supports original Python source with a # WLS-PY/1 header and pure, top-level WLS-CORE/1 programs without custom inputs.
                    The explicit WLS-CORE-LAUNCH/2 profile raises the source limit to 128 KiB.
                    Compile a build example to use the same private receipt → proof → optional public block → WLS Verifier workflow as CE→SE.
                    Other profiles and custom-input runs remain local; they do not create a server receipt or a replayable proof.
                  </p>}
            </div>
          </div>

          {/* Right: output stream */}
          <div className="lg:col-span-1 flex flex-col min-h-0 min-w-0">
            <div className="border border-white/10 rounded-xl overflow-hidden flex flex-col min-h-0" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="px-3 py-2 border-b border-white/5 flex items-center justify-between flex-shrink-0">
                <span className="text-white/30 text-[9px] uppercase tracking-widest">Output Stream</span>
                <Activity size={9} className="text-white/20" />
              </div>
              <div ref={outputRef} className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
                {vm.output.length === 0 ? (
                  <div className="text-white/15 text-[9px] text-center py-8">No output yet</div>
                ) : vm.output.map((o, idx) => {
                  const col = o.type === "emit" ? "#f59e0b"
                    : o.type === "annih" ? "#06b6d4"
                    : o.type === "nhat" ? "#10b981"
                    : o.type === "coll" ? "#e879f9"
                    : o.type === "entgl" ? "#f43f5e"
                    : o.type === "broad" ? "#f97316"
                    : o.type === "agent" ? "#0ea5e9"
                    : o.type === "gate" ? "#10b981"
                    : o.type === "proof" ? "#6ee7b7"
                    : "#4b5563";
                  return (
                    <div key={idx} className="text-[8.5px] font-mono leading-relaxed border-l-2 pl-2" style={{ borderColor: col + "60", color: o.nm ? (o.type === "proof" ? "#6ee7b7" : nmToColor(o.nm)) : col }}>
                      {o.text}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Current instruction detail */}
        {cur && !vm.halted && (
          <div className="border border-violet-400/20 rounded-xl px-4 py-3 flex items-center gap-4 flex-shrink-0" style={{ background: "rgba(139,0,255,0.05)" }}>
            <div className="text-violet-400/50 text-[9px] uppercase tracking-widest flex-shrink-0">Next instruction</div>
            <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: cur.nm ? nmToColor(cur.nm) : cur.op === 0x09 ? "#10b981" : "#6b7280" }} />
            <span className="font-bold text-[11px]" style={{ color: opcodeColor[cur.mnem] ?? "#6b7280" }}>{cur.mnem}</span>
            <span className="text-white/50 text-[10px]">{cur.args}</span>
            <span className="text-white/20 text-[9px] ml-auto">{cur.cmt}</span>
            {cur.op === 0x09 && <span className="text-[9px] text-emerald-400/60">load={channelLoad} · threshold={cur.gateThreshold}</span>}
            {cur.nm && cur.op !== 0x09 && <span className="text-[9px] font-bold" style={{ color: nmToColor(cur.nm) }}>{cur.nm}nm · {nmToBand(cur.nm)}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
