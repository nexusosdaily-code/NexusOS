import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import { MONETARY_VERIFICATION_NOTICE, MONETARY_TRUST_NOTICE } from "@shared/monetary-verification";
import { isWlsFileBlockAppend } from "./wls-file-block-append";
import { isWlsBuildBlockAppend } from "./wls-build-block";
import { isWlsContractBlockAppend } from "./wls-contract-block";
import { isWalletWaveBlockAppend } from "./governance/wallet-wave-block";

// Code-owned capability, never an HTTP flag or user/environment override.
const posting = new AsyncLocalStorage<{ active: boolean }>();
const filePosting = new AsyncLocalStorage<{ active: boolean; used: boolean; params: string }>();
const buildPosting = new AsyncLocalStorage<{ active: boolean; used: boolean; params: string }>();
const contractPosting = new AsyncLocalStorage<{ active: boolean; used: boolean; params: string }>();
const walletWavePosting = new AsyncLocalStorage<{ active: boolean; used: boolean; params: string }>();
/** One exact zero-value WLS file INSERT; never grants monetary posting. */
export async function nonFinancialFileBlockAppend<T>(text: string, params: readonly unknown[], work: () => Promise<T>): Promise<T> {
  if (!isWlsFileBlockAppend(text, params)) throw new MonetaryVerificationRequired();
  const scope = { active: true, used: false, params: JSON.stringify(params) };
  try { return await filePosting.run(scope, work); }
  finally { scope.active = false; }
}
/** Separate, single-use, exact zero-value build append; never grants monetary authority. */
export async function nonFinancialBuildBlockAppend<T>(text: string, params: readonly unknown[], work: () => Promise<T>): Promise<T> {
  if (!isWlsBuildBlockAppend(text, params)) throw new MonetaryVerificationRequired();
  const scope = { active: true, used: false, params: JSON.stringify(params) };
  try { return await buildPosting.run(scope, work); }
  finally { scope.active = false; }
}
/** Separate, single-use, exact zero-value contract-signature append; never grants monetary authority. */
export async function nonFinancialContractBlockAppend<T>(text: string, params: readonly unknown[], work: () => Promise<T>): Promise<T> {
  if (!isWlsContractBlockAppend(text, params)) throw new MonetaryVerificationRequired();
  const scope = { active: true, used: false, params: JSON.stringify(params) };
  try { return await contractPosting.run(scope, work); }
  finally { scope.active = false; }
}
/** Separate, single-use, exact zero-value wallet-wave message/receipt append; never grants monetary authority. */
export async function nonFinancialWalletWaveBlockAppend<T>(text: string, params: readonly unknown[], work: () => Promise<T>): Promise<T> {
  if (!isWalletWaveBlockAppend(text, params)) throw new MonetaryVerificationRequired();
  const scope = { active: true, used: false, params: JSON.stringify(params) };
  try { return await walletWavePosting.run(scope, work); }
  finally { scope.active = false; }
}
export async function verifiedPosting<T>(work: () => Promise<T>): Promise<T> {
  const scope = { active: true };
  try { return await posting.run(scope, work); }
  finally { scope.active = false; }
}

/** Runs `work` without the posting capability (for actions paired with a posting). */
export function outsideVerifiedPosting<T>(work: () => Promise<T>): Promise<T> {
  return posting.exit(work);
}

export class MonetaryVerificationRequired extends Error {
  readonly code = "MONETARY_VERIFICATION_REQUIRED";
  readonly status = 423;
  constructor() { super(MONETARY_VERIFICATION_NOTICE); }
}

// Bind a read to the identity displayed when it was requested. Shared cookies
// can change in another tab before this tab's auth context refreshes.
export const monetaryReceiptOwnerBoundary:RequestHandler=(req,res,next)=>{
  res.setHeader("Cache-Control","no-store");
  if(!req.user?.id || req.get("X-Monetary-Owner")!==req.user.id){
    res.status(409).json({code:"MONETARY_OWNER_CHANGED",error:"Account changed. Refresh your sign-in before reading receipts."});
    return;
  }
  next();
};

// All production callers, including timers and raw-pool users, cross this
// boundary. SQL is application-authored; this is NOT a SQL-injection sandbox.
export const MONETARY_TABLES = [
  "external_funding_sources", "external_payment_holds",
  "wallets", "transactions", "lightning_wallets", "lightning_transactions",
  "lightning_payment_queue", "sats_stakes", "wnsp_stakes", "rune_stakes",
  "rune_mints", "rune_swaps", "nxt_fb_swaps", "community_mints", "btc_deposits", "btc_inscription_queue",
  "wnusd_positions", "wnusd_transactions", "wsats_positions", "wsats_transactions",
  "spectral_bundles", "liquidity_pools", "lp_positions", "orbital_treasury",
  "airdrop_claims", "airdrop_campaigns", "p2p_purchase_holds",
  "p2p_purchases", "p2p_purchase_events", "p2p_orders", "p2p_tips", "p2p_order_events",
  "contract_wallets", "contract_executions", "spectral_contracts", "contract_state",
  "blockchain_blocks", "blockchain_tx_pool",
] as const;

export function assertMonetarySqlAllowed(text: string, params: readonly unknown[] = []): void {
  const build = buildPosting.getStore();
  if (build?.active && !build.used && build.params === JSON.stringify(params) && isWlsBuildBlockAppend(text, params)) {
    build.used = true; return;
  }
  const contract = contractPosting.getStore();
  if (contract?.active && !contract.used && contract.params === JSON.stringify(params) && isWlsContractBlockAppend(text, params)) {
    contract.used = true; return;
  }
  const file = filePosting.getStore();
  if (file?.active && !file.used && file.params === JSON.stringify(params) && isWlsFileBlockAppend(text, params)) {
    file.used = true; return;
  }
  const wave = walletWavePosting.getStore();
  if (wave?.active && !wave.used && wave.params === JSON.stringify(params) && isWalletWaveBlockAppend(text, params)) {
    wave.used = true; return;
  }
  // Strip comments only for inspection. Do not transform the submitted SQL.
  const sql = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ").replace(/"/g, "");
  // Zero-balance account provisioning and PIN protection are not value
  // transfers. Admit only these simple, known query shapes, not arbitrary SQL.
  const opening = /^\s*insert\s+into\s+(?:public\.)?(wallets|lightning_wallets)\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)([\s\S]*)$/i.exec(sql);
  if (opening && !/\b(update|insert|delete|merge|select|truncate)\b|;[\s\S]*\S/i.test(opening[4])) {
    const columns=opening[2].split(",").map(s=>s.trim().toLowerCase());
    const values=opening[3].split(",").map(s=>s.trim().toLowerCase());
    const money = new Set(["balance","locked_balance","sats_balance","total_deposited","total_withdrawn"]);
    if (columns.length===values.length && values.every(v=>/^(?:default|null|true|false|0|\$\d+)$/.test(v)) &&
      columns.every((column,i)=>!money.has(column) || values[i]==="default" || values[i]==="0" ||
        (/^\$\d+$/.test(values[i]) && /^(?:0|0\.0+)$/.test(String(params[Number(values[i].slice(1))-1]))))) return;
  }
  if (/^\s*update\s+(?:public\.)?wallets\s+set\s+(?:wallet_pin|pin_set)\s*=\s*(?:\$\d+|true|false)(?:\s*,\s*(?:wallet_pin|pin_set)\s*=\s*(?:\$\d+|true|false))*\s+where\s+[^;]+;?\s*$/i.test(sql)) return;
  if (!MONETARY_TABLES.some(name =>
    new RegExp(`\\b(?:insert\\s+into|update|delete\\s+from|truncate(?:\\s+table)?|merge\\s+into)\\s+(?:only\\s+)?(?:\\w+\\.)?${name}\\b`, "i").test(sql))) return;
  if (!posting.getStore()?.active) throw new MonetaryVerificationRequired();
}

/** Installs on one Pool instance. No global pg monkeypatch or database DDL. */
export function installMonetaryPoolBoundary(pool: any): void {
  const wrapped = Symbol("monetary-query");
  function guard(target: any) {
    if (target[wrapped]) return;
    target[wrapped] = true;
    const original = target.query;
    target.query = function (...args: any[]) {
      const text = typeof args[0] === "string" ? args[0] : args[0]?.text;
      // Match node-postgres Query precedence: explicit second-arg array overrides config.values
      // (Drizzle passes `{ text, rowMode: "array" }, params`).
      const params = Array.isArray(args[1])
        ? args[1]
        : (args[0] && typeof args[0] === "object" && Array.isArray(args[0].values) ? args[0].values : []);
      try {
        if (typeof text !== "string") throw new MonetaryVerificationRequired();
        assertMonetarySqlAllowed(text,params);
      } catch (error) {
        const callback = typeof args.at(-1) === "function" ? args.at(-1) : undefined;
        if (callback) { queueMicrotask(() => callback(error)); return; }
        return Promise.reject(error);
      }
      return Reflect.apply(original, this, args);
    };
  }
  guard(pool);
  const connect = pool.connect;
  pool.connect = function (...args: any[]) {
    const callback = args[0];
    if (typeof callback === "function") {
      return Reflect.apply(connect, this, [(error: unknown, client: any, release: any) => {
        if (client) guard(client);
        callback(error, client, release);
      }]);
    }
    return Promise.resolve(Reflect.apply(connect, this, args)).then((client: any) => { guard(client); return client; });
  };
}

export function isPausedMonetaryRequest(method: string, path: string): boolean {
  if (method === "OPTIONS") return false;
  if (method === "HEAD") method = "GET"; // Express automatically serves GET handlers for HEAD.
  // Internal issuance/conversion is not evidence of Bitcoin funding. The
  // shared sats balance cannot authorise new external reservations until
  // external spendable provenance is separately established.
  if (method === "POST" && /^\/api\/lightning\/verified-payments\/[a-f0-9-]{36}\/(?:submit|reconcile|include)\/?$/i.test(path)) return false;
  if (method === "GET") {
    return /^\/api\/lightning\/invoice\/(check|recheck-pending|[^/]+)\/?$/i.test(path) ||
      /^\/api\/(btc\/scan-stakes|.*(?:sync-balance|process-queue))\/?$/i.test(path);
  }
  if (method === "POST" && path === "/api/spectral-bundles/create") return false;
  // Only the new exact-approval adapter, never the old unverified handlers.
  if(method==="POST" && /^\/api\/verified-sats-staking\/?$/.test(path))return false;
  // These routes perform their own exact owner, snapshot and public-receipt
  // checks. No other internal-finance writer is implicitly enabled.
  if(method==="POST" && /^\/api\/internal-finance\/(?:quote|post|review)\/?$/i.test(path))return false;
  if(/^\/api\/internal-finance(?:\/|$)/i.test(path))return true;
  // Converted service-fee actions: each charges an exact sats fee through the
  // internal finance workflow (public receipt, block, .wlsproof) atomically with
  // the action, or charges nothing. Only these exact method/path pairs reopen.
  if (method === "POST" && /^\/api\/(?:files\/upload|keys|secure-documents)\/?$/i.test(path)) return false;
  // Paid secure-document read: reader -> creator 90% / public reserve 10%, posted
  // through the same internal finance workflow atomically with the access it grants.
  if (method === "POST" && /^\/api\/secure-documents\/[^/]+\/read\/?$/i.test(path)) return false;
  // Founder-approved 2026-12-02: video upload is a content action only. The
  // handler no longer credits NXT or charges a fee, so only this exact POST reopens.
  if (method === "POST" && /^\/api\/spectral-workspace\/video\/?$/i.test(path)) return false;
  // Founder-approved 2026-12-02: public/private access settings and the private
  // share list for an upload. Access changes only; no NXT, sats or fee.
  if (method === "PATCH" && /^\/api\/spectral-workspace\/video\/[^/]+\/visibility\/?$/i.test(path)) return false;
  if (method === "POST" && /^\/api\/spectral-workspace\/video\/[^/]+\/shares\/?$/i.test(path)) return false;
  if (method === "DELETE" && /^\/api\/spectral-workspace\/video\/[^/]+\/shares\/[^/]+\/?$/i.test(path)) return false;
  if (method==="DELETE" && /^\/api\/spectral-db\/[^/]+\/?$/i.test(path)) return true;
  if (/^\/api\/(?:files\/upload|secure-documents|spectral-db\/(?:store|store-file|audit-mine|audit-backfill)|transmit\/ordinal|spectral-workspace\/video|agent-bus\/send|dev\/message|swap\/|marketplace\/|admin\/(?:reconcile-ledger|watched-wallets|wnsp-io-address)|crowdfund\/zap-goal)/i.test(path)) return true;
  return /^\/api\/(?:lightning|wallet\/transfer|staking|rune(?:-swap)?|wnusd|wsats|lp|spectral-bundles|blockchain(?:-auditor)?|btc|btc-bridge|fractal|airdrop|nxt-fb|pipeline|campaign\/donate|community\/mint|governance\/proposals|keys$|contracts|app\/[^/]+\/run|admin\/(?:fix-ln-balance|.*correction|orders|founding-owner-gift)|dev\/(?:transfer|pay|mint|contract)|p2p\/(?:orders|tips|.*(?:purchase|buy|hold|release|refund|pay|accept)))/i.test(path);
}

/** The Wallet tab that replaces a closed legacy balance-changing route. */
export function walletWorkflowFor(path: string): { label: string; url: string } {
  const p = path.toLowerCase();
  if (/^\/api\/(?:lightning\/(?:stake|unstake)|staking|wnusd|wsats)/.test(p))
    return { label: "Wallet › Stake", url: "/lightning?tab=stake" };
  if (/^\/api\/(?:lightning\/swap|nxt-fb|rune|swap\/|pipeline|lp\/)/.test(p))
    return { label: "Wallet › Swap (Convert)", url: "/lightning?tab=swap" };
  if (/^\/api\/(?:lightning\/(?:invoice|sync|process)|btc|airdrop|community\/mint)/.test(p))
    return { label: "Wallet › Receive", url: "/lightning?tab=receive" };
  if (/^\/api\/lightning\/(?:withdraw|send-to-ln|pay)/.test(p))
    return { label: "Wallet › Transmit", url: "/lightning?tab=transmit" };
  return { label: "Wallet › Send P2P (internal transfer)", url: "/lightning?tab=send" };
}
export const WALLET_WORKFLOW_REFUSAL = "This older route changed balances directly and is closed. Use the Wallet workflow instead: every financial action there is quoted exactly, recorded publicly by wallet address in Explorer, and has a downloadable .wlsproof and block link. Nothing was changed.";

export const monetaryRequestBoundary: RequestHandler = (req, res, next) => {
  if (!isPausedMonetaryRequest(req.method, req.path)) return next();
  res.setHeader("Cache-Control", "no-store");
  res.status(423).json({ code: "MONETARY_VERIFICATION_REQUIRED", error: MONETARY_VERIFICATION_NOTICE,
    detailsUrl: "/blockchain", trust: MONETARY_TRUST_NOTICE,
    workflow: { ...walletWorkflowFor(req.path), notice: WALLET_WORKFLOW_REFUSAL } });
};
