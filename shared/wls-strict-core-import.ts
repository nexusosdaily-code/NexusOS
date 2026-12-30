import { type BuildProfile } from "./wls-build-contract";
import { checkName } from "./wls-core-parser";
import { validatePortableCoreBuild } from "./wls-portable-replay";
import { preparePortableCoreBuild, PORTABLE_CORE_SOURCE_COMPATIBILITY } from "./wls-build-launch";

/**
 * Prospective admission contract, not a new execution profile or proof claim.
 * Existing importers/preparers intentionally do not select this contract.
 */
export const STRICT_CORE_IMPORT = "WLS-CORE-STRICT-IMPORT/1" as const;

// '$' alone would also accept a name immediately before a final line break.
const identifier = /^[\p{L}_][\p{L}\p{N}_]*(?![\s\S])/u;
const instructions: Record<string, readonly string[]> = {
  DEFINE: ["op", "name", "params", "line", "agent", "target"],
  SET: ["op", "name", "value", "line"],
  EVAL: ["op", "value", "line"],
  OUTPUT: ["op", "value", "line"],
  RETURN: ["op", "value", "line"],
  JFALSE: ["op", "value", "line", "target"],
  ITER: ["op", "value", "line", "target"],
  NEXT: ["op", "target", "line"],
  HALT: ["op", "line"],
};
const expressions: Record<string, readonly string[]> = {
  literal: ["kind", "value"],
  name: ["kind", "name"],
  member: ["kind", "base", "name"],
  record: ["kind", "entries"],
  binary: ["kind", "op", "left", "right"],
  unary: ["kind", "op", "value"],
  call: ["kind", "target", "args"],
};
type ObjectValue = Record<string, unknown>;
function reject(): never { throw new Error("Unsupported strict core import contract or instructions."); }
function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) reject();
  return value as ObjectValue;
}
function exact(value: ObjectValue, keys: readonly string[] | undefined) {
  // Property order is part of this new contract's compiler-shaped byte encoding.
  const actual = Object.keys(value);
  if (!keys || actual.length !== keys.length || keys.some((key, index) => actual[index] !== key)) reject();
}

export function validateStrictPortableCoreBuild(program: string, profile: BuildProfile, contract: string) {
  if (contract !== STRICT_CORE_IMPORT || !["WLS-CORE/1", "WLS-CORE-LAUNCH/2"].includes(profile)) reject();
  // Reuse, never weaken, the retained pure-call, control-flow and resource fence.
  const core = validatePortableCoreBuild(program, profile);
  const extended = profile === "WLS-CORE-LAUNCH/2";
  function name(value: unknown) {
    if (typeof value !== "string" || !identifier.test(value) || (extended && value.length > 128)) reject();
    checkName(value);
  }
  function expression(value: unknown) {
    const e = object(value);
    exact(e, expressions[String(e.kind)]);
    switch (e.kind) {
      case "literal":
        if (typeof e.value === "number" && (!Number.isFinite(e.value) ||
          (Number.isInteger(e.value) && !Number.isSafeInteger(e.value)))) reject();
        if (extended && typeof e.value === "string" && e.value.length > 4096) reject();
        break;
      case "name": name(e.name); break;
      case "member": expression(e.base); name(e.name); break;
      case "record":
        for (const [key, item] of e.entries as [unknown, unknown][]) { name(key); expression(item); }
        break;
      case "binary": expression(e.left); expression(e.right); break;
      case "unary": expression(e.value); break;
      case "call":
        expression(e.target);
        for (const arg of e.args as unknown[]) expression(arg);
        break;
      default: reject();
    }
  }
  for (const instruction of core.code) {
    const raw = instruction as unknown as ObjectValue;
    exact(raw, instructions[instruction.op]);
    if (instruction.line > (extended ? 131072 : 65536)) reject();
    if (instruction.name !== undefined) name(instruction.name);
    if (instruction.op === "DEFINE") {
      if (instruction.agent !== false || !instruction.params || instruction.params.length > 64) reject();
      instruction.params.forEach(name);
    }
    if (instruction.value !== undefined) expression(instruction.value);
  }
  return core;
}

/** Explicit opt-in only; admission does not run the computation. */
export function prepareStrictPortableCoreBuild(profile: BuildProfile, source: string, contract: string) {
  if (contract !== STRICT_CORE_IMPORT || (profile !== "WLS-CORE/1" && profile !== "WLS-CORE-LAUNCH/2")) reject();
  const prepared = preparePortableCoreBuild(profile, source, PORTABLE_CORE_SOURCE_COMPATIBILITY);
  validateStrictPortableCoreBuild(prepared.program, profile, contract);
  return { ...prepared, importCompatibility: STRICT_CORE_IMPORT };
}
