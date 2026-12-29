// Independent handwritten decimal answers, shared by Node and native browsers.
// Never generate expected values using the implementation under test.
export const vectors: [string, Record<string, string>, string][] = [
  ["above binary64", { op: "add", a: "9007199254740992", b: "1" }, "9007199254740993"],
  ["NXT ceiling", { op: "multiply", a: "21000000000", b: "100000000" }, "2100000000000000000"],
  ["positive storage endpoint", { op: "add", a: "9223372036854775806", b: "1" }, "9223372036854775807"],
  ["negative storage endpoint", { op: "subtract", a: "-9223372036854775806", b: "1" }, "-9223372036854775807"],
  ["canonical zero", { op: "add", a: "-1", b: "1" }, "0"],
  ["negative exact division", { op: "exact_divide", a: "-12", b: "3" }, "-4"],
  ["wide product exact ratio", { op: "floor_ratio", a: "9223372036854775807", b: "9223372036854775807", denominator: "9223372036854775807" }, "9223372036854775807"],
  ["floor below zero", { op: "floor_ratio", a: "-1", b: "1", denominator: "2" }, "-1"],
  ["two negatives", { op: "floor_ratio", a: "-7", b: "-1", denominator: "3" }, "2"],
  ["negative floor", { op: "floor_ratio", a: "-7", b: "1", denominator: "3" }, "-3"],
  ["exact negative floor", { op: "floor_ratio", a: "-6", b: "1", denominator: "3" }, "-2"],
  ["ratio mint", { op: "floor_ratio", a: "7", b: "10", denominator: "3" }, "23"],
  ["below half", { op: "half_up_ratio", a: "49", b: "1", denominator: "100" }, "0"],
  ["half tie", { op: "half_up_ratio", a: "50", b: "1", denominator: "100" }, "1"],
  ["above half", { op: "half_up_ratio", a: "51", b: "1", denominator: "100" }, "1"],
  ["half above binary64", { op: "half_up_ratio", a: "9007199254740993", b: "1", denominator: "2" }, "4503599627370497"],
  ["bundle retained value", { op: "half_up_ratio", a: "1000", b: "6600000000000", denominator: "100000000" }, "66000000"],
  ["bundle 150 percent", { op: "half_up_ratio", a: "66000000", b: "100", denominator: "150" }, "44000000"],
  ["bundle first-stage tie", { op: "half_up_ratio", a: "1", b: "50000000", denominator: "100000000" }, "1"],
  ["bundle second-stage rounded", { op: "half_up_ratio", a: "1", b: "100", denominator: "150" }, "1"],
  ["funded rate floor", { op: "floor_ratio", a: "1001", b: "5000", denominator: "1000" }, "5005"],
  ["remaining-time penalty tie", { op: "half_up_ratio", a: "5", b: "1", denominator: "2" }, "3"],
  ["first redemption", { op: "cumulative_floor", before: "0", increment: "1", numerator: "10", denominator: "3" }, "3"],
  ["second redemption", { op: "cumulative_floor", before: "1", increment: "1", numerator: "10", denominator: "3" }, "3"],
  ["last redemption retains remainder", { op: "cumulative_floor", before: "2", increment: "1", numerator: "10", denominator: "3" }, "4"],
  ["unsplit redemption", { op: "cumulative_floor", before: "0", increment: "3", numerator: "10", denominator: "3" }, "10"],
  ["zero redemption", { op: "cumulative_floor", before: "3", increment: "0", numerator: "10", denominator: "3" }, "0"],
  ["NXT to internal sats", { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "100000000" }, "1000"],
  ["smallest divisible NXT", { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "100000" }, "1"],
  ["internal sats to NXT", { op: "founding_convert", direction: "internal_sats_to_nxt", amount: "1000" }, "100000000"],
  ["last convertible stored sats", { op: "founding_convert", direction: "internal_sats_to_nxt", amount: "92233720368547" }, "9223372036854700000"],
  ["empty balance", { op: "balance", balance: "1", delta: "-1", minimum: "0", maximum: "9223372036854775807" }, "0"],
  ["balance at ceiling", { op: "balance", balance: "9223372036854775806", delta: "1", minimum: "0", maximum: "9223372036854775807" }, "9223372036854775807"],
  ["issuance at policy ceiling", { op: "issuance", amount: "2100000000000000000", minimum: "1", maximum: "2100000000000000000" }, "2100000000000000000"],
];

export const invalidUnits = ["-0", "+1", "01", "-01", " 1", "1 ", "1\n", "0\n", "1\r\n", "1.0", "1e3", "NaN", "Infinity", "", "１２", "١",
  "9223372036854775808", "-9223372036854775808", "9".repeat(5000), 1, null];

// Valid synthetic bases with handwritten answers. Each numeric position is
// replaced by every invalid unit in turn, so only that position is malformed.
export const operandPositionBases: [Record<string, string>, string, string[]][] = [
  [{ op: "add", a: "2", b: "3" }, "5", ["a", "b"]],
  [{ op: "subtract", a: "5", b: "3" }, "2", ["a", "b"]],
  [{ op: "multiply", a: "4", b: "3" }, "12", ["a", "b"]],
  [{ op: "exact_divide", a: "12", b: "3" }, "4", ["a", "b"]],
  [{ op: "floor_ratio", a: "7", b: "10", denominator: "3" }, "23", ["a", "b", "denominator"]],
  [{ op: "half_up_ratio", a: "50", b: "1", denominator: "100" }, "1", ["a", "b", "denominator"]],
  [{ op: "cumulative_floor", before: "1", increment: "1", numerator: "10", denominator: "3" }, "3",
    ["before", "increment", "numerator", "denominator"]],
  [{ op: "founding_convert", direction: "nxt_to_internal_sats", amount: "100000000" }, "1000", ["amount"]],
  [{ op: "founding_convert", direction: "internal_sats_to_nxt", amount: "1000" }, "100000000", ["amount"]],
  [{ op: "balance", balance: "5", delta: "-2", minimum: "0", maximum: "100" }, "3",
    ["balance", "delta", "minimum", "maximum"]],
  [{ op: "issuance", amount: "50", minimum: "1", maximum: "100" }, "50", ["amount", "minimum", "maximum"]],
];

// Multi-instruction programs with handwritten answers. Each invalid unit is
// placed in one results slot at a time; every other slot keeps its correct
// answer, so a rejection must be isolated to ["results", slot].
export const resultSlotPrograms: [string, Record<string, string>[], string[]][] = [
  ["three instructions", [
    { op: "add", a: "2", b: "3" },
    { op: "multiply", a: "4", b: "3" },
    { op: "floor_ratio", a: "7", b: "10", denominator: "3" },
  ], ["5", "12", "23"]],
  ["twelve instructions", [
    { op: "add", a: "2", b: "3" },
    { op: "subtract", a: "5", b: "3" },
    { op: "multiply", a: "4", b: "3" },
    { op: "exact_divide", a: "12", b: "3" },
    { op: "floor_ratio", a: "7", b: "10", denominator: "3" },
    { op: "half_up_ratio", a: "50", b: "1", denominator: "100" },
    { op: "cumulative_floor", before: "1", increment: "1", numerator: "10", denominator: "3" },
    { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "100000000" },
    { op: "founding_convert", direction: "internal_sats_to_nxt", amount: "1000" },
    { op: "balance", balance: "5", delta: "-2", minimum: "0", maximum: "100" },
    { op: "issuance", amount: "50", minimum: "1", maximum: "100" },
    { op: "add", a: "-1", b: "1" },
  ], ["5", "2", "12", "4", "23", "1", "3", "1000", "100000000", "3", "50", "0"]],
];

export const rejectedInstructions = [
  { op: "add", a: "9223372036854775807", b: "1" },
  { op: "subtract", a: "-9223372036854775807", b: "1" },
  { op: "multiply", a: "9223372036854775807", b: "2" },
  { op: "floor_ratio", a: "9223372036854775807", b: "2", denominator: "1" },
  { op: "exact_divide", a: "1", b: "0" },
  { op: "exact_divide", a: "1", b: "-1" },
  { op: "exact_divide", a: "3", b: "2" },
  { op: "floor_ratio", a: "1", b: "1", denominator: "0" },
  { op: "half_up_ratio", a: "-1", b: "1", denominator: "2" },
  { op: "half_up_ratio", a: "1", b: "-1", denominator: "2" },
  { op: "half_up_ratio", a: "1", b: "1", denominator: "-2" },
  { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "99999" },
  { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "100001" },
  { op: "founding_convert", direction: "nxt_to_internal_sats", amount: "0" },
  { op: "founding_convert", direction: "internal_sats_to_nxt", amount: "92233720368548" },
  { op: "founding_convert", direction: "btc_to_internal_sats", amount: "1" },
  { op: "cumulative_floor", before: "2", increment: "2", numerator: "10", denominator: "3" },
  { op: "cumulative_floor", before: "-1", increment: "1", numerator: "10", denominator: "3" },
  { op: "cumulative_floor", before: "9223372036854775807", increment: "1", numerator: "1", denominator: "9223372036854775807" },
  { op: "balance", balance: "0", delta: "-1", minimum: "0", maximum: "100" },
  { op: "balance", balance: "-1", delta: "2", minimum: "0", maximum: "100" },
  { op: "balance", balance: "100", delta: "1", minimum: "0", maximum: "100" },
  { op: "balance", balance: "1", delta: "0", minimum: "2", maximum: "1" },
  { op: "issuance", amount: "0", minimum: "1", maximum: "100" },
  { op: "issuance", amount: "1", minimum: "2", maximum: "100" },
  { op: "issuance", amount: "101", minimum: "1", maximum: "100" },
  { op: "issuance", amount: "1", minimum: "0", maximum: "100" },
];
