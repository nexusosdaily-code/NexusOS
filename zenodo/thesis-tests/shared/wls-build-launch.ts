import { compileExtendedBuildCore, compileWlsCore, WlsCoreExecution } from "./wls-core-runtime";
import { usesWlsCore, type Expr } from "./wls-core-parser";
import { compilePythonWavelength, translatePython } from "./wavelength-python";
import { executePythonWavelength } from "./wavelength-python-vm";
import { assertVmSource } from "./vm-security";
import { EXTENDED_BUILD_PROFILE, hasExtendedBuildHeader, sourceBytesForBuild, encodeBuildProgram, type BuildProfile } from "./wls-build-contract";
import { validatePortableCoreBuild } from "./wls-portable-replay";

// A source-lowering contract, NOT a new execution profile or proof version.
export const PORTABLE_CORE_SOURCE_COMPATIBILITY = "WLS-CORE-PORTABLE-SOURCE/1" as const;

export class BuildProfileCapabilityError extends Error {
  constructor(readonly line: number) {
    super(`Line ${line}: this operation is not supported by the effect-free server launch profile.`);
  }
}

function memberPath(expr: Expr): string | null {
  if (expr.kind === "name") return expr.name;
  if (expr.kind !== "member") return null;
  // Only a single static namespace member is a permissible call.
  return expr.base.kind === "name" ? `${expr.base.name}.${expr.name}` : null;
}

/** Launch is a stricter pure subset; validate all compiled branches and fields. */
function prepareCore(source: string, extended: boolean, portableSource: boolean) {
  if (!extended && (!usesWlsCore(source) || hasExtendedBuildHeader(source))) throw new Error("Native WavelengthScript source required");
  const program = extended ? compileExtendedBuildCore(source) : compileWlsCore(source);
  const pure = new Set(["print", "Ψ", "physics.wavelength", "physics.energy", "physics.band"]);
  let nodes = 0;
  function review(expr: Expr, line: number, depth = 0): void {
    if (++nodes > 8192 || depth > 64) throw new Error("Build expression budget exceeded");
    const visit = (node: Expr) => review(node, line, depth + 1);
    switch (expr.kind) {
      case "call": {
        const name = memberPath(expr.target);
        if (!name || (!pure.has(name) && !program.fields.has(name))) throw new BuildProfileCapabilityError(line);
        expr.args.forEach(visit);
        break;
      }
      case "record": expr.entries.forEach(([, value]) => visit(value)); break;
      case "member": visit(expr.base); break;
      case "binary":
        // Only AST operators change. Names, strings, comments, lines and budgets do not.
        if (portableSource && expr.op === "and") expr.op = "&&";
        if (portableSource && expr.op === "or") expr.op = "||";
        visit(expr.left); visit(expr.right); break;
      case "unary": visit(expr.value); break;
      case "fock": throw new BuildProfileCapabilityError(line);
    }
  }
  for (const i of program.code) {
    if (i.op === "EFFECT" || i.agent) throw new BuildProfileCapabilityError(i.line);
    if (i.value) review(i.value, i.line);
  }
  return program;
}

export function prepareBuild(profile: BuildProfile, source: string) {
  return prepareBuildInternal(profile, source, false);
}

/**
 * Explicit, prospective opt-in. Output uses the retained execution profile and
 * must pass its existing imported-IR validator BEFORE any computation runs.
 * Existing service callers remain on prepareBuild; no automatic migration.
 */
export function preparePortableCoreBuild(
  profile: Exclude<BuildProfile, "WLS-PY/1">,
  source: string,
  compatibility: typeof PORTABLE_CORE_SOURCE_COMPATIBILITY,
) {
  if (compatibility !== PORTABLE_CORE_SOURCE_COMPATIBILITY)
    throw new Error("Unsupported core source compatibility version");
  if (profile !== "WLS-CORE/1" && profile !== EXTENDED_BUILD_PROFILE)
    throw new Error("Portable core source compatibility requires a core build profile");
  return {
    ...prepareBuildInternal(profile, source, true),
    sourceCompatibility: compatibility,
  };
}

function prepareBuildInternal(profile: BuildProfile, source: string, portableSource: boolean) {
  if (profile !== EXTENDED_BUILD_PROFILE) assertVmSource(source);
  if (!source.trim() || source.length > sourceBytesForBuild(profile) ||
      new TextEncoder().encode(source).length > sourceBytesForBuild(profile))
    throw new Error("Build source is empty or exceeds its UTF-8 source budget");
  if (profile === "WLS-PY/1") {
    // Accept Python source here, never client-supplied executable IR.
    const translated = translatePython(source);
    const code = compilePythonWavelength(translated);
    if (code.length <= 1) throw new Error("Build contains no executable instructions");
    return { program: encodeBuildProgram(profile, code), run() {
      const result = executePythonWavelength(translated);
      if (result.trace.at(-1)?.op !== "HALT") throw new Error("Build did not reach HALT");
      return { cycles: result.cycles, result: { output: result.output } };
    } };
  }
  if (profile !== "WLS-CORE/1" && profile !== EXTENDED_BUILD_PROFILE) throw new Error("Unsupported build profile");
  const core = prepareCore(source, profile === EXTENDED_BUILD_PROFILE, portableSource);
  let entry = 0;
  while (core.code[entry]?.op === "DEFINE") entry = core.code[entry].target!;
  if (core.code[entry]?.op === "HALT") throw new Error("Build contains no top-level computation");
  const program = encodeBuildProgram(profile, core.code);
  if (profile === EXTENDED_BUILD_PROFILE && new TextEncoder().encode(program).length > 512 * 1024)
    throw new Error("Extended compiled program exceeds 512 KiB");
  if (portableSource) validatePortableCoreBuild(program, profile);
  return { program, core, run() {
    const vm = new WlsCoreExecution(core).run();
    if (!vm.halted || vm.error) throw new Error("WLS build did not complete");
    return { cycles: vm.cycleCount, result: { output: vm.output, returned: vm.result } };
  } };
}
