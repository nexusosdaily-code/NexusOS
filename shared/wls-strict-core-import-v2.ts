import { type BuildProfile } from "./wls-build-contract";
import { type Expr } from "./wls-core-parser";
import { STRICT_CORE_IMPORT, validateStrictPortableCoreBuild } from "./wls-strict-core-import";

/**
 * Prospective admission only. No service, preparer, proof reader or default
 * selects this version. Keep the retained /1 candidate and its pins unchanged.
 */
export const STRICT_CORE_IMPORT_V2 = "WLS-CORE-STRICT-IMPORT/2" as const;

export function validateStrictPortableCoreBuildV2(program: string, profile: BuildProfile, contract: string) {
  const reject = (): never => { throw new Error("Unsupported strict core import contract or instructions."); };
  if (contract !== STRICT_CORE_IMPORT_V2) reject();
  // /2 is a strict subset of /1; neither fallback nor normalization occurs.
  // This bounded pass runs after all retained admission/resource fences.
  const core = validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT);
  function expression(expr: Expr): void {
    switch (expr.kind) {
      case "binary":
        if (typeof expr.op !== "string") reject();
        expression(expr.left); expression(expr.right); break;
      case "unary":
        if (typeof expr.op !== "string") reject();
        expression(expr.value); break;
      case "member": expression(expr.base); break;
      case "record": expr.entries.forEach(([, value]) => expression(value)); break;
      case "call": expression(expr.target); expr.args.forEach(expression); break;
    }
  }
  for (const instruction of core.code) {
    if (typeof instruction.op !== "string") reject();
    if (instruction.value !== undefined) expression(instruction.value);
  }
  return core;
}
