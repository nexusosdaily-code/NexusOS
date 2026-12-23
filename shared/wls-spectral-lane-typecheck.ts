// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Compile-Time Static Lane-Brand Type Checker
 * (`WLS_SPECTRAL_LANE_CHECK/1`).
 *
 * Promotes `LaneFrame<L>` isolation (e.g. Lane 1 Direct Messaging vs Lane 5
 * Financial Receipts) from runtime handle checks into a static compiler pass
 * over the compiled `WLS-CORE/1` instruction stream (`CoreProgram`), rejecting
 * cross-lane misuse, reserved lanes, and invalid text-lane operations BEFORE a
 * single VM instruction executes.
 *
 * Security & architectural boundaries:
 * - Read-only static pass over `CoreProgram`; leaves SHA-256-pinned
 *   `shared/wls-core-parser.ts` and `shared/wls-core-runtime.ts` untouched.
 * - Complements (never replaces) runtime fail-closed handle checks in
 *   `WlsSpectralGapHost`, providing defense-in-depth at both compile time and
 *   execution time.
 * - Static lane checking is a type-safety boundary, not cryptography.
 */

import type { Expr } from "./wls-core-parser";
import { compileWlsCore, type CoreInstruction, type CoreProgram } from "./wls-core-runtime";
import {
  Q51_CAPABILITY_BITS,
  Q51_LANE_MANIFOLD_TABLE,
  Q51_SUBMANIFOLD_TABLE,
  SPECTRAL_GAP_V2_PROFILE,
  getQ51LaneCapabilityMask,
  getQ51LaneManifoldEntry,
  getQ51SubManifoldCell,
  hasQ51LaneCapability,
  type HubActiveLaneId,
  type Q51CapabilityBit,
  type Q51LaneManifoldEntry,
  type Q51SubManifoldCell,
} from "./wls-spectral-gap-v2";

export {
  Q51_CAPABILITY_BITS,
  Q51_LANE_MANIFOLD_TABLE,
  Q51_SUBMANIFOLD_TABLE,
  getQ51LaneCapabilityMask,
  getQ51LaneManifoldEntry,
  getQ51SubManifoldCell,
  hasQ51LaneCapability,
  type Q51CapabilityBit,
  type Q51LaneManifoldEntry,
  type Q51SubManifoldCell,
};

export const WLS_SPECTRAL_LANE_CHECK_PROFILE = "WLS_SPECTRAL_LANE_CHECK/1" as const;
export const WLS_SPECTRAL_GAP_RUNTIME_PROFILE = "WLS-CORE-GAP/1" as const;

const GAP_HEADER = /^WLS-CORE-GAP\/1\r?\n/;
const OTHER_PROFILE_MARKER = /^[ \t]*(?:\/\/\s*)?WLS-(?:CORE|PY|JS|FIN)[-\w]*\/\d/m;

export function hasWlsSpectralGapHeader(source: string): boolean {
  return typeof source === "string" && GAP_HEADER.test(source);
}

export interface CompileSpectralGapOptions extends SpectralLaneTypecheckOptions {
  /**
   * Compile-time static lane-brand enforcement (`WLS_SPECTRAL_LANE_CHECK/1`).
   *
   * Defaults to `true`: cross-lane misuse, reserved lanes, invalid text lanes,
   * and branch-ambiguous lane reassignments are rejected at compile time with
   * `SpectralLaneTypeError` before a single VM instruction executes.
   *
   * Pass `staticLaneCheck: false` ONLY in defense-in-depth runtime guard tests
   * or diagnostic inspection harnesses that intentionally exercise the runtime
   * VM handle checks.
   */
  readonly staticLaneCheck?: boolean;
}

export interface SpectralGapCoreProgram {
  readonly profile: typeof WLS_SPECTRAL_GAP_RUNTIME_PROFILE;
  readonly core: CoreProgram;
  /** Static compile-time lane-brand verification report (`WLS_SPECTRAL_LANE_CHECK/1`). */
  readonly laneCheck: SpectralLaneTypecheckReport;
}

export type SpectralLaneDiagnosticCode =
  | "CROSS_LANE_MISMATCH"
  | "RESERVED_LANE"
  | "NON_TEXT_LANE"
  | "CAPABILITY_MISMATCH"
  | "INVALID_LANE_ARGUMENT"
  | "AMBIGUOUS_LANE_BRANCH";

export interface SpectralLaneDiagnostic {
  readonly code: SpectralLaneDiagnosticCode;
  readonly line: number;
  readonly operation: string;
  readonly message: string;
  readonly expectedLaneId?: number;
  readonly actualLaneId?: number;
  readonly requiredCapabilityMask?: number;
  readonly actualCapabilityMask?: number;
  readonly variable?: string;
}

export type StaticSpectralType =
  | { readonly kind: "lane_frame"; readonly laneId: HubActiveLaneId }
  | { readonly kind: "lane_frame_union"; readonly laneIds: readonly HubActiveLaneId[] }
  | { readonly kind: "adaptive_packet"; readonly laneId: HubActiveLaneId }
  | { readonly kind: "adaptive_decode_result"; readonly laneId: HubActiveLaneId }
  | { readonly kind: "spectral_gap" }
  | { readonly kind: "unknown" };

export interface SpectralLaneTypecheckOptions {
  /** Known lane brands for pre-bound host frames passed via `runWlsSpectralGap({ frames })`. */
  readonly frameLanes?: Readonly<Record<string, HubActiveLaneId>>;
}

export interface SpectralLaneTypecheckReport {
  readonly profile: typeof WLS_SPECTRAL_LANE_CHECK_PROFILE;
  readonly ok: boolean;
  readonly diagnostics: readonly SpectralLaneDiagnostic[];
  readonly inferredBindings: Readonly<Record<string, StaticSpectralType>>;
  readonly checkedInstructions: number;
}

export class SpectralLaneTypeError extends Error {
  readonly code: SpectralLaneDiagnosticCode;
  readonly diagnostics: readonly SpectralLaneDiagnostic[];

  constructor(diagnostics: readonly SpectralLaneDiagnostic[]) {
    const first = diagnostics[0];
    const summary = diagnostics
      .map((d) => `Line ${d.line} [${d.code}] (${d.operation}): ${d.message}`)
      .join("; ");
    super(`Static lane-brand check failed: ${summary}`);
    this.name = "SpectralLaneTypeError";
    this.code = first?.code ?? "CROSS_LANE_MISMATCH";
    this.diagnostics = Object.freeze([...diagnostics]);
  }
}

const UNKNOWN_TYPE: StaticSpectralType = Object.freeze({ kind: "unknown" });
const SPECTRAL_GAP_TYPE: StaticSpectralType = Object.freeze({ kind: "spectral_gap" });

function exprPath(expr: Expr): string | null {
  if (expr.kind === "name") return expr.name;
  if (expr.kind === "member") {
    const base = exprPath(expr.base);
    return base ? `${base}.${expr.name}` : null;
  }
  return null;
}

function staticNumericLiteral(expr: Expr | undefined): number | null {
  if (!expr) return null;
  if (expr.kind === "literal" && typeof expr.value === "number" && Number.isFinite(expr.value)) {
    return expr.value;
  }
  if (expr.kind === "unary" && expr.op === "-" && expr.value.kind === "literal" && typeof expr.value.value === "number") {
    return -expr.value.value;
  }
  return null;
}

/**
 * O(1) compile-time capability tier check against the Q51 sub-manifold bitmask
 * registry (`Q51_LANE_CAPABILITY_MASKS`). Fails closed on out-of-range lanes,
 * reserved quarantine lanes (6..14), or missing capability bits.
 */
export function validateLaneCapabilityTier(
  laneId: number,
  requiredCapabilityMask: number = Q51_CAPABILITY_BITS.ACTIVE,
): {
  readonly ok: boolean;
  readonly code?: SpectralLaneDiagnosticCode;
  readonly actualCapabilityMask: number;
} {
  if (!Number.isInteger(laneId) || laneId < 0 || laneId > 15) {
    return { ok: false, code: "INVALID_LANE_ARGUMENT", actualCapabilityMask: 0 };
  }
  const actualCapabilityMask = getQ51LaneCapabilityMask(laneId);
  if ((actualCapabilityMask & Q51_CAPABILITY_BITS.ACTIVE) === 0) {
    return { ok: false, code: "RESERVED_LANE", actualCapabilityMask };
  }
  if (!Number.isInteger(requiredCapabilityMask) || requiredCapabilityMask <= 0) {
    return { ok: false, code: "CAPABILITY_MISMATCH", actualCapabilityMask };
  }
  if ((actualCapabilityMask & requiredCapabilityMask) !== requiredCapabilityMask) {
    const code: SpectralLaneDiagnosticCode =
      requiredCapabilityMask === Q51_CAPABILITY_BITS.TEXT_PAYLOAD
        ? "NON_TEXT_LANE"
        : "CAPABILITY_MISMATCH";
    return { ok: false, code, actualCapabilityMask };
  }
  return { ok: true, actualCapabilityMask };
}

function mergeTypes(a: StaticSpectralType | undefined, b: StaticSpectralType): StaticSpectralType {
  if (!a || a.kind === "unknown") return b;
  if (b.kind === "unknown") return UNKNOWN_TYPE;
  if (a.kind === "lane_frame" && b.kind === "lane_frame") {
    if (a.laneId === b.laneId) return a;
    const merged = Array.from(new Set<HubActiveLaneId>([a.laneId, b.laneId])).sort((x, y) => x - y);
    return Object.freeze({ kind: "lane_frame_union", laneIds: Object.freeze(merged) });
  }
  if (
    (a.kind === "lane_frame" || a.kind === "lane_frame_union") &&
    (b.kind === "lane_frame" || b.kind === "lane_frame_union")
  ) {
    const aLanes = a.kind === "lane_frame" ? [a.laneId] : a.laneIds;
    const bLanes = b.kind === "lane_frame" ? [b.laneId] : b.laneIds;
    const merged = Array.from(new Set<HubActiveLaneId>([...aLanes, ...bLanes])).sort((x, y) => x - y);
    return merged.length === 1
      ? Object.freeze({ kind: "lane_frame", laneId: merged[0] })
      : Object.freeze({ kind: "lane_frame_union", laneIds: Object.freeze(merged) });
  }
  if (a.kind === b.kind) {
    if (a.kind === "spectral_gap") return SPECTRAL_GAP_TYPE;
    if (a.kind === "adaptive_packet" && b.kind === "adaptive_packet" && a.laneId === b.laneId) return a;
    if (a.kind === "adaptive_decode_result" && b.kind === "adaptive_decode_result" && a.laneId === b.laneId) return a;
  }
  return UNKNOWN_TYPE;
}

function validateLaneArg(
  expr: Expr | undefined,
  line: number,
  operation: string,
  requiredCapabilityMask: number,
  emit: (d: SpectralLaneDiagnostic) => void,
): HubActiveLaneId | null {
  if (!expr) return null;
  if (expr.kind === "literal" && typeof expr.value !== "number") {
    emit({
      code: "INVALID_LANE_ARGUMENT",
      line,
      operation,
      message: `${operation} requires an integer lane ID literal, received ${typeof expr.value}.`,
    });
    return null;
  }
  const value = staticNumericLiteral(expr);
  if (value === null) return null;
  const check = validateLaneCapabilityTier(value, requiredCapabilityMask);
  if (!check.ok) {
    if (check.code === "INVALID_LANE_ARGUMENT") {
      emit({
        code: "INVALID_LANE_ARGUMENT",
        line,
        operation,
        message: `Lane ${value} is outside the valid 4-bit range [0, 15] in ${SPECTRAL_GAP_V2_PROFILE}.`,
        actualLaneId: value,
      });
    } else if (check.code === "RESERVED_LANE") {
      emit({
        code: "RESERVED_LANE",
        line,
        operation,
        message: `Lane ${value} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`,
        actualLaneId: value,
        requiredCapabilityMask,
        actualCapabilityMask: check.actualCapabilityMask,
      });
    } else if (check.code === "NON_TEXT_LANE") {
      emit({
        code: "NON_TEXT_LANE",
        line,
        operation,
        message: `Lane ${value} does not accept text frames.`,
        actualLaneId: value,
        requiredCapabilityMask,
        actualCapabilityMask: check.actualCapabilityMask,
      });
    } else {
      emit({
        code: "CAPABILITY_MISMATCH",
        line,
        operation,
        message: `Lane ${value} lacks required Q51 capability bitmask 0x${requiredCapabilityMask.toString(16)} (has 0x${check.actualCapabilityMask.toString(16)}).`,
        actualLaneId: value,
        requiredCapabilityMask,
        actualCapabilityMask: check.actualCapabilityMask,
      });
    }
    return null;
  }
  return value as HubActiveLaneId;
}

function checkFrameMatchesExpectedLane(
  frameType: StaticSpectralType,
  expectedLaneId: HubActiveLaneId,
  line: number,
  operation: string,
  variable: string | undefined,
  emit: (d: SpectralLaneDiagnostic) => void,
): void {
  if (frameType.kind === "lane_frame") {
    if (frameType.laneId !== expectedLaneId) {
      emit({
        code: "CROSS_LANE_MISMATCH",
        line,
        operation,
        message: `Cross-lane mismatch: ${variable ? `variable "${variable}"` : "expression"} is LaneFrame<${frameType.laneId}>, cannot be used as LaneFrame<${expectedLaneId}>.`,
        expectedLaneId,
        actualLaneId: frameType.laneId,
        variable,
      });
    }
    return;
  }
  if (frameType.kind === "lane_frame_union") {
    emit({
      code: "AMBIGUOUS_LANE_BRANCH",
      line,
      operation,
      message: `Ambiguous lane brand: ${variable ? `variable "${variable}"` : "expression"} may hold lanes [${frameType.laneIds.join(", ")}] across branches and cannot safely satisfy LaneFrame<${expectedLaneId}> without an explicit narrow.`,
      expectedLaneId,
      variable,
    });
  }
}

function typesEqual(a: StaticSpectralType | undefined, b: StaticSpectralType | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "lane_frame" && b.kind === "lane_frame") return a.laneId === b.laneId;
  if (a.kind === "adaptive_packet" && b.kind === "adaptive_packet") return a.laneId === b.laneId;
  if (a.kind === "adaptive_decode_result" && b.kind === "adaptive_decode_result") return a.laneId === b.laneId;
  if (a.kind === "lane_frame_union" && b.kind === "lane_frame_union") {
    return a.laneIds.length === b.laneIds.length && a.laneIds.every((id, idx) => id === b.laneIds[idx]);
  }
  return true;
}

/**
 * Statically inspects a compiled `CoreProgram` and infers/verifies `LaneFrame<L>`
 * brands across all top-level and field (`define`) instructions before execution.
 */
export function typecheckCoreProgramLanes(
  core: CoreProgram,
  options: SpectralLaneTypecheckOptions = {},
): SpectralLaneTypecheckReport {
  const diagnostics: SpectralLaneDiagnostic[] = [];
  const seenDiagnostics = new Set<string>();
  const pushDiagnostic = (d: SpectralLaneDiagnostic): void => {
    const key = `${d.code}|${d.line}|${d.operation}|${d.variable ?? ""}|${d.expectedLaneId ?? ""}|${d.actualLaneId ?? ""}`;
    if (seenDiagnostics.has(key)) return;
    seenDiagnostics.add(key);
    diagnostics.push(d);
  };
  const env = new Map<string, StaticSpectralType>();

  for (const [name, laneId] of Object.entries(options.frameLanes ?? {})) {
    if (!hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.ACTIVE)) {
      pushDiagnostic({
        code: "RESERVED_LANE",
        line: 1,
        operation: "host.frameLanes",
        message: `Host frame binding "${name}" specifies reserved or invalid lane ${laneId}.`,
        actualLaneId: laneId,
        requiredCapabilityMask: Q51_CAPABILITY_BITS.ACTIVE,
        actualCapabilityMask: getQ51LaneCapabilityMask(laneId),
        variable: name,
      });
    } else {
      env.set(name, Object.freeze({ kind: "lane_frame", laneId }));
    }
  }

  function inferExpr(expr: Expr, scope: Map<string, StaticSpectralType>, line: number): StaticSpectralType {
    switch (expr.kind) {
      case "literal":
        return UNKNOWN_TYPE;
      case "name":
        return scope.get(expr.name) ?? UNKNOWN_TYPE;
      case "member": {
        const baseType = inferExpr(expr.base, scope, line);
        if (baseType.kind === "adaptive_decode_result" && expr.name === "frame") {
          return Object.freeze({ kind: "lane_frame", laneId: baseType.laneId });
        }
        return UNKNOWN_TYPE;
      }
      case "record": {
        for (const [, val] of expr.entries) inferExpr(val, scope, line);
        return UNKNOWN_TYPE;
      }
      case "binary":
        inferExpr(expr.left, scope, line);
        inferExpr(expr.right, scope, line);
        return UNKNOWN_TYPE;
      case "unary":
      case "fock":
        inferExpr(expr.value, scope, line);
        return UNKNOWN_TYPE;
      case "call": {
        const callee = exprPath(expr.target);
        const argTypes = expr.args.map((a) => inferExpr(a, scope, line));

        if (!callee) return UNKNOWN_TYPE;

        if (callee === "spectral_gap.pack") {
          return SPECTRAL_GAP_TYPE;
        }

        if (callee === "spectral_gap.pack_squeezed") {
          validateLaneArg(
            expr.args[0],
            line,
            callee,
            Q51_CAPABILITY_BITS.ACTIVE,
            pushDiagnostic,
          );
          return SPECTRAL_GAP_TYPE;
        }

        if (callee === "spectral_gap.encode_text") {
          const laneId = validateLaneArg(
            expr.args[0],
            line,
            callee,
            Q51_CAPABILITY_BITS.TEXT_PAYLOAD,
            pushDiagnostic,
          );
          return laneId !== null ? Object.freeze({ kind: "lane_frame", laneId }) : UNKNOWN_TYPE;
        }

        if (callee === "spectral_gap.decode_text") {
          const expectedLaneId = validateLaneArg(
            expr.args[1],
            line,
            callee,
            Q51_CAPABILITY_BITS.TEXT_PAYLOAD,
            pushDiagnostic,
          );
          if (expectedLaneId !== null && argTypes[0]) {
            const varName = expr.args[0]?.kind === "name" ? expr.args[0].name : undefined;
            checkFrameMatchesExpectedLane(argTypes[0], expectedLaneId, line, callee, varName, pushDiagnostic);
          }
          return UNKNOWN_TYPE;
        }

        if (callee === "spectral_gap.assert_lane") {
          const expectedLaneId = validateLaneArg(
            expr.args[1],
            line,
            callee,
            Q51_CAPABILITY_BITS.ACTIVE,
            pushDiagnostic,
          );
          if (expectedLaneId !== null) {
            const varName = expr.args[0]?.kind === "name" ? expr.args[0].name : undefined;
            if (argTypes[0]) {
              checkFrameMatchesExpectedLane(argTypes[0], expectedLaneId, line, callee, varName, pushDiagnostic);
            }
            return Object.freeze({ kind: "lane_frame", laneId: expectedLaneId });
          }
          return UNKNOWN_TYPE;
        }

        if (callee === "spectral_gap.vacuum_heartbeat") {
          validateLaneArg(
            expr.args[0],
            line,
            callee,
            Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM,
            pushDiagnostic,
          );
          return SPECTRAL_GAP_TYPE;
        }

        if (callee === "spectral_gap.encode_key_check") {
          const laneId = validateLaneArg(
            expr.args[0],
            line,
            callee,
            Q51_CAPABILITY_BITS.KEY_CONTROL,
            pushDiagnostic,
          );
          return laneId !== null ? Object.freeze({ kind: "lane_frame", laneId }) : UNKNOWN_TYPE;
        }

        if (callee === "spectral_gap.slice") {
          const srcType = argTypes[0];
          if (srcType && (srcType.kind === "lane_frame" || srcType.kind === "lane_frame_union")) {
            return srcType;
          }
          return UNKNOWN_TYPE;
        }

        if (callee === "spectral_gap.compare") {
          const left = argTypes[0];
          const right = argTypes[1];
          if (left?.kind === "lane_frame" && right?.kind === "lane_frame" && left.laneId !== right.laneId) {
            pushDiagnostic({
              code: "CROSS_LANE_MISMATCH",
              line,
              operation: callee,
              message: `Cross-lane comparison forbidden: cannot compare LaneFrame<${left.laneId}> with LaneFrame<${right.laneId}>.`,
              expectedLaneId: left.laneId,
              actualLaneId: right.laneId,
            });
          } else if (
            (left?.kind === "lane_frame_union" && right && (right.kind === "lane_frame" || right.kind === "lane_frame_union")) ||
            (right?.kind === "lane_frame_union" && left && (left.kind === "lane_frame" || left.kind === "lane_frame_union"))
          ) {
            pushDiagnostic({
              code: "AMBIGUOUS_LANE_BRANCH",
              line,
              operation: callee,
              message: `Ambiguous lane comparison: one or both operands carry branch-ambiguous lane brands.`,
            });
          }
          return UNKNOWN_TYPE;
        }

        if (callee === "spectral_channel.adaptive_encode") {
          const srcType = argTypes[0];
          if (srcType?.kind === "lane_frame") {
            if (!hasQ51LaneCapability(srcType.laneId, Q51_CAPABILITY_BITS.ADAPTIVE_CHANNEL)) {
              pushDiagnostic({
                code: "CAPABILITY_MISMATCH",
                line,
                operation: callee,
                message: `Lane ${srcType.laneId} does not support adaptive channel encoding.`,
                actualLaneId: srcType.laneId,
                requiredCapabilityMask: Q51_CAPABILITY_BITS.ADAPTIVE_CHANNEL,
                actualCapabilityMask: getQ51LaneCapabilityMask(srcType.laneId),
              });
              return UNKNOWN_TYPE;
            }
            return Object.freeze({ kind: "adaptive_packet", laneId: srcType.laneId });
          }
          return UNKNOWN_TYPE;
        }

        if (callee === "spectral_channel.adaptive_decode") {
          const pktType = argTypes[0];
          if (pktType?.kind === "adaptive_packet") {
            return Object.freeze({ kind: "adaptive_decode_result", laneId: pktType.laneId });
          }
          return UNKNOWN_TYPE;
        }

        return UNKNOWN_TYPE;
      }
    }
  }

  function checkRange(
    start: number,
    end: number,
    scope: Map<string, StaticSpectralType>,
    inBranch = false,
  ): number {
    // Track active conditional jump targets local to this scope so assignments
    // inside branches widen instead of silently overwriting a lane brand.
    const branchEndStack: number[] = [];
    let checked = 0;
    for (let pc = start; pc < end; pc++) {
      while (branchEndStack.length > 0 && pc >= branchEndStack[branchEndStack.length - 1]) {
        branchEndStack.pop();
      }
      const inst: CoreInstruction = core.code[pc];
      checked++;

      if (inst.op === "DEFINE") {
        // Check field body in an isolated child scope (seeded with top-level bindings
        // and unknown parameter types) then jump past the field body.
        const fieldScope = new Map<string, StaticSpectralType>(scope);
        for (const p of inst.params ?? []) {
          fieldScope.set(p, UNKNOWN_TYPE);
        }
        const bodyEnd = inst.target ?? pc + 1;
        checked += checkRange(pc + 1, bodyEnd, fieldScope, false);
        pc = bodyEnd - 1;
        continue;
      }

      if (inst.op === "JFALSE") {
        if (inst.value) inferExpr(inst.value, scope, inst.line);
        if (typeof inst.target === "number" && inst.target > pc) {
          branchEndStack.push(inst.target);
        }
        continue;
      }

      if (inst.op === "ITER") {
        if (inst.value) inferExpr(inst.value, scope, inst.line);
        if (typeof inst.target === "number" && inst.target > pc) {
          const loopEnd = Math.min(inst.target, end);
          const before = new Map(scope);
          checked += checkRange(pc + 1, loopEnd, scope, true);
          let widened = false;
          for (const [k, v] of scope.entries()) {
            if (!typesEqual(before.get(k), v)) {
              widened = true;
              break;
            }
          }
          // Re-check loop body once when a loop-carried binding widened so
          // back-edge uses earlier in the loop catch ambiguous lane reassignments.
          if (widened) {
            checkRange(pc + 1, loopEnd, scope, true);
          }
          pc = loopEnd - 1;
        }
        continue;
      }

      if (inst.op === "SET" && inst.name && inst.value) {
        const inferred = inferExpr(inst.value, scope, inst.line);
        const insideBranch = inBranch || branchEndStack.length > 0;
        if (insideBranch && scope.has(inst.name)) {
          scope.set(inst.name, mergeTypes(scope.get(inst.name), inferred));
        } else {
          scope.set(inst.name, inferred);
        }
        continue;
      }

      if ((inst.op === "EVAL" || inst.op === "OUTPUT" || inst.op === "RETURN") && inst.value) {
        inferExpr(inst.value, scope, inst.line);
        continue;
      }

      if (inst.op === "EFFECT" && inst.args) {
        for (const arg of inst.args) inferExpr(arg, scope, inst.line);
      }
    }
    return checked;
  }

  const checkedInstructions = checkRange(0, core.code.length, env);

  const inferredBindings: Record<string, StaticSpectralType> = {};
  for (const [k, v] of env.entries()) {
    if (v.kind !== "unknown") {
      inferredBindings[k] = v;
    }
  }

  return Object.freeze({
    profile: WLS_SPECTRAL_LANE_CHECK_PROFILE,
    ok: diagnostics.length === 0,
    diagnostics: Object.freeze(diagnostics),
    inferredBindings: Object.freeze(inferredBindings),
    checkedInstructions,
  });
}

/**
 * Fail-closed assertion that throws `SpectralLaneTypeError` if static
 * lane-brand checking detects any cross-lane mismatch, reserved lane,
 * invalid text lane, or branch-ambiguous lane misuse before VM execution.
 */
export function assertCoreProgramLaneTypes(
  core: CoreProgram,
  options: SpectralLaneTypecheckOptions = {},
): SpectralLaneTypecheckReport {
  const report = typecheckCoreProgramLanes(core, options);
  if (!report.ok) {
    throw new SpectralLaneTypeError(report.diagnostics);
  }
  return report;
}

export function compileWlsSpectralGap(
  source: string,
  options: CompileSpectralGapOptions = {},
): SpectralGapCoreProgram {
  if (typeof source !== "string") {
    throw new Error("WLS-CORE-GAP/1 source must be a string");
  }
  const hasHeader = GAP_HEADER.test(source);
  const body = hasHeader ? source.replace(/^WLS-CORE-GAP\/1\r?/, "") : source;
  if (hasHeader && OTHER_PROFILE_MARKER.test(body)) {
    throw new Error("WLS-CORE-GAP/1 source must not contain another profile marker");
  }
  const core = compileWlsCore(body);
  const enforceStaticLaneCheck = options.staticLaneCheck !== false;
  const laneCheck = enforceStaticLaneCheck
    ? assertCoreProgramLaneTypes(core, options)
    : typecheckCoreProgramLanes(core, options);
  return Object.freeze({
    profile: WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
    core,
    laneCheck,
  });
}

/**
 * Explicit alias for compiling a `WLS-CORE-GAP/1` program with compile-time
 * static lane-brand enforcement (`WLS_SPECTRAL_LANE_CHECK/1`), which is also
 * the default behavior of `compileWlsSpectralGap`.
 */
export function compileWlsSpectralGapStrict(
  source: string,
  options: SpectralLaneTypecheckOptions = {},
): SpectralGapCoreProgram {
  return compileWlsSpectralGap(source, { ...options, staticLaneCheck: true });
}

// ── Phase 5: Reserved Quarantine Band Routing (Claim #30) ────────────────
// Routes malformed, replay-suspect, stale, or tampered frames into the
// fail-closed reserved quarantine lanes (`6..14`) for audit rather than
// silently dropping them or mixing them into active lanes (`0..5, 15`).
// Software audit quarantine only — not cosmology.

export const QUARANTINE_LANE_PROFILE = "WLS_QUARANTINE_BAND/1" as const;
export const QUARANTINE_LANE_MIN = 6 as const;
export const QUARANTINE_LANE_MAX = 14 as const;
export const QUARANTINE_DEFAULT_CAPACITY = 256;

export const QUARANTINE_LANE_IDS = Object.freeze({
  MALFORMED_FRAME: 6,
  REPLAY_SUSPECT: 7,
  STALE_COHERENCE: 8,
  ANCHOR_MISMATCH: 9,
  CROSS_LANE_VIOLATION: 10,
  UNCORRECTABLE_FEC: 11,
  STORM_THROTTLED: 12,
  BUDGET_OVERFLOW: 13,
  AUDIT_GENERAL: 14,
} as const);

export type QuarantineLaneId = (typeof QUARANTINE_LANE_IDS)[keyof typeof QUARANTINE_LANE_IDS];

export type QuarantineReason =
  | "malformed_frame"
  | "replay_suspect"
  | "stale_coherence"
  | "anchor_mismatch"
  | "cross_lane_violation"
  | "uncorrectable_fec"
  | "storm_throttled"
  | "budget_overflow"
  | "audit_general";

const QUARANTINE_REASON_TO_LANE: Readonly<Record<QuarantineReason, QuarantineLaneId>> = Object.freeze({
  malformed_frame: QUARANTINE_LANE_IDS.MALFORMED_FRAME,
  replay_suspect: QUARANTINE_LANE_IDS.REPLAY_SUSPECT,
  stale_coherence: QUARANTINE_LANE_IDS.STALE_COHERENCE,
  anchor_mismatch: QUARANTINE_LANE_IDS.ANCHOR_MISMATCH,
  cross_lane_violation: QUARANTINE_LANE_IDS.CROSS_LANE_VIOLATION,
  uncorrectable_fec: QUARANTINE_LANE_IDS.UNCORRECTABLE_FEC,
  storm_throttled: QUARANTINE_LANE_IDS.STORM_THROTTLED,
  budget_overflow: QUARANTINE_LANE_IDS.BUDGET_OVERFLOW,
  audit_general: QUARANTINE_LANE_IDS.AUDIT_GENERAL,
});

/** Returns true iff `laneId` sits strictly inside the reserved quarantine band (`6..14`). */
export function isQuarantineLaneId(laneId: number): laneId is QuarantineLaneId {
  return (
    Number.isInteger(laneId) &&
    laneId >= QUARANTINE_LANE_MIN &&
    laneId <= QUARANTINE_LANE_MAX &&
    hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.QUARANTINE_RESERVED) &&
    !hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.ACTIVE)
  );
}

/** Deterministically maps a quarantine reason to its dedicated reserved quarantine lane (`6..14`). */
export function selectQuarantineLane(reason: QuarantineReason): QuarantineLaneId {
  if (!Object.prototype.hasOwnProperty.call(QUARANTINE_REASON_TO_LANE, reason)) {
    throw new Error(`Unsupported quarantine reason: ${String(reason)}.`);
  }
  return QUARANTINE_REASON_TO_LANE[reason];
}

export interface QuarantineRecord {
  readonly profile: typeof QUARANTINE_LANE_PROFILE;
  readonly id: string;
  /** Reserved quarantine lane (`6..14`), guaranteed disjoint from active lanes (`0..5, 15`). */
  readonly quarantineLaneId: QuarantineLaneId;
  /** Original declared source lane (if any) before rejection. */
  readonly sourceLaneId: number | null;
  readonly reason: QuarantineReason;
  readonly detail: string;
  readonly capturedAtMs: number;
  /** Optional non-executing audit digest (e.g. SHA-256 hex) of the rejected frame/packet. */
  readonly payloadDigestHex?: string;
}

export interface QuarantineEntryInput {
  readonly sourceLaneId?: number | null;
  readonly reason: QuarantineReason;
  readonly detail: string;
  readonly capturedAtMs: number;
  readonly payloadDigestHex?: string;
}

/**
 * Bounded audit router for reserved quarantine lanes (`6..14`, Claim #30).
 * Records malformed, replay-suspect, stale, or cross-lane frames in reserved
 * quarantine lanes for deterministic audit while keeping active lanes isolated.
 */
export class QuarantineBandRouter {
  private readonly maxEntries: number;
  private readonly records: QuarantineRecord[] = [];
  private nextSeq = 1;
  private totalCount = 0;
  private evicted = 0;

  constructor(options?: { readonly maxEntries?: number }) {
    const maxEntries = options?.maxEntries ?? QUARANTINE_DEFAULT_CAPACITY;
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new Error("QuarantineBandRouter maxEntries must be a positive safe integer.");
    }
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.records.length;
  }

  get capacity(): number {
    return this.maxEntries;
  }

  get totalQuarantined(): number {
    return this.totalCount;
  }

  get evictedCount(): number {
    return this.evicted;
  }

  quarantine(input: QuarantineEntryInput): Readonly<QuarantineRecord> {
    if (!input || typeof input !== "object") {
      throw new Error("Quarantine entry must be an object.");
    }
    if (typeof input.detail !== "string" || input.detail.trim().length === 0) {
      throw new Error("Quarantine entry requires a non-empty detail string.");
    }
    if (typeof input.capturedAtMs !== "number" || !Number.isFinite(input.capturedAtMs) || input.capturedAtMs < 0) {
      throw new Error("Quarantine entry requires a non-negative finite capturedAtMs.");
    }
    const quarantineLaneId = selectQuarantineLane(input.reason);
    if (!isQuarantineLaneId(quarantineLaneId)) {
      throw new Error(`Resolved lane ${quarantineLaneId} is not a reserved quarantine lane.`);
    }
    const sourceLaneId =
      typeof input.sourceLaneId === "number" && Number.isInteger(input.sourceLaneId)
        ? input.sourceLaneId
        : null;

    const record: QuarantineRecord = Object.freeze({
      profile: QUARANTINE_LANE_PROFILE,
      id: `q${quarantineLaneId}:${this.nextSeq++}`,
      quarantineLaneId,
      sourceLaneId,
      reason: input.reason,
      detail: input.detail,
      capturedAtMs: input.capturedAtMs,
      ...(typeof input.payloadDigestHex === "string" && input.payloadDigestHex.length > 0
        ? { payloadDigestHex: input.payloadDigestHex }
        : {}),
    });

    if (this.records.length >= this.maxEntries) {
      this.records.shift();
      this.evicted++;
    }
    this.records.push(record);
    this.totalCount++;
    return record;
  }

  listByQuarantineLane(quarantineLaneId: QuarantineLaneId): readonly QuarantineRecord[] {
    if (!isQuarantineLaneId(quarantineLaneId)) {
      throw new Error(`Lane ${String(quarantineLaneId)} is not a reserved quarantine lane (6..14).`);
    }
    return Object.freeze(this.records.filter((r) => r.quarantineLaneId === quarantineLaneId));
  }

  listAll(): readonly QuarantineRecord[] {
    return Object.freeze([...this.records]);
  }

  countByReason(): Readonly<Record<QuarantineReason, number>> {
    const counts: Record<QuarantineReason, number> = {
      malformed_frame: 0,
      replay_suspect: 0,
      stale_coherence: 0,
      anchor_mismatch: 0,
      cross_lane_violation: 0,
      uncorrectable_fec: 0,
      storm_throttled: 0,
      budget_overflow: 0,
      audit_general: 0,
    };
    for (const r of this.records) {
      counts[r.reason]++;
    }
    return Object.freeze(counts);
  }

  drain(): readonly QuarantineRecord[] {
    const copy = Object.freeze([...this.records]);
    this.records.length = 0;
    return copy;
  }
}
