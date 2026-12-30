/**
 * Read-only semantic audit. runToHalt collects effects but does not apply them.
 * No route requests, fireEffects, storage, wallets or provider calls are used.
 * A nonzero exit means unresolved findings, not a passing compatibility test.
 */
import { SUPPORTED_LANGS, transpileToWLS } from "../server/lang-transpiler";
import { runToHalt } from "../server/wnsp_vm";
import { translatePython } from "../shared/wavelength-python";
import { executePythonWavelength } from "../shared/wavelength-python-vm";
import { executeMap } from "../shared/wls-map-vm";
import { getCollectionProgramSource } from "../shared/wls-library";
import { convertSource } from "../server/source-conversion";

type Probe = { id: string; severity: "high" | "medium" | "control"; pass: boolean; expected: unknown; observed: unknown };
const probes: Probe[] = [];
function probe(id: string, severity: Probe["severity"], check: () => Omit<Probe, "id" | "severity">) {
  try { probes.push({ id, severity, ...check() }); }
  catch (error) {
    probes.push({ id, severity, pass: false, expected: "Probe completes", observed: String(error) });
  }
}
const legacy = (source: string, language: "python" | "javascript") =>
  runToHalt(transpileToWLS(source, language).wls, 0);

probe("executable-python-positive-control", "control", () => {
  const output = executePythonWavelength(translatePython("print(1 + 2)")).output;
  return { pass: JSON.stringify(output) === '["3"]', expected: ["3"], observed: output };
});
probe("native-map-positive-control", "control", () => {
  const value = executeMap(getCollectionProgramSource("map.get"), {
    map: { entries: [["a", "x"]] }, key: "a",
  }).value;
  return { pass: value === "x", expected: "x", observed: value };
});
probe("native-contract-state-positive-control", "control", () => {
  const result = runToHalt("@store greeting := hello\n@load greeting", 0);
  return {
    pass: result.halted && result.stateDelta.greeting === "hello",
    expected: { halted: true, greeting: "hello" },
    observed: { halted: result.halted, greeting: result.stateDelta.greeting },
  };
});
probe("legacy-javascript-arithmetic", "high", () => {
  const result = convertSource("const result = 1 + 2;\nconsole.log(result);", "javascript", undefined, true);
  const output = result.execution!.output;
  return { pass: output.includes("3"), expected: "Computed output 3, not a symbolic broadcast", observed: output };
});
probe("conversion-python-matches-python-vm", "high", () => {
  // The production API now selects the dedicated engine instead of the
  // deliberately unsupported legacy financial-contract execution path.
  const result = convertSource("print(1 + 2)", "python", undefined, true);
  const output = result.execution?.output;
  return { pass: JSON.stringify(output) === '["3"]', expected: ["3"], observed: output };
});
probe("historical-python-preview-remains-fenced", "control", () => {
  try {
    legacy("print(1 + 2)", "python");
    return { pass: false, expected: "Historical preview rejected by contract engine", observed: "Accepted" };
  } catch {
    return { pass: true, expected: "Historical preview rejected by contract engine", observed: "Explicit rejection" };
  }
});
probe("historical-javascript-preview-remains-fenced", "control", () => {
  try {
    legacy("console.log(1 + 2);", "javascript");
    return { pass: false, expected: "Historical preview rejected by contract engine", observed: "Accepted" };
  } catch {
    return { pass: true, expected: "Historical preview rejected by contract engine", observed: "Explicit rejection" };
  }
});
probe("unsupported-source-is-not-silent-success", "high", () => {
  const accepted: string[] = [];
  for (const language of SUPPORTED_LANGS) {
    try {
      const result = runToHalt(transpileToWLS("unimplemented_operation(123);", language).wls, 0);
      if (result.halted && result.instructions.some(item => item.mnem === "EXEC")) accepted.push(language);
    } catch {
      // Explicit rejection is safe for this negative control.
    }
  }
  return { pass: accepted.length === 0, expected: "Explicit unsupported-operation rejection", observed: { acceptedAsLogging: accepted } };
});
probe("quoted-text-must-not-generate-transfer", "high", () => {
  let observed: unknown;
  try {
    const result = legacy('console.log("transfer(alice, 99)");', "javascript");
    const transfers = result.effects.filter(item => item.type === "XFER_NXT");
    observed = transfers;
    return { pass: transfers.length === 0, expected: "No transfer effect from printed text", observed };
  } catch {
    return { pass: true, expected: "No transfer effect from printed text", observed: "Explicit rejection" };
  }
});
probe("generic-send-must-not-invent-financial-intent", "high", () => {
  try {
    const result = legacy('send("hello");', "javascript");
    const transfers = result.effects.filter(item => item.type === "XFER_NXT");
    return { pass: transfers.length === 0, expected: "No invented destination or amount", observed: transfers };
  } catch {
    return { pass: true, expected: "No invented destination or amount", observed: "Explicit rejection" };
  }
});
probe("python-profile-must-not-succeed-as-generic-logging", "high", () => {
  try {
    const result = runToHalt(translatePython("print(1 + 2)"), 0);
    return {
      pass: !result.instructions.some(item => item.mnem === "EXEC"),
      expected: "Explicit profile rejection or genuine Python execution",
      observed: { halted: result.halted, operations: result.instructions.map(item => item.mnem) },
    };
  } catch {
    return { pass: true, expected: "Explicit profile rejection or genuine Python execution", observed: "Explicit rejection" };
  }
});
probe("source-map-operations-reach-native-dependencies", "medium", () => {
  const result = convertSource('const values = new Map();\nvalues.set("a", "x");\nconsole.log(values.get("a"));', "javascript", undefined, true);
  const output = result.execution!.output;
  const native = "native_operations" in result.execution! ? result.execution!.native_operations as string[] : [];
  return {
    pass: output.includes("x") && native.includes("map.set") && native.includes("map.get"),
    expected: "Computed map lookup x through a defined translation/interop contract",
    observed: { output, operations: native },
  };
});
probe("javascript-computation-has-no-external-or-financial-fallback", "high", () => {
  const printed = convertSource('console.log("transfer(alice, 99)");', "javascript", undefined, true);
  const accepted: string[] = [];
  for (const source of ['send("hello");', 'fetch("https://example.com");', 'wallet.transfer(99);']) {
    try { convertSource(source, "javascript", undefined, true); accepted.push(source); } catch {}
  }
  return {
    pass: JSON.stringify(printed.execution?.output) === '["transfer(alice, 99)"]' && accepted.length === 0,
    expected: "Quoted text is output; external and financial calls are rejected",
    observed: { output: printed.execution?.output, accepted },
  };
});

const failed = probes.filter(item => !item.pass);
console.log(JSON.stringify({
  scope: "Pure conversion/VM semantics; no effects applied",
  probes, passed: probes.length - failed.length, failed: failed.length,
  limitations: "Inspection/probes are not physical-browser or end-to-end authenticated route certification.",
}, null, 2));
process.exitCode = failed.length ? 1 : 0;
