// Fixed fixture values, independent of the page's normalization and valuation.
export const originalAmount = {
  input: "10.125", equivalentInput: "010.12500000", units: 1_012_500_000n,
  locked: "10.12500000", satsEquivalent: 10125, usdValue: "6.6825", minted: "4.455",
};
export const changedAmount = {
  input: "20.25", equivalentInput: "020.25000000", units: 2_025_000_000n,
  locked: "20.25000000", satsEquivalent: 20250, usdValue: "13.365", minted: "8.91",
};
export const amountsByInput = new Map([
  [originalAmount.input, originalAmount],
  [originalAmount.equivalentInput, originalAmount],
  [changedAmount.input, changedAmount],
  [changedAmount.equivalentInput, changedAmount],
]);
