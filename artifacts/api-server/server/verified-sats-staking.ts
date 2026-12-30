import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Request, Response } from "express";
import { assertUserOutgoingAllowed } from "./founder-wallet-lock";
import { monetaryDigest, nxtUnits, includeStakingReceipt, ownedMonetaryReceipts, assertStakingAncestorIncluded } from "./monetary-verification";
import { verifiedPosting } from "./monetary-policy";
import { includeAdapterPublicReceipt, recoverAdapterPublicReceipt } from "./adapter-public-finance";
import { PUBLIC_RESERVE_USER_ID } from "@shared/internal-finance";
import { ADAPTER_DISCLOSURE, ANNUAL_RATE_BP, ANNUAL_RATE_SCHEDULE, annualReward } from "@shared/adapter-finance";

type Tx = { execute: (query: any) => Promise<any> };
// Founder-approved annual rates (29 Nov 2026), in basis points per year, for
// new stakes and extensions only. Rewards are funded from the treasury.
const annualPercent = (days:number)=>{const bp=ANNUAL_RATE_BP[days];return `${bp/100n}.${(bp%100n).toString().padStart(2,"0")}`;};
// Outstanding promised rewards may not exceed this share of the treasury balance.
export const REWARD_CAP_PERCENT = 10n;
const period = z.union([z.literal(7),z.literal(14),z.literal(30),z.literal(90),z.literal(180),z.literal(365)]);
export const stakingIntentSchema = z.object({
  operation:z.enum(["stake","extend","claim","unstake"]),
  stakeId:z.number().int().positive().optional(),
  amountSats:z.number().int().min(1000).max(10_000_000_000).optional(),
  lockDays:period.optional(),
}).strict().superRefine((v,ctx)=>{
  if (v.operation==="stake" ? (!v.amountSats || !v.lockDays || v.stakeId!==undefined) :
    (!v.stakeId || v.amountSats!==undefined || (v.operation==="extend" ? !v.lockDays : v.lockDays!==undefined))) {
    ctx.addIssue({code:"custom",message:"Exact operation fields required"});
  }
});
export const stakingApprovalSchema = z.object({
  version:z.literal(2), userId:z.string().min(1), intent:stakingIntentSchema,
  snapshotHash:z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt:z.string().datetime(),
  // Nonzero rewards are debited, never minted. The funding owner must be the
  // approving founder, not an arbitrary third party named in a request.
  rewardFundingUserId:z.string().min(1),
  evidence:z.object({
    backingReviewed:z.literal(true), rewardFundingReviewed:z.literal(true),
    backingReference:z.string().min(10).max(2000),
    rewardFundingReference:z.string().min(10).max(2000),
    noHistoricalRepair:z.literal(true), noLinkedIssuance:z.literal(true),
  }).strict(),
}).strict();
type State = {
  stakeId:number; amountSats:string; lockDays:number; maturesAt:string;
  rewardUnits:string; status:"active"|"claimed";
};
function fail(message:string,status=423):never {throw Object.assign(new Error(message),{status});}
const rows = async (tx:Tx,q:any)=>(await tx.execute(q)).rows as any[];
const fixed = (u:bigint)=>`${u/100_000_000n}.${(u%100_000_000n).toString().padStart(8,"0")}`;
// NXT base units: (sats/1000 NXT) * 1e8 * (bp/10000) * (days/365), rounded down.
export const reward = (sats:string,days:number)=>annualReward(BigInt(sats),days);
const stateFrom = (s:any):State=>({
  stakeId:s.id, amountSats:String(s.amount_sats),lockDays:s.lock_days,
  maturesAt:new Date(s.matures_at).toISOString(),rewardUnits:nxtUnits(s.nxt_yield),
  status:s.status,
});
async function outgoing(tx:Tx,userId:string) {
  await assertUserOutgoingAllowed(userId,{query:(text:string,values:any[]=[])=>tx.execute(sql.join(
    text.split(/(\$\d+)/).map(p=>/^\$\d+$/.test(p)?sql`${values[Number(p.slice(1))-1]}`:sql.raw(p)),sql``)),
  } as any);
}
export async function stakingSnapshot(tx:Tx,userId:string,stakeId?:number) {
  const [user]=await rows(tx,sql`SELECT is_active FROM users WHERE id=${userId}`);
  const [ln]=await rows(tx,sql`SELECT sats_balance::text FROM lightning_wallets WHERE user_id=${userId}`);
  const [nxt]=await rows(tx,sql`SELECT balance::text,locked_balance::text FROM wallets WHERE user_id=${userId}`);
  const [stake]=stakeId ? await rows(tx,sql`SELECT * FROM sats_stakes WHERE id=${stakeId} AND user_id=${userId}`):[];
  const linked=stakeId ? await rows(tx,sql`SELECT id,status,wnusd_minted::text FROM wnusd_positions WHERE stake_id=${stakeId} ORDER BY id`):[];
  const [head]=stakeId ? await rows(tx,sql`SELECT details->>'receiptId' AS id FROM audit_logs
    WHERE action='sats_staking_posted' AND user_id=${userId} AND resource_id=${String(stakeId)}
    ORDER BY created_at DESC,id DESC LIMIT 1`):[];
  return {active:user?.is_active===true,sats:ln?.sats_balance??null,nxt:nxt?.balance??null,
    locked:nxt?.locked_balance??null,stake:stake?stateFrom(stake):null,linked,parentId:head?.id??null};
}
export async function stakingAvailability(tx:Tx,userId:string,approvalId:string) {
  const auth=await approval(tx,approvalId,userId),p=auth.plan;
  const snapshot=await stakingSnapshot(tx,userId,p.intent.stakeId);
  if(Date.parse(p.expiresAt)<=Date.now())fail("Approval expired");
  if(!snapshot.active || snapshot.sats===null || snapshot.nxt===null || nxtUnits(snapshot.locked??"0")!=="0")
    fail("Active, unrestricted sats and NXT wallets are required");
  await outgoing(tx,userId);await outgoing(tx,p.rewardFundingUserId);
  if(snapshot.linked.length)fail("Linked historical WNUSD requires separate reconciliation; no redemption is authorised");
  if(p.intent.operation!=="stake"){
    if(!snapshot.stake || !snapshot.parentId)fail("Historical or missing stake has no verified backing and funding receipt");
    const parent=await stakingSource(tx,snapshot.parentId,userId);
    await assertStakingAncestorIncluded(tx,snapshot.parentId,userId,parent);
    if(monetaryDigest(parent.after)!==monetaryDigest(snapshot.stake))fail("Position changed; reconciliation required");
  }
  if(monetaryDigest(snapshot)!==p.snapshotHash)fail("Account or position changed since review");
  const quote=transition(p.intent,snapshot.stake,new Date().toISOString(),snapshot.stake?.stakeId??0);
  if(BigInt(snapshot.sats)+BigInt(quote.principalDelta)<0n)fail("Insufficient sats");
  const [fund]=await rows(tx,sql`SELECT w.balance::text,w.locked_balance::text,u.is_active FROM wallets w
    JOIN users u ON u.id=w.user_id WHERE w.user_id=${p.rewardFundingUserId}`);
  if(!(fund?.is_active || p.rewardFundingUserId===PUBLIC_RESERVE_USER_ID) || nxtUnits(fund.locked_balance)!=="0" || BigInt(nxtUnits(fund.balance))<BigInt(quote.fundingUnits))
    fail("Reviewed reward funding is unavailable or restricted");
  return {principalDelta:quote.principalDelta,rewardUnits:quote.rewardUnits,penaltyUnits:quote.penaltyUnits,
    fundingUnits:quote.fundingUnits,feeSats:"0",reservedRewardUnits:snapshot.stake?.rewardUnits??quote.fundingUnits};
}
async function approval(tx:Tx,id:string,userId:string) {
  const [a]=await rows(tx,sql`SELECT a.details,a.user_id,a.resource_id,u.username,u.role FROM audit_logs a
    JOIN users u ON u.id=a.user_id WHERE a.id=${id} AND a.action='sats_staking_approved'
    AND a.resource='sats_staking' AND a.status='success'`);
  if (!a || a.username!=="Nexus" || a.role!=="admin" || a.resource_id!==userId) fail("A reviewed founder approval is required");
  const plan=stakingApprovalSchema.parse(a.details);
  // Rewards are funded either by the approving founder (older approvals) or by
  // the public reserve, which cannot sign in and so can never approve itself.
  if(plan.userId!==userId || (plan.rewardFundingUserId!==a.user_id && plan.rewardFundingUserId!==PUBLIC_RESERVE_USER_ID) ||
    plan.rewardFundingUserId===userId)
    fail("Approval owner or reward funding authority mismatch");
  return {id,reviewerId:a.user_id,plan};
}

export async function ownedStakingOffers(tx:Tx,userId:string) {
  const approvals=await rows(tx,sql`SELECT a.id,a.details FROM audit_logs a JOIN users u ON u.id=a.user_id
    WHERE a.action='sats_staking_approved' AND a.resource='sats_staking' AND a.resource_id=${userId}
    AND a.status='success' AND u.username='Nexus' AND u.role='admin' ORDER BY a.created_at DESC LIMIT 50`);
  const offers=[];
  for(const a of approvals){
    const parsed=stakingApprovalSchema.safeParse(a.details);
    if(!parsed.success || parsed.data.userId!==userId)continue;
    const p=parsed.data;
    const [posted]=await rows(tx,sql`SELECT details FROM audit_logs WHERE action='sats_staking_posted'
      AND user_id=${userId} AND details->>'approvalId'=${a.id}`);
    let reason:string|null=posted?"Already posted — recover the original outcome":null,quote;
    if(!posted){
      try{quote=await stakingAvailability(tx,userId,a.id);}
      catch(e:any){reason=e.status?e.message:"Staking evidence needs reconciliation";}
    }
    offers.push({approvalId:a.id,intent:p.intent,expiresAt:p.expiresAt,reason,quote,
      ...(posted?{recoveryRequest:{approvalId:a.id,requestId:posted.details.requestId,intent:posted.details.intent,
        ...(posted.details.confirmPublic===true?{confirmPublic:true}:{}),
        ...(posted.details.maximumPenaltyUnits!==undefined?{maximumPenaltyUnits:posted.details.maximumPenaltyUnits}:{})}}:{})});
  }
  return {offers,notice:`Only reviewed new positions are supported. Historical or linked WNUSD positions remain held. Funding and wallet restrictions are rechecked when posting. ${ADAPTER_DISCLOSURE}`};
}

/** V2 operation adapter. V1 bundle canonicalisation is deliberately untouched.
 * Reconstruct from immutable operation/ledger rows; do not compare a historical
 * wallet balance to today's balance or trust a cached verification boolean. */
export async function stakingSource(tx:Tx,receiptId:string,userId:string,depth=0):Promise<any> {
  if(depth>100) throw new Error("Staking lineage requires extended review");
  const events=await rows(tx,sql`SELECT details FROM audit_logs WHERE action='sats_staking_posted'
    AND user_id=${userId} AND details->>'receiptId'=${receiptId} AND status='success'`);
  if(events.length!==1) throw new Error("Exact staking posting receipt missing");
  const event=events[0];
  const d=event.details;
  const auth=await approval(tx,d.approvalId,userId);
  if(d.userId!==userId || d.receiptId!==receiptId || Date.parse(d.at)>=Date.parse(auth.plan.expiresAt) ||
    monetaryDigest(auth)!==monetaryDigest(d.authorisation) || monetaryDigest(auth.plan.intent)!==monetaryDigest(d.intent) ||
    monetaryDigest(d.before)!==auth.plan.snapshotHash || d.before.parentId!==d.parentId) throw new Error("Staking authority mismatch");
  if(d.parentId) {
    const parent=await stakingSource(tx,d.parentId,userId,depth+1);
    await assertStakingAncestorIncluded(tx,d.parentId,userId,parent);
    if(monetaryDigest(parent.after)!==monetaryDigest(d.before.stake)) throw new Error("Staking lineage mismatch");
  } else if(d.intent.operation!=="stake") throw new Error("Unverified historical stake");
  const expected=transition(d.intent,d.before.stake,d.at,d.after.stakeId);
  if(monetaryDigest(expected)!==monetaryDigest({after:d.after,principalDelta:d.principalDelta,
    fundingUnits:d.fundingUnits,rewardUnits:d.rewardUnits,penaltyUnits:d.penaltyUnits})) throw new Error("Staking effects mismatch");
  if(d.intent.operation==="unstake" && (!/^\d+$/.test(d.maximumPenaltyUnits) ||
    BigInt(d.penaltyUnits)>BigInt(d.maximumPenaltyUnits)))throw new Error("Penalty consent mismatch");
  const [ln]=await rows(tx,sql`SELECT user_id,type,amount_sats::text,status FROM lightning_transactions WHERE id=${d.lightningId}`);
  if(!ln || ln.user_id!==userId || ln.type!==`verified_${d.intent.operation}` ||
    ln.amount_sats!==d.principalDelta || ln.status!=="completed") throw new Error("Sats journal mismatch");
  for (const [id,amount,from,to,type] of d.nxtEntries) {
    const [entry]=await rows(tx,sql`SELECT amount::text,fee::text,from_wallet_id,to_wallet_id,type,status,metadata
      FROM transactions WHERE id=${id}`);
    if(!entry || nxtUnits(entry.amount)!==amount || nxtUnits(entry.fee)!=="0" ||
      entry.from_wallet_id!==from || entry.to_wallet_id!==to || entry.type!==type ||
      entry.status!=="confirmed" || entry.metadata?.stakingReceiptId!==receiptId) throw new Error("Reward funding journal mismatch");
  }
  const [ownerWallet]=await rows(tx,sql`SELECT id FROM wallets WHERE user_id=${userId}`);
  const [fundWallet]=await rows(tx,sql`SELECT id FROM wallets WHERE user_id=${auth.plan.rewardFundingUserId}`);
  const expectedEntries:any[]=[];
  if(BigInt(d.fundingUnits)>0n)expectedEntries.push([d.fundingUnits,fundWallet?.id,null,"staking_reward_reserve"]);
  if(BigInt(d.rewardUnits)>0n)expectedEntries.push([d.rewardUnits,null,ownerWallet?.id,"staking_reward_release"]);
  if(monetaryDigest(d.nxtEntries.map((e:any[])=>e.slice(1)))!==monetaryDigest(expectedEntries))
    throw new Error("Unexpected reward entries");
  const penalties=await rows(tx,sql`SELECT ordinal_nxt_units::text,deposited_by,source_label,memo FROM orbital_treasury
    WHERE source_record_id=${receiptId} AND operation_type='VERIFIED_STAKING_PENALTY'`);
  if(BigInt(d.penaltyUnits)>0n ? penalties.length!==1 || penalties[0].ordinal_nxt_units!==d.penaltyUnits ||
    penalties[0].deposited_by!=="verified-staking" || penalties[0].source_label!=="verified_staking_penalty" ||
    penalties[0].memo!=="Reserved NXT; not burned" : penalties.length!==0)
    throw new Error("Penalty treasury journal mismatch");
  return d;
}

function transition(intent:z.infer<typeof stakingIntentSchema>,before:State|null,at:string,newId:number) {
  const time=Date.parse(at);
  if(!Number.isFinite(time))throw new Error("Invalid posting time");
  let principalDelta="0",fundingUnits=0n,rewardUnits=0n,penaltyUnits=0n,after:State;
  if(intent.operation==="stake") {
    if(before)throw new Error("Unexpected prior stake");
    fundingUnits=reward(String(intent.amountSats),intent.lockDays!);
    principalDelta=String(-intent.amountSats!);
    after={stakeId:newId,amountSats:String(intent.amountSats),lockDays:intent.lockDays!,
      maturesAt:new Date(time+intent.lockDays!*86400000).toISOString(),rewardUnits:String(fundingUnits),status:"active"};
  } else {
    if(!before || before.status!=="active" || before.stakeId!==intent.stakeId)fail("Stake is not active");
    after={...before};
    const remaining=Math.max(0,Date.parse(before.maturesAt)-time);
    if(intent.operation!=="unstake" && remaining>0)fail("Claim and extension require a matured stake");
    const reserved=BigInt(before.rewardUnits);
    // Exact integer, half-up penalty. Principal is never penalised.
    const duration=BigInt(before.lockDays*86400000);
    penaltyUnits=intent.operation==="unstake" ? (reserved*BigInt(Math.min(remaining,Number(duration)))+duration/2n)/duration:0n;
    rewardUnits=reserved-penaltyUnits;
    if(intent.operation==="claim" && rewardUnits===0n)fail("No unclaimed funded reward remains");
    after.rewardUnits="0";
    if(intent.operation==="unstake"){principalDelta=before.amountSats;after.status="claimed";}
    if(intent.operation==="extend"){
      fundingUnits=reward(before.amountSats,intent.lockDays!);
      after={...after,lockDays:intent.lockDays!,maturesAt:new Date(time+intent.lockDays!*86400000).toISOString(),
        rewardUnits:String(fundingUnits)};
    }
  }
  return {after,principalDelta,fundingUnits:String(fundingUnits),rewardUnits:String(rewardUnits),penaltyUnits:String(penaltyUnits)};
}

/** No startup, providers, mint/backfill, repair or release of wallet holds. */
export function createVerifiedStakingHandler(database:{transaction: (fn:(tx:any)=>Promise<any>)=>Promise<any>}) {
  return async(req:Request,res:Response)=>{
    res.setHeader("Cache-Control","no-store");
    try {
      const userId=req.user!.id;
      if(req.get("X-Monetary-Owner")!==userId)fail("Account changed. Refresh sign-in before proceeding.",409);
      const body=z.object({approvalId:z.string().uuid(),requestId:z.string().uuid(),intent:stakingIntentSchema,
        confirmPublic:z.literal(true).optional(),
        maximumPenaltyUnits:z.string().regex(/^(0|[1-9]\d{0,19})$/).optional(),
      }).strict().superRefine((v,ctx)=>{
        if(v.intent.operation==="unstake" && v.maximumPenaltyUnits===undefined)
          ctx.addIssue({code:"custom",message:"Explicit maximum penalty consent required"});
      }).parse(req.body);
      const result=await verifiedPosting(()=>database.transaction(async tx=>{
        await tx.execute(sql`SET LOCAL lock_timeout='10s'`);
        // Serialise staking's cross-owner funding locks. Do NOT take the chain
        // append lock yet: V1 bundles lock their account/wallet before appending.
        // Taking that lock first here would invert the shared lock order.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('verified-sats-staking-v2',0))`);
        await tx.execute(sql`SELECT id FROM users WHERE id=${userId} FOR UPDATE`);
        const [prior]=await rows(tx,sql`SELECT details FROM audit_logs WHERE action='sats_staking_posted'
          AND user_id=${userId} AND details->>'requestId'=${body.requestId}`);
        // Read-only recovery precedes spending checks. The adapter is outside
        // the legacy URL hold: *new* effects always enforce both owners' holds
        // below, under these transaction locks. A hold must not hide an already
        // committed outcome from its owner or trigger another payout.
        if(prior) {
          if(prior.details.approvalId!==body.approvalId || monetaryDigest(prior.details.intent)!==monetaryDigest(body.intent) ||
            prior.details.maximumPenaltyUnits!==body.maximumPenaltyUnits)
            fail("Retry identity already belongs to different fields",409);
          const proof=await ownedMonetaryReceipts(tx,userId,prior.details.receiptId);
          if(proof.length!==1 || proof[0].inclusion!=="verified")fail("Committed evidence needs reconciliation");
          const publicEvidence=await recoverAdapterPublicReceipt(tx,userId,prior.details.receiptId,prior.details.confirmPublic===true);
          return {...prior.details.response,verification:proof[0],...(publicEvidence?{publicEvidence}:{})};
        }
        const refusalDigest=monetaryDigest(body);
        const refused=await rows(tx,sql`SELECT details FROM audit_logs WHERE user_id=${userId}
          AND action='sats_staking_declined_v2' AND resource_id=${body.requestId} AND status='success'`);
        if(refused.length>1)throw new Error("Conflicting staking refusal evidence");
        if(refused.length){
          if(refused[0].details.requestDigest!==refusalDigest)fail("Retry identity already belongs to different fields",409);
          return refused[0].details;
        }
        // A refusal must be durable under the same owner/request locks as a
        // posting. Roll back all tentative effects first; only then record the
        // tombstone. A delayed duplicate can never execute after this refusal.
        await tx.execute(sql`SAVEPOINT staking_new_operation`);
        try {
        if(body.confirmPublic!==true)fail("Explicit public address disclosure consent is required for a new staking action",400);
        const auth=await approval(tx,body.approvalId,userId);
        if(monetaryDigest(auth.plan.intent)!==monetaryDigest(body.intent))fail("Approval is for a different operation");
        if(Date.parse(auth.plan.expiresAt)<=Date.now())fail("Approval expired; obtain a new review");
        const used=await rows(tx,sql`SELECT id FROM audit_logs WHERE action='sats_staking_posted' AND details->>'approvalId'=${body.approvalId}`);
        if(used.length)fail("Approval already consumed; recover using the original retry identity",409);
        const fundingId=auth.plan.rewardFundingUserId;
        await tx.execute(sql`SELECT id FROM users WHERE id=${fundingId} FOR UPDATE`);
        const [fundingOwner]=await rows(tx,sql`SELECT is_active FROM users WHERE id=${fundingId}`);
        if(!fundingOwner?.is_active && fundingId!==PUBLIC_RESERVE_USER_ID)fail("Reward funding owner is inactive");
        await tx.execute(sql`SELECT id FROM lightning_wallets WHERE user_id=${userId} FOR UPDATE`);
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id IN (${userId},${fundingId}) ORDER BY id FOR UPDATE`);
        await outgoing(tx,userId); await outgoing(tx,fundingId);
        const before=await stakingSnapshot(tx,userId,body.intent.stakeId);
        if(!before.active || before.sats===null || before.nxt===null || nxtUnits(before.locked??"0")!=="0")
          fail("Active, unrestricted sats and NXT wallets are required");
        if(before.linked.length)fail("Linked historical WNUSD requires separate reconciliation; no redemption is authorised");
        if(before.stake) {
          if(!before.parentId)fail("Historical stake has no verified backing and funding receipt");
          const proof=await ownedMonetaryReceipts(tx,userId,before.parentId);
          const parent=await stakingSource(tx,before.parentId,userId);
          if(proof[0]?.inclusion!=="verified" || monetaryDigest(parent.after)!==monetaryDigest(before.stake))
            fail("Stake evidence requires reconciliation");
        }
        if(monetaryDigest(before)!==auth.plan.snapshotHash)fail("Account or position changed since review; obtain a new approval");
        const receiptId=randomUUID(),at=new Date().toISOString();
        let stakeId=body.intent.stakeId!;
        if(body.intent.operation==="stake"){
          const [s]=await rows(tx,sql`INSERT INTO sats_stakes(user_id,amount_sats,lock_days,yield_rate_percent,matures_at,nxt_yield,status)
            VALUES(${userId},${body.intent.amountSats},${body.intent.lockDays},${annualPercent(body.intent.lockDays!)},
              ${new Date(Date.parse(at)+body.intent.lockDays!*86400000)},${fixed(reward(String(body.intent.amountSats),body.intent.lockDays!))},'active') RETURNING id`);
          stakeId=s.id;
        }
        const change=transition(body.intent,before.stake,at,stakeId);
        if(BigInt(change.fundingUnits)>0n){
          // Waived rewards are never created, so they are not outstanding.
          const [o]=await rows(tx,sql`SELECT COALESCE(SUM(s.nxt_yield),0)::text AS total FROM sats_stakes s
            WHERE s.status='active' AND s.id<>${stakeId} AND NOT EXISTS (SELECT 1 FROM audit_logs a
              WHERE a.action='staking_reward_waiver_v1' AND a.resource_id=s.id::text AND a.status='success')`);
          const [f]=await rows(tx,sql`SELECT balance::text FROM wallets WHERE user_id=${fundingId}`);
          if((BigInt(nxtUnits(o.total))+BigInt(change.fundingUnits))*100n>BigInt(nxtUnits(f?.balance??"0"))*REWARD_CAP_PERCENT)
            fail("Promised staking rewards would exceed 10% of the treasury; no stake was created");
        }
        if(body.intent.operation==="unstake" && BigInt(change.penaltyUnits)>BigInt(body.maximumPenaltyUnits!))
          fail("Penalty exceeds your confirmed maximum; refresh the quote");
        const changed=await rows(tx,sql`UPDATE lightning_wallets SET sats_balance=sats_balance+${change.principalDelta}::bigint,
          updated_at=${at} WHERE user_id=${userId} AND sats_balance+${change.principalDelta}::bigint>=0 RETURNING id`);
        if(changed.length!==1)fail("Insufficient sats");
        const [owner]=await rows(tx,sql`SELECT id FROM wallets WHERE user_id=${userId}`);
        const [funder]=await rows(tx,sql`SELECT id FROM wallets WHERE user_id=${fundingId}`);
        if(!funder)fail("Reviewed reward funding wallet is unavailable");
        const nxtEntries:any[]=[];
        for(const [amount,from,to,type] of [
          [change.fundingUnits,funder?.id,null,"staking_reward_reserve"],
          [change.rewardUnits,null,owner.id,"staking_reward_release"],
        ] as const) {
          if(BigInt(amount)===0n)continue;
          const value=fixed(BigInt(amount));
          if(from){
            const debited=await rows(tx,sql`UPDATE wallets SET balance=balance-${value}::numeric,updated_at=${at}
              WHERE id=${from} AND balance>=${value}::numeric AND locked_balance=0 RETURNING id`);
            if(debited.length!==1)fail("Reviewed reward funding is unavailable or restricted");
          } else await tx.execute(sql`UPDATE wallets SET balance=balance+${value}::numeric,updated_at=${at} WHERE id=${to}`);
          const id=randomUUID();
          await tx.execute(sql`INSERT INTO transactions(id,from_wallet_id,to_wallet_id,amount,fee,type,status,confirmed_at,metadata)
            VALUES(${id},${from},${to},${value},0,${type},'confirmed',${at},${JSON.stringify({stakingReceiptId:receiptId})}::jsonb)`);
          nxtEntries.push([id,amount,from,to,type]);
        }
        if(BigInt(change.penaltyUnits)>0n)await tx.execute(sql`INSERT INTO orbital_treasury
          (id,source_record_id,source_label,source_wavelength_nm,source_frequency_hz,source_psi_channel,source_band,
          ordinal_nxt_units,operation_type,deposited_by,memo)
          VALUES(${randomUUID()},${receiptId},'verified_staking_penalty',550,0,'AUDIT','AUDIT',
            ${change.penaltyUnits},'VERIFIED_STAKING_PENALTY','verified-staking','Reserved NXT; not burned')`);
        await tx.execute(sql`UPDATE sats_stakes SET lock_days=${change.after.lockDays},
          yield_rate_percent=${annualPercent(change.after.lockDays)},matures_at=${change.after.maturesAt},
          nxt_yield=${fixed(BigInt(change.after.rewardUnits))},status=${change.after.status},
          claimed_at=${change.after.status==="claimed"?at:null} WHERE id=${stakeId} AND user_id=${userId}`);
        const [ln]=await rows(tx,sql`INSERT INTO lightning_transactions(user_id,type,amount_sats,status,memo,completed_at)
          VALUES(${userId},${`verified_${body.intent.operation}`},${change.principalDelta},'completed',${receiptId},${at}) RETURNING id`);
        const response={ok:true,requestId:body.requestId,receiptId,stake:change.after,
          principalDelta:change.principalDelta,rewardUnits:change.rewardUnits,penaltyUnits:change.penaltyUnits,feeSats:"0",
          settlement:"internal_posted",linkedIssuance:"none"};
        const details={...body,...change,userId,receiptId,at,before,parentId:before.parentId,rateSchedule:ANNUAL_RATE_SCHEDULE,
          authorisation:auth,lightningId:ln.id,nxtEntries,response};
        await tx.execute(sql`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
          VALUES(${randomUUID()},${userId},'sats_staking_posted','sats_staking',${String(stakeId)},${JSON.stringify(details)}::jsonb,'success')`);
        await includeStakingReceipt(tx,{receiptId,userId,requestId:body.requestId});
        const [verification]=await ownedMonetaryReceipts(tx,userId,receiptId);
        if(verification?.inclusion!=="verified")throw new Error("Staking receipt failed readback");
        const publicEvidence=await includeAdapterPublicReceipt(tx,userId,receiptId);
        return {...response,verification,publicEvidence};
        } catch(error:any) {
          if(![400,403,409,423].includes(error?.status))throw error;
          await tx.execute(sql`ROLLBACK TO SAVEPOINT staking_new_operation`);
          const declined={outcome:"not_posted",requestId:body.requestId,approvalId:body.approvalId,
            requestDigest:refusalDigest,reason:error.message,status:error.status};
          await tx.execute(sql`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
            VALUES(${randomUUID()},${userId},'sats_staking_declined_v2','sats_staking',${body.requestId},
              ${JSON.stringify(declined)}::jsonb,'success')`);
          return declined;
        }
      }));
      if(result.outcome==="not_posted")return res.status(result.status).json(result);
      return res.json(result);
    } catch(error:any) {
      if(error instanceof z.ZodError)return res.status(400).json({error:"Exact approved operation fields are required"});
      if(error.status)return res.status(error.status).json({error:error.message});
      return res.status(503).json({outcome:"unknown",error:"Posting not confirmed. Retry the same saved request and approval; do not start a new intent."});
    }
  };
}
