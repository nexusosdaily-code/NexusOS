/**
 * Capability-free WLS-FIN-EXACT/1 reference instruction library.
 * Not registered with any historical VM or financial effect dispatcher.
 * Normative semantics: docs/wls-fin-exact.md.
 */
import { z } from "zod";

export const WLS_FIN_EXACT_PROFILE = "WLS-FIN-EXACT/1";
export const FIN_EXACT_LIMITS = Object.freeze({ bytes: 262_144, instructions: 12 });
export const FIN_STORAGE_MAX = 9_223_372_036_854_775_807n;
const INTERMEDIATE_MAX = 170_141_183_460_469_231_731_687_303_715_884_105_727n;

function checked(value: bigint, limit = FIN_STORAGE_MAX): bigint {
  if (value < -limit || value > limit) throw new Error("Exact integer overflow");
  return value;
}

export const exactUnitsSchema = z.string().max(20)
  .regex(/^(?:0|-?[1-9][0-9]*)$/)
  .refine(value => {
    // Guard independently: a failed regex must never reach BigInt parsing.
    if (!/^(?:0|-?[1-9][0-9]*)$/.test(value) || value.length > 20) return false;
    const n = BigInt(value);
    return n.toString() === value && n >= -FIN_STORAGE_MAX && n <= FIN_STORAGE_MAX;
  }, "Noncanonical or storage-overflow integer");
const u = exactUnitsSchema;
const instructionSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), a: u, b: u }).strict(),
  z.object({ op: z.literal("subtract"), a: u, b: u }).strict(),
  z.object({ op: z.literal("multiply"), a: u, b: u }).strict(),
  z.object({ op: z.literal("exact_divide"), a: u, b: u }).strict(),
  z.object({ op: z.literal("floor_ratio"), a: u, b: u, denominator: u }).strict(),
  z.object({ op: z.literal("half_up_ratio"), a: u, b: u, denominator: u }).strict(),
  z.object({ op: z.literal("cumulative_floor"), before: u, increment: u, numerator: u, denominator: u }).strict(),
  z.object({ op: z.literal("founding_convert"), direction: z.enum(["nxt_to_internal_sats", "internal_sats_to_nxt"]), amount: u }).strict(),
  z.object({ op: z.literal("balance"), balance: u, delta: u, minimum: u, maximum: u }).strict(),
  z.object({ op: z.literal("issuance"), amount: u, minimum: u, maximum: u }).strict(),
]);
const programSchema = z.object({
  profile: z.literal(WLS_FIN_EXACT_PROFILE),
  instructions: z.array(instructionSchema).min(1).max(FIN_EXACT_LIMITS.instructions),
}).strict();
const expectedSchema = z.object({
  profile: z.literal(WLS_FIN_EXACT_PROFILE),
  results: z.array(u).min(1).max(FIN_EXACT_LIMITS.instructions),
}).strict();

function parseBounded(json: string): unknown {
  if (typeof json !== "string" || json.length > FIN_EXACT_LIMITS.bytes ||
      new TextEncoder().encode(json).byteLength > FIN_EXACT_LIMITS.bytes)
    throw new Error("Exact arithmetic evidence budget exceeded");
  return JSON.parse(json);
}
function positive(n: bigint): bigint {
  if (n <= 0n) throw new Error("Positive integer required");
  return n;
}
function nonnegative(n: bigint): bigint {
  if (n < 0n) throw new Error("Nonnegative integer required");
  return n;
}
function floor(n: bigint, d: bigint): bigint {
  positive(d);
  return n / d - (n < 0n && n % d !== 0n ? 1n : 0n);
}
function product(a: bigint, b: bigint): bigint {
  return checked(a * b, INTERMEDIATE_MAX);
}
function bounded(amount: bigint, minimum: bigint, maximum: bigint): bigint {
  nonnegative(minimum);
  if (minimum > maximum || amount < minimum || amount > maximum)
    throw new Error("Explicit policy bounds exceeded");
  return checked(amount);
}
function evaluate(i: z.infer<typeof instructionSchema>): bigint {
  switch (i.op) {
    case "add": return checked(BigInt(i.a) + BigInt(i.b));
    case "subtract": return checked(BigInt(i.a) - BigInt(i.b));
    case "multiply": return checked(product(BigInt(i.a), BigInt(i.b)));
    case "exact_divide": {
      const a = BigInt(i.a), b = positive(BigInt(i.b));
      if (a % b !== 0n) throw new Error("Exact division requires divisibility");
      return a / b;
    }
    case "floor_ratio":
      return checked(floor(product(BigInt(i.a), BigInt(i.b)), BigInt(i.denominator)));
    case "half_up_ratio": {
      const n = product(nonnegative(BigInt(i.a)), nonnegative(BigInt(i.b)));
      const d = positive(BigInt(i.denominator)), remainder = n % d;
      return checked(n / d + (remainder >= d - remainder ? 1n : 0n));
    }
    case "cumulative_floor": {
      const before = nonnegative(BigInt(i.before)), increment = nonnegative(BigInt(i.increment));
      const numerator = nonnegative(BigInt(i.numerator)), d = positive(BigInt(i.denominator));
      const after = checked(before + increment);
      if (after > d) throw new Error("Cumulative redemption exceeds denominator");
      return checked(floor(product(after, numerator), d) - floor(product(before, numerator), d));
    }
    case "founding_convert": {
      const amount = positive(BigInt(i.amount));
      if (i.direction === "internal_sats_to_nxt") return checked(product(amount, 100_000n));
      if (amount % 100_000n !== 0n) throw new Error("Conversion requires whole internal sats");
      return positive(amount / 100_000n);
    }
    case "balance":
      nonnegative(BigInt(i.balance));
      return bounded(checked(BigInt(i.balance) + BigInt(i.delta)), BigInt(i.minimum), BigInt(i.maximum));
    case "issuance":
      return bounded(positive(BigInt(i.amount)), positive(BigInt(i.minimum)), BigInt(i.maximum));
  }
}

/** Only entry to evaluation: bounded inert JSON, never live executor objects. */
export function evaluateExactFinancialJson(json: string) {
  const program = programSchema.parse(parseBounded(json));
  const results = program.instructions.map(i => evaluate(i).toString());
  return Object.freeze({
    profile: WLS_FIN_EXACT_PROFILE,
    results: Object.freeze(results),
    instructionsUsed: program.instructions.length,
    writesPerformed: 0,
    financialCapabilities: false,
  });
}

/** Separately bounded expectations are not an authority or authenticated policy. */
export function parseExactFinancialExpectations(json: string) {
  return expectedSchema.parse(parseBounded(json));
}
