import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileWlsCore, WlsCoreExecution } from "../shared/wls-core-runtime";
const page = readFileSync("client/src/pages/wavelength-lang.tsx", "utf8");
const examples = [...page.matchAll(/const (SAMPLE_WLS(?:_[A-Z0-9_]+)?) = `([\s\S]*?)`;/g)]
  .map(match => ({ name: match[1], source: match[2] }));
function execute(source: string) { return new WlsCoreExecution(compileWlsCore(source)).run(); }

describe("WLS core executable language", () => {
  it.each(examples)("parses and compiles the page example $name", ({ source }) => {
    const program = compileWlsCore(source);
    expect(program.code.length).toBeGreaterThan(0);
    expect(program.code.some(instruction => instruction.op === "DEFINE")).toBe(true);
  });
  it.each(examples)("executes module declarations without executing uncalled bodies: $name", ({ source }) => {
    const vm = execute(source);
    expect(vm.error).toBeNull();
    expect(vm.halted).toBe(true);
  });
  it("runs the original walletHistory body against actual local ledger entries", () => {
    const program = compileWlsCore(examples.find(example => example.name === "SAMPLE_WLS_WALLET_V2")!.source);
    const record = { from: "Ψ(42,0,H)", to: "Ψ(43,0,V)", amount: 9 };
    const vm = new WlsCoreExecution(program, {
      invocation: { name: "walletHistory", args: [{ psi: "Ψ(42,0,H)" }] }, ledger: [record],
    }).run();
    expect(vm.error).toBeNull();
    expect(vm.result).toBe(1);
    expect(vm.output.slice(-1)).toEqual([JSON.stringify(record)]);
    expect(vm.output.filter(line => line === JSON.stringify(record))).toHaveLength(1);
  });
  it("executes arithmetic and a field call, not a logging fallback", () => {
    const vm = execute("field add(channel a: @540nm, channel b: @540nm) → @540nm {\n collapse a + b\n}\nchannel answer := add(3, 4)\ncollapse answer");
    expect(vm.error).toBeNull();
    expect(vm.result).toBe(7);
  });
  it("invokes the original Wallet v2 balance field and computes its returned record", () => {
    const program = compileWlsCore(examples.find(example => example.name === "SAMPLE_WLS_WALLET_V2")!.source);
    const vm = new WlsCoreExecution(program, {
      invocation: { name: "walletBalance", args: [{ psi: "Ψ(42,0,H)" }] },
      channels: { "Ψ(42,0,H)": 27 },
    }).run();
    expect(vm.error).toBeNull();
    const result = vm.result as Record<string, unknown>;
    const wavelength = 380 + 42 * (400 / 255);
    expect(result).toMatchObject({ balance: 27, psi: "Ψ(42,0,H)", lambda: wavelength, band: "SYSTEM" });
    expect(result.energy).toBeCloseTo(6.62607015e-34 * 299792458 / (wavelength * 1e-9), 30);
  });
  it("never executes a declared field body until called", () => {
    const vm = execute("field notCalled() {\n channel failure := unavailable.service()\n collapse failure\n}");
    expect(vm.error).toBeNull();
    expect(vm.output.join(" ")).toContain("body awaits invocation");
  });
  it("executes conditions and finite loops", () => {
    const vm = new WlsCoreExecution(compileWlsCore("channel sum := 0\npropagate over values {\n resonate when item > 1 {\n sum := sum + item\n }\n}\ncollapse sum"), { globals: { values: [0, 1, 2, 3] } }).run();
    expect(vm.error).toBeNull();
    expect(vm.result).toBe(5);
  });
  it("short circuits without calling an unavailable capability", () => {
    const vm = execute("collapse false && missing.call()");
    expect(vm.error).toBeNull(); expect(vm.result).toBe(false);
  });
  it("fails on disconnected capabilities rather than printing successful execution", () => {
    const vm = execute("collapse missing.call()");
    expect(vm.error).toContain("capability is not connected");
    expect(vm.result).toBeNull();
  });
  it("retains recursion and arithmetic safety limits", () => {
    expect(execute("field again() {\n collapse again()\n}\ncollapse again()").error).toMatch(/depth|cycle/);
    expect(execute("collapse 1 / 0").error).toContain("division by zero");
    expect(() => compileWlsCore("collapse x.constructor")).toThrow("Forbidden");
  });
  it("retains a single cycle budget across calls, loop iterations and expression evaluation", () => {
    const vm = new WlsCoreExecution(compileWlsCore("propagate over rows {\n propagate over rows {\n channel x := item + 1\n }\n}"), {
      globals: { rows: Array.from({ length: 256 }, (_, n) => n) },
    }).run();
    expect(vm.error).toContain("2048-cycle");
    expect(vm.cycleCount).toBe(2048);
  });
  it("does not silently accept malformed syntax, duplicate names or wrong builtin arity", () => {
    expect(() => compileWlsCore("field x() {\n collapse 1")).toThrow();
    expect(() => compileWlsCore("field x(channel a: @540nm, channel a: @540nm) {\n collapse a\n}")).toThrow("Duplicate parameter");
    expect(() => compileWlsCore("channel x := 1 trailing")).toThrow("trailing");
    expect(execute("collapse observe()").error).toContain("wrong number");
  });
  it("bounds values, precision, output, source and instruction counts", () => {
    expect(() => compileWlsCore("x".repeat(65_537))).toThrow("64 KB");
    expect(() => compileWlsCore("channel x := 1\n".repeat(2049))).toThrow("2048");
    expect(execute("collapse 9007199254740991 + 1").error).toContain("safe range");
    expect(() => compileWlsCore("collapse 9007199254740993")).toThrow("safe range");
    const vm = new WlsCoreExecution(compileWlsCore("propagate over rows {\n emit text\n}"), {
      globals: { rows: [1, 2], text: "x".repeat(40_000) },
    }).run();
    expect(vm.error).toContain("output exceeds");
  });
  it("keeps imported profiles fenced and rejects prototype access in input data", () => {
    expect(() => compileWlsCore("// WLS-ENCODING-PREVIEW/1\ncollapse 1")).toThrow();
    expect(() => compileWlsCore("// WLS-PY/1\ncollapse 1")).toThrow();
    expect(() => new WlsCoreExecution(compileWlsCore("collapse 1"), {
      globals: JSON.parse('{"__proto__":{"polluted":true}}'),
    })).toThrow("Forbidden");
  });
  it("executes the existing VM Fock sample as channel operations, not printed integers", () => {
    const vmPage = readFileSync("client/src/pages/wnsp-vm.tsx", "utf8");
    const source = vmPage.match(/src: `(∿ WLS v2\.0 — Fock state execution model[\s\S]*?)`/)![1];
    const vm = execute(source);
    expect(vm.error).toBeNull(); expect(vm.result).toBe(1);
    expect(vm.channels.get(vm.variables.get("sender") as string)).toBe(1);
    expect(vm.channels.get(vm.variables.get("receiver") as string)).toBe(3);
    expect(vm.channels.get(vm.variables.get("fee") as string)).toBe(1);
  });
  it("initializes module globals before invoking a field, within the same budget", () => {
    const vm = new WlsCoreExecution(compileWlsCore("channel base := 5\nfield add(channel a: @540nm) {\n collapse base + a\n}"), {
      invocation: { name: "add", args: [2] },
    }).run();
    expect(vm.error).toBeNull(); expect(vm.result).toBe(7);
  });
});
