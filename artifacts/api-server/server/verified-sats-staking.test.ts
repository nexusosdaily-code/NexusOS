import {describe,it,expect} from "vitest";
import {stakingIntentSchema,stakingApprovalSchema} from "./verified-sats-staking";
import {isPausedMonetaryRequest} from "./monetary-policy";

describe("verified staking request contract",()=>{
  it("accepts only exact fields and operation-specific parameters",()=>{
    expect(stakingIntentSchema.safeParse({operation:"stake",amountSats:1000,lockDays:7}).success).toBe(true);
    for(const intent of [
      {operation:"claim"},{operation:"stake",amountSats:1000.5,lockDays:7},
      {operation:"stake",amountSats:1000,lockDays:8},
      {operation:"extend",stakeId:1,lockDays:7,amountSats:1000},
      {operation:"claim",stakeId:1,lockDays:7},
      {operation:"unstake",stakeId:1,repair:true},
    ])expect(stakingIntentSchema.safeParse(intent).success).toBe(false);
    expect(stakingApprovalSchema.safeParse({version:2,userId:"a",intent:{operation:"claim",stakeId:1}}).success).toBe(false);
  });
  it("keeps every old staking writer paused",()=>{
    for(const path of ["/api/lightning/stake","/api/lightning/extend/1","/api/lightning/unstake/1","/api/staking/claim"])
      expect(isPausedMonetaryRequest("POST",path)).toBe(true);
    expect(isPausedMonetaryRequest("POST","/api/verified-sats-staking")).toBe(false);
  });
});
