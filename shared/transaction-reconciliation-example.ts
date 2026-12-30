import { financeCanonical } from "./internal-finance";
import { integrationDigest, TRANSACTION_CONTRACT, PROPOSED_FINANCIAL_PROFILE } from "./transaction-integration";
import { HOST_SEMANTICS, RECONCILIATION_VERSION } from "./transaction-reconciliation";

/** Disposable public vector, generated locally. Not a transaction or provider request. */
export async function preparedReconciliationExample():Promise<string> {
  const hash=async(v:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256",new TextEncoder().encode(financeCanonical(v)))),b=>b.toString(16).padStart(2,"0")).join("");
  const requestDigest=await integrationDigest({synthetic:"original-request",operation:"transfer",amountUnits:"100"});
  const record={
    version:1 as const,domain:"NEXUS_INTERNAL_FINANCE/1" as const,
    receiptId:"11111111-1111-4111-8111-111111111111",recordedAt:"2030-01-01T00:00:00.000Z",
    operation:"transfer" as const,from:"NXT-SYNTHETIC",to:"NXT-EXAMPLE",asset:"SATS" as const,amountUnits:"100",feeUnits:"0" as const,
    authorisation:{kind:"authenticated_wallet_owner" as const,requestDigest},
    effects:[{address:"NXT-SYNTHETIC",asset:"SATS" as const,deltaUnits:"-100"},{address:"NXT-EXAMPLE",asset:"SATS" as const,deltaUnits:"100"}],
    terms:{internalSatsPerNxt:"1000" as const,externalSettlement:false as const},
  };
  const nonce="a".repeat(64);
  const block={version:1 as const,blockNumber:0,receiptId:record.receiptId,
    commitment:await hash({nonce,receipt:record}),previousHash:"0".repeat(64)};
  const evidence={version:1 as const,kind:"internal_finance" as const,record,nonce,block:{...block,hash:await hash(block)}};
  const intent={operation:record.operation,from:record.from,to:record.to,asset:record.asset,amountUnits:record.amountUnits,
    feeUnits:record.feeUnits,termsDigest:await integrationDigest(record.terms)};
  const effects=record.effects.map(e=>({...e,account:"available" as const}));
  const sorted=[...effects].sort((a,b)=>financeCanonical(a)<financeCanonical(b)?-1:1);
  const intentDigest=await integrationDigest(intent),planDigest=await integrationDigest(sorted),
    sourceStateCommitment="b".repeat(64),resultingStateCommitment="c".repeat(64);
  const bundle={
    version:RECONCILIATION_VERSION,semantics:HOST_SEMANTICS,mode:"host-record-check",
    proposal:{contract:TRANSACTION_CONTRACT,financialProfile:PROPOSED_FINANCIAL_PROFILE,policyVersion:"prospective-address-public/1",
      sourceProfile:record.domain,requestDigest,intentDigest,planDigest,intent,effects,sourceStateCommitment,resultingStateCommitment,
      authority:{kind:"service-asserted-owner-not-independent-signature",intentDigest,planDigest,sourceStateCommitment,expiresAt:"2030-01-02T00:00:00.000Z"},
      lifecycle:"prepared",evidence},
    context:{now:"2030-01-01T00:00:01.000Z",expectedRequestDigest:requestDigest,expectedIntentDigest:intentDigest,
      expectedSourceCommitment:sourceStateCommitment,expectedResultCommitment:resultingStateCommitment,
      accountHeld:false,historyComplete:true,consumedRequestDigests:[],committedReceiptDigest:null},
    observedEvidence:evidence,historyHeads:[],
  };
  return JSON.stringify(bundle,null,2);
}
