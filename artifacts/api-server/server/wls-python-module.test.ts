import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { translatePythonModule, compilePythonModule, MODULE_LIMITS, translateBrowserPython } from "@shared/wls-python-module";
import { executePythonModule } from "@shared/wls-python-module-runtime";
import { assertLegacyExecutionSource } from "@shared/vm-security";
import { translatePython, compilePythonWavelength } from "@shared/wavelength-python";
import { MODULE_DEPENDENCIES, moduleDependencies } from "@shared/wls-python-module-dependencies";
import { PYTHON_CONSTANTS_SOURCE } from "@shared/wls-python-constants.generated";
const source = readFileSync("wnsp_protocol_v7.py", "utf8");
const constants = readFileSync("wnsp_v7/constants.py", "utf8");
const clock = 1700000000.125;
const originalEnvironment = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8" };
function reference(name: string, args: unknown[] = [], kwargs = {}, code = source) {
  const script = `
import sys,json,types
p=json.load(sys.stdin)
package=types.ModuleType("wnsp_v7"); package.__path__=[]
constants=types.ModuleType("wnsp_v7.constants")
exec(compile(p["constants"],"constants.py","exec"),constants.__dict__)
sys.modules["wnsp_v7"]=package; sys.modules["wnsp_v7.constants"]=constants
module=types.ModuleType("protocol_fixture"); sys.modules[module.__name__]=module
exec(compile(p["source"],"protocol.py","exec"),module.__dict__)
module.time=types.SimpleNamespace(time=lambda:p["clock"])
names=p["name"].split(".")
fn=getattr(module,names[0])
if len(names)==2:
    fn=getattr(fn(),names[1])
value=fn(*p["args"],**p["kwargs"])
def normal(v):
    if isinstance(v,int) and not isinstance(v,bool) and abs(v)>9007199254740991: return {"$integer":str(v)}
    if isinstance(v,dict): return {str(k):normal(x) for k,x in v.items()}
    if isinstance(v,(list,tuple)): return [normal(x) for x in v]
    return v
print(json.dumps(normal(value),ensure_ascii=True,allow_nan=False))
`;
  return JSON.parse(execFileSync("python", ["-I", "-c", script], {
    input: JSON.stringify({ source: code, constants, clock, name, args, kwargs }), encoding: "utf8", env: originalEnvironment, timeout: 10_000,
  }));
}
function parity(actual: unknown, expected: unknown, path = "result") {
  if (typeof actual === "number" && typeof expected === "number" && !Number.isInteger(expected)) {
    expect(Math.abs(actual - expected), path).toBeLessThanOrEqual(Math.abs(expected) * 3e-15 + Number.MIN_VALUE);
  } else if (typeof actual === "number" && typeof expected === "number" && Math.abs(expected) > Number.MAX_SAFE_INTEGER) {
    expect(Math.abs(actual - expected), path).toBeLessThanOrEqual(Math.abs(expected) * 3e-15);
  } else if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    expect((actual as unknown[]).length, path).toBe(expected.length);
    expected.forEach((v, i) => parity((actual as unknown[])[i], v, `${path}[${i}]`));
  } else if (expected && typeof expected === "object") {
    expect(actual, path).toBeTruthy();
    expect(Object.keys(actual as object).sort(), path).toEqual(Object.keys(expected).sort());
    for (const [k, v] of Object.entries(expected)) parity((actual as Record<string, unknown>)[k], v, `${path}.${k}`);
  } else expect(actual, path).toEqual(expected);
}
describe("WLS-PY/2 original protocol module", () => {
  it("ships exactly the canonical constants source, not a second constants implementation", () => {
    expect(PYTHON_CONSTANTS_SOURCE).toBe(constants);
  });
  it("compiles the complete unchanged module to structured instructions", () => {
    const wls = translatePythonModule(source);
    const code = compilePythonModule(wls);
    expect(code.some(i => i.op === "CLASS")).toBe(true);
    expect(wls.length).toBeLessThan(MODULE_LIMITS.bytecode);
  });
  it.each([
    ["compute_wnsp_density", []], ["channel_density_at_wdm", [1]], ["channel_density_at_wdm", [999]],
    ["compute_spectral_vector", [""]], ["compute_spectral_vector", ["A"]],
    ["compute_spectral_vector", ["Hello α∫λ 123!"]], ["compute_spectral_vector", ["\u{10ffff}"]],
    ["compute_spectral_vector", ["\0éßſ😀"]],
    ["WNSPCharacterEncoder.encode_text", ["Hi😀"]],
    ["WNSPSpectralEncoder.frequency_to_lambda_mass", [545077196363636.3]],
    ["WNSPProtocolStack.transmit", ["A😀", "sender", "recipient"]],
    ["encode_lambda_message", ["Hello λ", "s", "r"]],
  ] as [string, unknown[]][])("%s computes reference results %j", (name, args) => {
    const result = executePythonModule(translatePythonModule(source), { invocation: { name, args }, now: clock });
    parity(result.result, reference(name, args));
    expect(result.cycles).toBeGreaterThan(256);
  });
  it("preserves all 202 WASCII and 256 fallback entries, without native Map truncation", () => {
    const code = source + "\ndef inventory():\n    return [WASCII_TABLE, LAMBDA_CHAR_MAP]\n";
    const actual = executePythonModule(translatePythonModule(code), { invocation: { name: "inventory", args: [] } }).result as Record<string, unknown>[];
    expect(Object.keys(actual[0])).toHaveLength(202);
    expect(Object.keys(actual[1])).toHaveLength(256);
    parity(actual, reference("inventory", [], {}, code));
    const chars = Object.keys(actual[0]).join("");
    parity(executePythonModule(translatePythonModule(source), { invocation: { name: "compute_spectral_vector", args: [chars] } }).result,
      reference("compute_spectral_vector", [chars]));
  });
  it("executes edited expressions rather than returning prewritten protocol results", () => {
    const edited = source.replace("d_raw = hilbert_channels * r_sym * m", "d_raw = hilbert_channels * r_sym * m + 7");
    expect(edited).not.toBe(source);
    const actual = executePythonModule(translatePythonModule(edited), { invocation: { name: "compute_wnsp_density", args: [] } }).result;
    parity(actual, reference("compute_wnsp_density", [], {}, edited));
    expect((actual as any).density.d_raw).toBe(102407);
  });
  it("preserves exact large integers and Python binary-float rounding, not fixed point", () => {
    const code = "def check():\n    return [299792458 ** 2, round(0.125 / 2, 3), round(2.675, 2), round(0.5), round(1.5), round(-2.5), round(3.611719740270779e-19, 38)]";
    const actual = executePythonModule(translatePythonModule(code), { invocation: { name: "check", args: [] } }).result;
    parity(actual, reference("check", [], {}, code));
    expect((actual as unknown[])[1]).toBe(0.062);
  });
  it("records actual canonical hashing and constants execution within the caller budget", () => {
    const result = executePythonModule(translatePythonModule(source), { invocation: { name: "encode_lambda_message", args: ["abc"] }, now: clock });
    const hash = result.dependencies.find(d => d.name === "@wls/binary-hashing")!;
    expect(hash.sha256).toBe(MODULE_DEPENDENCIES.hashing.sha256);
    expect(hash.calls).toBeGreaterThanOrEqual(4);
    expect(hash.hashedBytes).toBeGreaterThan(3);
    expect(hash.cycles).toBe(hash.calls * 2);
    expect(result.dependencies.find(d => d.name === "wnsp_v7.constants")!.cycles).toBeGreaterThan(0);
    expect(result.dependencies.find(d => d.name === "time")!.calls).toBeGreaterThan(0);
    expect(() => executePythonModule(translatePythonModule(source), { maxCycles: result.cycles - 1, invocation: { name: "encode_lambda_message", args: ["abc"] }, now: clock })).toThrow(/work limit/);
  });
  it("fails closed on changed pinned dependency source", () => {
    const host = { charge: () => {}, evidence: new Map() };
    const deps = moduleDependencies(host, { hash: 'WLS-BINARY/1\nSHA256 ["digest","input"]\nRETURN ["digest"]\n', constants: constants + "\n# changed\n" });
    expect(() => deps.constants()).toThrow(/commitment mismatch/);
    const changedHash = moduleDependencies(host, { hash: 'WLS-BINARY/1\nSHA256 ["digest","input"]\nRETURN ["digest"]\n// changed\n', constants });
    expect(() => changedHash.hash(new Uint8Array())).toThrow(/commitment mismatch/);
  });
  it("does not grant an implicit clock or confuse initialization with a function run", () => {
    const wls = translatePythonModule(source);
    expect(executePythonModule(wls).invoked).toBeNull();
    expect(() => executePythonModule(wls, { invocation: { name: "_generate_psq", args: ["abc", 1] } })).toThrow(/Clock permission/);
    const result = executePythonModule(wls, { invocation: { name: "_generate_psq", args: ["abc", 1] }, now: clock });
    expect(result.result).toBe(reference("_generate_psq", ["abc", 1]));
  });
  it.each([
    "import os", "import socket", "from math import __dict__", "from wnsp_v7.constants import UNKNOWN",
    "import https", "x = (1).__class__", "x = a.constructor", "while True:\n    pass",
  ])("rejects unsupported or forbidden source: %s", code => {
    expect(() => translatePythonModule(code)).toThrow();
  });
  it("does not expose host evaluation, globals, filesystem or network by a function call", () => {
    for (const call of ['eval("1+1")', 'open("/etc/passwd")', 'fetch("https://example.com")', "globals()"]) {
      expect(() => executePythonModule(translatePythonModule(call))).toThrow(/Undefined name/);
    }
  });
  it("preserves missing versus None dictionary entries and Python numeric key equality", () => {
    const code = `def check():
    data = {1: None, 2.0: "two"}
    alias = data
    alias[3] = 7
    return [data.get(1, 5), data.get(8, 5), data[2], data[3], len(set([1, 1.0, True, 2]))]
`;
    parity(executePythonModule(translatePythonModule(code), { invocation: { name: "check", args: [] } }).result,
      reference("check", [], {}, code));
  });
  it("retains lazy, single-use generator bodies and short-circuit comparisons", () => {
    const code = `def check():
    data = []
    gen = (data.append(i) for i in range(3))
    before = len(data)
    consumed = list(gen)
    twice = list(gen)
    return [before, data, consumed, twice, 5 < 3 < undefined(), False and undefined()]
`;
    parity(executePythonModule(translatePythonModule(code), { invocation: { name: "check", args: [] } }).result,
      reference("check", [], {}, code));
  });
  it("preserves default mutation identity, keyword calls, stable sorting and dataclass order", () => {
    const code = `from dataclasses import dataclass, asdict
@dataclass
class Packet:
    a: int
    b: float = 1.5
def collect(x, data=[]):
    data.append(x)
    return data
def check():
    first = collect(2)
    second = collect(x=3)
    return [first, second, asdict(Packet(b=2.5, a=7)), sorted([(1, 2), (1, 1)]), max({2: 4, 1: 4}, key=lambda k: 4)]
`;
    parity(executePythonModule(translatePythonModule(code), { invocation: { name: "check", args: [] } }).result,
      reference("check", [], {}, code));
  });
  it("bounds work, allocation, output graphs, exponentiation, recursion and all collections", () => {
    for (const code of [
      "x = range(4097)", "x = 2 ** 999999999", "def loop():\n    return loop()\nloop()",
      'x = ["hello"]\nfor i in range(24):\n    x = [x, x]\nprint(x)',
      'x = []\nx.append(x)\nprint(x)',
    ]) expect(() => executePythonModule(translatePythonModule(code))).toThrow(/limit|depth/i);
    expect(() => executePythonModule(translatePythonModule("x = range(4096)"), { maxCycles: 20 })).toThrow(/work limit/);
    const abort = new AbortController(); abort.abort();
    expect(() => executePythonModule(translatePythonModule("x = 1"), { signal: abort.signal })).toThrow();
    expect(() => executePythonModule(translatePythonModule("x = 1"), { maxCycles: MODULE_LIMITS.cycles + 1 })).toThrow(/cycle limit/);
  });
  it("keeps wrong-profile and stripped-header execution fenced", () => {
    const wls = translatePythonModule("def example():\n    return 1.5");
    expect(() => assertLegacyExecutionSource(wls)).toThrow();
    expect(() => assertLegacyExecutionSource(wls.split("\n").slice(1).join("\n"))).toThrow();
    expect(() => compilePythonWavelength(wls)).toThrow();
    expect(() => compilePythonModule(translatePython("print(7)"))).toThrow();
    expect(translateBrowserPython("print(7)")).toBe(translatePython("print(7)"));
  });
});
