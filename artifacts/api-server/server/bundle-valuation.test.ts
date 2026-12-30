import{describe,it,expect}from"vitest";
import{bundleValuation,decimalUnits8,formatUnits8}from"./bundle-valuation";
describe("exact bundle valuation arithmetic",()=>{
  it("prices linked issuance in integer units with explicit rounding",()=>{
    expect(bundleValuation(decimalUnits8("12.12345678"),66000)).toMatchObject({
      satsEquivalent:12123,usd:"8.00",issuance:"5.33412000",issuanceDisplay:"5.334120",btcUsd:"66000.00"});
    expect(formatUnits8(100000050n,6)).toBe("1.000001");
  });
  it("does not round away a half-sat threshold above JS base-unit precision",()=>{
    expect(bundleValuation(decimalUnits8("999999999998.00049999"),66000).satsEquivalent).toBe(999999999998000);
    expect(bundleValuation(decimalUnits8("999999999998.00050000"),66000).satsEquivalent).toBe(999999999998001);
  });
  it("rejects ambiguous or nonfinite provider units rather than silently approximating",()=>{
    for(const amount of["1e6","1.000000001","12foo",-1,NaN,Infinity])expect(()=>decimalUnits8(amount)).toThrow();
    expect(()=>bundleValuation(1n,0)).toThrow();
  });
});
