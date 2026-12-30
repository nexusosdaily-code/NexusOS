import { spawnSync } from "node:child_process";

// Test-only transport. Keep this independent of production arithmetic so a
// broken/unavailable checker can never be replaced by a kernel-generated answer.
export type Verdict = { ok: true; results: string[] } | { ok: false };
export type OracleProcess = {
  command?: string;
  args?: string[];
  timeout?: number;
  maxBuffer?: number;
};

export function oracle(jsons: string[], checker: OracleProcess = {}): Verdict[] {
  const child = spawnSync(checker.command ?? "python",
    checker.args ?? ["-I", "-B", "scripts/fixtures/wls-fin-exact-oracle.py"], {
      input: JSON.stringify(jsons), encoding: "utf8",
      timeout: checker.timeout ?? 15000, maxBuffer: checker.maxBuffer ?? 8 * 1024 * 1024,
      // The checker needs no application credentials or service configuration.
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT },
    });
  if (child.error || child.status !== 0 || child.signal || child.stderr)
    throw new Error(`Numeric oracle failed (never skip/fallback): ${
      child.error ?? (child.stderr || child.signal || `exit ${child.status}`)}`);
  let results: unknown;
  try {
    results = JSON.parse(child.stdout);
  } catch {
    throw new Error("Malformed numeric oracle output: invalid JSON");
  }
  // Response schema decisions (test-only, structural, no arithmetic):
  // - one verdict per submitted program, in order;
  // - every verdict has exactly the keys {ok, results} when accepted and
  //   exactly {ok} when rejected; unknown keys are invalid, not ignored;
  // - an accepted verdict carries exactly one canonical decimal result per
  //   instruction of its own program. Empty results are therefore invalid
  //   (WLS-FIN-EXACT/1 programs have at least one instruction), and an
  //   accepted verdict for input without a parseable instructions array is
  //   invalid. Only the instruction count is read; nothing is evaluated.
  if (!Array.isArray(results) || results.length !== jsons.length ||
      results.some((row, index) => !validVerdict(row, jsons[index])))
    throw new Error("Malformed numeric oracle output");
  return results as Verdict[];
}

const canonical = /^(?:0|-?[1-9][0-9]*)$/;

function instructionCount(json: string): number | undefined {
  try {
    const program: unknown = JSON.parse(json);
    if (program && typeof program === "object" && !Array.isArray(program)) {
      const instructions = (program as { instructions?: unknown }).instructions;
      if (Array.isArray(instructions)) return instructions.length;
    }
  } catch {
    // An unparseable program can only be rejected; see validVerdict.
  }
  return undefined;
}

function validVerdict(row: unknown, json: string): boolean {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  const keys = Object.keys(row).sort();
  const { ok, results } = row as { ok?: unknown; results?: unknown };
  if (ok === false) return keys.length === 1 && keys[0] === "ok";
  if (ok !== true || keys.length !== 2 || keys[0] !== "ok" || keys[1] !== "results") return false;
  const count = instructionCount(json);
  return Array.isArray(results) && count !== undefined && count > 0 && results.length === count &&
    results.every(value => typeof value === "string" && canonical.test(value));
}
