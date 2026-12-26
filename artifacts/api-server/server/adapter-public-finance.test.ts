import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { monetaryDigest as hash } from "./monetary-verification";
import { ADAPTER_FINANCE_DOMAIN, verifyAdapterEvidence } from "@shared/adapter-finance";
import { verifyFinanceEvidence } from "@shared/internal-finance";

function envelope(record: any) {
  const nonce = "a".repeat(64), receiptId = record.receiptId;
  const unsigned = {version:1,blockNumber:12,receiptId,commitment:hash({nonce,receipt:record}),previousHash:"0".repeat(64)};
  return {version:2,kind:"internal_finance",record,nonce,block:{...unsigned,hash:hash(unsigned)}};
}
function bundle() {
  return {version:2,domain:ADAPTER_FINANCE_DOMAIN,receiptId:randomUUID(),operation:"bundle",
    recordedAt:"2030-01-01T00:00:00.000Z",from:"NXT-OWNER",to:null,amountUnits:"100000000",asset:"NXT",feeUnits:"0",
    sourceCommitment:"b".repeat(64),authorisation:{kind:"authenticated_wallet_owner",requestDigest:"c".repeat(64)},
    effects:[{address:"NXT-OWNER",asset:"NXT",account:"available",deltaUnits:"-100000000"},
      {address:"NXT-OWNER",asset:"NXT",account:"bundle_collateral",deltaUnits:"100000000"},
      {address:"NXT-OWNER",asset:"WNUSD",account:"available",deltaUnits:"44000000"}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false,btcUsdUnits8:"6600000000000",satsEquivalent:"1000",
      issuanceUnits8:"44000000",collateralRatioPercent:"150",rounding:"nonnegative-half-up",satsCustody:"0",runeCustody:"0"}};
}
describe("strict versioned public adapter evidence",()=>{
  it.each(["stake","staking_claim","extend","unstake"])("checks %s principal, funding, maturity and exact effects after rehashing",async(operation)=>{
    const from="NXT-OWNER",fundingAddress="NXT-FOUNDER";
    const before=operation==="stake"?null:{amountSats:"1000",lockDays:7,maturesAt:"2030-01-08T00:00:00.000Z",rewardUnits:"5000000",status:"active"};
    const after=operation==="stake"?{amountSats:"1000",lockDays:7,maturesAt:"2030-01-08T00:00:00.000Z",rewardUnits:"5000000",status:"active"}:
      operation==="extend"?{...before,lockDays:14,maturesAt:"2030-01-23T00:00:00.000Z",rewardUnits:"12000000"}:
      {...before,rewardUnits:"0",status:operation==="unstake"?"claimed":"active"};
    const principal=operation==="stake"?-1000n:operation==="unstake"?1000n:0n;
    const funding=operation==="stake"?5000000n:operation==="extend"?12000000n:0n,reward=before?5000000n:0n;
    const effects:any[]=[];
    const add=(address:string,asset:string,account:string,n:bigint)=>{if(n)effects.push({address,asset,account,deltaUnits:String(n)});};
    add(from,"SATS","available",principal);add(from,"SATS","principal_escrow",-principal);
    add(fundingAddress,"NXT","available",-funding);add(from,"NXT","available",reward);add(from,"NXT","reward_escrow",funding-reward);
    const r:any={...bundle(),operation,asset:"SATS",amountUnits:"1000",recordedAt:operation==="stake"?"2030-01-01T00:00:00.000Z":"2030-01-09T00:00:00.000Z",
      effects,terms:{internalSatsPerNxt:"1000",externalSettlement:false,before,after,fundingAddress,principalDelta:String(principal),fundingUnits:String(funding),
        rewardUnits:String(reward),penaltyUnits:"0",maximumPenaltyUnits:operation==="unstake"?"0":null,parentCommitment:before?"d".repeat(64):null}};
    await verifyFinanceEvidence(envelope(r));
    for(const mutate of [
      (x:any)=>x.terms.fundingUnits=String(funding+1n), (x:any)=>x.terms.principalDelta="1",
      (x:any)=>x.terms.after.maturesAt="2030-01-10T00:00:00.000Z",
      (x:any)=>x.terms.after.rewardUnits="999999999999",
      (x:any)=>x.effects.push({address:from,asset:"NXT",account:"available",deltaUnits:"1"}),
      (x:any)=>x.terms.fundingAddress=from,
    ]){
      const wrong=structuredClone(r);mutate(wrong);await expect(verifyFinanceEvidence(envelope(wrong))).rejects.toThrow();
    }
    if(before){
      const wrong=structuredClone(r);wrong.terms.before.rewardUnits="999999999999";
      await expect(verifyFinanceEvidence(envelope(wrong))).rejects.toThrow(/funded reward/);
      const early=structuredClone(r);early.recordedAt="2030-01-02T00:00:00.000Z";
      await expect(verifyFinanceEvidence(envelope(early))).rejects.toThrow();
    }
  });
  it("checks bundle valuation rather than trusting a freshly recomputed hash",async()=>{
    const r=bundle();expect((await verifyFinanceEvidence(envelope(r))).authoritativeHistoryConfirmed).toBe(false);
    for(const mutate of [
      (x:any)=>x.terms.issuanceUnits8="44000001", (x:any)=>x.terms.satsEquivalent="1001",
      (x:any)=>x.terms.btcUsdUnits8="6700000000000", (x:any)=>x.effects[0].deltaUnits="-99999999",
      (x:any)=>x.effects.push(x.effects[0]), (x:any)=>x.asset="SATS",
    ]){
      const wrong=structuredClone(r);mutate(wrong);
      await expect(verifyFinanceEvidence(envelope(wrong))).rejects.toThrow();
    }
  });
  it("rejects extra private fields at every public boundary even after rehashing",async()=>{
    for(const key of ["userId","name","waveAddress","notes","packageId","fileName","metadata","source","approvalId"]){
      for(const target of ["record","terms","effect","authorisation"]){
        const r:any=bundle(), dst=target==="record"?r:target==="terms"?r.terms:target==="effect"?r.effects[0]:r.authorisation;
        dst[key]="private synthetic field";
        await expect(verifyAdapterEvidence(envelope(r))).rejects.toThrow();
      }
    }
    const e:any=envelope(bundle());e.privateNotes="private";
    await expect(verifyAdapterEvidence(e)).rejects.toThrow();
  });
  it("rejects stale hashes and unknown versions rather than reinterpreting private evidence",async()=>{
    const e:any=envelope(bundle());e.record.amountUnits="200000000";
    await expect(verifyFinanceEvidence(e)).rejects.toThrow(/commitment/);
    e.version=3;await expect(verifyFinanceEvidence(e)).rejects.toThrow();
    await expect(verifyFinanceEvidence({version:2,adapter:"sats_staking_v2",source:{}})).rejects.toThrow();
    await expect(verifyFinanceEvidence({version:1,operation:"spectral_bundle_collateral"})).rejects.toThrow();
  });
});
