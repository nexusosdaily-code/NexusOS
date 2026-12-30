/**
 * Local, synthetic CPU benchmarks only. Does not start the application, connect
 * to a database, call providers, or dispatch the VM's collected side effects.
 * Run: node_modules/.bin/tsx scripts/performance-baseline.ts
 * Timings are diagnostic observations, not CI pass/fail thresholds.
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  ceEncode, compileWLS, freshVM, runToHalt, stepVM,
  type ExecutionResult, type StepEffect,
} from "../server/wnsp_vm";
import { VM_MAX_CYCLES } from "../shared/vm-security";
import { translatePython } from "../shared/wavelength-python";
import { executePythonWavelength } from "../shared/wavelength-python-vm";
import { searchUnicodeNames } from "../shared/unicode-character-names";

const rows: { workload: string; medianMs: number; p95Ms: number }[] = [];
function record(workload: string, samples: number[]) {
  samples.sort((a, b) => a - b);
  rows.push({
    workload,
    medianMs: Number(samples[15].toFixed(3)),
    p95Ms: Number(samples[29].toFixed(3)),
  });
}
// Reproduce the former run-to-completion driver using public immutable steps.
// This permits same-process comparison without dispatching any side effects.
function immutableRun(source: string): ExecutionResult {
  const instructions = compileWLS(source);
  const channel = ceEncode(source.slice(0, 32) || "contract");
  let state = freshVM();
  const effects: StepEffect[] = [];
  while (!state.halted && state.cycleCount < VM_MAX_CYCLES) {
    const next = stepVM(state, instructions, 0);
    state = next.state;
    if (next.effect) effects.push(next.effect);
  }
  const truncated = !state.halted;
  if (truncated) state.output.push({
    text: `TRUNCATED — execution capped at ${VM_MAX_CYCLES} cycles`, type: "err",
  });
  return {
    instructions, output: state.output, registers: state.registers, agents: state.agents,
    cycleCount: state.cycleCount, halted: state.halted, psiChannel: channel.psi,
    wavelengthNm: channel.nm, effects: state.halted ? effects : [],
    instructionCount: instructions.filter(i => i.op !== 0x00).length,
    truncated, stateDelta: state.halted ? state.kvDirty : {},
  };
}
function measure(workload: string, operation: () => void) {
  for (let i = 0; i < 8; i++) operation();
  const samples: number[] = [];
  for (let i = 0; i < 31; i++) {
    const start = performance.now();
    operation();
    samples.push(performance.now() - start);
  }
  record(workload, samples);
}

function compareRuns(size: number, source: string) {
  const workloads = [
    { label: `WLS legacy immutable full run: ${size} emissions`, run: () => immutableRun(source) },
    { label: `WLS fast full run: ${size} emissions`, run: () => runToHalt(source, 0) },
  ];
  for (let i = 0; i < 16; i++) for (const workload of workloads) workload.run();
  const samples: number[][] = [[], []];
  for (let i = 0; i < 31; i++) {
    // Alternate first runner to reduce systematic warmup/order bias.
    for (const index of i % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      workloads[index].run();
      samples[index].push(performance.now() - start);
    }
  }
  workloads.forEach((workload, index) => record(workload.label, samples[index]));
}

for (const size of [100, 400, 800]) {
  const source = Array(size).fill("@emit(520nm, Ψ(52,3,V))").join("\n");
  const instructions = compileWLS(source);
  assert.equal(instructions.filter(instruction => instruction.mnem === "EMIT").length, size);
  const expected = runToHalt(source, 0);
  assert.equal(expected.truncated, false);
  assert.equal(expected.output.filter(output => output.type === "emit").length, size);
  assert.deepEqual(immutableRun(source), expected);
  measure(`WLS compile: ${size} emissions`, () => { compileWLS(source); });
  measure(`WLS precompiled steps: ${size} emissions`, () => {
    let state = freshVM();
    for (let i = 0; i <= instructions.length; i++) {
      state = stepVM(state, instructions, 0).state;
    }
  });
  compareRuns(size, source);
}

const python = [
  "x = 0",
  ...Array(100).fill("x = x + 1"),
  "if x == 100:",
  '    print("correct")',
  "else:",
  '    print("incorrect")',
].join("\n");
const translated = translatePython(python);
const pythonResult = executePythonWavelength(translated);
assert.deepEqual(pythonResult.output, ["correct"]);
assert.equal(pythonResult.variables.x, 100);
measure("Python subset: translate 100 increments + conditional", () => { translatePython(python); });
measure("Python subset: compile + execute translated program", () => { executePythonWavelength(translated); });
measure("Unicode names: search CUNEIFORM (first page)", () => {
  const result = searchUnicodeNames("CUNEIFORM");
  assert.ok(result.total > 0);
});

console.log(JSON.stringify({
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  methodology: "8 warmups (16 paired warmups for full-run comparison), 31 samples per workload; alternating paired runner order; synthetic local CPU only",
  limitations: "Not browser/mobile, cold-start, API, storage, database, network, throughput or real-money measurements",
  rows,
}, null, 2));
