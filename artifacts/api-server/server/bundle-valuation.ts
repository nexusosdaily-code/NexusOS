const SCALE=100_000_000n;
export function decimalUnits8(value:unknown):bigint{
  if((typeof value!=="string"&&typeof value!=="number")||!/^\d+(?:\.\d{1,8})?$/.test(String(value))) {
    throw new Error("Exact nonnegative decimal with at most eight places required");
  }
  const [whole,fraction=""]=String(value).split(".");
  return BigInt(whole)*SCALE+BigInt(fraction.padEnd(8,"0"));
}
const round=(n:bigint,d:bigint)=>(2n*n+d)/(2n*d); // explicit nonnegative half-up
export function formatUnits8(units:bigint,places=8):string{
  if(units<0n||!Number.isInteger(places)||places<0||places>8)throw new Error("Invalid decimal format");
  const divisor=10n**BigInt(8-places);
  const rounded=round(units,divisor);
  if(places===0)return rounded.toString();
  const digits=rounded.toString().padStart(places+1,"0");
  return `${digits.slice(0,-places)}.${digits.slice(-places)}`;
}
/** Pricing is a valuation quote, never evidence of sats custody/settlement. */
export function bundleValuation(nxtUnits:bigint,btcUsd:unknown){
  const priceUnits=decimalUnits8(btcUsd);
  if(nxtUnits<=0n||priceUnits<=0n)throw new Error("Positive quantity and quote required");
  const satsEquivalent=round(nxtUnits*1000n,SCALE);
  if(satsEquivalent>BigInt(Number.MAX_SAFE_INTEGER))throw new Error("Valuation exceeds storage bound");
  const usdUnits=round(satsEquivalent*priceUnits,SCALE);
  const issuanceUnits=round(satsEquivalent*priceUnits*2n,SCALE*3n);
  return {satsEquivalent:Number(satsEquivalent),usd:formatUnits8(usdUnits,2),
    issuance:formatUnits8(issuanceUnits),issuanceDisplay:formatUnits8(issuanceUnits,6),
    btcUsd:formatUnits8(priceUnits,2),priceUnits:priceUnits.toString(),
    rounding:"nonnegative-half-up" as const};
}
