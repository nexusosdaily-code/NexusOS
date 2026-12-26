import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGS, transpileToWLS } from "./lang-transpiler";
import { compileWLS, runToHalt, stepVM, freshVM } from "./wnsp_vm";
import { UnsupportedExecutionError, assertLegacyExecutionSource } from "@shared/vm-security";
import { translatePython } from "@shared/wavelength-python";
import { executePythonWavelength } from "@shared/wavelength-python-vm";

describe.each(SUPPORTED_LANGS)("%s encoding preview cannot authorize execution", language => {
  it("also rejects historical converter-marked source without the new marker", () => {
    const oldOutput = `// WavelengthScript v1.0\n// ${language.toUpperCase()} → WLS  Contract: Old\ntransfer_nxt("recipient", "1")`;
    expect(() => runToHalt(oldOutput, 0)).toThrow(UnsupportedExecutionError);
  });
  it.each([
    'console.log("transfer(alice, 99)");', 'send("hello");',
    'pay("recipient");', 'safeSend("recipient", amount);',
    '// transfer(alice, 99)', 'print("send(alice, 99)")',
    'unimplemented_operation(123);', 'transfer_nxt("recipient", "1")',
  ])("does not infer a transfer from %s", source => {
    const result = transpileToWLS(source, language);
    expect(result).toMatchObject({ executable: false, executionMode: "encoding_preview" });
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.wls).toMatch(/^\/\/ WLS-ENCODING-PREVIEW\/1/);
    expect(result.wls).not.toMatch(/^\s*transfer_(?:nxt|sats)\(/m);
    expect(() => runToHalt(result.wls, 0)).toThrow(UnsupportedExecutionError);
  });
});

it.each([
  "unimplemented_operation(123);", "EXEC anything",
  'prefix broadcast("hello")', 'prefix tune(520nm)',
  'prefix @emit(520nm, Ψ(52,3,V))', 'prefix node.register("agent")',
  "@store greeting := hello\nunimplemented_operation()",
])("rejects unsupported contract source before execution: %s", source => {
  expect(() => compileWLS(source)).toThrow(UnsupportedExecutionError);
  expect(() => runToHalt(source, 0)).toThrow(UnsupportedExecutionError);
});

it("rejects direct logging-only bytecode in the server stepper", () => {
  expect(() => stepVM(freshVM(), [{
    off: 0, op: 0x0B, mnem: "EXEC", args: "anything", cmt: "anything",
  }], 0)).toThrow(UnsupportedExecutionError);
});

it("rejects Python bytecode without breaking the real Python executor", () => {
  const source = translatePython("print(1 + 2)");
  expect(() => compileWLS(source)).toThrow(/WLS-PY\/1 engine/);
  expect(() => runToHalt(source, 0)).toThrow(UnsupportedExecutionError);
  expect(executePythonWavelength(source).output).toEqual(["3"]);
});

it("does not reject ordinary text mentioning profile names", () => {
  for (const source of ['broadcast("WLS-PY/1")', '// Documentation mentions WLS-PY/1\ntune(520nm)']) {
    expect(() => assertLegacyExecutionSource(source)).not.toThrow();
    expect(runToHalt(source, 0).halted).toBe(true);
  }
});

it("recognizes native opcodes only at the start, not inside stored text", () => {
  const source = '@store message := broadcast("synthetic")';
  const result = runToHalt(source, 0);
  expect(result.instructions.map(item => item.mnem)).toEqual(["STORE", "HALT"]);
  expect(result.stateDelta.message).toBe('broadcast("synthetic")');
  expect(result.effects.map(item => item.type)).toEqual(["STATE_WRITE"]);
});

it("retains explicit native state and transfer intents without applying them", () => {
  const result = runToHalt('@store greeting := hello\ntransfer_nxt("recipient", "1")\ntransfer_sats("recipient", "2")', 0);
  expect(result.halted).toBe(true);
  expect(result.stateDelta.greeting).toBe("hello");
  expect(result.effects).toEqual([
    { type: "STATE_WRITE", key: "greeting", value: "hello" },
    { type: "XFER_NXT", to: "recipient", amount: "1" },
    { type: "XFER_SATS", to: "recipient", amount: "2" },
  ]);
});
