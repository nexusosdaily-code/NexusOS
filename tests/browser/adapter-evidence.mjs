import {createHash,randomUUID} from "node:crypto";
const canonical=v=>JSON.stringify(Array.isArray(v)?v.map(ordered):ordered(v));
const ordered=v=>Array.isArray(v)?v.map(ordered):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,e])=>[k,ordered(e)])):v;
export const adapterHash=v=>createHash("sha256").update(canonical(v)).digest("hex");
export function adapterEnvelope(record){
  const nonce="e".repeat(64),unsigned={version:1,blockNumber:91,receiptId:record.receiptId,
    commitment:adapterHash({nonce,receipt:record}),previousHash:"0".repeat(64)};
  return {version:2,kind:"internal_finance",record,nonce,block:{...unsigned,hash:adapterHash(unsigned)}};
}
const common=(request)=>({version:2,domain:"NEXUS_PUBLIC_ADAPTER_FINANCE/2",receiptId:randomUUID(),
  recordedAt:"2030-01-01T00:00:00.000Z",from:"NXT-SYNTHETIC-OWNER",to:null,feeUnits:"0",sourceCommitment:"a".repeat(64),
  authorisation:{kind:"authenticated_wallet_owner",requestDigest:adapterHash(request)}});
export function bundleEvidence(requestId,nxtUnits){
  const n=BigInt(nxtUnits),round=(a,b)=>(2n*a+b)/(2n*b),sats=round(n*1000n,100000000n);
  const issuance=round(sats*6600000000000n*2n,300000000n);
  return adapterEnvelope({...common({requestId,nxtUnits}),operation:"bundle",amountUnits:nxtUnits,asset:"NXT",
    effects:[{address:"NXT-SYNTHETIC-OWNER",asset:"NXT",account:"available",deltaUnits:String(-n)},
      {address:"NXT-SYNTHETIC-OWNER",asset:"NXT",account:"bundle_collateral",deltaUnits:nxtUnits},
      {address:"NXT-SYNTHETIC-OWNER",asset:"WNUSD",account:"available",deltaUnits:String(issuance)}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false,btcUsdUnits8:"6600000000000",satsEquivalent:String(sats),
      issuanceUnits8:String(issuance),collateralRatioPercent:"150",rounding:"nonnegative-half-up",satsCustody:"0",runeCustody:"0"}});
}
export function stakingEvidence(body){
  const exit=body.intent.operation==="unstake",from="NXT-SYNTHETIC-OWNER",fundingAddress="NXT-SYNTHETIC-FUNDER";
  // 1,572ms before maturity: half-up(5,000,000 * 1,572 / 604,800,000) = 13.
  const before=exit?{amountSats:"1000",lockDays:7,maturesAt:"2030-01-01T00:00:01.572Z",rewardUnits:"5000000",status:"active"}:null;
  const after=exit?{...before,rewardUnits:"0",status:"claimed"}:
    {amountSats:"1000",lockDays:7,maturesAt:"2030-01-08T00:00:00.000Z",rewardUnits:"5000000",status:"active"};
  return adapterEnvelope({...common({requestId:body.requestId,approvalId:body.approvalId,intent:body.intent,maximumPenaltyUnits:body.maximumPenaltyUnits??null}),
    operation:exit?"unstake":"stake",amountUnits:"1000",asset:"SATS",effects:exit?[
      {address:from,asset:"SATS",account:"available",deltaUnits:"1000"},
      {address:from,asset:"SATS",account:"principal_escrow",deltaUnits:"-1000"},
      {address:from,asset:"NXT",account:"available",deltaUnits:"4999987"},
      {address:from,asset:"NXT",account:"reward_escrow",deltaUnits:"-5000000"},
      {address:from,asset:"NXT",account:"treasury",deltaUnits:"13"},
    ]:[
      {address:from,asset:"SATS",account:"available",deltaUnits:"-1000"},
      {address:from,asset:"SATS",account:"principal_escrow",deltaUnits:"1000"},
      {address:fundingAddress,asset:"NXT",account:"available",deltaUnits:"-5000000"},
      {address:from,asset:"NXT",account:"reward_escrow",deltaUnits:"5000000"},
    ],terms:{internalSatsPerNxt:"1000",externalSettlement:false,before,after,fundingAddress,
      principalDelta:exit?"1000":"-1000",fundingUnits:exit?"0":"5000000",rewardUnits:exit?"4999987":"0",
      penaltyUnits:exit?"13":"0",maximumPenaltyUnits:body.maximumPenaltyUnits??null,parentCommitment:exit?"d".repeat(64):null}});
}
