/**
 * Browser-portable, inert reconciliation. No server, storage, network, financial
 * dispatcher or user callbacks. Resolutions describe evidence, never corrections.
 */
import { z } from "zod";
import { financeRecordSchema, financeCanonical, verifyFinanceEvidence } from "./internal-finance";
import { adapterEvidenceSchema } from "./adapter-finance";
import { contextSchema, transactionProposalSchema, compareTransactionJson, integrationDigest, TRANSACTION_LIMITS } from "./transaction-integration";

export const RECONCILIATION_VERSION = "NEXUS_RECONCILIATION/1";
export const HOST_SEMANTICS = "public-finance-host-checks/1";
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const blockSchema = adapterEvidenceSchema.shape.block;
const evidenceSchema = z.union([
  z.object({ version:z.literal(1), kind:z.literal("internal_finance"), record:financeRecordSchema,
    nonce:digest, block:blockSchema }).strict(),
  adapterEvidenceSchema,
]);
const proposalSchema = transactionProposalSchema.extend({ evidence:evidenceSchema });
const integrationBundleSchema = z.object({
  version:z.literal(RECONCILIATION_VERSION),
  semantics:z.literal(HOST_SEMANTICS),
  mode:z.enum(["host-record-check","wls-financial-execution"]),
  proposal:proposalSchema, context:contextSchema,
  observedEvidence:evidenceSchema.nullable(),
  // Alternative heads in the same supplied record domain are never voted away.
  historyHeads:z.array(digest).max(8),
}).strict();
const receiptBundleSchema = z.object({
  version:z.literal(RECONCILIATION_VERSION),semantics:z.literal(HOST_SEMANTICS),
  mode:z.literal("public-receipt-check"),originalEvidence:evidenceSchema,
  observedEvidence:evidenceSchema.nullable(),historyHeads:z.array(digest).max(8),
}).strict();
export const reconciliationBundleSchema=z.union([integrationBundleSchema,receiptBundleSchema]);
export type ReconciliationBundle = z.infer<typeof reconciliationBundleSchema>;
export type Finding = {path:string; expected:string; observed:string; provenance:string; nextAction:string};
export type ComparisonReport = {
  status:"matched"|"mismatch"|"missing-evidence"|"unsupported-profile"|"conflicting-histories";
  findings:Finding[]; bundleDigest:string|null; writesPerformed:0;
  checks:{serviceAssertion:string;wlsExecution:string;independentChecking:string;externalSettlement:string};
};
const checks = {
  serviceAssertion:"Owner authority, state and history are supplied service assertions, not authenticated independent proofs.",
  wlsExecution:"No WLS-authored financial execution profile is available. Exact host receipt checks only.",
  independentChecking:"Explorer, Verifier and Mirror share this implementation. Agreement is not independent checking or majority truth.",
  externalSettlement:"No external settlement evidence is supported. Lost confirmation remains uncertain; retain reservations and do not retry payment.",
};
function report(status:ComparisonReport["status"], findings:Finding[], bundleDigest:string|null=null):ComparisonReport {
  return {status,findings,bundleDigest,writesPerformed:0,checks:{...checks}};
}
function finding(path:string,expected:string,observed:string,nextAction:string,provenance="Supplied bundle; unauthenticated service evidence"):Finding {
  return {path,expected,observed,nextAction,provenance};
}
const receiptRules:Record<string,[string,string]>={
  "Financial record commitment or block linkage does not match":["block.commitment/hash","Record opening, receipt identity and canonical block digests must agree"],
  "Transfer arithmetic does not match":["record.effects","Two exact same-asset opposite deltas to distinct original addresses"],
  "Unexpected recipient for a non-transfer operation":["record.to","Non-transfer recipient must be null"],
  "Invalid swap effects":["record.effects","Two same-owner conversion effects"],
  "Swap does not preserve 1 NXT = 1,000 internal sats":["record.effects","Exact founding conversion and original debit"],
  "Financial effects do not match the recorded terms":["record.effects","Exact effects recomputed from retained operation terms"],
  "Invalid WNUSD issuance terms":["record.terms","Positive original-ratio issuance terms matching collateral"],
  "WNUSD mint does not preserve the reviewed reference ratio":["record.terms.issuanceUnits8","Floor of retained original collateral-to-issuance ratio"],
  "Incomplete WNUSD redemption terms":["record.terms","Complete retained original and cumulative redemption terms"],
  "WNUSD redemption does not preserve its original ratio":["record.terms","Cumulative floor-difference redemption with original ratio"],
  "Principal, linked WNUSD or funded NXT reward effects do not match":["record.effects","Reviewed principal, linked WNUSD and exact selected reward-source deltas"],
  "Protocol reward issuance is only supported for reviewed claims":["record.terms.protocolIssuance","Protocol reward issuance only on reviewed claim operation"],
  "Bundle valuation or WNUSD issuance arithmetic does not match":["record.terms","Retained price, half-up sats valuation and 150% issuance rule"],
  "Invalid staking owner or asset":["record.from/asset","Distinct funding owner and SATS principal"],
  "Invalid new stake":["record.terms.before/after","New bounded active stake without parent"],
  "Invalid staking ancestry":["record.terms.before/parentCommitment","Retained active parent with unchanged principal"],
  "Invalid original funded reward or staking time":["record.terms.before","Original funded reward and bounded remaining duration"],
  "Stake has not matured":["record.terms.before.maturesAt","Maturity before claim/extend"],
  "No funded reward to claim":["record.terms.rewardUnits","Positive funded reward before claim"],
  "Invalid staking final state":["record.terms.after","Correct retained principal, duration, maturity and final status"],
  "Invalid funded reward or maturity":["record.terms.after","Exact funded rate and recorded time plus lock duration"],
  "Penalty consent does not match":["record.terms.maximumPenaltyUnits","Penalty at or below original explicit maximum consent"],
  "Staking arithmetic does not match":["record.terms","Exact principal, funding, funded reward and time-based penalty"],
};
function receiptRejection(error:unknown):Finding {
  const message=error instanceof Error?error.message:"";
  const rule=receiptRules[message];
  return finding(rule?.[0]??"receipt.commitment/arithmetic/lifecycle",
    rule?.[1]??"Valid original profile and retained request lifecycle",
    rule?message:"Supported validator rejected the supplied evidence",
    "Recover the original public receipt, terms and request history; use a separately authorised existing workflow for any correction.");
}
function unsupportedReceipt(b:{record:{version:number;operation:string}}) {
  return b.record.version===1 && ["stake","reconcile"].includes(b.record.operation);
}
export function readBoundedJson(text:string):unknown {
  if (new TextEncoder().encode(text).byteLength>TRANSACTION_LIMITS.evidenceBytes) throw new Error("Comparison exceeds 256 KiB.");
  try { return JSON.parse(text); } catch { throw new Error("Choose valid comparison JSON."); }
}
// Never echo input values or validator error messages from malformed/private data.
function parseBundle(value:unknown):ReconciliationBundle {
  const parsed=reconciliationBundleSchema.safeParse(value);
  if (!parsed.success) throw new Error("Evidence is incomplete, unsupported, or contains non-public fields.");
  return parsed.data;
}
function diff(expected:unknown, observed:unknown, path:string, out:Finding[]) {
  if (financeCanonical(expected)===financeCanonical(observed)) return;
  if (expected && observed && typeof expected==="object" && typeof observed==="object") {
    const a=expected as Record<string,unknown>,b=observed as Record<string,unknown>;
    for (const key of new Set([...Object.keys(a),...Object.keys(b)])) {
      if(out.length>=64) return;
      diff(a[key],b[key],`${path}.${key}`,out);
    }
  } else {
    const display=(v:unknown)=>v===undefined?"Absent":financeCanonical(v).slice(0,160);
    out.push(finding(path,display(expected),display(observed),
      "Read back the exact original public receipt in Explorer and compare the saved request. Any real correction needs its existing separately authorised workflow.",
      "Expected: retained original public evidence; observed: imported public evidence"));
  }
}
async function compareBundle(b:ReconciliationBundle):Promise<ComparisonReport> {
  const id=await integrationDigest(b);
  if(b.mode==="public-receipt-check") return compareReceiptBundle(b,id);
  if(b.mode==="wls-financial-execution") return report("unsupported-profile",[
    finding("mode","Reviewed financial WLS execution profile","Unavailable","Obtain a reviewed exact-financial WLS profile and conformance evidence; host arithmetic is not a substitute.")],id);
  if(b.proposal.lifecycle==="external-uncertain") return report("missing-evidence",[
    finding("proposal.lifecycle","Exact authenticated external confirmation","External outcome uncertain","Use the existing authorised provider reconciliation workflow for the original request. Preserve holds; never resubmit or refund automatically.")],id);
  const heads=new Set(b.historyHeads);
  if(heads.size>1) return report("conflicting-histories",[
    finding("historyHeads","One independently authenticated history","Conflicting supplied heads","Retain both histories and obtain an independently authenticated checkpoint; no tool majority selects the true history.")],id);
  if(!b.observedEvidence) return report("missing-evidence",[
    finding("observedEvidence","Original exact public receipt","Absent","Recover the original public receipt through Explorer using its receipt ID; do not repeat the transaction.")],id);
  if(unsupportedReceipt(b.proposal.evidence)||unsupportedReceipt(b.observedEvidence))
    return report("unsupported-profile",[finding("record.operation","Supported public arithmetic profile","No local arithmetic profile","Obtain a reviewed reader for this exact operation; do not reinterpret historical records.")],id);
  const differences:Finding[]=[];
  diff(b.proposal.evidence.record,b.observedEvidence.record,"record",differences);
  diff(b.proposal.evidence.block,b.observedEvidence.block,"block",differences);
  if(differences.length) return report(
    b.proposal.evidence.block.blockNumber===b.observedEvidence.block.blockNumber &&
    b.proposal.evidence.block.hash!==b.observedEvidence.block.hash ? "conflicting-histories":"mismatch",differences,id);
  // Nonce is a public receipt opening, but is not printed in mismatch reports.
  if(b.proposal.evidence.nonce!==b.observedEvidence.nonce) return report("mismatch",[
    finding("commitmentOpening","Opening matching original public commitment","Different supplied opening","Recover the exact original public receipt envelope.")],id);
  const pinned=[
    ["requestDigest",b.context.expectedRequestDigest,b.proposal.requestDigest],
    ["intentDigest",b.context.expectedIntentDigest,b.proposal.intentDigest],
    ["sourceStateCommitment",b.context.expectedSourceCommitment,b.proposal.sourceStateCommitment],
    ["resultingStateCommitment",b.context.expectedResultCommitment,b.proposal.resultingStateCommitment],
  ];
  for(const [path,expected,observed] of pinned) if(expected!==observed)
    differences.push(finding(path,expected,observed,"Recover the original saved request and matching state evidence. Do not replace the pinned expectation."));
  if(differences.length) return report("mismatch",differences,id);
  try {
    await verifyFinanceEvidence(b.observedEvidence);
    await compareTransactionJson(JSON.stringify(b.proposal),b.context);
  } catch (error) {
    // Diagnose deterministic rules individually; never reflect thrown input/error.
    const rules:Finding[]=[];
    if(!b.context.historyComplete) rules.push(finding("context.historyComplete","Complete retained request history","Incomplete","Obtain the missing bounded request and receipt lineage."));
    const replay=b.context.consumedRequestDigests.includes(b.proposal.requestDigest);
    if(b.context.accountHeld && !replay) rules.push(finding("context.accountHeld","No new posting from a held account","Held","Keep existing holds. Only recover an already committed exact receipt; comparison cannot release holds."));
    if(!replay && Date.parse(b.proposal.authority.expiresAt)<=Date.parse(b.context.now))
      rules.push(finding("authority.expiresAt",`After ${b.context.now}`,b.proposal.authority.expiresAt,"Obtain current authority through the existing approved workflow, never extend an imported assertion."));
    if(replay && b.context.committedReceiptDigest!==await integrationDigest(b.proposal.evidence))
      rules.push(finding("context.committedReceiptDigest",await integrationDigest(b.proposal.evidence),b.context.committedReceiptDigest??"Absent","Recover the exact committed receipt for this consumed request. Never repeat effects."));
    if(!rules.length) {
      rules.push(...await diagnoseRules(b));
      const knownRules:Record<string,[string,string,string]>={
        "Approval expired":["authority.expiresAt","Current approval","Expired"],
        "Posted state requires retained request and receipt history":["proposal.lifecycle","Retained consumed request for posted receipt","Posted without retained request"],
        "Committed receipt without matching request history":["context.committedReceiptDigest","Receipt and request history together","Receipt without retained request"],
        "Replay requires the exact committed receipt; never repeat effects":["context.committedReceiptDigest","Exact receipt for posted consumed request","Replay binding failed"],
        "Financial record commitment or block linkage does not match":["receipt.commitment","Matching public receipt and block digests","Commitment mismatch"],
        "Transfer arithmetic does not match":["record.effects","Exact debit and credit of original amount","Transfer conservation or recipient rule failed"],
        "Financial effects do not match the recorded terms":["record.effects","Effects derived from original terms","Effect plan differs from recorded terms"],
        "Bundle valuation or WNUSD issuance arithmetic does not match":["record.terms","Recorded half-up valuation and issuance","Bundle valuation rule failed"],
        "Staking arithmetic does not match":["record.terms","Funded principal, reward and penalty arithmetic","Staking transition rule failed"],
      };
      const known=error instanceof Error?knownRules[error.message]:undefined;
      if(known) rules.splice(0,rules.length,finding(...known,"Recover original terms, commitments and retained request evidence. Use existing separately authorised workflows for corrections."));
      else if(error instanceof Error && receiptRules[error.message]) rules.splice(0,rules.length,receiptRejection(error));
    }
    return report(rules.some(r=>r.path==="context.historyComplete"||r.observed==="Absent")?"missing-evidence":"mismatch",rules,id);
  }
  if(heads.size===1 && !heads.has(b.observedEvidence.block.hash)) return report("conflicting-histories",[
    finding("historyHeads","Head matching supplied outcome",b.historyHeads[0],"Obtain the exact record-domain history and independent checkpoint.")],id);
  return report("matched",[],id);
}
async function diagnoseRules(b:z.infer<typeof integrationBundleSchema>):Promise<Finding[]> {
  const p=b.proposal, r=p.evidence.record, out:Finding[]=[];
  const pairs:[string,unknown,unknown][]=[
    ["intentDigest",await integrationDigest(p.intent),p.intentDigest],
    ["authority.intentDigest",p.intentDigest,p.authority.intentDigest],
    ["authority.planDigest",p.planDigest,p.authority.planDigest],
    ["authority.sourceStateCommitment",p.sourceStateCommitment,p.authority.sourceStateCommitment],
    ["planDigest",await integrationDigest([...p.effects].sort((a,b)=>financeCanonical(a)<financeCanonical(b)?-1:financeCanonical(a)>financeCanonical(b)?1:0)),p.planDigest],
    ["record.authorisation.requestDigest",p.requestDigest,r.authorisation.requestDigest],
    ["record.domain",p.sourceProfile,r.domain],["record.operation",p.intent.operation,r.operation],
    ["record.amountUnits",p.intent.amountUnits,r.amountUnits],
    ["record.from",p.intent.from,r.from],["record.to",p.intent.to,r.to],
    ["record.asset",p.intent.asset,r.asset],["record.feeUnits",p.intent.feeUnits,r.feeUnits],
    ["intent.termsDigest",await integrationDigest(r.terms),p.intent.termsDigest],
    ["effects",p.effects,r.effects.map(e=>({...e,account:"account" in e?e.account:"available"}))],
  ];
  for(const [path,expected,observed] of pairs) diff(expected,observed,path,out);
  if(!out.length) out.push(finding("receipt.commitment/arithmetic/lifecycle",
    "Original valid commitment, operation arithmetic and retained lifecycle",
    "Supported validator rejected the supplied evidence",
    "Recover original public receipt, terms, exact effect plan and request history; do not post a replacement to make tools agree."));
  return out;
}
async function compareReceiptBundle(b:z.infer<typeof receiptBundleSchema>,id:string):Promise<ComparisonReport> {
  let r:ComparisonReport;
  if(new Set(b.historyHeads).size>1) r=report("conflicting-histories",[
    finding("historyHeads","One authenticated history","Conflicting supplied heads","Obtain an independent checkpoint. No tool majority selects history.")],id);
  else if(!b.observedEvidence) r=report("missing-evidence",[
    finding("observedEvidence","Original exact public receipt","Absent","Read back the original public receipt in Explorer. Never repeat payment.")],id);
  else if(unsupportedReceipt(b.originalEvidence)||unsupportedReceipt(b.observedEvidence))
    r=report("unsupported-profile",[finding("record.operation","Supported local arithmetic profile","No supported local profile","Obtain a reviewed reader; do not reinterpret historical evidence.")],id);
  else {
    const out:Finding[]=[];
    diff(b.originalEvidence.record,b.observedEvidence.record,"record",out);
    diff(b.originalEvidence.block,b.observedEvidence.block,"block",out);
    if(out.length) r=report(b.originalEvidence.block.blockNumber===b.observedEvidence.block.blockNumber &&
      b.originalEvidence.block.hash!==b.observedEvidence.block.hash?"conflicting-histories":"mismatch",out,id);
    else if(b.historyHeads.length && !b.historyHeads.includes(b.observedEvidence.block.hash)) {
      r=report("conflicting-histories",[finding("historyHeads","Head matching observed outcome","Different supplied head","Obtain a record-domain history and independent checkpoint.")],id);
    } else {
      try {
        await verifyFinanceEvidence(b.originalEvidence);
        await verifyFinanceEvidence(b.observedEvidence);
        r=report("matched",[],id);
      } catch (error) {
        r=report("mismatch",[receiptRejection(error)],id);
      }
    }
  }
  r.checks.serviceAssertion+=" Receipt-only mode does not check current state, hold eligibility, approval expiry or original private request contents. The original request is identified only by its committed digest.";
  return r;
}
/** Prepare supported public evidence without inventing state, authority or request openings. */
export async function prepareReceiptComparison(originalJson:string,observedJson:string):Promise<string> {
  const original=evidenceSchema.safeParse(readBoundedJson(originalJson));
  const observed=observedJson?evidenceSchema.safeParse(readBoundedJson(observedJson)):null;
  if(!original.success || observed && !observed.success) throw new Error("Choose supported public financial receipts.");
  const b:z.infer<typeof receiptBundleSchema>={
    version:RECONCILIATION_VERSION,semantics:HOST_SEMANTICS,mode:"public-receipt-check",
    originalEvidence:original.data,observedEvidence:observed?.data??null,historyHeads:[],
  };
  const text=JSON.stringify(b,null,2);readBoundedJson(text);
  return text;
}
export async function compareReconciliationJson(text:string):Promise<ComparisonReport> {
  let raw:unknown;
  try { raw=readBoundedJson(text); } catch { return report("missing-evidence",[finding("bundle","Bounded valid JSON","Malformed or oversized","Import a complete public .wlscompare bundle, at most 256 KiB.")]); }
  if(raw && typeof raw==="object" && "version" in raw && raw.version==="NEXUS_RECONCILIATION_CASE/1") {
    try {return (await verifyCaseJson(text)).report;}
    catch {return report("missing-evidence",[finding("resolutionChain","Preserved original and adequate linked supporting evidence",
      "Case verification failed","Recover the original case and supporting bundles. Acknowledgement or a relabelled status cannot resolve evidence.")]);}
  }
  const parsed=reconciliationBundleSchema.safeParse(raw);
  if(!parsed.success) {
    const v=raw as Partial<ReconciliationBundle>|null;
    const unsupported=v && typeof v==="object" && (v.version!==RECONCILIATION_VERSION || v.semantics!==HOST_SEMANTICS ||
      !["host-record-check","public-receipt-check","wls-financial-execution"].includes(v.mode??"") ||
      "proposal" in v && v.proposal && (v.proposal.contract!=="NEXUS_TRANSACTION_INTEGRATION/1" ||
      v.proposal.financialProfile!=="WLS-FIN-EXACT/1-proposal" ||
      v.proposal.policyVersion!=="prospective-address-public/1" ||
      !["NEXUS_INTERNAL_FINANCE/1","NEXUS_PUBLIC_ADAPTER_FINANCE/2"].includes(v.proposal.sourceProfile)));
    return report(unsupported?"unsupported-profile":"missing-evidence",[
      finding("bundle",`${RECONCILIATION_VERSION}; ${HOST_SEMANTICS}; strict public receipt profiles`,
        unsupported?"Incompatible version":"Missing or invalid public evidence",
        "Export a complete supported public bundle. Private requests and unknown fields are not accepted.")]);
  }
  return compareBundle(parsed.data);
}
const resolutionSchema=z.object({
  sequence:z.number().int().min(1).max(8), previous:digest,
  reason:z.enum(["receipt-recovered","observation-replaced","acknowledged"]),
  supportingBundle:reconciliationBundleSchema.nullable(),
  correctionReceipt:z.string().uuid().nullable(),
  status:z.enum(["supported-checks-reconciled","acknowledged-unresolved"]),
}).strict();
const caseSchema=z.object({
  version:z.literal("NEXUS_RECONCILIATION_CASE/1"),
  original:reconciliationBundleSchema,
  resolutions:z.array(resolutionSchema).max(8),
}).strict();
export type ReconciliationCase=z.infer<typeof caseSchema>;
export async function parseCaseJson(text:string):Promise<ReconciliationCase> {
  const raw=readBoundedJson(text);
  const parsed=caseSchema.safeParse(raw);
  if(parsed.success) return parsed.data;
  return {version:"NEXUS_RECONCILIATION_CASE/1",original:parseBundle(raw),resolutions:[]};
}
function pinnedBundle(b:ReconciliationBundle) {
  const {observedEvidence:_,...pinned}=b;
  return pinned;
}
export async function verifyCaseJson(text:string) {
  const c=await parseCaseJson(text);
  let previous=await integrationDigest(c.original), current=c.original;
  let resolutionStatus="Unresolved; no resolution evidence appended";
  for(let i=0;i<c.resolutions.length;i++) {
    const r=c.resolutions[i];
    if(r.sequence!==i+1||r.previous!==previous) throw new Error("Resolution chain does not preserve the original evidence.");
    if(r.reason==="acknowledged") {
      if(r.supportingBundle!==null||r.status!=="acknowledged-unresolved") throw new Error("Acknowledgement cannot resolve evidence.");
      resolutionStatus="Acknowledged, unresolved";
    } else {
      if(!r.supportingBundle || financeCanonical(pinnedBundle(r.supportingBundle))!==financeCanonical(pinnedBundle(c.original)))
        throw new Error("Supporting evidence changed the pinned transaction, versions, authority or history.");
      if((await compareBundle(r.supportingBundle)).status!=="matched"||r.status!=="supported-checks-reconciled")
        throw new Error("Resolution lacks matching supported evidence.");
      if((await compareBundle(current)).status==="matched") throw new Error("No evidence discrepancy to resolve.");
      current=r.supportingBundle;
      resolutionStatus="Supported checks reconciled; not an authoritative financial correction";
    }
    previous=await integrationDigest(r);
  }
  return {case:c,report:await compareBundle(current),resolutionStatus};
}
export async function createResolution(caseJson:string,supportingBundleJson:string,
  reason:z.infer<typeof resolutionSchema>["reason"],correctionReceipt:string|null):Promise<ReconciliationCase> {
  const checked=await verifyCaseJson(caseJson), c=checked.case;
  const previous=await integrationDigest(c.resolutions.at(-1)??c.original);
  const entry=resolutionSchema.parse({
    sequence:c.resolutions.length+1,previous,reason,correctionReceipt,
    supportingBundle:reason==="acknowledged"?null:parseBundle(readBoundedJson(supportingBundleJson)),
    status:reason==="acknowledged"?"acknowledged-unresolved":"supported-checks-reconciled",
  });
  const next={...c,resolutions:[...c.resolutions,entry]};
  await verifyCaseJson(JSON.stringify(next));
  return next;
}
export async function safeExportCase(value:ReconciliationCase):Promise<string> {
  const text=JSON.stringify(value,null,2);
  await verifyCaseJson(text);
  return text;
}
