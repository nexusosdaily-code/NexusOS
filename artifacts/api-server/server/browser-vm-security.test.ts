import { describe, it, expect } from "vitest";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { encodeVMName } from "@shared/wnsp-model";
import * as limits from "@shared/vm-security";
import { RECIPIENT_COLLECTION_SOURCE } from "@shared/wls-recipient-collections";
import { translatePython, compilePythonWavelength, PYTHON_SUBSET_VERSION } from "@shared/wavelength-python";
import { translateJavaScript } from "@shared/wavelength-javascript";
import { compileNumericVectorDot } from "@shared/wls-numeric-vectors";
import { compileFixedPointDot } from "@shared/wls-fixed-point";
import { compileFractionalTraining, compileFractionalEvaluation } from "@shared/wls-fractional-learning";
import { usesWlsCore } from "@shared/wls-core-parser";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import {
  assertCoreProgramLaneTypes,
  compileWlsSpectralGap,
  hasWlsSpectralGapHeader,
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WlsSpectralGapHost,
} from "@shared/wls-spectral-gap-runtime";
import { isPythonModule, compilePythonModule, translatePythonModule, MODULE_PROFILE } from "@shared/wls-python-module";
import { EXTENDED_BUILD_PROFILE, hasExtendedBuildHeader } from "@shared/wls-build-contract";
import { prepareBuild } from "@shared/wls-build-launch";
import { contractAppBand, contractAppColor } from "@shared/wls-contract-app-label-rule";
import { maximumBuildSource } from "../../../tests/browser/wls-build-input-fixture";

/** Run the real pure browser functions without importing React or live services. */
function browserFunctions(page: string) {
  const file = readFileSync(new URL(`../../nexusos/src/pages/${page}.tsx`, import.meta.url), "utf8");
  const ast = ts.createSourceFile(`${page}.tsx`, file, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions = ast.statements
    .filter(ts.isFunctionDeclaration)
    .filter(fn => ["compileWLS", "compileWLSAsync", "stepVM", "freshVM", "freshState", "nmToBand", "nmToColor", "processWLSLine", "transpile"].includes(fn.name?.text ?? ""))
    .map(fn => fn.getText(ast)).join("\n");
  const exported = page === "learn" ? "{compileWLS, compileWLSAsync, transpile}" :
    `{compileWLS, stepVM, fresh: ${page === "wnsp-vm" ? "freshState" : "freshVM"}}`;
  const js = ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const dependencies = { ...limits, encodeVMName, ceEncode: encodeVMName, usesWlsCore, compileWlsCore, WlsCoreExecution,
    hasWlsSpectralGapHeader, compileWlsSpectralGap, assertCoreProgramLaneTypes, WlsSpectralGapHost, WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
    translatePython, compilePythonWavelength, PYTHON_SUBSET_VERSION,
    isPythonModule, compilePythonModule, MODULE_PROFILE, EXTENDED_BUILD_PROFILE, hasExtendedBuildHeader, prepareBuild,
    contractAppBand, contractAppColor };
  return new Function(...Object.keys(dependencies), `${js};return ${exported}`)(...Object.values(dependencies));
}

it("compiles original Python explicitly in the VM using the same launch profile", () => {
  const source = "# WLS-PY/1\nresult = 2 + 3\nprint(result)";
  const code = browserFunctions("wnsp-vm").compileWLS(source);
  const expected = compilePythonWavelength(translatePython(source));
  expect(code.map((instruction: { mnem: string }) => instruction.mnem)).toEqual(expected.map(i => i.op));
  expect(code[0].pythonSource).toBe(translatePython(source));
  expect(() => browserFunctions("wnsp-vm").compileWLS("# WLS-PY/1\n" + "x".repeat(limits.VM_MAX_SOURCE_LENGTH))).toThrow();
  expect(() => browserFunctions("wnsp-vm").compileWLS("# WLS-PY/1\nimport os")).toThrow();
});

describe.each(["wnsp-vm", "spectral-ide", "contract-app", "learn"])("%s browser bounds", page => {
  it("still compiles a normal WavelengthScript program", () => {
    expect(browserFunctions(page).compileWLS("tune(520nm)\nemit hello").some((i: any) => i.mnem === "EMIT")).toBe(true);
  });
  it("rejects overlong source before compiling", () => {
    expect(() => browserFunctions(page).compileWLS("x".repeat(limits.VM_MAX_SOURCE_LENGTH + 1))).toThrow(/source limit/);
  });
  it("admits extended source only to the designated VM with an explicit profile", () => {
    const compile = browserFunctions(page).compileWLS;
    const source = maximumBuildSource();
    if (page === "wnsp-vm") {
      const code = compile(source);
      expect(code).toHaveLength(482);
      expect(code.every((instruction: { op:number }) => instruction.op === 0x20)).toBe(true);
      expect(() => compile(source+"x")).toThrow(/source budget/);
    } else {
      expect(() => compile(`${EXTENDED_BUILD_PROFILE}\nemit 42`)).toThrow(/explicit WLS-CORE-LAUNCH\/2/);
    }
    expect(() => compile("WLS-CORE-LAUNCH/3\nemit 42")).toThrow(/explicit WLS-CORE-LAUNCH\/2/);
  });
  it("rejects too many instructions within an otherwise small source", () => {
    expect(() => browserFunctions(page).compileWLS("tune(520nm)\n".repeat(limits.BROWSER_VM_MAX_INSTRUCTIONS))).toThrow(/instruction.*safety/);
  });
  it("rejects native collection versions instead of producing generic EXEC instructions", () => {
    const vm = browserFunctions(page);
    for (const source of [
      ...Object.values(RECIPIENT_COLLECTION_SOURCE),
      'WLS-COLLECTION/2\nRETURN ["items"]',
      'LIST_NEW ["items"]\nRETURN ["items"]',
    ]) {
      expect(() => vm.compileWLS(source)).toThrow(/explicit WLS-COLLECTION\/1 profile/);
      if (page === "learn") {
        expect(() => vm.transpile(source, "javascript")).toThrow(/explicit WLS-COLLECTION\/1 profile/);
      }
    }
  });
  it("rejects binary programs and header-stripped binary instructions rather than previewing execution", () => {
    const vm = browserFunctions(page);
    for (const source of [
      'WLS-BINARY/1\nSHA256 ["digest","input"]\nRETURN ["digest"]',
      'WLS-BINARY/2\nRETURN ["input"]',
      'WLS-BINARY/3\nRETURN ["input"]',
      'WLS-BINARY-STREAM/1\nSHA256_STREAM ["digest","input"]\nRETURN ["digest"]',
      'SHA256_STREAM ["digest","input"]',
      'BYTES_HEX ["x","00"]', 'BYTES_LEN ["x","y"]',
      'BYTES_SLICE ["x","y","s","e"]', 'SHA256 ["x","y"]',
    ]) {
      expect(() => vm.compileWLS(source)).toThrow(/explicit WLS-BINARY\/1 profile/);
      if (page === "learn") {
        expect(() => vm.transpile(source, "javascript")).toThrow(/explicit WLS-BINARY\/1 profile/);
      }
    }
    expect(() => vm.compileWLS('tune(520nm)\nemit "WLS-BINARY/1"')).not.toThrow();
  });
});

describe.each(["wnsp-vm", "spectral-ide", "contract-app"])("%s browser execution", page => {
  it("selects only explicitly supported profiles and rejects unknown source and previews", () => {
    const vm = browserFunctions(page);
    expect(() => vm.compileWLS("unimplemented_operation(123)")).toThrow(/Unsupported contract instruction/);
    const checkPythonProfile = (source: string) => {
      if (page === "wnsp-vm") {
        const code = vm.compileWLS(source);
        expect(code[0].pythonSource).toBe(source);
        expect(code.every((i: any) => i.op === 0x21)).toBe(true);
        expect(() => vm.stepVM(vm.fresh(), code, 0)).toThrow(/bounded Python engine/);
      } else expect(() => vm.compileWLS(source)).toThrow(/WLS-PY\/1 engine/);
    };
    checkPythonProfile(translatePython("print(1 + 2)"));
    const module = translatePythonModule("def sample():\n    return 1.5");
    if (page === "wnsp-vm") {
      const code = vm.compileWLS(module);
      expect(code[0].moduleSource).toBe(module);
      expect(code.every((i: any) => i.op === 0x22)).toBe(true);
      expect(() => vm.stepVM(vm.fresh(), code, 0)).toThrow(/bounded Python engine/);
    } else expect(() => vm.compileWLS(module)).toThrow(/WLS-PY\/1 engine/);
    expect(() => vm.compileWLS(module.split("\n").slice(1).join("\n"))).toThrow(/WLS-PY\/1 engine/);
    const numeric = compileNumericVectorDot([2, 3], [4, 5]);
    checkPythonProfile(numeric);
    expect(() => vm.compileWLS(numeric.split("\n").slice(1).join("\n"))).toThrow(/WLS-PY\/1 engine/);
    const fractional = compileFixedPointDot(["1.25"], ["2.5"]);
    checkPythonProfile(fractional);
    expect(() => vm.compileWLS(fractional.split("\n").slice(1).join("\n"))).toThrow(/WLS-PY\/1 engine/);
    for (const source of [
      compileFractionalTraining([{ x1: "-0.5", x2: "0.125", label: 0 }]),
      compileFractionalEvaluation({ w1: "0", w2: "0", bias: "0" }, [{ x1: "0.001", x2: "0", label: 1 }]),
    ]) {
      checkPythonProfile(source);
      expect(() => vm.compileWLS(source.split("\n").slice(1).join("\n"))).toThrow(/WLS-PY\/1 engine/);
    }
    const js = translateJavaScript("console.log(1 + 2);");
    expect(() => vm.compileWLS(js)).toThrow(/WLS-JS\/1 engine/);
    expect(() => vm.compileWLS(js.split("\n").slice(1).join("\n"))).toThrow(/WLS-JS\/1 engine/);
    expect(() => vm.compileWLS("// WLS-ENCODING-PREVIEW/1\nemit hello")).toThrow(/not executable/);
    expect(() => vm.compileWLS('// JAVASCRIPT → WLS  Contract: Old\ntransfer_nxt("recipient", "1")')).toThrow(/not executable/);
    expect(() => vm.compileWLS('prefix broadcast("hello")')).toThrow(/Unsupported contract instruction/);
  });
  it("rejects direct EXEC bytecode rather than logging success", () => {
    const vm = browserFunctions(page);
    expect(() => vm.stepVM(vm.fresh(), [{ op: 0x0B, args: "anything", cmt: "anything" }], 0))
      .toThrow(/Unsupported EXEC/);
  });
  it("halts at the cycle budget, even if instructions are supplied directly", () => {
    const vm = browserFunctions(page);
    const state = vm.fresh();
    state.cycleCount = limits.VM_MAX_CYCLES;
    const next = vm.stepVM(state, [{ op: 3, mnem: "EMIT", args: "should not execute" }], 0);
    expect(next.halted).toBe(true);
    expect(next.output).toEqual([]);
  });
});

it("keeps Learn previews explicit and fences Python bytecode in sync and async compilation", async () => {
  const pipeline = browserFunctions("learn");
  const preview = pipeline.transpile("unimplemented_operation(123)", "javascript");
  expect(preview).toContain("// WLS-ENCODING-PREVIEW/1");
  expect(() => pipeline.compileWLS(preview)).not.toThrow();
  const source = translatePython("print(1 + 2)");
  expect(() => pipeline.compileWLS(source)).toThrow(/WLS-PY\/1 engine/);
  await expect(pipeline.compileWLSAsync(source, () => {}, { cancelled: false })).rejects.toThrow(/WLS-PY\/1 engine/);
  const js = translateJavaScript("console.log(3);");
  expect(() => pipeline.compileWLS(js)).toThrow(/WLS-JS\/1 engine/);
  await expect(pipeline.compileWLSAsync(js, () => {}, { cancelled: false })).rejects.toThrow(/WLS-JS\/1 engine/);
  for (const numeric of [
    compileNumericVectorDot([2], [3]),
    compileNumericVectorDot([2], [3]).split("\n").slice(1).join("\n"),
  ]) {
    expect(() => pipeline.compileWLS(numeric)).toThrow(/WLS-PY\/1 engine/);
    await expect(pipeline.compileWLSAsync(numeric, () => {}, { cancelled: false })).rejects.toThrow(/WLS-PY\/1 engine/);
  }
  const fractional = compileFixedPointDot(["1.25"], ["2.5"]);
  for (const source of [fractional, fractional.split("\n").slice(1).join("\n")]) {
    expect(() => pipeline.compileWLS(source)).toThrow(/WLS-PY\/1 engine/);
    await expect(pipeline.compileWLSAsync(source, () => {}, { cancelled: false })).rejects.toThrow(/WLS-PY\/1 engine/);
  }
  for (const source of [
    compileFractionalTraining([{ x1: "-0.5", x2: "0.125", label: 0 }]),
    compileFractionalEvaluation({ w1: "0", w2: "0", bias: "0" }, [{ x1: "0.001", x2: "0", label: 1 }]),
  ]) for (const variant of [source, source.split("\n").slice(1).join("\n")]) {
    expect(() => pipeline.compileWLS(variant)).toThrow(/WLS-PY\/1 engine/);
    await expect(pipeline.compileWLSAsync(variant, () => {}, { cancelled: false })).rejects.toThrow(/WLS-PY\/1 engine/);
  }
});

it("still translates Python to executable WavelengthScript in our pipeline", () => {
  const pipeline = browserFunctions("learn");
  const wls = pipeline.transpile('def hello():\n    return 42', "python");
  expect(pipeline.compileWLS(wls).some((i: any) => i.mnem === "EMIT")).toBe(true);
});
