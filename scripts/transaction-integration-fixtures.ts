import { financeCanonical } from "../shared/internal-finance";
import { createHash } from "node:crypto";
import { integrationDigest, TRANSACTION_CONTRACT, PROPOSED_FINANCIAL_PROFILE, type TransactionProposal, type ComparisonContext } from "../shared/transaction-integration";

/** Hand-authored public adapter vectors, corresponding to existing profile tests.
 * No backend imports, database, credentials, provider, or execution dispatch.
 */
export async function integrationFixture(kind:"transfer"|"bundle"|"stake"="transfer") {
  const h=(v:unknown)=>integrationDigest(v);
  // Historical receipt commitment bytes deliberately do not adopt the new
  // integration-domain wrapper.
  const receiptHash=(v:unknown)=>createHash("sha256").update(financeCanonical(v)).digest("hex");
  const requestDigest=await h({fixture:"exact-saved-request",kind});
  const base={receiptId:"11111111-1111-4111-8111-111111111111",recordedAt:"2030-01-01T00:00:00.000Z",
    from:"NXT-OWNER",to:null,asset:"NXT",amountUnits:"100000000",feeUnits:"0",
    authorisation:{kind:"authenticated_wallet_owner",requestDigest}};
  const record:any=kind==="transfer"?{
    ...base,version:1,domain:"NEXUS_INTERNAL_FINANCE/1",operation:"transfer",to:"NXT-TARGET",
    effects:[{address:"NXT-OWNER",asset:"NXT",deltaUnits:"-100000000"},
      {address:"NXT-TARGET",asset:"NXT",deltaUnits:"100000000"}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false},
  }:kind==="bundle"?{
    ...base,version:2,domain:"NEXUS_PUBLIC_ADAPTER_FINANCE/2",operation:"bundle",sourceCommitment:"b".repeat(64),
    effects:[{address:"NXT-OWNER",asset:"NXT",account:"available",deltaUnits:"-100000000"},
      {address:"NXT-OWNER",asset:"NXT",account:"bundle_collateral",deltaUnits:"100000000"},
      {address:"NXT-OWNER",asset:"WNUSD",account:"available",deltaUnits:"44000000"}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false,btcUsdUnits8:"6600000000000",satsEquivalent:"1000",
      issuanceUnits8:"44000000",collateralRatioPercent:"150",rounding:"nonnegative-half-up",satsCustody:"0",runeCustody:"0"},
  }:{
    ...base,version:2,domain:"NEXUS_PUBLIC_ADAPTER_FINANCE/2",operation:"stake",sourceCommitment:"b".repeat(64),
    asset:"SATS",amountUnits:"1000",
    effects:[{address:"NXT-OWNER",asset:"SATS",account:"available",deltaUnits:"-1000"},
      {address:"NXT-OWNER",asset:"SATS",account:"principal_escrow",deltaUnits:"1000"},
      {address:"NXT-FOUNDER",asset:"NXT",account:"available",deltaUnits:"-5000000"},
      {address:"NXT-OWNER",asset:"NXT",account:"reward_escrow",deltaUnits:"5000000"}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false,before:null,
      after:{amountSats:"1000",lockDays:7,maturesAt:"2030-01-08T00:00:00.000Z",rewardUnits:"5000000",status:"active"},
      fundingAddress:"NXT-FOUNDER",principalDelta:"-1000",fundingUnits:"5000000",rewardUnits:"0",penaltyUnits:"0",
      maximumPenaltyUnits:null,parentCommitment:null},
  };
  const nonce="a".repeat(64);
  const unsigned={version:1,blockNumber:12,receiptId:record.receiptId,
    commitment:receiptHash({nonce,receipt:record}),previousHash:"0".repeat(64)};
  const evidence={version:record.version,kind:"internal_finance",record,nonce,block:{...unsigned,hash:receiptHash(unsigned)}};
  const intent={operation:record.operation,from:record.from,to:record.to,asset:record.asset,
    amountUnits:record.amountUnits,feeUnits:record.feeUnits,termsDigest:await h(record.terms)};
  const effects=record.effects.map((e:any)=>({...e,account:e.account??"available"}));
  const sorted=[...effects].sort((a,b)=>financeCanonical(a)<financeCanonical(b)?-1:financeCanonical(a)>financeCanonical(b)?1:0);
  const intentDigest=await h(intent),planDigest=await h(sorted),sourceStateCommitment=await h({fixture:"before",kind}),
    resultingStateCommitment=await h({fixture:"after",kind});
  const proposal:TransactionProposal={contract:TRANSACTION_CONTRACT,financialProfile:PROPOSED_FINANCIAL_PROFILE,
    policyVersion:"prospective-address-public/1",sourceProfile:record.domain,requestDigest,intentDigest,planDigest,intent,
    authority:{kind:"service-asserted-owner-not-independent-signature",intentDigest,planDigest,sourceStateCommitment,
      expiresAt:"2030-01-02T00:00:00.000Z"},sourceStateCommitment,resultingStateCommitment,effects,lifecycle:"prepared",evidence};
  const context:ComparisonContext={now:"2030-01-01T00:00:01.000Z",expectedRequestDigest:requestDigest,expectedIntentDigest:intentDigest,
    expectedSourceCommitment:sourceStateCommitment,expectedResultCommitment:resultingStateCommitment,
    accountHeld:false,historyComplete:true,consumedRequestDigests:[],committedReceiptDigest:null};
  return {proposal,context};
}
