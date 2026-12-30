/**
 * Proposed read-only bridge, NOT a posting capability or financial VM profile.
 * Imports only public validators. No database, provider, VM dispatcher or callback.
 */
import { z } from "zod";
import { financeCanonical, verifyFinanceEvidence } from "./internal-finance";
import { evaluateExactFinancialJson, parseExactFinancialExpectations } from "./wls-fin-exact";

/** Separate numeric profile; never reinterprets historical envelopes or receipts. */
export function compareExactFinancialJson(programJson: string, expectedJson: string) {
  const expected = parseExactFinancialExpectations(expectedJson);
  const computed = evaluateExactFinancialJson(programJson);
  if (expected.results.length !== computed.results.length ||
      expected.results.some((value, index) => value !== computed.results[index]))
    throw new Error("Exact financial shadow arithmetic mismatch");
  return Object.freeze({
    ...computed,
    outcome: "shadow-comparison-matched",
    wlsAuthoredExecution: false,
    independentlyAuthenticated: false,
    notice: "Pure numeric reference comparison only; not financial execution, authenticated policy or authority to post.",
  });
}

export const TRANSACTION_CONTRACT = "NEXUS_TRANSACTION_INTEGRATION/1";
export const PROPOSED_FINANCIAL_PROFILE = "WLS-FIN-EXACT/1-proposal";
export const TRANSACTION_LIMITS = { evidenceBytes: 262_144, effects: 12, history: 100, replayKeys: 1000 } as const;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const units = z.string().max(31).regex(/^(0|-?[1-9]\d*)$/).refine(n =>
  BigInt(n) >= -9_223_372_036_854_775_807n && BigInt(n) <= 9_223_372_036_854_775_807n);
const address = z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/);
const effect = z.object({
  address, asset:z.enum(["NXT","SATS","WNUSD"]),
  account:z.enum(["available","bundle_collateral","principal_escrow","reward_escrow","treasury"]),
  deltaUnits:units,
}).strict();
export const transactionProposalSchema = z.object({
  contract:z.literal(TRANSACTION_CONTRACT),
  financialProfile:z.literal(PROPOSED_FINANCIAL_PROFILE),
  policyVersion:z.literal("prospective-address-public/1"),
  sourceProfile:z.enum(["NEXUS_INTERNAL_FINANCE/1","NEXUS_PUBLIC_ADAPTER_FINANCE/2"]),
  requestDigest:hash, intentDigest:hash, planDigest:hash,
  intent:z.object({
    operation:z.enum(["transfer","swap","claim","mint","redeem","bundle","stake","extend","staking_claim","unstake"]),
    from:address, to:address.nullable(), asset:z.enum(["NXT","SATS","WNUSD"]),
    amountUnits:units.refine(n=>BigInt(n)>0n), feeUnits:units.refine(n=>BigInt(n)>=0n), termsDigest:hash,
  }).strict(),
  authority:z.object({
    kind:z.literal("service-asserted-owner-not-independent-signature"),
    intentDigest:hash, planDigest:hash, sourceStateCommitment:hash, expiresAt:z.string().datetime(),
  }).strict(),
  sourceStateCommitment:hash, resultingStateCommitment:hash,
  effects:z.array(effect).min(1).max(TRANSACTION_LIMITS.effects),
  lifecycle:z.enum(["prepared","internal-posted","external-uncertain"]),
  evidence:z.unknown(),
}).strict();
export type TransactionProposal = z.infer<typeof transactionProposalSchema>;
export const contextSchema = z.object({
  now:z.string().datetime(), expectedRequestDigest:hash, expectedIntentDigest:hash,
  expectedSourceCommitment:hash, expectedResultCommitment:hash,
  accountHeld:z.boolean(), historyComplete:z.boolean(),
  consumedRequestDigests:z.array(hash).max(TRANSACTION_LIMITS.replayKeys),
  committedReceiptDigest:hash.nullable(),
}).strict();
export type ComparisonContext = z.infer<typeof contextSchema>;
export async function integrationDigest(value: unknown) {
  const bytes = new TextEncoder().encode(financeCanonical({domain:TRANSACTION_CONTRACT,value}));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), b=>b.toString(16).padStart(2,"0")).join("");
}
const normalized = (effects: TransactionProposal["effects"]) => [...effects]
  .sort((a,b) => {
    const x=financeCanonical(a), y=financeCanonical(b);
    return x<y?-1:x>y?1:0; // Locale-independent canonical ordering.
  });
/** JSON boundary caps bytes before parsing. Mirror consumes inert data, never a live executor. */
export async function compareTransactionJson(json: string, rawContext: ComparisonContext) {
  if (new TextEncoder().encode(json).byteLength > TRANSACTION_LIMITS.evidenceBytes)
    throw new Error("Evidence budget exceeded");
  const p=transactionProposalSchema.parse(JSON.parse(json)), c=contextSchema.parse(rawContext);
  if (p.lifecycle==="external-uncertain") throw new Error("External outcome uncertain: preserve reservation; no retry or refund");
  if (!c.historyComplete) throw new Error("Incomplete history cannot establish posting eligibility");
  if (p.requestDigest!==c.expectedRequestDigest || p.intentDigest!==c.expectedIntentDigest ||
      p.sourceStateCommitment!==c.expectedSourceCommitment ||
      p.resultingStateCommitment!==c.expectedResultCommitment)
    throw new Error("Pinned request, intent or state mismatch");
  if (await integrationDigest(p.intent)!==p.intentDigest ||
      await integrationDigest(normalized(p.effects))!==p.planDigest ||
      p.authority.intentDigest!==p.intentDigest || p.authority.planDigest!==p.planDigest ||
      p.authority.sourceStateCommitment!==p.sourceStateCommitment)
    throw new Error("Authority does not bind exact intent, effects and source state");
  // Mandatory evidence remains mandatory even for held-owner recovery.
  const checked=await verifyFinanceEvidence(p.evidence);
  const r=checked.record;
  if (r.domain!==p.sourceProfile || r.operation!==p.intent.operation ||
      r.authorisation.requestDigest!==p.requestDigest ||
      r.from!==p.intent.from || r.to!==p.intent.to || r.asset!==p.intent.asset ||
      r.amountUnits!==p.intent.amountUnits || r.feeUnits!==p.intent.feeUnits ||
      await integrationDigest(r.terms)!==p.intent.termsDigest)
    throw new Error("Receipt does not bind intended operation and terms");
  const observed=r.effects.map(e=>({...e,account:"account" in e?e.account:"available"}));
  if (financeCanonical(normalized(observed as TransactionProposal["effects"]))!==financeCanonical(normalized(p.effects)))
    throw new Error("Receipt effects differ from proposed exact effect plan");
  const replay=c.consumedRequestDigests.includes(p.requestDigest);
  if (replay) {
    if (p.lifecycle!=="internal-posted" || c.committedReceiptDigest!==await integrationDigest(p.evidence))
      throw new Error("Replay requires the exact committed receipt; never repeat effects");
  } else {
    if (p.lifecycle!=="prepared") throw new Error("Posted state requires retained request and receipt history");
    if (c.committedReceiptDigest!==null) throw new Error("Committed receipt without matching request history");
    if (c.accountHeld) throw new Error("Held account cannot originate new effects");
    if (Date.parse(p.authority.expiresAt)<=Date.parse(c.now)) throw new Error("Approval expired");
  }
  return Object.freeze({
    contract:TRANSACTION_CONTRACT,
    outcome:replay?"recover-existing-evidence-only":"shadow-comparison-matched",
    writesPerformed:0,
    wlsAuthoredExecution:false,
    independentlyAuthenticated:false,
    authoritativeHistoryConfirmed:false,
    notice:"Read-only comparison of supplied fixtures and service assertions. Not authority to post, independent verification, custody or finality.",
  });
}
