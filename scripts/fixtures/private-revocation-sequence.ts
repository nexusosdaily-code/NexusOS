/** Offline test machinery only. Traces contain commands, never keys or frames. */
export type Command = Readonly<{ op: string; pick: number }>;
export class ModelViolation extends Error {
  constructor(readonly rule: string) { super(rule); }
}
export function invariant(rule: string, condition: unknown): asserts condition {
  if (!condition) throw new ModelViolation(rule);
}
export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return state >>> 0;
  };
}
export function commands(seed: number, count: number, operations: readonly string[]): Command[] {
  const next = seeded(seed);
  return Array.from({ length: count }, () => ({
    op: operations[next() % operations.length], pick: next(),
  }));
}
/**
 * Preserve the same invariant failure, not just any exception. Finish with a
 * deletion pass: no individual remaining command can be removed (1-minimal,
 * not a claim of globally shortest). Unexpected errors are not swallowed.
 */
export function minimalFailure(input: readonly Command[], rule: string,
  run: (trace: readonly Command[]) => void): Command[] {
  const fails = (trace: readonly Command[]) => {
    try { run(trace); return false; }
    catch (error) {
      if (!(error instanceof ModelViolation)) throw error;
      return error.rule === rule;
    }
  };
  let result = [...input], size = Math.max(1, Math.floor(result.length / 2));
  while (size >= 1) {
    let reduced = false;
    for (let start = 0; start < result.length; start += size) {
      const candidate = [...result.slice(0, start), ...result.slice(start + size)];
      if (fails(candidate)) { result = candidate; reduced = true; break; }
    }
    if (!reduced) size = Math.floor(size / 2);
  }
  return result;
}
export function checkSequence(seed: number, trace: readonly Command[],
  run: (trace: readonly Command[]) => void) {
  try { run(trace); }
  catch (error) {
    if (!(error instanceof ModelViolation)) throw error;
    const minimal = minimalFailure(trace, error.rule, run);
    // Only authored labels and integer selectors are emitted, even if an
    // underlying exception happens to contain sensitive material.
    throw new Error(`Revocation model: ${error.rule}; seed=${seed}; ` +
      `replay=${JSON.stringify(minimal)}`);
  }
}
