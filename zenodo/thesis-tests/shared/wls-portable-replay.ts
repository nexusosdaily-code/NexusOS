import { BUILD_PROFILES, encodeBuildProgram, TEXT_BUILD_PROFILE, type BuildProfile } from "./wls-build-contract";
import { executeWlsCoreTextProgram } from "./wls-core-text";
import { WlsCoreExecution, type CoreInstruction, type CoreProgram } from "./wls-core-runtime";
import { checkName, type Expr } from "./wls-core-parser";
import { executeCompiledPythonWls } from "./wavelength-python-vm";
import { VM_MAX_CYCLES } from "./vm-security";
import { PORTABLE_PROGRAM_BYTES } from "./wls-portable-proof";

const pure = new Set(["print", "Ψ", "physics.wavelength", "physics.energy", "physics.band"]);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unsupported or invalid portable build instructions.");
}
function name(value: unknown): asserts value is string {
  requireValue(typeof value === "string" && value.length > 0 && value.length <= 65536);
  checkName(value);
}

/** Reconstruct only the pure, bounded native launch IR; never attach host capabilities. */
function nativeProgram(instructions: unknown): CoreProgram {
  requireValue(Array.isArray(instructions) && instructions.length > 1 && instructions.length <= VM_MAX_CYCLES);
  const code = instructions as CoreInstruction[];
  const fields: CoreProgram["fields"] = new Map();
  let fieldEnd = 0;
  const integer = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < code.length;
  for (const [index, raw] of instructions.entries()) {
    requireValue(object(raw) && integer(index) && Number.isSafeInteger(raw.line) && Number(raw.line) > 0);
    requireValue(Object.keys(raw).every(k => ["op", "line", "name", "value", "target", "params", "agent"].includes(k)));
    requireValue(["DEFINE", "SET", "EVAL", "OUTPUT", "RETURN", "JFALSE", "ITER", "NEXT", "HALT"].includes(String(raw.op)));
    requireValue(raw.agent === undefined || raw.agent === false);
    if (raw.op === "DEFINE") {
      name(raw.name);
      requireValue(index >= fieldEnd && !fields.has(raw.name) && Array.isArray(raw.params) &&
        raw.params.length <= 8192 && integer(raw.target) && Number(raw.target) > index + 1);
      raw.params.forEach(name);
      requireValue(new Set(raw.params).size === raw.params.length);
      fieldEnd = Number(raw.target);
      fields.set(raw.name, {params: raw.params, start: index + 1, end: fieldEnd, agent: false});
    }
    if (raw.op === "SET") name(raw.name);
    if (["JFALSE", "ITER", "NEXT"].includes(String(raw.op))) requireValue(integer(raw.target));
    if (["SET", "EVAL", "OUTPUT", "RETURN", "JFALSE", "ITER"].includes(String(raw.op)))
      requireValue(object(raw.value));
  }
  requireValue(code.at(-1)?.op === "HALT");
  let nodes = 0;
  function expression(raw: unknown, depth = 0): asserts raw is Expr {
    requireValue(++nodes <= 8192 && depth <= 64 && object(raw));
    const visit = (v: unknown) => expression(v, depth + 1);
    switch (raw.kind) {
      case "literal":
        requireValue(raw.value === null || ["string", "boolean"].includes(typeof raw.value) ||
          (typeof raw.value === "number" && Number.isFinite(raw.value))); break;
      case "name": name(raw.name); break;
      case "member": name(raw.name); visit(raw.base); break;
      case "record":
        requireValue(Array.isArray(raw.entries));
        for (const entry of raw.entries) {
          requireValue(Array.isArray(entry) && entry.length === 2);
          name(entry[0]); visit(entry[1]);
        }
        break;
      case "binary":
        requireValue(["+", "-", "*", "/", "%", "==", "!=", "<", ">", "<=", ">=", "&&", "||"].includes(String(raw.op)));
        visit(raw.left); visit(raw.right); break;
      case "unary":
        requireValue(["-", "+", "!"].includes(String(raw.op))); visit(raw.value); break;
      case "call": {
        visit(raw.target);
        const target = raw.target as Expr;
        const path = target.kind === "name" ? target.name :
          target.kind === "member" && target.base.kind === "name" ? `${target.base.name}.${target.name}` : null;
        requireValue(path && (pure.has(path) || fields.has(path)) && Array.isArray(raw.args));
        raw.args.forEach(visit); break;
      }
      default: throw new Error("This operation cannot be replayed as a pure build.");
    }
  }
  for (const i of code) if (i.value) expression(i.value);
  return {profile: "WLS-CORE/1", code, fields};
}

/** Validate without running: prospective source preparation uses this same import boundary. */
export function validatePortableCoreBuild(program: string, profile: BuildProfile): CoreProgram {
  requireValue(BUILD_PROFILES.includes(profile) && profile !== "WLS-PY/1" && profile !== TEXT_BUILD_PROFILE);
  requireValue(new TextEncoder().encode(program).length <= PORTABLE_PROGRAM_BYTES);
  const parsed: unknown = JSON.parse(program);
  requireValue(object(parsed) && Object.keys(parsed).sort().join(",") === "instructions,profile" && parsed.profile === profile);
  const core = nativeProgram(parsed.instructions);
  requireValue(program === encodeBuildProgram(profile, core.code));
  return core;
}

/** Profile dispatch is explicit and must agree with the signed receipt claim. */
export function executePortableBuild(program: string, profile: BuildProfile) {
  requireValue(BUILD_PROFILES.includes(profile));
  if (profile === "WLS-PY/1") return executeCompiledPythonWls(program);
  // Opt-in text profile: its own validator and bounded text functions; WLS-CORE/1 replay is unchanged.
  if (profile === TEXT_BUILD_PROFILE) return executeWlsCoreTextProgram(program);
  const core = validatePortableCoreBuild(program, profile);
  const vm = new WlsCoreExecution(core).run();
  requireValue(vm.halted && !vm.error);
  return {cycles: vm.cycleCount, result: {output: vm.output, returned: vm.result}};
}
