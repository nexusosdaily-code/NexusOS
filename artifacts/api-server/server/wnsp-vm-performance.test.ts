import { describe, expect, it } from "vitest";
import { deepStrictEqual } from "node:assert";
import {
  ceEncode, compileWLS, freshVM, runToHalt, stepVM,
  type ExecutionResult, type StepEffect,
} from "./wnsp_vm";
import { VM_MAX_CYCLES, VM_MAX_SOURCE_LENGTH } from "@shared/vm-security";

/** Independent legacy driver: immutable public stepping is still the oracle. */
function reference(source: string, load: number, initial?: Record<string, unknown>): ExecutionResult {
  const instructions = compileWLS(source);
  const channel = ceEncode(source.slice(0, 32) || "contract");
  let state = freshVM(initial);
  const effects: StepEffect[] = [];
  while (!state.halted && state.cycleCount < VM_MAX_CYCLES) {
    const next = stepVM(state, instructions, load);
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

const everyOpcode = [
  "tune(520nm)", "@520nm let first := 1", "@520nm let replacement := 2",
  "@emit(520nm, Ψ(52,3,V))", 'broadcast("synthetic")', "oscillate(1)",
  "fn synthetic", "?λ synthetic", "GATE(load > 50 → 450nm : 650nm)",
  "agent synthetic", "agent synthetic", "node.register(\"another\")",
  "@store result := updated", "@store current",
  "@load result", "@load current", "@load zero", "@load absent",
  'transfer_nxt("synthetic-recipient", "1")',
  'transfer_sats("synthetic-recipient", "2")', 'call("synthetic-contract")',
  "squeeze(0.35)", "end",
].join("\n");

describe("fast WLS execution preserves immutable stepping semantics", () => {
  it.each([0, 50, 51, 100])("matches every opcode and effect order at load %i", load => {
    const opcodes = new Set(compileWLS(everyOpcode).map(i => i.op));
    expect([...opcodes].sort((a, b) => a - b)).toEqual(
      [1, 2, 3, 5, 6, 7, 8, 9, 10, 16, 17, 18, 19, 20, 21, 254, 255],
    );
    const initial = Object.freeze({ zero: 0, flag: false, result: "original" });
    deepStrictEqual(runToHalt(everyOpcode, load, initial), reference(everyOpcode, load, initial));
    expect(initial.result).toBe("original");
  });

  it.each(["", "// only a comment", Array(800).fill("@emit(520nm, Ψ(52,3,V))").join("\n")])(
    "matches empty and growing-output workloads", source => {
      deepStrictEqual(runToHalt(source, 0), reference(source, 0));
    },
  );

  it("retains immutable debugger snapshots", () => {
    const code = compileWLS(everyOpcode);
    let state = freshVM(Object.freeze({ result: "initial" }));
    for (let i = 0; i < code.length; i++) {
      const previous = structuredClone(state);
      Object.freeze(state.registers);
      Object.freeze(state.agents);
      Object.freeze(state.output);
      Object.freeze(state.kvDirty);
      Object.freeze(state);
      const next = stepVM(state, code, 51).state;
      expect(state).toEqual(previous);
      expect(next).not.toBe(state);
      state = next;
    }
  });

  it("discards financial and state-write intents if HALT exceeds the cycle cap", () => {
    const source = '@store result := changed\ntransfer_sats("synthetic", "1")\n' +
      Array(VM_MAX_CYCLES).fill("end").join("\n");
    const result = runToHalt(source, 0, { result: "original" });
    expect(result).toEqual(reference(source, 0, { result: "original" }));
    expect(result.truncated).toBe(true);
    expect(result.cycleCount).toBe(VM_MAX_CYCLES);
    expect(result.effects).toEqual([]);
    expect(result.stateDelta).toEqual({});
  });

  it("still commits only when HALT is reached exactly at the cycle cap", () => {
    const source = "@store result := changed\n" + Array(VM_MAX_CYCLES - 2).fill("end").join("\n");
    const result = runToHalt(source, 0);
    expect(result).toEqual(reference(source, 0));
    expect(result.halted).toBe(true);
    expect(result.truncated).toBe(false);
    expect(result.cycleCount).toBe(VM_MAX_CYCLES);
    expect(result.stateDelta.result).toBe("changed");
  });

  it("does not share results or initial state between runs", () => {
    const initial = Object.freeze({ result: "initial" });
    const first = runToHalt(everyOpcode, 0, initial);
    const second = runToHalt(everyOpcode, 0, initial);
    first.output.length = 0;
    first.registers.length = 0;
    first.agents.length = 0;
    first.effects.length = 0;
    first.instructions[0].args = "changed externally";
    first.stateDelta.result = "changed externally";
    expect(second).toEqual(reference(everyOpcode, 0, initial));
    expect(runToHalt(everyOpcode, 0, initial)).toEqual(second);
    expect(initial.result).toBe("initial");
  });

  it("keeps the existing source bound", () => {
    expect(() => runToHalt("x".repeat(VM_MAX_SOURCE_LENGTH + 1), 0)).toThrow("64 KB");
  });
});
