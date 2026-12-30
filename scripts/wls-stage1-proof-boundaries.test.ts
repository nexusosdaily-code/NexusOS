import { readFileSync } from "node:fs";
import { describe,it,expect } from "vitest";
import { portableCanonical,verifyPortableProof } from "../shared/wls-portable-proof";

// Observe whether the REAL parser reaches issuer lookup. This checks admission
// only, never pretends an unknown-key or unsigned proof is authenticated.
async function admittedToIssuerLookup(proof: unknown) {
  let lookup=false;
  let reason="";
  try {
    await verifyPortableProof(portableCanonical(proof),async()=>{lookup=true;return undefined;});
  } catch(error) {reason=(error as Error).message;}
  if(lookup) expect(reason).toContain("issuer is not trusted");
  return lookup;
}
const sample=(name: string)=>JSON.parse(readFileSync(`artifacts/wls-verifier/src/samples/${name}.wlsproof`,"utf8"));
describe("Stage 1 proof-envelope boundaries before issuer authentication",()=>{
  it.each([999,1000,1001])("admits file-chain shape with %i blocks only within its structural limit",async count=>{
    const proof=sample("file");
    proof.payload.chain=Array.from({length:count},()=>structuredClone(proof.payload.chain[0]));
    expect(await admittedToIssuerLookup(proof)).toBe(count<=1000);
  });
  it.each([262143,262144,262145])("enforces UTF-8 program payload boundary %i",async size=>{
    const proof=sample("build");
    proof.payload.program="x".repeat(size);
    expect(await admittedToIssuerLookup(proof)).toBe(size<=262144);
    const wide=sample("build");
    wide.payload.program="é".repeat(Math.floor(size/2))+(size%2?"x":"");
    expect(new TextEncoder().encode(wide.payload.program).length).toBe(size);
    expect(await admittedToIssuerLookup(wide)).toBe(size<=262144);
  });
  it.each([786431,786432,786433])("enforces the complete proof boundary %i independently of the smaller program budget",async size=>{
    const proof=sample("build");
    proof.payload.program="";
    const overhead=new TextEncoder().encode(portableCanonical(proof)).length;
    // Each NUL is one payload byte but six canonical JSON bytes: \u0000.
    const budget=size-overhead;
    proof.payload.program="\0".repeat(Math.floor(budget/6))+"x".repeat(budget%6);
    expect(new TextEncoder().encode(portableCanonical(proof)).length).toBe(size);
    expect(new TextEncoder().encode(proof.payload.program).length).toBeLessThan(262144);
    expect(await admittedToIssuerLookup(proof)).toBe(size<=786432);
  });
});
