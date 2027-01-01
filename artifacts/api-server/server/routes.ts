import path from "path";
import { privateBalanceResponse } from "./private-balance-response";
import { founderPostingOnly } from "./founder-posting";
import { registerNostrRelay } from "./nostr-relay-forwarder"; // routes:not-a-handler
import { automaticFinancialJobsAllowed } from "./financial-background-policy"; // routes:not-a-handler
import { sql } from "drizzle-orm";
import { trafficBrowserSignal } from "@shared/traffic-browser-signal"; // routes:not-a-handler
import { installLegacyWalletBoundaries, legacyWalletJob } from "./legacy-wallet-transaction"; // routes:not-a-handler
import { changeLegacySats, changeLegacyNxt } from "./legacy-sats"; // routes:not-a-handler
import { afterWalletCommit } from "./wallet-transaction-context"; // routes:not-a-handler
import { settleLegacyInvoice } from "./legacy-invoice-settlement"; // routes:not-a-handler
import { assertNewQueueInvoice, processLegacyLightningQueue, DefinitivePaymentFailure, PaymentOutcomeUnknown } from "./legacy-lightning-payments"; // routes:not-a-handler
import { spectralFetch, spectralJson } from "./spectral-service"; // routes:not-a-handler
import { contractAmount, contractTransaction, ContractSecurityError, createContractActionGuard } from "./contract-security"; // routes:not-a-handler
import { registerHardwareReviewHold } from "./hardware-review-hold"; // routes:not-a-handler
import { registerPublicLaneInviteRoutes } from "./public-lane-invites"; // routes:not-a-handler
import * as nostrService from "./nostr-service.js";
import * as tgNostrBridge from "./telegram-nostr-bridge";
import * as lpPools from "./lp-pools";
import * as campaignAgent from "./nxt-campaign-agent";
import crypto from "crypto";
import { bech32 as _bech32 } from "bech32";
import * as tinySecp from "tiny-secp256k1";
import { nip98 as _nip98, nip19 as _nip19, finalizeEvent as _nostrFinalize } from "nostr-tools";
import type { Express, NextFunction, Request, Response } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import multer from "multer";
import { storage } from "./storage"; // routes:not-a-handler
import { consumeNostrLoginEvent } from "./nostr-login-policy"; // routes:not-a-handler
import { checkNostrLinkProof } from "./nostr-link-proof"; // routes:not-a-handler
import { authenticate, optionalAuth, logoutSessionHandler } from "./auth";
import { registerDeviceSignInRoutes, removeAllDevices } from "./device-sign-in"; // routes:not-a-handler
import { deviceSignInStore } from "./device-sign-in-store"; // routes:not-a-handler
import { toPublicNetworkNode, isNetworkNodeOwner } from "./network-node-public"; // routes:not-a-handler
import { browserSocketToken } from "./browser-session-policy"; // routes:not-a-handler
import { SessionSockets, SocketPeers, boundedSocketLookup } from "./session-sockets"; // routes:not-a-handler
import { registerP2PFileRoutes } from "./p2p-file-routes"; // routes:not-a-handler
import { p2pRelayProviderFromEnvironment } from "./p2p-relay-credentials"; // routes:not-a-handler
import { registerP2PCommerceRoutes } from "./p2p-commerce-routes"; // routes:not-a-handler
import { registerWaveVaultRoutes } from "./wave-vault-routes"; // routes:not-a-handler
import { registerManualSocialRoutes } from "./manual-social-routes"; // routes:not-a-handler
import { ManualSocial } from "./manual-social-service"; // routes:not-a-handler
import { publicSpectralRecords, readableSpectralRecords, privateSpectralMetadata, ownedSpectralRecord } from "./spectral-record-privacy"; // routes:not-a-handler
import { canViewStream, watchPrivateStream } from "./p2p-stream-access"; // routes:not-a-handler
import { DirectoryCallInvitations } from "./directory-call-invitations"; // routes:not-a-handler
import { resolveWalletWave } from "./wnsp-address-resolution"; // routes:not-a-handler
import { registerCommunityElectionRoutes } from "./community-election-handler"; // routes:not-a-handler — registers its own authenticated routes
import { registerWalletWaveRoutes } from "./wallet-wave-handler"; // routes:not-a-handler — registers authenticated communications before /api/messages/:id
import { requireLockedMessage } from "./private-message-lock"; // routes:not-a-handler
import { publishedMessageKey } from "./wave-vault-service"; // routes:not-a-handler
import { isLockedMessage } from "@shared/locked-private-message"; // routes:not-a-handler
import { sendWalletWave, acknowledgeWalletWave } from "./wallet-wave-service"; // routes:not-a-handler
import { resolveWnspRegistry, walletWaveForUser } from "./wnsp-address-resolution"; // routes:not-a-handler
import { blockFounderPasswordAccess, founderBtcLoginHandler, developmentFounderPasswordLogin } from "./founder-access";
import { isFounderAccount } from "./founder-access"; // routes:not-a-handler
import { logAction } from "./auth"; // routes:not-a-handler
import {
  loginSchema, registerSchema, spectralEncodeSchema, transferSchema,
  friendRequestSchema, friendActionSchema, sendMessageSchema, initiateCallSchema,
  createStreamSchema, updateStreamSettingsSchema,
} from "@shared/schema";
import { z } from "zod";
import { deriveChannel, calcFee, hasAuthority, getBand, resolveAuthorityBand, LIVE_BURNS, LIVE_FEES, applyGovernanceParam, checkC0001, checkC0002, checkC0005, IHR_FLOOR_NXT, NON_DOMINANCE_PCT, GENESIS_EXECUTION_ADDRESS } from "./physics"; // routes:not-a-handler
import { getEtchStatus } from "./wnsp-btc-rune-etcher"; // routes:not-a-handler
import { isValidMainnetBtcAddress } from "./btc-address-validate"; // routes:not-a-handler
import { latticeSign, latticeVerify, documentMessage, getPublicKey as latticeGetPublicKey } from "./lattice-identity"; // routes:not-a-handler
import { SUPPORTED_LANGS, type SupportedLang } from "./lang-transpiler"; // routes:not-a-handler
import { convertSource, ConversionInputError } from "./source-conversion"; // routes:not-a-handler
import { UnsupportedExecutionError } from "@shared/vm-security"; // routes:not-a-handler
import { ledgerEvent } from "./spectral-ledger"; // routes:not-a-handler
import { monetaryRequestBoundary, monetaryReceiptOwnerBoundary } from "./monetary-policy"; // routes:not-a-handler
import { ownedMonetaryReceipts } from "./monetary-verification"; // routes:not-a-handler
import { registerExplorerRoutes } from "./explorer"; // routes:not-a-handler
import { registerInternalFinance, createInternalFinance } from "./internal-finance"; // routes:not-a-handler
import { PUBLIC_RESERVE_ADDRESS, PUBLIC_RESERVE_USER_ID, paidReadSplit } from "@shared/internal-finance"; // routes:not-a-handler
import { registerChainReceipts } from "./chain-receipts"; // routes:not-a-handler
import { registerWlsBuildRoutes } from "./wls-build-routes"; // routes:not-a-handler
import { registerWlsBuilderAppsRoutes } from "./wls-builder-apps"; // routes:not-a-handler
import { registerCoordinatorRoutes, requireCoordinatorOperator, isCoordinatorOperator, publicAgentStatus, publicBusStatus } from "./coordinator-routes"; // routes:not-a-handler
import { createCoordinatorStore, type Queryable } from "./coordinator-jobs"; // routes:not-a-handler
import { proofIntegrityEvents, proofChecksFor } from "./coordinator-proof-integrity-agents"; // routes:not-a-handler
import { registerWlsMirrorDirectoryRoutes } from "./wls-mirror-directory"; // routes:not-a-handler
import { registerWlsDocumentProofsRoutes } from "./wls-document-proofs"; // routes:not-a-handler
import { registerContractSignatureRoutes } from "./wls-contract-signatures"; // routes:not-a-handler
import { registerWaveAgreementRoutes } from "./wave-agreements"; // routes:not-a-handler
import { registerAgentPromptRoutes } from "./agent-prompts"; // routes:not-a-handler
import { wakeAgent } from "./agreement-delivery-agents"; // routes:not-a-handler
import { registerWlsChannelLabRoute } from "./wls-channel-lab-route"; // routes:not-a-handler
import { PrivateVaultBlobStore } from "./wave-vault-storage"; // routes:not-a-handler
import { createSpectralVideoUpload, videoUploadFailure, parseByteRange, type StoredSpectralVideo } from "./spectral-video-upload"; // routes:not-a-handler
import { readableVideos, parseVideoVisibility, canOfferP2PSend, MAX_VIDEO_SHARES } from "./spectral-video-access"; // routes:not-a-handler
import { registerPublicBroadcastRoutes } from "./public-broadcasts"; // routes:not-a-handler
import { verifiedLightningService } from "./verified-lightning"; // routes:not-a-handler
import { createVerifiedBlinkProvider } from "./verified-lightning-provider"; // routes:not-a-handler
import { MONETARY_VERIFICATION_NOTICE, MONETARY_TRUST_NOTICE } from "@shared/monetary-verification"; // routes:not-a-handler
import { executeOwnerGift, getOwnerRegister, OwnerGiftError } from "./founding-owner-service"; // routes:not-a-handler

// WebSocket clients mapped by userId
import { registerPrivateTrustRoutes } from "./private-trust-handler"; // routes:not-a-handler — private authenticated trust workspace
import { founderWalletLockHandlers, HELD_WALLET_USERNAME, isUserOutgoingLocked, assertUserOutgoingAllowed } from "./founder-wallet-lock"; // routes:not-a-handler
import { createSpectralBundleHandler } from "./spectral-bundle-create-handler"; // routes:not-a-handler
import { registerServiceFeeQuote, serviceFeeSats, withServiceFee, API_KEY_FEE_SATS, documentReadSats, paidReadReference, withPaidRead } from "./service-fees"; // routes:not-a-handler
import { createNodeBeaconHandler } from "./network-node-beacon";
const connectedClients = new SocketPeers<{ ws: WebSocket }>();

// ── Withdrawal limits ─────────────────────────────────────────────────────────
const WITHDRAWAL_EXEMPT_USERS = new Set(["nexus", "leps"]);
const WITHDRAWAL_MAX_PER_TX   = 250_000;  // 250k sats per single withdrawal (~$150)
const WITHDRAWAL_MAX_DAILY    = 500_000;  // 500k sats per 24-hour rolling window (~$300)

async function checkWithdrawalLimits(userId: string, username: string, amountSats: number): Promise<string | null> {
  if (WITHDRAWAL_EXEMPT_USERS.has(username.toLowerCase())) return null;
  if (amountSats > WITHDRAWAL_MAX_PER_TX)
    return `Single withdrawal limit is ${WITHDRAWAL_MAX_PER_TX.toLocaleString()} sats (≈ $${Math.round(WITHDRAWAL_MAX_PER_TX * 0.0006)}). Please withdraw in smaller amounts.`;
  const { db } = await import("./db");
  const { lightningTransactions } = await import("@shared/schema");
  const { sql: _S, and: _and, eq: _eq, gte: _gte, inArray: _in } = await import("drizzle-orm");
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db.select({ total: _S<string>`COALESCE(SUM(amount_sats), 0)` })
    .from(lightningTransactions)
    .where(_and(
      _eq(lightningTransactions.userId, userId),
      _eq(lightningTransactions.type, "withdrawal"),
      _gte(lightningTransactions.createdAt, since),
      _in(lightningTransactions.status, ["completed", "pending", "queued"])
    ));
  const dailyUsed = Number(rows[0]?.total ?? 0);
  const remaining = Math.max(0, WITHDRAWAL_MAX_DAILY - dailyUsed);
  if (dailyUsed + amountSats > WITHDRAWAL_MAX_DAILY)
    return `Daily withdrawal limit is ${WITHDRAWAL_MAX_DAILY.toLocaleString()} sats. Used today: ${dailyUsed.toLocaleString()} sats. Remaining: ${remaining.toLocaleString()} sats.`;
  return null;
}

// ── Amendment rate limit ──────────────────────────────────────────────────────
import { checkAmendmentRateLimit, AMENDMENT_MAX_PER_DAY } from "./amendment-rate-limit.js"; // routes:not-a-handler
import { amendmentHandler } from "./amendment-handler.js";
import { requireSafetyPermit, safetyStatus, SafetyUnavailable } from "./safety/gateway"; // routes:not-a-handler

// ── Constitutional block counts ──────────────────────────────────────────────
import { BLOCKED_ENTITIES, REPLIT_AI_USER_ID } from "./genesis_user"; // routes:not-a-handler
import { BLOCKED_REFERRER_DOMAINS } from "./traffic-logger"; // routes:not-a-handler

// ── Swap limits & circuit breaker ────────────────────────────────────────────
// Speculators will notice the fixed rate (1 NXT = 1,000 sats). When BTC pumps
// they buy cheap NXT externally and swap for sats here, draining the Lightning
// pool. These guards stop that before it becomes a problem.
const SWAP_EXEMPT_USERS         = new Set<string>(); // Founder decision 29 Nov 2026: no exempt accounts
const SWAP_MAX_PER_TX_SATS      = 500_000;   // 500k sats max per single swap
const SWAP_USER_DAILY_SATS      = 1_000_000; // 1M sats per user per 24h (either direction)
const SWAP_GLOBAL_CIRCUIT_SATS  = 8_000_000; // 8M sats total NXT→sats outflow per 24h
const SWAP_ALERT_THRESHOLD_SATS = 300_000;   // alert founder on any swap ≥ 300k sats
const SWAP_VELOCITY_WINDOW_MS   = 10 * 60_000; // 10-minute velocity window
const SWAP_VELOCITY_MAX         = 5;           // max 5 swaps per user per 10 min

async function checkSwapLimits(
  userId: string,
  username: string,
  amountSats: number,
  direction: "to_nxt" | "to_sats"
): Promise<string | null> {
  if (SWAP_EXEMPT_USERS.has(username.toLowerCase())) return null;

  // 1. Per-tx cap
  if (amountSats > SWAP_MAX_PER_TX_SATS)
    return `Single swap limit is ${SWAP_MAX_PER_TX_SATS.toLocaleString()} sats. Split into smaller amounts.`;

  const { db } = await import("./db");
  const { lightningTransactions } = await import("@shared/schema");
  const { sql: _S, and: _a, eq: _eq, gte: _gte, inArray: _in } = await import("drizzle-orm");

  const since24h  = new Date(Date.now() - 86_400_000);
  const since10m  = new Date(Date.now() - SWAP_VELOCITY_WINDOW_MS);
  const bothTypes = ["swap_to_nxt", "swap_to_sats"];

  // 2. Velocity — max 5 swaps (either direction) in 10 minutes
  const [velRow] = await db.select({ cnt: _S<number>`COUNT(*)::int` })
    .from(lightningTransactions)
    .where(_a(_eq(lightningTransactions.userId, userId), _gte(lightningTransactions.createdAt, since10m), _in(lightningTransactions.type, bothTypes)));
  if (Number(velRow?.cnt ?? 0) >= SWAP_VELOCITY_MAX)
    return `Too many swaps. Maximum ${SWAP_VELOCITY_MAX} swaps per 10 minutes. Please wait.`;

  // 3. Per-user daily cap (both directions combined)
  const [userRow] = await db.select({ total: _S<string>`COALESCE(SUM(amount_sats), 0)` })
    .from(lightningTransactions)
    .where(_a(_eq(lightningTransactions.userId, userId), _gte(lightningTransactions.createdAt, since24h), _in(lightningTransactions.type, bothTypes)));
  const userUsed = Number(userRow?.total ?? 0);
  if (userUsed + amountSats > SWAP_USER_DAILY_SATS) {
    const rem = Math.max(0, SWAP_USER_DAILY_SATS - userUsed);
    return `Daily swap limit is ${SWAP_USER_DAILY_SATS.toLocaleString()} sats. Used: ${userUsed.toLocaleString()} sats. Remaining: ${rem.toLocaleString()} sats.`;
  }

  // 4. Global circuit breaker — total NXT→sats outflow in 24h
  if (direction === "to_sats") {
    const [globalRow] = await db.select({ total: _S<string>`COALESCE(SUM(amount_sats), 0)` })
      .from(lightningTransactions)
      .where(_a(_gte(lightningTransactions.createdAt, since24h), _eq(lightningTransactions.type, "swap_to_sats")));
    const globalUsed = Number(globalRow?.total ?? 0);
    if (globalUsed + amountSats > SWAP_GLOBAL_CIRCUIT_SATS) {
      // Fire immediate Telegram alert and block
      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `🚨 SWAP CIRCUIT BREAKER TRIGGERED\n\nGlobal NXT→sats outflow hit ${(globalUsed + amountSats).toLocaleString()} sats in 24h (cap: ${SWAP_GLOBAL_CIRCUIT_SATS.toLocaleString()}).\n\nUser: ${username}\nAttempted: ${amountSats.toLocaleString()} sats\n\nSwap paused until window resets.`
        );
      } catch (_) { /* never block on alert failure */ }
      return `Global daily swap limit reached. NXT→sats swaps paused until the 24-hour window resets. Contact support if urgent.`;
    }
  }

  return null;
}

async function fireLargeSwapAlert(username: string, amountSats: number, direction: string): Promise<void> {
  if (amountSats < SWAP_ALERT_THRESHOLD_SATS) return;
  try {
    const { sendAdminAlert } = await import("./telegram-bot");
    await sendAdminAlert(
      `⚡ Large Swap — NexusOS\n\nUser:      ${username}\nDirection: ${direction}\nAmount:    ${amountSats.toLocaleString()} sats (≈ ${(amountSats / 100_000_000 * 65_000).toFixed(2)} USD)\nTime:      ${new Date().toISOString()}`
    );
  } catch (_) { /* never block on alert failure */ }
}

// Call signaling message types
interface SignalingMessage {
  type: "offer" | "answer" | "ice-candidate" | "call-initiate" | "call-accept" | "call-reject" | "call-end" | "call-busy";
  callId?: string;
  targetUserId?: string;
  payload?: any;
  /** Short lane check from the sender, relayed unchanged; receivers verify it. */
  laneTag?: string;
}

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 100;
const AUTH_RATE_LIMIT_MAX = 10;
const KEY_AUTH_RATE_LIMIT_MAX = 5;
const WALLET_RATE_LIMIT_MAX = 30;

function timingSafeCompare(a: string, b: string): boolean {
  try {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) {
      crypto.timingSafeEqual(aBuf, aBuf);
      return false;
    }
    return crypto.timingSafeEqual(aBuf, bBuf);
  } catch { return false; }
}

async function checkRateLimit(req: Request, res: Response, endpoint: string, maxRequests: number): Promise<boolean> {
  const identifier = req.user?.id || req.ip || "anonymous";
  const allowed = await storage.checkRateLimit(identifier, endpoint, maxRequests, RATE_LIMIT_WINDOW_MS);
  
  if (!allowed) {
    await logAction(req, "rate_limit_exceeded", "api", endpoint, {}, "failed", "Rate limit exceeded");
    res.status(429).json({ error: "Rate limit exceeded", retryAfter: 60 });
    return false;
  }
  
  await storage.incrementRateLimit(identifier, endpoint, RATE_LIMIT_WINDOW_MS);
  return true;
}

function validateRequest<T>(schema: z.ZodSchema<T>) {
  return (req: Request, res: Response, next: () => void) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          error: "Validation failed",
          details: error.issues.map(e => ({
            field: e.path.join("."),
            message: e.message,
          })),
        });
      }
      return res.status(400).json({ error: "Invalid request body" });
    }
  };
}

async function secureProxyToSpectralAPI(req: Request, res: Response, endpoint: string, transform?: (data: unknown) => unknown) {
  try {
    const identifier = req.user?.id || req.ip || "anonymous";
    const allowed = await storage.checkRateLimit(identifier, endpoint, RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS);
    
    if (!allowed) {
      await logAction(req, "rate_limit_exceeded", "spectral_api", endpoint, {}, "failed", "Rate limit exceeded");
      return res.status(429).json({ error: "Rate limit exceeded", retryAfter: 60 });
    }
    
    await storage.incrementRateLimit(identifier, endpoint, RATE_LIMIT_WINDOW_MS);

    const qs = new URLSearchParams(req.query as Record<string, string>).toString();
    const url = `${endpoint}${qs ? `?${qs}` : ""}`;
    const options: RequestInit = {
      method: req.method,
      headers: {
        "Content-Type": "application/json",
      },
    };

    if (req.method === "POST" && req.body) {
      options.body = JSON.stringify(req.body);
    }

    const response = await spectralJson(url, options);
    
    await logAction(req, "spectral_api_call", "spectral_api", endpoint, {
      status: response.status,
    });
    
    res.status(response.status).json(transform && response.status < 300 ? transform(response.data) : response.data);
  } catch {
    console.error(JSON.stringify({ event: "spectral_request_error", requestId: res.locals.requestId }));
    await logAction(req, "spectral_api_error", "spectral_api", endpoint, {}, "failed", "Spectral API request failed");
    res.status(500).json({ error: "Spectral API unavailable" });
  }
}

const spectralVideoStore = new PrivateVaultBlobStore("spectral-videos");
const videoUpload = createSpectralVideoUpload(spectralVideoStore);

// ── Live mempool cache (shared across all routes) ────────────────────────────
const _mpCache: { data: any; at: number } = { data: null, at: 0 };
async function _fetchLiveMempool() {
  if (Date.now() - _mpCache.at < 60_000 && _mpCache.data) return _mpCache.data;
  try {
    const sig = AbortSignal.timeout(7_000);
    const [fRes, mRes] = await Promise.allSettled([
      fetch("https://mempool.space/api/v1/fees/recommended", { signal: sig }),
      fetch("https://mempool.space/api/mempool", { signal: sig }),
    ]);
    const fees = fRes.status === "fulfilled" && fRes.value.ok ? await fRes.value.json() : null;
    const mp   = mRes.status === "fulfilled" && mRes.value.ok ? await mRes.value.json() : null;
    const fast    = fees?.fastestFee ?? 50;
    const medium  = fees?.halfHourFee ?? 20;
    const slow    = fees?.hourFee ?? 8;
    const economy = fees?.economyFee ?? 3;
    const lvl = medium >= 100 ? "extreme" : medium >= 30 ? "high" : medium >= 8 ? "medium" : "low";
    const yieldBoost = medium >= 100 ? 1.25 : medium >= 30 ? 1.15 : medium >= 8 ? 1.05 : 1.0;
    const d = {
      fast, medium, slow, economy,
      congestionLevel: lvl,
      yieldBoost,
      pendingTxs: mp?.count ?? null,
      pendingMb: mp ? +(mp.vsize / 1_000_000).toFixed(2) : null,
      confirmEta: { fast: 10, medium: 30, slow: 60, economy: 180 },
      fetchedAt: new Date().toISOString(),
    };
    _mpCache.data = d; _mpCache.at = Date.now();
    return d;
  } catch { return _mpCache.data; }
}

// ── Telegram fee-alert subscriber registry (in-memory, keyed by chat_id) ────
const _feeAlertSubs = new Set<string>();
let _lastFeeAlertSentAt = 0; // epoch ms — 1-hour cooldown
let _prevFeesWereLow = false;

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Must precede every route registrar, including commerce and contract paths.
  app.use(monetaryRequestBoundary);
  registerExplorerRoutes(app, async () => (await import("./db")).pool, authenticate);
  registerInternalFinance(app, async () => (await import("./db")).pool, authenticate);
  registerChainReceipts(app, async () => (await import("./db")).pool, authenticate);
  registerServiceFeeQuote(app, authenticate);
  registerWlsChannelLabRoute(app);
  const disposeBuilds = registerWlsBuildRoutes(app, async () => (await import("./db")).pool, authenticate,
    new PrivateVaultBlobStore("wls-build-assets"), undefined, { ...proofIntegrityEvents, proofChecks: proofChecksFor });
  httpServer.once("close",disposeBuilds);
  registerWlsBuilderAppsRoutes(app, async () => (await import("./db")).pool, authenticate);
  registerCoordinatorRoutes(app, {
    getStore: async () => createCoordinatorStore((await import("./db")).pool as unknown as Queryable),
    authenticate, optionalAuth,
    audit: async (req, action, jobId) => { await logAction(req, action, "coordinator_job", jobId); },
  });
  registerWlsMirrorDirectoryRoutes(app, async () => (await import("./db")).pool, authenticate);
  registerWlsDocumentProofsRoutes(app, async () => (await import("./db")).pool, authenticate);
  registerPublicBroadcastRoutes(app);
  // Contract signing: authenticated, fail-closed ML-DSA-65 signature with a zero-value block and owner-only .wlsproof.
  const loadContractSigner = async (userId: string) => {
    const { pool } = await import("./db");
    const row = (await pool.query("SELECT id,spectral_nm FROM users WHERE id=$1", [userId])).rows[0];
    return row ? { id: row.id, spectralNm: row.spectral_nm === null ? null : Number(row.spectral_nm) } : null;
  };
  registerContractSignatureRoutes(app, async () => (await import("./db")).pool, authenticate, loadContractSigner);
  // Wave Agreements: participant-only drafting and version-bound signing through the same contract-signing flow. No fees.
  registerWaveAgreementRoutes(app, async () => (await import("./db")).pool, authenticate, { loadSigner: loadContractSigner,
    agentQueued: () => wakeAgent("agreement_agent") });
  // Agreement Agent prompts: the signed-in person's own, references only.
  registerAgentPromptRoutes(app, async () => (await import("./db")).pool, authenticate);
  registerDeviceSignInRoutes(app, { store: deviceSignInStore, authenticate, limit: checkRateLimit,
    getUser: id => storage.getUser(id),
    createSession: (userId, req) => storage.createSession(userId, req.ip, req.headers["user-agent"]),
    deleteSession: id => storage.deleteSession(id) });
  app.get("/api/monetary-verification/status", (_req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.json({version:1,enabledOperations:["spectral_bundle_collateral","existing_lightning_obligation_recovery","sats_stake","sats_extend","sats_claim","sats_unstake",
      "internal_address_transfer","internal_founding_rate_swap","reviewed_historical_claim","original_ratio_wnusd_mint","original_ratio_wnusd_redeem"],notice:MONETARY_VERIFICATION_NOTICE,
      trust:MONETARY_TRUST_NOTICE,externalSettlementEnabled:false,externalSettlementProviders:[],
      existingProviderObligations:["blink"],existingPaymentRecoveryEnabled:true});
  });
  app.post("/api/verified-sats-staking",authenticate,async(req,res)=>{
    const {db}=await import("./db");
    const {createVerifiedStakingHandler}=await import("./verified-sats-staking");
    return createVerifiedStakingHandler(db)(req,res);
  });
  app.get("/api/verified-sats-staking",authenticate,monetaryReceiptOwnerBoundary,async(req,res)=>{
    try{
      const {db}=await import("./db");
      const {ownedStakingOffers}=await import("./verified-sats-staking");
      const result=await db.transaction(async tx=>{
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
        return ownedStakingOffers(tx,req.user!.id);
      });
      res.json(result);
    }catch{res.status(503).json({error:"Staking review evidence unavailable"});}
  });
  app.get("/api/monetary-verification/receipts", authenticate, monetaryReceiptOwnerBoundary, async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    try {
      const {db}=await import("./db");
      // One repeatable snapshot prevents source/chain read races.
      const receipts=await db.transaction(async tx => {
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
        return ownedMonetaryReceipts(tx,req.user!.id);
      });
      res.json({receipts});
    } catch {
      res.status(503).json({error:"Verification evidence unavailable; no verified status can be asserted."});
    }
  });
  app.get("/api/monetary-verification/receipts/:id",authenticate,monetaryReceiptOwnerBoundary,async(req,res)=>{
    res.setHeader("Cache-Control","no-store");
    if(!/^[a-f0-9-]{36}$/i.test(req.params.id))return res.status(404).json({error:"Receipt not found"});
    try{
      const {db}=await import("./db");
      const receipts=await db.transaction(async tx=>{
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
        return ownedMonetaryReceipts(tx,req.user!.id,req.params.id);
      });
      if(receipts.length!==1)return res.status(404).json({error:"Receipt not found"});
      res.json({receipt:receipts[0]});
    }catch{res.status(503).json({error:"Verification evidence unavailable"});}
  });
  const socketSessions = new SessionSockets(ids => storage.getActiveSocketSessions(ids));
  httpServer.once("close", () => socketSessions.dispose());
  registerP2PFileRoutes(app, httpServer, socketSessions);
  registerNostrRelay(app, httpServer, {
    owner: () => nostrService.getPubkeyHex(),
    authoriseHost: async (ws, req) => {
      const token = browserSocketToken(req);
      const session = token ? await boundedSocketLookup(() => storage.getSessionByToken(token)) : undefined;
      if (!session || (await storage.getUser(session.userId))?.role !== "admin") return false;
      return socketSessions.attach(ws, session);
    },
    stillHost: ws => socketSessions.authorize(ws),
  });
  registerP2PCommerceRoutes(app);
  const resolveDirectoryCallTarget = async (address: string) => {
    const { pool } = await import("./db");
    return resolveWalletWave(pool, address);
  };
  app.post("/api/streams/:streamId/call-invitation", authenticate, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = z.object({ address: z.string().trim().min(1).max(600) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Select a recipient from the directory." });
    try {
      const ownerId = req.user!.id, streamId = req.params.streamId;
      if (!await storage.checkRateLimit(ownerId, "directory_call_invite", 10, 60_000)) {
        return res.status(429).json({ error: "Wait before sending another call invitation." });
      }
      const stream = await storage.getStream(streamId);
      if (!stream || stream.broadcasterId !== ownerId || stream.isPublic || stream.status !== "live") {
        return res.status(404).json({ error: "Start your private broadcast before inviting someone to call." });
      }
      const target = await resolveDirectoryCallTarget(parsed.data.address);
      if (target.userId === ownerId || !await canViewStream(stream, target.userId)) {
        return res.status(409).json({ error: "This recipient does not have access to the private room." });
      }
      const host = streamClients.get(streamId)?.get(ownerId);
      if (!host?.isBroadcaster || !await socketSessions.authorize(host.ws) ||
          streamClients.get(streamId)?.get(ownerId)?.ws !== host.ws) {
        return res.status(409).json({ error: "The private room is not connected yet. Try inviting again." });
      }
      if (privateCalls.has(streamId)) return res.status(409).json({ error: "End the current private call first." });
      const invitation = directoryCalls.issue({ streamId, ownerId, guestId: target.userId, caller: req.user!.username, hostSocket: host.ws });
      if (!invitation) return res.status(409).json({ error: "A call invitation is already pending or the inbox is busy." });
      for (const [id, peer] of connectedClients.all()) {
        if (id === target.userId) socketSessions.send(peer.ws, JSON.stringify({ type: "private_call_inbox_changed" }), host.ws);
      }
      return res.json({ id: invitation.id, expiresAt: invitation.expiresAt });
    } catch {
      return res.status(503).json({ error: "The private call invitation could not be sent. Retry from the same room." });
    }
  });
  app.get("/api/call-invitations", authenticate, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const guestId = req.user!.id;
      const visible = await Promise.all(directoryCalls.forGuest(guestId).map(async invitation => {
        const stream = await storage.getStream(invitation.streamId);
        const host = streamClients.get(invitation.streamId)?.get(invitation.ownerId);
        if (!stream || stream.isPublic || stream.status !== "live" || stream.broadcasterId !== invitation.ownerId ||
            !host?.isBroadcaster || host.ws !== invitation.hostSocket || !await canViewStream(stream, guestId) ||
            !await socketSessions.authorize(host.ws) ||
            directoryCalls.get(stream.id) !== invitation) return null;
        return { id: invitation.id, caller: invitation.caller, streamId: invitation.streamId, expiresAt: invitation.expiresAt };
      }));
      return res.json({ invitations: visible.filter(Boolean) });
    } catch {
      return res.status(503).json({ error: "Call invitations could not be checked." });
    }
  });
  app.delete("/api/streams/:streamId/call-invitation/:invitationId", authenticate, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const invitation = directoryCalls.get(req.params.streamId);
    const id = req.user!.id;
    if (invitation?.id === req.params.invitationId && (invitation.ownerId === id || invitation.guestId === id)) {
      directoryCalls.remove(invitation.streamId, invitation.id);
      const host = streamClients.get(invitation.streamId)?.get(invitation.ownerId);
      if (host?.isBroadcaster && host.ws === invitation.hostSocket) socketSessions.send(host.ws, JSON.stringify({
        type: "private-call-invitation-cleared", invitationId: invitation.id,
      }));
    }
    return res.sendStatus(204);
  });
  // End private-call HTTP routes.
  // Lets invited viewers be alerted anywhere on the site. Only rooms whose host is
  // connected now are listed, so a room left marked live does not alert anyone.
  // Private call rooms are left out: they have their own call alert.
  app.get("/api/stream-invitations", authenticate, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const guestId = req.user!.id;
      const { pool } = await import("./db");
      const { rows } = await pool.query(
        `SELECT s.id, u.username FROM p2p_stream_guests g
           JOIN streams s ON s.id = g.stream_id JOIN users u ON u.id = s.broadcaster_id
          WHERE g.user_id = $1 AND s.status = 'live' AND NOT s.is_public AND s.title <> 'Private call'`,
        [guestId],
      );
      return res.json({ streams: rows.filter(row => {
        const peers = streamClients.get(row.id);
        return !!peers && !peers.get(guestId) && peers.values().some(peer => peer.isBroadcaster);
      }).map(row => ({ streamId: row.id, host: row.username })) });
    } catch {
      return res.status(503).json({ error: "Stream invitations could not be checked." });
    }
  });
  const {vault: socialDraftVault}=registerWaveVaultRoutes(app);
  registerManualSocialRoutes(app,new ManualSocial(socialDraftVault.pool,socialDraftVault));
  registerHardwareReviewHold(app);

  // Public, read-only deployment status. An amendment receipt never enables this gateway.
  app.get("/api/safety/status", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await safetyStatus());
  });

  // ── Block sensitive path probes (git, env, config scanners) ───────────────
  const BLOCKED_PATH_PATTERNS = [
    /^\/\.git/i,
    /^\/\.env/i,
    /^\/\.htaccess/i,
    /^\/\.ssh/i,
    /^\/\.aws/i,
    /^\/\.config/i,
    /^\/\.DS_Store/i,
    // WordPress scanner family
    /^\/wp-login\.php/i,
    /^\/wp-admin/i,
    /^\/wp-json/i,
    /^\/wp-content/i,
    /^\/wp-includes/i,
    /^\/wordpress/i,
    // PHP probes
    /^\/xmlrpc\.php/i,
    /^\/config\.php/i,
    /^\/phpinfo\.php/i,
    /^\/php-fpm/i,
    /\.php$/i,
    // Server info probes
    /^\/server-status/i,
    /^\/server-info/i,
    /^\/_profiler/i,
    /^\/actuator/i,
    /^\/cgi-bin/i,
    // Cloud credential probes
    /^\/\.aws/i,
    /^\/metadata\/v1/i,
    /^\/latest\/meta-data/i,
  ];
  app.use((req, res, next) => {
    if (BLOCKED_PATH_PATTERNS.some(p => p.test(req.path))) {
      return void res.status(404).end();
    }
    next();
  });

  // --------------------------------------------
  // WEBSOCKET SIGNALING FOR VIDEO/VOICE CALLS
  // --------------------------------------------
  
  const wss = new WebSocketServer({ noServer: true });
  wss.on("error", (err) => console.error("[WSS signaling] error:", err.message));

  wss.on("connection", async (ws, req) => {
    try {
    const token = browserSocketToken(req);
    
    if (!token) {
      ws.close(1008, "Authentication required");
      return;
    }
    
    const session = await boundedSocketLookup(() => storage.getSessionByToken(token));
    if (!session) {
      ws.close(1008, "Invalid token");
      return;
    }
    if (!await socketSessions.attach(ws, session)) return;
    
    const userId = session.userId;
    connectedClients.set(userId, { ws });
    console.log("Participant connected to signaling");
    
    ws.on("message", async (data) => {
      try {
        if (!await socketSessions.authorize(ws)) return;
        const message: SignalingMessage = JSON.parse(data.toString());
        // A valid session is not permission to signal or mutate arbitrary calls.
        // Bind every frame to the stored participants, counterpart and lifecycle.
        if (typeof message.callId !== "string") return;
        const storedCall = await storage.getCall(message.callId);
        if (!storedCall || !["ringing", "active"].includes(storedCall.status)) return;
        const isCaller = storedCall.callerId === userId;
        const isReceiver = storedCall.receiverId === userId;
        if (!isCaller && !isReceiver) return;
        const counterpart = isCaller ? storedCall.receiverId : storedCall.callerId;
        if (message.targetUserId !== counterpart) return;
        if (["call-accept", "call-reject", "call-busy"].includes(message.type) && !isReceiver) return;
        if (message.type === "offer" && !isCaller || message.type === "answer" && !isReceiver) return;
        if (!await socketSessions.authorize(ws)) return;
        const targetWs = message.targetUserId ? connectedClients.get(message.targetUserId)?.ws : null;
        
        switch (message.type) {
          case "offer":
          case "answer":
          case "ice-candidate":
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              socketSessions.send(targetWs, JSON.stringify({
                type: message.type,
                callId: message.callId,
                fromUserId: userId,
                payload: message.payload, laneTag: message.laneTag,
              }), ws);
            }
            break;
            
          case "call-accept":
            if (message.callId) {
              await storage.updateCallStatus(message.callId, "active", new Date());
            }
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              socketSessions.send(targetWs, JSON.stringify({
                type: "call-accept",
                callId: message.callId,
                fromUserId: userId,
              }), ws);
            }
            break;
            
          case "call-reject":
            if (message.callId) {
              await storage.updateCallStatus(message.callId, "declined");
            }
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              socketSessions.send(targetWs, JSON.stringify({
                type: "call-reject",
                callId: message.callId,
                fromUserId: userId,
              }), ws);
            }
            break;
            
          case "call-end":
            if (message.callId) {
              const call = await storage.getCall(message.callId);
              if (call && call.startedAt) {
                const duration = Math.floor((Date.now() - new Date(call.startedAt).getTime()) / 1000);
                await storage.updateCallStatus(message.callId, "ended", undefined, new Date(), duration);
              } else if (call) {
                await storage.updateCallStatus(message.callId, "missed");
              }
            }
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              socketSessions.send(targetWs, JSON.stringify({
                type: "call-end",
                callId: message.callId,
                fromUserId: userId,
              }), ws);
            }
            break;
            
          case "call-busy":
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              socketSessions.send(targetWs, JSON.stringify({
                type: "call-busy",
                callId: message.callId,
                fromUserId: userId,
              }), ws);
            }
            break;
        }
      } catch (error) {
        console.error("Call signaling message unavailable");
      }
    });
    
    ws.on("close", () => {
      connectedClients.remove(userId, ws);
      console.log("Participant disconnected from signaling");
    });
    ws.once("session-ended", () => connectedClients.remove(userId, ws));
    
    ws.on("error", (error) => {
      console.error(`WebSocket error for user ${userId}:`, error);
      connectedClients.remove(userId, ws);
    });
    } catch {
      ws.close(1011, "Session unavailable");
    }
  });

  // --------------------------------------------
  // WEBSOCKET SIGNALING FOR LIVE STREAMING
  // --------------------------------------------
  
  // Stream clients: Map<streamId, Map<viewerId, { ws: WebSocket, isBroadcaster: boolean }>>
  type StreamPeers = SocketPeers<{ ws: WebSocket; isBroadcaster: boolean; registration: Promise<unknown> }>;
  const streamClients = new Map<string, StreamPeers>();
  const directoryCalls = new DirectoryCallInvitations();
  // Calls are bound to exact sockets, not user-wide fanout (including other tabs).
  const privateCalls = new Map<string, {
    id: string; owner: WebSocket; guest: WebSocket; guestId: string;
    joined: Map<WebSocket, "audio" | "video">; timeout?: ReturnType<typeof setTimeout>;
  }>();
  let nextPrivateCall = 0;
  const beginPrivateCall = (streamId: string, owner: WebSocket, guest: WebSocket, guestId: string) => {
    if (privateCalls.has(streamId) || owner.readyState !== WebSocket.OPEN || guest.readyState !== WebSocket.OPEN) return false;
    const call: NonNullable<ReturnType<typeof privateCalls.get>> = {
      id: `${streamId}:${++nextPrivateCall}`, owner, guest, guestId, joined: new Map(),
    };
    privateCalls.set(streamId, call);
    for (const peer of [owner, guest]) socketSessions.send(peer, JSON.stringify({
      type: "private-call-invited", callId: call.id,
    }), owner);
    call.timeout = setTimeout(() => {
      if (privateCalls.get(streamId) === call && call.joined.size < 2) endPrivateCall(streamId);
    }, 120_000);
    call.timeout.unref();
    return true;
  };
  const endPrivateCall = (streamId: string) => {
    const call = privateCalls.get(streamId);
    if (!call) return;
    privateCalls.delete(streamId);
    clearTimeout(call.timeout);
    for (const peer of [call.owner, call.guest]) {
      socketSessions.send(peer, JSON.stringify({ type: "private-call-ended", callId: call.id }));
    }
  };
  const sendCallRoster = async (streamId: string, peers: StreamPeers) => {
    const stream = await storage.getStream(streamId);
    if (!stream || stream.isPublic || stream.status !== "live") return;
    const viewers = await Promise.all(peers.entries().filter(([id, p]) => !p.isBroadcaster && id !== stream.broadcasterId)
      .map(async ([id]) => ({ id, username: (await storage.getUser(id))?.username ?? id })));
    for (const [, peer] of peers.entries()) if (peer.isBroadcaster) {
      socketSessions.send(peer.ws, JSON.stringify({ type: "private-call-roster", viewers }));
    }
  };
  
  interface StreamSignalingMessage {
    type: "join-stream" | "leave-stream" | "broadcaster-ready" | "offer" | "answer" |
      "ice-candidate" | "stream-settings-update" | "stream-ended" | "viewer-count" |
      "private-call-invite" | "private-call-claim" | "private-call-join" | "private-call-decline" | "private-call-leave" |
      "private-call-offer" | "private-call-answer" | "private-call-ice";
    callId?: string;
    streamId: string;
    targetViewerId?: string;
    invitationId?: string;
    payload?: any;
    laneTag?: string;
  }
  
  const handleViewerLeave = async (streamId: string, userId: string, streamViewers: StreamPeers, socket: WebSocket) => {
    if (!streamViewers.remove(userId, socket)) return;
    await storage.removeStreamViewer(streamId, userId);
    
    Array.from(streamViewers.entries()).forEach(([viewerId, client]) => {
      if (client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
        socketSessions.send(client.ws, JSON.stringify({
          type: "viewer-left",
          viewerId: userId,
          viewerCount: Array.from(streamViewers.values()).filter(c => !c.isBroadcaster).length,
        }));
      }
    });
    console.log("Viewer left stream");
  };
  
  const handleBroadcasterDisconnect = (streamId: string, userId: string, streamViewers: StreamPeers, socket: WebSocket) => {
    if (!streamViewers.remove(userId, socket)) return;
    
    streamViewers.all().forEach(([viewerId, client]) => {
      if (!client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
        socketSessions.send(client.ws, JSON.stringify({
          type: "stream-ended",
          streamId,
          reason: "broadcaster-disconnected",
        }), undefined, true);
      }
    });
    if (streamClients.get(streamId) === streamViewers) streamClients.delete(streamId);
    console.log("Broadcaster disconnected from stream");
  };
  
  // One provider per server so credentials are cached per account.
  const broadcastRelay = p2pRelayProviderFromEnvironment();
  const streamingWss = new WebSocketServer({ noServer: true });
  streamingWss.on("error", (err) => console.error("[WSS streaming] error:", err.message));

  // A single upgrade dispatcher avoids competing ws servers rejecting each
  // other's paths; unrelated upgrades (including Socket.IO) are left alone.
  httpServer.on("upgrade", (req, socket, head) => {
    let path: string;
    try { path = new URL(req.url ?? "", "http://socket.invalid").pathname; }
    catch { return; }
    const target = path === "/ws/signaling" ? wss : path === "/ws/streaming" ? streamingWss : undefined;
    if (target) target.handleUpgrade(req, socket, head, ws => target.emit("connection", ws, req));
  });
  httpServer.once("close", () => { wss.close(); streamingWss.close(); });

  streamingWss.on("connection", async (ws, req) => {
    try {
    const url = new URL(req.url || "", `http://${req.headers.host}`);
    const token = browserSocketToken(req);
    const streamId = url.searchParams.get("streamId");
    const role = url.searchParams.get("role"); // "broadcaster" or "viewer"
    
    if (!token || !streamId) {
      ws.close(1008, "Authentication and stream ID required");
      return;
    }
    
    const session = await boundedSocketLookup(() => storage.getSessionByToken(token));
    if (!session) {
      ws.close(1008, "Invalid token");
      return;
    }
    if (!await socketSessions.attach(ws, session)) return;
    
    const userId = session.userId;
    const isBroadcaster = role === "broadcaster";
    
    // Verify stream exists
    const stream = await storage.getStream(streamId);
    if (!await socketSessions.authorize(ws)) return;
    if (!stream || !await canViewStream(stream, userId)) {
      ws.close(1008, "Stream not found");
      return;
    }
    
    // Broadcaster must own the stream
    if (isBroadcaster && stream.broadcasterId !== userId) {
      ws.close(1008, "Not authorized to broadcast this stream");
      return;
    }
    if (!await socketSessions.authorize(ws)) return;
    watchPrivateStream(ws, stream, userId);
    
    // Initialize stream clients map if needed
    if (!streamClients.has(streamId)) {
      streamClients.set(streamId, new SocketPeers());
    }
    
    const streamViewers = streamClients.get(streamId)!;
    // Share the per-user registration across tabs. The final disconnect must
    // await even an earlier tab's pending insert before marking that user left.
    const viewerRegistration = streamViewers.get(userId)?.registration ??
      (isBroadcaster ? Promise.resolve() : storage.addStreamViewer(streamId, userId));
    streamViewers.set(userId, { ws, isBroadcaster, registration: viewerRegistration });
    
    console.log(`Stream participant joined as ${isBroadcaster ? "broadcaster" : "viewer"}`);
    
    ws.on("message", async (data) => {
      try {
        if (!await socketSessions.authorize(ws)) return;
        const message: StreamSignalingMessage = JSON.parse(data.toString());
        if (message.type.startsWith("private-call-")) {
          const current = await storage.getStream(streamId);
          if (!current || current.isPublic || current.status !== "live" ||
              current.broadcasterId !== stream.broadcasterId) {
            endPrivateCall(streamId); return;
          }
          if (!await canViewStream(current, userId) || !await socketSessions.authorize(ws)) return;
          if (message.type === "private-call-claim") {
            const invitation = directoryCalls.get(streamId);
            const host = streamViewers.get(current.broadcasterId);
            if (isBroadcaster || !invitation || invitation.id !== message.invitationId ||
                invitation.guestId !== userId || invitation.ownerId !== current.broadcasterId ||
                !host?.isBroadcaster || host.ws !== invitation.hostSocket || privateCalls.has(streamId) || !await socketSessions.authorize(host.ws) ||
                !await socketSessions.authorize(ws) || directoryCalls.get(streamId) !== invitation ||
                streamViewers.get(current.broadcasterId)?.ws !== host.ws || privateCalls.has(streamId)) {
              socketSessions.send(ws, JSON.stringify({ type: "private-call-claim-unavailable" }));
              return;
            }
            if (beginPrivateCall(streamId, host.ws, ws, userId)) directoryCalls.remove(streamId, invitation.id);
            return;
          }
          if (message.type === "private-call-invite") {
            if (!isBroadcaster || privateCalls.has(streamId) || directoryCalls.get(streamId) || !message.targetViewerId || message.targetViewerId === userId) return;
            const guest = streamViewers.get(message.targetViewerId);
            if (!guest || guest.isBroadcaster || !await canViewStream(current, message.targetViewerId)) return;
            if (!await socketSessions.authorize(guest.ws) || !await socketSessions.authorize(ws)) return;
            // Recheck after asynchronous authorization so concurrent invites cannot replace a call.
            if (directoryCalls.get(streamId)) return;
            beginPrivateCall(streamId, ws, guest.ws, message.targetViewerId);
            return;
          }
          const call = privateCalls.get(streamId);
          if (!call || message.callId !== call.id || (ws !== call.owner && ws !== call.guest)) return;
          if (!await canViewStream(current, call.guestId) ||
              !await socketSessions.authorize(call.owner) || !await socketSessions.authorize(call.guest)) {
            endPrivateCall(streamId); return;
          }
          if (privateCalls.get(streamId) !== call) return;
          if (message.type === "private-call-leave" || message.type === "private-call-decline") {
            endPrivateCall(streamId); return;
          }
          if (message.type === "private-call-join") {
            const mode = message.payload?.mode;
            if (mode !== "audio" && mode !== "video") return;
            if (call.joined.has(ws)) return;
            call.joined.set(ws, mode);
            if (call.joined.size === 2) {
              clearTimeout(call.timeout);
              for (const peer of [call.owner, call.guest]) {
                socketSessions.send(peer, JSON.stringify({
                  type: "private-call-ready", callId: call.id,
                  payload: { remoteMode: call.joined.get(peer === call.owner ? call.guest : call.owner) },
                }), ws);
              }
            }
            return;
          }
          if (call.joined.size !== 2) return;
          if (!["private-call-offer", "private-call-answer", "private-call-ice"].includes(message.type)) return;
          if (message.type === "private-call-offer" && ws !== call.owner) return;
          if (message.type === "private-call-answer" && ws !== call.guest) return;
          socketSessions.send(ws === call.owner ? call.guest : call.owner, JSON.stringify({
            type: message.type, callId: call.id, payload: message.payload, laneTag: message.laneTag,
          }), ws);
          return;
        }
        
        switch (message.type) {
          case "broadcaster-ready":
            if (!isBroadcaster) break;
            // Notify all viewers that broadcaster is ready
            Array.from(streamViewers.entries()).forEach(([viewerId, client]) => {
              if (!client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
                socketSessions.send(client.ws, JSON.stringify({
                  type: "broadcaster-ready",
                  streamId,
                  broadcasterId: userId,
                }), ws);
              }
            });
            break;
            
          case "offer":
            // Broadcaster sends offer to specific viewer
            if (isBroadcaster && message.targetViewerId) {
              const viewer = streamViewers.get(message.targetViewerId);
              if (viewer && viewer.ws.readyState === WebSocket.OPEN) {
                socketSessions.send(viewer.ws, JSON.stringify({
                  type: "offer",
                  streamId,
                  fromUserId: userId,
                  payload: message.payload, laneTag: message.laneTag,
                }), ws);
              }
            }
            break;
            
          case "answer":
            // Viewer sends answer back to broadcaster
            if (!isBroadcaster) {
              Array.from(streamViewers.entries()).forEach(([viewerId, client]) => {
                if (client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
                  socketSessions.send(client.ws, JSON.stringify({
                    type: "answer",
                    streamId,
                    fromUserId: userId,
                    payload: message.payload, laneTag: message.laneTag,
                  }), ws);
                }
              });
            }
            break;
            
          case "ice-candidate":
            if (isBroadcaster && message.targetViewerId) {
              // Broadcaster sends ICE to specific viewer
              const viewer = streamViewers.get(message.targetViewerId);
              if (viewer && viewer.ws.readyState === WebSocket.OPEN) {
                socketSessions.send(viewer.ws, JSON.stringify({
                  type: "ice-candidate",
                  streamId,
                  fromUserId: userId,
                  payload: message.payload, laneTag: message.laneTag,
                }), ws);
              }
            } else if (!isBroadcaster) {
              // Viewer sends ICE to broadcaster
              Array.from(streamViewers.entries()).forEach(([viewerId, client]) => {
                if (client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
                  socketSessions.send(client.ws, JSON.stringify({
                    type: "ice-candidate",
                    streamId,
                    fromUserId: userId,
                    payload: message.payload, laneTag: message.laneTag,
                  }), ws);
                }
              });
            }
            break;
            
          case "stream-settings-update":
            // Broadcaster updates stream settings
            if (isBroadcaster) {
              Array.from(streamViewers.entries()).forEach(([viewerId, client]) => {
                if (!client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
                  socketSessions.send(client.ws, JSON.stringify({
                    type: "stream-settings-update",
                    streamId,
                    payload: message.payload, laneTag: message.laneTag,
                  }), ws);
                }
              });
            }
            break;
            
          case "stream-ended":
            // Broadcaster ends stream
            if (isBroadcaster) {
              endPrivateCall(streamId);
              streamViewers.all().forEach(([viewerId, client]) => {
                if (!client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
                  socketSessions.send(client.ws, JSON.stringify({
                    type: "stream-ended",
                    streamId,
                  }), ws, true);
                }
              });
              streamClients.delete(streamId);
            }
            break;
            
          case "leave-stream":
            // Viewer explicitly leaves stream
            if (!isBroadcaster) {
              await handleViewerLeave(streamId, userId, streamViewers, ws);
              ws.close(1000, "Left stream");
            }
            break;
        }
      } catch (error) {
        console.error("Stream WebSocket message error:", error);
      }
    });
    
    let cleaned = false;
    const cleanupStream = async () => {
      if (cleaned) return;
      cleaned = true;
      const call = privateCalls.get(streamId);
      if (call && (call.owner === ws || call.guest === ws)) endPrivateCall(streamId);
      const invitation = directoryCalls.get(streamId);
      if (invitation?.hostSocket === ws) directoryCalls.remove(streamId, invitation.id);
      try {
      // An expiry during an in-flight join must remove the eventual DB row,
      // rather than delete first and let that join recreate a stale viewer.
      await viewerRegistration.catch(() => undefined);
      // Check if user was already removed (e.g., by leave-stream message)
      if (!streamViewers.has(userId)) {
        console.log("Stream participant already left");
        if (streamViewers.size === 0) {
          if (streamClients.get(streamId) === streamViewers) streamClients.delete(streamId);
        }
        return;
      }
      
      if (!isBroadcaster) {
        // Use centralized viewer leave handler
        await handleViewerLeave(streamId, userId, streamViewers, ws);
      void sendCallRoster(streamId, streamViewers).catch(() => undefined);
      } else {
        // Use centralized broadcaster disconnect handler
        handleBroadcasterDisconnect(streamId, userId, streamViewers, ws);
      }
      
      // Clean up empty stream
      if (streamViewers.size === 0) {
        if (streamClients.get(streamId) === streamViewers) streamClients.delete(streamId);
      }
      } catch {
        console.error("Stream connection cleanup failed");
      }
    };
    ws.on("close", () => { void cleanupStream(); });
    ws.once("session-ended", () => { void cleanupStream(); });
    
    ws.on("error", (error) => {
      console.error(`Stream WebSocket error for user ${userId}:`, error);
      void cleanupStream();
    });

    await viewerRegistration;
    if (!await socketSessions.authorize(ws)) return;
    if (!stream.isPublic && stream.status === "live") {
      socketSessions.send(ws, JSON.stringify({ type: "private-call-available" }));
      const privateCallRelay = p2pRelayProviderFromEnvironment();
      if (privateCallRelay) {
        void privateCallRelay(userId).then(relay => {
          if (relay && ws.readyState === WebSocket.OPEN) {
            socketSessions.send(ws, JSON.stringify({
              type: "private-call-relay",
              iceServers: relay.iceServers,
              expiresAt: relay.expiresAt,
            }));
          }
        }).catch(() => undefined);
      }
    }
    // Public and private broadcast video: send the relay fallback before either
    // side is told to negotiate. Browsers still try a direct path first.
    if (broadcastRelay && stream.status !== "ended") {
      const relay = await broadcastRelay(userId).catch(() => undefined);
      if (ws.readyState !== WebSocket.OPEN || !await socketSessions.authorize(ws)) return;
      if (relay) socketSessions.send(ws, JSON.stringify({
        type: "broadcast-relay", iceServers: relay.iceServers, expiresAt: relay.expiresAt,
      }));
    }
    void sendCallRoster(streamId, streamViewers).catch(() => undefined);
    if (!isBroadcaster) {
      for (const [, client] of streamViewers.entries()) {
        if (client.isBroadcaster) socketSessions.send(client.ws, JSON.stringify({
          type: "viewer-joined", viewerId: userId,
          viewerCount: streamViewers.values().filter(c => !c.isBroadcaster).length,
        }), ws);
      }
    } else {
      // A receiver can already be waiting when capture/owner signaling starts.
      // Bootstrap after authentication/listener registration, not from an
      // onopen "ready" frame that can arrive while DB authorization is pending.
      for (const [viewerId, client] of streamViewers.entries()) {
        if (!client.isBroadcaster && client.ws.readyState === WebSocket.OPEN) {
          socketSessions.send(ws, JSON.stringify({
            type: "viewer-joined", viewerId,
            viewerCount: streamViewers.values().filter(c => !c.isBroadcaster).length,
          }), client.ws);
        }
      }
    }
    socketSessions.send(ws, JSON.stringify({
      type: "viewer-count", streamId,
      count: streamViewers.values().filter(c => !c.isBroadcaster).length,
    }));
    } catch {
      ws.close(1011, "Session unavailable");
    }
  });

  // --------------------------------------------
  // AUTHENTICATION ROUTES
  // --------------------------------------------
  
  // ── Nostr-native login / auto-register ────────────────────────────────────
  // Flow: frontend calls window.nostr.signEvent (NIP-07), sends the signed
  // event here. We verify the sig, find or create a user by pubkey, and
  // return a session cookie — same as a normal login.
  app.post("/api/auth/nostr", async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/auth/nostr", AUTH_RATE_LIMIT_MAX)) return;
      const { signedEvent } = req.body;
      if (!signedEvent) return res.status(400).json({ error: "signedEvent required" });

      const { verifyEvent, nip19 } = await import("nostr-tools");
      const valid = verifyEvent(signedEvent);
      if (!valid) return res.status(401).json({ error: "Invalid Nostr signature" });

      const refusal = consumeNostrLoginEvent(signedEvent);
      if (refusal) return res.status(401).json({ error: refusal });

      const pubkeyHex: string = signedEvent.pubkey;
      const npub = nip19.npubEncode(pubkeyHex);

      const { db: _db } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { or, eq: eqN } = await import("drizzle-orm");

      // Find existing user by nostrPubkey or nostrNpub
      let [user] = await _db.select().from(usersT)
        .where(or(eqN(usersT.nostrPubkey, pubkeyHex), eqN(usersT.nostrNpub, npub)))
        .limit(1);

      if (!user) {
        // Auto-register — derive username from pubkey prefix
        const bcrypt = await import("bcrypt");
        const base   = `nostr_${pubkeyHex.slice(0, 8)}`;
        let username = base;
        let suffix   = 0;
        while (true) {
          const [taken] = await _db.select({ id: usersT.id }).from(usersT)
            .where(eqN(usersT.username, username)).limit(1);
          if (!taken) break;
          suffix++;
          username = `${base}_${suffix}`;
        }
        const passwordHash = await bcrypt.default.hash(
          crypto.randomUUID(),
          10
        );
        const [created] = await _db.insert(usersT).values({
          username,
          passwordHash,
          nostrPubkey:  pubkeyHex,
          nostrNpub:    npub,
          isVerified:   true,
          role:         "user",
        }).returning();
        user = created;

        // Wallet
        await storage.createWallet(user.id);

        // Spectral channel from pubkey hash
        try {
          const sum  = pubkeyHex.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
          const wdm  = sum % 256 || 1;
          const oam  = sum % 50  || 1;
          const pol  = sum % 2 === 0 ? "H" : "V";
          const nm   = parseFloat((380 + (wdm / 256) * 400).toFixed(4));
          const band = nm < 450 ? "VIOLET" : nm < 495 ? "BLUE" : nm < 520 ? "CYAN"
                     : nm < 565 ? "GREEN" : nm < 590 ? "YELLOW" : nm < 625 ? "ORANGE" : "RED";
          await storage.updateUserSpectral(user.id, { wdm, oam, pol, nm, band });
        } catch { /* non-blocking */ }

        // WNSP canonical identity
        try {
          const { db: _db2 } = await import("./db");
          const { wnspRegistry: _wr } = await import("@shared/schema");
          const sum2  = pubkeyHex.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
          const wdm2  = sum2 % 256 || 1;
          const oam2  = sum2 % 50  || 1;
          const pol2  = sum2 % 2 === 0 ? "H" : "V";
          const nm2   = parseFloat((380 + (wdm2 / 256) * 400).toFixed(4));
          const band2 = nm2 < 450 ? "VIOLET" : nm2 < 495 ? "BLUE" : nm2 < 520 ? "CYAN"
                      : nm2 < 565 ? "GREEN" : nm2 < 590 ? "YELLOW" : nm2 < 625 ? "ORANGE" : "RED";
          const psi   = `Ψ(${wdm2},${oam2},${pol2})`;
          const uri   = `wnsp://${psi}/${username}`;
          await _db2.insert(_wr).values({
            wnspUri: uri, psiChannel: psi, wdm: wdm2, oam: oam2,
            polarisation: pol2, wavelengthNm: String(nm2), band: band2,
            label: username, ceInput: username, resourceType: "user", resourceId: user.id,
            httpUrl: `/profile/${username}`, description: `Nostr identity — ${npub.slice(0, 20)}…`,
            registeredBy: user.id, isPublic: true, isCanonical: true,
          }).onConflictDoNothing();
        } catch { /* non-blocking */ }

        console.log(`[NostrAuth] New user created — ${username.slice(0,3)}*** · ${npub.slice(0, 20)}…`);
      } else {
        if (isFounderAccount(user)) {
          return res.status(403).json({ error: "The founder account uses BTC-secret sign-in only." });
        }
        // Backfill pubkey if missing
        if (!user.nostrPubkey) {
          await _db.update(usersT).set({ nostrPubkey: pubkeyHex }).where(eqN(usersT.id, user.id));
        }
        console.log(`[NostrAuth] Existing user — ${user.username.slice(0,3)}*** · ${npub.slice(0, 20)}…`);
      }

      const session = await storage.createSession(user.id, req.ip, req.headers["user-agent"]);
      await storage.updateUserLastLogin(user.id);

      res.cookie("auth_token", session.token, {
        httpOnly: true,
        sameSite: "lax",
        maxAge:   365 * 24 * 60 * 60 * 1000,
        path:     "/",
        secure:   process.env.NODE_ENV === "production",
      });

      const wallet = await storage.getWallet(user.id);
      res.json({
        message: user.createdAt && (Date.now() - new Date(user.createdAt).getTime() < 5000)
          ? "Welcome to NexusOS! Your spectral wallet has been created."
          : `Welcome back, ${user.username}!`,
        user: { id: user.id, username: user.username, role: user.role, nostrNpub: npub },
        wallet: wallet ? { address: wallet.address, balance: wallet.balance } : null,
        expiresAt:  session.expiresAt,
      });
    } catch (e: any) {
      console.error("[NostrAuth] error:", e.message);
      res.status(500).json({ error: "Nostr sign-in failed" });
    }
  });

  app.post("/api/auth/register", validateRequest(registerSchema), async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/auth/register", AUTH_RATE_LIMIT_MAX)) return;
      
      const { username, password, email, phoneNumber, btcAddress } = req.body;
      
      const existingUser = await storage.getUserByUsername(username);
      if (existingUser) {
        await logAction(req, "register_failed", "auth", undefined, { username }, "failed", "Username already exists");
        return res.status(409).json({ error: "Username already exists" });
      }
      if (await storage.isAddressNameTaken(username)) {
        await logAction(req, "register_failed", "auth", undefined, { username }, "failed", "Username too similar");
        return res.status(409).json({ error: "That username is too similar to an existing one" });
      }

      if (email) {
        const existingEmail = await storage.getUserByEmail(email);
        if (existingEmail) {
          return res.status(409).json({ error: "Email already registered" });
        }
      }

      // BTC receiving address is optional at registration, but if the user
      // supplies one it must be a real, checksum-valid mainnet address — we
      // never silently drop a bad address, we reject so they can fix it.
      if (btcAddress && !isValidMainnetBtcAddress(btcAddress)) {
        return res.status(400).json({ error: "That Bitcoin address doesn't look valid. Double-check it or leave it blank — you can add it later." });
      }

      const user = await storage.createUser(username, password, email, phoneNumber, btcAddress || undefined);
      const session = await storage.createSession(user.id, req.ip, req.headers["user-agent"]);

      // ── Assign deterministic spectral channel + Stage B lattice pubkey ──
      let _regLatticePubKey: string | null = null;
      try {
        const ch = deriveChannel(username);
        await storage.updateUserSpectral(user.id, { wdm: ch.wdm, oam: ch.oam, pol: ch.pol, nm: ch.nm, band: ch.band });
        // Stage B: derive and immediately store the channel's lattice public key
        const { getPublicKey: _gp } = await import("./lattice-identity");
        _regLatticePubKey = _gp(user.id, ch.nm);
        await storage.updateUserLatticeKey(user.id, _regLatticePubKey);
      } catch (_e) { /* non-blocking */ }

      await logAction(req, "user_registered", "auth", user.id, { username, btcAddressSet: !!btcAddress });

      // ── Auto-register canonical wnsp:// identity on signup ─────────────
      try {
        const { db: _db2 } = await import("./db");
        const { wnspRegistry: _wr2 } = await import("@shared/schema");
        const enc2 = (() => {
          const codes = username.toUpperCase().split("").map((c: string) => c.charCodeAt(0)).filter((c: number) => c >= 32 && c <= 126);
          const sum   = codes.reduce((a: number, b: number) => a + b, 0);
          const avg   = sum / (codes.length || 1);
          const nm    = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(4));
          const wdm   = Math.floor((nm - 380) / 4) + 1;
          const oam   = sum % 100;
          const pol   = codes.length % 2 === 0 ? "H" : "V";
          const band  = nm < 450 ? "VIOLET" : nm < 495 ? "BLUE" : nm < 520 ? "CYAN" : nm < 565 ? "GREEN" : nm < 590 ? "YELLOW" : nm < 625 ? "ORANGE" : "RED";
          const slug  = username.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
          return { nm, wdm, oam, pol, band, psi: `Ψ(${wdm},${oam},${pol})`, uri: `wnsp://Ψ(${wdm},${oam},${pol})/${slug}` };
        })();
        await _db2.insert(_wr2).values({
          wnspUri: enc2.uri, psiChannel: enc2.psi, wdm: enc2.wdm, oam: enc2.oam,
          polarisation: enc2.pol, wavelengthNm: String(enc2.nm), band: enc2.band,
          label: username, ceInput: username, resourceType: "user", resourceId: user.id,
          httpUrl: `/profile/${username}`, description: `Canonical spectral identity for ${username}`,
          registeredBy: user.id, isPublic: true, isCanonical: true,
          latticePubKey: _regLatticePubKey ?? undefined,
        }).onConflictDoNothing();
      } catch (_e) { /* non-blocking — identity can be registered later */ }

      const wallet = await storage.getWallet(user.id);

      res.cookie("auth_token", session.token, {
        httpOnly: true,
        sameSite: "lax",
        maxAge: 365 * 24 * 60 * 60 * 1000,
        path: "/",
        secure: process.env.NODE_ENV === "production",
      });

      res.status(201).json({
        message: "Registration successful",
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
        },
        wallet: wallet ? {
          address: wallet.address,
          balance: wallet.balance,
        } : null,
        expiresAt: session.expiresAt,
      });
    } catch (error: any) {
      console.error("Registration error:", error);
      await logAction(req, "register_error", "auth", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Registration failed" });
    }
  });

  app.post("/api/auth/login", validateRequest(loginSchema), async (req, res, next) => {
    if (!await checkRateLimit(req, res, "/api/auth/login", AUTH_RATE_LIMIT_MAX)) return;
    next();
  }, developmentFounderPasswordLogin, blockFounderPasswordAccess, async (req, res) => {
    try {
      const { username, password } = req.body;
      
      const user = await storage.getUserByUsername(username);
      if (!user) {
        await logAction(req, "login_failed", "auth", undefined, { username }, "failed", "User not found");
        return res.status(401).json({ error: "Invalid credentials" });
      }

      if (!user.isActive) {
        await logAction(req, "login_failed", "auth", user.id, {}, "failed", "Account inactive");
        return res.status(401).json({ error: "Account is inactive" });
      }

      const isValid = await storage.verifyPassword(user, password);
      if (!isValid) {
        await logAction(req, "login_failed", "auth", user.id, {}, "failed", "Invalid password");
        return res.status(401).json({ error: "Invalid credentials" });
      }

      await storage.updateUserLastLogin(user.id);
      // Repair accounts created before the zero-balance wallet fix: provision their
      // zero-balance wallet, spectral channel, and canonical wnsp:// identity on sign-in
      // so P2P connections work immediately without lifting the financial hold.
      let wallet = await storage.getWallet(user.id);
      if (!wallet) {
        try { wallet = await storage.createWallet(user.id); } catch (_e) { /* non-blocking */ }
      }
      let _loginLatticePubKey: string | null = user.latticePubKey ?? null;
      if (!user.spectralNm) {
        try {
          const ch = deriveChannel(user.username);
          await storage.updateUserSpectral(user.id, { wdm: ch.wdm, oam: ch.oam, pol: ch.pol, nm: ch.nm, band: ch.band });
          const { getPublicKey: _gpBackfill } = await import("./lattice-identity");
          _loginLatticePubKey = _gpBackfill(user.id, ch.nm);
          await storage.updateUserLatticeKey(user.id, _loginLatticePubKey);
        } catch (_e) { /* non-blocking */ }
      } else if (!user.latticePubKey) {
        // Stage B backfill: ensure channel lattice pubkey is stored on every login
        try {
          const { getPublicKey: _gpLogin } = await import("./lattice-identity");
          _loginLatticePubKey = _gpLogin(user.id, user.spectralNm!);
          await storage.updateUserLatticeKey(user.id, _loginLatticePubKey);
        } catch (_e) { /* non-blocking */ }
      }
      // Ensure canonical wnsp:// identity exists even if spectralNm was already populated
      try {
        const { db: _dbBackfill } = await import("./db");
        const { wnspRegistry: _wrBackfill } = await import("@shared/schema");
        const { eq: _eqBackfill, and: _andBackfill } = await import("drizzle-orm");
        const existingWave = await _dbBackfill.select({ id: _wrBackfill.id }).from(_wrBackfill)
          .where(_andBackfill(_eqBackfill(_wrBackfill.registeredBy, user.id), _eqBackfill(_wrBackfill.resourceType, "user")))
          .limit(1);
        if (!existingWave.length) {
          const codes = user.username.toUpperCase().split("").map((c: string) => c.charCodeAt(0)).filter((c: number) => c >= 32 && c <= 126);
          const sum = codes.reduce((a: number, b: number) => a + b, 0);
          const avg = sum / (codes.length || 1);
          const nm = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(4));
          const wdm = Math.floor((nm - 380) / 4) + 1;
          const oam = sum % 100;
          const pol = codes.length % 2 === 0 ? "H" : "V";
          const band = nm < 450 ? "VIOLET" : nm < 495 ? "BLUE" : nm < 520 ? "CYAN" : nm < 565 ? "GREEN" : nm < 590 ? "YELLOW" : nm < 625 ? "ORANGE" : "RED";
          const slug = user.username.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
          const psi = `Ψ(${wdm},${oam},${pol})`;
          await _dbBackfill.insert(_wrBackfill).values({
            wnspUri: `wnsp://${psi}/${slug}`, psiChannel: psi, wdm, oam,
            polarisation: pol, wavelengthNm: String(nm), band,
            label: user.username, ceInput: user.username, resourceType: "user", resourceId: user.id,
            httpUrl: `/profile/${user.username}`, description: `Canonical spectral identity for ${user.username}`,
            registeredBy: user.id, isPublic: true, isCanonical: true,
            latticePubKey: _loginLatticePubKey ?? undefined,
          }).onConflictDoNothing();
        }
      } catch (_e) { /* non-blocking */ }
      const session = await storage.createSession(user.id, req.ip, req.headers["user-agent"]);
      
      await logAction(req, "user_login", "auth", user.id);

      res.cookie("auth_token", session.token, {
        httpOnly: true,
        sameSite: "lax",
        maxAge: 365 * 24 * 60 * 60 * 1000,
        path: "/",
        secure: process.env.NODE_ENV === "production",
      });

      res.json({
        message: "Login successful",
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
        },
        wallet: wallet ? {
          address: wallet.address,
          balance: wallet.balance,
        } : null,
        expiresAt: session.expiresAt,
      });
    } catch (error: any) {
      console.error("Login error:", error);
      await logAction(req, "login_error", "auth", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Login failed" });
    }
  });

  app.post("/api/auth/wif-login", async (req: Request, res: Response, next) => {
    if (!await checkRateLimit(req, res, "/api/auth/wif-login", KEY_AUTH_RATE_LIMIT_MAX)) return;
    next();
  }, founderBtcLoginHandler);

  app.post("/api/auth/nsec-login", (_req: Request, res: Response) => {
    res.status(403).json({ error: "Founder Nostr-key login is retired. Use BTC-secret sign-in." });
  });

  app.post("/api/auth/recover", blockFounderPasswordAccess, async (req: Request, res: Response) => {
    try {
      if (!await checkRateLimit(req, res, "/api/auth/recover", KEY_AUTH_RATE_LIMIT_MAX)) return;
      const { username, newPassword, recoveryKey } = req.body;
      if (!username || !newPassword || !recoveryKey)
        return res.status(400).json({ error: "username, newPassword, and recoveryKey required" });
      if (newPassword.length < 8)
        return res.status(400).json({ error: "Password must be at least 8 characters" });

      const wif = process.env.BTC_INSCRIPTION_WALLET_WIF ?? "";
      if (!wif || !timingSafeCompare(recoveryKey.trim(), wif.trim()))
        return res.status(401).json({ error: "Invalid recovery key" });

      const user = await storage.getUserByUsername(username);
      if (!user) return res.status(404).json({ error: "User not found" });

      const bcrypt = await import("bcrypt");
      const hash = await bcrypt.hash(newPassword, 12);
      const { db } = await import("./db");
      const { users } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(users).set({ passwordHash: hash }).where(eq(users.id, user.id));
      // A new password also removes every QR-approved device.
      await removeAllDevices(user.id, await deviceSignInStore(), id => storage.deleteSession(id));

      await logAction(req, "password_recovered", "auth", user.id, {}, "success", "Recovery via wallet key");
      res.json({ ok: true, message: "Password updated — you can now log in" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Admin: reset any user's password ─────────────────────────────────────
  app.post("/api/admin/reset-password", authenticate, async (req: Request, res: Response) => {
    try {
      if (req.user?.role !== "admin")
        return res.status(403).json({ error: "Admin access required" });
      const { targetUsername, newPassword } = req.body ?? {};
      if (!targetUsername || !newPassword)
        return res.status(400).json({ error: "targetUsername and newPassword required" });
      if (newPassword.length < 8)
        return res.status(400).json({ error: "Password must be at least 8 characters" });
      const target = await storage.getUserByUsername(targetUsername);
      if (!target) return res.status(404).json({ error: `User "${targetUsername}" not found` });
      if (isFounderAccount(target)) return res.status(403).json({ error: "Founder password access is disabled." });
      const bcrypt = await import("bcrypt");
      const hash = await bcrypt.hash(newPassword, 12);
      const { db } = await import("./db");
      const { users } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(users).set({ passwordHash: hash }).where(eq(users.id, target.id));
      // A new password also removes every QR-approved device.
      await removeAllDevices(target.id, await deviceSignInStore(), id => storage.deleteSession(id));
      await logAction(req, "admin_password_reset", "auth", target.id, { resetBy: req.user.id }, "success", `Admin reset password for ${targetUsername}`);
      res.json({ ok: true, message: `Password reset for ${targetUsername}` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/auth/logout", authenticate, logoutSessionHandler);

  // ── Nexus Operations Lab Tier Donations ────────────────────────────────
  const LAB_TIER_DEF = [
    { tier: -1, name: "Quanta",       nxt: 1_000,       usd: "$1",      zone: "Community Supporter" },
    { tier: 0,  name: "Signal",       nxt: 10_000,      usd: "$10",     zone: "Community Supporter" },
    { tier: 1,  name: "Photon",       nxt: 50_000,      usd: "$50",     zone: "ESD Workstation" },
    { tier: 2,  name: "Wavelength",   nxt: 250_000,     usd: "$250",    zone: "Spectrometer Suite" },
    { tier: 3,  name: "Spectrum",     nxt: 1_000_000,   usd: "$1,000",  zone: "SNIC Fabrication Bench" },
    { tier: 4,  name: "Relay",        nxt: 5_000_000,   usd: "$5,000",  zone: "PHR-1 Alignment Chamber" },
    { tier: 5,  name: "Genesis Node", nxt: 25_000_000,  usd: "$25,000", zone: "Optical Testing Bay + Server Room" },
  ];

  app.post("/api/campaign/donate", authenticate, async (req, res) => {
    try {
      const tierNum = Number(req.body.tier);
      const tierDef = LAB_TIER_DEF.find(t => t.tier === tierNum);
      if (!tierDef) return res.status(400).json({ error: "Invalid tier" });

      const user = req.user!;
      const userWallet = await storage.getWallet(user.id);
      if (!userWallet) return res.status(404).json({ error: "Wallet not found" });

      const genesisWallet = await storage.getWalletByAddress(GENESIS_EXECUTION_ADDRESS);
      if (!genesisWallet) return res.status(503).json({ error: "Genesis wallet unavailable" });

      const genesisBalance = parseFloat(genesisWallet.balance);
      if (genesisBalance < tierDef.nxt) {
        return res.status(400).json({ error: "Hardware campaign pool exhausted" });
      }

      // Spectral channel
      const wdm          = user.spectralWdm ?? 100;
      const oam          = user.spectralOam ?? 25;
      const pol          = user.spectralPol ?? "H";
      const wavelengthNm = parseFloat((380 + (wdm / 256) * 400).toFixed(4));
      const frequencyHz  = (3e8) / (wavelengthNm * 1e-9);
      const energyJ      = 6.626e-34 * frequencyHz;
      const psiChannel   = `Ψ(${wdm},${oam},${pol})`;
      const band         = getBand(wavelengthNm);

      // Transfer NXT: Genesis → user wallet
      await storage.updateWalletBalance(genesisWallet.id, (genesisBalance - tierDef.nxt).toFixed(8));
      const userBalance = parseFloat(userWallet.balance);
      await storage.updateWalletBalance(userWallet.id, (userBalance + tierDef.nxt).toFixed(8));

      const ts = new Date().toISOString();

      const tx = await storage.createTransaction({
        fromWalletId: genesisWallet.id,
        toWalletId:   userWallet.id,
        amount:       tierDef.nxt.toFixed(8),
        fee:          "0.00000000",
        type:         "lab_donation",
        wavelength:   wavelengthNm.toString(),
        frequency:    frequencyHz.toFixed(2),
        energyCost:   energyJ.toExponential(8),
        metadata: {
          tier: tierNum,
          tierName: tierDef.name,
          zone: tierDef.zone,
          usd: tierDef.usd,
          psiChannel,
          walletAddress: userWallet.address,
          timestamp: ts,
          source: "nexus_operations_lab_funding",
          github: "https://github.com/nexusosdaily-code/NexusOS",
        },
      });

      await storage.updateTransactionStatus(tx.id, "confirmed");

      // Build spectral contract — community tiers get a shareholder/public-ownership
      // declaration; hardware lab tiers get a lab-access contract.
      const isCommunityTier = tierNum <= 0;

      const contractLines = isCommunityTier ? [
        "NEXUSOS COMMUNITY SHAREHOLDER DECLARATION v1.0",
        "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
        "",
        "This document certifies that the named contributor is a permanent shareholder",
        "and co-owner of NexusOS — a free, open-source, publicly owned civilisation",
        "infrastructure project licensed under the GNU Affero General Public License v3.0.",
        "",
        "CONTRIBUTOR          : " + user.username,
        `CONTRIBUTOR CHANNEL  : ${psiChannel}`,
        `WAVELENGTH           : ${wavelengthNm}nm`,
        `AUTHORITY BAND       : ${band}`,
        `WALLET ADDRESS       : ${userWallet.address}`,
        `CONTRIBUTION TIER    : ${tierDef.name} (Community Tier ${tierNum})`,
        `NXT ALLOCATION       : ${tierDef.nxt.toLocaleString()} NXT`,
        `USD CONTRIBUTION     : ${tierDef.usd}`,
        `TRANSACTION ID       : ${tx.id}`,
        `TIMESTAMP            : ${ts}`,
        "",
        "SHAREHOLDER RIGHTS",
        "By contributing to NexusOS, this holder becomes a permanent on-chain",
        "shareholder of the NexusOS publicly owned photonic infrastructure network.",
        "This includes present and future WNSP spectral relay nodes, SNIC photonic",
        "compute units, PHR-1 routing hardware, and all derivative public works",
        "produced under the NexusOS AGPL-3.0 open-source programme.",
        "",
        "Shareholder status is non-revocable, non-expiring, and recorded immutably",
        "on the NexusOS physics-based blockchain. No individual, company, government,",
        "or future operator of this infrastructure may revoke this declaration.",
        "",
        "PHYSICAL ACCESS NOTE",
        "Community tier shareholders do not receive physical lab access. Their",
        "ownership is of the public infrastructure layer — the open-source software,",
        "hardware specifications, spectral protocols, and WNSP network capacity",
        "that this infrastructure enables for all of humanity.",
        "",
        "CIVILISATION MANDATE",
        "NexusOS is designed to outlast any individual contributor, founder, or",
        "operator. This system is built for civilisation — not for any single",
        "person, company, or era. This shareholder declaration is therefore",
        "permanent by design: it persists on-chain regardless of whether any",
        "founding team member is alive or active.",
        "",
        "COPYRIGHT & LICENCE COMPLIANCE",
        "All NexusOS software, hardware schematics, spectral protocols, and",
        "associated intellectual works are published under AGPL-3.0.",
        "This licence guarantees the following rights to all shareholders:",
        "  · Freedom to use, study, and run the software for any purpose",
        "  · Freedom to distribute copies of the software",
        "  · Freedom to modify the software and distribute modified versions",
        "  · All derivative works and modifications must remain AGPL-3.0",
        "  · Any network use of this software must make full source available",
        "",
        "No proprietary fork, acquisition, or transfer of control can strip these",
        "rights from this shareholder or from the public. The AGPL-3.0 licence is",
        "irrevocable once applied to any published work.",
        "",
        "GITHUB REPOSITORY    : https://github.com/nexusosdaily-code/NexusOS",
        "FIRST DISCLOSURE     : 2026-05-16 (SNIC · PHR-1 · Spectral Relay Mesh v1)",
        "HARDWARE SPEC        : /hardware-spec (AGPL-3.0 Protected)",
        "LICENSE              : GNU Affero General Public License v3.0",
        "",
        "SPECTRAL OWNERSHIP RECORD",
        `This shareholder's permanent spectral address is ${psiChannel}.`,
        "This channel is registered on-chain as a NexusOS Community Founder.",
        "It is encoded in the WNSP network fabric and cannot be reassigned.",
        "",
        "Signed under NexusOS Physics Engine v1.0 · WNSP-CE v1.0 · WNSP-SE v1.0",
        "This is a physics-signed public ownership declaration.",
        "It is not a financial instrument. It confers no expectation of profit.",
        "It confers permanent co-ownership of publicly held open infrastructure.",
      ] : [
        "NEXUSOS LAB CONTRIBUTION CONTRACT v1.0",
        "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
        "",
        "This document certifies a contribution to the Nexus Operations Hardware Lab",
        "— a free public works infrastructure project, open-source under AGPL-3.0.",
        "",
        `CONTRIBUTOR CHANNEL  : ${psiChannel}`,
        `WAVELENGTH           : ${wavelengthNm}nm`,
        `AUTHORITY BAND       : ${band}`,
        `WALLET ADDRESS       : ${userWallet.address}`,
        `CONTRIBUTION TIER    : ${tierDef.name} (Tier ${tierNum})`,
        `NXT ALLOCATION       : ${tierDef.nxt.toLocaleString()} NXT`,
        `USD EQUIVALENT       : ${tierDef.usd}`,
        `LAB ZONE FUNDED      : ${tierDef.zone}`,
        `TRANSACTION ID       : ${tx.id}`,
        `TIMESTAMP            : ${ts}`,
        "",
        "OPEN-SOURCE COMMITMENT",
        "All hardware schematics, calibration data, and test results produced by",
        "Nexus Operations are published under AGPL-3.0 as permanent public works.",
        "No intellectual property restrictions apply to any facility output.",
        "",
        "GITHUB REPOSITORY    : https://github.com/nexusosdaily-code/NexusOS",
        "FIRST DISCLOSURE     : 2026-05-16 (SNIC · PHR-1 · Spectral Relay Mesh v1 · WavelengthScript Compiler α)",
        "HARDWARE SPEC        : /hardware-spec (AGPL-3.0 Protected)",
        "LICENSE              : GNU Affero General Public License v3.0",
        "",
        "WAVE CHANNEL OPERABILITY",
        `The contributor's spectral address ${psiChannel} is permanently registered`,
        "as a Nexus Operations Founding Contributor. This channel receives",
        "tier-appropriate hardware access rights on the WNSP network.",
        "",
        "Signed under NexusOS Physics Engine v1.0 · WNSP-CE v1.0 · WNSP-SE v1.0",
        "This contract is a free public works declaration, not a financial instrument.",
      ];
      const contractText = contractLines.join("\n");

      // WNSP spectral signature (SHA-256 ⊕ hex(λ_signer))
      const contentHash = crypto.createHash("sha256").update(contractText, "utf8").digest("hex");
      const nmHex       = Math.round(wavelengthNm * 100).toString(16).padStart(8, "0");
      const nmRepeated  = nmHex.repeat(Math.ceil(contentHash.length / nmHex.length)).slice(0, contentHash.length);
      let rawSig = "";
      for (let i = 0; i < contentHash.length; i += 2) {
        rawSig += ((parseInt(contentHash.slice(i, i + 2), 16) ^ parseInt(nmRepeated.slice(i, i + 2), 16)) & 0xff)
          .toString(16).padStart(2, "0");
      }
      const sigBody   = `WNSP-SIG-v1::${user.username}::${psiChannel}::${wavelengthNm}::${rawSig}`;
      const checkHash = crypto.createHash("sha256").update(sigBody, "utf8").digest("hex");
      const signature = `WNSP-SIG-v1::${user.username}::${wavelengthNm}::${rawSig.slice(0, 16)}…::${checkHash.slice(0, 8)}`;

      await logAction(req, "lab_donation", "campaign", tx.id, {
        tier: tierNum, tierName: tierDef.name, nxt: tierDef.nxt, psiChannel,
      }, "success");

      res.json({
        txId:          tx.id,
        tier:          tierNum,
        tierName:      tierDef.name,
        nxtAllocation: tierDef.nxt,
        nxtLabel:      `${tierDef.nxt.toLocaleString()} NXT`,
        usd:           tierDef.usd,
        zone:          tierDef.zone,
        psiChannel,
        wavelengthNm,
        band,
        walletAddress: userWallet.address,
        contractText,
        signature,
        contentHash:   contentHash.slice(0, 16) + "…",
        timestamp:     ts,
        newBalance:    (userBalance + tierDef.nxt).toFixed(8),
      });
    } catch (error: any) {
      console.error("Campaign donate error:", error);
      res.status(500).json({ error: "Donation recording failed" });
    }
  });

  app.get("/api/auth/me", privateBalanceResponse, authenticate, async (req, res) => {
    try {
      const user   = req.user!;
      const wallet = await storage.getWallet(user.id);

      // Ensure spectral channel is assigned (backfill if missing)
      let spectral = {
        wdm:  user.spectralWdm,
        oam:  user.spectralOam,
        pol:  user.spectralPol,
        nm:   user.spectralNm,
        band: user.spectralBand,
      };
      if (spectral.wdm == null) {
        const ch = deriveChannel(user.username);
        await storage.updateUserSpectral(user.id, ch);
        spectral = { wdm: ch.wdm, oam: ch.oam, pol: ch.pol, nm: ch.nm, band: ch.band };
      }

      const ch     = deriveChannel(user.username);
      const feeMsg = calcFee("message_send", spectral.wdm ?? ch.wdm);

      res.json({
        user: {
          id:          user.id,
          username:    user.username,
          email:       user.email,
          role:        user.role,
          isVerified:  user.isVerified,
          isAdmin:     user.role === "admin",
          spectralWdm: spectral.wdm,
          spectralOam: spectral.oam,
          spectralPol: spectral.pol,
          spectralNm:  spectral.nm,
          spectralBand: spectral.band,
          psi: `Ψ(${spectral.wdm},${spectral.oam},${spectral.pol})`,
        },
        wallet: wallet ? {
          address:       wallet.address,
          balance:       wallet.balance,
          lockedBalance: wallet.lockedBalance,
        } : null,
        physics: {
          messageFeeNxt:  feeMsg.feeNxt,
          multiplier:     feeMsg.multiplier.toFixed(4),
          energyJ:        feeMsg.energyJ.toExponential(4),
          lambdaKg:       (feeMsg.energyJ / (299792458 ** 2)).toExponential(4),
          frequencyTHz:   (feeMsg.frequencyHz / 1e12).toFixed(4),
        },
      });
    } catch (error: any) {
      console.error("Get user error:", error);
      res.status(500).json({ error: "Failed to get user info" });
    }
  });

  // ── Ghost Node Band Reservation — public ───────────────────────────────────
  app.get("/api/physics/ghost-bands", async (_req, res) => {
    try {
      const { GHOST_NODE_WDM_RANGES, GHOST_NODES, isGhostNodeBand, getGhostNodeBandTier } = await import("./physics.js");
      const bands = GHOST_NODE_WDM_RANGES.map(r => ({
        ...r,
        channels: Array.from({ length: r.wdmEnd - r.wdmStart + 1 }, (_, i) => r.wdmStart + i),
      }));
      const ghostSummary = GHOST_NODES.map(g => ({
        n: g.n, oam: g.oam, wdm: g.wdm, psi: g.psi, authority: g.authority,
        service: g.serviceName, isGhostBand: isGhostNodeBand(g.wdm),
        bandTier: getGhostNodeBandTier(g.wdm),
      }));
      res.json({
        description: "Ghost node WDM band ranges for lossless routing preference. ρ_matter→0 at integer octave nodes → Beer-Lambert α→0 → zero absorption.",
        ranges: bands,
        ghostNodes: ghostSummary,
        totalReservedChannels: bands.reduce((sum, b) => sum + b.channels.length, 0),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Bogoliubov Squeezed Compression State — public (Claims 36–39) ──────────
  app.get("/api/physics/squeezed", async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/physics/squeezed", 60)) return;
      const strictNum = (v: unknown, integer = false): number | null => {
        if (v === undefined) return null;
        if (typeof v !== "string" || !/^-?\d+(\.\d+)?$/.test(v.trim())) return NaN;
        const n = Number(v.trim());
        if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) return NaN;
        return n;
      };
      const rParsed = strictNum(req.query.r);
      if (Number.isNaN(rParsed)) return res.status(400).json({ error: "r must be a finite decimal number" });
      const r = Math.max(-10, Math.min(10, rParsed ?? 0));
      const wdmParsed = strictNum(req.query.wdm, true);
      if (Number.isNaN(wdmParsed)) return res.status(400).json({ error: "wdm must be an integer" });
      const wdm = wdmParsed ?? 52;
      const { bogoliubovCoefficients, squeezedVacuum, lambdaSqueezed, lambdaEntangled } = await import("./bogoliubov.js");
      const payload: any = {
        description: "Squeezed compression state Λ_B = Λ₀·cosh(2r) per Ψ channel (PRIOR_ART.md Claims 36–39, first disclosed 2026-08-08).",
        coefficients: bogoliubovCoefficients(r),
        vacuum: squeezedVacuum(r),
        channel: lambdaSqueezed(wdm, r),
      };
      if (req.query.wdmB !== undefined) {
        const wdmB = strictNum(req.query.wdmB, true);
        if (wdmB === null || Number.isNaN(wdmB)) return res.status(400).json({ error: "wdmB must be an integer" });
        payload.entangledPair = lambdaEntangled(wdm, wdmB, r);
      }
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── GuideBot AI ───────────────────────────────────────────────────────────
  // Public — no auth. Grounded entirely in the WNSP knowledge base; no LLM.
  app.post("/api/guide/ask", async (req: Request, res: Response) => {
    try {
      const { findAnswer } = await import("./guide-knowledge.js");
      const raw = req.body?.question;
      if (typeof raw !== "string" || !raw.trim()) {
        return res.status(400).json({ error: "question is required" });
      }
      const question = raw.trim().slice(0, 500);
      const result   = findAnswer(question);
      return res.json({
        answer:     result.answer,
        route:      result.route      ?? null,
        routeTitle: result.routeTitle ?? null,
        confidence: result.confidence,
      });
    } catch (err: any) {
      return res.status(500).json({ error: "Guide unavailable", detail: err.message });
    }
  });

  // ── Physics Profile ────────────────────────────────────────────────────────
  app.get("/api/physics/my", authenticate, async (req, res) => {
    try {
      const user   = req.user!;
      const wdm    = user.spectralWdm ?? 200;
      const ch     = deriveChannel(user.username);

      const fees = {
        message_send:    calcFee("message_send",    wdm),
        stream_start:    calcFee("stream_start",    wdm),
        document_create: calcFee("document_create", wdm),
        upload_mb:       calcFee("upload_mb",       wdm, { fileSizeBytes: 1024 * 1024 }),
        wallet_transfer: calcFee("wallet_transfer", wdm, { transferAmount: 100 }),
      };

      res.json({
        username: user.username,
        channel: {
          wdm:  user.spectralWdm ?? ch.wdm,
          oam:  user.spectralOam ?? ch.oam,
          pol:  user.spectralPol ?? ch.pol,
          nm:   user.spectralNm  ?? ch.nm,
          band: user.spectralBand ?? ch.band,
          psi:  `Ψ(${user.spectralWdm ?? ch.wdm},${user.spectralOam ?? ch.oam},${user.spectralPol ?? ch.pol})`,
          uri:  `wnsp://Ψ(${user.spectralWdm ?? ch.wdm},${user.spectralOam ?? ch.oam},${user.spectralPol ?? ch.pol})/${user.username.toLowerCase()}`,
          frequencyTHz: (ch.frequencyHz / 1e12).toFixed(4),
          energyJ:      ch.energyJ.toExponential(6),
          lambdaKg:     ch.lambdaKg.toExponential(6),
        },
        fees: Object.fromEntries(
          Object.entries(fees).map(([action, f]) => [
            action,
            {
              feeNxt:       f.feeNxt,
              baseFeeNxt:   f.baseFeeNxt,
              multiplier:   parseFloat(f.multiplier.toFixed(4)),
              wavelengthNm: f.wavelengthNm,
              energyJ:      f.energyJ.toExponential(6),
              band:         f.band,
            },
          ]),
        ),
        authority: {
          band:          user.spectralBand ?? ch.band,
          canSendMessages:    true,
          canStartStreams:     true,
          canCreateDocuments: true,
          canAccessKernel:    hasAuthority(wdm, "KERNEL"),
          canAccessSystem:    hasAuthority(wdm, "SYSTEM"),
          canGovernance:      hasAuthority(wdm, "KERNEL"),
        },
      });
    } catch (error: any) {
      console.error("Physics profile error:", error);
      res.status(500).json({ error: "Failed to get physics profile" });
    }
  });

  // --------------------------------------------
  // WALLET ROUTES
  // --------------------------------------------

  app.get("/api/wallet", privateBalanceResponse, authenticate, async (req, res) => {
    try {
      const wallet = await storage.getWallet(req.user!.id);
      if (!wallet) {
        return res.status(404).json({ error: "Wallet not found" });
      }

      // ── NXT transactions ─────────────────────────────────────────────────────
      const nxtTxs = await storage.getTransactions(wallet.id, 50);

      // ── Lightning transactions ────────────────────────────────────────────────
      const { db }                   = await import("./db");
      const { lightningTransactions } = await import("@shared/schema");
      const { eq: eqLn, and: andLn, desc: descLn } = await import("drizzle-orm");
      const lnTxs = await db.select().from(lightningTransactions)
        .where(eqLn(lightningTransactions.userId, req.user!.id))
        .orderBy(descLn(lightningTransactions.createdAt))
        .limit(50);

      // ── Read-only Explorer receipt/block metadata for internal-workflow rows ──
      const { resolveWalletReceiptLinks } = await import("./wallet-receipt-links");
      const receiptLinks = await resolveWalletReceiptLinks(db, req.user!.id, {
        lightningRows: lnTxs.map(t => ({ id: t.id, type: t.type, memo: t.memo })),
        nxtRows: nxtTxs.map(t => ({ id: t.id, type: t.type, metadata: t.metadata })),
      });

      // ── Normalize to unified shape ────────────────────────────────────────────
      const LN_LABEL: Record<string, string> = {
        deposit:          "⚡ Lightning Deposit",
        withdrawal:       "⚡ Lightning Withdrawal",
        unstake:          "↩ Staked sats returned",
        swap_to_nxt:      "⇄ Swap sats → NXT",
        swap_to_sats:     "⇄ Swap NXT → sats",
        send_p2p:         "→ P2P Send",
        receive_p2p:      "← P2P Receive",
        tip_sent:         "♡ Tip Sent",
        tip_received:     "♡ Tip Received",
        send_to_ln:       "→ Send to LN Address",
        btc_withdrawal:   "₿ BTC Withdrawal",
      };

      const normalised = [
        ...nxtTxs.map(t => {
          const link = receiptLinks.nxt.get(t.id);
          return {
            id:          `nxt-${t.id}`,
            source:      "nxt" as const,
            type:        t.type,
            label:       t.type.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()),
            amountNxt:   t.amount,
            amountSats:  null as number | null,
            status:      t.status,
            createdAt:   t.createdAt.toISOString(),
            spectralSig: t.spectralSig ?? null,
            wavelength:  t.wavelength ?? null,
            energyCost:  t.energyCost ?? null,
            memo:        (t.metadata as any)?.memo ?? null,
            fromWalletId: t.fromWalletId,
            toWalletId:   t.toWalletId,
            fee:          t.fee,
            receiptId:    link?.receiptId ?? null,
            blockNumber:  link?.blockNumber ?? null,
          };
        }),
        ...lnTxs.map(t => {
          const link = receiptLinks.lightning.get(t.id);
          return {
            id:          `ln-${t.id}`,
            source:      "lightning" as const,
            type:        t.type,
            label:       LN_LABEL[t.type] ?? t.type.replace(/_/g, " "),
            amountNxt:   null as string | null,
            amountSats:  t.amountSats,
            status:      t.status,
            createdAt:   t.createdAt!.toISOString(),
            spectralSig: t.spectralSig ?? null,
            wavelength:  null as string | null,
            energyCost:  null as string | null,
            memo:        t.memo ?? null,
            fromWalletId: null,
            toWalletId:   null,
            fee:          "0",
            receiptId:    link?.receiptId ?? null,
            blockNumber:  link?.blockNumber ?? null,
          };
        }),
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
       .slice(0, 60);

      // ── Sats balance ─────────────────────────────────────────────────────────
      const { lightningWallets, satsStakes, wnusdPositions } = await import("@shared/schema");
      const { sql: sqlRaw } = await import("drizzle-orm");
      const lnWallet = await db.select().from(lightningWallets)
        .where(eqLn(lightningWallets.userId, req.user!.id))
        .limit(1);
      const satsBalance = lnWallet[0]?.satsBalance ?? 0;

      // ── Staked sats ───────────────────────────────────────────────────────────
      const [satsStakeRow] = await db
        .select({ total: sqlRaw<string>`coalesce(sum(amount_sats),0)` })
        .from(satsStakes)
        .where(andLn(eqLn(satsStakes.userId, req.user!.id), eqLn(satsStakes.status, "active")));
      const satsStaked = parseInt(String(satsStakeRow?.total ?? "0"), 10);

      // ── WNUSD positions ───────────────────────────────────────────────────────
      const [wnusdRow] = await db
        .select({
          minted:     sqlRaw<string>`coalesce(sum(wnusd_minted),0)`,
          collateral: sqlRaw<string>`coalesce(sum(collateral_sats),0)`,
        })
        .from(wnusdPositions)
        .where(andLn(eqLn(wnusdPositions.userId, req.user!.id), eqLn(wnusdPositions.status, "active")));
      const wnusdMinted   = parseFloat(String(wnusdRow?.minted   ?? "0"));
      const wnusdColSats  = parseInt(String(wnusdRow?.collateral ?? "0"), 10);

      res.json({
        wallet: {
          id: wallet.id,
          address: wallet.address,
          balance: wallet.balance,
          lockedBalance: wallet.lockedBalance,
          satsBalance,
          satsStaked,
          wnusdMinted,
          wnusdColSats,
        },
        recentTransactions: normalised,
      });
    } catch (error: any) {
      console.error("Get wallet error:", error);
      res.status(500).json({ error: "Failed to get wallet" });
    }
  });

  // Wallet balance alias — used by Transmission page
  app.get("/api/wallet/balance", authenticate, async (req, res) => {
    try {
      const wallet = await storage.getWallet(req.user!.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      res.json({
        address: wallet.address,
        balance: wallet.balance,
        lockedBalance: wallet.lockedBalance,
        balanceNxt: (parseInt(wallet.balance) / 1e8).toFixed(8),
      });
    } catch (error: any) {
      console.error("Get wallet balance error:", error);
      res.status(500).json({ error: "Failed to get wallet balance" });
    }
  });

  // ── Account settings — update profile (email, avatar, location, bio) ────────
  app.patch("/api/settings/profile", authenticate, async (req: Request, res: Response) => {
    try {
      const { email, country, stateRegion, bio, avatarUrl } = req.body;
      const { db } = await import("./db");
      const { users } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      // validate email if provided
      if (email !== undefined && email !== null && email !== "") {
        const emailRx = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRx.test(email)) return res.status(400).json({ error: "Invalid email address" });
        // check uniqueness
        const existing = await db.select({ id: users.id }).from(users)
          .where(eq(users.email, email));
        if (existing.length > 0 && existing[0].id !== req.user!.id)
          return res.status(409).json({ error: "Email already in use by another account" });
      }

      const updates: Record<string, any> = { updatedAt: new Date() };
      if (email      !== undefined) updates.email       = email || null;
      if (country    !== undefined) updates.country     = country || null;
      if (stateRegion!== undefined) updates.stateRegion = stateRegion || null;
      if (bio        !== undefined) updates.bio         = bio || null;
      if (avatarUrl  !== undefined) updates.avatarUrl   = avatarUrl || null;

      await db.update(users).set(updates).where(eq(users.id, req.user!.id));
      const [updated] = await db.select({
        email: users.email, country: users.country,
        stateRegion: users.stateRegion, bio: users.bio, avatarUrl: users.avatarUrl,
      }).from(users).where(eq(users.id, req.user!.id));
      res.json({ success: true, profile: updated });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Account settings — get profile ───────────────────────────────────────
  app.get("/api/settings/profile", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [row] = await db.select({
        username: users.username, email: users.email,
        phoneNumber: users.phoneNumber, country: users.country,
        stateRegion: users.stateRegion, bio: users.bio, avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
        spectralWdm: users.spectralWdm, spectralOam: users.spectralOam,
        spectralPol: users.spectralPol, spectralNm: users.spectralNm,
        spectralBand: users.spectralBand,
      }).from(users).where(eq(users.id, req.user!.id));
      res.json({ profile: row ?? null });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Account settings — change password ───────────────────────────────────
  app.post("/api/settings/password", authenticate, async (req: Request, res: Response) => {
    try {
      if (isFounderAccount(req.user)) return res.status(403).json({ error: "Founder password access is disabled; use BTC-secret sign-in." });
      const { currentPassword, newPassword } = req.body;
      if (!currentPassword || !newPassword)
        return res.status(400).json({ error: "currentPassword and newPassword are required" });
      if (newPassword.length < 8)
        return res.status(400).json({ error: "New password must be at least 8 characters" });
      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      const valid = await storage.verifyPassword(user, currentPassword);
      if (!valid) return res.status(401).json({ error: "Current password is incorrect" });
      const { default: bcrypt } = await import("bcrypt");
      const hash = await bcrypt.hash(newPassword, 12);
      const { db } = await import("./db");
      const { users } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(users).set({ passwordHash: hash }).where(eq(users.id, req.user!.id));
      // A new password also removes every QR-approved device.
      await removeAllDevices(req.user!.id, await deviceSignInStore(), id => storage.deleteSession(id));
      res.json({ success: true, message: "Password updated successfully" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Wallet PIN routes ────────────────────────────────────────────────────
  app.get("/api/wallet/pin/status", authenticate, async (req: Request, res: Response) => {
    try {
      const pinSet = await storage.isPinSet(req.user!.id);
      res.json({ pinSet });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/wallet/pin/set", authenticate, async (req: Request, res: Response) => {
    try {
      const { pin, currentPin } = req.body;
      if (!pin || !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: "PIN must be exactly 4 digits" });
      }
      const alreadySet = await storage.isPinSet(req.user!.id);
      if (alreadySet) {
        if (!currentPin) return res.status(400).json({ error: "Current PIN required to change PIN" });
        const valid = await storage.verifyWalletPin(req.user!.id, currentPin);
        if (!valid) return res.status(401).json({ error: "Current PIN is incorrect" });
      }
      await storage.setWalletPin(req.user!.id, pin);
      res.json({ success: true, message: alreadySet ? "PIN changed" : "PIN set" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/wallet/pin/verify", authenticate, async (req: Request, res: Response) => {
    try {
      const { pin } = req.body;
      if (!pin || !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: "PIN must be exactly 4 digits" });
      }
      const valid = await storage.verifyWalletPin(req.user!.id, pin);
      res.json({ valid });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/wallet/transfer", authenticate, validateRequest(transferSchema), async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/wallet/transfer", WALLET_RATE_LIMIT_MAX)) return;
      
      const { toAddress, amount, memo, pin } = req.body;

      // ── PIN enforcement ──────────────────────────────────────────────────
      const pinSet = await storage.isPinSet(req.user!.id);
      if (pinSet) {
        if (!pin) return res.status(401).json({ error: "Wallet PIN required", pinRequired: true });
        const pinValid = await storage.verifyWalletPin(req.user!.id, pin);
        if (!pinValid) return res.status(401).json({ error: "Incorrect wallet PIN", pinRequired: true });
      }
      
      const fromWallet = await storage.getWallet(req.user!.id);
      if (!fromWallet) {
        return res.status(404).json({ error: "Sender wallet not found" });
      }

      const toWallet = await storage.getWalletByAddress(toAddress);
      if (!toWallet) {
        return res.status(404).json({ error: "Recipient wallet not found" });
      }

      const amountNum = parseFloat(amount);
      const balanceNum = parseFloat(fromWallet.balance);
      
      if (amountNum > balanceNum) {
        await logAction(req, "transfer_failed", "wallet", fromWallet.id, { amount, toAddress }, "failed", "Insufficient balance");
        return res.status(400).json({ error: "Insufficient balance" });
      }

      // Physics fee: 0.1% of amount, wavelength derived from sender's actual spectral channel
      const senderWdm = req.user!.spectralWdm ?? 200;
      const physics   = calcFee("wallet_transfer", senderWdm, { transferAmount: amountNum });
      const fee        = parseFloat(physics.feeNxt);

      // ── Constitutional checks ─────────────────────────────────────────────
      const senderNewBalance    = balanceNum - amountNum - fee;
      const recipientNewBalance = parseFloat(toWallet.balance) + amountNum;
      const totalCirculating    = await storage.getTotalCirculatingSupply();

      const c0002 = checkC0002(senderNewBalance);
      if (!c0002.passed) {
        await logAction(req, "transfer_failed", "wallet", fromWallet.id, { amount, toAddress }, "failed", c0002.violation!.detail);
        return res.status(403).json({
          error: `Constitutional violation — ${c0002.violation!.rule}`,
          detail: c0002.violation!.detail,
          article: c0002.violation!.article,
        });
      }

      const c0001 = checkC0001(recipientNewBalance, totalCirculating, toAddress);
      if (!c0001.passed) {
        await logAction(req, "transfer_failed", "wallet", fromWallet.id, { amount, toAddress }, "failed", c0001.violation!.detail);
        return res.status(403).json({
          error: `Constitutional violation — ${c0001.violation!.rule}`,
          detail: c0001.violation!.detail,
          article: c0001.violation!.article,
        });
      }
      // ─────────────────────────────────────────────────────────────────────
      const wavelength = physics.wavelengthNm;
      const frequency  = physics.frequencyHz;
      const energyCost = physics.energyJ.toString();

      const transaction = await storage.createTransaction({
        fromWalletId: fromWallet.id,
        toWalletId: toWallet.id,
        amount: amount,
        fee: fee.toFixed(8),
        type: "transfer",
        wavelength: wavelength.toString(),
        frequency: frequency.toString(),
        energyCost,
        metadata: { memo },
        spectralSig: wnspSignTx(req.user!, `nxt_transfer::${amount}::${toAddress}::${Date.now()}`),
      });

      const newFromBalance = senderNewBalance.toFixed(8);
      const newToBalance = recipientNewBalance.toFixed(8);
      
      await storage.updateWalletBalance(fromWallet.id, newFromBalance);
      await storage.updateWalletBalance(toWallet.id, newToBalance);
      await storage.updateTransactionStatus(transaction.id, "confirmed");

      await logAction(req, "transfer_completed", "wallet", transaction.id, {
        from: fromWallet.address,
        to: toAddress,
        amount,
        fee: fee.toFixed(8),
      });

      // ── BTC auto-inscription hook ───────────────────────────────────────
      import("./btc-bridge-service").then(({ btcBridge }) => {
        btcBridge.triggerFromTransaction({
          id: transaction.id, type: "transfer", amount,
          fromWalletId: fromWallet.id, toWalletId: toWallet.id,
          wavelength: wavelength.toString(), frequency: frequency.toString(),
          status: "confirmed", triggeredBy: (req as any).user?.username ?? "user",
        }).catch(() => {});
      }).catch(() => {});

      // ── Spectral ledger hook (async, fire-and-forget) ────────────────────
      ledgerEvent({
        type:        "nxt_transfer",
        label:       `NXT Transfer: ${amount} NXT → ${toAddress}`,
        content:     `NXT_TRANSFER:${transaction.id}:${amount}NXT:${fromWallet.address}→${toAddress}:${memo ?? "transfer"}`,
        fromAddress: fromWallet.address,
        metadata:    { txId: transaction.id, amount, fromAddress: fromWallet.address, toAddress, memo: memo ?? null, fee: fee.toFixed(8) },
      }).catch(() => {});

      res.json({
        message: "Transfer successful",
        transaction: {
          id: transaction.id,
          amount,
          fee: fee.toFixed(8),
          wavelength,
          frequency,
          energyCost,
          status: "confirmed",
        },
        newBalance: newFromBalance,
      });
    } catch (error: any) {
      console.error("Transfer error:", error);
      await logAction(req, "transfer_error", "wallet", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Transfer failed" });
    }
  });

  // --------------------------------------------
  // FRIENDS ROUTES
  // --------------------------------------------

  // ══════════════════════════════════════════════════════════════════════════
  // STAGE 4 — DEVELOPER API LAYER
  // External services authenticate with Bearer nxt_<prefix>_<secret> keys.
  // Every API call costs NXT (same physics engine as UI), tracked in DB.
  // ══════════════════════════════════════════════════════════════════════════

  // ── API key middleware ────────────────────────────────────────────────────
  async function authenticateApiKey(
    req: Request, res: Response, next: Function
  ): Promise<void> {
    const authHeader = req.headers.authorization ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token.startsWith("nxt_")) {
      res.status(401).json({ error: "Missing or invalid API key. Use: Authorization: Bearer nxt_<key>" });
      return;
    }
    const prefix = token.substring(0, 12);
    const apiKey = await storage.getApiKeyByPrefix(prefix);
    if (!apiKey || !apiKey.isActive) {
      res.status(401).json({ error: "Invalid or revoked API key" });
      return;
    }
    if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
      res.status(401).json({ error: "API key expired" });
      return;
    }
    const valid = await storage.verifyApiKey(token, apiKey.keyHash);
    if (!valid) {
      res.status(401).json({ error: "API key verification failed" });
      return;
    }
    const user = await storage.getUser(apiKey.userId);
    if (!user) {
      res.status(401).json({ error: "API key owner not found" });
      return;
    }
    // Stamp last-used async — don't block the request
    storage.updateApiKeyLastUsed(apiKey.id).catch(() => {});
    req.user = user;
    req.apiKey = apiKey;
    next();
  }

  // ── Key management — session-authenticated ────────────────────────────────

  // List all API keys for authenticated user
  app.get("/api/keys", authenticate, async (req, res) => {
    try {
      const keys = await storage.listApiKeysByUser(req.user!.id);
      res.json({
        keys: keys.map(k => ({
          id:          k.id,
          name:        k.name,
          prefix:      k.keyPrefix,
          permissions: k.permissions,
          isActive:    k.isActive,
          lastUsedAt:  k.lastUsedAt,
          expiresAt:   k.expiresAt,
          createdAt:   k.createdAt,
        })),
      });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to list API keys" });
    }
  });

  // Create a new API key — 5,000 sats service fee, posted to the public reserve
  // through the internal finance workflow atomically with key creation.
  app.post("/api/keys", authenticate, async (req, res) => {
    const { name, permissions = ["read"] } = req.body as { name?: string; permissions?: string[] };
    if (!name || typeof name !== "string" || name.trim().length < 2) {
      return res.status(400).json({ error: "Key name is required (min 2 chars)" });
    }
    if (!Array.isArray(permissions) || permissions.some(p => typeof p !== "string")) {
      return res.status(400).json({ error: "permissions must be a list of strings" });
    }
    const paid = await withServiceFee(req, res, {
      service: "api_key", amountSats: API_KEY_FEE_SATS, action: { name: name.trim(), permissions },
    }, async () => {
      const { key, apiKey } = await storage.createApiKey(req.user!.id, name.trim(), permissions);
      const ownerPubKey = req.user!.latticePubKey;
      if (ownerPubKey) {
        const { db: _akDb } = await import("./db");
        const { apiKeys: _akTbl } = await import("@shared/schema");
        const { eq: _akEq } = await import("drizzle-orm");
        await _akDb.update(_akTbl).set({ latticeOwnerPubKey: ownerPubKey }).where(_akEq(_akTbl.id, apiKey.id));
      }
      return { key, apiKey };
    });
    if (!paid) return;
    const { key, apiKey } = paid.result;
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({
      key,
      apiKey: {
        id:                apiKey.id,
        name:              apiKey.name,
        prefix:            apiKey.keyPrefix,
        permissions:       apiKey.permissions,
        createdAt:         apiKey.createdAt,
        latticeOwnerPubKey: req.user!.latticePubKey ?? null,
      },
      fee: { sats: Number(API_KEY_FEE_SATS), receipt: paid.fee },
      warning: "Store this key now — it will not be shown again.",
    });
  });

  // Revoke a key
  app.delete("/api/keys/:keyId", authenticate, async (req, res) => {
    try {
      const keys = await storage.listApiKeysByUser(req.user!.id);
      const target = keys.find(k => k.id === req.params.keyId);
      if (!target) return res.status(404).json({ error: "Key not found" });
      await storage.revokeApiKey(target.id);
      res.json({ revoked: true, keyId: target.id });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to revoke API key" });
    }
  });

  // ── Public developer "try it" endpoint — no auth, IP rate-limited ───────────
  // 20 requests per IP per hour. Returns CE spectral fingerprint for any text.
  const _publicCeHits = new Map<string, { count: number; resetAt: number }>();
  const PUBLIC_CE_LIMIT = 20;
  const PUBLIC_CE_WINDOW = 60 * 60 * 1000; // 1 hour

  app.get("/api/dev/public/ce-encode", (req: Request, res: Response) => {
    const ip  = (req.headers["x-forwarded-for"] as string ?? req.ip ?? "unknown").split(",")[0].trim();
    const now = Date.now();
    const hit = _publicCeHits.get(ip);
    if (hit && now < hit.resetAt) {
      if (hit.count >= PUBLIC_CE_LIMIT) {
        return res.status(429).json({
          error: "Rate limit: 20 requests / hour for public endpoint",
          resetAt: hit.resetAt,
          hint: "Get an API key at wnsp.io/developer for unlimited access",
        });
      }
      hit.count++;
    } else {
      _publicCeHits.set(ip, { count: 1, resetAt: now + PUBLIC_CE_WINDOW });
    }

    const text = String(req.query.text ?? "").trim().slice(0, 500);
    if (!text) return res.status(400).json({ error: "Missing ?text= parameter (max 500 chars)" });

    const CE_MIN = 380, CE_MAX = 780, CE_BANDS = 128, CE_BW = (CE_MAX - CE_MIN) / CE_BANDS;
    const H = 6.626e-34, C = 2.998e8;
    const bandName = (nm: number) =>
      nm < 450 ? "SYSTEM" : nm < 495 ? "AUTH" : nm < 520 ? "STREAM" :
      nm < 565 ? "LOGIC"  : nm < 590 ? "INTERFACE" : nm < 625 ? "EVENT" : "STORAGE";

    const chars = Array.from(text).map(ch => {
      const idx  = ch.charCodeAt(0) % CE_BANDS;
      const nm   = +(CE_MIN + (idx + 0.5) * CE_BW).toFixed(3);
      const wdm  = Math.floor((nm - CE_MIN) / 3.125) + 1;
      const oam  = (idx % 50) + 1;
      const pol  = idx % 2 === 0 ? "H" : "V";
      const freq = C / (nm * 1e-9);
      return { char: ch, wavelength: nm, band: bandName(nm), psiChannel: `Ψ(${wdm},${oam},${pol})`, energy: +(H * freq).toExponential(3) };
    });

    const avgNm   = chars.reduce((s, c) => s + c.wavelength, 0) / chars.length;
    const avgFreq = C / (avgNm * 1e-9);

    res.json({
      ok: true,
      text,
      chars,
      summary: {
        avgWavelength: +avgNm.toFixed(3),
        avgBand:       bandName(avgNm),
        avgPsiChannel: `Ψ(${Math.floor((avgNm - CE_MIN) / 3.125) + 1},${Math.round(avgNm) % 50 + 1},${chars.length % 2 === 0 ? "H" : "V"})`,
        totalEnergy:   +(H * avgFreq * chars.length).toExponential(3),
        charCount:     chars.length,
      },
      meta: { limit: `${PUBLIC_CE_LIMIT} req/hour per IP`, upgrade: "wnsp.io/developer" },
    });
  });

  // ── Developer gate — password verified server-side only ──────────────────
  // Password never ships in the client bundle; checked here against env var
  // with fallback. Rotate via DEV_GATE_PASSWORD env var.
  app.post("/api/developer/verify-gate", authenticate, (req: Request, res: Response) => {
    const { password } = req.body ?? {};
    const expected = process.env.DEV_GATE_PASSWORD ?? "Wnsp_nexusos2026";
    if (typeof password !== "string" || password !== expected) {
      return res.status(401).json({ ok: false, error: "Invalid password" });
    }
    res.json({ ok: true });
  });

  // ── External developer endpoints — API key authenticated ─────────────────

  // GET /api/dev/physics/:username — spectral channel + fee schedule
  app.get("/api/dev/physics/:username", authenticateApiKey, async (req, res) => {
    try {
      const { username } = req.params;
      const channel = deriveChannel(username);
      const fees = {
        message_send:     calcFee("message_send",     channel.wdm),
        stream_start:     calcFee("stream_start",     channel.wdm),
        document_create:  calcFee("document_create",  channel.wdm),
        wallet_transfer:  calcFee("wallet_transfer",  channel.wdm),
      };
      res.json({ username, channel, fees });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/dev/wallet — caller's wallet balance and recent transactions
  app.get("/api/dev/wallet", authenticateApiKey, async (req, res) => {
    try {
      const wallet = await storage.getWallet(req.user!.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const txs = await storage.getTransactions(wallet.id, 10);
      res.json({
        address:  wallet.address,
        balance:  wallet.balance,
        spectral: {
          wdm:  req.user!.spectralWdm,
          nm:   req.user!.spectralNm,
          band: req.user!.spectralBand,
        },
        recentTransactions: txs.map(t => ({
          type:   t.type,
          amount: t.amount,
          status: t.status,
          createdAt: t.createdAt,
        })),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/dev/message — send a message via API key (free; no balance change)
  app.post("/api/dev/message", authenticateApiKey, async (req, res) => {
    try {
      const { recipientUsername, content } = req.body as { recipientUsername?: string; content?: string };
      if (!recipientUsername || !content) {
        return res.status(400).json({ error: "recipientUsername and content are required" });
      }
      const recipient = await storage.getUserByUsername(recipientUsername);
      if (!recipient) return res.status(404).json({ error: "Recipient not found" });
      await requireLockedMessage(wavePool, req.user!.id, recipient.id, String(content));

      const senderWdm    = req.user!.spectralWdm ?? 200;
      const msgFee       = calcFee("message_send", senderWdm);
      // Text messages are free. No balance or ledger row is written.
      const message = await storage.createLambdaMessage({
        senderId:        req.user!.id,
        recipientId:     recipient.id,
        content,
        wavelengthMin:   msgFee.wavelengthNm.toFixed(4),
        wavelengthMax:   msgFee.wavelengthNm.toFixed(4),
        spectralHash:    `Ψ(${senderWdm})·λ=${msgFee.wavelengthNm.toFixed(2)}nm·dev_api`,
      });

      res.status(201).json({
        messageId: message.id,
        fee:       { sats: 0, band: msgFee.band, nm: msgFee.wavelengthNm },
      });
    } catch (err: any) {
      res.status(typeof err.status === "number" ? err.status : 500).json({ error: err.message });
    }
  });

  // GET /api/dev/status — platform health check (no fee)
  app.get("/api/dev/status", authenticateApiKey, async (req, res) => {
    res.json({
      status:  "operational",
      version: "NexusOS v1.0 — WNSP Developer API",
      caller:  {
        username: req.user!.username,
        band:     req.user!.spectralBand,
        nm:       req.user!.spectralNm,
      },
      endpoints: [
        "GET  /api/dev/status",
        "GET  /api/dev/wallet",
        "GET  /api/dev/physics/:username",
        "GET  /api/dev/ce-encode?text=…",
        "GET  /api/dev/rune",
        "POST /api/dev/message",
        "POST /api/dev/transpile",
      ],
      economics: "Every action costs NXT — E=hf · WNSP spectral fees apply",
    });
  });

  // GET /api/dev/ce-encode?text=… — CE spectral encode via API key
  app.get("/api/dev/ce-encode", authenticateApiKey, async (req, res) => {
    try {
      const text = String(req.query.text ?? "").slice(0, 2000);
      if (!text) return res.status(400).json({ error: "Missing ?text= parameter" });
      const CE_TABLE: number[] = [];
      for (let i = 0; i < 128; i++) CE_TABLE.push(380 + (i * (780 - 380)) / 128);
      const chars = Array.from(text).map(ch => {
        const code  = ch.codePointAt(0)! % 128;
        const wl    = CE_TABLE[code];
        const bandNm = wl < 450 ? "VIOLET" : wl < 495 ? "BLUE" : wl < 570 ? "GREEN" :
                       wl < 590 ? "YELLOW" : wl < 620 ? "ORANGE" : "RED";
        const wdm   = Math.floor((wl - 380) / 3.125) + 1;
        const oam   = (code % 50) + 1;
        const pol   = code % 2 === 0 ? "H" : "V";
        const freqTHz = 299792.458 / wl;
        const energy  = 6.626e-34 * freqTHz * 1e12;
        return { char: ch, code, wavelength: +wl.toFixed(3), band: bandNm, psiChannel: `Ψ(${wdm},${oam},${pol})`, energy: +energy.toFixed(4) };
      });
      const avgWl = chars.reduce((s, c) => s + c.wavelength, 0) / chars.length;
      res.json({
        ok: true,
        text,
        chars,
        summary: {
          avgWavelength: +avgWl.toFixed(3),
          uniqueBands:   Array.from(new Set(chars.map(c => c.band))),
          charCount:     chars.length,
          caller:        { username: req.user!.username, band: req.user!.spectralBand },
        },
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/dev/rune — live rune metadata (no NXT fee)
  app.get("/api/dev/rune", authenticateApiKey, async (req, res) => {
    try {
      const etch = await getEtchStatus();
      res.json({
        ok: true,
        runes: {
          "WNSP•BTC": {
            runeId:       (etch as any).rune_id ?? "952733:1958",
            name:         "WNSP•BTC",
            symbol:       "Ψ",
            supply:       "21000000000",
            divisibility: 8,
            status:       etch.status,
            etchTxid:     etch.etch_txid,
            mempoolUrl:   etch.etch_txid ? `https://mempool.space/tx/${etch.etch_txid}` : null,
            description:  "100% premined NexusOS protocol token. Mirrors NXT supply exactly.",
          },
          "NEXUS•WAVELENGTH": {
            runeId:       "952596:379",
            name:         "NEXUS•WAVELENGTH",
            symbol:       "Ψ",
            supply:       "21000000000000",
            divisibility: 0,
            status:       "etched",
            description:  "Open-mint spectral wavelength token. 21T total supply, 1K per mint, cap 1000.",
          },
        },
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/dev/transpile — bounded Python compilation or encoding preview (API key auth)
  // Spec: docs/WNSP-TRANSPILER-SPEC-v1.md  REQ-008: 30 req/min per API key
  app.post("/api/dev/transpile", authenticateApiKey, async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/dev/transpile", 30)) return;

      const schema = z.object({
        source_code:     z.string().min(1).max(20000),
        source_language: z.enum(SUPPORTED_LANGS as [SupportedLang, ...SupportedLang[]]),
        contract_name:   z.string().max(80).optional(),
        execute:         z.boolean().optional().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Validation failed", details: parsed.error.flatten() });

      const { source_code, source_language, contract_name, execute } = parsed.data;
      const result    = convertSource(source_code, source_language, contract_name, execute);
      const channel   = deriveChannel(req.user!.username);
      const generated = new Date().toISOString(); // F-004: timestamp in envelope only, not in WLS body

      res.json({
        ok:               true,
        wavelength_script: result.wls,
        character_map:    result.characterMap,
        execution_mode:   result.executionMode,
        executable:       result.executable,
        execution_profile: result.executionProfile,
        execution:        result.execution,
        execution_limits: "limits" in result ? result.limits : null,
        diagnostics:      result.diagnostics,
        manifest:          result.manifest,
        opcode_count:      result.opcodeCount,
        spectral_address:  result.spectralAddress,
        source_language,
        contract_name:     contract_name ?? null,
        generated_at:      generated,
        vm_instructions: null, // Preview output must never advertise a deploy/execute path.
        caller: { username: req.user!.username, band: req.user!.spectralBand, nm: channel.wdm },
        meta:   { supported_languages: SUPPORTED_LANGS, version: "WavelengthScript v1.0 · NexusOS AGPL-3.0" },
      });
    } catch (err: any) {
      if (err instanceof ConversionInputError) return res.status(400).json({ error: err.message });
      res.status(500).json({ error: "Conversion failed" });
    }
  });

  // POST /api/ide/transpile — session-auth version for the Spectral IDE UI
  // Spec: docs/WNSP-TRANSPILER-SPEC-v1.md  REQ-008: 20 req/min per session user
  app.post("/api/ide/transpile", authenticate, async (req: Request, res: Response) => {
    try {
      if (!await checkRateLimit(req, res, "/api/ide/transpile", 20)) return; // F-005 FIX

      const schema = z.object({
        source_code:     z.string().min(1).max(20000),
        source_language: z.enum(SUPPORTED_LANGS as [SupportedLang, ...SupportedLang[]]),
        contract_name:   z.string().max(80).optional(),
        execute:         z.boolean().optional().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Validation failed", details: parsed.error.flatten() });

      const { source_code, source_language, contract_name, execute } = parsed.data;
      const result = convertSource(source_code, source_language, contract_name, execute);

      res.json({
        ok:               true,
        wavelength_script: result.wls,
        character_map:    result.characterMap,
        execution_mode:   result.executionMode,
        executable:       result.executable,
        execution_profile: result.executionProfile,
        execution:        result.execution,
        execution_limits: "limits" in result ? result.limits : null,
        diagnostics:      result.diagnostics,
        manifest:          result.manifest,
        opcode_count:      result.opcodeCount,
        spectral_address:  result.spectralAddress,
        source_language,
        generated_at:     new Date().toISOString(),
      });
    } catch (err: any) {
      if (err instanceof ConversionInputError) return res.status(400).json({ error: err.message });
      res.status(500).json({ error: "Conversion failed" });
    }
  });

  // GET /api/platform/status — public health endpoint (no auth)
  app.get("/api/platform/status", async (_req: Request, res: Response) => {
    try {
      const etch = await getEtchStatus();
      res.json({
        status:    "operational",
        version:   "NexusOS v1.0",
        protocol:  "WNSP v1.0 — Physics-based spectral communication",
        runes: {
          "WNSP•BTC":           { runeId: (etch as any).rune_id ?? "952733:1958", status: etch.status },
          "NEXUS•WAVELENGTH":   { runeId: "952596:379",  status: "etched" },
        },
        channels:  51200,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(500).json({ status: "degraded", error: err.message });
    }
  });

  // ── End of Stage 4 Developer API ─────────────────────────────────────────

  app.get("/api/friends", authenticate, async (req, res) => {
    try {
      const friends = await storage.getFriends(req.user!.id);
      const pendingRequests = await storage.getPendingRequests(req.user!.id);
      const sentRequests = await storage.getSentRequests(req.user!.id);

      res.json({
        friends: friends.map(f => ({
          id: f.friendship.id,
          userId: f.friend.id,
          username: f.friend.username,
          phoneNumber: f.friend.phoneNumber ? f.friend.phoneNumber.slice(-4).padStart(f.friend.phoneNumber.length, '*') : null,
          wavelength: f.friendship.wavelength,
          spectralBond: f.friendship.spectralBond,
          connectedAt: f.friendship.acceptedAt,
        })),
        pendingRequests: pendingRequests.map(r => ({
          id: r.friendship.id,
          username: r.requester.username,
          requestedAt: r.friendship.createdAt,
        })),
        sentRequests: sentRequests.map(r => ({
          id: r.friendship.id,
          username: r.addressee.username,
          sentAt: r.friendship.createdAt,
        })),
      });
    } catch (error: any) {
      console.error("Get friends error:", error);
      res.status(500).json({ error: "Failed to get friends" });
    }
  });

  app.post("/api/friends/request", authenticate, validateRequest(friendRequestSchema), async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/friends/request", 20)) return;

      const { phoneNumber: query } = req.body;

      const addressee =
        await storage.getUserByPhoneNumber(query) ||
        await storage.getUserByUsername(query);
      if (!addressee) {
        return res.status(404).json({ error: "User not found — try their phone number or username" });
      }

      if (addressee.id === req.user!.id) {
        return res.status(400).json({ error: "Cannot send friend request to yourself" });
      }

      const existingFriends = await storage.getFriends(req.user!.id);
      const alreadyFriends = existingFriends.some(f => f.friend.id === addressee.id);
      if (alreadyFriends) {
        return res.status(400).json({ error: "Already friends with this user" });
      }

      const friendship = await storage.sendFriendRequest(req.user!.id, addressee.id);
      
      await logAction(req, "friend_request_sent", "friends", friendship.id, {
        addresseeId: addressee.id,
      });

      // Push live alert to the recipient via WebSocket
      const recipientWs = connectedClients.get(addressee.id)?.ws;
      if (recipientWs && recipientWs.readyState === WebSocket.OPEN) {
        socketSessions.send(recipientWs, JSON.stringify({
          type: "friend_request",
          friendshipId: friendship.id,
          from: {
            username: req.user!.username,
            id: req.user!.id,
          },
        }));
      }

      res.status(201).json({
        message: "Friend request sent",
        friendship: {
          id: friendship.id,
          wavelength: friendship.wavelength,
          spectralBond: friendship.spectralBond,
          status: friendship.status,
        },
      });
    } catch (error: any) {
      console.error("Send friend request error:", error);
      await logAction(req, "friend_request_error", "friends", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Failed to send friend request" });
    }
  });

  app.post("/api/friends/accept", authenticate, validateRequest(friendActionSchema), async (req, res) => {
    try {
      const { friendshipId } = req.body;
      
      const friendship = await storage.getFriendship(friendshipId);
      if (!friendship) {
        return res.status(404).json({ error: "Friend request not found" });
      }

      if (friendship.addresseeId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to accept this request" });
      }

      if (friendship.status !== "pending") {
        return res.status(400).json({ error: "Request is not pending" });
      }

      const updated = await storage.acceptFriendRequest(friendshipId);

      // Derive deterministic bond channel from both users' spectral addresses
      let psiChannel: string | null = null;
      let wnspAddress: string | null = null;
      let bondWavelength: string | null = null;
      try {
        const requester = await storage.getUser(friendship.requesterId);
        if (requester) {
          const C_LIGHT_B = 299_792_458;
          const H_PLANCK_B = 6.626e-34;
          const NM_MIN_B = 380, NM_MAX_B = 780;
          const chA = deriveChannel(requester.username);
          const chB = deriveChannel(req.user!.username);
          const nmBond = Math.sqrt(chA.nm * chB.nm);
          const wdmBond = Math.min(255, Math.max(0, Math.round((nmBond - NM_MIN_B) * 255 / (NM_MAX_B - NM_MIN_B))));
          const oamBond = (chA.oam ^ chB.oam) % 50;
          const polBond = chA.pol === chB.pol ? chA.pol : "H";
          const freqBond = C_LIGHT_B / (nmBond * 1e-9);
          const energyBond = H_PLANCK_B * freqBond;
          psiChannel = `Ψ(${wdmBond},${oamBond},${polBond})`;
          wnspAddress = `wnsp://${psiChannel}/${requester.username}↔${req.user!.username}`;
          bondWavelength = nmBond.toFixed(4);
          await storage.updateFriendshipSpectral(updated.id, {
            wavelength: bondWavelength,
            spectralBond: energyBond.toExponential(6),
            psiChannel,
            wnspAddress,
          });
        }
      } catch (e) {
        console.error("[phonebook] bond derivation failed:", e);
      }
      
      await logAction(req, "friend_request_accepted", "friends", friendshipId, {
        requesterId: friendship.requesterId,
      });

      // Notify the requester via WebSocket that their request was accepted
      const requesterWs = connectedClients.get(friendship.requesterId)?.ws;
      if (requesterWs && requesterWs.readyState === WebSocket.OPEN) {
        socketSessions.send(requesterWs, JSON.stringify({
          type: "friend_accepted",
          friendshipId: updated.id,
          by: { username: req.user!.username, id: req.user!.id },
          psiChannel,
          wnspAddress,
        }));
      }

      res.json({
        message: "Friend request accepted",
        friendship: {
          id: updated.id,
          wavelength: bondWavelength ?? updated.wavelength,
          spectralBond: updated.spectralBond,
          psiChannel,
          wnspAddress,
          status: updated.status,
          acceptedAt: updated.acceptedAt,
        },
      });
    } catch (error: any) {
      console.error("Accept friend request error:", error);
      res.status(500).json({ error: "Failed to accept friend request" });
    }
  });

  app.post("/api/friends/reject", authenticate, validateRequest(friendActionSchema), async (req, res) => {
    try {
      const { friendshipId } = req.body;
      
      const friendship = await storage.getFriendship(friendshipId);
      if (!friendship) {
        return res.status(404).json({ error: "Friend request not found" });
      }

      if (friendship.addresseeId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to reject this request" });
      }

      await storage.rejectFriendRequest(friendshipId);
      
      await logAction(req, "friend_request_rejected", "friends", friendshipId);

      res.json({ message: "Friend request rejected" });
    } catch (error: any) {
      console.error("Reject friend request error:", error);
      res.status(500).json({ error: "Failed to reject friend request" });
    }
  });

  // ── Spectral Phone Book ────────────────────────────────────────────────────
  app.get("/api/phonebook", authenticate, async (req, res) => {
    try {
      const friends = await storage.getFriends(req.user!.id);
      const myChannel = deriveChannel(req.user!.username);
      const NM_MIN_PB = 380, NM_MAX_PB = 780;

      const entries = friends.map(({ friendship, friend }) => {
        const friendChannel = deriveChannel(friend.username);

        let psiChannel = friendship.psiChannel;
        let wnspAddress = friendship.wnspAddress;
        let wavelength = friendship.wavelength;

        // Compute on-the-fly for old friendships lacking stored bond data
        if (!psiChannel) {
          const nmBond = Math.sqrt(myChannel.nm * friendChannel.nm);
          const wdmBond = Math.min(255, Math.max(0, Math.round((nmBond - NM_MIN_PB) * 255 / (NM_MAX_PB - NM_MIN_PB))));
          const oamBond = (myChannel.oam ^ friendChannel.oam) % 50;
          const polBond = myChannel.pol === friendChannel.pol ? myChannel.pol : "H";
          psiChannel = `Ψ(${wdmBond},${oamBond},${polBond})`;
          const [nameA, nameB] = friendship.requesterId === req.user!.id
            ? [req.user!.username, friend.username]
            : [friend.username, req.user!.username];
          wnspAddress = `wnsp://${psiChannel}/${nameA}↔${nameB}`;
          wavelength = nmBond.toFixed(4);
        }

        const wdmBond = parseInt(psiChannel.match(/Ψ\((\d+)/)?.[1] ?? "200");
        const bondBand = getBand(wdmBond);

        return {
          friendshipId: friendship.id,
          friend: {
            id: friend.id,
            username: friend.username,
            wdm: friend.spectralWdm ?? friendChannel.wdm,
            oam: friend.spectralOam ?? friendChannel.oam,
            pol: friend.spectralPol ?? friendChannel.pol,
            nm: friendChannel.nm.toFixed(2),
            psi: friendChannel.psi,
            band: friendChannel.band,
          },
          bond: {
            psiChannel,
            wnspAddress,
            wavelength,
            band: bondBand,
          },
          acceptedAt: friendship.acceptedAt,
        };
      });

      res.json({
        myChannel: {
          wdm: req.user!.spectralWdm ?? myChannel.wdm,
          oam: req.user!.spectralOam ?? myChannel.oam,
          pol: req.user!.spectralPol ?? myChannel.pol,
          nm: myChannel.nm.toFixed(2),
          psi: myChannel.psi,
          band: myChannel.band,
        },
        entries,
        total: entries.length,
      });
    } catch (error: any) {
      console.error("Phonebook error:", error);
      res.status(500).json({ error: "Failed to load phonebook" });
    }
  });

  app.delete("/api/friends/:friendshipId", authenticate, async (req, res) => {
    try {
      const { friendshipId } = req.params;
      
      const friendship = await storage.getFriendship(friendshipId);
      if (!friendship) {
        return res.status(404).json({ error: "Friendship not found" });
      }

      if (friendship.requesterId !== req.user!.id && friendship.addresseeId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to remove this friend" });
      }

      await storage.removeFriend(friendshipId);
      
      await logAction(req, "friend_removed", "friends", friendshipId);

      res.json({ message: "Friend removed" });
    } catch (error: any) {
      console.error("Remove friend error:", error);
      res.status(500).json({ error: "Failed to remove friend" });
    }
  });

  // --------------------------------------------
  // LAMBDA MESSAGE ROUTES
  // --------------------------------------------

  const { pool: wavePool } = await import("./db");
  registerWalletWaveRoutes(app, wavePool, authenticate,
    (req,res) => checkRateLimit(req,res,"/api/messages/wave",30));

  app.post("/api/messages/send", authenticate, validateRequest(sendMessageSchema), async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/messages/send", 30)) return;

      const { recipientId, content, idempotencyKey, intensity = 32, cycles = 1 } = req.body;
      const recipientAddress = await walletWaveForUser(wavePool, recipientId);
      // Only text locked on the sender's device is accepted, so none is encoded or readable here.
      const delivery = await sendWalletWave(wavePool, req.user!, {
        recipientAddress, content, idempotencyKey: idempotencyKey ?? crypto.randomUUID(),
        intensity, cycles,
      }, (client, id) => requireLockedMessage(client, req.user!.id, id, content));
      const linked = (await wavePool.query("SELECT message_id FROM wave_communications WHERE id=$1", [delivery.id])).rows[0];
      const message = await storage.getLambdaMessage(linked.message_id);
      if (!message) throw new Error("Committed message projection unavailable");

      await logAction(req, "message_sent", "messages", message.id, {
        recipientId,
        commitment: delivery.commitment,
      });

      // Push live delivery via WebSocket to recipient and sender
      const wsPayload = JSON.stringify({
        type: "new_message",
        message: {
          id: message.id,
          senderId: message.senderId,
          recipientId: message.recipientId,
          content: message.content,
          wavelengthMin: message.wavelengthMin,
          wavelengthMax: message.wavelengthMax,
          spectralHash: message.spectralHash,
          totalLambdaMass: message.totalLambdaMass,
          isRead: false,
          createdAt: message.createdAt,
        },
      });
      const recipientWs = connectedClients.get(recipientId)?.ws;
      if (recipientWs && recipientWs.readyState === WebSocket.OPEN) {
        socketSessions.send(recipientWs, wsPayload);
      }
      const senderWs = connectedClients.get(req.user!.id)?.ws;
      if (senderWs && senderWs.readyState === WebSocket.OPEN) {
        socketSessions.send(senderWs, wsPayload);
      }

      res.status(201).json({
        message: "Message sent successfully",
        data: {
          id: message.id,
          recipientId: message.recipientId,
          hasEncoding: !!message.encodedFrames,
          totalLambdaMass: message.totalLambdaMass,
          commitment: delivery.commitment,
          blockNumber: delivery.blockNumber,
          createdAt: message.createdAt,
        },
      });
    } catch (error: any) {
      if (typeof error.status === "number") return res.status(error.status).json({ error: error.message });
      console.error("Send message error:", error);
      await logAction(req, "message_send_error", "messages", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Failed to send message" });
    }
  });

  app.get("/api/messages/inbox", authenticate, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const inbox = await storage.getInbox(req.user!.id, limit);

      res.json({
        messages: inbox.map(({ message, sender }) => ({
          id: message.id,
          sender: {
            id: sender.id,
            username: sender.username,
          },
          content: message.isDecoded ? message.content : null,
          hasEncoding: !!message.encodedFrames,
          totalLambdaMass: message.totalLambdaMass,
          isRead: message.isRead,
          isDecoded: message.isDecoded,
          createdAt: message.createdAt,
          readAt: message.readAt,
        })),
      });
    } catch (error: any) {
      console.error("Get inbox error:", error);
      res.status(500).json({ error: "Failed to get inbox" });
    }
  });

  app.get("/api/messages/sent", authenticate, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const sent = await storage.getSentMessages(req.user!.id, limit);

      res.json({
        messages: sent.map(({ message, recipient }) => ({
          id: message.id,
          recipient: {
            id: recipient.id,
            username: recipient.username,
          },
          content: message.content,
          hasEncoding: !!message.encodedFrames,
          totalLambdaMass: message.totalLambdaMass,
          isRead: message.isRead,
          createdAt: message.createdAt,
        })),
      });
    } catch (error: any) {
      console.error("Get sent messages error:", error);
      res.status(500).json({ error: "Failed to get sent messages" });
    }
  });

  app.get("/api/messages/thread/:userId", authenticate, async (req, res) => {
    try {
      const { userId } = req.params;
      const limit = Math.min(parseInt(req.query.limit as string) || 100, 200);
      const messages = await storage.getMessageThread(req.user!.id, userId, limit);
      const otherUser = await storage.getUser(userId);
      if (!otherUser) return res.status(404).json({ error: "User not found" });

      res.json({
        messages: messages.map(m => ({
          id: m.id,
          senderId: m.senderId,
          recipientId: m.recipientId,
          content: m.content,
          laneTag: m.laneTag,
          wavelengthMin: m.wavelengthMin,
          wavelengthMax: m.wavelengthMax,
          spectralHash: m.spectralHash,
          totalLambdaMass: m.totalLambdaMass,
          isRead: m.isRead,
          createdAt: m.createdAt,
        })),
        contact: { id: otherUser.id, username: otherUser.username },
        keys: {
          mine: await publishedMessageKey(wavePool, req.user!.id),
          contact: await publishedMessageKey(wavePool, userId),
        },
      });
    } catch (error: any) {
      console.error("Get thread error:", error);
      res.status(500).json({ error: "Failed to get thread" });
    }
  });

  app.get("/api/messages/unread-count", authenticate, async (req, res) => {
    try {
      const count = await storage.getUnreadCount(req.user!.id);
      res.json({ count });
    } catch (error: any) {
      console.error("Get unread count error:", error);
      res.status(500).json({ error: "Failed to get unread count" });
    }
  });

  app.get("/api/messages/:id", authenticate, async (req, res) => {
    try {
      const message = await storage.getLambdaMessage(req.params.id);
      if (!message) {
        return res.status(404).json({ error: "Message not found" });
      }

      if (message.senderId !== req.user!.id && message.recipientId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to view this message" });
      }

      const isRecipient = message.recipientId === req.user!.id;

      res.json({
        message: {
          id: message.id,
          senderId: message.senderId,
          recipientId: message.recipientId,
          content: message.isDecoded || message.senderId === req.user!.id ? message.content : null,
          encodedFrames: message.encodedFrames,
          totalLambdaMass: message.totalLambdaMass,
          spectralHash: message.spectralHash,
          wavelengthMin: message.wavelengthMin,
          wavelengthMax: message.wavelengthMax,
          intensity: message.intensity,
          cycles: message.cycles,
          isRead: message.isRead,
          isDecoded: message.isDecoded,
          createdAt: message.createdAt,
          readAt: message.readAt,
        },
        isRecipient,
        isSender: message.senderId === req.user!.id,
      });
    } catch (error: any) {
      console.error("Get message error:", error);
      res.status(500).json({ error: "Failed to get message" });
    }
  });

  app.post("/api/messages/:id/read", authenticate, async (req, res) => {
    try {
      const message = await storage.getLambdaMessage(req.params.id);
      if (!message) {
        return res.status(404).json({ error: "Message not found" });
      }

      if (message.recipientId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to mark this message as read" });
      }

      const linked = (await wavePool.query("SELECT id FROM wave_communications WHERE message_id=$1", [message.id])).rows[0];
      const acknowledged = linked ? await acknowledgeWalletWave(wavePool, req.user!, linked.id) : null;
      const updated = acknowledged ? await storage.getLambdaMessage(message.id) : await storage.markMessageAsRead(req.params.id);
      
      await logAction(req, "message_read", "messages", message.id);

      res.json({
        message: "Message marked as read",
        readAt: updated?.readAt,
        receipt: acknowledged?.receipt ?? null,
      });
    } catch (error: any) {
      if (typeof error.status === "number") return res.status(error.status).json({ error: error.message });
      console.error("Mark message read error:", error);
      res.status(500).json({ error: "Failed to mark message as read" });
    }
  });

  app.post("/api/messages/:id/decode", authenticate, async (req, res) => {
    try {
      const message = await storage.getLambdaMessage(req.params.id);
      if (!message) {
        return res.status(404).json({ error: "Message not found" });
      }

      if (message.recipientId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to decode this message" });
      }

      const linked = (await wavePool.query("SELECT id FROM wave_communications WHERE message_id=$1", [message.id])).rows[0];
      const acknowledged = linked ? await acknowledgeWalletWave(wavePool, req.user!, linked.id) : null;
      if (message.isDecoded) {
        return res.json({
          message: "Message already decoded",
          content: message.content,
          receipt: acknowledged?.receipt ?? null,
        });
      }

      const updated = await storage.markMessageAsDecoded(req.params.id);
      
      if (!message.isRead && !linked) {
        await storage.markMessageAsRead(req.params.id);
      }

      await logAction(req, "message_decoded", "messages", message.id);

      res.json({
        message: "Message decoded successfully",
        content: updated.content,
        encodedFrames: updated.encodedFrames,
        totalLambdaMass: updated.totalLambdaMass,
        spectralHash: updated.spectralHash,
        receipt: acknowledged?.receipt ?? null,
      });
    } catch (error: any) {
      if (typeof error.status === "number") return res.status(error.status).json({ error: error.message });
      console.error("Decode message error:", error);
      res.status(500).json({ error: "Failed to decode message" });
    }
  });

  // --------------------------------------------
  // VERSION ROUTES (Backward Compatibility v6-v10)
  // --------------------------------------------

  app.get("/api/versions", async (req, res) => {
    try {
      const versions = await storage.getVersions();
      res.json({ versions });
    } catch (error: any) {
      console.error("Get versions error:", error);
      res.status(500).json({ error: "Failed to get versions" });
    }
  });

  app.get("/api/versions/:version", async (req, res) => {
    try {
      const version = await storage.getVersion(req.params.version);
      if (!version) {
        return res.status(404).json({ error: "Version not found" });
      }
      res.json({ version });
    } catch (error: any) {
      console.error("Get version error:", error);
      res.status(500).json({ error: "Failed to get version" });
    }
  });

  // --------------------------------------------
  // AUDIT LOG ROUTES (Admin only)
  // --------------------------------------------

  app.get("/api/audit-logs", authenticate, async (req, res) => {
    try {
      if (req.user!.role !== "admin") {
        return res.status(403).json({ error: "Admin access required" });
      }
      
      const limit = Math.min(parseInt(req.query.limit as string) || 100, 1000);
      const userId = req.query.userId as string | undefined;
      
      const logs = await storage.getAuditLogs(userId, limit);
      
      res.json({ logs });
    } catch (error: any) {
      console.error("Get audit logs error:", error);
      res.status(500).json({ error: "Failed to get audit logs" });
    }
  });

  // --------------------------------------------
  // WNSP PROTOCOL ROUTES — Two-Layer Standard (CE + SE)
  // --------------------------------------------

  // Protocol information — describes both WNSP-CE and WNSP-SE standards
  // Hardware: spectrometer live readback (simulated reading)
  app.get("/api/hardware/spectrometer/read", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/hardware/spectrometer/read");
  });

  // ── WNSP Genesis Inscription — Bitcoin on-chain proof of NexusOS origin ─────
  const GENESIS = {
    inscriptionId: "ee8f6461ea2e39577b83350cb33c7bed0ae51ab1161a131369b054bb12939542i0",
    txid:          "ee8f6461ea2e39577b83350cb33c7bed0ae51ab1161a131369b054bb12939542",
    btcAddress:    "bc1pwp8a08guyncsq89yl3k4w9fwfa9efuv8penfw9aprxvlg6qr5u3qce6p6m",
    content:       "nexustech_wnsp://Ψ(52,3,V).btc",
    outputSats:    330,
    wnspUri:       "wnsp://Ψ(52,3,V)",
    psiChannel:    "Ψ(52,3,V)",
    wdm:           52,
    oam:           3,
    pol:           "V",
    wavelengthNm:  586.8085,
    band:          "YELLOW",
    freqTHz:       510.886,
    disclosedAt:   "2026-05-16",
    inscribedAt:   "2026-05-31",
    uniscanUrl:    "https://uniscan.cc/inscription/ee8f6461ea2e39577b83350cb33c7bed0ae51ab1161a131369b054bb12939542i0",
    mempoolUrl:    "https://mempool.space/tx/ee8f6461ea2e39577b83350cb33c7bed0ae51ab1161a131369b054bb12939542",
    ordinalUrl:    "https://ordinals.com/inscription/ee8f6461ea2e39577b83350cb33c7bed0ae51ab1161a131369b054bb12939542i0",
  };

  // Seed genesis entry into wnsp_registry on startup (idempotent)
  (async () => {
    try {
      const { db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      await db.execute(S`
        INSERT INTO wnsp_registry (
          wnsp_uri, psi_channel, wdm, oam, polarisation, wavelength_nm, band,
          label, ce_input, resource_type, resource_id,
          http_url, description, is_public, is_canonical
        ) VALUES (
          ${GENESIS.wnspUri}, ${GENESIS.psiChannel}, ${GENESIS.wdm}, ${GENESIS.oam},
          ${GENESIS.pol}, ${GENESIS.wavelengthNm}, ${GENESIS.band},
          'NexusOS Genesis Node', 'nexusos', 'system', 'genesis',
          'https://wnsp.io',
          ${'Bitcoin inscription ' + GENESIS.inscriptionId + ' — first public disclosure of wnsp://Ψ(52,3,V) on 2026-05-31'},
          true, true
        )
        ON CONFLICT (wnsp_uri) DO NOTHING
      `);
      console.log(`[Genesis] ✅ wnsp://Ψ(52,3,V) seeded in registry — inscription ${GENESIS.inscriptionId.slice(0, 16)}…`);
    } catch (e: any) {
      console.warn("[Genesis] Registry seed skipped:", e.message);
    }
  })();

  // GET /api/wnsp/genesis — returns Bitcoin inscription proof for the genesis node
  app.get("/api/wnsp/genesis", optionalAuth, (_req, res) => {
    res.json({ ok: true, genesis: GENESIS });
  });

  app.get("/api/wnsp/protocol", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/protocol");
  });

  app.get("/api/wnsp/sectors", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/sectors");
  });

  // WNSP-CE Layer 1: Character Encoding Standard (semantic layer)
  app.post("/api/wnsp/ce/encode", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/ce/encode");
  });

  app.post("/api/wnsp/ce/char", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/ce/char");
  });

  // WNSP-SE Layer 2: Spectral Encoding Standard (physical wave layer)
  app.post("/api/wnsp/se/encode", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/se/encode");
  });

  app.post("/api/wnsp/se/wavelength", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/se/wavelength");
  });

  app.post("/api/wnsp/transmit", optionalAuth, validateRequest(spectralEncodeSchema), (req, res) => {
    req.body = { content: req.body.text }; // Full WNSP stack (CE → SE): the encoder reads "content".
    secureProxyToSpectralAPI(req, res, "/api/wnsp/transmit");
  });

  // AI/OS Channel Coordination Layer
  app.post("/api/wnsp/agent/allocate", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/allocate");
  });

  app.post("/api/wnsp/agent/map", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/map");
  });

  // Visitors get a read-only count summary; agent registry detail needs an authorised account.
  app.get("/api/wnsp/agent/status", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/status", isCoordinatorOperator(req.user) ? undefined : publicAgentStatus);
  });

  app.post("/api/wnsp/agent/release", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/release");
  });

  // Message Bus
  app.post("/api/wnsp/bus/send", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/bus/send");
  });

  app.post("/api/wnsp/bus/dispatch", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/bus/dispatch");
  });

  app.post("/api/wnsp/bus/receive", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/bus/receive");
  });

  // Reading the bus (queue, inboxes, route log) needs an authorised account; visitors get counts only.
  app.get("/api/wnsp/bus/status", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/bus/status", isCoordinatorOperator(req.user) ? undefined : publicBusStatus);
  });

  app.get("/api/wnsp/channel/directions/:agentId", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, `/api/wnsp/channel/directions/${req.params.agentId}`);
  });

  app.post("/api/wnsp/quanta/oscillate", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/quanta/oscillate");
  });

  // Scheduler + Runtime Monitor
  app.post("/api/wnsp/agent/schedule", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/schedule");
  });

  app.post("/api/wnsp/agent/dispatch", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/dispatch");
  });

  app.get("/api/wnsp/agent/log", authenticate, requireCoordinatorOperator, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/agent/log");
  });

  // SE Simulation + Orthogonality Validation
  app.post("/api/wnsp/se/simulate", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/se/simulate");
  });

  app.get("/api/wnsp/se/orthogonality", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/se/orthogonality");
  });

  // ── WASCII Table & Lookup — computed natively, no Spectral API required ─────────
  // Formula: λ(nm) = 380 + (charCode % 128) / 128 × 400
  // Physics: f = c / λ,  E = h·f   (WNSP-CE v1.0 / WASCII v7)
  function buildWasciiTable() {
    const C = 299_792_458;          // m/s
    const H = 6.62607015e-34;       // J·s
    const BASE = 380.0;             // nm
    const BAND = 400.0;             // nm span
    const entries = [];
    // Printable ASCII 32 (space) through 126 (~)
    for (let code = 32; code <= 126; code++) {
      const char = String.fromCharCode(code);
      const wl   = BASE + (code % 128) / 128.0 * BAND;
      const freq = C / (wl * 1e-9);
      entries.push({
        char,
        wavelength_nm:  Math.round(wl * 1000) / 1000,
        frequency_hz:   Math.round(freq),
        energy_joules:  H * freq,
      });
    }
    return entries;
  }

  app.get("/api/wnsp/wascii/table", (_req, res) => {
    try {
      const table = buildWasciiTable();
      res.json({
        table,
        date:    new Date().toISOString().slice(0, 10),
        version: "v7",
        count:   table.length,
        formula: "λ(nm) = 380 + (charCode % 128) / 128 × 400",
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/wnsp/wascii/lookup", (req, res) => {
    try {
      const { char } = req.body as { char?: string };
      if (!char || char.length === 0) return res.status(400).json({ error: "char required" });
      const C = 299_792_458;
      const H = 6.62607015e-34;
      const code = char.charCodeAt(0);
      const wl   = 380.0 + (code % 128) / 128.0 * 400.0;
      const freq = C / (wl * 1e-9);
      res.json({
        char,
        wavelength_nm: Math.round(wl * 1000) / 1000,
        frequency_hz:  Math.round(freq),
        energy_joules: H * freq,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── WASCII v2.0 — Wave Density Spectral Vector ────────────────
  app.get("/api/wnsp/spectral-vector", (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/spectral-vector");
  });
  app.post("/api/wnsp/spectral-vector", (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/spectral-vector");
  });

  // ── WNSP Density Equation v1.0 ────────────────────────────────
  app.get("/api/wnsp/density", (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/density");
  });
  app.post("/api/wnsp/density", (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/wnsp/density");
  });

  // ── Kernel Component 1: Boot ──────────────────────────────────
  app.get("/api/kernel/boot", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/boot");
  });

  // ── Kernel Component 2: Persistent State ─────────────────────
  app.get("/api/kernel/state", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/state");
  });

  // ── Kernel Component 3: Authority Layer ──────────────────────
  app.get("/api/kernel/authority", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/authority");
  });
  app.post("/api/kernel/authority/check", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/authority/check");
  });

  // ── Kernel Component 4: Events / Interrupts ───────────────────
  app.get("/api/kernel/events", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/events");
  });
  app.post("/api/kernel/events/emit", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/events/emit");
  });

  // ── Kernel Component 5: Watchdog ─────────────────────────────
  app.get("/api/kernel/watchdog", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/watchdog");
  });
  app.post("/api/kernel/watchdog/scan", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/watchdog/scan");
  });

  // ── Kernel Overview ───────────────────────────────────────────
  app.get("/api/kernel/status", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/kernel/status");
  });

  // ── Nexus Photonic Development Environment ────────────────────
  app.post("/api/nexus/dev/encode", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/nexus/dev/encode");
  });
  app.post("/api/nexus/dev/build", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/nexus/dev/build");
  });
  app.get("/api/nexus/dev/spec", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/nexus/dev/spec");
  });

  // ── Stage B: Ψ Channel Lattice Identity — public lookup ─────────────────
  // GET /api/identity/channel/:psiChannel
  // Returns the ML-DSA-65 public key and metadata for any registered channel.
  // No authentication required — lattice pubkeys are public by design.
  app.get("/api/identity/channel/:psiChannel", async (req: Request, res: Response) => {
    try {
      const raw = decodeURIComponent(req.params.psiChannel);
      const match = raw.match(/[Ψ\u03A8]\((\d+),(\d+),([HVhv])\)/);
      if (!match) {
        return res.status(400).json({ error: "Invalid format. Expected Ψ(wdm,oam,pol) e.g. Ψ(1,1,H)" });
      }
      const [, wdmS, oamS, polS] = match;
      const { db: _idDb } = await import("./db");
      const { users: _idUsers } = await import("@shared/schema");
      const { and, eq: _idEq } = await import("drizzle-orm");

      const [found] = await _idDb.select({
        id:           _idUsers.id,
        username:     _idUsers.username,
        spectralNm:   _idUsers.spectralNm,
        spectralBand: _idUsers.spectralBand,
        spectralWdm:  _idUsers.spectralWdm,
        spectralOam:  _idUsers.spectralOam,
        spectralPol:  _idUsers.spectralPol,
        latticePubKey: _idUsers.latticePubKey,
      }).from(_idUsers).where(
        and(
          _idEq(_idUsers.spectralWdm, parseInt(wdmS)),
          _idEq(_idUsers.spectralOam, parseInt(oamS)),
          _idEq(_idUsers.spectralPol, polS.toUpperCase()),
        )
      );

      if (!found) {
        return res.status(404).json({ error: "No user registered on this channel", psiChannel: raw });
      }

      // If pubkey missing, derive it on-the-fly and backfill
      let pubKey = found.latticePubKey;
      if (!pubKey && found.spectralNm) {
        try {
          const { getPublicKey: _gp2 } = await import("./lattice-identity");
          pubKey = _gp2(found.id, found.spectralNm);
          storage.updateUserLatticeKey(found.id, pubKey).catch(() => {});
        } catch { pubKey = null; }
      }

      return res.json({
        psiChannel:   raw,
        wdm:          found.spectralWdm,
        oam:          found.spectralOam,
        pol:          found.spectralPol,
        wavelengthNm: found.spectralNm,
        band:         found.spectralBand,
        username:     found.username,
        latticePubKey: pubKey,
        sigScheme:    pubKey ? "ML-DSA-65/FIPS-204" : null,
        verified:     !!pubKey,
      });
    } catch (_identityErr: any) {
      console.error("[IdentityEndpoint] error:", _identityErr.message);
      res.status(500).json({ error: "Internal error resolving channel identity" });
    }
  });

  // SPECTRAL API PROXY ROUTES (Rate Limited & Logged)
  // --------------------------------------------

  app.get("/api/spectral/health", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/spectral/health");
  });

  app.get("/api/spectral/constants", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/spectral/constants");
  });

  app.get("/api/spectral/capacity", optionalAuth, (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/spectral/capacity");
  });

  app.post("/api/spectral/encode", optionalAuth, validateRequest(spectralEncodeSchema), (req, res) => {
    secureProxyToSpectralAPI(req, res, "/api/spectral/encode");
  });

  app.post("/api/spectral/char-to-wavelength", optionalAuth, (req, res) => {
    const charSchema = z.object({ char: z.string().length(1) });
    try {
      charSchema.parse(req.body);
      secureProxyToSpectralAPI(req, res, "/api/spectral/char-to-wavelength");
    } catch (error) {
      res.status(400).json({ error: "Invalid request: must provide a single character" });
    }
  });

  app.post("/api/spectral/wavelength-to-frequency", optionalAuth, (req, res) => {
    const waveSchema = z.object({ wavelength: z.number().positive() });
    try {
      waveSchema.parse(req.body);
      secureProxyToSpectralAPI(req, res, "/api/spectral/wavelength-to-frequency");
    } catch (error) {
      res.status(400).json({ error: "Invalid request: must provide a positive wavelength number" });
    }
  });

  // --------------------------------------------
  // K1 ORCHESTRATION API ROUTES (Simulated Runtime)
  // --------------------------------------------

  let k1RuntimeState = {
    version: "7.1.0",
    runtime_id: "K1-NEXUS-001",
    tick: 0,
    state: "synchronized",
    state_description: "All substrates synchronized",
    operational_substrate: {
      state: "active",
      coherence: 0.96,
      n_modes: 8,
      n_bosons: 1024,
      total_energy: 1.2e15,
      lambda_mass: 7.37e-51
    },
    nlse_substrate: {
      version: "4.0",
      state: "stable",
      load_ratio: 0.73,
      phase_ratio: 0.91,
      soliton_order: 3,
      is_stable: true,
      lambda_modes: 8
    },
    coordination: {
      sync_quality: 0.94,
      harmonic_locks: 7,
      average_lock_quality: 0.89,
      resonance_strength: 0.87
    },
    telemetry_entries: 0
  };

  app.get("/api/k1/status", optionalAuth, (req, res) => {
    res.json(k1RuntimeState);
  });

  app.post("/api/k1/evolve", optionalAuth, (req, res) => {
    k1RuntimeState.tick++;
    k1RuntimeState.telemetry_entries += Math.floor(Math.random() * 10) + 5;
    k1RuntimeState.coordination.sync_quality = Math.min(0.99, k1RuntimeState.coordination.sync_quality + (Math.random() - 0.4) * 0.02);
    k1RuntimeState.coordination.resonance_strength = Math.min(0.99, k1RuntimeState.coordination.resonance_strength + (Math.random() - 0.4) * 0.02);
    k1RuntimeState.operational_substrate.coherence = Math.min(0.99, Math.max(0.7, k1RuntimeState.operational_substrate.coherence + (Math.random() - 0.45) * 0.03));
    k1RuntimeState.operational_substrate.total_energy *= (1 + (Math.random() - 0.5) * 0.05);
    k1RuntimeState.nlse_substrate.load_ratio = Math.min(0.99, Math.max(0.5, k1RuntimeState.nlse_substrate.load_ratio + (Math.random() - 0.5) * 0.05));
    res.json({ success: true, tick: k1RuntimeState.tick, status: k1RuntimeState });
  });

  app.get("/api/k1/telemetry", optionalAuth, (req, res) => {
    const substrateIds = ["operational", "nlse", "coordination", "telemetry"];
    res.json({
      entries: k1RuntimeState.telemetry_entries,
      recent: Array.from({ length: 10 }, (_, i) => ({
        timestamp: Date.now() - i * 1000,
        substrate: substrateIds[i % 4],
        event: "coherence_sample",
        value: Math.random() * 0.1 + 0.9
      }))
    });
  });

  app.post("/api/k1/reset", optionalAuth, (req, res) => {
    k1RuntimeState = {
      version: "7.1.0",
      runtime_id: "K1-NEXUS-001",
      tick: 0,
      state: "synchronized",
      state_description: "All substrates synchronized",
      operational_substrate: {
        state: "active",
        coherence: 0.96,
        n_modes: 8,
        n_bosons: 1024,
        total_energy: 1.2e15,
        lambda_mass: 7.37e-51
      },
      nlse_substrate: {
        version: "4.0",
        state: "stable",
        load_ratio: 0.73,
        phase_ratio: 0.91,
        soliton_order: 3,
        is_stable: true,
        lambda_modes: 8
      },
      coordination: {
        sync_quality: 0.94,
        harmonic_locks: 7,
        average_lock_quality: 0.89,
        resonance_strength: 0.87
      },
      telemetry_entries: 0
    };
    res.json({ success: true, message: "K1 Runtime reset to initial state" });
  });

  // --------------------------------------------
  // POWER EXTRACTION SIMULATOR SYNC ROUTES (Simulated)
  // --------------------------------------------

  let simulatorState = { 
    power_output: 1.2e12, 
    efficiency: 0.87, 
    status: "RUNNING",
    energy_pool: 5.2e18,
    contributions: 147
  };

  app.get("/api/k1/simulator/sync", optionalAuth, (req, res) => {
    res.json({
      backend_coherence: k1RuntimeState.operational_substrate.coherence,
      energy_pool: simulatorState.energy_pool,
      lambda_mass: k1RuntimeState.operational_substrate.lambda_mass,
      k1_tick: k1RuntimeState.tick,
      k1_state: k1RuntimeState.state,
      sync_quality: k1RuntimeState.coordination.sync_quality,
      resonance_strength: k1RuntimeState.coordination.resonance_strength,
      simulator_stats: {
        total_harvested_energy: simulatorState.power_output,
        contributions: simulatorState.contributions
      }
    });
  });

  app.post("/api/k1/simulator/inject", optionalAuth, (req, res) => {
    const { harvested_energy, instant_power, coherence, harvester_count } = req.body;
    
    const energyToAdd = harvested_energy || instant_power || 1e6;
    simulatorState.power_output += energyToAdd;
    simulatorState.energy_pool += energyToAdd * 0.1;
    simulatorState.contributions += 1;
    simulatorState.efficiency = Math.min(0.99, simulatorState.efficiency + 0.001);
    
    k1RuntimeState.tick++;
    k1RuntimeState.operational_substrate.coherence = Math.min(0.99, 
      k1RuntimeState.operational_substrate.coherence * 0.99 + (coherence || 0.85) * 0.01);
    k1RuntimeState.coordination.resonance_strength = Math.min(0.99,
      k1RuntimeState.coordination.resonance_strength + 0.002);
    
    res.json({ 
      success: true, 
      energy_added: energyToAdd,
      contributions: simulatorState.contributions,
      state: simulatorState 
    });
  });

  app.post("/api/k1/simulator/reset", optionalAuth, (req, res) => {
    simulatorState = { 
      power_output: 1.2e12, 
      efficiency: 0.87, 
      status: "RUNNING",
      energy_pool: 5.2e18,
      contributions: 147
    };
    res.json({ success: true, message: "Simulator reset" });
  });

  // --------------------------------------------
  // CZC CATCH BASIN API ROUTES
  // --------------------------------------------

  const CZC_CONSTANTS = {
    baseCoherence: 0.9999,
    iterations: 44,
    goldenAngle: 137.5,
    firstOscillation: 555e12,
    impedance: 376.730313668,
    phi: 1.618033988749895,
    planck: 6.62607015e-34,
    c: 299792458,
  };

  let czcBasinState = {
    level: 0,
    coherence: 0,
    iterations: 0,
    flowRate: 0,
    pressure: 0,
    temperature: 293.15,
    entropy: 1.0,
    stability: "unstable" as "stable" | "transitioning" | "unstable",
    correctionEvents: [] as Array<{
      id: number;
      iteration: number;
      type: string;
      magnitude: number;
      coherenceBefore: number;
      coherenceAfter: number;
      timestamp: number;
    }>,
    boundApplications: [] as string[],
    lastSync: 0,
  };

  const calculateCZC = (iterations: number, filterStrength: number = CZC_CONSTANTS.baseCoherence): number => {
    return Math.pow(filterStrength, iterations);
  };

  app.get("/api/czc/status", optionalAuth, (req, res) => {
    res.json({
      ...czcBasinState,
      targetCoherence: calculateCZC(44, CZC_CONSTANTS.baseCoherence),
      constants: CZC_CONSTANTS,
    });
  });

  app.get("/api/czc/coherence", optionalAuth, (req, res) => {
    const iterations = parseInt(req.query.iterations as string) || 44;
    const filterStrength = parseFloat(req.query.filterStrength as string) || CZC_CONSTANTS.baseCoherence;
    
    const coherence = calculateCZC(iterations, filterStrength);
    const entropy = coherence > 0 && coherence < 1 
      ? -coherence * Math.log2(coherence) - (1 - coherence) * Math.log2(1 - coherence)
      : (coherence <= 0 ? 1 : 0);
    
    res.json({
      iterations,
      filterStrength,
      coherence,
      coherencePercent: coherence * 100,
      entropy,
      lambdaMass: (CZC_CONSTANTS.planck * CZC_CONSTANTS.firstOscillation) / (CZC_CONSTANTS.c ** 2),
    });
  });

  app.post("/api/czc/iterate", optionalAuth, (req, res) => {
    const { inputRate = 1, filterStrength = CZC_CONSTANTS.baseCoherence, autoCorrect = true } = req.body;
    
    czcBasinState.iterations++;
    const baseCoherence = calculateCZC(czcBasinState.iterations, filterStrength);
    
    const phaseNoise = (Math.random() - 0.5) * 0.001;
    const amplitudeNoise = (Math.random() - 0.5) * 0.0005;
    let coherence = baseCoherence + phaseNoise + amplitudeNoise;
    
    if (autoCorrect && coherence < baseCoherence) {
      const correctionTypes = ["phase", "amplitude", "frequency", "impedance"];
      const type = correctionTypes[Math.floor(Math.random() * correctionTypes.length)];
      const magnitude = Math.random() * 0.001 + 0.0001;
      const coherenceBefore = coherence;
      coherence = Math.min(1, coherence + magnitude * (1 - coherence));
      
      const event = {
        id: Date.now(),
        iteration: czcBasinState.iterations,
        type,
        magnitude,
        coherenceBefore,
        coherenceAfter: coherence,
        timestamp: Date.now(),
      };
      czcBasinState.correctionEvents = [...czcBasinState.correctionEvents.slice(-43), event];
    }
    
    coherence = Math.max(0, Math.min(1, coherence));
    
    czcBasinState.level = Math.min(100, czcBasinState.level + inputRate * (1 - czcBasinState.level / 100));
    czcBasinState.coherence = coherence;
    czcBasinState.flowRate = inputRate * coherence;
    czcBasinState.pressure = czcBasinState.level * coherence * 1.5;
    czcBasinState.temperature = 293.15 - (coherence * 20);
    czcBasinState.entropy = coherence > 0 && coherence < 1 
      ? -coherence * Math.log2(coherence) - (1 - coherence) * Math.log2(1 - coherence)
      : (coherence <= 0 ? 1 : 0);
    
    if (coherence > 0.99) czcBasinState.stability = "stable";
    else if (coherence > 0.9) czcBasinState.stability = "transitioning";
    else czcBasinState.stability = "unstable";
    
    res.json({
      success: true,
      state: czcBasinState,
    });
  });

  app.post("/api/czc/bind", optionalAuth, (req, res) => {
    const { applicationId, requiredCoherence } = req.body;
    
    if (!applicationId) {
      return res.status(400).json({ error: "Application ID required" });
    }
    
    if (czcBasinState.coherence >= (requiredCoherence || 0.85)) {
      if (!czcBasinState.boundApplications.includes(applicationId)) {
        czcBasinState.boundApplications.push(applicationId);
      }
      res.json({
        success: true,
        message: `Application ${applicationId} bound to CZC basin`,
        boundApplications: czcBasinState.boundApplications,
        coherence: czcBasinState.coherence,
      });
    } else {
      res.status(400).json({
        error: "Insufficient coherence",
        required: requiredCoherence,
        current: czcBasinState.coherence,
      });
    }
  });

  app.post("/api/czc/unbind", optionalAuth, (req, res) => {
    const { applicationId } = req.body;
    
    czcBasinState.boundApplications = czcBasinState.boundApplications.filter(id => id !== applicationId);
    
    res.json({
      success: true,
      message: `Application ${applicationId} unbound from CZC basin`,
      boundApplications: czcBasinState.boundApplications,
    });
  });

  app.post("/api/czc/sync", optionalAuth, (req, res) => {
    const { source, coherence, iterations, stability } = req.body;
    
    czcBasinState.lastSync = Date.now();
    
    k1RuntimeState.operational_substrate.coherence = Math.min(0.99,
      k1RuntimeState.operational_substrate.coherence * 0.9 + (coherence || czcBasinState.coherence) * 0.1);
    k1RuntimeState.coordination.sync_quality = Math.min(0.99,
      k1RuntimeState.coordination.sync_quality + 0.005);
    
    res.json({
      success: true,
      message: `CZC synced from ${source || 'unknown'}`,
      k1_coherence: k1RuntimeState.operational_substrate.coherence,
      k1_sync_quality: k1RuntimeState.coordination.sync_quality,
      czc_coherence: czcBasinState.coherence,
      lastSync: czcBasinState.lastSync,
    });
  });

  app.post("/api/czc/reset", optionalAuth, (req, res) => {
    czcBasinState = {
      level: 0,
      coherence: 0,
      iterations: 0,
      flowRate: 0,
      pressure: 0,
      temperature: 293.15,
      entropy: 1.0,
      stability: "unstable",
      correctionEvents: [],
      boundApplications: [],
      lastSync: 0,
    };
    res.json({ success: true, message: "CZC Catch Basin reset" });
  });

  app.get("/api/czc/applications", optionalAuth, (req, res) => {
    const applications = [
      { id: "vacuum-extraction", name: "Vacuum Energy Extraction", requiredCoherence: 0.95, category: "energy" },
      { id: "photonic-logic", name: "Photonic Logic Gates", requiredCoherence: 0.90, category: "computing" },
      { id: "spectral-relay", name: "Spectral Relay Mesh", requiredCoherence: 0.85, category: "communication" },
      { id: "gravity-decorrelation", name: "Gravity De-correlation", requiredCoherence: 0.99, category: "gravitational" },
      { id: "oam-qubits", name: "OAM Qubit Registers", requiredCoherence: 0.92, category: "computing" },
      { id: "lambda-substrate", name: "Lambda Computing Substrate", requiredCoherence: 0.88, category: "computing" },
    ];
    
    res.json({
      applications: applications.map(app => ({
        ...app,
        bound: czcBasinState.boundApplications.includes(app.id),
        canBind: czcBasinState.coherence >= app.requiredCoherence,
      })),
      currentCoherence: czcBasinState.coherence,
    });
  });

  // --------------------------------------------
  // FILE UPLOAD ROUTES
  // --------------------------------------------

  app.post("/api/files/upload", optionalAuth, async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/files/upload", 50)) return;

      const { filename, originalName, mimeType, size, content } = req.body;
      
      if (!filename || typeof filename !== "string") {
        return res.status(400).json({ error: "Missing or invalid filename" });
      }
      if (!originalName || typeof originalName !== "string") {
        return res.status(400).json({ error: "Missing or invalid originalName" });
      }
      if (!mimeType || typeof mimeType !== "string") {
        return res.status(400).json({ error: "Missing or invalid mimeType" });
      }
      if (typeof size !== "number" || size <= 0) {
        return res.status(400).json({ error: "Missing or invalid size" });
      }

      if (size > 10 * 1024 * 1024) {
        return res.status(400).json({ error: "File too large (max 10MB)" });
      }

      // Files ≤ 5 MB (and anonymous uploads) are free. Larger files by signed-in
      // users pay the existing upload fee, expressed in sats and posted publicly.
      const uploadFeeSats = req.user ? serviceFeeSats("file_upload", req.user.spectralWdm ?? 200, { sizeBytes: size }) : 0n;

      const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 255);
      const sanitizedOriginalName = originalName.replace(/[<>:"/\\|?*]/g, "_").slice(0, 255);

      // Wavelength derived from uploader's actual spectral channel
      const uploaderWdm2  = req.user?.spectralWdm ?? 200;
      const uploadPhysics = calcFee("upload_mb", uploaderWdm2, { fileSizeBytes: size });
      const wavelengthMin = uploadPhysics.wavelengthNm - 10;
      const wavelengthMax = uploadPhysics.wavelengthNm + 10;
      const frequencyAvg = (3e8) / (((wavelengthMin + wavelengthMax) / 2) * 1e-9);
      
      const spectralChars = String(content || originalName).slice(0, 64);
      const spectralSignature = spectralChars.split("").map((char) => {
        const code = char.charCodeAt(0);
        const wavelength = 380 + (code % 95) * 4.2;
        return wavelength.toFixed(1);
      }).join(",");

      const storeUpload = async () => {
        const file = await storage.createUploadedFile({
          userId: req.user?.id || undefined,
          filename: sanitizedFilename,
          originalName: sanitizedOriginalName,
          mimeType: mimeType.slice(0, 100),
          size,
          spectralSignature,
          wavelengthMin: wavelengthMin.toString(),
          wavelengthMax: wavelengthMax.toString(),
          frequencyAvg: frequencyAvg.toString(),
          encodedData: content ? String(content).slice(0, 1000) : undefined,
          status: "processing",
        });

        await logAction(req, "file_uploaded", "files", file.id, {
          filename: originalName,
          size,
          mimeType,
        });

        afterWalletCommit(() => { setTimeout(async () => {
          try {
            await storage.updateUploadedFileStatus(file.id, "encoded");
          } catch (e) {
            console.error("Failed to update file status:", e);
          }
        }, 2000 + Math.random() * 3000); });
        return file;
      };
      let uploadFeeReceipt: unknown = null, file: Awaited<ReturnType<typeof storeUpload>>;
      if (uploadFeeSats > 0n) {
        const paid = await withServiceFee(req, res, { service: "file_upload", amountSats: uploadFeeSats,
          action: { originalName: sanitizedOriginalName, mimeType: mimeType.slice(0, 100), size } }, storeUpload);
        if (!paid) return;
        file = paid.result; uploadFeeReceipt = paid.fee;
      } else file = await storeUpload();

      res.status(201).json({
        message: "File uploaded successfully",
        fee: uploadFeeSats > 0n ? { sats: uploadFeeSats.toString(), receipt: uploadFeeReceipt } : { sats: "0" },
        file: {
          id: file.id,
          filename: file.filename,
          originalName: file.originalName,
          mimeType: file.mimeType,
          size: file.size,
          spectralSignature: file.spectralSignature,
          wavelengthRange: [wavelengthMin, wavelengthMax],
          frequencyAvg,
          status: file.status,
          createdAt: file.createdAt,
        },
      });
    } catch (error: any) {
      console.error("File upload error:", error);
      await logAction(req, "file_upload_error", "files", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "File upload failed" });
    }
  });

  app.get("/api/files", optionalAuth, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const files = await storage.getUploadedFiles(req.user?.id, limit);
      
      res.json({
        files: files.map(f => ({
          id: f.id,
          filename: f.filename,
          originalName: f.originalName,
          mimeType: f.mimeType,
          size: f.size,
          spectralSignature: f.spectralSignature,
          wavelengthRange: [f.wavelengthMin, f.wavelengthMax],
          frequencyAvg: f.frequencyAvg,
          status: f.status,
          createdAt: f.createdAt,
        })),
      });
    } catch (error: any) {
      console.error("Get files error:", error);
      res.status(500).json({ error: "Failed to get files" });
    }
  });

  app.get("/api/files/:fileId", optionalAuth, async (req, res) => {
    try {
      const file = await storage.getUploadedFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }
      
      res.json({
        file: {
          id: file.id,
          filename: file.filename,
          originalName: file.originalName,
          mimeType: file.mimeType,
          size: file.size,
          spectralSignature: file.spectralSignature,
          wavelengthRange: [file.wavelengthMin, file.wavelengthMax],
          frequencyAvg: file.frequencyAvg,
          encodedData: file.encodedData,
          status: file.status,
          createdAt: file.createdAt,
        },
      });
    } catch (error: any) {
      console.error("Get file error:", error);
      res.status(500).json({ error: "Failed to get file" });
    }
  });

  app.delete("/api/files/:fileId", authenticate, async (req, res) => {
    try {
      const file = await storage.getUploadedFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }

      if (file.userId && file.userId !== req.user!.id && req.user!.role !== "admin") {
        return res.status(403).json({ error: "Not authorized to delete this file" });
      }

      await storage.deleteUploadedFile(req.params.fileId);
      await logAction(req, "file_deleted", "files", req.params.fileId);

      res.json({ message: "File deleted successfully" });
    } catch (error: any) {
      console.error("Delete file error:", error);
      res.status(500).json({ error: "Failed to delete file" });
    }
  });

  // --------------------------------------------
  // SECURE DOCUMENTS ROUTES
  // --------------------------------------------

  app.get("/api/secure-documents/upload-url", authenticate, async (req, res) => {
    try {
      const { ObjectStorageService } = await import("./objectStorage");
      const storageService = new ObjectStorageService();
      const url = await storageService.getObjectEntityUploadURL();
      res.json({ url });
    } catch (error: any) {
      console.error("Get upload URL error:", error);
      res.status(500).json({ error: error.message || "Failed to get upload URL" });
    }
  });

  app.get("/api/secure-documents", authenticate, async (req, res) => {
    try {
      const documents = await storage.getSecureDocuments(req.user!.id);
      res.json({ documents });
    } catch (error: any) {
      console.error("Get secure documents error:", error);
      res.status(500).json({ error: "Failed to get documents" });
    }
  });

  app.post("/api/secure-documents", authenticate, async (req, res) => {
    try {
      const { filename, originalName, size, objectPath } = req.body;
      
      if (!filename || typeof filename !== "string") {
        return res.status(400).json({ error: "Missing or invalid filename" });
      }
      if (!originalName || typeof originalName !== "string") {
        return res.status(400).json({ error: "Missing or invalid originalName" });
      }
      if (typeof size !== "number" || size <= 0) {
        return res.status(400).json({ error: "Missing or invalid size" });
      }
      if (!objectPath || typeof objectPath !== "string") {
        return res.status(400).json({ error: "Missing or invalid objectPath" });
      }
      
      if (!originalName.toLowerCase().endsWith(".docx")) {
        return res.status(400).json({ error: "Only DOCX files are allowed" });
      }
      
      if (size > 52428800) {
        return res.status(400).json({ error: "File too large (max 50MB)" });
      }
      
      // Existing document fee, expressed in sats and posted publicly to the
      // public reserve atomically with document creation.
      const docCreatorWdm = req.user!.spectralWdm ?? 200;
      const docFee        = calcFee("document_create", docCreatorWdm);
      const docFeeSats    = serviceFeeSats("document_create", docCreatorWdm);

      // Physics wavelength derived from sender's actual channel (not filename)
      const wavelength = docFee.wavelengthNm;
      const frequency  = docFee.frequencyHz;
      const energy     = docFee.energyJ;
      const timestamp  = Date.now().toString(36);
      const energyHash = `Λ${energy.toExponential(6)}_${timestamp}_${req.user!.id.slice(0, 8)}`;
      const lambdaSignature = `WNSP-Λ-${wavelength.toFixed(4)}nm-${frequency.toExponential(4)}Hz-${timestamp}`;

      // ── Stage A: ML-DSA-65 post-quantum lattice signature ──────────────
      // Signs a deterministic message covering userId + physics params +
      // document identity so the signature cannot be detached and reused.
      let latticePubKey: string | undefined;
      let latticeSig:    string | undefined;
      let sigScheme      = "WNSP-SIG-v1";
      try {
        const msg     = documentMessage(req.user!.id, lambdaSignature, originalName, energyHash);
        const lattice = latticeSign(req.user!.id, wavelength, msg);
        latticePubKey = lattice.publicKey;
        latticeSig    = lattice.signature;
        sigScheme     = `WNSP-SIG-v2::${lattice.scheme}`;
      } catch (latticeErr: any) {
        // Non-fatal — fall back to physics-only signing so documents still save
        console.error("[LatticeID] Sign failed (non-fatal):", latticeErr.message);
      }
      // ────────────────────────────────────────────────────────────────────

      const paid = await withServiceFee(req, res, { service: "document_create", amountSats: docFeeSats,
        action: { originalName, size, objectPath } }, async () => {
        const document = await storage.createSecureDocument({
          userId: req.user!.id,
          filename,
          originalName,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          size,
          objectPath,
          lambdaSignature,
          wavelength: wavelength.toString(),
          frequency: frequency.toString(),
          energyHash,
          isVerified: true,
          encryptionStatus: "encrypted",
          latticePubKey,
          latticeSig,
          sigScheme,
        });

        await logAction(req, "secure_document_created", "secure_documents", document.id, {
          filename: originalName,
          size,
        });
        return document;
      });
      if (!paid) return;
      const document = paid.result;
      res.status(201).json({ document, fee: { sats: docFeeSats.toString(), receipt: paid.fee } });
    } catch (error: any) {
      console.error("Create secure document error:", error);
      await logAction(req, "secure_document_create_error", "secure_documents", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Failed to create secure document" });
    }
  });

  app.post("/api/secure-documents/:docId/verify", authenticate, async (req, res) => {
    try {
      const doc = await storage.getSecureDocument(req.params.docId);
      if (!doc) {
        return res.status(404).json({ error: "Document not found" });
      }

      if (doc.userId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to verify this document" });
      }

      const wavelength = parseFloat(doc.wavelength);
      const frequency = parseFloat(doc.frequency);
      const expectedFrequency = (3e8) / (wavelength * 1e-9);
      const frequencyMatch = Math.abs(frequency - expectedFrequency) / expectedFrequency < 0.001;
      
      const planckConstant = 6.62607015e-34;
      const energy = planckConstant * frequency;
      const energyHashValid = doc.energyHash.startsWith("Λ") && doc.energyHash.includes(energy.toExponential(6).slice(0, 8));

      // ── Stage A: ML-DSA-65 lattice verification ─────────────────────────
      let latticeValid: boolean | null = null;
      if (doc.latticePubKey && doc.latticeSig) {
        try {
          const msg = documentMessage(doc.userId, doc.lambdaSignature, doc.originalName, doc.energyHash);
          // Step 1: signature integrity — does the sig verify against the stored pubKey?
          const sigOk = latticeVerify(doc.latticePubKey, doc.latticeSig, msg);
          // Step 2: canonical identity check — does the stored pubKey match the
          // freshly re-derived channel key?  Detects DB-level forgery where an
          // attacker replaces both pubKey + sig with their own valid pair.
          const canonicalPub = latticeGetPublicKey(doc.userId, wavelength);
          const pubKeyMatch  = doc.latticePubKey === canonicalPub;
          latticeValid = sigOk && pubKeyMatch;
          if (!pubKeyMatch) {
            console.warn("[LatticeID] Canonical pubKey mismatch on doc", doc.id, "— possible DB-level tampering");
          }
        } catch (e: any) {
          console.error("[LatticeID] Verify error (non-fatal):", e.message);
          latticeValid = false;
        }
      }
      // ────────────────────────────────────────────────────────────────────

      const isValid = frequencyMatch && energyHashValid && (latticeValid === null || latticeValid === true);

      await storage.updateSecureDocumentVerification(doc.id, isValid);

      await logAction(req, "secure_document_verified", "secure_documents", doc.id, {
        isValid,
        wavelength,
        frequency,
      });

      res.json({
        isValid,
        document: { ...doc, isVerified: isValid },
        verification: {
          physicsCoherence: frequencyMatch && energyHashValid,
          lattice: latticeValid === null ? "not-signed" : latticeValid ? "valid" : "invalid",
          scheme: doc.sigScheme ?? "WNSP-SIG-v1",
        },
      });
    } catch (error: any) {
      console.error("Verify secure document error:", error);
      res.status(500).json({ error: "Failed to verify document" });
    }
  });

  // Band authority for a document: derived from its creation wavelength.
  // Returns the refusal body, or null when the reader holds enough authority.
  const documentAuthorityRefusal = (doc: { wavelength: string }, readerWdm: number) => {
    const docNm  = parseFloat(doc.wavelength);
    const docWdm = Math.round((docNm - 380) / ((780 - 380) / 255));
    const docBand = getBand(Math.max(0, Math.min(255, docWdm)));
    if (hasAuthority(readerWdm, docBand)) return null;
    return {
      error: `This document requires ${docBand}-band authority`,
      required: docBand,
      yourBand: getBand(readerWdm),
      physics: { documentNm: docNm, documentBand: docBand, readerNm: 380 + readerWdm * ((780 - 380) / 255) },
    };
  };
  // A paid read unlocks the document for the paying reader for this long.
  const PAID_READ_ACCESS_MS = 24 * 60 * 60 * 1000;
  // Build an RFC 6266 Content-Disposition attachment header with an ASCII
  // fallback and UTF-8 filename*, stripping control characters so stored file
  // names cannot break or inject response headers.
  const formatAttachmentDisposition = (originalName: unknown): string => {
    const raw = typeof originalName === "string" ? originalName : "";
    const cleaned = Buffer.from(raw, "utf8")
      .toString("utf8")
      .replace(/[\x00-\x1f\x7f]+/g, " ")
      .trim();
    const base = cleaned || "document";
    const asciiFallback = base
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\;/]/g, "_")
      .trim()
      .replace(/^[._\s]+$/, "") || "document";
    const encoded = encodeURIComponent(base).replace(
      /[!'()*]/g,
      (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
  };

  // Exact current price of reading someone else's document. Read-only; charges nothing.
  app.get("/api/secure-documents/:docId/read-quote", authenticate, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const doc = await storage.getSecureDocument(req.params.docId);
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (doc.userId === req.user!.id) return res.json({ owner: true, amountSats: "0", notice: "You own this document; downloading it is free." });
      const readerWdm = req.user!.spectralWdm ?? 255;
      const refusal = documentAuthorityRefusal(doc, readerWdm);
      if (refusal) return res.status(403).json(refusal);
      const creator = await storage.getWallet(doc.userId);
      if (!creator) return res.status(423).json({ error: "The document creator has no wallet that can be paid; this document cannot be read now." });
      const amount = documentReadSats(readerWdm);
      const split = paidReadSplit(amount);
      res.json({
        owner: false, service: "document_read", docId: doc.id, originalName: doc.originalName, size: doc.size,
        amountSats: amount.toString(), payTo: creator.address, creatorSats: split.seller.toString(),
        reserve: PUBLIC_RESERVE_ADDRESS, reserveSats: split.reserve.toString(), asset: "SATS",
        accessHours: PAID_READ_ACCESS_MS / 3_600_000,
        notice: "Paid from your internal sats: 90% to the creator's wallet and 10% to the public reserve. Recorded publicly by wallet address in Explorer with a downloadable .wlsproof and block link.",
      });
    } catch (error: any) {
      console.error("Secure document read quote error:", error);
      res.status(503).json({ error: "The read price could not be quoted. Nothing was charged." });
    }
  });

  // Paid read: the reader pays the creator (90%) and public reserve (10%) through
  // the internal finance workflow, atomically with the access it grants. The
  // response carries the receipt; the file is then fetched with that receipt.
  app.post("/api/secure-documents/:docId/read", authenticate, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const doc = await storage.getSecureDocument(req.params.docId);
      if (!doc) return res.status(404).json({ error: "Document not found", outcome: "not_posted" });
      if (doc.userId === req.user!.id) return res.status(400).json({ error: "You own this document; download it directly. Nothing was charged.", outcome: "not_posted" });
      const readerWdm = req.user!.spectralWdm ?? 255;
      const refusal = documentAuthorityRefusal(doc, readerWdm);
      if (refusal) return res.status(403).json({ ...refusal, outcome: "not_posted" });
      const creator = await storage.getWallet(doc.userId);
      if (!creator) return res.status(423).json({ error: "The document creator has no wallet that can be paid. Nothing was charged.", outcome: "not_posted" });
      // Confirm the file exists before anything can be charged.
      const { ObjectStorageService } = await import("./objectStorage");
      await new ObjectStorageService().getObjectEntityFile(doc.objectPath);
      const reference = paidReadReference("document_read", doc.id);
      const paid = await withPaidRead(req, res, { service: "document_read", amountSats: documentReadSats(readerWdm),
        seller: creator.address, reference }, async () => {
        await logAction(req, "secure_document_read_paid", "secure_documents", doc.id, {});
        return { docId: doc.id };
      });
      if (!paid) return;
      res.json({ docId: doc.id, receipt: paid.fee,
        downloadUrl: `/api/secure-documents/${doc.id}/download?receipt=${paid.fee.receiptId}` });
    } catch (error: any) {
      console.error("Paid secure document read error:", error);
      if (!res.headersSent) res.status(error?.name === "ObjectNotFoundError" ? 404 : 503).json(error?.name === "ObjectNotFoundError"
        ? { error: "The document file is missing. Nothing was charged.", outcome: "not_posted" }
        : { error: "The paid read could not be confirmed. Retry with the same request ID to recover the outcome.", outcome: "unknown" });
    }
  });

  app.get("/api/secure-documents/:docId/download", authenticate, async (req, res) => {
    try {
      const doc = await storage.getSecureDocument(req.params.docId);
      if (!doc) {
        return res.status(404).json({ error: "Document not found" });
      }

      const readerWdm = req.user!.spectralWdm ?? 255;
      const refusal = documentAuthorityRefusal(doc, readerWdm);
      if (refusal) return res.status(403).json(refusal);

      // Owners download freely. Anyone else needs their own recent paid-read
      // receipt for this document (reader -> creator 90% / reserve 10%), which
      // is re-derived from the authoritative ledgers and chain before access.
      if (doc.userId !== req.user!.id) {
        const receiptId = typeof req.query.receipt === "string" ? req.query.receipt : "";
        const needPayment = () => res.status(402).json({
          code: "PAID_READ_REQUIRED",
          error: "Reading this document requires a paid read: an exact, publicly recorded payment to the creator (90%) and the public reserve (10%). Nothing was charged.",
          quoteUrl: `/api/secure-documents/${doc.id}/read-quote`, payUrl: `/api/secure-documents/${doc.id}/read`,
        });
        if (!receiptId) return needPayment();
        const { pool } = await import("./db");
        let record: any;
        try { record = (await createInternalFinance(pool).participantEvidence(req.user!.id, receiptId)).record; }
        catch (e: any) {
          if ([400, 403, 404].includes(e?.status)) return needPayment();
          throw e;
        }
        const [reader, creator] = await Promise.all([storage.getWallet(req.user!.id), storage.getWallet(doc.userId)]);
        const fresh = Date.now() - Date.parse(record.recordedAt) < PAID_READ_ACCESS_MS;
        if (record.operation !== "purchase" || !reader || !creator || record.from !== reader.address || record.to !== creator.address ||
            record.terms?.paidRead?.reference !== paidReadReference("document_read", doc.id) || !fresh) return needPayment();
      }

      const { ObjectStorageService } = await import("./objectStorage");
      const storageService = new ObjectStorageService();
      const objectFile = await storageService.getObjectEntityFile(doc.objectPath);
      
      res.setHeader("Content-Disposition", formatAttachmentDisposition(doc.originalName));
      await storageService.downloadObject(objectFile, res, 0);
    } catch (error: any) {
      console.error("Download secure document error:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: error.message || "Failed to download document" });
      }
    }
  });

  app.delete("/api/secure-documents/:docId", authenticate, async (req, res) => {
    try {
      const doc = await storage.getSecureDocument(req.params.docId);
      if (!doc) {
        return res.status(404).json({ error: "Document not found" });
      }

      if (doc.userId !== req.user!.id && req.user!.role !== "admin") {
        return res.status(403).json({ error: "Not authorized to delete this document" });
      }

      await storage.deleteSecureDocument(req.params.docId);
      await logAction(req, "secure_document_deleted", "secure_documents", req.params.docId);

      res.json({ message: "Document deleted successfully" });
    } catch (error: any) {
      console.error("Delete secure document error:", error);
      res.status(500).json({ error: "Failed to delete document" });
    }
  });

  // --------------------------------------------
  // CALL ROUTES
  // --------------------------------------------
  
  app.post("/api/calls/initiate", authenticate, validateRequest(initiateCallSchema), async (req, res) => {
    try {
      const { receiverId, type } = req.body;
      const callerId = req.user!.id;
      
      // Check if receiver exists and is a friend
      const receiver = await storage.getUser(receiverId);
      if (!receiver) {
        return res.status(404).json({ error: "User not found" });
      }
      
      // Create call record
      const call = await storage.createCall({
        callerId,
        receiverId,
        type,
        status: "ringing",
      });
      
      // Notify receiver via WebSocket if online
      const receiverWs = connectedClients.get(receiverId)?.ws;
      if (receiverWs && receiverWs.readyState === WebSocket.OPEN) {
        const caller = await storage.getUser(callerId);
        socketSessions.send(receiverWs, JSON.stringify({
          type: "incoming-call",
          callId: call.id,
          callType: type,
          caller: {
            id: caller!.id,
            username: caller!.username,
          },
        }));
      }
      
      await logAction(req, "call_initiated", "calls", call.id, { receiverId, type });
      
      res.json({ 
        call,
        receiverOnline: !!receiverWs && receiverWs.readyState === WebSocket.OPEN,
      });
    } catch (error: any) {
      console.error("Call initiation error:", error);
      res.status(500).json({ error: "Failed to initiate call" });
    }
  });
  
  app.get("/api/calls/history", authenticate, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const callHistory = await storage.getCallHistory(req.user!.id, limit);
      
      res.json({
        calls: callHistory.map(({ call, otherUser }) => ({
          id: call.id,
          type: call.type,
          status: call.status,
          direction: call.callerId === req.user!.id ? "outgoing" : "incoming",
          otherUser: {
            id: otherUser.id,
            username: otherUser.username,
          },
          startedAt: call.startedAt,
          endedAt: call.endedAt,
          duration: call.duration,
          createdAt: call.createdAt,
        })),
      });
    } catch (error: any) {
      console.error("Call history error:", error);
      res.status(500).json({ error: "Failed to get call history" });
    }
  });
  
  app.get("/api/calls/:callId", authenticate, async (req, res) => {
    try {
      const call = await storage.getCall(req.params.callId);
      if (!call) {
        return res.status(404).json({ error: "Call not found" });
      }
      
      if (call.callerId !== req.user!.id && call.receiverId !== req.user!.id) {
        return res.status(403).json({ error: "Not authorized to view this call" });
      }
      
      const otherUserId = call.callerId === req.user!.id ? call.receiverId : call.callerId;
      const otherUser = await storage.getUser(otherUserId);
      
      res.json({
        call: {
          ...call,
          direction: call.callerId === req.user!.id ? "outgoing" : "incoming",
        },
        otherUser: otherUser ? {
          id: otherUser.id,
          username: otherUser.username,
        } : null,
      });
    } catch (error: any) {
      console.error("Get call error:", error);
      res.status(500).json({ error: "Failed to get call" });
    }
  });
  
  // Check if user is online (for call availability)
  app.get("/api/users/:userId/online", authenticate, async (req, res) => {
    try {
      const userId = req.params.userId;
      const ws = connectedClients.get(userId)?.ws;
      const isOnline = !!ws && ws.readyState === WebSocket.OPEN;
      res.json({ userId, isOnline });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to check user status" });
    }
  });

  // --------------------------------------------
  // STREAMING ROUTES
  // --------------------------------------------

  app.post("/api/streams", authenticate, validateRequest(createStreamSchema), async (req, res) => {
    try {
      if (!await checkRateLimit(req, res, "/api/streams", 20)) return;

      // Opening a live channel is free. Sats tips/purchases require an explicit
      // separately confirmed operation; NXT is not spent on P2P broadcasting.

      const { title, description, streamType, isPublic, quality, bitrate, frameRate, recordingEnabled } = req.body;
      
      const stream = await storage.createStream({
        broadcasterId: req.user!.id,
        title,
        description,
        streamType: streamType || "camera",
        isPublic: isPublic !== false,
        quality: quality || "720p",
        bitrate: bitrate || 2500,
        frameRate: frameRate || 30,
        recordingEnabled: recordingEnabled || false,
      });
      
      await logAction(req, "stream_created", "streams", stream.id, { title, streamType });
      
      res.status(201).json({ stream });
    } catch (error: any) {
      console.error("Create stream error:", error);
      await logAction(req, "stream_create_error", "streams", undefined, {}, "failed", error.message);
      res.status(500).json({ error: "Failed to create stream" });
    }
  });

  registerPublicLaneInviteRoutes(app, {
    getUserByUsername: (username) => storage.getUserByUsername(username),
    checkRateLimit,
  });

  app.get("/api/streams/live", optionalAuth, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const liveStreams = await storage.getLiveStreams(limit);
      
      res.json({
        streams: liveStreams.map(({ stream, broadcaster }) => ({
          id: stream.id,
          title: stream.title,
          description: stream.description,
          viewerCount: stream.viewerCount,
          quality: stream.quality,
          streamType: stream.streamType,
          startedAt: stream.startedAt,
          broadcaster: {
            id: broadcaster.id,
            username: broadcaster.username,
          },
        })),
      });
    } catch (error: any) {
      console.error("Get live streams error:", error);
      res.status(500).json({ error: "Failed to get live streams" });
    }
  });

  app.get("/api/streams/my", authenticate, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
      const streams = await storage.getUserStreams(req.user!.id, limit);
      res.json({ streams });
    } catch (error: any) {
      console.error("Get user streams error:", error);
      res.status(500).json({ error: "Failed to get your streams" });
    }
  });

  app.get("/api/streams/:streamId", optionalAuth, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      // Private and missing rooms answer alike, so existence is not revealed.
      if (!stream || !await canViewStream(stream, req.user?.id)) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const broadcaster = await storage.getUser(stream.broadcasterId);
      
      res.json({
        stream,
        broadcaster: broadcaster ? {
          id: broadcaster.id,
          username: broadcaster.username,
        } : null,
        isOwner: req.user?.id === stream.broadcasterId,
      });
    } catch (error: any) {
      console.error("Get stream error:", error);
      res.status(500).json({ error: "Failed to get stream" });
    }
  });

  app.post("/api/streams/:streamId/start", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.broadcasterId !== req.user!.id) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const updatedStream = await storage.updateStreamStatus(stream.id, "live", new Date());
      
      await logAction(req, "stream_started", "streams", stream.id);
      
      res.json({ stream: updatedStream });
    } catch (error: any) {
      console.error("Start stream error:", error);
      res.status(500).json({ error: "Failed to start stream" });
    }
  });

  app.post("/api/streams/:streamId/end", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.broadcasterId !== req.user!.id) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const endedStream = await storage.endStream(stream.id);
      endPrivateCall(stream.id);
      
      await logAction(req, "stream_ended", "streams", stream.id, { 
        duration: endedStream.duration,
        peakViewers: endedStream.peakViewers,
      });
      
      res.json({ stream: endedStream });
    } catch (error: any) {
      console.error("End stream error:", error);
      res.status(500).json({ error: "Failed to end stream" });
    }
  });

  app.patch("/api/streams/:streamId/settings", authenticate, validateRequest(updateStreamSettingsSchema), async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.broadcasterId !== req.user!.id) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const updatedStream = await storage.updateStreamSettings(stream.id, req.body);
      
      await logAction(req, "stream_settings_updated", "streams", stream.id, req.body);
      
      res.json({ stream: updatedStream });
    } catch (error: any) {
      console.error("Update stream settings error:", error);
      res.status(500).json({ error: "Failed to update stream settings" });
    }
  });

  app.post("/api/streams/:streamId/join", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || !await canViewStream(stream, req.user!.id)) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      if (stream.status !== "live") {
        return res.status(400).json({ error: "Stream is not live" });
      }

      // Watching does not debit either wallet. Optional support is a separate
      // confirmed sats tip, never a silent join fee.

      const viewer = await storage.addStreamViewer(stream.id, req.user!.id);
      const broadcaster = await storage.getUser(stream.broadcasterId);
      
      await logAction(req, "stream_joined", "streams", stream.id);
      
      res.json({ 
        viewer,
        stream,
        broadcaster: broadcaster ? {
          id: broadcaster.id,
          username: broadcaster.username,
        } : null,
      });
    } catch (error: any) {
      console.error("Join stream error:", error);
      res.status(500).json({ error: "Failed to join stream" });
    }
  });

  app.post("/api/streams/:streamId/leave", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (stream) {
        await storage.removeStreamViewer(stream.id, req.user!.id);
        await logAction(req, "stream_left", "streams", stream.id);
      }
      
      res.json({ message: "Left stream successfully" });
    } catch (error: any) {
      console.error("Leave stream error:", error);
      res.status(500).json({ error: "Failed to leave stream" });
    }
  });

  // ── Per-minute viewer billing (call every 60s from client) ─────────────
  app.post("/api/streams/:streamId/heartbeat", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.status !== "live" || !await canViewStream(stream, req.user!.id)) {
        return res.status(404).json({ error: "Stream not found or ended" });
      }
      res.json({ billed: false, reason: "Free viewing; sats tips require explicit consent" });
    } catch (error: any) {
      console.error("Stream heartbeat error:", error);
      res.status(500).json({ error: "Heartbeat failed" });
    }
  });

  app.get("/api/streams/:streamId/viewers", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.broadcasterId !== req.user!.id) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const viewers = await storage.getStreamViewers(stream.id);
      
      res.json({
        viewerCount: stream.viewerCount,
        viewers: viewers.map(({ viewer, user }) => ({
          id: viewer.id,
          username: user.username,
          joinedAt: viewer.joinedAt,
        })),
      });
    } catch (error: any) {
      console.error("Get viewers error:", error);
      res.status(500).json({ error: "Failed to get viewers" });
    }
  });

  app.post("/api/streams/:streamId/recordings", authenticate, async (req, res) => {
    try {
      const stream = await storage.getStream(req.params.streamId);
      if (!stream || stream.broadcasterId !== req.user!.id) {
        return res.status(404).json({ error: "Stream not found" });
      }
      
      const { filename, size, duration, format } = req.body;
      
      const recording = await storage.createStreamRecording({
        streamId: stream.id,
        userId: req.user!.id,
        filename,
        size,
        duration,
        format: format || "webm",
        status: "ready",
      });
      
      await logAction(req, "recording_created", "streams", stream.id, { 
        recordingId: recording.id,
        duration,
      });
      
      res.status(201).json({ recording });
    } catch (error: any) {
      console.error("Create recording error:", error);
      res.status(500).json({ error: "Failed to create recording" });
    }
  });

  app.get("/api/recordings", authenticate, async (req, res) => {
    try {
      const recordings = await storage.getUserRecordings(req.user!.id);
      res.json({ recordings });
    } catch (error: any) {
      console.error("Get recordings error:", error);
      res.status(500).json({ error: "Failed to get recordings" });
    }
  });

  // --------------------------------------------
  // HEALTH CHECK
  // --------------------------------------------

  app.get("/api/health", (req, res) => {
    res.json({
      status: "healthy",
      version: "10.0",
      timestamp: new Date().toISOString(),
      constitutionalBlock: {
        blockedEntities: BLOCKED_ENTITIES.length,
        blockedReferrerDomains: BLOCKED_REFERRER_DOMAINS.length,
      },
      features: {
        authentication: true,
        auditLogging: true,
        rateLimit: true,
        inputValidation: true,
        backwardCompatibility: ["6.0", "7.0", "8.0", "9.0", "10.0"],
        fileUpload: true,
        secureDocuments: true,
        videoCalls: true,
        voiceCalls: true,
        liveStreaming: true,
        screenSharing: true,
        streamRecording: true,
      },
    });
  });

  // --------------------------------------------
  // CONSTITUTION SEAL — public, no auth required
  // --------------------------------------------

  app.get("/api/constitution/seal", async (_req: Request, res: Response) => {
    try {
      const { getConstitutionSeal, computeConstitutionHash } = await import("./constitution_seal");
      const seal = await getConstitutionSeal();
      if (!seal) {
        // Distinguish: did the sealing process fail (table exists, no block) vs
        // server is still in its 2-second warm-up window (table may not exist yet)?
        const { pool } = await import("./db");
        const tableExists = await pool.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.tables
            WHERE table_name = 'blockchain_blocks'
          ) AS exists
        `);
        if (tableExists.rows[0]?.exists) {
          // Table is up — seal should have been written but wasn't. Signal error.
          return res.status(503).json({
            error: "Constitution seal missing",
            message:
              "The blockchain_blocks table exists but no constitution seal block was found. " +
              "The sealConstitution() boot process may have failed. " +
              "Check server logs for [CONSTITUTION] SEAL FAILED entries and restart the server.",
          });
        }
        // Table not ready yet — normal during the first few seconds of a fresh boot
        return res.status(404).json({
          error: "Constitution not yet sealed",
          message: "The genesis sealing process runs at server startup. Try again in a few seconds.",
        });
      }
      return res.json({
        blockNumber:  seal.blockNumber,
        psiChannel:   seal.psiChannel,
        wavelengthNm: seal.wavelengthNm,
        hash:         seal.hash,
        timestamp:    seal.sealedAt,
        frequencyHz:  seal.frequencyHz,
        energyJoules: seal.energyJoules,
        band:         "SYSTEM",
        declaration:  "NexusOS Constitution sealed at SYSTEM band — immutable, physics-signed",
        verifyHash:   computeConstitutionHash(),
        amendments:   seal.amendments,
      });
    } catch (err: any) {
      return res.status(500).json({ error: "Failed to read constitution seal", message: err.message });
    }
  });

  // ── Constitution Amendments — SYSTEM/KERNEL only ─────────────────
  app.post("/api/constitution/amendments", authenticate, amendmentHandler);

  // ── Agent Message Bus API ─────────────────────────────────────────
  // WNSP message bus + persistent message history in PostgreSQL

  // All registered agents and their Ψ channels
  app.get("/api/agent-bus/agents", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const r = await spectralFetch(`/api/wnsp/agent/status`);
      const d = await r.json();
      res.json(d);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Bus queue + route log status
  app.get("/api/agent-bus/status", optionalAuth, async (req: Request, res: Response) => {
    try {
      const result = await spectralJson(`/api/wnsp/bus/status`);
      const full = isCoordinatorOperator(req.user) || result.status >= 300;
      res.status(result.status).json(full ? result.data : publicBusStatus(result.data));
    } catch {
      console.error(JSON.stringify({ event: "spectral_request_error", requestId: res.locals.requestId }));
      res.status(500).json({ error: "Spectral API unavailable" });
    }
  });

  // Recent kernel events
  app.get("/api/agent-bus/events", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const n = Math.min(100, Math.max(1, parseInt(String(req.query.n ?? "30"), 10) || 30));
      const r = await spectralFetch(`/api/kernel/events?n=${n}`);
      const d = await r.json();
      res.json(d);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Persistent message history from PostgreSQL
  app.get("/api/agent-bus/history", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const limit = parseInt(String(req.query.limit ?? 50));
      const { db } = await import("./db");
      const { sql: drizzleSql } = await import("drizzle-orm");
      const rows = await db.execute(
        drizzleSql`SELECT * FROM agent_messages ORDER BY created_at DESC LIMIT ${limit}`
      );
      res.json({ messages: rows.rows, count: rows.rows.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Send a message — through the bus AND persist to PostgreSQL
  app.post("/api/agent-bus/send", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const { src, dst, payload, priority = 5, msgType = "MESSAGE" } = req.body;
      if (!src || !dst || !payload) return res.status(400).json({ error: "src, dst, payload required" });

      const busRes = await spectralJson(`/api/wnsp/bus/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ src, dst, payload, priority }),
      });
      const busData = busRes.data as any;
      if (busRes.status < 200 || busRes.status >= 300) return res.status(busRes.status).json(busData);

      // Parse Ψ channels from route string "src Ψ(x,y,P) → dst Ψ(a,b,Q)"
      const routeMatch = busData.route?.match(/Ψ\([^)]+\).*?Ψ\([^)]+\)/);
      const psiParts   = busData.route?.match(/Ψ\([^)]+\)/g) ?? ["Ψ(0,0,H)", "Ψ(0,0,H)"];

      // Persist
      const { db } = await import("./db");
      const { sql: drizzleSql } = await import("drizzle-orm");
      await db.execute(drizzleSql`
        INSERT INTO agent_messages
          (src_agent, dst_agent, src_psi, dst_psi, src_band, dst_band,
           payload, msg_type, priority, status, route)
        VALUES
          (${src}, ${dst},
           ${psiParts[0] ?? "Ψ(0,0,H)"},
           ${psiParts[1] ?? "Ψ(0,0,H)"},
           ${busData.authority ?? "UNKNOWN"},
           'UNKNOWN',
           ${payload}, ${msgType}, ${priority}, ${busData.status === 'dispatched' ? 'dispatched' : 'queued'},
           ${busData.route ?? `${src} → ${dst}`})
      `);

      // ── ORDINAL: MESSAGE input deposits small ordinal to Treasury ────────────
      // Message carrier: Schumann microwave harmonic 7.83GHz → tiny ordinal (7,830 units = 0.0000783 NXT)
      // Higher priority messages use higher carrier: priority×1GHz
      const msgFreqHz = Math.max(1e9, (priority ?? 5) * 1e9); // 1GHz–5GHz carrier
      const msgNm = (2.998e8 / msgFreqHz) * 1e9; // convert to nm
      const { db: dbMsg } = await import("./db");
      const { sql: dsMsg } = await import("drizzle-orm");
      depositOrdinalForInput({
        db: dbMsg, ds: dsMsg,
        freqHz: msgFreqHz, wavelengthNm: msgNm,
        psiChannel: psiParts[0] ?? "Ψ(0,0,H)",
        band: busData.authority ?? "USER",
        operation: "MESSAGE",
        label: `MSG:${src}→${dst}`,
        depositor: (req as any).user?.username ?? "system",
      }).catch(() => {}); // fire-and-forget — never block message routing

      res.json({ success: true, ...busData });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Dispatch the next queued message — proxy + update persistence
  app.post("/api/agent-bus/dispatch", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const busRes = await spectralFetch(`/api/wnsp/bus/dispatch`, { method: "POST" });
      const busData = await busRes.json() as any;

      if (busData.status === "dispatched") {
        const { db } = await import("./db");
        const { sql: drizzleSql } = await import("drizzle-orm");
        // Mark the oldest queued message for this route as dispatched
        await db.execute(drizzleSql`
          UPDATE agent_messages SET status = 'dispatched', dispatched_at = NOW()
          WHERE src_agent = ${busData.src} AND dst_agent = ${busData.dst}
            AND status = 'queued'
          ORDER BY created_at ASC LIMIT 1
        `);
      }
      res.json(busData);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Drain an agent's inbox
  app.post("/api/agent-bus/receive", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const { agent } = req.body;
      if (!agent) return res.status(400).json({ error: "agent required" });
      const r = await spectralFetch(`/api/wnsp/bus/receive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent }),
      });
      res.json(await r.json());
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Emit a kernel event manually
  app.post("/api/agent-bus/emit", authenticate, requireCoordinatorOperator, async (req: Request, res: Response) => {
    try {
      const { event_type, agent_id, detail } = req.body;
      const r = await spectralFetch(`/api/kernel/events/emit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_type, agent_id, detail }),
      });
      res.json(await r.json());
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Genesis Kernel Block API ───────────────────────────────────────
  // The OS kernel's own boot-state genesis record — root_hash is a Ψ channel

  // ── Kernel Agent Status ────────────────────────────────────────────────────
  app.get("/api/kernel/agents", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { getAllAgentStates } = await import("./kernel_agents");
      const agents = getAllAgentStates();
      res.json({ agents, count: agents.length, serverTime: Date.now() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Ghost Node System Channel Registry ────────────────────────────────────
  // Returns the 4 reserved ghost node Ψ addresses and their NexusOS services.
  // These channels cannot be claimed by any user wallet — physics-layer lock.
  app.get("/api/ghost-nodes", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { getGhostNodeServices } = await import("./kernel_agents");
      const { GHOST_NODES, isGhostNodeAddress } = await import("./physics");
      const services = getGhostNodeServices();
      res.json({
        count:       GHOST_NODES.length,
        protocol:    "WNSP Ghost Node Reservation — v1.0",
        description: "Integer octave addresses where no stable nucleus exists. Reserved as NexusOS system service channels. Lossless quantum registers, zero entropy, orbital-class tuned.",
        channels:    services.map(s => ({
          service:     s.node.service,
          serviceName: s.node.serviceName,
          n:           s.node.n,
          massU:       s.node.massU,
          psi:         s.node.psi,
          wdm:         s.node.wdm,
          oam:         s.node.oam,
          nm:          s.node.nm,
          orbital:     s.node.orbital,
          boundary:    s.node.boundary,
          authority:   s.node.authority,
          function:    s.node.fn,
          status:      s.status,
          locked:      true,
          agentId:     s.agentId,
          lockedAt:    s.lockedAt,
        })),
        verification: {
          note:   "Call isGhostNodeAddress(wdm, oam) in physics engine to verify any address against the reservation table.",
          locked: GHOST_NODES.map(g => ({ psi: g.psi, wdm: g.wdm, oam: g.oam, reserved: isGhostNodeAddress(g.wdm, g.oam) })),
        },
        serverTime: Date.now(),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/kernel/genesis", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql } = await import("drizzle-orm");
      const rows = await db.execute(
        sql`SELECT * FROM kernel_genesis_blocks ORDER BY created_at ASC LIMIT 1`
      );
      if (!rows.rows.length) return res.status(404).json({ error: "Genesis kernel block not found" });
      res.json({ block: rows.rows[0] });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Wavelength Blockchain API ─────────────────────────────────────
  // Block identity = Ψ channel derived from physics, not SHA256

  // Privacy-safe bounded chain, block and legacy-mempool readers are registered
  // by registerExplorerRoutes. Never restore a raw-table projection here.

  // Submit a transaction to the mempool — encodes memo through CE→SE for fee calculation
  app.post("/api/blockchain/transact", authenticate, async (req: Request, res: Response) => {
    try {
      const { fromAddress, toAddress, amountNxt, memo } = req.body;
      if (!fromAddress || !toAddress || !amountNxt)
        return res.status(400).json({ error: "fromAddress, toAddress, amountNxt required" });

      let wlNm = null, psiCh = null, energyJ = null, feePaid = "0.00000001";
      if (memo) {
        try {
          const er = await spectralFetch(`/api/nexus/dev/encode`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ instruction: memo, label: "tx_memo" }),
          });
          const enc = await er.json() as any;
          wlNm    = String(enc.wavelength_mid_nm ?? 540);
          psiCh   = enc.psi_channel;
          energyJ = String(enc.energy_joules ?? 0);
          // Fee = energy cost in NXT (1 NXT per 10^-17 J)
          const rawFee = (parseFloat(energyJ) / 1e-17) * 0.00000001;
          feePaid = String(Math.max(rawFee, 0.00000001).toFixed(8));
        } catch {}
      }

      const { db } = await import("./db");
      const { blockchainTxPool } = await import("@shared/schema");
      const [tx] = await db.insert(blockchainTxPool).values({
        fromAddress, toAddress,
        amountNxt: String(amountNxt),
        memo: memo ?? null,
        wavelengthNm: wlNm,
        psiChannel: psiCh,
        energyJoules: energyJ,
        feePaid,
        status: "pending",
      }).returning();
      // Density at this transaction's compression state — proves why the fee is correct physics:
      // lower compression state (longer λ) = lower energy per photon = lower fee = more symbols/joule
      const txWdm = wlNm ? Math.max(1, Math.min(256, Math.floor((parseFloat(wlNm) - 380) / 4) + 1)) : 39;
      const txDensity = channelDensity(txWdm);
      res.json({ success: true, tx, feePaid, wavelengthNm: wlNm, psiChannel: psiCh, density_context: {
        wdm_band:           txDensity.wdm_band,
        wavelength_nm:      txDensity.wavelength_nm,
        d_channel:          txDensity.d_channel,
        d_energy_per_joule: txDensity.d_energy_per_joule,
        compression_note:   txDensity.compression_note,
      }});
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Mine a new block — encodes content, links to previous block's Ψ channel
  app.post("/api/blockchain/mine", authenticate, async (req: Request, res: Response) => {
    try {
      const { content, minerAddress } = req.body;
      if (!content) return res.status(400).json({ error: "content required" });

      const encRes = await spectralFetch(`/api/nexus/dev/encode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: content, label: "block_content" }),
      });
      if (!encRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
      const enc = await encRes.json() as any;

      const psiMatch = enc.psi_channel?.match(/Ψ\((\d+),\s*(\d+),\s*([HV])\)/);
      const wdm = psiMatch ? parseInt(psiMatch[1]) : 0;
      const oam = psiMatch ? parseInt(psiMatch[2]) : 0;
      const pol = psiMatch ? psiMatch[3] : "H";

      const { db } = await import("./db");
      const { blockchainBlocks, blockchainTxPool } = await import("@shared/schema");
      const { desc, eq } = await import("drizzle-orm");

      // Get latest block
      const [latest] = await db.select().from(blockchainBlocks).orderBy(desc(blockchainBlocks.blockNumber)).limit(1);
      const nextNumber = (latest?.blockNumber ?? -1) + 1;
      const prevPsi    = latest?.psiChannel ?? null;

      // Collect pending txs
      const pendingTxs = await db.select().from(blockchainTxPool).where(eq(blockchainTxPool.status, "pending"));
      const txIds = pendingTxs.map(t => t.id);

      const [block] = await db.insert(blockchainBlocks).values({
        blockNumber:  nextNumber,
        content,
        wavelengthNm: String(enc.wavelength_mid_nm ?? 550),
        psiChannel:   enc.psi_channel,
        wdm, oam, polarisation: pol,
        band:         enc.band ?? "CORE",
        energyJoules: String(enc.energy_joules ?? 0),
        lambdaMassKg: String(enc.lambda_mass_kg ?? 0),
        frequencyHz:  String(enc.frequency_hz ?? 0),
        previousPsi:  prevPsi,
        nxtReward:    "1.00000000",
        minerAddress: minerAddress ?? req.user?.username ?? "anonymous",
        txCount:      txIds.length,
        transactions: txIds as any,
      }).returning();

      // Mark txs as confirmed
      if (txIds.length > 0) {
        const { inArray } = await import("drizzle-orm");
        await db.update(blockchainTxPool)
          .set({ status: "confirmed" })
          .where(inArray(blockchainTxPool.id, txIds));
      }

      res.json({ success: true, block, spectral: enc, confirmedTxs: txIds.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Spectral Database API ─────────────────────────────────────────
  // Content-addressed storage: data lives at its wavelength, not an assigned ID
  app.use("/api/spectral-db", (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });

  // Store content — encode through CE→SE then persist at the resulting Ψ channel
  app.post("/api/spectral-db/store", authenticate, async (req: Request, res: Response) => {
    try {
      const { content, label, data } = req.body;
      if (!content || !label) return res.status(400).json({ error: "content and label required" });

      // Encode through the spectral engine
      const encodeRes = await spectralFetch(`/api/nexus/dev/encode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: content, label }),
      });
      if (!encodeRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
      const enc = await encodeRes.json() as any;

      // Parse Ψ channel: "Ψ(wdm, oam, pol)"
      const psiMatch = enc.psi_channel?.match(/Ψ\((\d+),\s*(\d+),\s*([HV])\)/);
      const wdm = psiMatch ? parseInt(psiMatch[1]) : 0;
      const oam = psiMatch ? parseInt(psiMatch[2]) : 0;
      const pol = psiMatch ? psiMatch[3] : "H";

      // SHA-256 content hash — the physics-independent proof of content
      const { createHash } = await import("crypto");
      const contentHash = createHash("sha256").update(content).digest("hex");

      const { db } = await import("./db");
      const { spectralRecords, blockchainTxPool } = await import("@shared/schema");

      const [record] = await db.insert(spectralRecords).values({
        label,
        content,
        wavelengthNm:  String(enc.wavelength_mid_nm ?? 550),
        psiChannel:    enc.psi_channel ?? "Ψ(0,0,H)",
        wdm,
        oam,
        polarisation:  pol,
        band:          enc.band ?? "CORE",
        energyJoules:  String(enc.energy_joules ?? 0),
        lambdaMassKg:  String(enc.lambda_mass_kg ?? 0),
        frequencyHz:   String(enc.frequency_hz ?? 0),
        data:          privateSpectralMetadata({ ...(data ?? {}), contentHash, auditStatus: "pending" }, req.user!.id),
      }).returning();

      // ── BTC auto-inscription hook — spectral record ──────────────────────────
      import("./btc-bridge-service").then(({ btcBridge }) => {
        // No wallet address or username — spectral records are not financial records.
        btcBridge.triggerFromSpectralRecord({
          id: record.id as any, label: "Private spectral record", psiChannel: enc.psi_channel ?? "Ψ(0,0,H)",
          band: enc.band ?? "CORE", wavelengthNm: (enc.wavelength_mid_nm ?? 550) as any,
          contentHash,
        }).catch(() => {});
      }).catch(() => {});

      // ── Blockchain audit transaction (auto-submitted to mempool) ─────────────
      // Proves: this content existed at this wavelength at this timestamp.
      // Anyone can re-encode the content through Λ=hf/c² and verify the nm matches.
      const auditMemo = `SPECTRAL_AUDIT:${record.id}:${contentHash.slice(0, 16)}:${enc.wavelength_mid_nm}nm:${enc.psi_channel}`;
      const energyFee = parseFloat(String(enc.energy_joules ?? 0));
      const feePaid   = String(Math.max((energyFee / 1e-17) * 0.00000001, 0.00000001).toFixed(8));
      const fromAddr  = (req as any).user?.walletAddress ?? "NXT-NEXS-OS1K-7F3A-OMEGA";

      const [auditTx] = await db.insert(blockchainTxPool).values({
        fromAddress:  fromAddr,
        toAddress:    "SPECTRAL-DB",
        amountNxt:    "0.00000001",
        memo:         auditMemo,
        wavelengthNm: String(enc.wavelength_mid_nm ?? 550),
        psiChannel:   enc.psi_channel ?? null,
        energyJoules: String(enc.energy_joules ?? 0),
        feePaid,
        status:       "pending",
      }).returning();

      // Patch data field with auditTxId so the record knows its pending proof
      await db.update(spectralRecords)
        .set({ data: privateSpectralMetadata({ ...(data ?? {}), contentHash, auditStatus: "pending", auditTxId: auditTx.id }, req.user!.id) })
        .where((await import("drizzle-orm")).eq(spectralRecords.id, record.id));

      // ── ORDINAL: STORE input deposits to Orbital Treasury ────────────────────
      const { sql: dsOrd } = await import("drizzle-orm");
      const storeOrdinal = await depositOrdinalForInput({
        db, ds: dsOrd,
        freqHz: parseFloat(String(enc.frequency_hz ?? 5.45e14)),
        wavelengthNm: parseFloat(String(enc.wavelength_mid_nm ?? 550)),
        psiChannel: enc.psi_channel ?? "Ψ(0,0,H)",
        band: enc.band ?? "CORE",
        operation: "STORE", label: "Private spectral record",
        sourceRecordId: record.id,
        depositor: (req as any).user?.username ?? "system",
      }).catch(() => null); // never fail the main store operation

      res.json({ success: true, record: { ...record, data: { contentHash, auditStatus: "pending", auditTxId: auditTx.id } }, spectral: enc, auditTx,
        ordinal: storeOrdinal ? { units: storeOrdinal.ordinalUnits.toString(), nxt: (Number(storeOrdinal.ordinalUnits) / 1e8).toFixed(8) } : null });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Store file — upload any file (code, PDF, book, assignment) to spectral DB ─
  const TEXT_EXTENSIONS = /\.(txt|md|markdown|js|ts|jsx|tsx|py|rb|go|java|c|cpp|h|hpp|cs|css|html|htm|json|xml|yml|yaml|sh|bash|sql|rs|swift|kt|scala|r|csv|log|conf|ini|toml|env|vue|svelte|php|lua|pl|ex|exs|clj|hs|ml|elm|dart|zig|v|nim|cr|fs|vb|asm|s|tex|bib|rst|adoc|org|ipynb|graphql|prisma|tf|hcl|dockerfile|makefile|gitignore|editorconfig|license|readme)$/i;
  const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

  app.post("/api/spectral-db/store-file", authenticate, (req: Request, res: Response) => {
    docUpload.single("file")(req, res, async (uploadErr) => {
      try {
        if (uploadErr) return res.status(400).json({ error: uploadErr.message });
        const file = (req as any).file as Express.Multer.File | undefined;
        if (!file) return res.status(400).json({ error: "No file provided" });

        const label = (req.body.label || file.originalname).trim();
        const description = (req.body.description || "").trim();

        const ext = path.extname(file.originalname).toLowerCase();
        const isText = file.mimetype.startsWith("text/") || TEXT_EXTENSIONS.test(ext);
        const content = isText
          ? file.buffer.toString("utf-8")
          : `[Binary: ${file.originalname} | ${file.mimetype} | ${(file.size / 1024).toFixed(1)} KB]`;

        const encodeText = description ? `${label}: ${description}` : label;
        const encodeRes = await spectralFetch(`/api/nexus/dev/encode`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instruction: encodeText, label }),
        });
        if (!encodeRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
        const enc = await encodeRes.json() as any;

        const psiMatch = enc.psi_channel?.match(/Ψ\((\d+),\s*(\d+),\s*([HV])\)/);
        const wdm = psiMatch ? parseInt(psiMatch[1]) : 0;
        const oam = psiMatch ? parseInt(psiMatch[2]) : 0;
        const pol = psiMatch ? psiMatch[3] : "H";

        const { createHash } = await import("crypto");
        const contentHash = createHash("sha256").update(content).digest("hex");

        const { db } = await import("./db");
        const { spectralRecords, blockchainTxPool } = await import("@shared/schema");

        const [record] = await db.insert(spectralRecords).values({
          label,
          content,
          wavelengthNm:  String(enc.wavelength_mid_nm ?? 550),
          psiChannel:    enc.psi_channel ?? "Ψ(0,0,H)",
          wdm, oam, polarisation: pol,
          band:          enc.band ?? "CORE",
          energyJoules:  String(enc.energy_joules ?? 0),
          lambdaMassKg:  String(enc.lambda_mass_kg ?? 0),
          frequencyHz:   String(enc.frequency_hz ?? 0),
          data: privateSpectralMetadata({
            type: "file", filename: file.originalname, mimeType: file.mimetype,
            fileSize: file.size, isText, contentHash, auditStatus: "pending",
          }, req.user!.id),
        }).returning();

        const auditMemo = `SPECTRAL_FILE:${record.id}:${contentHash.slice(0, 16)}:${enc.wavelength_mid_nm}nm:${enc.psi_channel}`;
        const energyFee = parseFloat(String(enc.energy_joules ?? 0));
        const feePaid   = String(Math.max((energyFee / 1e-17) * 0.00000001, 0.00000001).toFixed(8));
        const [auditTx] = await db.insert(blockchainTxPool).values({
          fromAddress:  (req as any).user?.walletAddress ?? "NXT-NEXS-OS1K-7F3A-OMEGA",
          toAddress:    "SPECTRAL-DB",
          amountNxt:    "0.00000001",
          memo:         auditMemo,
          wavelengthNm: String(enc.wavelength_mid_nm ?? 550),
          psiChannel:   enc.psi_channel ?? null,
          energyJoules: String(enc.energy_joules ?? 0),
          feePaid,
          status:       "pending",
        }).returning();

        await db.update(spectralRecords)
          .set({ data: privateSpectralMetadata({ type: "file", filename: file.originalname, mimeType: file.mimetype, fileSize: file.size, isText, contentHash, auditStatus: "pending", auditTxId: auditTx.id }, req.user!.id) })
          .where((await import("drizzle-orm")).eq(spectralRecords.id, record.id));

        const { sql: dsOrd } = await import("drizzle-orm");
        await depositOrdinalForInput({
          db, ds: dsOrd,
          freqHz: parseFloat(String(enc.frequency_hz ?? 5.45e14)),
          wavelengthNm: parseFloat(String(enc.wavelength_mid_nm ?? 550)),
          psiChannel: enc.psi_channel ?? "Ψ(0,0,H)",
          band: enc.band ?? "CORE",
          operation: "STORE", label: "Private spectral file",
          sourceRecordId: record.id,
          depositor: (req as any).user?.username ?? "system",
        }).catch(() => null);

        res.json({ success: true, record, spectral: enc, filename: file.originalname, isText, contentPreview: isText ? content.slice(0, 300) : content });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });
  });

  // ── Audit mine — bundle all pending audit txs into one proof block ─────────
  app.post("/api/spectral-db/audit-mine", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { blockchainBlocks, blockchainTxPool, spectralRecords } = await import("@shared/schema");
      const { eq, inArray, desc, like } = await import("drizzle-orm");

      // Collect all pending SPECTRAL_AUDIT txs
      const pendingTxs = await db.select().from(blockchainTxPool)
        .where(eq(blockchainTxPool.status, "pending"));
      const auditTxs = pendingTxs.filter(t => t.memo?.startsWith("SPECTRAL_AUDIT:"));

      if (auditTxs.length === 0) {
        return res.json({ success: true, message: "No pending audit transactions", blockMined: false });
      }

      // Build block content — summary of what's being proven
      const blockContent = `SPECTRAL_AUDIT_BLOCK: ${auditTxs.length} records proven at λ addresses via Λ=hf/c² | hashes: ${auditTxs.map(t => t.memo?.split(":")[2]).join(",")}`;

      const encRes = await spectralFetch(`/api/nexus/dev/encode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: blockContent, label: "audit_block" }),
      });
      if (!encRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
      const enc = await encRes.json() as any;

      const psiMatch = enc.psi_channel?.match(/Ψ\((\d+),\s*(\d+),\s*([HV])\)/);
      const wdm = psiMatch ? parseInt(psiMatch[1]) : 0;
      const oam = psiMatch ? parseInt(psiMatch[2]) : 0;
      const pol = psiMatch ? psiMatch[3] : "H";

      const [latest] = await db.select().from(blockchainBlocks).orderBy(desc(blockchainBlocks.blockNumber)).limit(1);
      const nextNumber = (latest?.blockNumber ?? -1) + 1;

      const txIds = auditTxs.map(t => t.id);
      const [block] = await db.insert(blockchainBlocks).values({
        blockNumber:  nextNumber,
        content:      blockContent,
        wavelengthNm: String(enc.wavelength_mid_nm ?? 550),
        psiChannel:   enc.psi_channel,
        wdm, oam, polarisation: pol,
        band:         enc.band ?? "CORE",
        energyJoules: String(enc.energy_joules ?? 0),
        lambdaMassKg: String(enc.lambda_mass_kg ?? 0),
        frequencyHz:  String(enc.frequency_hz ?? 0),
        previousPsi:  latest?.psiChannel ?? null,
        nxtReward:    "1.00000000",
        minerAddress: (req as any).user?.walletAddress ?? "NXT-NEXS-OS1K-7F3A-OMEGA",
        txCount:      txIds.length,
        transactions: txIds as any,
      }).returning();

      // Mark audit txs as confirmed
      await db.update(blockchainTxPool)
        .set({ status: "confirmed" })
        .where(inArray(blockchainTxPool.id, txIds));

      // Update spectral records with proof block number
      for (const tx of auditTxs) {
        const recordId = tx.memo?.split(":")[1];
        if (!recordId) continue;
        try {
          const [rec] = await db.select().from(spectralRecords).where(eq(spectralRecords.id, recordId));
          if (rec) {
            const existing = (rec.data as any) ?? {};
            await db.update(spectralRecords)
              .set({ data: { ...existing, auditStatus: "confirmed", proofBlockNumber: nextNumber, proofBlockPsi: enc.psi_channel } })
              .where(eq(spectralRecords.id, recordId));
          }
        } catch {}
      }

      res.json({ success: true, block, blockMined: true, recordsProven: auditTxs.length, spectral: enc });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Audit backfill — queue all existing unaudited records into the mempool ──
  app.post("/api/spectral-db/audit-backfill", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralRecords, blockchainTxPool } = await import("@shared/schema");
      const { sql: drizzleSql, eq } = await import("drizzle-orm");
      const { createHash } = await import("crypto");

      // Only records that have no auditTxId in their data yet
      const unaudited = await db.select({
        id: spectralRecords.id,
        label: spectralRecords.label,
        content: spectralRecords.content,
        wavelengthNm: spectralRecords.wavelengthNm,
        psiChannel: spectralRecords.psiChannel,
        energyJoules: spectralRecords.energyJoules,
        data: spectralRecords.data,
      }).from(spectralRecords)
        .where(drizzleSql`${spectralRecords.data}->>'auditTxId' IS NULL AND ${readableSpectralRecords(req.user!.id)}`);

      if (unaudited.length === 0) {
        return res.json({ success: true, queued: 0, message: "All records already have audit transactions" });
      }

      const fromAddr = (req as any).user?.walletAddress ?? "NXT-NEXS-OS1K-7F3A-OMEGA";
      let queued = 0;

      // Batch insert audit txs — reuse existing wavelength data (no re-encode needed)
      for (const rec of unaudited) {
        const contentHash = createHash("sha256").update(rec.content).digest("hex");
        const auditMemo   = `SPECTRAL_AUDIT:${rec.id}:${contentHash.slice(0, 16)}:${rec.wavelengthNm}nm:${rec.psiChannel}`;
        const energyFee   = parseFloat(String(rec.energyJoules ?? 0));
        const feePaid     = String(Math.max((energyFee / 1e-17) * 0.00000001, 0.00000001).toFixed(8));

        const [auditTx] = await db.insert(blockchainTxPool).values({
          fromAddress:  fromAddr,
          toAddress:    "SPECTRAL-DB",
          amountNxt:    "0.00000001",
          memo:         auditMemo,
          wavelengthNm: String(rec.wavelengthNm),
          psiChannel:   rec.psiChannel ?? null,
          energyJoules: String(rec.energyJoules ?? 0),
          feePaid,
          status:       "pending",
        }).returning();

        const existing = (rec.data as any) ?? {};
        await db.update(spectralRecords)
          .set({ data: { ...existing, contentHash, auditStatus: "pending", auditTxId: auditTx.id } })
          .where(eq(spectralRecords.id, rec.id));

        queued++;
      }

      res.json({ success: true, queued, message: `${queued} records queued for audit — now mine a proof block to confirm them` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Audit status overview ─────────────────────────────────────────────────
  app.get("/api/spectral-db/audit-status", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralRecords, blockchainBlocks, blockchainTxPool } = await import("@shared/schema");
      const { sql: drizzleSql, eq, desc } = await import("drizzle-orm");

      const [{ total }] = await db.select({ total: drizzleSql<number>`count(*)` }).from(spectralRecords);
      const [{ confirmed }] = await db.select({ confirmed: drizzleSql<number>`count(*)` })
        .from(spectralRecords).where(drizzleSql`${spectralRecords.data}->>'auditStatus' = 'confirmed'`);
      const [{ pending }] = await db.select({ pending: drizzleSql<number>`count(*)` })
        .from(spectralRecords).where(drizzleSql`${spectralRecords.data}->>'auditStatus' = 'pending'`);
      const [{ blockCount }] = await db.select({ blockCount: drizzleSql<number>`count(*)` }).from(blockchainBlocks);
      const [{ pendingAuditTxs }] = await db.select({ pendingAuditTxs: drizzleSql<number>`count(*)` })
        .from(blockchainTxPool)
        .where(drizzleSql`${blockchainTxPool.status} = 'pending' AND ${blockchainTxPool.memo} LIKE 'SPECTRAL_AUDIT:%'`);

      const latestBlocks = await db.select().from(blockchainBlocks)
        .orderBy(desc(blockchainBlocks.blockNumber)).limit(5);

      res.json({ total: Number(total), confirmed: Number(confirmed), pending: Number(pending), unaudited: Number(total) - Number(confirmed) - Number(pending), blockCount: Number(blockCount), pendingAuditTxs: Number(pendingAuditTxs), latestBlocks });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Full-text search across label + content
  app.get("/api/spectral-db/text-search", optionalAuth, async (req: Request, res: Response) => {
    try {
      const q    = String(req.query.q ?? "").trim();
      const band = String(req.query.band ?? "").trim().toUpperCase();
      const limit = Math.min(parseInt(String(req.query.limit ?? "200")), 500);

      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { sql: drizzleSql, and, ilike, eq, or } = await import("drizzle-orm");

      const conditions: any[] = [readableSpectralRecords(req.user?.id)];
      if (q) conditions.push(or(ilike(spectralRecords.label, `%${q}%`), ilike(spectralRecords.content, `%${q}%`)));
      if (band && band !== "ALL") conditions.push(eq(spectralRecords.band, band));

      const records = await db.select({
        id: spectralRecords.id,
        label: spectralRecords.label,
        wavelengthNm: spectralRecords.wavelengthNm,
        psiChannel: spectralRecords.psiChannel,
        band: spectralRecords.band,
        energyJoules: spectralRecords.energyJoules,
        frequencyHz: spectralRecords.frequencyHz,
        data: spectralRecords.data,
        createdAt: spectralRecords.createdAt,
      }).from(spectralRecords)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(drizzleSql`CAST(${spectralRecords.wavelengthNm} AS NUMERIC) ASC`)
        .limit(limit);

      res.json({ records, count: records.length, query: q, band });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Fetch full content of a single record by ID
  app.get("/api/spectral-db/record/:id", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const id = req.params.id;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        return res.status(400).json({ error: "Invalid record ID format" });
      }
      const { and } = await import("drizzle-orm");
      const [record] = await db.select().from(spectralRecords).where(and(eq(spectralRecords.id, id), readableSpectralRecords(req.user?.id)));
      if (!record) return res.status(404).json({ error: "Record not found" });
      res.json({ record });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Records list — returns total count + paginated records (used by Nexus Command)
  app.get("/api/spectral-db/records", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { desc: dDesc, sql: ds } = await import("drizzle-orm");
      const limit = Math.min(parseInt(String(req.query.limit ?? "20")), 100);
      const [records, countResult] = await Promise.all([
        db.select().from(spectralRecords).where(readableSpectralRecords(req.user?.id)).orderBy(dDesc(spectralRecords.createdAt)).limit(limit),
        db.execute(ds`SELECT COUNT(*) AS total FROM spectral_records WHERE ${readableSpectralRecords(req.user?.id)}`),
      ]);
      const total = parseInt((countResult.rows[0] as any)?.total ?? "0");
      res.json({ records, total, limit });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Public encode-preview — CE→SE physics result with no DB write, no auth ──
  app.post("/api/spectral-db/encode-preview", async (req: Request, res: Response) => {
    try {
      const { text, label } = req.body as { text?: string; label?: string };
      if (!text) return res.status(400).json({ error: "text is required" });
      const encodeRes = await spectralFetch(`/api/nexus/dev/encode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: text, label: label || "preview" }),
      });
      if (!encodeRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
      const enc = await encodeRes.json() as any;
      res.json({ success: true, spectral: enc });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/encode?text=… — public shareable encode endpoint, no auth required
  app.get("/api/encode", async (req: Request, res: Response) => {
    try {
      const text = String(req.query.text ?? "").trim().slice(0, 1000);
      if (!text) return res.status(400).json({ error: "text is required" });
      const encRes = await spectralFetch(`/api/nexus/dev/encode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: text, label: "public" }),
      });
      if (!encRes.ok) return res.status(502).json({ error: "Spectral encode failed" });
      const enc = await encRes.json() as any;
      res.json({ ok: true, text, ...enc });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/spectral-db/scan", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { asc } = await import("drizzle-orm");
      const records = await db.select().from(spectralRecords).where(readableSpectralRecords(req.user?.id)).orderBy(asc(spectralRecords.wavelengthNm));
      res.json({ records, count: records.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Spectral Mirror — public read-only archive endpoints ─────────────────────
  // No authentication required. Served to spectralmirror.io and wnsp.io.
  // CORS wildcard is intentional: this is public, read-only aggregate data.

  app.get("/api/mirror/public-stats", async (_req: Request, res: Response) => {
    try {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "public, max-age=10");
      const { db }             = await import("./db");
      const { spectralRecords } = await import("@shared/schema");

      const all = await db
        .select({
          id:          spectralRecords.id,
          wavelengthNm: spectralRecords.wavelengthNm,
          band:        spectralRecords.band,
          psiChannel:  spectralRecords.psiChannel,
          createdAt:   spectralRecords.createdAt,
        })
        .from(spectralRecords).where(publicSpectralRecords);

      if (all.length === 0) {
        return res.json({
          total: 0, bands: {}, avgNm: null,
          dominantBand: null, dominantNm: null,
          uniqueChannels: 0, recordingSince: "2026-05-02T00:00:00.000Z",
        });
      }

      const bandCounts: Record<string, number> = {};
      const bandNmSum:  Record<string, number> = {};
      const channels    = new Set<string>();
      let   totalNm     = 0;
      let   oldest      = all[0].createdAt;

      for (const r of all) {
        const nm   = parseFloat(String(r.wavelengthNm));
        const band = r.band ?? "USER";
        bandCounts[band] = (bandCounts[band] ?? 0) + 1;
        bandNmSum[band]  = (bandNmSum[band]  ?? 0) + nm;
        channels.add(r.psiChannel);
        totalNm += nm;
        if (r.createdAt < oldest) oldest = r.createdAt;
      }

      const total    = all.length;
      const avgNm    = Math.round((totalNm / total) * 100) / 100;
      const bands: Record<string, { count: number; pct: number }> = {};
      let   dominantBand = "USER";
      let   dominantMax  = 0;

      for (const [band, count] of Object.entries(bandCounts)) {
        bands[band] = { count, pct: Math.round((count / total) * 10000) / 100 };
        if (count > dominantMax) { dominantMax = count; dominantBand = band; }
      }

      const dominantNm = bandNmSum[dominantBand]
        ? Math.round((bandNmSum[dominantBand] / bandCounts[dominantBand]) * 100) / 100
        : avgNm;

      res.json({
        total,
        bands,
        avgNm,
        dominantBand,
        dominantNm,
        uniqueChannels: channels.size,
        recordingSince: oldest instanceof Date ? oldest.toISOString() : String(oldest),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/mirror/transmissions", async (req: Request, res: Response) => {
    try {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "public, max-age=10");
      const rawN = parseInt(String(req.query.n ?? "30"), 10);
      const n = Number.isFinite(rawN) ? Math.min(Math.max(rawN, 1), 100) : 30;
      const { db }             = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { desc }            = await import("drizzle-orm");

      const rows = await db
        .select({
          id:           spectralRecords.id,
          label:        spectralRecords.label,
          wavelengthNm: spectralRecords.wavelengthNm,
          band:         spectralRecords.band,
          psiChannel:   spectralRecords.psiChannel,
          energyJoules: spectralRecords.energyJoules,
          data:         spectralRecords.data,
          createdAt:    spectralRecords.createdAt,
        })
        .from(spectralRecords)
        .where(publicSpectralRecords)
        .orderBy(desc(spectralRecords.createdAt))
        .limit(n);

      const records = rows.map(r => {
        const meta: any = r.data ?? {};
        return {
          id:            r.id,
          messageText:   r.label,
          senderHandle:  meta.senderHandle ?? meta.sender ?? null,
          chatId:        meta.chatId ?? null,
          nm:            Math.round(parseFloat(String(r.wavelengthNm)) * 100) / 100,
          band:          r.band,
          psiChannel:    r.psiChannel,
          energy:        parseFloat(String(r.energyJoules)),
          createdAt:     r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
        };
      });

      res.json({ records, count: records.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Proximity search — find records within ±range nm of a target wavelength
  app.get("/api/spectral-db/search", optionalAuth, async (req: Request, res: Response) => {
    try {
      const wavelength = parseFloat(String(req.query.wavelength ?? "550"));
      const range      = parseFloat(String(req.query.range ?? "20"));
      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { sql: drizzleSql } = await import("drizzle-orm");

      const records = await db.select().from(spectralRecords).where(
        drizzleSql`${readableSpectralRecords(req.user?.id)} AND CAST(${spectralRecords.wavelengthNm} AS NUMERIC)
                   BETWEEN ${wavelength - range} AND ${wavelength + range}`
      );
      res.json({ records, count: records.length, center: wavelength, range });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Retrieve by Ψ channel
  app.get("/api/spectral-db/channel/:psi", optionalAuth, async (req: Request, res: Response) => {
    try {
      const raw = req.params.psi;
      if (!raw || raw.length > 200) return res.status(400).json({ error: "Invalid channel identifier" });
      const psi = decodeURIComponent(raw);
      const { db } = await import("./db");
      const { spectralRecords } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const { and } = await import("drizzle-orm");
      const records = await db.select().from(spectralRecords).where(and(eq(spectralRecords.psiChannel, psi), readableSpectralRecords(req.user?.id)));
      res.json({ records, psiChannel: psi });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Transmit ordinal — record a P2P TRANSMIT event to treasury ───────────────
  app.post("/api/transmit/ordinal", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");
      const { freqHz = 5.45e14, wavelengthNm = 550, psiChannel = "Ψ(0,0,H)", band = "CORE", label = "P2P Transmission" } = req.body;
      const ordinal = await depositOrdinalForInput({
        db, ds, freqHz: parseFloat(String(freqHz)), wavelengthNm: parseFloat(String(wavelengthNm)),
        psiChannel: String(psiChannel), band: String(band), operation: "TRANSMIT",
        label: String(label), depositor: (req as any).user?.username ?? "system",
      });
      res.json({ success: true, ordinal: { units: ordinal.ordinalUnits.toString(), nxt: (Number(ordinal.ordinalUnits) / 1e8).toFixed(8) } });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Ordinal Input Registry — formal definition of all communication input types ──
  app.get("/api/ordinals/registry", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");

      // Live stats per operation_type from treasury + energy_ledger
      const [treasuryStats, energyStats, recentDeposits] = await Promise.all([
        db.execute(ds`SELECT operation_type, COUNT(*) AS count, COALESCE(SUM(ordinal_nxt_units), 0) AS total_units
          FROM orbital_treasury GROUP BY operation_type ORDER BY total_units DESC`),
        db.execute(ds`SELECT operation, COUNT(*) AS count, COALESCE(SUM(cost_nxt_units), 0) AS total_cost
          FROM energy_ledger GROUP BY operation ORDER BY count DESC`),
        db.execute(ds`SELECT source_label, source_wavelength_nm, source_frequency_hz, source_psi_channel,
          source_band, ordinal_nxt_units, operation_type, deposited_by, deposited_at, memo
          FROM orbital_treasury ORDER BY deposited_at DESC LIMIT 20`),
      ]);

      const byType: Record<string, any> = {};
      for (const row of treasuryStats.rows as any[]) {
        byType[row.operation_type] = { count: parseInt(row.count), totalUnits: parseInt(row.total_units), totalNxt: parseInt(row.total_units) / 1e8 };
      }

      // Canonical definition of all 9 input types
      const REGISTRY = [
        { operation: "STORE",     trigger: "Spectral record written to DB via CE→SE",     energyFactor: 200, example555thz: "555,000,000",  color: "#06b6d4", group: "data" },
        { operation: "UPLOAD",    trigger: "File or video encoded into spectrum",          energyFactor: 100, example555thz: "555,000,000",  color: "#8b5cf6", group: "media" },
        { operation: "DELETE",    trigger: "Spectral record removed (Ψ address reclaimed)", energyFactor: 50, example555thz: "555,000,000",  color: "#f43f5e", group: "data" },
        { operation: "TRANSMIT",  trigger: "P2P file/data transmission initiated",        energyFactor: 30,  example555thz: "555,000,000",  color: "#22c55e", group: "media" },
        { operation: "ENCODE",    trigger: "CE→SE encoding performed (standalone call)",  energyFactor: 10,  example555thz: "555,000,000",  color: "#f59e0b", group: "compute" },
        { operation: "MESSAGE",   trigger: "Agent bus message routed",                    energyFactor: 5,   example555thz: "1,000–5,000",  color: "#64748b", group: "comms", note: "carrier = priority×1GHz" },
        { operation: "BROADCAST", trigger: "Live stream started on spectral channel",     energyFactor: 150, example555thz: "555,000,000",  color: "#ea580c", group: "media" },
        { operation: "CALL",      trigger: "Voice/video call initiated",                  energyFactor: 120, example555thz: "555,000,000",  color: "#a855f7", group: "comms" },
        { operation: "RETRIEVE",  trigger: "Spectral record read from DB",                energyFactor: 10,  example555thz: "555,000,000",  color: "#3b82f6", group: "data" },
      ].map(t => ({
        ...t,
        liveStats: byType[t.operation] ?? { count: 0, totalUnits: 0, totalNxt: 0 },
        formula: "ordinal_nxt_units = ROUND(freq_hz / 1e6)",
        constitutionalBasis: "Λ = hf/c² — ordinal derived from physical wave frequency, never from policy",
      }));

      res.json({
        version: "1.0.0",
        constitutionalClause: "§8 — Any communication input subject to ordinals must be defined. The ordinal formula is Λ=hf/c². No arbitrary fees.",
        ordinalFormula: "ordinal_nxt_units = ROUND(frequency_hz / 1e6)",
        energyCostFormula: "energy_cost_units = ROUND((frequency_hz / 1e12) × energy_factor)",
        totalTreasuryDeposits: (treasuryStats.rows as any[]).reduce((s, r) => s + parseInt(r.total_units), 0),
        registry: REGISTRY,
        recentDeposits: recentDeposits.rows,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Ecosystem Status — unified cross-system aggregation ──────────────────
  app.get("/api/ecosystem/status", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");

      const [spectral, chain, txPool, treasury, energy, agents, busLog, kernelEvts, auditor, netNodes] = await Promise.all([
        db.execute(ds`SELECT COUNT(*) AS total,
          COUNT(*) FILTER (WHERE data->>'auditStatus'='confirmed') AS confirmed,
          COUNT(*) FILTER (WHERE data->>'status'='deleted') AS deleted,
          COUNT(*) FILTER (WHERE data->>'auditStatus' IS NULL) AS unaudited
          FROM spectral_records`),
        db.execute(ds`SELECT COUNT(*) AS block_count, MAX(block_number) AS height,
          COALESCE((SELECT wavelength_nm::float FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1), 0) AS latest_nm,
          COALESCE((SELECT psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1), '') AS latest_psi,
          COALESCE((SELECT band FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1), '') AS latest_band
          FROM blockchain_blocks`),
        db.execute(ds`SELECT COUNT(*) FILTER (WHERE status='pending') AS pending,
          COUNT(*) FILTER (WHERE status='confirmed') AS confirmed FROM blockchain_tx_pool`),
        db.execute(ds`SELECT COUNT(*) AS deposit_count,
          COALESCE(SUM(ordinal_nxt_units), 0) AS total_units,
          COALESCE(SUM(ordinal_nxt_units), 0)::float8 / 1e8 AS total_nxt
          FROM orbital_treasury`),
        db.execute(ds`SELECT COUNT(*) AS op_count,
          COALESCE(SUM(cost_nxt_units), 0) AS total_cost_units,
          COUNT(*) FILTER (WHERE operation='STORE') AS stores,
          COUNT(*) FILTER (WHERE operation='DELETE') AS deletes
          FROM energy_ledger`),
        db.execute(ds`SELECT agent_id, authority_band, intent, updated_at FROM wnsp_agents ORDER BY authority_band`),
        db.execute(ds`SELECT COUNT(*) AS msg_count, MAX(dispatched_at) AS last_at FROM wnsp_bus_log`),
        db.execute(ds`SELECT COUNT(*) AS event_count, MAX(created_at) AS last_at FROM wnsp_kernel_events`),
        db.execute(ds`SELECT agent_id, authority_band, intent, updated_at FROM wnsp_agents WHERE agent_id = 'blockchain_auditor'`),
        db.execute(ds`SELECT COUNT(*) AS total,
          COUNT(*) FILTER (WHERE status='active') AS active,
          COUNT(*) FILTER (WHERE last_beacon_at > NOW() - INTERVAL '5 minutes') AS live,
          COALESCE((SELECT emission_band FROM network_nodes ORDER BY last_beacon_at DESC LIMIT 1), '') AS top_band,
          COALESCE((SELECT wavelength_nm::float FROM network_nodes ORDER BY last_beacon_at DESC LIMIT 1), 0) AS latest_nm
          FROM network_nodes`),
      ]);

      const sp: any = spectral.rows[0];
      const ch: any = chain.rows[0];
      const tx: any = txPool.rows[0];
      const tr: any = treasury.rows[0];
      const en: any = energy.rows[0];
      const ag: any[] = agents.rows as any[];
      const bl: any = busLog.rows[0];
      const ke: any = kernelEvts.rows[0];
      const aud: any = auditor.rows[0] ?? {};
      const nn: any = netNodes.rows[0] ?? {};

      const proofCoverage = parseInt(sp.total) > 0
        ? Math.round((parseInt(sp.confirmed) / parseInt(sp.total)) * 100) : 0;

      res.json({
        timestamp: Date.now(),
        systems: {
          spectralDb: {
            total: parseInt(sp.total), confirmed: parseInt(sp.confirmed),
            deleted: parseInt(sp.deleted), unaudited: parseInt(sp.unaudited),
            proofCoverage, status: proofCoverage === 100 ? "VERIFIED" : proofCoverage > 50 ? "PARTIAL" : "NEEDS_AUDIT",
          },
          blockchain: {
            height: parseInt(ch.height ?? 0), blockCount: parseInt(ch.block_count ?? 0),
            pendingTxs: parseInt(tx.pending ?? 0), confirmedTxs: parseInt(tx.confirmed ?? 0),
            latestWavelengthNm: parseFloat(ch.latest_nm ?? 0),
            latestPsiChannel: ch.latest_psi, latestBand: ch.latest_band,
            status: "ONLINE",
          },
          treasury: {
            depositCount: parseInt(tr.deposit_count ?? 0),
            totalUnits: parseInt(tr.total_units ?? 0),
            totalNxt: parseFloat(tr.total_nxt ?? 0),
            charitableTrustUnits: Math.round(parseInt(tr.total_units ?? 0) * 0.10),
            status: parseInt(tr.deposit_count ?? 0) > 0 ? "FUNDED" : "EMPTY",
          },
          energyLedger: {
            opCount: parseInt(en.op_count ?? 0), totalCostUnits: parseInt(en.total_cost_units ?? 0),
            stores: parseInt(en.stores ?? 0), deletes: parseInt(en.deletes ?? 0),
            status: parseInt(en.op_count ?? 0) > 0 ? "TRACKING" : "IDLE",
          },
          agentBus: {
            agentCount: ag.length,
            agents: ag.map(a => ({
              id: a.agent_id, band: a.authority_band, intent: a.intent,
              lastSeen: a.updated_at, status: (Date.now() / 1000 - parseFloat(a.updated_at)) < 600 ? "ACTIVE" : "DEGRADED",
            })),
            msgCount: parseInt(bl.msg_count ?? 0), lastMessageAt: bl.last_at,
            status: "ONLINE",
          },
          kernel: {
            eventCount: parseInt(ke.event_count ?? 0), lastEventAt: ke.last_at,
            auditorAgent: aud.agent_id
              ? { id: aud.agent_id, band: aud.authority_band, lastSeen: aud.updated_at }
              : null,
            status: "RUNNING",
          },
          networkNodes: {
            total: parseInt(nn.total ?? 0),
            active: parseInt(nn.active ?? 0),
            live: parseInt(nn.live ?? 0),
            topBand: nn.top_band ?? "",
            latestNm: parseFloat(nn.latest_nm ?? 0),
            status: parseInt(nn.live ?? 0) > 0 ? "ACTIVE" : parseInt(nn.total ?? 0) > 0 ? "IDLE" : "EMPTY",
          },
        },
        summary: {
          proofCoverage,
          totalNxt: parseFloat(tr.total_nxt ?? 0),
          activeAgents: ag.filter(a => (Date.now() / 1000 - parseFloat(a.updated_at)) < 600).length,
          blockchainHeight: parseInt(ch.height ?? 0),
          spectralRecords: parseInt(sp.total),
          networkNodes: parseInt(nn.total ?? 0),
          liveNodes: parseInt(nn.live ?? 0),
        },
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Orbital Treasury + Energy Ledger (Constitutional Economy) ────────────
  // Physical constants for E=hf ordinal valuation
  const H_PLANCK = 6.626e-34;
  const C_LIGHT  = 2.998e8;

  type OrdinalOperation = "STORE" | "UPLOAD" | "RETRIEVE" | "DELETE" | "TRANSMIT" | "ENCODE" | "MESSAGE" | "BROADCAST" | "CALL";

  function calcOrdinal(frequencyHz: number): bigint {
    // NXT ordinal units = ROUND(frequency_hz / 1e6)
    // At 555THz → 555,000,000 units = 5.55 NXT  |  7.83GHz → 7,830 units
    return BigInt(Math.round(frequencyHz / 1e6));
  }

  function calcEnergyCost(frequencyHz: number, op: OrdinalOperation): bigint {
    const factors: Record<string, number> = {
      STORE: 200, UPLOAD: 100, RETRIEVE: 10, DELETE: 50,
      TRANSMIT: 30, ENCODE: 10, MESSAGE: 5, BROADCAST: 150, CALL: 120,
    };
    return BigInt(Math.round((frequencyHz / 1e12) * (factors[op] ?? 10)));
  }

  // ── Universal ordinal deposit — called by every communication input ──────────
  // "Any communication input subject to ordinals must be defined" — NexusOS Constitution
  async function depositOrdinalForInput(params: {
    db: any; ds: any;
    freqHz: number; wavelengthNm: number; psiChannel: string; band: string;
    operation: OrdinalOperation; label: string; sourceRecordId?: string; depositor: string;
  }): Promise<{ ordinalUnits: bigint; energyCost: bigint }> {
    const { db, ds, freqHz, wavelengthNm, psiChannel, band, operation, label, sourceRecordId, depositor } = params;
    const ordinalUnits = calcOrdinal(freqHz);
    const energyCost   = calcEnergyCost(freqHz, operation);
    const srcId = sourceRecordId ?? "input:" + Date.now();
    const memo  = `${operation} ordinal: λ=${wavelengthNm.toFixed(2)}nm ${psiChannel} → ${ordinalUnits} NXT units`;

    await Promise.all([
      // 1. Deposit to Orbital Treasury
      db.execute(ds`
        INSERT INTO orbital_treasury (source_record_id, source_label, source_wavelength_nm, source_frequency_hz,
          source_psi_channel, source_band, ordinal_nxt_units, operation_type, deposited_by, memo)
        VALUES (${srcId}, ${label}, ${wavelengthNm}, ${freqHz}, ${psiChannel}, ${band},
                ${ordinalUnits.toString()}, ${operation}, ${depositor}, ${memo})
      `),
      // 2. Log energy cost to ledger
      db.execute(ds`
        INSERT INTO energy_ledger (record_id, user_address, operation, wavelength_nm, frequency_hz,
          energy_joules, cost_nxt_units, band, psi_channel, memo)
        VALUES (${srcId}, ${depositor}, ${operation}, ${wavelengthNm}, ${freqHz},
                ${H_PLANCK * freqHz}, ${energyCost.toString()}, ${band}, ${psiChannel},
                ${operation + ' energy cost at λ=' + wavelengthNm.toFixed(2) + 'nm'})
      `),
      // 3. Bus log — signals to ecosystem
      db.execute(ds`
        INSERT INTO wnsp_bus_log (src, dst, payload, priority, src_wdm, src_oam, src_pol,
          dst_wdm, dst_oam, dst_pol, route, dispatched_at)
        VALUES ('spectral_db', 'orbital_treasury',
                ${`ORDINAL_INPUT[${operation}]: "${label}" λ=${wavelengthNm.toFixed(2)}nm ordinal=${ordinalUnits} NXT units`},
                2, 0, 0, 0, 0, 0, 0, 'spectral_db→orbital_treasury', ${Date.now() / 1000})
      `),
    ]);
    return { ordinalUnits, energyCost };
  }

  // DELETE a spectral record — ordinal flows to Orbital Treasury
  app.delete("/api/spectral-db/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");

      // Fetch record
      const recR = await db.execute(ds`SELECT * FROM spectral_records WHERE ${ownedSpectralRecord(id, req.user!.id)}`);
      if (!recR.rows.length) return res.status(404).json({ error: "Record not found" });
      const rec: any = recR.rows[0];

      const freqHz = parseFloat(rec.frequency_hz) || 5.45e14;
      const ordinalUnits = calcOrdinal(freqHz);
      const energyCost   = calcEnergyCost(freqHz, "DELETE");
      const wavelengthNm = parseFloat(rec.wavelength_nm) || 550;
      const psiCh        = rec.psi_channel || "Ψ(0,0,H)";
      const band         = rec.band || "GUEST";

      // 1. Deposit ordinal to Orbital Treasury
      await db.execute(ds`
        INSERT INTO orbital_treasury (source_record_id, source_label, source_wavelength_nm, source_frequency_hz,
          source_psi_channel, source_band, ordinal_nxt_units, operation_type, deposited_by, memo)
        VALUES (${id}, ${"Spectral record deletion"}, ${wavelengthNm}, ${freqHz}, ${psiCh}, ${band},
                ${ordinalUnits.toString()}, 'DELETE', ${user?.username ?? 'system'},
                ${'Ordinal reclaimed from λ=' + wavelengthNm.toFixed(2) + 'nm ' + psiCh})
      `);

      // 2. Log energy cost
      await db.execute(ds`
        INSERT INTO energy_ledger (record_id, user_address, operation, wavelength_nm, frequency_hz,
          energy_joules, cost_nxt_units, band, psi_channel, memo)
        VALUES (${id}, ${user?.username ?? 'system'}, 'DELETE', ${wavelengthNm}, ${freqHz},
                ${H_PLANCK * freqHz}, ${energyCost.toString()}, ${band}, ${psiCh},
                ${'DELETE processing cost at λ=' + wavelengthNm.toFixed(2) + 'nm'})
      `);

      // 3. Queue blockchain proof of deletion
      await db.execute(ds`
        INSERT INTO blockchain_tx_pool (id, from_address, to_address, amount_nxt, memo, wavelength_nm, psi_channel, energy_joules, fee_paid, status)
        VALUES (gen_random_uuid()::varchar, ${user?.username ?? 'system'}, 'orbital_treasury',
                ${ordinalUnits.toString()},
                ${'TREASURY_DEPOSIT:' + id + ':ordinal_reclaim:' + wavelengthNm.toFixed(2) + ':' + psiCh},
                ${wavelengthNm}, ${psiCh}, ${H_PLANCK * freqHz}, ${energyCost.toString()}, 'pending')
      `);

      // 4. Mark record as deleted (soft delete — Ψ address preserved in blockchain)
      await db.execute(ds`
        UPDATE spectral_records SET data = COALESCE(data,'{}') ||
          ${JSON.stringify({ status: 'deleted', deletedAt: new Date().toISOString(),
            ordinalReclaimedUnits: ordinalUnits.toString(), deletedBy: user?.username ?? 'system' })}::jsonb
        WHERE id = ${id}
      `);

      // 5. Log to agent bus
      await db.execute(ds`
        INSERT INTO wnsp_bus_log (src, dst, payload, priority, src_wdm, src_oam, src_pol, dst_wdm, dst_oam, dst_pol, route, dispatched_at)
        VALUES ('spectral_db', 'orbital_treasury',
                ${'ORDINAL_DEPOSIT: record=' + id + ' ordinal=' + ordinalUnits + ' NXT units λ=' + wavelengthNm.toFixed(2) + 'nm'},
                2, 0, 0, 0, 0, 0, 0, 'spectral_db→orbital_treasury', ${Date.now() / 1000})
      `);

      res.json({
        success: true,
        recordId: id,
        label: rec.label,
        ordinalReclaimedNxtUnits: ordinalUnits.toString(),
        ordinalNxt: (Number(ordinalUnits) / 1e8).toFixed(8),
        energyCostNxtUnits: energyCost.toString(),
        wavelengthNm,
        psiChannel: psiCh,
        band,
        message: `Ordinal reclaimed: ${ordinalUnits.toLocaleString()} NXT units → Orbital Treasury`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET Orbital Treasury — balance, deposits, energy ledger
  app.get("/api/orbital-treasury", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");
      const limit = parseInt(req.query.limit as string) || 50;

      const [totR, depositsR, energyR, bandR, txPending] = await Promise.all([
        db.execute(ds`SELECT
          COUNT(*) AS deposit_count,
          COALESCE(SUM(ordinal_nxt_units), 0) AS total_ordinal_units,
          COALESCE(SUM(ordinal_nxt_units), 0)::float8 / 1e8 AS total_nxt
          FROM orbital_treasury`),
        db.execute(ds`SELECT id, source_label, source_wavelength_nm, source_frequency_hz,
          source_psi_channel, source_band, ordinal_nxt_units, deposited_by, deposited_at, memo
          FROM orbital_treasury ORDER BY deposited_at DESC LIMIT ${limit}`),
        db.execute(ds`SELECT
          COALESCE(SUM(cost_nxt_units), 0) AS total_energy_cost_units,
          COUNT(*) AS operation_count,
          COUNT(*) FILTER (WHERE operation = 'STORE')    AS stores,
          COUNT(*) FILTER (WHERE operation = 'RETRIEVE') AS retrieves,
          COUNT(*) FILTER (WHERE operation = 'DELETE')   AS deletes,
          COUNT(*) FILTER (WHERE operation = 'TRANSMIT') AS transmits
          FROM energy_ledger`),
        db.execute(ds`SELECT source_band AS band, COUNT(*) AS count, SUM(ordinal_nxt_units) AS units
          FROM orbital_treasury GROUP BY source_band ORDER BY units DESC`),
        db.execute(ds`SELECT COUNT(*) AS cnt FROM blockchain_tx_pool WHERE status = 'pending' AND memo LIKE 'TREASURY_DEPOSIT:%'`),
      ]);

      res.json({
        treasury: totR.rows[0],
        deposits: depositsR.rows,
        energy:   energyR.rows[0],
        byBand:   bandR.rows,
        pendingProofs: (txPending.rows[0] as any)?.cnt ?? 0,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET energy cost preview for any operation
  app.get("/api/orbital-treasury/cost-preview", authenticate, async (req: Request, res: Response) => {
    try {
      const { recordId, operation = "DELETE" } = req.query as any;
      if (!recordId) return res.status(400).json({ error: "recordId query parameter is required" });
      const { db } = await import("./db");
      const { sql: ds } = await import("drizzle-orm");
      const [rec] = (await db.execute(ds`SELECT wavelength_nm, frequency_hz, psi_channel, band, label FROM spectral_records WHERE id = ${recordId} AND ${readableSpectralRecords(req.user!.id)}`)).rows;
      if (!rec) return res.status(404).json({ error: "Record not found" });
      const r: any = rec;
      const freqHz = parseFloat(r.frequency_hz) || 5.45e14;
      const ordinalUnits = calcOrdinal(freqHz);
      const energyCost   = calcEnergyCost(freqHz, operation);
      res.json({
        label: r.label,
        wavelengthNm: parseFloat(r.wavelength_nm),
        psiChannel: r.psi_channel,
        band: r.band,
        frequencyTHz: (freqHz / 1e12).toFixed(4),
        ordinalNxtUnits: ordinalUnits.toString(),
        ordinalNxt: (Number(ordinalUnits) / 1e8).toFixed(8),
        energyCostNxtUnits: energyCost.toString(),
        energyCostNxt: (Number(energyCost) / 1e8).toFixed(8),
        constitutionalFormula: `E=hf: h=${H_PLANCK.toExponential(3)}, f=${(freqHz/1e12).toFixed(4)}THz → ordinal=${ordinalUnits} NXT units`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Blockchain Auditor Agent API ──────────────────────────────────────────
  app.get("/api/blockchain-auditor/status", authenticate, async (req: Request, res: Response) => {
    try {
      const { getAuditorStatus } = await import("./blockchain_auditor");
      const status = getAuditorStatus();
      // Also pull recent bus log entries from this agent
      const { db } = await import("./db");
      const { sql: drizzleSql } = await import("drizzle-orm");
      const logs = await db.execute(drizzleSql`
        SELECT src, dst, payload, dispatched_at
        FROM wnsp_bus_log
        WHERE src = 'blockchain_auditor'
        ORDER BY dispatched_at DESC
        LIMIT 10
      `);
      res.json({ ...status, recentBusLog: logs.rows });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/blockchain-auditor/config", authenticate, async (req: Request, res: Response) => {
    try {
      const { updateAuditorConfig } = await import("./blockchain_auditor");
      const { enabled, intervalMs, threshold } = req.body;
      const patch: any = {};
      if (typeof enabled    === "boolean") patch.enabled    = enabled;
      if (typeof intervalMs === "number")  patch.intervalMs = Math.max(30_000, intervalMs);
      if (typeof threshold  === "number")  patch.threshold  = Math.max(1, threshold);
      updateAuditorConfig(patch);
      const { getAuditorStatus } = await import("./blockchain_auditor");
      res.json({ success: true, ...getAuditorStatus() });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/blockchain-auditor/trigger", authenticate, async (req: Request, res: Response) => {
    try {
      const { triggerAuditCycle } = await import("./blockchain_auditor");
      const result = await triggerAuditCycle();
      res.json({ success: true, result });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Spectral Workspace — Video API ────────────────────────────────────────
  // Upload a video clip via multipart/form-data, encode title → wavelength, store

  app.post("/api/spectral-workspace/video", authenticate, async (req: Request, res: Response) => {
    // Content only: no NXT credit, fee or other financial write is made here.
    if (!await checkRateLimit(req, res, "/api/spectral-workspace/video", 5)) return;
    videoUpload.single("file")(req, res, async (uploadErr) => {
      const stored = (req as any).file as (Express.Multer.File & StoredSpectralVideo) | undefined;
      let committed = false;
      try {
        if (uploadErr) {
          const failure = videoUploadFailure(uploadErr);
          return res.status(failure.status).json({ error: failure.error });
        }
        const { title, description } = req.body;

        if (!stored) return res.status(400).json({ error: "No video file provided" });
        if (!title) return res.status(400).json({ error: "title is required" });
        const visibility = parseVideoVisibility(req.body.visibility);
        if (!visibility) return res.status(400).json({ error: "visibility must be public or private" });

        const encodeText = `${title}${description ? ": " + description : ""}`;
        const encodeRes = await spectralJson(`/api/nexus/dev/encode`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instruction: encodeText, label: title }),
        });
        if (encodeRes.status < 200 || encodeRes.status >= 300) return res.status(502).json({ error: "Spectral encode failed" });
        const enc = encodeRes.data as any;

        const psiMatch = enc.psi_channel?.match(/Ψ\((\d+),\s*(\d+),\s*([HV])\)/);
        const wdm = psiMatch ? parseInt(psiMatch[1]) : 0;
        const oam = psiMatch ? parseInt(psiMatch[2]) : 0;
        const pol = psiMatch ? psiMatch[3] : "H";

        const { db } = await import("./db");
        const { videoUploads, spectralRecords } = await import("@shared/schema");
        const { randomUUID } = await import("crypto");

        const videoId = stored.storageId;
        const nm = enc.wavelength_mid_nm ?? 550;
        const band = nm < 450 ? "SYSTEM" : nm < 520 ? "AUTH" : nm < 625 ? "USER" : "GUEST";

        const record = await db.transaction(async (tx) => {
          await tx.insert(videoUploads).values({
            id: videoId,
            uploaderId: stored.storageOwner,
            uploaderName: (req as any).user?.username ?? "anonymous",
            filename: stored.originalname,
            mimeType: stored.mimetype,
            fileSize: stored.size,
            storageGeneration: stored.storageGeneration,
            visibility,
            status: "ready",
          });
          const [row] = await tx.insert(spectralRecords).values({
            id: randomUUID(),
            label: title,
            content: description ?? title,
            wavelengthNm: String(nm),
            psiChannel: enc.psi_channel ?? "Ψ(0,0,H)",
            wdm, oam, polarisation: pol,
            band,
            energyJoules: String(enc.energy_joules ?? 0),
            lambdaMassKg: String(enc.lambda_mass_kg ?? 0),
            frequencyHz: String(enc.frequency_hz ?? 0),
            data: { type: "video", videoId, mimeType: stored.mimetype, fileSize: stored.size },
          }).returning();
          return row;
        });
        committed = true;

        res.json({ success: true, record, spectral: enc, videoId });
      } catch (err: any) {
        console.error("[spectral-video] upload failed:", err?.message ?? err);
        res.status(500).json({ error: "The video could not be saved. Nothing was charged; please try again." });
      } finally {
        if (stored && !committed) {
          await spectralVideoStore.remove(stored.storageOwner, stored.storageId, stored.storageGeneration).catch(() => {});
        }
      }
    });
  });

  app.get("/api/spectral-workspace/video/:id", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { videoUploads } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const userId = (req as any).user?.id ?? null;
      // Return metadata only (no videoData blob) for the info endpoint.
      // A private upload the caller cannot see is reported as not found.
      const [video] = await db.select({
        id: videoUploads.id, uploaderId: videoUploads.uploaderId,
        uploaderName: videoUploads.uploaderName, filename: videoUploads.filename,
        mimeType: videoUploads.mimeType, fileSize: videoUploads.fileSize,
        duration: videoUploads.duration, status: videoUploads.status,
        visibility: videoUploads.visibility, createdAt: videoUploads.createdAt,
      }).from(videoUploads).where(and(eq(videoUploads.id, req.params.id), readableVideos(userId)));
      if (!video) return res.status(404).json({ error: "Video not found" });
      if (video.visibility !== "public") res.setHeader("Cache-Control", "private, no-store");
      res.json({ video: { ...video, isOwner: video.uploaderId === userId, canSendP2P: canOfferP2PSend(video, userId) } });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Video stream — serves raw binary so <video> tags can play it ───────────
  app.get("/api/spectral-workspace/video/:id/stream", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { videoUploads } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const [video] = await db.select().from(videoUploads)
        .where(and(eq(videoUploads.id, req.params.id), readableVideos((req as any).user?.id)));
      if (!video) return res.status(404).json({ error: "Video not found" });
      if (!video.storageGeneration && !video.videoData) return res.status(404).json({ error: "No video data stored" });

      const mimeType = video.mimeType || "video/mp4";
      const buf = video.storageGeneration ? null : Buffer.from(video.videoData!, "base64");
      const total = buf ? buf.length : video.fileSize;
      const rangeHeader = req.headers.range;
      const range = parseByteRange(rangeHeader, total);
      if (range === "invalid") {
        res.setHeader("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }

      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", mimeType);
      // Private uploads must not be kept by shared caches between viewers.
      res.setHeader("Cache-Control", video.visibility === "public" ? "public, max-age=3600" : "private, no-store");

      // Auto-log peer receipt when a peer streams the first chunk (range start=0 or no range)
      const isFirstChunk = !rangeHeader || rangeHeader.startsWith("bytes=0-");
      if (isFirstChunk) {
        const peer = (req as any).user;
        const peerId = peer?.id ?? null;
        const peerName = peer?.username ?? (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ?? "anonymous";
        // Derive a deterministic Ψ channel from the peer's IP/id so each peer has a unique spectral address
        const seed = peerId ?? peerName;
        const seedCode = seed.split("").reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0);
        const peerWdm = seedCode % 256;
        const peerOam = seedCode % 50;
        const peerPol = seedCode % 2 === 0 ? "H" : "V";
        const peerPsi = `Ψ(${peerWdm},${peerOam},${peerPol})`;
        const peerNm = 380 + (peerWdm / 255) * 400;
        const peerHz = 299792458 / (peerNm * 1e-9);
        const peerBand = peerWdm < 64 ? "SYSTEM" : peerWdm < 128 ? "KERNEL" : peerWdm < 192 ? "USER" : "GUEST";

        // Derive srcPsiChannel deterministically from the uploader's name
        const uploaderSeed = ((video as any).uploaderName ?? "nexus").split("").reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
        const srcWdm = uploaderSeed % 256;
        const srcOam = uploaderSeed % 50;
        const srcPol = uploaderSeed % 2 === 0 ? "H" : "V";
        const srcPsi = `Ψ(${srcWdm},${srcOam},${srcPol})`;

        storage.logP2pReceipt({
          transmissionId: video.id,
          transmissionType: "video",
          filename: video.filename,
          peerId,
          peerName,
          peerPsiChannel: peerPsi,
          peerWavelengthNm: String(peerNm.toFixed(4)),
          peerFrequencyHz: String(peerHz.toFixed(4)),
          peerBand,
          srcPsiChannel: srcPsi,
          bytesReceived: total,
          status: "received",
        }).catch(() => {});
      }

      const start = range ? range.start : 0;
      const end = range ? range.end : total - 1;
      if (range) {
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      }
      res.setHeader("Content-Length", end - start + 1);
      if (buf) return res.end(buf.subarray(start, end + 1));
      const body = spectralVideoStore.read(video.uploaderId, video.id, video.storageGeneration!, range ? { start, end } : undefined);
      body.once("error", (error) => {
        console.error("[spectral-video] stream failed:", error.message);
        if (!res.headersSent) res.status(503).json({ error: "Video storage is unavailable right now" });
        else res.destroy(error);
      });
      res.once("close", () => body.destroy());
      body.pipe(res);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Video sharing — public/private and the private share list ─────────────
  // Access settings only: no NXT, sats or other financial write.
  const ownedVideo = async (videoId: string, userId: string) => {
    const { db } = await import("./db");
    const { videoUploads } = await import("@shared/schema");
    const { eq, and } = await import("drizzle-orm");
    const [video] = await db.select({ id: videoUploads.id, visibility: videoUploads.visibility })
      .from(videoUploads).where(and(eq(videoUploads.id, videoId), eq(videoUploads.uploaderId, userId)));
    return video;
  };
  const listVideoShares = async (videoId: string) => {
    const { db } = await import("./db");
    const { videoUploadShares } = await import("@shared/schema");
    const { eq, asc } = await import("drizzle-orm");
    return db.select({ id: videoUploadShares.id, address: videoUploadShares.recipientAddress, createdAt: videoUploadShares.createdAt })
      .from(videoUploadShares).where(eq(videoUploadShares.videoId, videoId)).orderBy(asc(videoUploadShares.createdAt));
  };

  app.patch("/api/spectral-workspace/video/:id/visibility", authenticate, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).user.id as string;
      const visibility = req.body?.visibility === "public" || req.body?.visibility === "private" ? req.body.visibility : null;
      if (!visibility) return res.status(400).json({ error: "visibility must be public or private" });
      if (!await ownedVideo(req.params.id, userId)) return res.status(404).json({ error: "Video not found" });
      const { db } = await import("./db");
      const { videoUploads } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      await db.update(videoUploads).set({ visibility })
        .where(and(eq(videoUploads.id, req.params.id), eq(videoUploads.uploaderId, userId)));
      res.json({ success: true, visibility });
    } catch (err: any) {
      console.error("[spectral-video] visibility update failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not change who can see this upload" });
    }
  });

  app.get("/api/spectral-workspace/video/:id/shares", authenticate, async (req: Request, res: Response) => {
    try {
      const video = await ownedVideo(req.params.id, (req as any).user.id);
      if (!video) return res.status(404).json({ error: "Video not found" });
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ visibility: video.visibility, shares: await listVideoShares(video.id), max: MAX_VIDEO_SHARES });
    } catch (err: any) {
      res.status(500).json({ error: "Could not load the share list" });
    }
  });

  app.post("/api/spectral-workspace/video/:id/shares", authenticate, async (req: Request, res: Response) => {
    if (!await checkRateLimit(req, res, "/api/spectral-workspace/video/shares", 30)) return;
    try {
      const userId = (req as any).user.id as string;
      const address = typeof req.body?.address === "string" ? req.body.address.trim() : "";
      if (!address || address.length > 300) return res.status(400).json({ error: "Enter an exact registered wave address" });
      const video = await ownedVideo(req.params.id, userId);
      if (!video) return res.status(404).json({ error: "Video not found" });
      const { resolveWlsFileRecipient } = await import("./wls-file-recipient");
      const { pool: sharePool } = await import("./db");
      let recipient: { userId: string; address: string };
      try { recipient = await resolveWlsFileRecipient(sharePool, address); }
      catch (err: any) { return res.status(400).json({ error: err?.message ?? "Recipient wave address is not registered" }); }
      if (recipient.userId === userId) return res.status(400).json({ error: "You can already watch your own upload" });
      const { db } = await import("./db");
      const { videoUploadShares } = await import("@shared/schema");
      const { eq, sql: drizzleSql } = await import("drizzle-orm");
      const added = await db.transaction(async (tx) => {
        // Serialise share-list changes for this upload so the limit holds.
        await tx.execute(drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${"video-shares:" + video.id}))`);
        const [{ count }] = await tx.select({ count: drizzleSql<number>`count(*)::int` })
          .from(videoUploadShares).where(eq(videoUploadShares.videoId, video.id));
        if (count >= MAX_VIDEO_SHARES) return "full" as const;
        const rows = await tx.insert(videoUploadShares)
          .values({ videoId: video.id, recipientUserId: recipient.userId, recipientAddress: recipient.address })
          .onConflictDoNothing().returning({ id: videoUploadShares.id });
        return rows.length ? "added" as const : "exists" as const;
      });
      if (added === "full") return res.status(400).json({ error: `A private upload can be shared with up to ${MAX_VIDEO_SHARES} accounts` });
      res.json({ success: true, alreadyShared: added === "exists", shares: await listVideoShares(video.id) });
    } catch (err: any) {
      console.error("[spectral-video] share failed:", err?.message ?? err);
      res.status(500).json({ error: "Could not share this upload" });
    }
  });

  app.delete("/api/spectral-workspace/video/:id/shares/:shareId", authenticate, async (req: Request, res: Response) => {
    try {
      const video = await ownedVideo(req.params.id, (req as any).user.id);
      if (!video) return res.status(404).json({ error: "Video not found" });
      const { db } = await import("./db");
      const { videoUploadShares } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      await db.delete(videoUploadShares)
        .where(and(eq(videoUploadShares.id, req.params.shareId), eq(videoUploadShares.videoId, video.id)));
      res.json({ success: true, shares: await listVideoShares(video.id) });
    } catch (err: any) {
      res.status(500).json({ error: "Could not remove this person" });
    }
  });

  // ── P2P Receipt API ────────────────────────────────────────────────────────

  // Log a receipt manually (called by frontend when peer acknowledges a text/bus transmission)
  app.post("/api/p2p/receipt", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { transmissionId, transmissionType, filename, srcPsiChannel, bytesReceived } = req.body;
      if (!transmissionId) return res.status(400).json({ error: "transmissionId required" });

      const peer = (req as any).user;
      const peerId = peer?.id ?? null;
      const peerName = peer?.username ?? "anonymous";
      const seed = peerId ?? peerName;
      const seedCode = seed.split("").reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0);
      const peerWdm = seedCode % 256;
      const peerOam = seedCode % 50;
      const peerPol = seedCode % 2 === 0 ? "H" : "V";
      const peerPsi = `Ψ(${peerWdm},${peerOam},${peerPol})`;
      const peerNm = 380 + (peerWdm / 255) * 400;
      const peerHz = 299792458 / (peerNm * 1e-9);
      const peerBand = peerWdm < 64 ? "SYSTEM" : peerWdm < 128 ? "KERNEL" : peerWdm < 192 ? "USER" : "GUEST";

      const receipt = await storage.logP2pReceipt({
        transmissionId,
        transmissionType: transmissionType ?? "text",
        filename: filename ?? null,
        peerId,
        peerName,
        peerPsiChannel: peerPsi,
        peerWavelengthNm: String(peerNm.toFixed(4)),
        peerFrequencyHz: String(peerHz.toFixed(4)),
        peerBand,
        srcPsiChannel: srcPsiChannel ?? null,
        bytesReceived: bytesReceived ?? null,
        status: "received",
      });

      res.json({ success: true, receipt });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get receipts for a specific transmission or all recent receipts
  app.get("/api/p2p/receipts", optionalAuth, async (req: Request, res: Response) => {
    try {
      const transmissionId = req.query.transmissionId as string | undefined;
      const limit = Math.min(parseInt(req.query.limit as string || "50"), 200);
      const receipts = transmissionId
        ? await storage.getP2pReceipts(transmissionId, limit)
        : await storage.getRecentP2pReceipts(limit);
      res.json({ receipts, count: receipts.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Transmission Reports API ───────────────────────────────────────────────

  // Save a new transmission report (called by frontend after text or video transmission)
  app.post("/api/transmission/report", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const {
        documentName, transmissionType, psiChannel, wavelengthNm, frequencyHz, band,
        videoId, spectralRecordId, totalChars, wordCount, avgWavelength, totalEnergy,
        transmissionTimeMs, successRate, photonsEmitted, ordinalUnits, ordinalNxt,
        busSignalSent, rawSummary,
      } = req.body;

      if (!documentName) return res.status(400).json({ error: "documentName required" });

      const report = await storage.saveTransmissionReport({
        documentName,
        transmissionType: transmissionType ?? "text",
        psiChannel: psiChannel ?? null,
        wavelengthNm: wavelengthNm ? String(wavelengthNm) : null,
        frequencyHz: frequencyHz ? String(frequencyHz) : null,
        band: band ?? null,
        videoId: videoId ?? null,
        spectralRecordId: spectralRecordId ?? null,
        totalChars: totalChars ?? 0,
        wordCount: wordCount ?? 0,
        avgWavelength: avgWavelength ? String(avgWavelength) : null,
        totalEnergy: totalEnergy ? String(totalEnergy) : null,
        transmissionTimeMs: transmissionTimeMs ?? null,
        successRate: successRate ? String(successRate) : null,
        photonsEmitted: photonsEmitted ?? 0,
        ordinalUnits: ordinalUnits ?? null,
        ordinalNxt: ordinalNxt ?? null,
        busSignalSent: busSignalSent ?? false,
        uploaderId: user?.id ?? null,
        uploaderName: user?.username ?? null,
        rawSummary: rawSummary ?? null,
      });

      res.json({ success: true, report });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get all transmission reports, enriched with receipt counts
  app.get("/api/transmission/reports", optionalAuth, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const limit = Math.min(parseInt(req.query.limit as string || "50"), 200);
      const uploaderId = req.query.uploaderId as string | undefined;

      const { db: drizzleDb } = await import("./db");
      const { transmissionReports: txReports, p2pReceipts: receipts } = await import("@shared/schema");
      const { sql: drizzleSql, desc: drizzleDesc, eq: drizzleEq } = await import("drizzle-orm");

      // Get reports
      const reports = await storage.getTransmissionReports(uploaderId, limit);

      // For each report, count receipts by matching psiChannel → srcPsiChannel or videoId → transmissionId
      const enriched = await Promise.all(reports.map(async (r) => {
        const [countRow] = await drizzleDb.select({
          count: drizzleSql<number>`count(*)::int`,
        }).from(receipts).where(
          r.videoId
            ? drizzleEq(receipts.transmissionId, r.videoId)
            : drizzleSql`false`
        );

        const peerRows = r.videoId
          ? await drizzleDb.select({
              peerName: receipts.peerName,
              peerPsiChannel: receipts.peerPsiChannel,
              peerWavelengthNm: receipts.peerWavelengthNm,
              peerBand: receipts.peerBand,
              receivedAt: receipts.receivedAt,
            }).from(receipts)
              .where(drizzleEq(receipts.transmissionId, r.videoId))
              .limit(10)
          : [];

        return {
          ...r,
          receiptCount: countRow?.count ?? 0,
          recentReceipts: peerRows,
        };
      }));

      res.json({ reports: enriched, count: enriched.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Network Node Discovery ─────────────────────────────────────────────────

  function ceseEncode(name: string): { wavelengthNm: number; frequencyThz: number; psiChannel: string; emissionBand: string } {
    const codes = name.toUpperCase().split("").map((c: string) => c.charCodeAt(0)).filter((c: number) => c >= 32 && c <= 126);
    if (!codes.length) codes.push(77); // fallback to 'M'
    const avg = codes.reduce((a: number, b: number) => a + b, 0) / codes.length;
    const nm = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(4));
    const thz = parseFloat((299792458 / (nm * 1e-9) / 1e12).toFixed(4));
    const wdm = Math.floor((nm - 380) / 4) + 1;
    const oam = codes.reduce((a: number, b: number) => a + b, 0) % 100;
    const pol = codes.length % 2 === 0 ? "H" : "V";
    let band = "YELLOW";
    if (nm < 450) band = "VIOLET";
    else if (nm < 495) band = "BLUE";
    else if (nm < 520) band = "CYAN";
    else if (nm < 565) band = "GREEN";
    else if (nm < 590) band = "YELLOW";
    else if (nm < 625) band = "ORANGE";
    else band = "RED";
    return { wavelengthNm: nm, frequencyThz: thz, psiChannel: `Ψ(${wdm},${oam},${pol})`, emissionBand: band };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // WNSP REGISTRY — Spectral address bridge (TCP/IP overlay for wnsp:// URIs)
  // Phase 1: HTTP. Phase 2: native photonic when Moore's law hardware arrives.
  // CE→SE (WASCII v1.0): every label derives a deterministic Ψ(wdm,oam,pol) address.
  // ════════════════════════════════════════════════════════════════════════════

  // ── CE→SE helper (server-side WASCII v1.0) ──────────────────────────────
  function ceSe(text: string) {
    const codes = text.toUpperCase().split("").map(c => c.charCodeAt(0)).filter(c => c >= 32 && c <= 126);
    const sum   = codes.reduce((a, b) => a + b, 0);
    const avg   = sum / (codes.length || 1);
    const nm    = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(4));
    const wdm   = Math.floor((nm - 380) / 4) + 1;
    const oam   = sum % 100;
    const pol   = codes.length % 2 === 0 ? "H" : "V";
    const band  = nm < 450 ? "VIOLET" : nm < 495 ? "BLUE" : nm < 520 ? "CYAN" : nm < 565 ? "GREEN" : nm < 590 ? "YELLOW" : nm < 625 ? "ORANGE" : "RED";
    const slug  = text.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    return { nm, wdm, oam, pol, band, psi: `Ψ(${wdm},${oam},${pol})`, uri: `wnsp://Ψ(${wdm},${oam},${pol})/${slug}` };
  }

  // ── WNSP Density Equation helper (Node.js side) ────────────────────────────
  // D_channel = 1 · N_OAM · N_Pol · R_sym · M
  // D_energy  = D_channel · λ / (h · c)
  // This is the Λ=hf/c² curve applied per WDM channel:
  // higher WDM (longer λ, lower compression state) → lower energy per photon
  // → more symbols per joule → cheaper communication.
  function channelDensity(wdm: number, rSym = 2, m = 1) {
    const h           = 6.62607015e-34;          // Planck's constant
    const c           = 299_792_458;             // speed of light
    const N_OAM       = 50;
    const N_POL       = 2;
    const wdmClamped  = Math.max(1, Math.min(256, wdm));
    const wavelengthNm = 380 + (wdmClamped - 1) * 4 + 2;   // centre of WDM band
    const wavelengthM = wavelengthNm * 1e-9;
    const freqHz      = c / wavelengthM;
    const energyJ     = h * freqHz;
    const energyEv    = energyJ / 1.602176634e-19;
    const lambdaMass  = energyJ / (c * c);
    const subChannels = N_OAM * N_POL;           // 100 per WDM slot
    const dChannel    = subChannels * rSym * m;
    const dEnergy     = dChannel * wavelengthM / (h * c);
    return {
      equation:          "D_channel = 1 · N_OAM · N_Pol · R_sym · M",
      energy_equation:   "D_energy = D_channel · λ / (h · c)",
      wdm_band:          wdmClamped,
      wavelength_nm:     parseFloat(wavelengthNm.toFixed(2)),
      frequency_thz:     parseFloat((freqHz / 1e12).toFixed(4)),
      energy_ev:         parseFloat(energyEv.toFixed(4)),
      energy_joules:     energyJ,
      lambda_mass_kg:    lambdaMass,
      sub_channels:      subChannels,
      d_channel:         dChannel,                  // symbols / cycle at this WDM slot
      d_energy_per_joule: parseFloat(dEnergy.toFixed(2)),
      r_sym:             rSym,
      m,
      hilbert_note:      `This WDM band contributes ${subChannels} of the 51,200 Hilbert channels (${N_OAM} OAM × ${N_POL} Pol).`,
      compression_note:  `Higher λ = lower compression state = lower energy per photon = higher symbols/joule.`,
    };
  }

  // ── Public registry — list all public addresses ────────────────────────
  app.get("/api/wnsp/registry", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { desc, eq } = await import("drizzle-orm");
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
      const resourceType = req.query.type as string | undefined;

      const query = db.select().from(wnspRegistry)
        .where(eq(wnspRegistry.isPublic, true))
        .orderBy(desc(wnspRegistry.createdAt))
        .limit(limit);

      const entries = await (resourceType
        ? db.select().from(wnspRegistry).where(eq(wnspRegistry.resourceType, resourceType)).orderBy(desc(wnspRegistry.createdAt)).limit(limit)
        : query);

      res.json({ entries, total: entries.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Resolve a Ψ address → resource ────────────────────────────────────
  // GET /api/wnsp/resolve?psi=Ψ(39,7,H)&path=nexus
  app.get("/api/wnsp/resolve", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq, ilike, or } = await import("drizzle-orm");
      const psi  = decodeURIComponent((req.query.psi as string) || "");
      const path = decodeURIComponent((req.query.path as string) || "");
      const uri  = req.query.uri as string | undefined;

      if (!psi && !uri) return res.status(400).json({ error: "Provide psi or uri query param" });

      const lookupUri = uri || `wnsp://${psi}/${path}`.replace(/\/+$/, "");
      const lookupPsi = psi || lookupUri.match(/Ψ\([^)]+\)/)?.[0] || "";

      // exact URI match first, then Ψ channel match
      const resolvedRows = await resolveWnspRegistry(wavePool, lookupUri, lookupPsi);
      const { inArray } = await import("drizzle-orm");
      const entries = resolvedRows.length ? await db.select().from(wnspRegistry)
        .where(inArray(wnspRegistry.id, resolvedRows.map(r => r.id))) : [];

      // increment resolve count
      if (entries.length > 0) {
        const { sql: dsql } = await import("drizzle-orm");
        await db.update(wnspRegistry)
          .set({ resolveCount: dsql`${wnspRegistry.resolveCount} + 1` })
          .where(eq(wnspRegistry.id, entries[0].id));
      }

      // also search spectral DB for records at this channel
      const { spectralRecords } = await import("@shared/schema");
      const spectral = lookupPsi ? await db.select().from(spectralRecords).where(sql`${spectralRecords.psiChannel} = ${lookupPsi} AND ${publicSpectralRecords}`).limit(10) : [];

      // add density at resolved channel compression state
      const wdmMatch = lookupPsi.match(/Ψ\((\d+),/);
      const resolvedDensity = wdmMatch ? channelDensity(parseInt(wdmMatch[1])) : null;
      res.json({ resolved: entries.length > 0, entries, spectral, query: { psi: lookupPsi, path, uri: lookupUri }, channel_density: resolvedDensity });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Lookup a user's canonical wnsp:// address ─────────────────────────
  app.get("/api/wnsp/user/:username", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersTable, wnspRegistry } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const { username } = req.params;

      const [user] = await db.select().from(usersTable).where(eq(usersTable.username, username));
      if (!user) return res.status(404).json({ error: "User not found" });

      const enc = ceSe(username);

      // find or return computed address
      const [entry] = await db.select().from(wnspRegistry)
        .where(and(eq(wnspRegistry.resourceType, "user"), eq(wnspRegistry.resourceId, user.id)));

      res.json({
        username,
        userId: user.id,
        spectral: {
          psiChannel: enc.psi, wavelengthNm: enc.nm, wdm: enc.wdm, oam: enc.oam,
          polarisation: enc.pol, band: enc.band, wnspUri: enc.uri,
          httpUrl: `/profile/${username}`,
        },
        registered: !!entry,
        entry: entry ?? null,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Register a wnsp:// address (auth required) ─────────────────────────
  app.post("/api/wnsp/register", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const { label, resourceType = "user", resourceId, httpUrl, description, isPublic = true } = req.body;

      if (!label) return res.status(400).json({ error: "label is required" });
      let ownerResourceId = resourceId ?? null;
      if (resourceType === "user") {
        if (resourceId && resourceId !== req.user!.id)
          return res.status(403).json({ error: "A user address must be registered by its own account" });
        ownerResourceId = req.user!.id;
      } else if (resourceType === "wallet") {
        const wallet = await storage.getWallet(req.user!.id);
        if (!wallet || (resourceId && resourceId !== wallet.id))
          return res.status(403).json({ error: "A wallet address must be registered by its actual wallet owner" });
        ownerResourceId = wallet.id;
      }
      const enc = ceSe(label);

      // check for duplicate
      const [existing] = await db.select().from(wnspRegistry).where(eq(wnspRegistry.wnspUri, enc.uri));
      if (existing) return res.status(409).json({ error: "Address already registered", existing });

      const [entry] = await db.insert(wnspRegistry).values({
        wnspUri:      enc.uri,
        psiChannel:   enc.psi,
        wdm:          enc.wdm,
        oam:          enc.oam,
        polarisation: enc.pol,
        wavelengthNm: String(enc.nm),
        band:         enc.band,
        label,
        ceInput:      label,
        resourceType,
        resourceId:   ownerResourceId,
        httpUrl:      httpUrl ?? null,
        description:  description ?? null,
        registeredBy: (req as any).user?.id,
        isPublic,
        isCanonical:  false,
      }).returning();

      res.status(201).json({ success: true, entry, spectral: enc, channel_density: channelDensity(enc.wdm) });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Auto-register canonical user address ──────────────────────────────
  app.post("/api/wnsp/auto-register-me", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const user = (req as any).user!;
      const enc  = ceSe(user.username);

      // idempotent: upsert by resource
      const [existing] = await db.select().from(wnspRegistry)
        .where(and(eq(wnspRegistry.resourceType, "user"), eq(wnspRegistry.resourceId, user.id)));
      if (existing) return res.json({ success: true, entry: existing, spectral: enc, created: false, channel_density: channelDensity(enc.wdm) });

      const [entry] = await db.insert(wnspRegistry).values({
        wnspUri:      enc.uri,
        psiChannel:   enc.psi,
        wdm:          enc.wdm,
        oam:          enc.oam,
        polarisation: enc.pol,
        wavelengthNm: String(enc.nm),
        band:         enc.band,
        label:        user.username,
        ceInput:      user.username,
        resourceType: "user",
        resourceId:   user.id,
        httpUrl:      `/profile/${user.username}`,
        description:  `Canonical spectral identity for ${user.username}`,
        registeredBy: user.id,
        isPublic:     true,
        isCanonical:  true,
      }).returning();

      const cd = channelDensity(enc.wdm);
      res.status(201).json({ success: true, entry, spectral: enc, created: true, channel_density: cd });
    } catch (err: any) {
      if (err.message?.includes("unique")) {
        const e2 = ceSe((req as any).user!.username);
        return res.json({ success: true, note: "Address already claimed at this channel", spectral: e2, channel_density: channelDensity(e2.wdm) });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── Preview CE→SE for any text without storing ─────────────────────────
  app.get("/api/wnsp/preview", async (req: Request, res: Response) => {
    const text = (req.query.text as string) || "";
    if (!text) return res.status(400).json({ error: "text is required" });
    const enc = ceSe(text);
    res.json({
      ...enc,
      channel_density: channelDensity(enc.wdm),
    });
  });

  // ── GitHub Bridge ─────────────────────────────────────────────────────
  app.get("/api/github/profile", authenticate, async (req: Request, res: Response) => {
    try {
      const { getGitHubClient } = await import("./github");
      const octokit = await getGitHubClient();
      const { data: user } = await octokit.users.getAuthenticated();
      const { data: repos } = await octokit.repos.listForAuthenticatedUser({ per_page: 100, sort: "updated" });
      const stars = repos.reduce((s: number, r: any) => s + (r.stargazers_count || 0), 0);
      const forks = repos.reduce((s: number, r: any) => s + (r.forks_count || 0), 0);
      res.json({ user, repoCount: repos.length, totalStars: stars, totalForks: forks });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/github/repos", authenticate, async (req: Request, res: Response) => {
    try {
      const { getGitHubClient } = await import("./github");
      const octokit = await getGitHubClient();
      const { data } = await octokit.repos.listForAuthenticatedUser({
        per_page: 30, sort: "updated", affiliation: "owner",
      });
      // attach WNSP-URI derived from repo name
      const { deriveChannel, buildUri } = await import("./physics");
      const enriched = data.map((r: any) => {
        const enc = deriveChannel(r.name);
        return {
          id: r.id, name: r.name, full_name: r.full_name,
          description: r.description, html_url: r.html_url,
          language: r.language, stargazers_count: r.stargazers_count,
          forks_count: r.forks_count, open_issues_count: r.open_issues_count,
          private: r.private, fork: r.fork,
          updated_at: r.updated_at, pushed_at: r.pushed_at,
          default_branch: r.default_branch,
          topics: r.topics ?? [],
          wnsp: { psi: enc.psi, nm: enc.nm, band: enc.band, uri: buildUri(enc.wdm, enc.oam, enc.pol, r.name) },
        };
      });
      res.json({ repos: enriched, total: enriched.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/github/activity", authenticate, async (req: Request, res: Response) => {
    try {
      const { getGitHubClient } = await import("./github");
      const octokit = await getGitHubClient();
      const { data: user } = await octokit.users.getAuthenticated();
      const { data: events } = await octokit.activity.listPublicEventsForUser({
        username: user.login, per_page: 30,
      });
      res.json({ events, username: user.login });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Public ledger — all NXT transactions ─────────────────────────────
  app.get("/api/ledger", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: drizzleSql } = await import("drizzle-orm");

      const search  = (req.query.search  as string) || "";
      const type    = (req.query.type    as string) || "";
      const limit   = Math.min(parseInt(req.query.limit  as string) || 50, 200);
      const offset  = parseInt(req.query.offset as string) || 0;

      const whereSearch = search
        ? drizzleSql`AND (wf.address ILIKE ${'%'+search+'%'} OR wt.address ILIKE ${'%'+search+'%'} OR uf.username ILIKE ${'%'+search+'%'} OR ut.username ILIKE ${'%'+search+'%'})`
        : drizzleSql``;
      const whereType = type
        ? drizzleSql`AND t.type = ${type}`
        : drizzleSql``;

      const txRows = await db.execute(drizzleSql`
        SELECT
          t.id, t.amount, t.fee, t.type, t.status,
          t.wavelength, t.frequency, t.energy_cost,
          t.metadata, t.created_at, t.confirmed_at,
          wf.address AS from_address, uf.username AS from_username,
          wt.address AS to_address,   ut.username AS to_username
        FROM transactions t
        LEFT JOIN wallets wf ON wf.id = t.from_wallet_id
        LEFT JOIN users   uf ON uf.id = wf.user_id
        LEFT JOIN wallets wt ON wt.id = t.to_wallet_id
        LEFT JOIN users   ut ON ut.id = wt.user_id
        WHERE 1=1 ${whereSearch} ${whereType}
        ORDER BY t.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `);

      const statsRows = await db.execute(drizzleSql`
        SELECT
          COUNT(*)::int                                     AS total_count,
          COALESCE(SUM(amount::numeric), 0)::text           AS total_volume,
          COALESCE(SUM(fee::numeric), 0)::text              AS total_fees,
          COUNT(DISTINCT COALESCE(from_wallet_id::text,''))::int AS unique_senders,
          MIN(created_at)::text                             AS first_tx,
          MAX(created_at)::text                             AS last_tx
        FROM transactions
      `);

      const typeRows = await db.execute(drizzleSql`
        SELECT type, COUNT(*)::int AS cnt, COALESCE(SUM(amount::numeric),0)::text AS vol
        FROM transactions GROUP BY type ORDER BY cnt DESC
      `);

      res.json({
        transactions: txRows.rows,
        stats: statsRows.rows[0] ?? {},
        types: typeRows.rows,
        pagination: { limit, offset },
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Only public, registered, account-owned wave addresses can be picked for delivery.
  app.get("/api/directory/recipients", authenticate, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (req.query.q !== undefined &&
      (typeof req.query.q !== "string" || req.query.q.length > 80)) {
      return res.status(400).json({ error: "Search must be text of at most 80 characters" });
    }
    try {
      const { pool } = await import("./db");
      const { waveRecipientDirectory } = await import("./wave-recipient-directory");
      res.json(await waveRecipientDirectory(pool, req.user!.id, req.query.q));
    } catch {
      res.status(500).json({ error: "Could not load recipient directory. Please try again." });
    }
  });

  // ── User directory (public) ───────────────────────────────────────────
  app.get("/api/directory", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersTable, wallets } = await import("@shared/schema");
      const { eq, asc } = await import("drizzle-orm");
      const rows = await db.select({
        id: usersTable.id, username: usersTable.username,
        role: usersTable.role, createdAt: usersTable.createdAt,
        spectralWdm: usersTable.spectralWdm, spectralOam: usersTable.spectralOam,
        spectralPol: usersTable.spectralPol, spectralNm: usersTable.spectralNm,
        spectralBand: usersTable.spectralBand,
      }).from(usersTable)
        .where(eq(usersTable.isActive, true))
        .orderBy(asc(usersTable.spectralWdm));

      const enriched = await Promise.all(rows.map(async u => {
        const [wallet] = await db.select({ address: wallets.address })
          .from(wallets).where(eq(wallets.userId, u.id));
        const enc = ceSe(u.username);
        const storedWdm = u.spectralWdm ?? enc.wdm;
        const authorityBand = resolveAuthorityBand(u.spectralBand, storedWdm);
        return {
          username: u.username, role: u.role, createdAt: u.createdAt,
          wallet: wallet ? { address: wallet.address } : null,
          spectral: { ...enc, band: authorityBand, frequencyTHz: (299_792_458 / (enc.nm * 1e-9) / 1e12).toFixed(4) },
        };
      }));

      res.json({ users: enriched, total: enriched.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Public profile endpoint ───────────────────────────────────────────
  app.get("/api/profile/:username", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersTable, wallets, spectralRecords, wnspRegistry, blockchainTxPool } = await import("@shared/schema");
      const { eq, and, desc, count } = await import("drizzle-orm");
      const { username } = req.params;

      const [user] = await db.select({
        id: usersTable.id, username: usersTable.username,
        role: usersTable.role, createdAt: usersTable.createdAt,
        bio: usersTable.bio, avatarUrl: usersTable.avatarUrl,
        country: usersTable.country, stateRegion: usersTable.stateRegion,
        spectralBand: usersTable.spectralBand, spectralWdm: usersTable.spectralWdm,
      }).from(usersTable).where(and(eq(usersTable.username, username), eq(usersTable.isActive, true)));

      if (!user) return res.status(404).json({ error: "User not found" });

      // wallet (public address only)
      const [wallet] = await db.select({ address: wallets.address })
        .from(wallets).where(eq(wallets.userId, user.id));

      // wnsp identity
      const enc = ceSe(username);
      const [wnspEntry] = await db.select().from(wnspRegistry)
        .where(and(eq(wnspRegistry.resourceType, "user"), eq(wnspRegistry.resourceId, user.id)));

      // spectral records at the user's canonical Ψ channel (content at their wavelength)
      const channelRecords = await db.select({
        id: spectralRecords.id, label: spectralRecords.label,
        band: spectralRecords.band, wavelengthNm: spectralRecords.wavelengthNm,
        psiChannel: spectralRecords.psiChannel, data: spectralRecords.data,
        createdAt: spectralRecords.createdAt,
      }).from(spectralRecords)
        .where(sql`${spectralRecords.psiChannel} = ${enc.psi} AND ${publicSpectralRecords}`)
        .orderBy(desc(spectralRecords.createdAt))
        .limit(12);

      // blockchain tx count (sent from their wallet)
      const [{ value: txCount }] = wallet
        ? await db.select({ value: count() }).from(blockchainTxPool).where(eq(blockchainTxPool.fromAddress, wallet.address))
        : [{ value: 0 }];

      // wnsp addresses they registered
      const registered = await db.select().from(wnspRegistry)
        .where(eq(wnspRegistry.registeredBy, user.id))
        .orderBy(desc(wnspRegistry.createdAt)).limit(20);

      // Resolve authority band — prefer stored DB value (SYSTEM/KERNEL/USER/GUEST),
      // fall back to WDM-derived band so colour names ("YELLOW") never reach the UI.
      const storedWdm  = user.spectralWdm ?? enc.wdm;
      const authorityBand: string = resolveAuthorityBand(user.spectralBand, storedWdm);

      const profileDensity = channelDensity(enc.wdm);
      res.json({
        user: { id: user.id, username: user.username, role: user.role, createdAt: user.createdAt,
          bio: user.bio ?? null, avatarUrl: user.avatarUrl ?? null,
          country: user.country ?? null, stateRegion: user.stateRegion ?? null },
        wallet: wallet ? { address: wallet.address } : null,
        spectral: {
          ...enc,
          band: authorityBand,
          registered: !!wnspEntry, entry: wnspEntry ?? null,
          httpUrl: `/profile/${username}`,
        },
        channel_density: profileDensity,
        content: { recent: channelRecords, total: channelRecords.length },
        blockchain: { txCount: Number(txCount) },
        wnspAddresses: registered,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── User Credentials — Upload ─────────────────────────────────────────
  app.post("/api/profile/credentials", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { userCredentials } = await import("@shared/schema");
      const userId = (req as any).user!.id;
      const { name, credentialType = "other", issuer, issuedDate, expiryDate,
              fileName, fileType, fileData, fileSize, visibility = "private" } = req.body;

      if (!name || !fileName || !fileData) {
        return res.status(400).json({ error: "name, fileName, and fileData are required" });
      }
      if (fileData.length > 10 * 1024 * 1024) {
        return res.status(413).json({ error: "File too large — max 10 MB" });
      }

      // Derive spectral address from credential name via WASCII CE→SE
      const enc = ceSe(name);

      const [cred] = await db.insert(userCredentials).values({
        userId, name, credentialType, issuer: issuer ?? null,
        issuedDate: issuedDate ?? null, expiryDate: expiryDate ?? null,
        fileName, fileType: fileType ?? "application/octet-stream",
        fileData, fileSize: fileSize ?? null, visibility,
        psiChannel: enc.psi, wavelengthNm: String(enc.nm),
      }).returning();

      const { fileData: _fd, ...credSafe } = cred as any;
      res.status(201).json({ success: true, credential: credSafe, spectral: enc });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── User Credentials — List (own = all, others = public only) ─────────────
  app.get("/api/profile/:username/credentials", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersTable, userCredentials } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const { username } = req.params;

      const [targetUser] = await db.select({ id: usersTable.id }).from(usersTable)
        .where(eq(usersTable.username, username));
      if (!targetUser) return res.status(404).json({ error: "User not found" });

      const currentUserId = (req as any).user?.id ?? null;
      const isSelf = currentUserId === targetUser.id;

      const rows = await db.select({
        id: userCredentials.id,
        credentialType: userCredentials.credentialType,
        name: userCredentials.name,
        issuer: userCredentials.issuer,
        issuedDate: userCredentials.issuedDate,
        expiryDate: userCredentials.expiryDate,
        fileName: userCredentials.fileName,
        fileType: userCredentials.fileType,
        fileSize: userCredentials.fileSize,
        visibility: userCredentials.visibility,
        psiChannel: userCredentials.psiChannel,
        wavelengthNm: userCredentials.wavelengthNm,
        createdAt: userCredentials.createdAt,
      }).from(userCredentials)
        .where(
          isSelf
            ? eq(userCredentials.userId, targetUser.id)
            : and(eq(userCredentials.userId, targetUser.id), eq(userCredentials.visibility, "public"))
        );

      res.json({ credentials: rows, isSelf });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── User Credentials — Download file ──────────────────────────────────────
  app.get("/api/profile/credentials/:id/download", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { userCredentials } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [cred] = await db.select().from(userCredentials).where(eq(userCredentials.id, req.params.id));
      if (!cred) return res.status(404).json({ error: "Credential not found" });

      const currentUserId = (req as any).user?.id ?? null;
      if (cred.visibility !== "public" && cred.userId !== currentUserId) {
        return res.status(403).json({ error: "Private credential" });
      }

      const buf = Buffer.from(cred.fileData.replace(/^data:[^,]+,/, ""), "base64");
      res.setHeader("Content-Type", cred.fileType ?? "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${cred.fileName}"`);
      res.send(buf);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── User Credentials — Delete ─────────────────────────────────────────────
  app.delete("/api/profile/credentials/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { userCredentials } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const userId = (req as any).user!.id;
      const deleted = await db.delete(userCredentials)
        .where(and(eq(userCredentials.id, req.params.id), eq(userCredentials.userId, userId)))
        .returning();
      if (deleted.length === 0) return res.status(404).json({ error: "Not found or not your credential" });
      res.json({ success: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/network/nodes", async (req: Request, res: Response) => {
    try {
      const status = req.query.status as string | undefined;
      const nodes = await storage.getNetworkNodes(status);
      const active = nodes.filter(n => {
        const secsSince = (Date.now() - new Date(n.lastBeaconAt).getTime()) / 1000;
        return n.status === "active" && secsSince < 300;
      }).length;
      // Public view: no node key (embeds the owner's account ID), no endpoint.
      res.json({ nodes: nodes.map(toPublicNetworkNode), total: nodes.length, active });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to get network nodes" });
    }
  });

  // Signed-in owner's own node IDs, so the UI can offer Beacon only on them.
  app.get("/api/network/nodes/mine", authenticate, async (req: Request, res: Response) => {
    try {
      const nodes = await storage.getNetworkNodes();
      const ids = nodes.filter(n => isNetworkNodeOwner(n, req.user!.id)).map(n => n.id);
      res.json({ ids });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to get your network nodes" });
    }
  });

  app.post("/api/network/nodes/register", authenticate, async (req, res) => {
    try {
      const { name, purpose, endpoint, capabilities = [] } = req.body;
      if (!name) return res.status(400).json({ error: "name is required" });
      const spectral = ceseEncode(name);
      const nodeKey = `${req.user!.id}-${name.toLowerCase().replace(/\s+/g, "-")}`;
      const node = await storage.registerNetworkNode({
        nodeKey,
        name,
        purpose: purpose || null,
        wavelengthNm: spectral.wavelengthNm.toString(),
        frequencyThz: spectral.frequencyThz.toString(),
        psiChannel: spectral.psiChannel,
        emissionBand: spectral.emissionBand,
        status: "active",
        endpoint: endpoint || null,
        capabilities: Array.isArray(capabilities) ? capabilities : [],
        lastBeaconAt: new Date(),
      });
      res.status(201).json({ node, spectral });
      // ── BTC auto-inscription hook — node registration ──────────────────────
      import("./btc-bridge-service").then(({ btcBridge }) => {
        // No username, user ID/node key, wallet or Ψ channel — node
        // registration is not a financial record (founder transparency rule).
        btcBridge.triggerFromNodeRegister({
          nodeRowId:    node.id,
          band:         spectral.emissionBand,
          wavelengthNm: String(spectral.wavelengthNm),
        }).catch(() => {});
      }).catch(() => {});
    } catch (error: any) {
      console.error("Register node error:", error);
      res.status(500).json({ error: "Failed to register node" });
    }
  });

  // Owner-only heartbeat: accepts the node key (returned to the owner at
  // registration) or the public node id; other accounts are refused.
  app.post("/api/network/nodes/:nodeKey/beacon", authenticate, createNodeBeaconHandler(storage));

  // ── Unified Feed ──────────────────────────────────────────────────────────
  app.get("/api/feed", authenticate, async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const limit = Math.min(parseInt(req.query.limit as string) || 40, 100);
      const items: any[] = [];

      // Messages (inbox)
      try {
        const inbox = await storage.getInbox(userId, 10);
        for (const { message, sender } of inbox) {
          items.push({
            id: `msg-${message.id}`,
            type: "message",
            title: `Message from ${sender.username}`,
            preview: isLockedMessage(message.content) ? "Locked message" : message.content.substring(0, 120) || "[spectral encoded]",
            meta: {
              senderId: sender.id,
              senderUsername: sender.username,
              isRead: message.isRead,
              hasEncoding: !!message.encodedFrames,
              wavelengthMin: message.wavelengthMin,
              wavelengthMax: message.wavelengthMax,
              totalLambdaMass: message.totalLambdaMass,
            },
            href: `/inbox`,
            createdAt: message.createdAt,
          });
        }
      } catch (_) {}

      // Live streams
      try {
        const liveStreams = await storage.getLiveStreams(8);
        for (const { stream, broadcaster } of liveStreams) {
          items.push({
            id: `stream-${stream.id}`,
            type: "stream",
            title: stream.title || `Live: ${broadcaster.username}`,
            preview: stream.description || "Live broadcast on WNSP channel",
            meta: {
              broadcasterId: broadcaster.id,
              broadcasterUsername: broadcaster.username,
              status: stream.status,
              streamType: stream.streamType,
              viewerCount: stream.viewerCount,
              spectralChannel: (stream as any).spectralChannel ?? null,
            },
            href: `/streaming/${stream.id}`,
            createdAt: stream.createdAt,
          });
        }
      } catch (_) {}

      // User's own streams (recent)
      try {
        const myStreams = await storage.getUserStreams(userId, 5);
        for (const stream of myStreams) {
          if (stream.status !== "live") {
            items.push({
              id: `mystream-${stream.id}`,
              type: "stream",
              title: stream.title || "Your stream",
              preview: stream.description || "Your broadcast archive",
              meta: {
                status: stream.status,
                streamType: stream.streamType,
                viewerCount: stream.viewerCount,
                spectralChannel: (stream as any).spectralChannel ?? null,
                isOwn: true,
              },
              href: `/streaming/${stream.id}`,
              createdAt: stream.createdAt,
            });
          }
        }
      } catch (_) {}

      // Secure documents
      try {
        const docs = await storage.getSecureDocuments(userId, 8);
        for (const doc of docs) {
          items.push({
            id: `doc-${doc.id}`,
            type: "document",
            title: (doc as any).title || "Secure Document",
            preview: (doc as any).content ? (doc as any).content.substring(0, 120) : "Encrypted document",
            meta: {
              accessLevel: (doc as any).accessLevel,
              lambdaSignature: doc.lambdaSignature,
              spectralHash: (doc as any).spectralHash,
              isEncrypted: (doc as any).isEncrypted,
            },
            href: `/secure-docs`,
            createdAt: doc.createdAt,
          });
        }
      } catch (_) {}

      // Uploaded files
      try {
        const files = await storage.getUploadedFiles(userId, 8);
        for (const file of files) {
          items.push({
            id: `file-${file.id}`,
            type: "upload",
            title: file.originalName || file.filename,
            preview: `${(file.size / 1024 / 1024).toFixed(2)} MB · ${file.mimeType}`,
            meta: {
              mimeType: file.mimeType,
              fileSize: file.size,
              status: file.status,
              spectralHash: (file as any).spectralHash,
              downloadUrl: (file as any).fileUrl,
            },
            href: `/workspace/transmission`,
            createdAt: file.createdAt,
          });
        }
      } catch (_) {}

      // Wallet transactions
      try {
        const wallet = await storage.getWallet(userId);
        if (wallet) {
          const txs = await storage.getTransactions(wallet.id, 10);
          for (const tx of txs) {
            const isSend = (tx as any).fromAddress === wallet.address;
            items.push({
              id: `tx-${tx.id}`,
              type: "transaction",
              title: isSend ? `Sent ${tx.amount} NXT` : `Received ${tx.amount} NXT`,
              preview: (tx as any).memo || (isSend ? `→ ${(tx as any).toAddress}` : `← ${(tx as any).fromAddress}`),
              meta: {
                amount: tx.amount,
                fee: tx.fee,
                fromAddress: (tx as any).fromAddress,
                toAddress: (tx as any).toAddress,
                status: (tx as any).status,
                wavelength: tx.wavelength,
                energyCost: tx.energyCost,
                isSend,
              },
              href: `/wallet`,
              createdAt: tx.createdAt,
            });
          }
        }
      } catch (_) {}

      // Sort by createdAt descending, take top `limit`
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const feed = items.slice(0, limit);

      res.json({ feed, total: feed.length });
    } catch (error: any) {
      console.error("Feed error:", error);
      res.status(500).json({ error: "Failed to load feed" });
    }
  });

  app.get("/api/spectral-workspace/videos", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { videoUploads, spectralRecords } = await import("@shared/schema");
      const { sql: drizzleSql, desc } = await import("drizzle-orm");
      const userId = (req as any).user?.id ?? null;
      const rows = await db.select({
        id: videoUploads.id,
        uploaderId: videoUploads.uploaderId,
        uploaderName: videoUploads.uploaderName,
        filename: videoUploads.filename,
        mimeType: videoUploads.mimeType,
        fileSize: videoUploads.fileSize,
        duration: videoUploads.duration,
        status: videoUploads.status,
        visibility: videoUploads.visibility,
        createdAt: videoUploads.createdAt,
        // The upload's own wavelength record, read under the same access rule as the video.
        spectral: {
          id: spectralRecords.id, label: spectralRecords.label, content: spectralRecords.content,
          wavelengthNm: spectralRecords.wavelengthNm, psiChannel: spectralRecords.psiChannel,
          band: spectralRecords.band, energyJoules: spectralRecords.energyJoules,
          data: spectralRecords.data, createdAt: spectralRecords.createdAt,
        },
      }).from(videoUploads)
        .leftJoin(spectralRecords, drizzleSql`${spectralRecords.data}->>'type' = 'video' AND ${spectralRecords.data}->>'videoId' = ${videoUploads.id}`)
        .where(drizzleSql`${videoUploads.status} = 'ready' AND ${readableVideos(userId)}`)
        .orderBy(desc(videoUploads.createdAt));
      const seen = new Set<string>();
      const videos = rows.filter(v => !seen.has(v.id) && !!seen.add(v.id))
        .map(({ spectral, ...v }) => ({ ...v, spectral: spectral?.id ? spectral : null }));
      // Signed-in callers see public uploads, their own, and private uploads shared with them.
      res.setHeader("Cache-Control", "private, no-store");
      const listed = videos.map(v => ({ ...v, isOwner: !!userId && v.uploaderId === userId, canSendP2P: canOfferP2PSend(v, userId) }));
      res.json({ videos: listed, count: listed.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Governance ────────────────────────────────────────────────────────────
  const BAND_WEIGHT: Record<string, number> = { SYSTEM: 8, KERNEL: 4, USER: 2, GUEST: 1 };
  const PROPOSAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

  // --------------------------------------------
  // CONSTITUTION STATUS — live enforcement state
  // --------------------------------------------

  app.get("/api/constitution/status", async (req: Request, res: Response) => {
    try {
      const allWallets      = await storage.getAllWallets();
      const totalCirculating = await storage.getTotalCirculatingSupply();

      // C-0001: Non-Dominance — check every wallet's share
      // GENESIS_EXECUTION_ADDRESS is exempt by pre-constitutional right (Block #0 coinbase)
      const walletShares = allWallets.map(w => {
        const bal  = parseFloat(w.balance);
        const pct  = totalCirculating > 0 ? bal / totalCirculating : 0;
        const genesisExempt = w.address === GENESIS_EXECUTION_ADDRESS;
        return { address: w.address, balanceNxt: bal, sharePct: pct, violates: !genesisExempt && pct > NON_DOMINANCE_PCT, genesisExempt };
      });
      const c0001Violation = walletShares.find(w => w.violates);

      // C-0002: Immutable Rights — check every wallet vs Basic Human Living Standard (1,150 NXT provided in services through the charity)
      const ihrChecks = allWallets.map(w => {
        const bal = parseFloat(w.balance);
        return { address: w.address, balanceNxt: bal, floorNxt: IHR_FLOOR_NXT, aboveFloor: bal >= IHR_FLOOR_NXT };
      });
      const c0002Violation = ihrChecks.find(w => !w.aboveFloor);

      // C-0005: Physics Supremacy — validate every live parameter
      const paramChecks = Object.entries(LIVE_FEES).map(([key, val]) => {
        const r = checkC0005("fee", val);
        return { key: `fee.${key}`, value: val, passed: r.passed, detail: r.violation?.detail };
      }).concat(Object.entries(LIVE_BURNS).map(([key, val]) => {
        const r = checkC0005("burn", val);
        return { key: `burn.${key}`, value: val, passed: r.passed, detail: r.violation?.detail };
      }));
      const c0005Violation = paramChecks.find(p => !p.passed);

      res.json({
        constitution: {
          version: "v1.0",
          enforcedAt: new Date().toISOString(),
          articles: {
            "C-0001": {
              rule:    "Non-Dominance",
              ceiling: NON_DOMINANCE_PCT,
              status:  c0001Violation ? "VIOLATED" : "COMPLIANT",
              detail:  c0001Violation
                ? `${c0001Violation.address} holds ${(c0001Violation.sharePct * 100).toFixed(2)}% of circulating supply`
                : `All wallets within the ${(NON_DOMINANCE_PCT * 100).toFixed(0)}% ceiling`,
              walletShares,
              totalCirculatingNxt: totalCirculating,
            },
            "C-0002": {
              rule:    "Immutable Rights",
              floorNxt: IHR_FLOOR_NXT,
              status:  c0002Violation ? "VIOLATED" : "COMPLIANT",
              detail:  c0002Violation
                ? `${c0002Violation.address} holds ${c0002Violation.balanceNxt.toFixed(8)} NXT — below the Basic Human Living Standard of ${IHR_FLOOR_NXT} NXT provided in services through the charity`
                : `All wallets at or above the Basic Human Living Standard of ${IHR_FLOOR_NXT} NXT provided in services through the charity`,
              ihrChecks,
            },
            "C-0005": {
              rule:    "Physics Supremacy",
              status:  c0005Violation ? "VIOLATED" : "COMPLIANT",
              detail:  c0005Violation
                ? `Parameter ${c0005Violation.key} = ${c0005Violation.value} — ${c0005Violation.detail}`
                : "All live protocol parameters are Maxwell-compliant",
              paramChecks,
            },
            "C-0006": {
              rule:        "NXT Hard Cap",
              hardCap:     21_000_000_000,
              hardCapSats: 21_000_000_000_000,
              status:      totalCirculating <= 21_000_000_000 ? "COMPLIANT" : "VIOLATED",
              detail:      totalCirculating <= 21_000_000_000
                ? `Total circulating supply ${totalCirculating.toLocaleString()} NXT is within the 21B NXT hard cap`
                : `CRITICAL: circulating supply ${totalCirculating.toLocaleString()} NXT exceeds the 21B NXT constitutional ceiling`,
              totalCirculating,
              amendment:   "This ceiling may only be raised by a governance vote achieving a supermajority (>66%) weighted by spectral authority band. No code change, emergency action, or single entity may bypass this requirement.",
            },
          },
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------
  // SOP — Spectral Orthogonal Protocol negotiate
  // --------------------------------------------
  app.post("/api/wnsp/sop/negotiate", optionalAuth, async (req: Request, res: Response) => {
    try {
      const { usernameA, usernameB, psiA, psiB } = req.body as {
        usernameA?: string; usernameB?: string;
        psiA?: { wdm: number; oam: number; pol: string };
        psiB?: { wdm: number; oam: number; pol: string };
      };

      let chA: { wdm: number; oam: number; pol: string; nm?: number; band?: string; psi?: string };
      let chB: { wdm: number; oam: number; pol: string; nm?: number; band?: string; psi?: string };

      if (usernameA && usernameB) {
        chA = deriveChannel(usernameA);
        chB = deriveChannel(usernameB);
      } else if (psiA && psiB) {
        chA = psiA;
        chB = psiB;
      } else {
        return res.status(400).json({ error: "Provide usernameA+usernameB or psiA+psiB" });
      }

      // Inner product: 1 if ALL three dimensions match, 0 if any differ
      const wdmMatch = chA.wdm === chB.wdm;
      const oamMatch = chA.oam === chB.oam;
      const polMatch = chA.pol === chB.pol;
      const innerProduct = (wdmMatch && oamMatch && polMatch) ? 1 : 0;
      const orthogonal  = innerProduct === 0;

      // Resolution: if collision, increment OAM on B until clear
      let resolvedB = { ...chB };
      let collisionSteps = 0;
      if (!orthogonal) {
        resolvedB = { ...chB };
        while (resolvedB.wdm === chA.wdm && resolvedB.oam === chA.oam && resolvedB.pol === chA.pol) {
          resolvedB.oam = (resolvedB.oam + 1) % 50;
          collisionSteps++;
          if (collisionSteps > 50) { resolvedB.pol = resolvedB.pol === "H" ? "V" : "H"; break; }
        }
      }

      // Build certificate
      const ts = new Date().toISOString();
      const certId = `SOP-${Date.now().toString(36).toUpperCase()}`;
      const certificate = orthogonal ? {
        id: certId,
        issuedAt: ts,
        psiA: chA.psi ?? `Ψ(${chA.wdm},${chA.oam},${chA.pol})`,
        psiB: chB.psi ?? `Ψ(${chB.wdm},${chB.oam},${chB.pol})`,
        innerProduct: 0,
        orthogonal: true,
        verdict: "CHANNEL_OPEN_APPROVED",
        proof: `WDM[${chA.wdm}≠${chB.wdm}]·OAM[${chA.oam}≠${chB.oam}]·POL[${chA.pol}≠${chB.pol}] → ⟨Ψ_A|Ψ_B⟩=0`,
      } : null;

      res.json({
        orthogonal,
        innerProduct,
        channelA: { ...chA, psi: chA.psi ?? `Ψ(${chA.wdm},${chA.oam},${chA.pol})` },
        channelB: { ...chB, psi: chB.psi ?? `Ψ(${chB.wdm},${chB.oam},${chB.pol})` },
        dimensions: { wdmMatch, oamMatch, polMatch },
        certificate,
        resolution: !orthogonal ? {
          action: "INCREMENT_OAM",
          steps: collisionSteps,
          resolvedPsi: `Ψ(${resolvedB.wdm},${resolvedB.oam},${resolvedB.pol})`,
          message: `OAM incremented ${collisionSteps} step(s) to resolve collision`,
        } : null,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Equal-person elections are distinct from legacy band-weighted governance.
  const { pool: electionPool } = await import("./db");
  registerCommunityElectionRoutes(app, electionPool, authenticate);
  registerPrivateTrustRoutes(app, electionPool, authenticate);

  // GET /api/governance/params — list all governable protocol parameters
  app.get("/api/governance/params", async (req: Request, res: Response) => {
    try {
      const params = await storage.getGovernanceParams();
      res.json({ params });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/governance/proposals — list proposals (optional ?status=active|passed|rejected|executed)
  app.get("/api/governance/proposals", async (req: Request, res: Response) => {
    try {
      const status = req.query.status as string | undefined;
      const proposals = await storage.getGovernanceProposals(status);
      res.json({ proposals });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/governance/proposals/:id — get single proposal with votes
  app.get("/api/governance/proposals/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      const proposal = await storage.getGovernanceProposal(id);
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });
      const votes = await storage.getGovernanceVotes(id);
      res.json({ proposal, votes });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/governance/proposals — create a proposal (KERNEL+ band required)
  app.post("/api/governance/proposals", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const channel = deriveChannel(user.username);
      const band = getBand(channel.wdm);
      if (!hasAuthority(channel.wdm, "KERNEL")) {
        return res.status(403).json({ error: `KERNEL band or higher required. Your band: ${band}` });
      }

      // 10,000 sats anti-spam fee for governance proposals
      const PROPOSAL_FEE_SATS = 10000;
      const { db: govDb } = await import("./db");
      const { lightningWallets: govLnW, lightningTransactions: govLnTx } = await import("@shared/schema");
      const { eq: govEq } = await import("drizzle-orm");
      const [govLnWallet] = await govDb.select().from(govLnW).where(govEq(govLnW.userId, user.id));
      if (!govLnWallet || govLnWallet.satsBalance < PROPOSAL_FEE_SATS) {
        return res.status(402).json({ error: `Insufficient sats. Need ${PROPOSAL_FEE_SATS} sats to submit a proposal`, required: PROPOSAL_FEE_SATS, available: govLnWallet?.satsBalance ?? 0 });
      }
      await changeLegacySats(govDb, user.id, -PROPOSAL_FEE_SATS);
      await govDb.insert(govLnTx).values({ userId: user.id, type: "service_fee", amountSats: PROPOSAL_FEE_SATS, memo: `Governance proposal fee`, status: "settled" });

      const { title, rationale, parameterKey, proposedValue } = req.body;
      if (!title || !rationale || !parameterKey || !proposedValue) {
        return res.status(400).json({ error: "title, rationale, parameterKey, proposedValue required" });
      }
      const param = await storage.getGovernanceParam(parameterKey);
      if (!param) return res.status(404).json({ error: "Unknown parameter key" });
      const proposed = parseFloat(proposedValue);
      if (isNaN(proposed) || proposed < 0) {
        return res.status(400).json({ error: "proposedValue must be a positive number" });
      }
      // ── C-0005: Physics Supremacy — all parameter values must be Maxwell-valid ─
      const c0005 = checkC0005(param.category, proposed);
      if (!c0005.passed) {
        return res.status(403).json({
          error: `Constitutional violation — ${c0005.violation!.rule}`,
          detail: c0005.violation!.detail,
          article: c0005.violation!.article,
        });
      }
      // ─────────────────────────────────────────────────────────────────────
      const closesAt = new Date(Date.now() + PROPOSAL_DURATION_MS);
      const proposal = await storage.createGovernanceProposal({
        proposerId:    user.id,
        proposerName:  user.username,
        proposerBand:  band,
        title, rationale, parameterKey,
        currentValue:  param.value,
        proposedValue: proposed.toString(),
        closesAt,
      });

      // Non-fatal ML-DSA-65 lattice signature — binds proposer identity to this proposal ID
      let signedProposal: typeof proposal = proposal;
      try {
        const { latticeSign, governanceMessage } = await import("./lattice-identity");
        const msg = governanceMessage(user.id, proposal.id, title, parameterKey, proposed.toString());
        const { publicKey: latticePubKey, signature: latticeSig, scheme: sigScheme } = latticeSign(
          user.id, channel.nm, msg
        );
        const { db: lDb } = await import("./db");
        const { governanceProposals: lGp } = await import("@shared/schema");
        const { eq: lEq } = await import("drizzle-orm");
        await lDb.update(lGp).set({ latticePubKey, latticeSig, sigScheme }).where(lEq(lGp.id, proposal.id));
        signedProposal = { ...proposal, latticePubKey, latticeSig, sigScheme };
      } catch {
        // non-fatal — proposal saved without lattice sig
      }
      res.status(201).json({ proposal: signedProposal });
    } catch (err: any) {
      if (err.message?.includes("unique") || err.code === "23505") {
        res.status(409).json({ error: "You already have an active proposal for this parameter" });
      } else {
        res.status(500).json({ error: err.message });
      }
    }
  });

  // POST /api/governance/proposals/:id/vote — cast a vote (all authenticated users)
  app.post("/api/governance/proposals/:id/vote", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const proposalId = parseInt(req.params.id);
      const { vote } = req.body;
      if (!["yes", "no", "abstain"].includes(vote)) {
        return res.status(400).json({ error: "vote must be yes, no, or abstain" });
      }
      const proposal = await storage.getGovernanceProposal(proposalId);
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });
      if (proposal.status !== "active") {
        return res.status(400).json({ error: `Proposal is ${proposal.status}, not active` });
      }
      const existing = await storage.getUserVoteOnProposal(proposalId, user.id);
      if (existing) return res.status(409).json({ error: "You have already voted on this proposal" });
      const channel = deriveChannel(user.username);
      const band = getBand(channel.wdm);
      const bandBase = BAND_WEIGHT[band] ?? 1;
      const lnWalletGov = await ensureLnWallet(user.id);
      const satsBonus = Math.min(5, Math.floor(lnWalletGov.satsBalance / 10000));
      const weight = bandBase + satsBonus;
      const govVote = await storage.castGovernanceVote(proposalId, user.id, user.username, vote, weight, band);
      // Check for early execution threshold (>= 5 votes, yes > 80% of yes+no)
      const refreshed = await storage.getGovernanceProposal(proposalId);
      if (refreshed && refreshed.voteCount >= 5) {
        const total = refreshed.yesWeight + refreshed.noWeight;
        if (total > 0 && refreshed.yesWeight / total >= 0.8) {
          const executed = await storage.executeGovernanceProposal(proposalId);
          applyGovernanceParam(executed.parameterKey, parseFloat(executed.proposedValue));
          return res.json({ vote: govVote, proposal: executed, earlyExecution: true });
        }
      }
      // Auto-tally when proposal closes
      if (refreshed && refreshed.closesAt <= new Date()) {
        const tallied = await storage.tallyGovernanceProposal(proposalId);
        if (tallied.status === "passed") {
          const executed = await storage.executeGovernanceProposal(proposalId);
          applyGovernanceParam(executed.parameterKey, parseFloat(executed.proposedValue));
          return res.json({ vote: govVote, proposal: executed });
        }
        return res.json({ vote: govVote, proposal: tallied });
      }
      res.json({ vote: govVote, proposal: refreshed });
    } catch (err: any) {
      if (err.message?.includes("unique") || err.code === "23505") {
        res.status(409).json({ error: "You have already voted on this proposal" });
      } else {
        res.status(500).json({ error: err.message });
      }
    }
  });

  // POST /api/governance/proposals/:id/tally — manually finalize a closed proposal (SYSTEM band)
  app.post("/api/governance/proposals/:id/tally", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const channel = deriveChannel(user.username);
      if (!hasAuthority(channel.wdm, "SYSTEM")) {
        return res.status(403).json({ error: "SYSTEM band required to manually tally" });
      }
      const proposalId = parseInt(req.params.id);
      const proposal = await storage.getGovernanceProposal(proposalId);
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });
      if (proposal.status !== "active") {
        return res.status(400).json({ error: `Proposal already ${proposal.status}` });
      }
      const tallied = await storage.tallyGovernanceProposal(proposalId);
      if (tallied.status === "passed") {
        const executed = await storage.executeGovernanceProposal(proposalId);
        applyGovernanceParam(executed.parameterKey, parseFloat(executed.proposedValue));
        // ── BTC auto-inscription hook ─────────────────────────────────────
        import("./btc-bridge-service").then(({ btcBridge }) => {
          btcBridge.triggerFromGovernance({ id: executed.id, title: executed.title, status: "executed", executor: user.username }).catch(() => {});
        }).catch(() => {});
        return res.json({ proposal: executed });
      }
      res.json({ proposal: tallied });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── TELEGRAM VIDEO ENDPOINTS ──────────────────────────────────────────────

  const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
  const TG_API = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;

  // Helper: fetch a Telegram file URL
  async function getTelegramFileUrl(fileId: string): Promise<string | null> {
    try {
      const r = await fetch(`${TG_API}/getFile?file_id=${encodeURIComponent(fileId)}`);
      const data = await r.json() as any;
      if (!data.ok || !data.result?.file_path) return null;
      return `https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${data.result.file_path}`;
    } catch { return null; }
  }

  // POST /api/telegram/webhook — receives Telegram bot updates (no auth)
  app.post("/api/telegram/webhook", async (req: Request, res: Response) => {
    try {
      const update = req.body;
      const message = update?.message || update?.channel_post;
      if (!message) return res.json({ ok: true });

      // Track chat IDs for fee alert broadcasts
      if (message.chat?.id) _feeAlertSubs.add(String(message.chat.id));

      const video = message.video || message.document;
      if (!video) return res.json({ ok: true });

      const isVideo = !!(message.video || (message.document?.mime_type?.startsWith("video/")));
      if (!isVideo) return res.json({ ok: true });

      // De-duplicate by file_unique_id
      const existing = await storage.getTelegramVideoByFileUniqueId(video.file_unique_id);
      if (existing) return res.json({ ok: true, duplicate: true });

      const caption = message.caption || message.text || null;
      const thumb = video.thumbnail || video.thumb;

      const saved = await storage.saveTelegramVideo({
        fileId:       video.file_id,
        fileUniqueId: video.file_unique_id,
        caption,
        mimeType:     video.mime_type || "video/mp4",
        fileSize:     video.file_size || null,
        duration:     video.duration || null,
        width:        video.width || null,
        height:       video.height || null,
        thumbFileId:  thumb?.file_id || null,
        messageId:    message.message_id || null,
        chatId:       String(message.chat?.id || ""),
        source:       "bot",
        channelUsername: message.chat?.username || null,
        channelPostId:   update.channel_post ? message.message_id : null,
        isPublished:  true,
      });

      // Fire VIDEO_RECEIVED → Social Broadcast Agent queues Instagram + YouTube jobs
      try {
        const { queueBroadcastsForVideo } = await import("./social_broadcast_agent");
        await queueBroadcastsForVideo(saved.id);
      } catch (broadcastErr: any) {
        console.error("[TELEGRAM WEBHOOK] broadcast queue error:", broadcastErr.message);
      }

      return res.json({ ok: true });
    } catch (err: any) {
      console.error("[TELEGRAM WEBHOOK]", err.message);
      return res.status(500).json({ ok: false });
    }
  });

  // GET /api/telegram/videos — list all published videos (public)
  app.get("/api/telegram/videos", async (req: Request, res: Response) => {
    try {
      const limit = Math.max(1, Math.min(parseInt(String(req.query.limit || "50"), 10) || 50, 100));
      const videos = await storage.getTelegramVideos(limit);
      // The uploader's Telegram chat number is private.
      res.json({ videos: videos.map(({ chatId: _chatId, ...video }) => video) });
    } catch {
      res.status(500).json({ error: "Videos are unavailable" });
    }
  });

  // GET /api/telegram/video/:fileId/stream — proxy video bytes (keeps token server-side)
  app.get("/api/telegram/video/:fileId/stream", async (req: Request, res: Response) => {
    try {
      // Only proxy published videos, never other files the bot has received.
      if (!await storage.isPublishedTelegramFile(req.params.fileId)) return res.status(404).json({ error: "Video not found" });
      const fileUrl = await getTelegramFileUrl(req.params.fileId);
      if (!fileUrl) return res.status(422).json({ error: "FILE_TOO_LARGE", message: "Video exceeds Telegram's 20 MB bot download limit — watch it on Telegram directly." });

      const upstream = await fetch(fileUrl, {
        headers: req.headers.range ? { Range: req.headers.range } : {},
      });

      res.status(upstream.status);
      const ct = upstream.headers.get("content-type");
      const cl = upstream.headers.get("content-length");
      const cr = upstream.headers.get("content-range");
      if (ct) res.setHeader("Content-Type", ct);
      if (cl) res.setHeader("Content-Length", cl);
      if (cr) res.setHeader("Content-Range", cr);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "public, max-age=3600");

      if (!upstream.body) return res.end();
      const { Readable } = await import("stream");
      Readable.fromWeb(upstream.body as any).pipe(res);
    } catch (err: any) {
      res.status(500).json({ error: "Video is unavailable" });
    }
  });

  // GET /api/telegram/video/:fileId/thumb — proxy thumbnail bytes
  app.get("/api/telegram/video/:fileId/thumb", async (req: Request, res: Response) => {
    try {
      // Only proxy published videos, never other files the bot has received.
      if (!await storage.isPublishedTelegramFile(req.params.fileId)) return res.status(404).json({ error: "Video not found" });
      const fileUrl = await getTelegramFileUrl(req.params.fileId);
      if (!fileUrl) return res.status(404).json({ error: "Thumb not found" });
      const upstream = await fetch(fileUrl);
      res.status(upstream.status);
      const ct = upstream.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", ct);
      res.setHeader("Cache-Control", "public, max-age=86400");
      if (!upstream.body) return res.end();
      const { Readable } = await import("stream");
      Readable.fromWeb(upstream.body as any).pipe(res);
    } catch (err: any) {
      res.status(500).json({ error: "Video is unavailable" });
    }
  });

  // POST /api/telegram/setup-webhook — register webhook URL with Telegram (auth required)
  app.post("/api/telegram/setup-webhook", authenticate, async (req: Request, res: Response) => {
    try {
      if (!TELEGRAM_BOT_TOKEN) return res.status(400).json({ error: "TELEGRAM_BOT_TOKEN not configured" });
      const domains = process.env.REPLIT_DOMAINS || "";
      const domain = domains.split(",")[0]?.trim();
      if (!domain) return res.status(400).json({ error: "Cannot determine app URL (REPLIT_DOMAINS not set)" });
      const webhookUrl = `https://${domain}/api/telegram/webhook`;
      const r = await fetch(`${TG_API}/setWebhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: webhookUrl, allowed_updates: ["message", "channel_post"] }),
      });
      const data = await r.json();
      res.json({ webhookUrl, telegram: data });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/telegram/webhook-info — check current webhook status
  app.get("/api/telegram/webhook-info", authenticate, async (req: Request, res: Response) => {
    try {
      const r = await fetch(`${TG_API}/getWebhookInfo`);
      const data = await r.json();
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/github/adoption — live protocol adoption stats (no auth required, public + traffic data)
  app.get("/api/github/adoption", async (req: Request, res: Response) => {
    try {
      const { getGitHubClient } = await import("./github");
      const octokit = await getGitHubClient();
      const owner = "nexusosdaily-code";
      const repos = ["NexusOS", "SpectrumEncoder", "NexusOS-Blockchain-Hub", "WNSP-P2P-Hub"];

      const results = await Promise.all(repos.map(async (repo) => {
        const [repoData, clones, views] = await Promise.allSettled([
          octokit.repos.get({ owner, repo }),
          octokit.repos.getClones({ owner, repo, per: "week" }),
          octokit.repos.getViews({ owner, repo, per: "week" }),
        ]);
        const r = repoData.status === "fulfilled" ? repoData.value.data : null;
        const c = clones.status === "fulfilled" ? clones.value.data : null;
        const v = views.status === "fulfilled" ? views.value.data : null;
        return {
          repo,
          stars: r?.stargazers_count ?? 0,
          forks: r?.forks_count ?? 0,
          watchers: r?.watchers_count ?? 0,
          open_issues: r?.open_issues_count ?? 0,
          clones_14d: c?.count ?? null,
          unique_cloners_14d: c?.uniques ?? null,
          views_14d: v?.count ?? null,
          unique_visitors_14d: v?.uniques ?? null,
          updated_at: r?.updated_at ?? null,
        };
      }));

      res.json({ repos: results, fetched_at: new Date().toISOString() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── SOCIAL BROADCAST AGENT ENDPOINTS ─────────────────────────────────────────

  const { getBroadcastAgentState } = await import("./social_broadcast_agent");
  const requireSocialQueueAdmin = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (req.user?.role !== "admin") { res.status(403).json({ error: "Admin access required" }); return; }
    next();
  };

  // GET /api/social/agent — agent status + platform info
  app.get("/api/social/agent", authenticate, requireSocialQueueAdmin, async (req: Request, res: Response) => {
    res.json(getBroadcastAgentState());
  });

  const socialAgent = await import("./social_broadcast_agent");

  // GET /api/social/broadcasts — full broadcast log
  app.get("/api/social/broadcasts", authenticate, requireSocialQueueAdmin, async (req: Request, res: Response) => {
    try {
      const broadcasts = await socialAgent.getBroadcastLog();
      res.json({ broadcasts });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/social/queue/:videoId — manually queue a video for broadcast
  app.post("/api/social/queue/:videoId", authenticate, requireSocialQueueAdmin, (_req, res) => {
    res.status(409).json({ error:"Legacy promotional posting is paused. Use manual Social Broadcast for an explicitly reviewed draft." });
  });

  // POST /api/social/retry/:broadcastId — retry a failed broadcast
  app.post("/api/social/retry/:broadcastId", authenticate, requireSocialQueueAdmin, (_req, res) => {
    res.status(409).json({ error:"Legacy promotional posting is paused. No prior job will be replayed." });
  });

  // DELETE /api/social/broadcasts/:id — dismiss a broadcast entry
  app.delete("/api/social/broadcasts/:id", authenticate, requireSocialQueueAdmin, (_req, res) => {
    res.status(409).json({ error:"Legacy promotion records are read-only while posting is paused." });
  });

  // ── BTC Names Bridge ─────────────────────────────────────────────────────
  // Resolve .sats / .btc names or raw bc1p addresses → WNSP Ψ channel

  function addressToWnspChannel(addr: string) {
    const BAND_WIDTH = 400 / 128;
    const Cspeed = 3e8, Hconst = 6.626e-34, EVconst = 1.602e-19;
    let sumLambda = 0, sumCode = 0;
    for (let i = 0; i < addr.length; i++) {
      const code = addr.charCodeAt(i);
      const band = code % 128;
      const lambda = 380 + band * BAND_WIDTH + BAND_WIDTH / 2;
      sumLambda += lambda; sumCode += code;
    }
    const meanLambda = sumLambda / addr.length;
    const wdm = Math.floor(((meanLambda - 380) / 400) * 256);
    const oam = sumCode % 50;
    const pol = sumCode % 2 === 0 ? "H" : "V";
    const freq = (Cspeed / (meanLambda * 1e-9)) / 1e12;
    const energy = (Hconst * freq * 1e12) / EVconst;
    return { wdm, oam, pol, lambda: meanLambda, freq, energy, psi: `Ψ(${wdm},${oam},${pol})` };
  }

  app.get("/api/btc-bridge/resolve/:name", async (req: Request, res: Response) => {
    const rawName = decodeURIComponent(req.params.name).trim().toLowerCase();
    try {
      // Raw bc1p / bc1q / 1... / 3... address → derive channel directly
      if (rawName.startsWith("bc1") || /^[13]/.test(rawName)) {
        const ch = addressToWnspChannel(rawName);
        return res.json({
          name: rawName, nameType: "address", btcAddress: rawName,
          psi: ch.psi, wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
          lambdaNm: ch.lambda.toFixed(4), freqThz: ch.freq.toFixed(6), energyEv: ch.energy.toFixed(6),
          source: "direct", status: "live",
        });
      }

      // .btc → Stacks BNS API
      if (rawName.endsWith(".btc")) {
        const namePart = rawName.replace(/\.btc$/, "");
        const bnsUrl = `https://api.mainnet.hiro.so/v1/names/${namePart}.btc`;
        const bnsRes = await fetch(bnsUrl, { headers: { "Accept": "application/json" } });
        if (bnsRes.ok) {
          const bnsData: any = await bnsRes.json();
          const btcAddr = bnsData.address || bnsData.zonefile_hash || null;
          if (btcAddr) {
            const ch = addressToWnspChannel(btcAddr);
            return res.json({
              name: rawName, nameType: "btc", btcAddress: btcAddr,
              psi: ch.psi, wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
              lambdaNm: ch.lambda.toFixed(4), freqThz: ch.freq.toFixed(6), energyEv: ch.energy.toFixed(6),
              source: "Stacks BNS API", status: "live", raw: bnsData,
            });
          }
        }
        // Not yet registered — derive channel from the name string itself
        const ch = addressToWnspChannel(rawName);
        return res.json({
          name: rawName, nameType: "btc", btcAddress: null,
          psi: ch.psi, wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
          lambdaNm: ch.lambda.toFixed(4), freqThz: ch.freq.toFixed(6), energyEv: ch.energy.toFixed(6),
          source: "name-derived (not yet registered)", status: "unregistered",
        });
      }

      // .sats → Unisat public lookup or name-derived fallback
      if (rawName.endsWith(".sats") || !rawName.includes(".")) {
        const cleanName = rawName.replace(/\.sats$/, "");
        // Try Unisat public API (no key required for basic lookup)
        try {
          const unisatUrl = `https://open-api.unisat.io/v1/indexer/brc20/transferable-inscriptions?ticker=${encodeURIComponent(cleanName)}&start=0&limit=1`;
          const uRes = await fetch(unisatUrl, { headers: { "Accept": "application/json" }, signal: AbortSignal.timeout(4000) });
          // Unisat public endpoints may 403 without key — fall through gracefully
          if (uRes.ok) {
            const uData: any = await uRes.json();
            if (uData?.data?.inscriptions?.length > 0) {
              const insc = uData.data.inscriptions[0];
              const addr = insc.address || insc.currentAddress;
              if (addr) {
                const ch = addressToWnspChannel(addr);
                return res.json({
                  name: rawName.endsWith(".sats") ? rawName : `${rawName}.sats`,
                  nameType: "sats", btcAddress: addr,
                  psi: ch.psi, wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
                  lambdaNm: ch.lambda.toFixed(4), freqThz: ch.freq.toFixed(6), energyEv: ch.energy.toFixed(6),
                  source: "Unisat API", status: "live",
                });
              }
            }
          }
        } catch (_) { /* fall through to name-derived */ }

        // Name-derived channel (pre-registration preview)
        const ch = addressToWnspChannel(rawName.endsWith(".sats") ? rawName : `${rawName}.sats`);
        return res.json({
          name: rawName.endsWith(".sats") ? rawName : `${rawName}.sats`,
          nameType: "sats", btcAddress: null,
          psi: ch.psi, wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
          lambdaNm: ch.lambda.toFixed(4), freqThz: ch.freq.toFixed(6), energyEv: ch.energy.toFixed(6),
          source: "name-derived (register at unisat.io)", status: "unregistered",
        });
      }

      return res.status(400).json({ error: "Unrecognised name format. Try: wnsp.sats, wnsp.sat, wnsp.btc, wnsp.unisat, or a bc1p... address." });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/btc-bridge/inscription/:id — check inscription on ordinals.com
  app.get("/api/btc-bridge/inscription/:id", async (req: Request, res: Response) => {
    const id = req.params.id;
    try {
      const r = await fetch(`https://ordinals.com/inscription/${id}`, {
        headers: { "Accept": "application/json" },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) return res.status(404).json({ error: "Inscription not found" });
      const data = await r.json().catch(() => null);
      res.json({ inscriptionId: id, url: `https://ordinals.com/inscription/${id}`, data });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/btc-bridge/names — list known WNSP Bitcoin names
  app.get("/api/btc-bridge/names", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcNames } = await import("@shared/schema");
      const rows = await db.select().from(btcNames).orderBy(btcNames.createdAt);
      res.json({ names: rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/btc-bridge/names — register a Bitcoin name for WNSP
  app.post("/api/btc-bridge/names", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcNames } = await import("@shared/schema");
      const { name, nameType, btcAddress, inscriptionId, notes } = req.body;
      if (!name || !nameType) return res.status(400).json({ error: "name and nameType required" });
      const ch = btcAddress ? addressToWnspChannel(btcAddress) : addressToWnspChannel(name);
      const [row] = await db.insert(btcNames).values({
        name: name.toLowerCase().trim(),
        nameType,
        btcAddress: btcAddress || null,
        inscriptionId: inscriptionId || null,
        psiChannel: ch.psi,
        wdm: ch.wdm, oam: ch.oam, pol: ch.pol,
        lambdaNm: ch.lambda.toFixed(4),
        freqThz: ch.freq.toFixed(6),
        energyEv: ch.energy.toFixed(6),
        status: btcAddress ? "registered" : "pending",
        notes: notes || null,
        ownedByUserId: (req as any).user?.id || null,
      }).onConflictDoUpdate({
        target: btcNames.name,
        set: { btcAddress, inscriptionId, status: btcAddress ? "registered" : "pending", notes },
      }).returning();
      res.json({ ok: true, name: row });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/btc-bridge/inscriptions — list tracked WNSP inscriptions
  app.get("/api/btc-bridge/inscriptions", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcInscriptions } = await import("@shared/schema");
      const rows = await db.select().from(btcInscriptions).orderBy(btcInscriptions.createdAt);
      res.json({ inscriptions: rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/btc-bridge/inscriptions/:key — update inscription ID once confirmed on-chain
  app.post("/api/btc-bridge/inscriptions/:key", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcInscriptions } = await import("@shared/schema");
      const { inscriptionId, blockHeight, satoshi, notes } = req.body;
      const key = req.params.key;
      await db.insert(btcInscriptions).values({
        inscriptionKey: key,
        title: req.body.title || key,
        inscriptionId: inscriptionId || null,
        contentType: "text/plain",
        byteSize: req.body.byteSize || null,
        status: inscriptionId ? "inscribed" : "pending",
        blockHeight: blockHeight || null,
        satoshi: satoshi || null,
        ordinalsCom: inscriptionId ? `https://ordinals.com/inscription/${inscriptionId}` : null,
        notes: notes || null,
        inscribedAt: inscriptionId ? new Date() : null,
      }).onConflictDoUpdate({
        target: btcInscriptions.inscriptionKey,
        set: { inscriptionId, blockHeight, satoshi, status: inscriptionId ? "inscribed" : "pending", inscribedAt: inscriptionId ? new Date() : null, notes },
      });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── BTC Full-Auto Inscription Bridge ─────────────────────────────────────
  app.get("/api/btc-bridge/status", authenticate, async (_req: Request, res: Response) => {
    try {
      const { btcBridge } = await import("./btc-bridge-service");
      res.json(btcBridge.getStatus());
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/processor/toggle", authenticate, async (req: Request, res: Response) => {
    try {
      const { enabled } = req.body;
      const { btcBridge } = await import("./btc-bridge-service");
      btcBridge.setEnabled(!!enabled);
      res.json({ ok: true, enabled: !!enabled });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/btc-bridge/wallet", authenticate, async (_req: Request, res: Response) => {
    try {
      const { getServiceWalletInfo, getWalletBalance } = await import("./btc-inscription-engine");
      const info = getServiceWalletInfo();
      let balance = null;
      if (info.address) {
        try { balance = await getWalletBalance(info.address); } catch { balance = null; }
      }
      res.json({ ...info, balance });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/btc-bridge/queue", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcBridge } = await import("./btc-bridge-service");
      const status = req.query.status as string | undefined;
      const items = await btcBridge.getQueue(status);
      res.json({ items, total: items.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/inscribe/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { db } = await import("./db");
      const { btcInscriptionQueue } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [item] = await db.select().from(btcInscriptionQueue).where(eq(btcInscriptionQueue.id, id));
      if (!item) return res.status(404).json({ error: "Queue item not found" });
      if (item.status !== "pending") return res.status(400).json({ error: `Item already ${item.status}` });

      const { inscribeText } = await import("./btc-inscription-engine");
      const result = await inscribeText(item.inscriptionContent, {
        parentInscriptionId: item.parentInscriptionId ?? undefined,
        feeRate: req.body.feeRate,
      });

      await db.update(btcInscriptionQueue)
        .set({
          status: "confirmed",
          inscriptionId: result.inscriptionId,
          signedAt: new Date(),
          confirmedAt: new Date(),
        })
        .where(eq(btcInscriptionQueue.id, id));

      // Also update btcInscriptions table if this is a known inscription key
      res.json({ ok: true, ...result });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/inscribe-manual", authenticate, async (req: Request, res: Response) => {
    try {
      const { content, eventType, eventRef, parentInscriptionId } = req.body;
      if (!content) return res.status(400).json({ error: "content required" });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueEvent({
        type: eventType ?? "WASCII_MANUAL",
        ref: eventRef ?? `manual-${Date.now()}`,
        triggeredBy: (req as any).user?.username ?? "user",
        data: { content_preview: content.slice(0, 80) },
      });
      const { inscribeText } = await import("./btc-inscription-engine");
      const result = await inscribeText(content, { parentInscriptionId });
      const { db } = await import("./db");
      const { btcInscriptionQueue } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(btcInscriptionQueue).set({ status: "confirmed", inscriptionId: result.inscriptionId, confirmedAt: new Date(), signedAt: new Date() }).where(eq(btcInscriptionQueue.id, queued.id));
      res.json({ ok: true, queueId: queued.id, ...result });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/queue/trigger", authenticate, async (req: Request, res: Response) => {
    try {
      const { eventType, data } = req.body;
      if (!eventType) return res.status(400).json({ error: "eventType required" });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueEvent({
        type: eventType,
        ref: `manual-${Date.now()}`,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
        data: data ?? {},
      });
      res.json({ ok: true, queued });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── BRC-20 routes ───────────────────────────────────────────────────────────

  app.post("/api/btc-bridge/brc20/deploy", authenticate, async (req: Request, res: Response) => {
    try {
      const { tick = "wnsp", max = "21000000000", lim = "1000" } = req.body;
      if (!tick || tick.length > 5) return res.status(400).json({ error: "tick required (max 5 chars)" });
      const content = JSON.stringify({ p: "brc-20", op: "deploy", tick: tick.toLowerCase(), max: String(max), lim: String(lim) });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_DEPLOY",
        ref:        `brc20-deploy-${tick}-${Date.now()}`,
        content,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
        psiChannel: "Ψ(27,56,H)", // KERNEL band — same as wnsp.sats anchor
      });
      res.json({ ok: true, queued, content, note: "BRC-20 deploy queued — auto-inscribing to Bitcoin" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/brc20/mint", authenticate, async (req: Request, res: Response) => {
    try {
      const { tick = "wnsp", amt = "1000" } = req.body;
      if (!tick) return res.status(400).json({ error: "tick required" });
      if (parseFloat(amt) <= 0) return res.status(400).json({ error: "amt must be > 0" });
      const content = JSON.stringify({ p: "brc-20", op: "mint", tick: tick.toLowerCase(), amt: String(amt) });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_MINT",
        ref:        `brc20-mint-${tick}-${Date.now()}`,
        content,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
      });
      res.json({ ok: true, queued, content });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/brc20/transfer", authenticate, async (req: Request, res: Response) => {
    try {
      const { tick = "wnsp", amt } = req.body;
      if (!tick || !amt) return res.status(400).json({ error: "tick and amt required" });
      const content = JSON.stringify({ p: "brc-20", op: "transfer", tick: tick.toLowerCase(), amt: String(amt) });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_TRANSFER",
        ref:        `brc20-transfer-${tick}-${Date.now()}`,
        content,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
      });
      res.json({ ok: true, queued, content });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── RUNES BRIDGE ─────────────────────────────────────────────────────────────
  // Canonical WNSP-band → Rune-name mapping
  const WNSP_RUNE_MAP = [
    { band: "SYSTEM",  nm: [380,450], color: "#8b5cf6", runeName: "NEXUSOS•SYSTEM•BAND",  symbol: "Υ", supply: "21000000000", desc: "UV authority band — root orchestration layer" },
    { band: "KERNEL",  nm: [450,490], color: "#3b82f6", runeName: "NEXUSOS•KERNEL•BAND",  symbol: "Κ", supply: "21000000000", desc: "Blue band — OS kernel & boot events" },
    { band: "STREAM",  nm: [490,520], color: "#22d3ee", runeName: "NEXUSOS•STREAM•BAND",  symbol: "Σ", supply: "21000000000", desc: "Cyan band — real-time data streams" },
    { band: "CORE",    nm: [520,565], color: "#34d399", runeName: "NEXUSOS•CORE•BAND",    symbol: "Ω", supply: "21000000000", desc: "Green band — protocol core operations" },
    { band: "UI",      nm: [565,590], color: "#fbbf24", runeName: "NEXUSOS•UI•BAND",      symbol: "Φ", supply: "21000000000", desc: "Yellow band — user interface events" },
    { band: "EVENT",   nm: [590,625], color: "#f97316", runeName: "NEXUSOS•EVENT•BAND",   symbol: "Ε", supply: "21000000000", desc: "Orange band — governance & triggers" },
    { band: "STORAGE", nm: [625,780], color: "#f87171", runeName: "NEXUSOS•STORAGE•BAND", symbol: "Δ", supply: "21000000000", desc: "Red band — persistent state & files" },
    { band: "NXT",     nm: [380,780], color: "#a78bfa", runeName: "NEXUSOS•NXT•TOKEN",    symbol: "N", supply: "21000000000", desc: "Full-spectrum — NexusOS native currency" },
    { band: "WNSP",    nm: [380,780], color: "#fb923c", runeName: "NEXUSOS•WNSP•PROTOCOL",symbol: "Ψ", supply: "51200",       desc: "51,200 orthogonal Ψ channels — Hilbert space density" },
  ];

  app.get("/api/btc-bridge/runes", authenticate, async (req: Request, res: Response) => {
    try {
      const { getServiceWallet } = await import("./btc-inscription-engine");
      const wallet = getServiceWallet();
      const address = wallet?.address ?? null;

      // On-chain Rune balances — Hiro v1 deprecated, use UniSat open API
      let chainBalances: any[] = [];
      let hiroError: string | null = null;
      if (address) {
        try {
          const r = await fetch(
            `https://open-api.unisat.io/v1/indexer/address/${address}/runes/balance-list?start=0&limit=20`,
            { headers: { "Accept": "application/json", "Authorization": "Bearer " }, signal: AbortSignal.timeout(8000) }
          );
          if (r.ok) { const d = await r.json(); chainBalances = d.data?.detail ?? []; }
          else hiroError = `UniSat API ${r.status} — check balance on unisat.io`;
        } catch (e: any) { hiroError = "External rune balance API unavailable — verify on UniSat directly"; }
      }

      // Queued Rune events from our DB
      const { db } = await import("./db");
      const { btcInscriptionQueue } = await import("@shared/schema");
      const { inArray } = await import("drizzle-orm");
      const runeQueue = await db.select().from(btcInscriptionQueue)
        .where(inArray(btcInscriptionQueue.eventType as any, ["RUNE_ETCH","RUNE_MINT","RUNE_TRANSFER"] as any));

      res.json({
        address,
        unisatRunesUrl:   address ? `https://unisat.io/runes/address/${address}` : null,
        mempoolRunesUrl:  address ? `https://mempool.space/address/${address}` : null,
        etchWizardUrl:    "https://unisat.io/runes/etch",
        wnspRuneMap:    WNSP_RUNE_MAP.map(r => ({
          ...r,
          unisatUrl:   `https://unisat.io/runes/detail/${encodeURIComponent(r.runeName)}`,
          ordinalsUrl: `https://magiceden.io/runes/${encodeURIComponent(r.runeName)}`,
          marketUrl:   `https://unisat.io/market/rune?tick=${encodeURIComponent(r.runeName)}`,
        })),
        chainBalances,
        hiroError,
        runeQueue: runeQueue.map(i => ({
          id: i.id, eventType: i.eventType, status: i.status,
          inscriptionId: i.inscriptionId,
          contentPreview: i.inscriptionContent.slice(0, 200),
          confirmedAt: i.confirmedAt,
        })),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Etch a new Rune linked to a WNSP spectral channel — inscribes the claim on Bitcoin
  // ── Band art SVG generator ──────────────────────────────────────────────────
  const BAND_PHYSICS: Record<string, { nm: [number,number]; color: string; symbol: string; runeName: string; desc: string }> = {
    SYSTEM:  { nm:[380,450], color:"#8b5cf6", symbol:"Υ", runeName:"NEXUSOS•SYSTEM•BAND",  desc:"UV authority band — root orchestration layer" },
    KERNEL:  { nm:[450,490], color:"#3b82f6", symbol:"Κ", runeName:"NEXUSOS•KERNEL•BAND",  desc:"Blue band — OS kernel & boot events" },
    STREAM:  { nm:[490,520], color:"#22d3ee", symbol:"Σ", runeName:"NEXUSOS•STREAM•BAND",  desc:"Cyan band — real-time data streams" },
    CORE:    { nm:[520,565], color:"#34d399", symbol:"Ω", runeName:"NEXUSOS•CORE•BAND",    desc:"Green band — protocol core operations" },
    UI:      { nm:[565,590], color:"#fbbf24", symbol:"Φ", runeName:"NEXUSOS•UI•BAND",      desc:"Yellow band — user interface events" },
    EVENT:   { nm:[590,625], color:"#f97316", symbol:"Ε", runeName:"NEXUSOS•EVENT•BAND",   desc:"Orange band — governance & triggers" },
    STORAGE: { nm:[625,780], color:"#f87171", symbol:"Δ", runeName:"NEXUSOS•STORAGE•BAND", desc:"Red band — persistent state & files" },
    NXT:     { nm:[380,780], color:"#a78bfa", symbol:"N", runeName:"NEXUSOS•NXT•TOKEN",    desc:"Full-spectrum — NexusOS native currency" },
    WNSP:    { nm:[380,780], color:"#fb923c", symbol:"Ψ", runeName:"NEXUSOS•WNSP•PROTOCOL",desc:"51,200 orthogonal Ψ channels — Hilbert space" },
  };

  function xmlEsc(s: string) { return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

  function generateBandSvg(band: string): string {
    const b = BAND_PHYSICS[band];
    if (!b) return "";
    const C = 3e8, H = 6.626e-34, EV = 1.602e-19;
    const midNm = (b.nm[0] + b.nm[1]) / 2;
    const freqTHz = (C / (midNm * 1e-9) / 1e12).toFixed(3);
    const energyEv = (H * (C / (midNm * 1e-9)) / EV).toExponential(3);

    // Spectrum gradient stops (380→780nm, 7 colour stops)
    const specStops = [
      {pct:0,   c:"#8b5cf6"}, {pct:17,  c:"#3b82f6"}, {pct:27,  c:"#22d3ee"},
      {pct:43,  c:"#34d399"}, {pct:57,  c:"#fbbf24"}, {pct:68,  c:"#f97316"},
      {pct:100, c:"#f87171"},
    ];

    // Band highlight x/width on 400nm span
    const specW = 520, specX = 40;
    const hlStart = (b.nm[0] - 380) / 400 * specW + specX;
    const hlEnd   = (b.nm[1] - 380) / 400 * specW + specX;
    const hlW     = Math.max(hlEnd - hlStart, 4);

    const stopTags = specStops.map(s => `<stop offset="${s.pct}%" stop-color="${s.c}"/>`).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="420" viewBox="0 0 600 420">
  <defs>
    <linearGradient id="spectrum" x1="0" y1="0" x2="1" y2="0">${stopTags}</linearGradient>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0a0a1a"/><stop offset="100%" stop-color="#050510"/>
    </linearGradient>
    <filter id="glow">
      <feGaussianBlur stdDeviation="4" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>

  <!-- Background -->
  <rect width="600" height="420" fill="url(#bg)"/>
  <rect width="600" height="420" fill="${b.color}" fill-opacity="0.04"/>

  <!-- Top accent line -->
  <rect x="0" y="0" width="600" height="2" fill="${b.color}" opacity="0.6"/>

  <!-- Spectrum bar -->
  <rect x="${specX}" y="50" width="${specW}" height="28" rx="4" fill="url(#spectrum)" opacity="0.85"/>

  <!-- Band highlight overlay -->
  <rect x="${hlStart}" y="46" width="${hlW}" height="36" rx="3" fill="${b.color}" fill-opacity="0.35"/>
  <rect x="${hlStart}" y="46" width="${hlW}" height="36" rx="3" fill="none" stroke="${b.color}" stroke-width="2" filter="url(#glow)"/>

  <!-- Spectrum labels -->
  <text x="${specX}" y="98" fill="#ffffff30" font-size="9" font-family="monospace">380nm</text>
  <text x="${specX + specW - 30}" y="98" fill="#ffffff30" font-size="9" font-family="monospace">780nm</text>

  <!-- Band tick marks -->
  <line x1="${hlStart}" y1="82" x2="${hlStart}" y2="95" stroke="${b.color}" stroke-width="1" opacity="0.7"/>
  <line x1="${hlEnd}"   y1="82" x2="${hlEnd}"   y2="95" stroke="${b.color}" stroke-width="1" opacity="0.7"/>
  <text x="${(hlStart+hlEnd)/2}" y="108" fill="${b.color}" font-size="9" font-family="monospace" text-anchor="middle">${b.nm[0]}&#8211;${b.nm[1]}nm</text>

  <!-- Big symbol -->
  <text x="54" y="190" fill="${b.color}" font-size="80" font-family="serif" opacity="0.18">${xmlEsc(b.symbol)}</text>
  <text x="50" y="185" fill="${b.color}" font-size="80" font-family="serif" filter="url(#glow)" opacity="0.9">${xmlEsc(b.symbol)}</text>

  <!-- Band name -->
  <text x="150" y="148" fill="${b.color}" font-size="28" font-family="monospace" font-weight="bold" letter-spacing="3">${xmlEsc(band)}</text>
  <text x="150" y="172" fill="#ffffff60" font-size="12" font-family="monospace">WNSP Authority Band</text>

  <!-- Rune name -->
  <rect x="40" y="210" width="520" height="38" rx="6" fill="${b.color}" fill-opacity="0.1" stroke="${b.color}" stroke-opacity="0.3" stroke-width="1"/>
  <text x="300" y="234" fill="${b.color}" font-size="15" font-family="monospace" font-weight="bold" text-anchor="middle" letter-spacing="2">${xmlEsc(b.runeName)}</text>

  <!-- Physics data -->
  <text x="40" y="280" fill="#ffffff40" font-size="10" font-family="monospace">&#955;  (mid)</text>
  <text x="160" y="280" fill="#ffffff80" font-size="10" font-family="monospace">${midNm.toFixed(1)} nm</text>
  <text x="40" y="298" fill="#ffffff40" font-size="10" font-family="monospace">&#957;  (freq)</text>
  <text x="160" y="298" fill="#ffffff80" font-size="10" font-family="monospace">${freqTHz} THz</text>
  <text x="40" y="316" fill="#ffffff40" font-size="10" font-family="monospace">E  (photon)</text>
  <text x="160" y="316" fill="#ffffff80" font-size="10" font-family="monospace">${xmlEsc(energyEv)} eV</text>
  <text x="40" y="334" fill="#ffffff40" font-size="10" font-family="monospace">E=hf / c&#178;</text>
  <text x="160" y="334" fill="#ffffff80" font-size="10" font-family="monospace">Compression State &#923;</text>

  <!-- Right column -->
  <text x="340" y="280" fill="#ffffff40" font-size="10" font-family="monospace">Protocol</text>
  <text x="420" y="280" fill="#ffffff80" font-size="10" font-family="monospace">WNSP v1.0</text>
  <text x="340" y="298" fill="#ffffff40" font-size="10" font-family="monospace">Standard</text>
  <text x="420" y="298" fill="#ffffff80" font-size="10" font-family="monospace">Runes + Ordinals</text>
  <text x="340" y="316" fill="#ffffff40" font-size="10" font-family="monospace">License</text>
  <text x="420" y="316" fill="#ffffff80" font-size="10" font-family="monospace">AGPL-3.0</text>
  <text x="340" y="334" fill="#ffffff40" font-size="10" font-family="monospace">Channels</text>
  <text x="420" y="334" fill="#ffffff80" font-size="10" font-family="monospace">51,200 &#936; (Hilbert)</text>

  <!-- Desc -->
  <text x="300" y="374" fill="#ffffff30" font-size="10" font-family="monospace" text-anchor="middle">${xmlEsc(b.desc)}</text>

  <!-- Footer -->
  <line x1="40" y1="388" x2="560" y2="388" stroke="${b.color}" stroke-opacity="0.2" stroke-width="1"/>
  <text x="40"  y="408" fill="${b.color}" font-size="9" font-family="monospace" opacity="0.5">NexusOS &#183; wnsp.io &#183; Bitcoin Ordinals &#183; First disclosure 2026</text>
  <text x="560" y="408" fill="${b.color}" font-size="9" font-family="monospace" opacity="0.5" text-anchor="end">Inscription Art v1.0</text>
</svg>`;
  }

  // Serve SVG preview (no auth needed — public art)
  app.get("/api/btc-bridge/runes/band-art/:band", (req: Request, res: Response) => {
    const band = req.params.band.toUpperCase();
    const svg = generateBandSvg(band);
    if (!svg) return res.status(404).json({ error: `Unknown band: ${band}` });
    res.setHeader("Content-Type", "image/svg+xml");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(svg);
  });

  // Inscribe band art as an Ordinal (queues the SVG on-chain)
  app.post("/api/btc-bridge/runes/inscribe-art", authenticate, async (req: Request, res: Response) => {
    try {
      const { band } = req.body;
      if (!band) return res.status(400).json({ error: "band required" });
      const bp = BAND_PHYSICS[band.toUpperCase()];
      if (!bp) return res.status(404).json({ error: `Unknown band: ${band}` });
      const svg = generateBandSvg(band.toUpperCase());
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:   "RUNE_ETCH",
        ref:         `rune-art-${band.toUpperCase()}-${Date.now()}`,
        content:     svg,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
        psiChannel:  `Ψ(ART,${band},SVG)`,
      });
      await logAction(req, "rune_art_inscribed", "runes", queued.id?.toString(), {}, "success",
        `Band art inscription queued: ${band}`);
      res.json({
        ok: true, queued, band, svgBytes: svg.length,
        note: "Once this inscription confirms, use its inscription ID as the icon when etching the Rune on Unisat.",
        unisatEtchUrl: "https://unisat.io/runes/etch",
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/runes/etch", authenticate, async (req: Request, res: Response) => {
    try {
      const { runeName, band, symbol, supply, decimals = 0, mintCap, mintAmount, premine = "0", turbo = true, note } = req.body;
      if (!runeName || !band) return res.status(400).json({ error: "runeName and band required" });

      const cleanName = String(runeName).toUpperCase().replace(/[^A-Z•]/g, "").trim();
      if (cleanName.length < 3) return res.status(400).json({ error: "Rune name too short" });

      const content = JSON.stringify({
        p: "wnsp-rune",
        op: "etch",
        rune: cleanName,
        band,
        symbol: symbol ?? "Ψ",
        supply: supply ?? "21000000000",
        decimals,
        ...(mintCap   ? { mint_cap: String(mintCap) }    : {}),
        ...(mintAmount? { mint_amount: String(mintAmount)}: {}),
        premine: String(premine),
        turbo,
        psi: `WNSP-RUNE-ETCH-${cleanName}`,
        note: note ?? `NexusOS WNSP spectral channel claim — ${band} band`,
        timestamp: new Date().toISOString(),
        protocol: "wnsp://runes/v1",
      });

      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:   "RUNE_ETCH",
        ref:         `rune-etch-${cleanName}-${Date.now()}`,
        content,
        triggeredBy: (req as any).user?.username ?? "wnsp.io",
      });

      await logAction(req, "rune_etch_queued", "runes", queued.id?.toString(), {}, "success",
        `Rune etch queued: ${cleanName} (${band} band)`);
      res.json({ ok: true, queued, runeName: cleanName, content,
        unisatEtchUrl: "https://unisat.io/runes/etch",
        note: "Inscription claims this Rune name on Bitcoin. Complete the on-chain etch via Unisat wallet to activate the Rune protocol." });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Mint units of an existing Rune
  app.post("/api/btc-bridge/runes/mint", authenticate, async (req: Request, res: Response) => {
    try {
      const { runeName, amount } = req.body;
      if (!runeName || !amount) return res.status(400).json({ error: "runeName and amount required" });
      const cleanName = String(runeName).toUpperCase().replace(/[^A-Z•]/g, "").trim();
      const content = JSON.stringify({ p: "wnsp-rune", op: "mint", rune: cleanName, amt: String(amount), timestamp: new Date().toISOString() });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({ eventType: "RUNE_MINT", ref: `rune-mint-${cleanName}-${Date.now()}`, content, triggeredBy: (req as any).user?.username ?? "wnsp.io" });
      res.json({ ok: true, queued, runeName: cleanName });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Unisat Bridge — fetch on-chain inscriptions for our service wallet and cross-ref DB
  app.get("/api/btc-bridge/unisat-bridge", async (req: Request, res: Response) => {
    try {
      const { getServiceWallet } = await import("./btc-inscription-engine");
      const wallet = getServiceWallet();
      const address = wallet?.address ?? null;

      const { db } = await import("./db");
      const { btcInscriptionQueue } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");

      // All confirmed items from our DB
      const dbItems = await db.select().from(btcInscriptionQueue)
        .where(eq(btcInscriptionQueue.status, "confirmed"))
        .orderBy(desc(btcInscriptionQueue.confirmedAt));

      // Attempt to fetch on-chain inscriptions via Ordiscan (Hiro v1 deprecated)
      let hiroInscriptions: any[] = [];
      let hiroError: string | null = null;
      if (address) {
        try {
          const res = await fetch(
            `https://api.hiro.so/ordinals/v2/inscriptions?address=${address}&limit=60`,
            { headers: { "Accept": "application/json" }, signal: AbortSignal.timeout(8000) }
          );
          if (res.ok) {
            const d = await res.json();
            hiroInscriptions = d.results ?? [];
          } else {
            hiroError = `Ordinals API ${res.status} — showing DB records only`;
          }
        } catch (e: any) { hiroError = "Ordinals chain sync unavailable — showing DB records only"; }
      }

      // BRC-20 ticks we've deployed/minted
      const brc20Items = await db.select().from(btcInscriptionQueue)
        .where(eq(btcInscriptionQueue.status, "confirmed"));
      const brc20Ticks = Array.from(new Set(
        brc20Items
          .filter(i => ["BRC20_DEPLOY","BRC20_MINT","BRC20_TRANSFER"].includes(i.eventType))
          .map(i => { try { return JSON.parse(i.inscriptionContent).tick; } catch { return null; } })
          .filter(Boolean)
      ));

      res.json({
        address,
        unisatWalletUrl:  address ? `https://unisat.io/address/${address}` : null,
        ordinalsWalletUrl: address ? `https://ordinals.com/address/${address}` : null,
        mempoolUrl:       address ? `https://mempool.space/address/${address}` : null,
        dbItems: dbItems.map(i => ({
          id: i.id,
          inscriptionId: i.inscriptionId,
          eventType: i.eventType,
          contentPreview: i.inscriptionContent.slice(0, 120),
          confirmedAt: i.confirmedAt,
          unisatUrl: i.inscriptionId ? `https://unisat.io/inscription/${i.inscriptionId}` : null,
          ordinalsUrl: i.inscriptionId ? `https://ordinals.com/inscription/${i.inscriptionId}` : null,
          gamma: i.inscriptionId ? `https://gamma.io/ordinals/inscriptions/${i.inscriptionId}` : null,
        })),
        hiroInscriptions,
        hiroError,
        brc20Ticks: brc20Ticks.map(tick => ({
          tick,
          unisatUrl: `https://unisat.io/brc20/${tick}`,
          marketUrl: `https://unisat.io/market/brc20?tick=${tick}`,
        })),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/btc-bridge/queue/:id/confirm", authenticate, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      const { inscriptionId } = req.body;
      const { db } = await import("./db");
      const { btcInscriptionQueue } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      await db.update(btcInscriptionQueue).set({ status: "confirmed", inscriptionId, confirmedAt: new Date(), signedAt: new Date() }).where(eq(btcInscriptionQueue.id, id));
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/btc-bridge/anchor", authenticate, async (req: Request, res: Response) => {
    try {
      const { address, parentInscriptionId } = req.body;
      const { btcBridge } = await import("./btc-bridge-service");
      await btcBridge.saveAnchor(address ?? null, parentInscriptionId ?? null);
      res.json({ ok: true, address: address ?? null, parentInscriptionId: parentInscriptionId ?? null });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/btc-bridge/anchor", async (_req: Request, res: Response) => {
    try {
      const { btcBridge } = await import("./btc-bridge-service");
      res.json(btcBridge.getAnchor());
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/btc-bridge/fee-rate", async (_req: Request, res: Response) => {
    try {
      const { getFeeRate } = await import("./btc-inscription-engine");
      const [fast, medium, slow] = await Promise.all([getFeeRate("fast"), getFeeRate("medium"), getFeeRate("slow")]);
      res.json({ fast, medium, slow, unit: "sat/vbyte" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ── COMMUNITY MINT PORTAL ─────────────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════════
  const COMMUNITY_MINT_SATS_FEE = 50000;
  const COMMUNITY_MINT_WNSP_AMT = "1000";

  app.post("/api/community/mint", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { db: mintDb } = await import("./db");
      const { lightningWallets: mintLnW, lightningTransactions: mintLnTx } = await import("@shared/schema");
      const { eq: mintEq } = await import("drizzle-orm");
      const [mintLnWallet] = await mintDb.select().from(mintLnW).where(mintEq(mintLnW.userId, user.id));
      if (!mintLnWallet || mintLnWallet.satsBalance < COMMUNITY_MINT_SATS_FEE) {
        return res.status(402).json({
          error: `Insufficient sats. Need ${COMMUNITY_MINT_SATS_FEE} sats to mint.`,
          required: COMMUNITY_MINT_SATS_FEE,
          available: mintLnWallet?.satsBalance ?? 0,
        });
      }
      const { satsBalance: newBalance } = await changeLegacySats(mintDb, user.id, -COMMUNITY_MINT_SATS_FEE);
      await mintDb.insert(mintLnTx).values({ userId: user.id, type: "service_fee", amountSats: COMMUNITY_MINT_SATS_FEE, memo: `Community WNSP mint`, status: "settled" });

      // Queue BRC-20 mint inscription
      const content = JSON.stringify({ p: "brc-20", op: "mint", tick: "wnsp", amt: COMMUNITY_MINT_WNSP_AMT });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_MINT",
        ref:        `community-mint-${user.username}-${Date.now()}`,
        content,
        triggeredBy: user.username,
      });

      // Record in community_mints table
      const { db: mintRecordDb } = await import("./db");
      const { communityMints } = await import("@shared/schema");
      const [row] = await mintRecordDb.insert(communityMints).values({
        userId:     user.id,
        username:   user.username,
        nxtFeePaid: (COMMUNITY_MINT_SATS_FEE / 1000).toFixed(8),
        queueId:    queued.id ? parseInt(String(queued.id)) : null,
        status:     "queued",
      }).returning();

      res.json({
        ok: true,
        mintId: row.id,
        queueId: queued.id,
        wnspAmount: COMMUNITY_MINT_WNSP_AMT,
        satsFee: COMMUNITY_MINT_SATS_FEE,
        remainingSats: newBalance,
        message: `Mint queued! ${COMMUNITY_MINT_WNSP_AMT} wnsp will be inscribed to Bitcoin. ${COMMUNITY_MINT_SATS_FEE.toLocaleString()} sats paid.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/community/mints", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { db } = await import("./db");
      const { communityMints, btcInscriptionQueue } = await import("@shared/schema");
      const { desc, eq } = await import("drizzle-orm");

      const userMints = await db.select().from(communityMints)
        .where(eq(communityMints.userId, user.id))
        .orderBy(desc(communityMints.createdAt))
        .limit(20);

      // Enrich with queue status
      const enriched = await Promise.all(userMints.map(async (m) => {
        if (!m.queueId) return m;
        const [qItem] = await db.select().from(btcInscriptionQueue).where(eq(btcInscriptionQueue.id, m.queueId));
        return { ...m, queueStatus: qItem?.status, inscriptionId: qItem?.inscriptionId ?? m.inscriptionId };
      }));

      res.json(enriched);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/community/mints/all", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { communityMints } = await import("@shared/schema");
      const { desc } = await import("drizzle-orm");
      const rows = await db.select().from(communityMints).orderBy(desc(communityMints.createdAt)).limit(50);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ── WNSP STAKING DASHBOARD ────────────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════════
  const STAKING_NXT_PER_EPOCH = 100;    // NXT per epoch per stake
  const EPOCH_DURATION_MS     = 86_400_000;  // 24 hours

  function calcEpochsAndReward(stakedAt: Date, lastClaimAt: Date | null): { epochs: number; reward: number } {
    const from = lastClaimAt ?? stakedAt;
    const elapsed = Date.now() - from.getTime();
    const epochs = Math.floor(elapsed / EPOCH_DURATION_MS);
    return { epochs, reward: epochs * STAKING_NXT_PER_EPOCH };
  }

  app.post("/api/staking/stake", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { inscriptionId, wnspAmount = 1000 } = req.body;
      if (!inscriptionId) return res.status(400).json({ error: "inscriptionId required" });

      const { db } = await import("./db");
      const { wnspStakes } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      // Check not already staked
      const existing = await db.select().from(wnspStakes).where(eq(wnspStakes.inscriptionId, inscriptionId)).limit(1);
      if (existing.length > 0) return res.status(409).json({ error: "Inscription already staked" });

      const [stake] = await db.insert(wnspStakes).values({
        userId: user.id,
        inscriptionId,
        wnspAmount: Math.min(Math.max(parseInt(String(wnspAmount)), 1), 100000),
        status: "active",
        epochsCompleted: 0,
        nxtEarned: "0",
        nxtClaimed: "0",
      }).returning();

      res.json({ ok: true, stake, message: `Inscription ${inscriptionId} staked. Earning ${STAKING_NXT_PER_EPOCH} NXT per 24h epoch.` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/staking/claim", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { stakeId } = req.body;
      if (!stakeId) return res.status(400).json({ error: "stakeId required" });

      const { db } = await import("./db");
      const { wnspStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [stake] = await db.select().from(wnspStakes)
        .where(and(eq(wnspStakes.id, parseInt(String(stakeId))), eq(wnspStakes.userId, user.id)));
      if (!stake) return res.status(404).json({ error: "Stake not found" });
      if (stake.status !== "active") return res.status(400).json({ error: "Stake is not active" });

      const { epochs, reward } = calcEpochsAndReward(stake.stakedAt, stake.lastClaimAt);
      if (epochs === 0) return res.status(400).json({ error: "No complete epochs yet. Check back in 24 hours.", nextClaimIn: "24h" });

      // Credit NXT to user wallet
      const wallet = await storage.getWallet(user.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const newBalance = (parseFloat(wallet.balance) + reward).toFixed(8);
      await storage.updateWalletBalance(wallet.id, newBalance);

      // Update stake record
      const totalEarned = (parseFloat(stake.nxtEarned) + reward).toFixed(8);
      const totalClaimed = (parseFloat(stake.nxtClaimed) + reward).toFixed(8);
      await db.update(wnspStakes).set({
        epochsCompleted: stake.epochsCompleted + epochs,
        nxtEarned: totalEarned,
        nxtClaimed: totalClaimed,
        lastClaimAt: new Date(),
      }).where(eq(wnspStakes.id, stake.id));

      res.json({ ok: true, epochsClaimed: epochs, nxtRewarded: reward.toFixed(8), newBalance, message: `Claimed ${reward} NXT for ${epochs} epoch(s)!` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/staking/unstake", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { stakeId } = req.body;
      if (!stakeId) return res.status(400).json({ error: "stakeId required" });

      const { db } = await import("./db");
      const { wnspStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [stake] = await db.select().from(wnspStakes)
        .where(and(eq(wnspStakes.id, parseInt(String(stakeId))), eq(wnspStakes.userId, user.id)));
      if (!stake) return res.status(404).json({ error: "Stake not found" });
      if (stake.status !== "active") return res.status(400).json({ error: "Stake is not active" });

      // Auto-claim any pending rewards before unstaking
      const { epochs, reward } = calcEpochsAndReward(stake.stakedAt, stake.lastClaimAt);
      if (reward > 0) {
        const wallet = await storage.getWallet(user.id);
        if (wallet) {
          const newBalance = (parseFloat(wallet.balance) + reward).toFixed(8);
          await storage.updateWalletBalance(wallet.id, newBalance);
        }
      }

      const totalEarned = (parseFloat(stake.nxtEarned) + reward).toFixed(8);
      const totalClaimed = (parseFloat(stake.nxtClaimed) + reward).toFixed(8);
      await db.update(wnspStakes).set({
        status: "unstaked",
        unstakedAt: new Date(),
        epochsCompleted: stake.epochsCompleted + epochs,
        nxtEarned: totalEarned,
        nxtClaimed: totalClaimed,
      }).where(eq(wnspStakes.id, stake.id));

      res.json({ ok: true, finalRewardClaimed: reward.toFixed(8), message: "Unstaked successfully. Auto-claimed remaining rewards." });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/staking/positions", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { db } = await import("./db");
      const { wnspStakes } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const stakes = await db.select().from(wnspStakes)
        .where(eq(wnspStakes.userId, user.id))
        .orderBy(desc(wnspStakes.stakedAt));
      // Enrich with pending reward
      const enriched = stakes.map(s => {
        if (s.status !== "active") return { ...s, pendingReward: "0", pendingEpochs: 0 };
        const { epochs, reward } = calcEpochsAndReward(s.stakedAt, s.lastClaimAt);
        return { ...s, pendingReward: reward.toFixed(8), pendingEpochs: epochs };
      });
      res.json(enriched);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/staking/stats", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspStakes } = await import("@shared/schema");
      const { eq, count, sum } = await import("drizzle-orm");
      const [{ total }] = await db.select({ total: count() }).from(wnspStakes).where(eq(wnspStakes.status, "active"));
      const [{ totalWnsp }] = await db.select({ totalWnsp: sum(wnspStakes.wnspAmount) }).from(wnspStakes).where(eq(wnspStakes.status, "active"));
      const [{ totalNxtPaid }] = await db.select({ totalNxtPaid: sum(wnspStakes.nxtClaimed) }).from(wnspStakes);
      res.json({
        activeStakes: total ?? 0,
        totalWnspStaked: totalWnsp ?? "0",
        totalNxtRewarded: totalNxtPaid ?? "0",
        nxtPerEpoch: STAKING_NXT_PER_EPOCH,
        epochDurationHours: 24,
        apy_estimate: "~36500% NXT yield on wnsp",
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ── FRACTAL BITCOIN BRIDGE ────────────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════════
  const FRACTAL_MEMPOOL = "https://mempool.fractalbitcoin.io/api";

  app.get("/api/fractal/balance/:address", async (req: Request, res: Response) => {
    try {
      const { address } = req.params;
      const r = await fetch(`${FRACTAL_MEMPOOL}/address/${address}`);
      if (!r.ok) return res.status(502).json({ error: "Fractal mempool unavailable" });
      const data = await r.json() as any;
      res.json({
        address,
        confirmed:   data.chain_stats?.funded_txo_sum - data.chain_stats?.spent_txo_sum,
        unconfirmed: data.mempool_stats?.funded_txo_sum - data.mempool_stats?.spent_txo_sum,
        txCount:     data.chain_stats?.tx_count,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/fractal/fee-rate", async (_req: Request, res: Response) => {
    try {
      const r = await fetch(`${FRACTAL_MEMPOOL}/v1/fees/recommended`);
      if (!r.ok) return res.status(502).json({ error: "Fractal mempool unavailable" });
      const data = await r.json() as any;
      res.json({ ...data, network: "fractal-bitcoin" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/fractal/inscribe", authenticate, async (req: Request, res: Response) => {
    try {
      const { content, contentType = "text/plain", receiverAddress } = req.body;
      if (!content || !receiverAddress) return res.status(400).json({ error: "content and receiverAddress required" });
      // Queue as a bridge event — Fractal Bitcoin uses same Taproot inscription format
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_MINT",
        ref:        `fractal-inscribe-${Date.now()}`,
        content:    typeof content === "string" ? content : JSON.stringify(content),
        triggeredBy: (req as any).user?.username ?? "fractal",
      });
      res.json({ ok: true, queued, network: "fractal-bitcoin", note: "Inscription queued. Fractal Bitcoin uses same Taproot format as mainnet." });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/fractal/inscriptions/:address", async (req: Request, res: Response) => {
    try {
      const { address } = req.params;
      const r = await fetch(`https://open-api.unisat.io/v1/indexer/fractal/address/${address}/inscription-data?size=10`, {
        headers: { "Content-Type": "application/json" },
      });
      if (!r.ok) {
        return res.json({ address, inscriptions: [], note: "Fractal indexer not available — check UniSat Fractal explorer manually" });
      }
      const data = await r.json() as any;
      res.json({ address, inscriptions: data?.data?.detail ?? [], total: data?.data?.total ?? 0 });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ── SPECTRAL CANONICAL ADDRESS — WavelengthScript registration & lookup ───────
  // ══════════════════════════════════════════════════════════════════════════════

  /** Generate deterministic WavelengthScript code block for a canonical address */
  function buildWavelengthScript(opts: {
    username: string; wdm: number; oam: number; pol: string;
    nm: number; band: string; uri: string; psi: string;
    registeredAt?: string;
  }): string {
    const C = 299_792_458;
    const H = 6.626e-34;
    const freqHz  = C / (opts.nm * 1e-9);
    const freqTHz = (freqHz / 1e12).toFixed(2);
    const energyJ = H * freqHz;
    const massKg  = energyJ / (C * C);
    const date    = opts.registeredAt
      ? new Date(opts.registeredAt).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    return [
      `// WavelengthScript v1.0 — Canonical Address Declaration`,
      `// User: ${opts.username} | Band: ${opts.band} | Date: ${date}`,
      `@${opts.nm.toFixed(1)}nm declare canonical {`,
      `  label    := "${opts.username}"`,
      `  psi      := ${opts.psi}`,
      `  uri      := "${opts.uri}"`,
      `  band     := ${opts.band}`,
      `  freq_THz := ${freqTHz}`,
      `  energy_J := ${energyJ.toExponential(3)}`,
      `  mass_kg  := ${massKg.toExponential(3)}`,
      `}`,
      `@emit(${opts.nm.toFixed(1)}nm, ${opts.psi}) fn resolveCanonical() {`,
      `  broadcast(psi.lookup.canonical("${opts.username}"))`,
      `}`,
    ].join("\n");
  }

  // ── GET my canonical address + WavelengthScript block ──────────────────────
  app.get("/api/spectral/my-canonical", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const user = (req as any).user!;
      const enc  = ceSe(user.username);

      // Look up registration
      const [entry] = await db.select().from(wnspRegistry)
        .where(and(eq(wnspRegistry.resourceType, "user"), eq(wnspRegistry.resourceId, user.id)));

      const C = 299_792_458;
      const H = 6.626e-34;
      const freqHz  = C / (enc.nm * 1e-9);
      const freqTHz = freqHz / 1e12;
      const energyJ = H * freqHz;
      const massKg  = energyJ / (C * C);

      const wls = buildWavelengthScript({
        username:     user.username,
        wdm:          enc.wdm,
        oam:          enc.oam,
        pol:          enc.pol,
        nm:           enc.nm,
        band:         enc.band,
        uri:          enc.uri,
        psi:          enc.psi,
        registeredAt: entry?.createdAt?.toISOString(),
      });

      res.json({
        username:    user.username,
        spectral: {
          psi:          enc.psi,
          wdm:          enc.wdm,
          oam:          enc.oam,
          pol:          enc.pol,
          nm:           enc.nm,
          band:         enc.band,
          uri:          enc.uri,
          freqTHz,
          energyJ,
          massKg,
          resolveCount: entry?.resolveCount ?? 0,
        },
        registered:       !!entry,
        registeredAt:     entry?.createdAt ?? null,
        isCanonical:      entry?.isCanonical ?? false,
        registryId:       entry?.id ?? null,
        wavelengthScript: wls,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Register/refresh canonical address + attach WLS to spectralVector ───────
  app.post("/api/spectral/register-canonical", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const user = (req as any).user!;
      const enc  = ceSe(user.username);

      const [existing] = await db.select().from(wnspRegistry)
        .where(and(eq(wnspRegistry.resourceType, "user"), eq(wnspRegistry.resourceId, user.id)));

      const wls = buildWavelengthScript({
        username:     user.username,
        wdm:          enc.wdm,
        oam:          enc.oam,
        pol:          enc.pol,
        nm:           enc.nm,
        band:         enc.band,
        uri:          enc.uri,
        psi:          enc.psi,
        registeredAt: existing?.createdAt?.toISOString() ?? new Date().toISOString(),
      });

      const C = 299_792_458;
      const H = 6.626e-34;
      const freqHz = C / (enc.nm * 1e-9);

      const spectralVector = {
        wlsCode:   wls,
        freqTHz:   freqHz / 1e12,
        energyJ:   H * freqHz,
        massKg:    (H * freqHz) / (C * C),
        registeredBy: user.username,
        protocol:  "WNSP-CE-SE v1.0",
        version:   "WavelengthScript v1.0",
      };

      if (existing) {
        // Refresh WLS stored in spectralVector
        const [updated] = await db.update(wnspRegistry)
          .set({ spectralVector, isCanonical: true, updatedAt: new Date() })
          .where(eq(wnspRegistry.id, existing.id))
          .returning();
        return res.json({ success: true, action: "refreshed", entry: updated, wavelengthScript: wls });
      }

      // Insert new canonical entry
      const [entry] = await db.insert(wnspRegistry).values({
        wnspUri:      enc.uri,
        psiChannel:   enc.psi,
        wdm:          enc.wdm,
        oam:          enc.oam,
        polarisation: enc.pol,
        wavelengthNm: String(enc.nm),
        band:         enc.band,
        label:        user.username,
        ceInput:      user.username,
        resourceType: "user",
        resourceId:   user.id,
        httpUrl:      `/profile/${user.username}`,
        description:  `Canonical spectral identity for ${user.username} — WavelengthScript encoded`,
        registeredBy: user.id,
        isPublic:     true,
        isCanonical:  true,
        spectralVector,
      }).returning();

      res.status(201).json({ success: true, action: "created", entry, wavelengthScript: wls });
    } catch (err: any) {
      if (err.message?.includes("unique")) {
        const enc = ceSe((req as any).user!.username);
        return res.json({ success: true, action: "exists", note: "URI already registered at this channel", spectral: enc });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── Channel lookup — search wnsp_registry by Ψ, URI, or label ──────────────
  app.get("/api/spectral/channel-lookup", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { wnspRegistry } = await import("@shared/schema");
      const { eq, or, ilike, desc } = await import("drizzle-orm");

      const q = String(req.query.q ?? "").trim();
      if (!q) return res.status(400).json({ error: "q param required" });

      let results: any[] = [];

      // Try exact URI match first
      if (q.startsWith("wnsp://")) {
        results = await db.select().from(wnspRegistry).where(eq(wnspRegistry.wnspUri, q)).limit(5);
      }
      // Try Ψ channel match (e.g. "Ψ(84,23,H)" or "84,23,H")
      else if (q.startsWith("Ψ(") || q.match(/^\d+,\d+/)) {
        const psi = q.startsWith("Ψ(") ? q : `Ψ(${q})`;
        results = await db.select().from(wnspRegistry).where(eq(wnspRegistry.psiChannel, psi)).limit(5);
      }
      // Fallback: label / description ilike
      else {
        results = await db.select().from(wnspRegistry)
          .where(or(ilike(wnspRegistry.label, `%${q}%`), ilike(wnspRegistry.wnspUri, `%${q}%`)))
          .orderBy(desc(wnspRegistry.isCanonical), desc(wnspRegistry.resolveCount))
          .limit(10);
      }

      // Attach WLS to each result that has it stored; generate on-the-fly if not
      const enriched = results.map((r) => {
        const sv = r.spectralVector as any;
        const wls = sv?.wlsCode ?? buildWavelengthScript({
          username:  r.label,
          wdm:       r.wdm,
          oam:       r.oam,
          pol:       r.polarisation,
          nm:        parseFloat(r.wavelengthNm),
          band:      r.band,
          uri:       r.wnspUri,
          psi:       r.psiChannel,
          registeredAt: r.createdAt?.toISOString(),
        });
        return { ...r, wavelengthScript: wls };
      });

      res.json({ query: q, results: enriched, count: enriched.length });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ── NXT ↔ FRACTAL BITCOIN SWAP BRIDGE ────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════════
  //   Rate: 1 NXT = 20 wnsp  (0.05 NXT per wnsp — physics-governed)
  //   Direction A (nxt_to_fb): burn NXT → inscribe wnsp BRC-20 on Fractal BTC
  //   Direction B (fb_to_nxt): user submits Fractal TX hash → verify → credit NXT
  // ─────────────────────────────────────────────────────────────────────────────
  const SWAP_RATE_NXT_PER_WNSP = 0.05;   // 1 wnsp costs 0.05 NXT
  const SWAP_WNSP_PER_NXT      = 20;     // 1 NXT buys 20 wnsp
  const SWAP_MIN_NXT           = 5;      // minimum 5 NXT per swap
  const SWAP_MAX_NXT           = 10_000; // maximum 10,000 NXT per swap
  // Fractal Bitcoin bridge deposit address (service wallet, Taproot)
  const FRACTAL_BRIDGE_ADDRESS = "bc1pwp8a08guyncsq89yl3k4w9fwfa9efuv8penfw9aprxvlg6qr5u3qce6p6m";

  app.get("/api/swap/rate", async (_req: Request, res: Response) => {
    res.json({
      nxtPerWnsp: SWAP_RATE_NXT_PER_WNSP,
      wnspPerNxt: SWAP_WNSP_PER_NXT,
      minNxt: SWAP_MIN_NXT,
      maxNxt: SWAP_MAX_NXT,
      bridgeAddress: FRACTAL_BRIDGE_ADDRESS,
      network: "fractal-bitcoin",
      note: "Physics-governed rate: 50 NXT = 1,000 wnsp (matching community mint price)",
    });
  });

  // ── Direction A: NXT → wnsp on Fractal Bitcoin ─────────────────────────────
  app.post("/api/swap/nxt-to-fb", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { nxtAmount, fractalAddress } = req.body;

      if (!fractalAddress || !String(fractalAddress).startsWith("bc1"))
        return res.status(400).json({ error: "Valid Fractal Bitcoin Taproot address (bc1…) required" });

      const nxt = parseFloat(String(nxtAmount));
      if (isNaN(nxt) || nxt < SWAP_MIN_NXT)
        return res.status(400).json({ error: `Minimum swap is ${SWAP_MIN_NXT} NXT` });
      if (nxt > SWAP_MAX_NXT)
        return res.status(400).json({ error: `Maximum swap is ${SWAP_MAX_NXT} NXT per transaction` });

      // Check balance
      const wallet = await storage.getWallet(user.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const bal = parseFloat(wallet.balance);
      if (bal < nxt)
        return res.status(402).json({ error: `Insufficient balance. Have ${bal.toFixed(2)} NXT, need ${nxt} NXT`, balance: wallet.balance });

      const wnspOut = Math.floor(nxt / SWAP_RATE_NXT_PER_WNSP); // NXT → wnsp

      // Redirect NXT to the public reserve — NXT is NEVER destroyed (founder decision 1 Dec 2026: fees never go to the founder-held wallet)
      const newBal = (bal - nxt).toFixed(8);
      await storage.updateWalletBalance(wallet.id, newBal);
      // Closed route; if ever reopened, its NXT goes to the public reserve.
      const treasuryWallet = await storage.getWalletByAddress(PUBLIC_RESERVE_ADDRESS);
      if (treasuryWallet) {
        const tBal = parseFloat(treasuryWallet.balance);
        await storage.updateWalletBalance(treasuryWallet.id, (tBal + nxt).toFixed(8));
        await storage.createTransaction({
          fromWalletId: wallet.id,
          toWalletId:   treasuryWallet.id,
          amount:       nxt.toFixed(8),
          fee:          "0.00000000",
          type:         "treasury_deposit",
          metadata:     { reason: "nxt_to_fb_swap", fractalAddress, wnspOut, note: "NXT redirected to the public reserve — not destroyed" },
        } as any);
      }

      // Queue BRC-20 mint on Fractal Bitcoin (same inscription format)
      const content = JSON.stringify({ p: "brc-20", op: "mint", tick: "wnsp", amt: String(wnspOut) });
      const { btcBridge } = await import("./btc-bridge-service");
      const queued = await btcBridge.queueRawContent({
        eventType:  "BRC20_MINT",
        ref:        `swap-nxt-fb-${user.username}-${Date.now()}`,
        content,
        triggeredBy: user.username,
      });

      // Record swap
      const { db } = await import("./db");
      const { nxtFbSwaps } = await import("@shared/schema");
      const [row] = await db.insert(nxtFbSwaps).values({
        userId:         user.id,
        username:       user.username,
        direction:      "nxt_to_fb",
        nxtAmount:      nxt.toFixed(8),
        wnspAmount:     wnspOut,
        fractalAddress,
        queueId:        queued.id ? parseInt(String(queued.id)) : null,
        status:         "broadcasting",
        rateNxtPerWnsp: String(SWAP_RATE_NXT_PER_WNSP),
      }).returning();

      res.json({
        ok: true,
        swapId:     row.id,
        direction:  "nxt_to_fb",
        nxtToTreasury: nxt.toFixed(8),
        wnspOut,
        fractalAddress,
        queueId:    queued.id,
        newBalance: newBal,
        message:    `Swap queued! ${wnspOut} wnsp will be inscribed to ${fractalAddress.slice(0,14)}… on Fractal Bitcoin. ${nxt} NXT redirected to the public reserve.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Direction B: wnsp on Fractal Bitcoin → NXT ─────────────────────────────
  app.post("/api/swap/fb-to-nxt", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { fractalTxHash, wnspAmount, fractalAddress } = req.body;

      if (!fractalTxHash || fractalTxHash.length < 60)
        return res.status(400).json({ error: "Valid Fractal Bitcoin transaction hash required (64 hex chars)" });
      if (!fractalAddress)
        return res.status(400).json({ error: "Your Fractal Bitcoin sender address required for verification" });

      const wnsp = parseInt(String(wnspAmount));
      if (isNaN(wnsp) || wnsp < 1)
        return res.status(400).json({ error: "wnspAmount must be a positive integer" });

      const nxtOut = parseFloat((wnsp * SWAP_RATE_NXT_PER_WNSP).toFixed(8));

      // Check TX hasn't been used before
      const { db } = await import("./db");
      const { nxtFbSwaps } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const existing = await db.select().from(nxtFbSwaps).where(eq(nxtFbSwaps.fractalTxHash, fractalTxHash)).limit(1);
      if (existing.length > 0)
        return res.status(409).json({ error: "This Fractal Bitcoin transaction has already been redeemed" });

      // Try to verify against Fractal mempool
      let verified = false;
      let verifyNote = "Pending manual verification";
      try {
        const r = await fetch(`https://mempool.fractalbitcoin.io/api/tx/${fractalTxHash}`);
        if (r.ok) {
          const tx = await r.json() as any;
          // Check TX sends to bridge address
          const toUs = (tx.vout ?? []).some((o: any) =>
            o.scriptpubkey_address === FRACTAL_BRIDGE_ADDRESS
          );
          verified = toUs && tx.status?.confirmed;
          verifyNote = verified
            ? "Verified on Fractal Bitcoin mempool — confirmed"
            : "TX found but not yet confirmed or doesn't send to bridge address";
        }
      } catch { verifyNote = "Fractal mempool unreachable — manual review queued"; }

      // Record swap (allow optimistic pending even if unverified — admin can refund)
      const status = verified ? "confirmed" : "pending";
      const [row] = await db.insert(nxtFbSwaps).values({
        userId:         user.id,
        username:       user.username,
        direction:      "fb_to_nxt",
        nxtAmount:      nxtOut.toFixed(8),
        wnspAmount:     wnsp,
        fractalAddress,
        fractalTxHash,
        status,
        rateNxtPerWnsp: String(SWAP_RATE_NXT_PER_WNSP),
        completedAt:    verified ? new Date() : null,
      }).returning();

      // Credit NXT immediately if verified
      if (verified) {
        const wallet = await storage.getWallet(user.id);
        if (wallet) {
          const newBal = (parseFloat(wallet.balance) + nxtOut).toFixed(8);
          await storage.updateWalletBalance(wallet.id, newBal);
          return res.json({
            ok: true, swapId: row.id, direction: "fb_to_nxt",
            wnspIn: wnsp, nxtCredited: nxtOut.toFixed(8),
            verified: true, verifyNote, status: "confirmed",
            message: `${nxtOut} NXT credited to your wallet! Fractal TX verified on-chain.`,
          });
        }
      }

      res.json({
        ok: true, swapId: row.id, direction: "fb_to_nxt",
        wnspIn: wnsp, nxtPending: nxtOut.toFixed(8),
        verified: false, verifyNote, status,
        message: `Swap submitted (ID #${row.id}). ${verifyNote}. NXT credited once confirmed.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Swap history ────────────────────────────────────────────────────────────
  app.get("/api/swap/history", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { db } = await import("./db");
      const { nxtFbSwaps } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");

      // Enrich nxt_to_fb swaps with queue status
      const { btcInscriptionQueue } = await import("@shared/schema");
      const swaps = await db.select().from(nxtFbSwaps)
        .where(eq(nxtFbSwaps.userId, user.id))
        .orderBy(desc(nxtFbSwaps.createdAt)).limit(30);

      const enriched = await Promise.all(swaps.map(async (s) => {
        if (s.direction !== "nxt_to_fb" || !s.queueId) return s;
        const [q] = await db.select().from(btcInscriptionQueue).where(eq(btcInscriptionQueue.id, s.queueId));
        return { ...s, queueStatus: q?.status, inscriptionId: q?.inscriptionId ?? s.inscriptionId };
      }));

      res.json(enriched);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Lightning Network — Alby + LNbits unified adapter ──────────────────────
  const LN_SATS_PER_NXT = 1000; // 1 NXT = 1000 sats

  // ── Blink helpers ──────────────────────────────────────────────────────────
  const BLINK_GQL = "https://api.blink.sv/graphql";
  let _blinkWalletId: string | null = null;
  let _blinkApiKey: string | null = null;

  /** Resolve the Blink API key from any of the possible secret names/formats */
  function getBlinkApiKey(): string | null {
    if (_blinkApiKey) return _blinkApiKey;
    // Direct named secrets the user might have used
    const direct = [
      process.env.BLINK_API_KEY,
      process.env.BLINK_KEY,
      process.env.BLINK_TOKEN,
    ].find(Boolean);
    if (direct) { _blinkApiKey = direct!; return _blinkApiKey; }
    // Parse api-key from any BTCPay-style connection string
    const connCandidates = [
      process.env.BTCUSD,
      process.env.BLINK_BTC_CONNECTION,
      process.env.BLINK_USD_CONNECTION,
      process.env.BLINK_BTC,
      process.env.BLINK_CONNECTION,
    ].filter(Boolean) as string[];
    for (const conn of connCandidates) {
      const parsed = _parseBlinkConnectionString(conn);
      const key = parsed["api-key"] ?? parsed["apiKey"] ?? parsed["apikey"] ?? parsed["api_key"] ?? "";
      if (key) { _blinkApiKey = key; return key; }
    }
    return null;
  }

  function detectLnProvider(): "coinos" | "alby" | "lnbits" | "blink" | null {
    // Priority: LNbits > Blink > Coinos > Alby
    if (process.env.LNBITS_URL && process.env.LNBITS_ADMIN_KEY && process.env.LNBITS_INVOICE_KEY) return "lnbits";
    if (getBlinkApiKey()) return "blink";
    if (process.env.COINOS_TOKEN) return "coinos";
    if (process.env.ALBY_ACCESS_TOKEN) return "alby";
    return null;
  }

  async function blinkGql(query: string, variables: Record<string, any> = {}): Promise<any> {
    const apiKey = getBlinkApiKey();
    if (!apiKey) throw new Error("Blink API key not found. Add BLINK_API_KEY to Replit Secrets.");
    const r = await fetch(BLINK_GQL, {
      method: "POST",
      headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const d = await r.json();
    if (d.errors?.length && !d.data) throw new Error(d.errors[0].message || "Blink GQL error");
    return d.data;
  }

  function _parseBlinkConnectionString(str: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const part of str.split(";")) {
      const idx = part.indexOf("=");
      if (idx > 0) result[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    return result;
  }

  async function blinkBtcWalletId(): Promise<string> {
    if (_blinkWalletId) return _blinkWalletId;
    // 1. Direct override env var
    if (process.env.BLINK_WALLET_ID) { _blinkWalletId = process.env.BLINK_WALLET_ID; return _blinkWalletId; }
    // 2. Query Blink API — ask for all wallets and pick the BTC one (most reliable)
    try {
      const d = await blinkGql(`{ me { defaultAccount { wallets { id walletCurrency } } } }`);
      const wallets: { id: string; walletCurrency: string }[] =
        d?.me?.defaultAccount?.wallets ?? [];
      const btcWallet = wallets.find((w) => w.walletCurrency === "BTC");
      if (btcWallet?.id) { _blinkWalletId = btcWallet.id; return btcWallet.id; }
    } catch { /* fall through to connection string parsing */ }
    // 3. Parse from BTCPay connection string — look for BTC-specific string first
    const connCandidates = [
      process.env.BLINK_BTC_CONNECTION,
      process.env.BLINK_BTC,
      process.env.BLINK_CONNECTION,
    ].filter(Boolean) as string[];
    // Also try each semicolon-delimited chunk inside BTCUSD (user may have put both strings together)
    const rawBtcUsd = process.env.BTCUSD ?? "";
    if (rawBtcUsd) {
      // Split on "type=blink" boundaries to separate BTC vs USD strings
      const chunks = rawBtcUsd.split(/(?=type=blink)/i).filter(Boolean);
      connCandidates.push(...chunks);
    }
    for (const conn of connCandidates) {
      const parsed = _parseBlinkConnectionString(conn);
      const wid = parsed["wallet-id"] ?? parsed["walletId"] ?? parsed["wallet_id"] ?? parsed["walletid"] ?? "";
      if (wid) { _blinkWalletId = wid; return wid; }
    }
    throw new Error("Blink BTC wallet ID not found. Add BLINK_WALLET_ID to Replit Secrets with the UUID from your Blink BTCPay BTC connection string.");
  }

  // ── Coinos helpers ──────────────────────────────────────────────────────────

  // Decode nsec1 bech32 → raw 32-byte Uint8Array private key
  function _nsecToBytes(nsec: string): Uint8Array {
    const decoded = _nip19.decode(nsec);
    if (decoded.type !== "nsec") throw new Error("Not a valid nsec key");
    return decoded.data as Uint8Array;
  }

  // Build a NIP-98 Authorization header for a given URL + method using the nsec key
  async function _coinosNip98Header(url: string, method: string, body?: object): Promise<string> {
    const nsec = process.env.COINOS_TOKEN ?? "";
    const privKey = _nsecToBytes(nsec);
    const authHeader = await _nip98.getToken(
      url,
      method,
      (evt: any) => _nostrFinalize(evt, privKey),
      true,        // includeAuthorizationScheme — prefixes "Nostr "
      body as Record<string, any> | undefined,
    );
    return authHeader;
  }

  // Resolve the active Coinos Bearer JWT:
  //   1. COINOS_JWT secret (pre-issued, preferred)
  //   2. COINOS_TOKEN if it's already a JWT (starts with "ey")
  //   3. NIP-98 via COINOS_TOKEN nsec1 key (fallback — Coinos blocks server-originated NIP-98)
  async function _coinosBearer(): Promise<string> {
    const jwt = process.env.COINOS_JWT ?? "";
    if (jwt.startsWith("ey")) return `Bearer ${jwt}`;
    const token = process.env.COINOS_TOKEN ?? "";
    if (token.startsWith("ey")) return `Bearer ${token}`;
    // nsec1 path — build NIP-98 token (may fail if Cloudflare blocks it)
    if (token.startsWith("nsec1")) {
      const url = "https://coinos.io/api/me";
      return await _coinosNip98Header(url, "GET");
    }
    throw new Error("No valid Coinos credential. Set COINOS_JWT secret.");
  }

  // Authenticated Coinos API helper — JWT Bearer preferred, NIP-98 fallback.
  async function coinosReq(path: string, method = "GET", body?: object): Promise<any> {
    const url = `https://coinos.io/api${path}`;
    // For POST, rebuild bearer with correct URL for NIP-98 if needed
    let authHeader: string;
    const jwt = process.env.COINOS_JWT ?? "";
    const token = process.env.COINOS_TOKEN ?? "";
    if (jwt.startsWith("ey") || token.startsWith("ey")) {
      authHeader = `Bearer ${jwt.startsWith("ey") ? jwt : token}`;
    } else if (token.startsWith("nsec1")) {
      authHeader = await _coinosNip98Header(url, method, body);
    } else {
      throw new Error("No valid Coinos credential. Set COINOS_JWT secret.");
    }

    const opts: RequestInit = {
      method,
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
    };
    if (body && method !== "GET") opts.body = JSON.stringify(body);
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message ?? d.error ?? `Coinos API error ${r.status}: ${path}`);
    return d;
  }

  async function coinosGetLightningAddress(): Promise<string> {
    // JWT path — get username from /me
    try {
      const d = await coinosReq("/me");
      if (d.username) return `${d.username}@coinos.io`;
    } catch {}
    // nsec fallback — derive from pubkey
    const token = process.env.COINOS_TOKEN ?? "";
    if (token.startsWith("nsec1")) {
      const { words } = _bech32.decode(token, 100);
      const privKey = Buffer.from(_bech32.fromWords(words));
      const pubKey = Buffer.from(tinySecp.xOnlyPointFromScalar(privKey)!).toString("hex");
      return `${pubKey}@coinos.io`;
    }
    return "";
  }

  // Create a Lightning invoice via Coinos LNURL-pay (works with nsec — no JWT required).
  // Returns { payment_hash, payment_request } where payment_hash is the LUD-21 verify URL
  // prefixed with "lnurlv:" for later payment checking.
  async function coinosLnurlInvoice(amountSats: number, memo: string): Promise<{ payment_hash: string; payment_request: string }> {
    const lightningAddr = await coinosGetLightningAddress();
    const [name, domain] = lightningAddr.split("@");
    const meta = await fetch(`https://${domain}/.well-known/lnurlp/${name}`).then(r => r.json());
    if (meta.status === "ERROR") throw new Error(meta.reason || "Coinos LNURL-pay metadata failed");

    const amountMsats = amountSats * 1000;
    if (amountMsats < (meta.minSendable ?? 1)) throw new Error(`Minimum is ${Math.ceil((meta.minSendable ?? 1) / 1000)} sats`);
    if (meta.maxSendable && amountMsats > meta.maxSendable) throw new Error(`Maximum is ${Math.floor(meta.maxSendable / 1000)} sats`);

    const cbUrl = new URL(meta.callback);
    cbUrl.searchParams.set("amount", String(amountMsats));
    if (memo && meta.commentAllowed && memo.length <= meta.commentAllowed) cbUrl.searchParams.set("comment", memo);

    const inv = await fetch(cbUrl.toString()).then(r => r.json());
    if (inv.status === "ERROR") throw new Error(inv.reason || "Coinos invoice callback failed");

    // Store the LUD-21 verify URL as payment_hash — used by lnCheckInvoice
    const payment_hash = inv.verify ? `lnurlv:${inv.verify}` : inv.pr;
    return { payment_hash, payment_request: inv.pr };
  }

  // Fetch the Alby account's Lightning Address (e.g. "nexusosdaily@getalby.com")
  async function albyGetLightningAddress(): Promise<string> {
    const r = await fetch("https://api.getalby.com/user/me", {
      headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}` },
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || "Alby: could not fetch account info");
    if (!d.lightning_address) throw new Error("Alby account has no Lightning Address — set one at getalby.com/settings");
    return d.lightning_address as string;
  }

  // Generate invoice via LNURL-pay (works without Alby Hub / funding source)
  async function lnurlPayCreateInvoice(lightningAddress: string, amountSats: number, memo: string): Promise<{ payment_hash: string; payment_request: string }> {
    const [name, domain] = lightningAddress.split("@");
    if (!name || !domain) throw new Error(`Invalid Lightning Address: ${lightningAddress}`);

    // Step 1 — fetch LNURL-pay metadata from the Lightning Address
    const metaR = await fetch(`https://${domain}/.well-known/lnurlp/${name}`);
    const meta  = await metaR.json();
    if (!metaR.ok || meta.status === "ERROR") throw new Error(meta.reason || "LNURL-pay metadata fetch failed");

    const amountMsats = amountSats * 1000;
    if (amountMsats < (meta.minSendable ?? 1) || amountMsats > (meta.maxSendable ?? Infinity)) {
      throw new Error(`Amount out of range — min ${Math.ceil((meta.minSendable ?? 1) / 1000)} sats, max ${Math.floor((meta.maxSendable ?? 0) / 1000)} sats`);
    }

    // Step 2 — request the bolt11 invoice
    const cbUrl = new URL(meta.callback);
    cbUrl.searchParams.set("amount", String(amountMsats));
    if (memo && meta.commentAllowed && memo.length <= (meta.commentAllowed as number)) {
      cbUrl.searchParams.set("comment", memo);
    }
    const invR = await fetch(cbUrl.toString());
    const inv  = await invR.json();
    if (!invR.ok || inv.status === "ERROR") throw new Error(inv.reason || "LNURL-pay invoice request failed");
    const payment_request: string = inv.pr;


    // Step 3 — get payment_hash using the available provider (payment_hash is metadata only)
    let payment_hash = payment_request; // safe fallback: store bolt11 itself
    const provider = detectLnProvider();
    try {
      if (provider === "coinos") {
        const dec = await coinosReq(`/decode?invoice=${encodeURIComponent(payment_request)}`);
        if (dec.id || dec.payment_hash) payment_hash = dec.id ?? dec.payment_hash;
      } else if (provider === "alby" && process.env.ALBY_ACCESS_TOKEN) {
        const decR = await fetch("https://api.getalby.com/decode/bolt11", {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ invoice: payment_request }),
        });
        const dec = await decR.json();
        if (decR.ok && dec.payment_hash) payment_hash = dec.payment_hash;
      }
    } catch { /* keep fallback */ }
    return { payment_hash, payment_request };
  }

  // Batch LNURL-pay: splits totalSats into ≤ maxSendable chunks and fetches one invoice per chunk.
  // Returns an array of { amountSats, payment_request, payment_hash }.
  // If totalSats fits in a single invoice the array will have length 1.
  async function lnurlPayBatchInvoices(
    lightningAddress: string, totalSats: number, memo: string
  ): Promise<Array<{ amountSats: number; payment_request: string; payment_hash: string }>> {
    const [name, domain] = lightningAddress.split("@");
    if (!name || !domain) throw new Error(`Invalid Lightning Address: ${lightningAddress}`);
    const metaR = await fetch(`https://${domain}/.well-known/lnurlp/${name}`);
    const meta  = await metaR.json();
    if (!metaR.ok || meta.status === "ERROR") throw new Error(meta.reason || "LNURL-pay metadata fetch failed");

    const maxPerSats = Math.floor((meta.maxSendable ?? Infinity) / 1000);
    const minPerSats = Math.ceil((meta.minSendable ?? 1) / 1000);
    if (totalSats < minPerSats) throw new Error(`Minimum is ${minPerSats} sats`);

    // Build chunk list
    const chunks: number[] = [];
    let rem = totalSats;
    while (rem > 0) { const c = Math.min(rem, maxPerSats); chunks.push(c); rem -= c; }

    // Fetch all invoices in parallel
    return await Promise.all(chunks.map(async (chunkSats) => {
      const amountMsats = chunkSats * 1000;
      const cbUrl = new URL(meta.callback);
      cbUrl.searchParams.set("amount", String(amountMsats));
      if (memo && meta.commentAllowed && memo.length <= (meta.commentAllowed as number))
        cbUrl.searchParams.set("comment", memo);
      const inv = await fetch(cbUrl.toString()).then(r => r.json());
      if (inv.status === "ERROR") throw new Error(inv.reason || "Invoice callback failed");
      const ph = inv.verify ? `lnurlv:${inv.verify}` : inv.pr;
      return { amountSats: chunkSats, payment_request: inv.pr, payment_hash: ph };
    }));
  }

  async function lnCreateInvoice(amountSats: number, memo: string): Promise<{ payment_hash: string; payment_request: string }> {
    const provider = detectLnProvider();
    if (provider === "coinos") {
      return await coinosLnurlInvoice(amountSats, memo);
    }
    if (provider === "alby") {
      // Use LNURL-pay via the account's Lightning Address — works without Alby Hub
      const lightningAddress = await albyGetLightningAddress();
      return await lnurlPayCreateInvoice(lightningAddress, amountSats, memo);
    }
    if (provider === "lnbits") {
      const base = (process.env.LNBITS_URL ?? "").replace(/\/$/, "");
      const r = await fetch(`${base}/api/v1/payments`, {
        method: "POST",
        headers: { "X-Api-Key": process.env.LNBITS_INVOICE_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({ out: false, amount: amountSats, memo }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || d.message || `LNbits error ${r.status}`);
      return { payment_hash: d.payment_hash, payment_request: d.payment_request };
    }
    if (provider === "blink") {
      const walletId = await blinkBtcWalletId();
      const d = await blinkGql(
        `mutation Create($input: LnInvoiceCreateInput!) { lnInvoiceCreate(input: $input) { invoice { paymentRequest paymentHash } errors { message } } }`,
        { input: { walletId, amount: amountSats, memo } }
      );
      const inv = d.lnInvoiceCreate;
      if (inv.errors?.length) throw new Error(inv.errors[0].message);
      return { payment_hash: inv.invoice.paymentHash, payment_request: inv.invoice.paymentRequest };
    }
    throw new Error("No Lightning provider configured. Add BLINK_API_KEY, LNBITS_URL + keys, or ALBY_ACCESS_TOKEN to Secrets.");
  }

  async function lnCheckInvoice(hash: string, bolt11?: string): Promise<boolean> {
    const provider = detectLnProvider();
    if (provider === "coinos") {
      try {
        // hash may be a LUD-21 verify URL (prefixed "lnurlv:") or a raw bolt11
        const verifyUrl = hash.startsWith("lnurlv:") ? hash.slice(7) : null;
        if (verifyUrl) {
          const d = await fetch(verifyUrl).then(r => r.json());
          return d.settled === true;
        }
        // Fallback: try Coinos public invoice endpoint (no auth needed)
        const d = await fetch(`https://coinos.io/api/invoice/${hash}`).then(r => r.json());
        return (d.received ?? 0) > 0;
      } catch { return false; }
    }
    if (provider === "alby") {
      const r = await fetch(`https://api.getalby.com/invoices/${hash}`, {
        headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}` },
      });
      const d = await r.json();
      return d.settled === true;
    }
    if (provider === "lnbits") {
      const base = (process.env.LNBITS_URL ?? "").replace(/\/$/, "");
      const r = await fetch(`${base}/api/v1/payments/${hash}`, {
        headers: { "X-Api-Key": process.env.LNBITS_INVOICE_KEY! },
      });
      const d = await r.json();
      return d.paid === true;
    }
    if (provider === "blink") {
      // Primary: lnInvoicePaymentStatus using the bolt11 paymentRequest (most reliable)
      if (bolt11) {
        try {
          const d = await blinkGql(
            `query Status($input: LnInvoicePaymentStatusInput!) { lnInvoicePaymentStatus(input: $input) { status errors { message } } }`,
            { input: { paymentRequest: bolt11 } }
          );
          const status = d?.lnInvoicePaymentStatus?.status;
          if (status === "PAID") return true;
          if (status === "PENDING" || status === "EXPIRED") return false;
        } catch { /* fall through to hash check */ }
      }
      // Fallback: transactionsByPaymentHash
      try {
        const walletId = await blinkBtcWalletId();
        const d = await blinkGql(
          `query Check($walletId: WalletId!, $hash: PaymentHash!) { me { defaultAccount { walletById(walletId: $walletId) { ... on BTCWallet { transactionsByPaymentHash(paymentHash: $hash) { status direction } } } } } }`,
          { walletId, hash }
        );
        const txs: any[] = d?.me?.defaultAccount?.walletById?.transactionsByPaymentHash ?? [];
        return txs.some((t: any) => t.status === "SUCCESS" && t.direction === "RECEIVE");
      } catch { return false; }
    }
    throw new Error("No Lightning provider configured.");
  }

  async function lnPayInvoice(bolt11: string): Promise<string> {
    const provider = detectLnProvider();
    if (provider === "coinos") {
      // coinosReq throws on non-2xx; let it bubble so callers can handle gracefully
      const d = await coinosReq("/payments", "POST", { address: bolt11, type: "lightning" });
      if (!d.preimage && !["paid", "completed", "settled"].includes(d.status)) throw new PaymentOutcomeUnknown("Coinos settlement not confirmed");
      return d.hash ?? d.id ?? "";
    }
    if (provider === "alby") {
      const r = await fetch("https://api.getalby.com/payments/bolt11", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ invoice: bolt11 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || `Alby pay error ${r.status}`);
      if (!d.payment_preimage && !d.preimage) throw new PaymentOutcomeUnknown("Alby settlement not confirmed");
      return d.payment_hash ?? "";
    }
    if (provider === "lnbits") {
      const base = (process.env.LNBITS_URL ?? "").replace(/\/$/, "");
      const r = await fetch(`${base}/api/v1/payments`, {
        method: "POST",
        headers: { "X-Api-Key": process.env.LNBITS_ADMIN_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({ out: true, bolt11 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || d.message || `LNbits pay error ${r.status}`);
      if (!d.preimage) throw new PaymentOutcomeUnknown("LNbits settlement not confirmed");
      return d.payment_hash ?? "";
    }
    if (provider === "blink") {
      const walletId = await blinkBtcWalletId();
      const d = await blinkGql(
        `mutation Pay($input: LnInvoicePaymentInput!) { lnInvoicePaymentSend(input: $input) { status errors { message } } }`,
        { input: { walletId, paymentRequest: bolt11 } }
      );
      const res = d.lnInvoicePaymentSend;
      if (res.errors?.length) throw new Error(res.errors[0].message);
      if (res.status === "FAILURE") throw new DefinitivePaymentFailure("Blink explicitly rejected payment");
      if (res.status !== "SUCCESS") throw new PaymentOutcomeUnknown("Blink payment pending; reconciliation required");
      return bolt11.slice(0, 64);
    }
    throw new Error("No Lightning provider configured.");
  }

  async function lnDecodeInvoice(bolt11: string): Promise<number> {
    const provider = detectLnProvider();
    if (provider === "coinos") {
      const d = await coinosReq(`/decode?invoice=${encodeURIComponent(bolt11)}`);
      return Math.ceil((d.amount ?? d.amount_msat ?? 0) / (d.amount_msat ? 1000 : 1));
    }
    if (provider === "alby") {
      const r = await fetch("https://api.getalby.com/decode/bolt11", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ invoice: bolt11 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || "Alby decode error");
      return d.amount_in_sat ?? 0;
    }
    if (provider === "lnbits") {
      const base = (process.env.LNBITS_URL ?? "").replace(/\/$/, "");
      const r = await fetch(`${base}/api/v1/payments/decode`, {
        method: "POST",
        headers: { "X-Api-Key": process.env.LNBITS_INVOICE_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({ data: bolt11 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "LNbits decode error");
      return Math.ceil((d.amount_msat ?? 0) / 1000);
    }
    if (provider === "blink") {
      const d = await blinkGql(
        `query Decode($invoice: String!) { lnInvoiceFeeProbe(input: { walletId: "skip", paymentRequest: $invoice }) { amount errors { message } } }`,
        { invoice: bolt11 }
      ).catch(() => null);
      if (d?.lnInvoiceFeeProbe?.amount != null) return d.lnInvoiceFeeProbe.amount;
      const match = bolt11.match(/(\d+)[munp]?(?=bcrt|bc)/i);
      return match ? parseInt(match[1]) : 0;
    }
    throw new Error("No Lightning provider configured.");
  }

  async function lnGetBalance(): Promise<{ sats: number; name: string }> {
    const provider = detectLnProvider();
    if (provider === "coinos") {
      try {
        const d = await coinosReq("/me");
        return { sats: Math.floor(d.balance ?? 0), name: d.username ? `nexusosmain@coinos.io` : "Coinos" };
      } catch {
        return { sats: 0, name: "nexusosmain@coinos.io" };
      }
    }
    if (provider === "alby") {
      const r = await fetch("https://api.getalby.com/balance", {
        headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}` },
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || "Alby balance error");
      return { sats: d.balance ?? 0, name: "Alby wallet" };
    }
    if (provider === "lnbits") {
      const base = (process.env.LNBITS_URL ?? "").replace(/\/$/, "");
      const r = await fetch(`${base}/api/v1/wallet`, {
        headers: { "X-Api-Key": process.env.LNBITS_INVOICE_KEY! },
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "LNbits balance error");
      return { sats: Math.floor((d.balance ?? 0) / 1000), name: d.name ?? "LNbits wallet" };
    }
    if (provider === "blink") {
      try {
        const walletId = await blinkBtcWalletId();
        const d = await blinkGql(
          `query Balance($walletId: WalletId!) { me { username defaultAccount { walletById(walletId: $walletId) { balance } } } }`,
          { walletId }
        );
        const bal = d?.me?.defaultAccount?.walletById?.balance ?? 0;
        const username = d?.me?.username ?? null;
        return { sats: bal, name: username ? `${username}@blink.sv` : "Blink wallet" };
      } catch {
        return { sats: 0, name: "Blink wallet (connected)" };
      }
    }
    throw new Error("No Lightning provider configured.");
  }

  // ── wnspSignTx ────────────────────────────────────────────────────────────
  // Produces a WNSP-SIG-v1 spectral signature for any Lightning transaction.
  // Algorithm: SHA-256(content) ⊕ hex(λ_user) → quantum-resistant spectral hash.
  // Legacy format (see nexusos lib/legacy-wnsp-sig.ts): reproducible from public data, not identity proof.
  function wnspSignTx(
    user: { username: string; spectralNm?: number | null; spectralWdm?: number | null; spectralOam?: number | null; spectralPol?: string | null },
    content: string
  ): string {
    try {
      const nm  = user.spectralNm  ?? 550;
      const psi = `Ψ(${user.spectralWdm ?? 145},${user.spectralOam ?? 0},${user.spectralPol ?? "H"})`;
      const contentHash = crypto.createHash("sha256").update(content).digest("hex");
      const nmHex = Math.round(nm * 100).toString(16).padStart(8, "0");
      // XOR: stretch nmHex to match contentHash length by repeating
      const len = contentHash.length;
      let rawSig = "";
      for (let i = 0; i < len; i += 2) {
        const byteA = parseInt(contentHash.slice(i, i + 2), 16);
        const byteB = parseInt(nmHex[(i % nmHex.length)] + nmHex[((i + 1) % nmHex.length)], 16) || 0;
        rawSig += ((byteA ^ byteB) & 0xff).toString(16).padStart(2, "0");
      }
      const sigBody   = `WNSP-SIG-v1::${user.username}::${psi}::${nm}::${rawSig}`;
      const checkHash = crypto.createHash("sha256").update(sigBody).digest("hex");
      return `WNSP-SIG-v1::${user.username}::${nm}::${rawSig.slice(0, 16)}…::${checkHash.slice(0, 8)}`;
    } catch { return "WNSP-SIG-v1::ERR"; }
  }

  // ── fireAutoSweep ─────────────────────────────────────────────────────────
  // Called after every confirmed inbound deposit. Fire-and-forget: fetches
  // a fresh invoice from the user's saved Lightning address then queues the
  // payment via Blink so sats leave the provider and land in WOS/etc.
  async function fireAutoSweep(userId: string, amountSats: number, depositId: number) {
    afterWalletCommit(async () => {
      await legacyWalletJob(userId, `deposit-sweep:${depositId}`, async () => {
        if (await isUserOutgoingLocked(userId)) return;
        const { db: swDb } = await import("./db");
        const { users: swUsers, lightningWallets: swLW, lightningTransactions: swLT } = await import("@shared/schema");
        const { eq: swEq, sql: swSql } = await import("drizzle-orm");

        const [swUser] = await swDb.select().from(swUsers).where(swEq(swUsers.id, userId));
        const destAddr     = swUser?.lightningAddress ?? "";
        const sweepBtcAddr = swUser?.sweepBtcAddress ?? "";
        const threshold    = Number(swUser?.sweepThresholdSats ?? 500000);

        if (!destAddr && !sweepBtcAddr) {
          console.log("[AutoSweep] No destination address configured — skipping");
          return;
        }

        // Credit NXT proportionally (1 NXT = 1000 sats) — keeps NXT/sats ratio in sync
        const nxtCredit = amountSats / LN_SATS_PER_NXT;
        const { wallets: swWallets } = await import("@shared/schema");
        const [swNxtWallet] = await swDb.select().from(swWallets).where(swEq(swWallets.userId, userId));
        if (swNxtWallet) {
          const updated = await changeLegacyNxt(swDb, userId, nxtCredit);
          console.log(`[AutoSweep] +${nxtCredit.toFixed(4)} NXT credited → wallet now ${updated.balance} NXT`);
        }

        // ── Route decision: on-chain for large amounts, lightning for small ──
        const useOnChain = sweepBtcAddr && amountSats >= threshold;
        if (useOnChain && !isValidMainnetBtcAddress(sweepBtcAddr)) throw new Error("Invalid saved Bitcoin sweep address");

        if (useOnChain) {
          // ── On-chain BTC sweep ────────────────────────────────────────────
          console.log(`[AutoSweep] ₿ Large sweep (${amountSats.toLocaleString()} sats ≥ ${threshold.toLocaleString()} threshold) → on-chain → ${sweepBtcAddr}`);

          let feeRateSatVbyte = 20;
          try {
            const mp = await _fetchLiveMempool();
            if (mp) feeRateSatVbyte = mp.medium;
          } catch {}
          const networkFeeSats  = feeRateSatVbyte * 200;
          const platformFeeSats = Math.max(300, Math.round(amountSats * 0.003));
          const feeSats = networkFeeSats + platformFeeSats;
          const netSats = amountSats - feeSats;

          if (netSats <= 0) {
            console.log(`[AutoSweep] ⚠️ Amount too small to cover on-chain fees (${feeSats} sats) — skipping`);
            return;
          }

          await changeLegacySats(swDb, userId, -amountSats, { withdrawn: amountSats });

          await swDb.insert(swLT).values({
            userId, type: "withdrawal", amountSats: netSats,
            btcAddress: sweepBtcAddr,
            memo: `₿ Auto-sweep → ${sweepBtcAddr} (fee ${feeSats} sats, net ${netSats})`,
            status: "queued_btc",
            spectralSig: wnspSignTx(swUser, `auto_sweep_btc::${amountSats}::${sweepBtcAddr}::${Date.now()}`),
          });

          afterWalletCommit(async () => { const m = await import("./btc-withdrawal-processor.js"); await m.processWithdrawalQueue(); });

          console.log(`[AutoSweep] ✅ On-chain withdrawal queued — ${netSats.toLocaleString()} sats net → ${sweepBtcAddr}`);
        } else {
          // ── Lightning sweep ───────────────────────────────────────────────
          if (!destAddr) {
            console.log("[AutoSweep] No lightning address — set one or add a BTC sweep address");
            return;
          }
          console.log(`[AutoSweep] ⚡ Sweep ${amountSats.toLocaleString()} sats via lightning → ${destAddr}`);
          const sweepInvoices = await lnurlPayBatchInvoices(destAddr, amountSats, "NexusOS auto-sweep");

          await changeLegacySats(swDb, userId, -amountSats, { withdrawn: amountSats });

          const storedPR = sweepInvoices.length === 1
            ? sweepInvoices[0].payment_request
            : JSON.stringify(sweepInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));

          const [sweepTx] = await swDb.insert(swLT).values({
            userId, type: "withdrawal", amountSats,
            paymentRequest: storedPR, paymentHash: sweepInvoices[0].payment_hash,
            memo: `⚡ Auto-sweep → ${destAddr}`, status: "queued",
            spectralSig: wnspSignTx(swUser, `auto_sweep::${amountSats}::${destAddr}::${Date.now()}`),
          }).returning();

          await queueBatchPayments(userId, sweepTx.id,
            sweepInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));

          console.log(`[AutoSweep] ✅ Queued tx #${sweepTx.id} — ${sweepInvoices.length} invoice(s) → ${destAddr}`);
        }
      });
    });
  }

  async function ensureLnWallet(userId: string) {
    const { db } = await import("./db");
    const { lightningWallets } = await import("@shared/schema");
    const { eq } = await import("drizzle-orm");
    const [existing] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId));
    if (existing) return existing;
    const [created] = await db.insert(lightningWallets).values({ userId }).onConflictDoNothing().returning();
    return created ?? (await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId)))[0];
  }

  // Ensure DB tables exist
  (async () => {
    try {
      const { db } = await import("./db");
      const { sql: drizzleSql } = await import("drizzle-orm");
      await db.execute(drizzleSql`
        CREATE TABLE IF NOT EXISTS lightning_wallets (
          id SERIAL PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          sats_balance INTEGER NOT NULL DEFAULT 0,
          total_deposited INTEGER NOT NULL DEFAULT 0,
          total_withdrawn INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS lightning_transactions (
          id SERIAL PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id),
          type TEXT NOT NULL,
          amount_sats INTEGER NOT NULL,
          nxt_amount DECIMAL(20,8),
          payment_hash TEXT,
          payment_request TEXT,
          memo TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          lnbits_payment_id TEXT,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          completed_at TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS lightning_payment_queue (
          id SERIAL PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id),
          tx_id INTEGER NOT NULL REFERENCES lightning_transactions(id) ON DELETE CASCADE,
          invoice TEXT NOT NULL,
          amount_sats BIGINT NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued',
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          paid_at TIMESTAMP
        );
      `);
    } catch (e: any) { console.error("[Lightning] Table init error:", e.message); }
  })();

  // ── Lightning Payment Queue ────────────────────────────────────────────────
  // Inserts all batch invoices into the queue and fires processing in background.
  async function queueBatchPayments(
    userId: string,
    txId: number,
    batchInvoices: Array<{ amountSats: number; payment_request: string }>
  ): Promise<void> {
    const { db } = await import("./db");
    const { sql: s } = await import("drizzle-orm");
    // This function is called within the same wallet transaction as its debit.
    // Validate the complete batch before inserting any outbox row.
    const parent = (await db.execute(s`SELECT amount_sats,status FROM lightning_transactions
      WHERE id=${txId} AND user_id=${userId} AND type='withdrawal' FOR UPDATE`)).rows[0] as any;
    const total = batchInvoices.reduce((sum, inv) => sum + inv.amountSats, 0);
    if (!parent || parent.status !== "queued" || !Number.isSafeInteger(total) ||
        total !== Number(parent.amount_sats) || batchInvoices.length === 0 ||
        batchInvoices.some(inv => !Number.isSafeInteger(inv.amountSats) || inv.amountSats <= 0 || !inv.payment_request) ||
        new Set(batchInvoices.map(inv => inv.payment_request.toLowerCase())).size !== batchInvoices.length) {
      throw new Error("Invalid withdrawal invoice batch");
    }
    for (const inv of batchInvoices) {
      if (!(await assertNewQueueInvoice(db, inv.payment_request, txId))) continue;
      await db.execute(s`
        INSERT INTO lightning_payment_queue (user_id, tx_id, invoice, amount_sats, status, attempts)
        VALUES (${userId}, ${txId}, ${inv.payment_request}, ${inv.amountSats}, 'queued', 0)
      `);
    }
    afterWalletCommit(() => processBatchQueue(txId));
  }

  // Attempts to pay all queued invoices for a given tx (or all queued across all txs if txId is null).
  async function processBatchQueue(txId?: number): Promise<void> {
    const { pool } = await import("./db");
    await processLegacyLightningQueue(pool, lnPayInvoice, isUserOutgoingLocked, txId);
  }

  // GET /api/lightning/queue/:txId — queue progress for a transaction
  app.get("/api/lightning/queue/:txId", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: s } = await import("drizzle-orm");
      const txId = parseInt(req.params.txId);
      if (isNaN(txId)) return res.status(400).json({ error: "Invalid txId" });
      const rows = (await db.execute(s`
        SELECT id, invoice, amount_sats, status, attempts, last_error, paid_at, created_at
        FROM lightning_payment_queue WHERE tx_id=${txId} AND user_id=${req.user!.id}
        ORDER BY id
      `)).rows as any[];
      const paid  = rows.filter(r => r.status === "paid").length;
      const total = rows.length;
      const paidSats = rows.filter(r => r.status === "paid").reduce((a,r) => a + Number(r.amount_sats), 0);
      const totalSats = rows.reduce((a,r) => a + Number(r.amount_sats), 0);
      res.json({ ok: true, txId, paid, total, paidSats, totalSats, items: rows });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/lightning/queue/retry/:txId — manually trigger re-processing
  app.post("/api/lightning/queue/retry/:txId", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: s } = await import("drizzle-orm");
      const txId = parseInt(req.params.txId);
      if (isNaN(txId)) return res.status(400).json({ error: "Invalid txId" });
      // Verify ownership
      const txRows = (await db.execute(s`SELECT id FROM lightning_transactions WHERE id=${txId} AND user_id=${req.user!.id}`)).rows;
      if (!txRows.length) return res.status(404).json({ error: "Transaction not found" });
      // Only never-attempted queued items may run. Failed/processing/unknown and
      // refunded historical rows need provider reconciliation, not a blind retry.
      // Kick off processing (fire-and-forget)
      processBatchQueue(txId).catch(() => {});
      res.json({ ok: true, message: "Queue processing started" });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/lightning/status — check provider & reachability
  app.get("/api/lightning/status", authenticate, async (_req: Request, res: Response) => {
    const provider = detectLnProvider();
    if (!provider) return res.json({ configured: false, message: "No Lightning provider set" });
    try {
      const bal = await lnGetBalance();
      let lightningAddress: string | undefined;
      if (provider === "alby") {
        try { lightningAddress = await albyGetLightningAddress(); } catch {}
      } else if (provider === "coinos") {
        try { lightningAddress = await coinosGetLightningAddress(); } catch {}
      }
      res.json({ configured: true, provider, balance: bal.sats, name: bal.name, lightningAddress });
    } catch (err: any) {
      res.json({ configured: true, provider, reachable: false, error: err.message });
    }
  });

  // GET /api/lightning/sweep-status — auto-sweep config + recent sweep history
  app.get("/api/lightning/sweep-status", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _swDb } = await import("./db");
      const { users: _swUsers, lightningTransactions: _swLT, lightningWallets: _swLW } = await import("@shared/schema");
      const { eq: _swEq, desc: _swDesc, like: _swLike } = await import("drizzle-orm");

      const [_swUser] = await _swDb.select().from(_swUsers).where(_swEq(_swUsers.id, req.user!.id));
      const destAddr        = _swUser?.lightningAddress ?? process.env.WOS_LIGHTNING_ADDRESS ?? null;
      const sweepBtcAddress = _swUser?.sweepBtcAddress  ?? null;
      const sweepThreshold  = Number(_swUser?.sweepThresholdSats ?? 500000);

      const [lnWallet] = await _swDb.select().from(_swLW).where(_swEq(_swLW.userId, req.user!.id));

      const recentSweeps = await _swDb.select().from(_swLT)
        .where(_swEq(_swLT.userId, req.user!.id))
        .orderBy(_swDesc(_swLT.createdAt))
        .limit(50);
      const sweepTxs = recentSweeps.filter(tx =>
        (tx.memo ?? "").includes("Auto-sweep") || (tx.memo ?? "").includes("auto-sweep")
      );

      const provider = detectLnProvider();
      const providerReady = !!provider;

      // Fetch live Coinos balance if provider is coinos
      let coinosBalance = 0;
      let coinosUsername = "";
      if (provider === "coinos") {
        try {
          const me = await coinosReq("/me");
          coinosBalance = Math.floor(me.balance ?? 0);
          coinosUsername = me.username ?? "";
        } catch {}
      }

      const providerNote = !provider
        ? "No Lightning provider configured."
        : provider === "coinos"
          ? coinosBalance > 0
            ? `nexusosmain@coinos.io — ${coinosBalance.toLocaleString()} sats ready`
            : "nexusosmain@coinos.io — fund via Lightning or on-chain BTC to enable sweeps"
          : provider === "alby"
            ? "Alby connected — ensure a funding source is set at getalby.com/node/embrace_albyhub"
            : `${provider} connected`;

      res.json({
        enabled: !!destAddr || !!sweepBtcAddress,
        destination: destAddr,
        sweepBtcAddress,
        sweepThresholdSats: sweepThreshold,
        provider,
        providerReady,
        providerNote,
        coinosBalance,
        coinosAddress: coinosUsername ? `${coinosUsername}@coinos.io` : null,
        satsBalance: lnWallet?.satsBalance ?? "0",
        totalWithdrawn: lnWallet?.totalWithdrawn ?? "0",
        recentSweeps: sweepTxs.slice(0, 10).map(tx => ({
          id: tx.id, status: tx.status, amountSats: tx.amountSats,
          memo: tx.memo, createdAt: tx.createdAt,
        })),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/sync-blink-balance — credit any NEW BTC that arrived in Blink since last sync
  // BUG FIX: compare blinkSats against totalDeposited (not satsBalance).
  // satsBalance drops when user swaps sats→NXT, which used to create a false gap and
  // re-credit the same Blink balance every time. totalDeposited only rises on real deposits.
  app.post("/api/lightning/sync-blink-balance", authenticate, async (req: Request, res: Response) => {
    try {
      const provider = detectLnProvider();
      if (provider !== "blink") return res.status(400).json({ error: "Balance sync only supported for Blink provider" });

      const { sats: blinkSats } = await lnGetBalance();
      const lnWallet = await ensureLnWallet(req.user!.id);

      // Only credit if Blink wallet has received MORE BTC than we have ever deposited.
      // This prevents phantom re-credits when the user swaps sats→NXT (which lowers
      // satsBalance but does NOT mean new BTC arrived).
      const alreadyDeposited = lnWallet.totalDeposited;
      const newBtc = blinkSats - alreadyDeposited;

      if (newBtc <= 0) {
        return res.json({
          synced: false,
          blinkSats,
          totalDeposited: alreadyDeposited,
          newBtc: 0,
          message: "No new BTC detected in Blink — no adjustment needed",
        });
      }

      // Credit only the genuinely new BTC
      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      await db.update(lightningWallets)
        .set({
          satsBalance:    lnWallet.satsBalance + newBtc,
          totalDeposited: alreadyDeposited + newBtc,
          updatedAt:      new Date(),
        })
        .where(eq(lightningWallets.userId, req.user!.id));

      await db.insert(lightningTransactions).values({
        userId:      req.user!.id,
        type:        "deposit",
        amountSats:  newBtc,
        memo:        `Blink deposit — ${newBtc} new sats (Blink total: ${blinkSats}, previously recorded: ${alreadyDeposited})`,
        status:      "completed",
        completedAt: new Date(),
        spectralSig: wnspSignTx(req.user!, `sync::${newBtc}::${blinkSats}::${Date.now()}`),
      });

      await logAction(req, "blink_balance_sync", "lightning", req.user!.id, { newBtc, blinkSats, alreadyDeposited });
      return res.json({ synced: true, blinkSats, totalDeposited: alreadyDeposited + newBtc, newBtc, message: `Credited ${newBtc} new sats from Blink` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/lightning/balance — user's NexusOS sats balance
  app.get("/api/lightning/balance", privateBalanceResponse, authenticate, async (req: Request, res: Response) => {
    try {
      const lnWallet = await ensureLnWallet(req.user!.id);
      res.json({
        satsBalance: lnWallet.satsBalance,
        totalDeposited: lnWallet.totalDeposited,
        totalWithdrawn: lnWallet.totalWithdrawn,
        satsPerNxt: LN_SATS_PER_NXT,
        nxtEquivalent: (lnWallet.satsBalance / LN_SATS_PER_NXT).toFixed(8),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/invoice — create a deposit invoice
  app.post("/api/lightning/invoice", authenticate, async (req: Request, res: Response) => {
    try {
      const { amountSats, memo } = req.body;
      if (!amountSats || amountSats < 1) return res.status(400).json({ error: "amountSats must be >= 1" });
      if (amountSats > 10_000_000_000) return res.status(400).json({ error: "Max deposit: 10,000,000,000 sats" });

      const invoice = await lnCreateInvoice(amountSats, memo || `NexusOS deposit — ${req.user!.username}`);

      const { db } = await import("./db");
      const { lightningTransactions } = await import("@shared/schema");
      const [tx] = await db.insert(lightningTransactions).values({
        userId: req.user!.id,
        type: "deposit",
        amountSats,
        paymentHash: invoice.payment_hash,
        paymentRequest: invoice.payment_request,
        memo: memo || "",
        status: "pending",
        lnbitsPaymentId: invoice.payment_hash,
        spectralSig: wnspSignTx(req.user!, `deposit::${amountSats}::${invoice.payment_hash}::${Date.now()}`),
      }).returning();

      res.json({
        txId: tx.id,
        paymentHash: invoice.payment_hash,
        paymentRequest: invoice.payment_request,
        amountSats,
        expiresIn: 3600,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/lightning/invoice/check?txId=N — poll invoice payment status by DB row id
  app.get("/api/lightning/invoice/check", authenticate, async (req: Request, res: Response) => {
    try {
      const txId = parseInt(req.query.txId as string);
      if (!txId) return res.status(400).json({ error: "txId required" });
      const { db } = await import("./db");
      const { lightningTransactions, lightningWallets } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [tx] = await db.select().from(lightningTransactions)
        .where(and(eq(lightningTransactions.id, txId), eq(lightningTransactions.userId, req.user!.id), eq(lightningTransactions.type, "deposit")));
      if (!tx) return res.status(404).json({ error: "Invoice not found" });

      if (tx.status === "completed") return res.json({ paid: true, amountSats: tx.amountSats });

      const paid = await lnCheckInvoice(tx.paymentHash ?? "", tx.paymentRequest ?? undefined);
      if (paid) {
        await ensureLnWallet(req.user!.id);
        if (await settleLegacyInvoice(db, req.user!.id, tx.id)) {
          await logAction(req, "lightning_deposit", "lightning", req.user!.id, { amountSats: tx.amountSats });
          fireAutoSweep(req.user!.id, tx.amountSats, tx.id);
        }
        return res.json({ paid: true, amountSats: tx.amountSats });
      }
      return res.json({ paid: false });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/invoice/recheck-pending — retroactively credit any paid-but-missed deposit invoices
  app.post("/api/lightning/invoice/recheck-pending", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { lightningTransactions, lightningWallets } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const pending = await db.select().from(lightningTransactions)
        .where(and(eq(lightningTransactions.userId, req.user!.id), eq(lightningTransactions.type, "deposit"), eq(lightningTransactions.status, "pending")));

      let credited = 0;
      let totalSats = 0;
      for (const tx of pending) {
        try {
          const paid = await lnCheckInvoice(tx.paymentHash ?? "", tx.paymentRequest ?? undefined);
          if (paid) {
            await ensureLnWallet(req.user!.id);
            if (await settleLegacyInvoice(db, req.user!.id, tx.id)) {
              await logAction(req, "lightning_deposit", "lightning", req.user!.id, { amountSats: tx.amountSats, recheckCredit: true });
              fireAutoSweep(req.user!.id, tx.amountSats, tx.id);
              credited++;
              totalSats += tx.amountSats;
            }
          }
        } catch { /* skip failed checks */ }
      }
      res.json({ checked: pending.length, credited, totalSats });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/lightning/invoice/:hash — legacy hash-based poll (kept for backwards compat)
  app.get("/api/lightning/invoice/:hash", authenticate, async (req: Request, res: Response) => {
    try {
      const { hash } = req.params;
      const { db } = await import("./db");
      const { lightningTransactions, lightningWallets } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [tx] = await db.select().from(lightningTransactions)
        .where(and(eq(lightningTransactions.paymentHash, hash), eq(lightningTransactions.userId, req.user!.id), eq(lightningTransactions.type, "deposit")));
      if (!tx) return res.status(404).json({ error: "Invoice not found" });

      if (tx.status === "completed") return res.json({ paid: true, tx });

      const paid = await lnCheckInvoice(hash);
      if (paid) {
        await ensureLnWallet(req.user!.id);
        if (await settleLegacyInvoice(db, req.user!.id, tx.id)) {
          await logAction(req, "lightning_deposit", "lightning", req.user!.id, { amountSats: tx.amountSats });
          fireAutoSweep(req.user!.id, tx.amountSats, tx.id);
        }
        return res.json({ paid: true, amountSats: tx.amountSats });
      }
      res.json({ paid: false, tx });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/pay — pay a Lightning invoice (withdraw sats)
  // The old pay route stays held. New sends cannot enter the legacy transaction
  // wrapper (which holds row locks around its handler) or legacy payment queue.
  const verifiedLightning = verifiedLightningService((await import("./db")).pool, createVerifiedBlinkProvider(getBlinkApiKey));
  // Public allowlisted prospective records only. No live funding admission or
  // spend-opening route is installed by this change.
  app.get("/api/external-funding/receipts", async (req,res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const before = req.query.before;
      if (before !== undefined && (typeof before !== "string" || !/^(0|[1-9]\d{0,9})$/.test(before) || Number(before) > 2147483647)) {
        return res.status(400).json({error:"Invalid receipt cursor"});
      }
      const { publicBitcoinReceipts } = await import("./external-funding");
      res.json(await publicBitcoinReceipts((await import("./db")).pool, before === undefined ? undefined : Number(before)));
    } catch { res.status(503).json({error:"Prospective Bitcoin receipt evidence unavailable"}); }
  });
  app.post("/api/lightning/verified-pay", authenticate, monetaryReceiptOwnerBoundary, async (req,res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(423).json({ code: "EXTERNAL_FUNDING_REVIEW_REQUIRED",
      error: "New external payment reservations are paused. Internal sats are not proof of externally spendable Bitcoin. Existing reserved-payment evidence and reconciliation remain available." });
  });
  app.get("/api/lightning/verified-payments", authenticate, monetaryReceiptOwnerBoundary, async (req,res) => {
    try { res.json({payments:await verifiedLightning.list(req.user!.id)}); }
    catch { res.status(503).json({error:"Payment evidence unavailable"}); }
  });
  app.post("/api/lightning/verified-payments/:id/:action", authenticate, monetaryReceiptOwnerBoundary, async (req,res) => {
    if (!/^[a-f0-9-]{36}$/.test(req.params.id) || !["submit","reconcile","include"].includes(req.params.action)) {
      return res.status(400).json({error:"Invalid payment evidence action"});
    }
    try {
      const action = req.params.action as "submit"|"reconcile"|"include";
      await verifiedLightning[action](req.user!.id,req.params.id);
      res.json({ok:true});
    } catch (err: any) {
      if (err && (err.status === 403 || err.status === 404 || err.status === 423) && typeof err.message === "string") return res.status(err.status).json({ error: err.message, ...(typeof err.code === "string" ? { code: err.code } : {}) });
      res.status(503).json({error:"Payment outcome unresolved. Refresh evidence. Never create a replacement payment or assume a refund."}); }
  });

  app.post("/api/lightning/pay", authenticate, async (req: Request, res: Response) => {
    try {
      if ((req.user as any)?.withdrawalsBlocked) {
        return res.status(403).json({ error: "Withdrawals are temporarily suspended on your account. Please contact support." });
      }
      const { bolt11 } = req.body;
      if (!bolt11) return res.status(400).json({ error: "bolt11 invoice required" });

      const amountSats = await lnDecodeInvoice(bolt11);
      if (amountSats < 1) return res.status(400).json({ error: "Cannot decode invoice amount" });

      const limitErrPay = await checkWithdrawalLimits(req.user!.id, req.user!.username, amountSats);
      if (limitErrPay) return res.status(400).json({ error: limitErrPay });

      const lnWallet = await ensureLnWallet(req.user!.id);
      if (lnWallet.satsBalance < amountSats) {
        return res.status(400).json({ error: `Insufficient sats. Have ${lnWallet.satsBalance}, need ${amountSats}` });
      }

      const { db } = await import("./db");
      const { lightningTransactions, lightningWallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      // Reserve and enqueue atomically. Provider calls happen only after COMMIT.
      await changeLegacySats(db, req.user!.id, -amountSats, { withdrawn: amountSats });

      const [tx] = await db.insert(lightningTransactions).values({
        userId: req.user!.id,
        type: "withdrawal",
        amountSats,
        paymentRequest: bolt11,
        memo: "",
        status: "queued",
        spectralSig: wnspSignTx(req.user!, `withdrawal::${amountSats}::${bolt11.slice(0, 32)}::${Date.now()}`),
      }).returning();

      await queueBatchPayments(req.user!.id, tx.id, [{ amountSats, payment_request: bolt11 }]);
      await logAction(req, "lightning_withdrawal_queued", "lightning", req.user!.id, { amountSats });
      res.json({ ok: true, status: "queued", txId: tx.id, amountSats,
        note: "Payment reserved, not yet confirmed. Unknown provider outcomes remain reserved pending reconciliation." });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/lightning/transactions — history with queue error context
  app.get("/api/lightning/transactions", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { lightningTransactions } = await import("@shared/schema");
      const { eq, desc, sql: _s } = await import("drizzle-orm");
      const txs = await db.select().from(lightningTransactions)
        .where(eq(lightningTransactions.userId, req.user!.id))
        .orderBy(desc(lightningTransactions.createdAt))
        .limit(50);

      // Read-only Explorer receipt/block metadata for internal-workflow rows
      const { resolveWalletReceiptLinks } = await import("./wallet-receipt-links");
      const receiptLinks = await resolveWalletReceiptLinks(db, req.user!.id, {
        lightningRows: txs.map(t => ({ id: t.id, type: t.type, memo: t.memo })),
      });

      // Enrich each tx with queue diagnostic data (last_error, attempts, queueStatus)
      const enriched = await Promise.all(txs.map(async (tx) => {
        // Fetch queue row(s) for this tx
        const qRows = (await db.execute(_s`
          SELECT status, attempts, last_error, paid_at
          FROM lightning_payment_queue
          WHERE tx_id = ${tx.id} AND user_id = ${req.user!.id}
          ORDER BY id DESC LIMIT 1
        `)).rows as any[];

        let queueError: string | null = null;
        let queueAttempts: number | null = null;
        let queueStatus: string | null = null;

        if (qRows.length > 0) {
          const q = qRows[0];
          queueError   = q.last_error ?? null;
          queueAttempts = q.attempts != null ? Number(q.attempts) : null;
          queueStatus  = q.status ?? null;
        }

        // Infer a human-readable failure reason when none is stored
        let failureReason: string | null = null;
        if (tx.status === "failed") {
          if (queueError) {
            failureReason = queueError;
          } else if (tx.type === "withdrawal" && !tx.btcAddress) {
            // Lightning withdrawal — most likely auth/balance failure
            failureReason = "Lightning payment failed — Coinos bridge had insufficient balance or auth error. The Coinos account (nexusosmain@coinos.io) needs to be funded before sweeps work.";
          } else if (tx.type === "withdrawal" && tx.btcAddress) {
            // On-chain withdrawal
            failureReason = "On-chain withdrawal failed — the BTC withdrawal processor could not broadcast the transaction (insufficient confirmed UTXO balance or address error).";
          } else {
            failureReason = "Payment failed — see server logs for details.";
          }
        } else if (tx.status === "pending") {
          if (tx.type === "deposit") {
            failureReason = "Waiting for payment — this invoice or deposit address has not received funds yet.";
          } else if (tx.type === "withdrawal") {
            failureReason = "Historical withdrawal requires provider reconciliation before retrying. No automatic resend or refund.";
          }
        } else if (tx.status === "unknown" || tx.status === "processing") {
          failureReason = "Provider settlement is not confirmed. Funds remain reserved; do not submit a replacement payment or assume a refund.";
        } else if (tx.status === "queued_btc") {
          failureReason = "Reserved for on-chain payment; broadcast is not yet confirmed.";
        } else if (tx.status === "partially_refunded") {
          failureReason = "Some invoices settled; only definitively rejected invoices were refunded. See the per-invoice queue record.";
        } else if (tx.status === "refunded") {
          // Extract refund reason from memo if available
          const memoMatch = tx.memo?.match(/REFUNDED[^—]*—\s*(.+)$/i);
          failureReason = memoMatch ? memoMatch[1] : "Payment was not settled and sats were returned to your wallet.";
        }

        const link = receiptLinks.lightning.get(tx.id);
        return {
          ...tx,
          queueError,
          queueAttempts,
          queueStatus,
          failureReason,
          receiptId: link?.receiptId ?? null,
          blockNumber: link?.blockNumber ?? null,
        };
      }));

      res.json({ transactions: enriched });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/swap/to-nxt — sats → NXT
  app.post("/api/lightning/swap/to-nxt", authenticate, async (req: Request, res: Response) => {
    try {
      const amountSats = Math.floor(Number(req.body.amountSats));
      if (!amountSats || amountSats < 100) return res.status(400).json({ error: "Minimum swap: 100 sats" });

      const swapErr = await checkSwapLimits(req.user!.id, req.user!.username, amountSats, "to_nxt");
      if (swapErr) return res.status(429).json({ error: swapErr });

      const lnWallet = await ensureLnWallet(req.user!.id);
      if (lnWallet.satsBalance < amountSats) return res.status(400).json({ error: `Insufficient sats (have ${lnWallet.satsBalance})` });

      const nxtAmount = amountSats / LN_SATS_PER_NXT;
      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions, wallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      // Deduct sats
      await changeLegacySats(db, req.user!.id, -amountSats);

      // Credit NXT
      const nxtRaw = nxtAmount;
      const [userWallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
      if (userWallet) {
        await changeLegacyNxt(db, req.user!.id, nxtRaw);
      } else {
        throw new Error("NXT wallet not found; swap rolled back");
      }

      await db.insert(lightningTransactions).values({
        userId: req.user!.id,
        type: "swap_to_nxt",
        amountSats,
        nxtAmount: nxtAmount.toFixed(8),
        memo: `Swap ${amountSats} sats → ${nxtAmount.toFixed(8)} NXT`,
        status: "completed",
        completedAt: new Date(),
        spectralSig: wnspSignTx(req.user!, `swap_to_nxt::${amountSats}::${nxtAmount.toFixed(8)}::${Date.now()}`),
      });

      await logAction(req, "lightning_swap_to_nxt", "lightning", req.user!.id, { amountSats, nxtAmount });
      afterWalletCommit(() => fireLargeSwapAlert(req.user!.username, amountSats, `sats → NXT (${nxtAmount.toFixed(4)} NXT)`));
      res.json({ ok: true, amountSats, nxtAmount: nxtAmount.toFixed(8), rate: LN_SATS_PER_NXT });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/swap/to-sats — NXT → sats (atomic transaction)
  app.post("/api/lightning/swap/to-sats", authenticate, async (req: Request, res: Response) => {
    try {
      const { nxtAmount } = req.body;
      if (!nxtAmount || nxtAmount < 0.001) return res.status(400).json({ error: "Minimum swap: 0.001 NXT" });
      const amountSats = Math.floor(nxtAmount * LN_SATS_PER_NXT);

      const swapErr = await checkSwapLimits(req.user!.id, req.user!.username, amountSats, "to_sats");
      if (swapErr) return res.status(429).json({ error: swapErr });

      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions, wallets } = await import("@shared/schema");
      const { eq, sql: drizzleSql } = await import("drizzle-orm");

      // Pre-flight checks outside transaction
      const [userWallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
      if (!userWallet) return res.status(400).json({ error: "NXT wallet not found" });
      const currentBal = parseFloat(userWallet.balance);
      if (currentBal < nxtAmount) return res.status(400).json({ error: "Insufficient NXT balance" });

      const lnWallet = await ensureLnWallet(req.user!.id);

      // ── Atomic: deduct NXT and credit sats together ──
      await db.transaction(async (tx) => {
        await changeLegacyNxt(tx, req.user!.id, -nxtAmount);

        await tx.update(lightningWallets)
          .set({
            satsBalance: drizzleSql`${lightningWallets.satsBalance} + ${amountSats}`,
            totalDeposited: drizzleSql`${lightningWallets.totalDeposited} + ${amountSats}`,
            updatedAt: new Date(),
          })
          .where(eq(lightningWallets.userId, req.user!.id));

        await tx.insert(lightningTransactions).values({
          userId:      req.user!.id,
          type:        "swap_to_sats",
          amountSats,
          nxtAmount:   nxtAmount.toFixed(8),
          memo:        `Swap ${nxtAmount.toFixed(8)} NXT → ${amountSats.toLocaleString()} sats`,
          status:      "completed",
          completedAt: new Date(),
          spectralSig: wnspSignTx(req.user!, `swap_to_sats::${amountSats}::${nxtAmount.toFixed(8)}::${Date.now()}`),
        });
      });

      await logAction(req, "lightning_swap_to_sats", "lightning", req.user!.id, { amountSats, nxtAmount });
      afterWalletCommit(() => fireLargeSwapAlert(req.user!.username, amountSats, `NXT → sats (${nxtAmount.toFixed(4)} NXT)`));

      // ── Auto-sweep to WoS ────────────────────────────────────────────────────
      // Fire-and-forget after response: fetch invoice from saved LN address → queue
      const sweepUserId = req.user!.id;
      const sweepSats   = amountSats;
      afterWalletCommit(async () => {
        await legacyWalletJob(sweepUserId, `swap-sweep:${req.get("Idempotency-Key") ?? req.body.requestId}`, async () => {
          const { db: swDb } = await import("./db");
          const { users: swUsers, lightningWallets: swLW, lightningTransactions: swLT } = await import("@shared/schema");
          const { eq: swEq, sql: swSql } = await import("drizzle-orm");

          // 1. Get saved Lightning address (WoS)
          const [swUser] = await swDb.select().from(swUsers).where(swEq(swUsers.id, sweepUserId));
          const destAddr = swUser?.lightningAddress ?? process.env.WOS_LIGHTNING_ADDRESS ?? "";
          if (!destAddr) { console.log("[AutoSweep] No destination address — set one in Transmit tab"); return; }

          // 2. Fetch invoice(s) from destination LNURL
          console.log(`[AutoSweep] ⚡ Fetching invoice(s): ${sweepSats.toLocaleString()} sats → ${destAddr}`);
          const sweepInvoices = await lnurlPayBatchInvoices(destAddr, sweepSats, "NexusOS auto-sweep");

          // 3. Deduct sats from Lightning wallet (they were credited by the swap above)
          await changeLegacySats(swDb, sweepUserId, -sweepSats, { withdrawn: sweepSats });

          // 4. Insert withdrawal transaction record
          const storedPR = sweepInvoices.length === 1
            ? sweepInvoices[0].payment_request
            : JSON.stringify(sweepInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));
          const [sweepTx] = await swDb.insert(swLT).values({
            userId: sweepUserId, type: "withdrawal", amountSats: sweepSats,
            paymentRequest: storedPR, paymentHash: sweepInvoices[0].payment_hash,
            memo: `⚡ Auto-sweep → ${destAddr}`, status: "queued",
          }).returning();

          // 5. Queue all invoices — background worker pays via Alby automatically
          await queueBatchPayments(sweepUserId, sweepTx.id,
            sweepInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));

          console.log(`[AutoSweep] ✅ Queued ${sweepInvoices.length} invoice(s) for tx #${sweepTx.id} → ${destAddr}`);
        });
      });

      res.json({ ok: true, amountSats, nxtAmount: nxtAmount.toFixed(8), rate: LN_SATS_PER_NXT, autoSweep: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/withdraw-to-btc — deduct sats, queue BTC on-chain withdrawal
  // Also accepts Lightning Addresses (user@domain) — routes them through Lightning pay
  app.post("/api/lightning/withdraw-to-btc", authenticate, async (req: Request, res: Response) => {
    try {
      if ((req.user as any)?.withdrawalsBlocked) {
        return res.status(403).json({ error: "Withdrawals are temporarily suspended on your account. Please contact support." });
      }
      const { amountSats, btcAddress, feeTier = "medium" } = req.body;
      if (!amountSats || typeof amountSats !== "number" || amountSats < 1)
        return res.status(400).json({ error: "Minimum withdrawal: 1 sat" });
      if (!btcAddress || typeof btcAddress !== "string")
        return res.status(400).json({ error: "btcAddress required" });
      const addr = btcAddress.trim();

      const limitErrBtc = await checkWithdrawalLimits(req.user!.id, req.user!.username, amountSats);
      if (limitErrBtc) return res.status(400).json({ error: limitErrBtc });

      // ── Lightning Address path — delegate to LN pay flow ───────────────────
      if (addr.includes("@")) {
        if (!/^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr))
          return res.status(400).json({ error: "Invalid Lightning Address (e.g. you@walletofsatoshi.com)" });

        const lnWalletLn = await ensureLnWallet(req.user!.id);
        if (lnWalletLn.satsBalance < amountSats)
          return res.status(400).json({ error: `Insufficient sats — have ${lnWalletLn.satsBalance.toLocaleString()}, need ${amountSats.toLocaleString()}` });

        let batchInvoices: Array<{ amountSats: number; payment_request: string; payment_hash: string }>;
        try {
          batchInvoices = await lnurlPayBatchInvoices(addr, amountSats, "NexusOS withdrawal");
        } catch (e: any) {
          return res.status(400).json({ error: `Cannot resolve Lightning Address: ${e.message}` });
        }

        const { db: dbLn } = await import("./db");
        const { lightningWallets: lwLn, lightningTransactions: ltLn } = await import("@shared/schema");
        const { eq: eqLn } = await import("drizzle-orm");

        await changeLegacySats(dbLn, req.user!.id, -amountSats, { withdrawn: amountSats });

        // Store batch as JSON if multiple invoices, else plain bolt11
        const storedPR = batchInvoices.length === 1
          ? batchInvoices[0].payment_request
          : JSON.stringify(batchInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));
        const firstInvoice = batchInvoices[0];

        const [txLn] = await dbLn.insert(ltLn).values({
          userId: req.user!.id, type: "withdrawal", amountSats,
          paymentRequest: storedPR, paymentHash: firstInvoice.payment_hash,
          memo: `⚡ Lightning → ${addr}`, status: "queued",
        }).returning();

        // Queue all invoices — background worker processes & retries automatically
        await queueBatchPayments(
          req.user!.id, txLn.id,
          batchInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request }))
        );
        await logAction(req, "lightning_send_queued", "lightning", req.user!.id, { amountSats, lightningAddress: addr, invoiceCount: batchInvoices.length });
        return res.json({
          ok: true, status: "queued", amountSats, lightningAddress: addr,
          invoices: batchInvoices.map(i => ({ amountSats: i.amountSats, invoice: i.payment_request })),
          txId: txLn.id, invoiceCount: batchInvoices.length,
          note: `⚡ ${batchInvoices.length} invoice${batchInvoices.length > 1 ? "s" : ""} queued. NexusOS is processing them automatically in the background.`,
        });
      }

      // ── On-chain BTC path ──────────────────────────────────────────────────
      if (amountSats < 1000)
        return res.status(400).json({ error: "Minimum on-chain withdrawal: 1,000 sats" });
      if (!isValidMainnetBtcAddress(addr))
        return res.status(400).json({ error: "Invalid Bitcoin address. For Lightning, use format user@domain.com" });

      const lnWallet = await ensureLnWallet(req.user!.id);
      if (lnWallet.satsBalance < amountSats)
        return res.status(400).json({ error: `Insufficient sats (have ${lnWallet.satsBalance})` });

      // ── Dynamic fee from live mempool ─────────────────────────────────────
      let feeRateSatVbyte = 20; // fallback
      let confirmEtaMins = 30;
      try {
        const mp = await _fetchLiveMempool();
        if (mp) {
          feeRateSatVbyte = feeTier === "fast" ? mp.fast : feeTier === "slow" ? mp.slow : mp.medium;
          confirmEtaMins  = feeTier === "fast" ? 10 : feeTier === "slow" ? 60 : 30;
        }
      } catch { /* use fallback */ }
      const VBYTES_EST      = 200; // typical P2WPKH tx
      const networkFeeSats  = feeRateSatVbyte * VBYTES_EST;
      const platformFeeSats = Math.max(300, Math.round(amountSats * 0.003)); // 0.3% platform fee
      const FEE_SATS = networkFeeSats + platformFeeSats;
      const netSats  = amountSats - FEE_SATS;
      if (netSats <= 0)
        return res.status(400).json({ error: `Amount too small for ${feeTier} fee rate (${feeRateSatVbyte} sat/vB). Need at least ${FEE_SATS + 1000} sats.` });

      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      await changeLegacySats(db, req.user!.id, -amountSats, { withdrawn: amountSats });

      const [tx] = await db.insert(lightningTransactions).values({
        userId:     req.user!.id,
        type:       "withdrawal",
        amountSats: netSats,
        btcAddress: addr,
        memo:       `Withdraw ${amountSats} sats → ${addr} (fee ${FEE_SATS} sats, net ${netSats} sats)`,
        status:     "queued_btc",
        spectralSig: wnspSignTx(req.user!, `btc_withdraw::${amountSats}::${addr}::${Date.now()}`),
      }).returning();

      // Trigger the processor immediately (non-blocking)
      afterWalletCommit(async () => { const m = await import("./btc-withdrawal-processor.js"); await m.processWithdrawalQueue(); });

      await logAction(req, "lightning_withdraw_btc", "lightning", req.user!.id, { amountSats, btcAddress: addr, feeSats: FEE_SATS, feeTier, feeRateSatVbyte });
      res.json({ ok: true, txId: tx.id, amountSats, feeSats: FEE_SATS, networkFeeSats, platformFeeSats, netSats, btcAddress: addr, status: "queued_btc",
        feeTier, feeRateSatVbyte, confirmEtaMins,
        note: `Withdrawal submitted at ${feeRateSatVbyte} sat/vB (${feeTier}). BTC is being sent on-chain. ~${confirmEtaMins} min confirmation.` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // PUT /api/user/lightning-address — save lightning address + on-chain sweep settings
  app.put("/api/user/lightning-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { lightningAddress, sweepBtcAddress, sweepThresholdSats } = req.body;
      const addr    = (lightningAddress  ?? "").trim();
      const btcAddr = (sweepBtcAddress   ?? "").trim();
      const thresh  = typeof sweepThresholdSats === "number" ? sweepThresholdSats : null;

      if (addr && !/^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr))
        return res.status(400).json({ error: "Invalid Lightning Address format (e.g. you@walletofsatoshi.com)" });
      if (btcAddr && !/^(bc1[a-z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(btcAddr))
        return res.status(400).json({ error: "Invalid Bitcoin address" });
      if (thresh !== null && (thresh < 1000 || thresh > 1_000_000_000))
        return res.status(400).json({ error: "Threshold must be between 1,000 and 1,000,000,000 sats" });

      const { db } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const updates: any = { updatedAt: new Date() };
      if (lightningAddress !== undefined) updates.lightningAddress = addr || null;
      if (sweepBtcAddress  !== undefined) updates.sweepBtcAddress  = btcAddr || null;
      if (thresh !== null)                updates.sweepThresholdSats = thresh;
      await db.update(usersT).set(updates).where(eq(usersT.id, req.user!.id));
      res.json({ ok: true, lightningAddress: addr || null, sweepBtcAddress: btcAddr || null, sweepThresholdSats: thresh });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/user/lightning-address — get saved Lightning Address + sweep settings
  app.get("/api/user/lightning-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [user] = await db.select({
        lightningAddress:  usersT.lightningAddress,
        sweepBtcAddress:   usersT.sweepBtcAddress,
        sweepThresholdSats: usersT.sweepThresholdSats,
      }).from(usersT).where(eq(usersT.id, req.user!.id));
      res.json({
        lightningAddress:   user?.lightningAddress  ?? null,
        sweepBtcAddress:    user?.sweepBtcAddress   ?? null,
        sweepThresholdSats: user?.sweepThresholdSats ?? 500000,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/user/default-btc-address — the address captured at registration (or set later),
  // used ONLY to prefill Rune/inscription delivery forms client-side. Never used server-side
  // as an implicit fallback for a swap — every swap request must still carry an explicit btcAddress.
  app.get("/api/user/default-btc-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [user] = await db.select({
        defaultBtcAddress:      usersT.defaultBtcAddress,
        defaultBtcAddressSetAt: usersT.defaultBtcAddressSetAt,
      }).from(usersT).where(eq(usersT.id, req.user!.id));
      res.json({
        btcAddress: user?.defaultBtcAddress ?? null,
        setAt:      user?.defaultBtcAddressSetAt ?? null,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PATCH /api/user/default-btc-address — set or update the saved default BTC receiving address
  app.patch("/api/user/default-btc-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress } = req.body;
      if (!btcAddress || typeof btcAddress !== "string")
        return res.status(400).json({ error: "btcAddress is required" });
      if (!isValidMainnetBtcAddress(btcAddress))
        return res.status(400).json({ error: "That Bitcoin address doesn't look valid — check for typos." });

      await storage.updateUserDefaultBtcAddress(req.user!.id, btcAddress.trim());
      await logAction(req, "default_btc_address_updated", "user", req.user!.id, { btcAddress: btcAddress.trim() });
      res.json({ ok: true, btcAddress: btcAddress.trim() });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/lightning/get-invoices — resolve a Lightning Address into payable bolt11 invoice(s)
  // Returns the invoice(s) directly — no balance deduction, no queue. User pays from their own wallet (e.g. WoS).
  app.post("/api/lightning/get-invoices", authenticate, async (req: Request, res: Response) => {
    try {
      const { lightningAddress, amountSats } = req.body;
      const addr = (lightningAddress ?? "").trim();
      if (!addr || !/^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr))
        return res.status(400).json({ error: "Invalid Lightning Address" });
      if (!amountSats || typeof amountSats !== "number" || amountSats < 1)
        return res.status(400).json({ error: "Minimum: 1 sat" });
      let invoices: Array<{ amountSats: number; payment_request: string; payment_hash: string }>;
      try {
        invoices = await lnurlPayBatchInvoices(addr, amountSats, "NexusOS payment");
      } catch (e: any) {
        return res.status(400).json({ error: `Cannot resolve Lightning Address: ${e.message}` });
      }
      res.json({
        ok: true,
        lightningAddress: addr,
        amountSats,
        invoices: invoices.map(i => ({ amountSats: i.amountSats, invoice: i.payment_request })),
        invoiceCount: invoices.length,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/lightning/send-to-ln-address — resolve Lightning Address → invoice → pay (or return invoice for manual pay)
  app.post("/api/lightning/send-to-ln-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { lightningAddress, amountSats, save = false } = req.body;
      const addr = (lightningAddress ?? "").trim();
      if (!addr || !/^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr))
        return res.status(400).json({ error: "Invalid Lightning Address" });
      if (!amountSats || typeof amountSats !== "number" || amountSats < 1)
        return res.status(400).json({ error: "Minimum: 1 sat" });

      const lnWallet = await ensureLnWallet(req.user!.id);
      if (lnWallet.satsBalance < amountSats)
        return res.status(400).json({ error: `Insufficient sats — have ${lnWallet.satsBalance.toLocaleString()}, need ${amountSats.toLocaleString()}` });

      // Step 1 — resolve Lightning Address → batch of bolt11 invoices (auto-splits if amount > maxSendable)
      let batchInvoices: Array<{ amountSats: number; payment_request: string; payment_hash: string }>;
      try {
        batchInvoices = await lnurlPayBatchInvoices(addr, amountSats, "NexusOS withdrawal");
      } catch (e: any) {
        return res.status(400).json({ error: `Cannot resolve Lightning Address: ${e.message}` });
      }

      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions, users: usersT } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      // Optionally save the address to user profile
      if (save) {
        await db.update(usersT).set({ lightningAddress: addr, updatedAt: new Date() }).where(eq(usersT.id, req.user!.id));
      }

      const provider = detectLnProvider();

      // Deduct sats first
      await changeLegacySats(db, req.user!.id, -amountSats, { withdrawn: amountSats });

      // Store batch as JSON when multiple invoices, else plain bolt11
      const storedPR = batchInvoices.length === 1
        ? batchInvoices[0].payment_request
        : JSON.stringify(batchInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request })));

      const [tx] = await db.insert(lightningTransactions).values({
        userId:         req.user!.id,
        type:           "withdrawal",
        amountSats,
        paymentRequest: storedPR,
        paymentHash:    batchInvoices[0].payment_hash,
        memo:           `⚡ Lightning → ${addr}`,
        status:         "queued",
        spectralSig:    wnspSignTx(req.user!, `ln_send::${amountSats}::${addr}::${Date.now()}`),
      }).returning();

      // Queue all invoices — background worker processes & retries automatically
      await queueBatchPayments(
        req.user!.id, tx.id,
        batchInvoices.map(i => ({ amountSats: i.amountSats, payment_request: i.payment_request }))
      );
      await logAction(req, "lightning_send_queued", "lightning", req.user!.id, { amountSats, lightningAddress: addr, invoiceCount: batchInvoices.length });
      res.json({
        ok: true, status: "queued", amountSats, lightningAddress: addr,
        invoices: batchInvoices.map(i => ({ amountSats: i.amountSats, invoice: i.payment_request })),
        txId: tx.id, invoiceCount: batchInvoices.length,
        note: `⚡ ${batchInvoices.length} invoice${batchInvoices.length > 1 ? "s" : ""} queued. NexusOS is processing them automatically in the background.`,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PUT /api/user/admin-btc-wallet — save / update the logged-in user's admin BTC wallet
  // Also accepts Lightning Addresses (user@domain) — routes them to lightningAddress field
  app.put("/api/user/admin-btc-wallet", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress, label = "Admin Wallet" } = req.body;
      if (!btcAddress) return res.status(400).json({ error: "btcAddress required" });
      const addr = btcAddress.trim();

      // ── Lightning Address path ──────────────────────────────────────────────
      if (addr.includes("@")) {
        if (!/^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr))
          return res.status(400).json({ error: "Invalid Lightning Address format (e.g. you@walletofsatoshi.com)" });
        const { db } = await import("./db");
        const { users: usersTable } = await import("@shared/schema");
        const { eq } = await import("drizzle-orm");
        await db.update(usersTable)
          .set({ lightningAddress: addr, updatedAt: new Date() })
          .where(eq(usersTable.id, req.user!.id));
        return res.json({ ok: true, lightningAddress: addr, type: "lightning" });
      }

      // ── On-chain BTC address path ───────────────────────────────────────────
      if (!/^(bc1[a-z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(addr))
        return res.status(400).json({ error: "Invalid Bitcoin address. For Lightning, use format user@domain.com" });
      const { db } = await import("./db");
      const { users: usersTable, btcAddressBook } = await import("@shared/schema");
      const { eq, and, ne } = await import("drizzle-orm");
      await db.update(usersTable).set({ adminBtcAddress: addr, adminBtcAddressSetAt: new Date() }).where(eq(usersTable.id, req.user!.id));
      const [existing] = await db.select().from(btcAddressBook).where(and(eq(btcAddressBook.userId, req.user!.id), eq(btcAddressBook.btcAddress, addr)));
      if (existing) {
        await db.update(btcAddressBook).set({ isAdmin: true, label }).where(eq(btcAddressBook.id, existing.id));
      } else {
        await db.insert(btcAddressBook).values({ userId: req.user!.id, label, btcAddress: addr, isAdmin: true });
      }
      await db.update(btcAddressBook).set({ isAdmin: false }).where(and(eq(btcAddressBook.userId, req.user!.id), ne(btcAddressBook.btcAddress, addr)));
      res.json({ ok: true, adminBtcAddress: addr, type: "btc" });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Multi-wallet BTC Watcher admin routes ────────────────────────────────────

  // GET /api/admin/watched-wallets — list all watched addresses + live snapshots
  app.get("/api/admin/watched-wallets", authenticate, async (req: Request, res: Response) => {
    try {
      const { getWatchedWallets, getTotalFed } = await import("./wnsp-io-liquidity");
      res.json({ ok: true, wallets: getWatchedWallets(), totalFed: getTotalFed() });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/admin/watched-wallets — add a BTC address to watch
  app.post("/api/admin/watched-wallets", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress, label = "" } = req.body;
      if (!btcAddress) return res.status(400).json({ error: "btcAddress required" });
      const addr = btcAddress.trim();
      if (!/^(bc1[a-zA-Z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(addr))
        return res.status(400).json({ error: "Invalid Bitcoin address" });
      const { addWatchedWallet } = await import("./wnsp-io-liquidity");
      await addWatchedWallet(addr, label.trim());
      res.json({ ok: true, address: addr, label, message: `Now watching ${addr}` });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/admin/watched-wallets/:address — stop watching an address
  app.delete("/api/admin/watched-wallets/:address", authenticate, async (req: Request, res: Response) => {
    try {
      const addr = decodeURIComponent(req.params.address);
      const { removeWatchedWallet } = await import("./wnsp-io-liquidity");
      await removeWatchedWallet(addr);
      res.json({ ok: true, removed: addr });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/admin/block-withdrawals — toggle withdrawals_blocked for a user (Nexus / Leps only)
  app.get("/api/founding-owners", async (_req: Request, res: Response) => {
    try {
      const { pool } = await import("./db");
      res.set("Cache-Control", "no-store");
      res.json(await getOwnerRegister(pool));
    } catch (error) {
      console.error("[OwnerRegister] Could not load register", error);
      res.status(503).json({ error: "Owner register is temporarily unavailable" });
    }
  });

  app.post("/api/admin/founding-owner-gift", authenticate, async (req: Request, res: Response) => {
    try {
      const { pool } = await import("./db");
      res.json(await executeOwnerGift(pool, req.user!, req.body));
    } catch (error) {
      if (error instanceof OwnerGiftError) return res.status(error.status).json({ error: error.message });
      if (error instanceof z.ZodError) return res.status(400).json({ error: "Provide a valid recipient, public name and explicit confirmation" });
      console.error("[OwnerGift] Transfer failed", error);
      res.status(500).json({ error: "Transfer failed; no partial transfer was committed" });
    }
  });

  app.post("/api/admin/block-withdrawals", authenticate, async (req: Request, res: Response) => {
    try {
      const admin = (req as any).user!;
      const allowed = ["nexus", "leps"];
      if (!allowed.includes(admin.username.toLowerCase()))
        return res.status(403).json({ error: "Admin only" });
      const { targetUserId, blocked } = req.body;
      if (!targetUserId || typeof blocked !== "boolean")
        return res.status(400).json({ error: "targetUserId and blocked (boolean) required" });
      const { db } = await import("./db");
      const { users: usersTable } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [target] = await db.select({username:usersTable.username}).from(usersTable).where(eq(usersTable.id,targetUserId));
      if (target?.username.toLowerCase() === HELD_WALLET_USERNAME) {
        return res.status(403).json({error:"Use the Nexus-only wallet lock control with explicit confirmation for this wallet"});
      }
      const [updated] = await db.update(usersTable)
        .set({ withdrawalsBlocked: blocked, updatedAt: new Date() })
        .where(eq(usersTable.id, targetUserId))
        .returning({ id: usersTable.id, username: usersTable.username, withdrawalsBlocked: usersTable.withdrawalsBlocked });
      if (!updated) return res.status(404).json({ error: "User not found" });
      await logAction(req, blocked ? "withdrawals_blocked" : "withdrawals_unblocked", "admin", targetUserId, { by: admin.username });
      return res.json({ ok: true, user: updated.username, withdrawalsBlocked: updated.withdrawalsBlocked });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  const heldWalletControl = founderWalletLockHandlers(electionPool);
  app.get("/api/admin/wallet-lock/uncjuddy", authenticate, heldWalletControl.read);
  app.post("/api/admin/wallet-lock/uncjuddy", authenticate, heldWalletControl.write);

  // Retired: HTTP/admin identity is not evidence-bound correction approval.
  app.post("/api/admin/fix-ln-balance", authenticate, async (req: Request, res: Response) => {
    return res.status(423).json({
      code:"APPROVED_CORRECTION_REQUIRED",
      error:"Direct balance setting is disabled, including for administrators. Use the explicit one-time correction process with reviewed evidence, a current snapshot, recorded founder-admin approval and correction-key confirmation.",
    });
  });

  // GET /api/admin/watched-wallets/history — all credited TXs across all wallets
  app.get("/api/admin/watched-wallets/history", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const rows = await db.execute(S`
        SELECT address, txid, sats_received, credited_at, note
        FROM watched_btc_feeds
        ORDER BY credited_at DESC LIMIT 100
      `).catch(() => ({ rows: [] }));
      res.json({ ok: true, feeds: rows.rows });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/admin/nostr/sign-note ── sign a kind-1 note; browser publishes to relays
  app.post("/api/admin/nostr/sign-note", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { signNoteForNostr } = await import("./nostr-service");
      const { content, hashtags, uri } = req.body as { content: string; hashtags?: string[]; uri?: string };
      if (!content?.trim()) return res.status(400).json({ error: "content required" }) as any;
      const result = await signNoteForNostr({ content: content.trim(), hashtags, uri });
      console.log(`[Note] Signed kind-1 event ${result.id} — browser will publish`);
      res.json({ ok: true, ...result });
    } catch (e: any) {
      console.error("[Note] Sign error:", e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // POST /api/admin/nostr/sign-whitepaper ── sign & return event; browser publishes to relays
  app.post("/api/admin/nostr/sign-whitepaper", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { signArticleForNostr } = await import("./nostr-service");
      const { WHITEPAPER_SLUG, WHITEPAPER_TITLE, WHITEPAPER_SUMMARY, WHITEPAPER_CONTENT } = await import("./whitepaper-content");

      const result = await signArticleForNostr({
        slug:     WHITEPAPER_SLUG,
        title:    WHITEPAPER_TITLE,
        summary:  WHITEPAPER_SUMMARY,
        content:  WHITEPAPER_CONTENT,
        hashtags: ["whitepaper", "kardashev", "wavelengthscript", "wnspprotocol"],
      });

      console.log(`[Whitepaper] Signed event ${result.id} — browser will publish`);
      res.json({ ok: true, ...result });
    } catch (e: any) {
      console.error("[Whitepaper] Sign error:", e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // POST /api/admin/nostr/broadcast-whitepaper ── legacy: sign + server-side publish
  app.post("/api/admin/nostr/broadcast-whitepaper", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { signArticleForNostr } = await import("./nostr-service");
      const { WHITEPAPER_SLUG, WHITEPAPER_TITLE, WHITEPAPER_SUMMARY, WHITEPAPER_CONTENT } = await import("./whitepaper-content");
      const result = await signArticleForNostr({
        slug:     WHITEPAPER_SLUG,
        title:    WHITEPAPER_TITLE,
        summary:  WHITEPAPER_SUMMARY,
        content:  WHITEPAPER_CONTENT,
        hashtags: ["whitepaper", "kardashev", "wavelengthscript", "wnspprotocol"],
      });
      res.json({ ok: true, ...result });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET /api/admin/nostr/whitepaper-preview — metadata without publishing
  app.get("/api/admin/nostr/whitepaper-preview", authenticate, async (req: Request, res: Response) => {
    try {
      const { WHITEPAPER_TITLE, WHITEPAPER_SUMMARY, WHITEPAPER_CONTENT } = await import("./whitepaper-content");
      res.json({
        title:     WHITEPAPER_TITLE,
        summary:   WHITEPAPER_SUMMARY,
        content:   WHITEPAPER_CONTENT,
        wordCount: WHITEPAPER_CONTENT.split(/\s+/).length,
        charCount: WHITEPAPER_CONTENT.length,
        kind:      30023,
        note:      "Broadcasts as a NIP-23 long-form article on 6 relays. Readable on Habla, Blogstack, Yakihonne, njump.me.",
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/admin/reconcile-ledger — backfill all unledgered transactions into spectral DB
  // Idempotent: checks data keys before inserting. Scans transactions, lightning_transactions, wnusd_transactions.
  app.post("/api/admin/reconcile-ledger", authenticate, async (req: Request, res: Response) => {
    try {
      if (req.user!.username !== "Nexus" && (req.user! as any).spectralBand !== "SYSTEM") {
        return res.status(403).json({ error: "SYSTEM band required" });
      }

      const { pool } = await import("./db");
      let scanned = 0, created = 0, skipped = 0, failed = 0;
      const errors: string[] = [];

      // ── 1. NXT transactions ──────────────────────────────────────────────
      const nxtResult = await pool.query(`
        SELECT t.id, t.type, t.amount::text, t.fee::text, t.metadata,
               t.created_at, t.wavelength::text,
               fw.address AS from_address, tw.address AS to_address
        FROM transactions t
        LEFT JOIN wallets fw ON fw.id = t.from_wallet_id
        LEFT JOIN wallets tw ON tw.id = t.to_wallet_id
        ORDER BY t.created_at ASC
      `);
      scanned += nxtResult.rows.length;

      for (const tx of nxtResult.rows) {
        const already = await pool.query(
          `SELECT 1 FROM spectral_records WHERE data->>'txId' = $1 LIMIT 1`, [tx.id]
        );
        if (already.rows.length > 0) { skipped++; continue; }
        try {
          const memo = (tx.metadata as any)?.memo ?? null;
          const toAddr = tx.to_address ?? "unknown";
          const fromAddr = tx.from_address ?? "system";
          await ledgerEvent({
            type:        tx.type ?? "nxt_transfer",
            label:       `${tx.type ?? "Transfer"}: ${tx.amount} NXT → ${toAddr}`,
            content:     `NXT_TRANSFER:${tx.id}:${tx.amount}NXT:${fromAddr}→${toAddr}:${memo ?? tx.type ?? "transfer"}`,
            fromAddress: fromAddr,
            metadata:    { txId: tx.id, amount: tx.amount, fromAddress: fromAddr, toAddress: toAddr, memo, fee: tx.fee, createdAt: tx.created_at },
          });
          created++;
        } catch (e: any) { failed++; errors.push(`NXT:${tx.id}: ${e.message}`); }
      }

      // ── 2. Lightning / sats transactions ────────────────────────────────
      const ltxResult = await pool.query(`
        SELECT lt.id, lt.type, lt.amount_sats, lt.nxt_amount, lt.payment_hash,
               lt.memo, lt.status, lt.created_at, lt.user_id,
               u.username
        FROM lightning_transactions lt
        LEFT JOIN users u ON u.id = lt.user_id
        ORDER BY lt.created_at ASC
      `);
      scanned += ltxResult.rows.length;

      for (const lt of ltxResult.rows) {
        const already = await pool.query(
          `SELECT 1 FROM spectral_records WHERE data->>'ltxId' = $1 LIMIT 1`, [String(lt.id)]
        );
        if (already.rows.length > 0) { skipped++; continue; }
        try {
          const label = `${lt.type}: ${lt.amount_sats} sats${lt.memo ? ` — ${lt.memo}` : ""}`;
          await ledgerEvent({
            type:        lt.type ?? "sats_transfer",
            label,
            content:     `SATS_TX:${lt.id}:${lt.amount_sats}sats:${lt.username ?? lt.user_id}:${lt.payment_hash ?? "no-hash"}`,
            fromAddress: lt.username ?? lt.user_id,
            metadata:    { ltxId: String(lt.id), amountSats: lt.amount_sats, nxtAmount: lt.nxt_amount, paymentHash: lt.payment_hash, memo: lt.memo, status: lt.status, createdAt: lt.created_at },
          });
          created++;
        } catch (e: any) { failed++; errors.push(`LTX:${lt.id}: ${e.message}`); }
      }

      // ── 3. WNUSD transactions ────────────────────────────────────────────
      const wnusdResult = await pool.query(`
        SELECT wt.id, wt.type, wt.sats_delta, wt.wnusd_delta, wt.nxt_fee,
               wt.col_ratio_pct, wt.created_at, wt.user_id,
               u.username
        FROM wnusd_transactions wt
        LEFT JOIN users u ON u.id = wt.user_id
        ORDER BY wt.created_at ASC
      `);
      scanned += wnusdResult.rows.length;

      for (const wt of wnusdResult.rows) {
        const already = await pool.query(
          `SELECT 1 FROM spectral_records WHERE data->>'wnusdTxId' = $1 LIMIT 1`, [wt.id]
        );
        if (already.rows.length > 0) { skipped++; continue; }
        try {
          const label = `WNUSD ${wt.type}: ${wt.wnusd_delta} WNUSD / ${wt.sats_delta} sats`;
          await ledgerEvent({
            type:        wt.type ?? "wnusd_mint",
            label,
            content:     `WNUSD_TX:${wt.id}:${wt.wnusd_delta}WNUSD:${wt.sats_delta}sats:${wt.username ?? wt.user_id}`,
            fromAddress: wt.username ?? wt.user_id,
            metadata:    { wnusdTxId: wt.id, type: wt.type, satsDelta: wt.sats_delta, wnusdDelta: wt.wnusd_delta, nxtFee: wt.nxt_fee, colRatio: wt.col_ratio_pct, createdAt: wt.created_at },
          });
          created++;
        } catch (e: any) { failed++; errors.push(`WNUSD:${wt.id}: ${e.message}`); }
      }

      console.log(`[RECONCILE] scanned=${scanned} created=${created} skipped=${skipped} failed=${failed}`);
      res.json({ ok: true, scanned, created, skipped, failed, errors: errors.slice(0, 10) });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Legacy compat: PUT /api/admin/wnsp-io-address
  app.put("/api/admin/wnsp-io-address", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress } = req.body;
      if (!btcAddress) return res.status(400).json({ error: "btcAddress required" });
      const addr = btcAddress.trim();
      if (!/^(bc1[a-zA-Z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(addr))
        return res.status(400).json({ error: "Invalid Bitcoin address" });
      const { addWatchedWallet } = await import("./wnsp-io-liquidity");
      await addWatchedWallet(addr, "wnsp.io UniSat");
      res.json({ ok: true, wnspIoAddress: addr, message: "Address added to watcher" });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Legacy compat: GET /api/admin/wnsp-io-status
  app.get("/api/admin/wnsp-io-status", authenticate, async (req: Request, res: Response) => {
    try {
      const { getWatchedWallets, getTotalFed } = await import("./wnsp-io-liquidity");
      const wallets = getWatchedWallets();
      const first   = wallets[0];
      res.json({
        ok: true,
        address: first?.address ?? null,
        snapshot: first?.snapshot ?? null,
        sessionSatsFed: getTotalFed(),
        wallets,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Legacy compat: GET /api/admin/wnsp-io-history
  app.get("/api/admin/wnsp-io-history", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const rows = await db.execute(S`
        SELECT address, txid, sats_received, credited_at, note
        FROM watched_btc_feeds
        ORDER BY credited_at DESC LIMIT 50
      `).catch(async () => {
        const r2 = await db.execute(S`
          SELECT txid, sats_received, credited_at, note
          FROM wnsp_io_liquidity_feeds
          ORDER BY credited_at DESC LIMIT 50
        `).catch(() => ({ rows: [] }));
        return r2;
      });
      res.json({ ok: true, feeds: rows.rows });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/lightning/address-book — list saved BTC addresses for logged-in user
  app.get("/api/lightning/address-book", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcAddressBook } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const entries = await db.select().from(btcAddressBook).where(eq(btcAddressBook.userId, req.user!.id)).orderBy(desc(btcAddressBook.isAdmin), desc(btcAddressBook.createdAt));
      res.json({ ok: true, entries });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/lightning/address-book — add a new saved address (BTC on-chain or Lightning Address)
  app.post("/api/lightning/address-book", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress, label = "Wallet" } = req.body;
      if (!btcAddress) return res.status(400).json({ error: "address required" });
      const addr = btcAddress.trim();
      const isBtc = /^(bc1[a-z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(addr);
      const isLnAddr = /^[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(addr);
      if (!isBtc && !isLnAddr)
        return res.status(400).json({ error: "Enter a valid Bitcoin address (bc1…) or Lightning Address (you@domain.com)" });
      const { db } = await import("./db");
      const { btcAddressBook } = await import("@shared/schema");
      const [entry] = await db.insert(btcAddressBook).values({ userId: req.user!.id, label, btcAddress: addr }).returning();
      res.json({ ok: true, entry });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/lightning/address-book/:id — remove a saved address
  app.delete("/api/lightning/address-book/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { btcAddressBook } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      await db.delete(btcAddressBook).where(and(eq(btcAddressBook.id, parseInt(req.params.id)), eq(btcAddressBook.userId, req.user!.id)));
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/lightning/send — P2P sats transfer to another NexusOS user by username
  app.post("/api/lightning/send", authenticate, async (req: Request, res: Response) => {
    try {
      const { recipientUsername, amountSats, memo } = req.body;
      if (!recipientUsername) return res.status(400).json({ error: "recipientUsername required" });
      if (!amountSats || amountSats < 1) return res.status(400).json({ error: "Minimum 1 sat" });
      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions, users: usersTable } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      if (!Number.isSafeInteger(amountSats) || amountSats < 1 || amountSats > 10_000_000_000)
        return res.status(400).json({ error: "Invalid sats amount" });
      const [recipient] = await db.select().from(usersTable).where(eq(usersTable.username, recipientUsername));
      if (!recipient) return res.status(404).json({ error: `User '${recipientUsername}' not found` });
      if (recipient.id === req.user!.id) return res.status(400).json({ error: "Cannot send to yourself" });
      const senderWallet = await ensureLnWallet(req.user!.id);
      if (senderWallet.satsBalance < amountSats) return res.status(400).json({ error: `Insufficient sats (have ${senderWallet.satsBalance})` });
      await ensureLnWallet(recipient.id);
      const { sql, and, gte } = await import("drizzle-orm");
      await db.transaction(async tx => {
      await tx.execute(sql`SELECT user_id FROM lightning_wallets WHERE user_id IN (${req.user!.id},${recipient.id}) ORDER BY user_id FOR UPDATE`);
      const debit = await tx.update(lightningWallets).set({ satsBalance: sql`${lightningWallets.satsBalance} - ${amountSats}`, updatedAt: new Date() })
        .where(and(eq(lightningWallets.userId,req.user!.id),gte(lightningWallets.satsBalance,amountSats))).returning({id:lightningWallets.id});
      if (!debit.length) throw new Error("Insufficient available sats");
      await tx.update(lightningWallets).set({ satsBalance: sql`${lightningWallets.satsBalance} + ${amountSats}`, updatedAt: new Date() }).where(eq(lightningWallets.userId, recipient.id));
      const txMemo = memo || `P2P: ${req.user!.username} → ${recipientUsername}`;
      await tx.insert(lightningTransactions).values({ userId: req.user!.id, type: "send_p2p", amountSats, memo: txMemo, status: "completed", completedAt: new Date(), spectralSig: wnspSignTx(req.user!, `p2p_send::${amountSats}::${recipient.id}::${Date.now()}`) });
      await tx.insert(lightningTransactions).values({ userId: recipient.id, type: "receive_p2p", amountSats, memo: txMemo, status: "completed", completedAt: new Date(), spectralSig: wnspSignTx(recipient, `p2p_recv::${amountSats}::${req.user!.id}::${Date.now()}`) });
      });
      await logAction(req, "lightning_p2p_send", "lightning", req.user!.id, { recipientUsername, amountSats });
      afterWalletCommit(() => ledgerEvent({
        type:        "lightning_p2p",
        label:       `LN P2P: ${amountSats} sats → ${recipientUsername}`,
        content:     `LN_P2P:${req.user!.username}→${recipientUsername}:${amountSats}sats:${memo ?? "p2p"}`,
        fromAddress: (req.user as any).walletAddress ?? req.user!.username,
        metadata:    { amountSats, from: req.user!.username, to: recipientUsername, memo: memo ?? null },
      }));
      res.json({ ok: true, amountSats, to: recipientUsername });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/stake — stake sats for NXT yield (atomic)
  app.post("/api/lightning/stake", authenticate, async (req: Request, res: Response) => {
    try {
      const { amountSats, lockDays } = req.body;
      if (!amountSats || amountSats < 1000) return res.status(400).json({ error: "Minimum stake: 1,000 sats" });
      if (![7, 14, 30, 90, 180, 365].includes(lockDays)) return res.status(400).json({ error: "lockDays must be 7, 14, 30, 90, 180, or 365" });
      const RATES: Record<number, string> = { 7: "5.00", 14: "12.00", 30: "28.00", 90: "90.00", 180: "200.00", 365: "420.00" };
      const { db } = await import("./db");
      const { lightningWallets, satsStakes } = await import("@shared/schema");
      const { eq, and, gte, sql: drizzleSql } = await import("drizzle-orm");
      const wallet = await ensureLnWallet(req.user!.id);
      if (wallet.satsBalance < amountSats) return res.status(400).json({ error: "Insufficient sats" });
      const nxtYield = ((amountSats / 1000) * (parseFloat(RATES[lockDays]) / 100)).toFixed(8);
      const maturesAt = new Date(Date.now() + lockDays * 86_400_000);

      // ── Atomic: deduct sats and create stake record together ──
      let stake: any;
      await db.transaction(async (tx) => {
        if (!Number.isSafeInteger(amountSats) || amountSats < 1000 || amountSats > 10_000_000_000) throw new Error("Invalid stake amount");
        const debited = await tx.update(lightningWallets)
          .set({ satsBalance: drizzleSql`${lightningWallets.satsBalance} - ${amountSats}`, updatedAt: new Date() })
          .where(and(eq(lightningWallets.userId, req.user!.id),gte(lightningWallets.satsBalance,amountSats))).returning({id:lightningWallets.id});
        if (!debited.length) throw new Error("Insufficient available sats");
        [stake] = await tx.insert(satsStakes).values({
          userId: req.user!.id, amountSats, lockDays,
          yieldRatePercent: RATES[lockDays], maturesAt, nxtYield, status: "active",
        }).returning();
      });

      // ── Auto-mint WNUSD backed by the staked sats ──────────────────────────
      try {
        const { randomUUID } = await import("crypto");
        let btcUsd = 66_000;
        try {
          const pr = await fetch("https://mempool.space/api/v1/prices", { signal: AbortSignal.timeout(3000) });
          if (pr.ok) { const pd = await pr.json() as any; btcUsd = pd.USD ?? btcUsd; }
        } catch { /* use fallback */ }
        const satUsd   = btcUsd / 100_000_000;
        const wnusdAmt = parseFloat(((amountSats * satUsd) / 1.5).toFixed(8));
        const colPct   = 150;
        const posId    = randomUUID();
        const { wnusdPositions, wnusdTransactions } = await import("@shared/schema");
        await db.transaction(async (tx) => {
          await tx.insert(wnusdPositions).values({
            id: posId, userId: req.user!.id,
            collateralSats: BigInt(amountSats),
            nxtFeeSent: "0", wnusdMinted: String(wnusdAmt),
            status: "active", colRatioPct: String(colPct),
            btcUsdAtMint: String(btcUsd), stakeId: stake.id,
          } as any);
          await tx.insert(wnusdTransactions).values({
            id: randomUUID(), userId: req.user!.id, positionId: posId,
            type: "auto_mint", satsDelta: BigInt(amountSats),
            wnusdDelta: String(wnusdAmt), nxtFee: "0",
            colRatioPct: String(colPct), btcUsdAtTime: String(btcUsd),
          } as any);
        });
      } catch (wnusdErr: any) {
        console.warn("[STAKE] WNUSD auto-mint skipped:", wnusdErr.message);
      }

      await logAction(req, "sats_stake", "lightning", req.user!.id, { amountSats, lockDays, nxtYield });
      afterWalletCommit(() => ledgerEvent({
        type:        "sats_stake",
        label:       `Sats Stake: ${amountSats} sats × ${lockDays}d`,
        content:     `SATS_STAKE:${stake.id}:${amountSats}sats:${lockDays}days:${req.user!.username}`,
        fromAddress: (req.user as any).walletAddress ?? req.user!.username,
        metadata:    { stakeId: stake.id, amountSats, lockDays, nxtYield },
      }));
      res.json({ ok: true, stake });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/lightning/stakes — get user's staking positions (with linked WNUSD amount)
  app.get("/api/lightning/stakes", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { satsStakes, wnusdPositions } = await import("@shared/schema");
      const { eq, desc, and } = await import("drizzle-orm");
      const stakes = await db.select().from(satsStakes).where(eq(satsStakes.userId, req.user!.id)).orderBy(desc(satsStakes.stakedAt));
      const now = new Date();
      // Attach linked WNUSD position amount to each stake
      const enriched = await Promise.all(stakes.map(async (s) => {
        let wnusdMinted = "0";
        try {
          const [pos] = await db.select({ wnusdMinted: wnusdPositions.wnusdMinted })
            .from(wnusdPositions)
            .where(and(eq((wnusdPositions as any).stakeId, s.id), eq(wnusdPositions.status, "active")))
            .limit(1);
          if (pos) wnusdMinted = pos.wnusdMinted;
        } catch { /* non-fatal */ }
        return { ...s, isMatured: s.status === "active" && s.maturesAt <= now, wnusdMinted };
      }));
      res.json({ stakes: enriched });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/unstake/:id — withdraw a staking position (mature = full yield; early = penalty)
  app.post("/api/lightning/unstake/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const stakeId = Number(req.params.id);
      if (!Number.isSafeInteger(stakeId) || stakeId <= 0) return res.status(400).json({ error: "Invalid stake ID" });
      const { db } = await import("./db");
      const { satsStakes, lightningWallets, wallets, transactions, lightningTransactions, wnusdPositions, wnusdTransactions } = await import("@shared/schema");
      const { eq, and, sql } = await import("drizzle-orm");
      const { randomUUID } = await import("crypto");
      // Obtain the display price before locking the stake; failure to fetch it must not
      // leave a partially completed withdrawal.
      let btcUsd = 66_000;
      try {
        const pr = await fetch("https://mempool.space/api/v1/prices", { signal: AbortSignal.timeout(3000) });
        if (pr.ok) { const pd = await pr.json() as any; btcUsd = pd.USD ?? btcUsd; }
      } catch { /* display-only fallback */ }

      const result = await db.transaction(async (tx) => {
        // Serialise claims for the same stake so concurrent requests cannot pay twice.
        const [stake] = await tx.select().from(satsStakes)
          .where(and(eq(satsStakes.id, stakeId), eq(satsStakes.userId, req.user!.id))).for("update");
        if (!stake) return { error: "Stake not found", status: 404 } as const;
        if (stake.status !== "active") return { error: `Stake already ${stake.status}`, status: 400 } as const;

        const now = new Date();
        const isEarly = stake.maturesAt > now;
        const remainMs = isEarly ? stake.maturesAt.getTime() - now.getTime() : 0;
        const penaltyFraction = isEarly ? remainMs / (stake.lockDays * 86_400_000) : 0;
        const fullYield = parseFloat(stake.nxtYield ?? "0");
        const penaltyNxt = parseFloat((fullYield * penaltyFraction).toFixed(8));
        const userNxt = parseFloat((fullYield - penaltyNxt).toFixed(8));
        const daysRemaining = Math.ceil(remainMs / 86_400_000);

        const [lnWallet] = await tx.update(lightningWallets)
          .set({ satsBalance: sql`${lightningWallets.satsBalance} + ${stake.amountSats}`, updatedAt: now })
          .where(eq(lightningWallets.userId, req.user!.id)).returning({ id: lightningWallets.id });
        if (!lnWallet) throw new Error("Lightning wallet not found; withdrawal rolled back");

        await tx.insert(lightningTransactions).values({
          userId: req.user!.id, type: "unstake", amountSats: stake.amountSats,
          nxtAmount: userNxt.toFixed(8), status: "completed",
          memo: `Return of principal from stake #${stakeId}`, completedAt: now,
        });

        if (userNxt > 0) {
          const [nxtWallet] = await tx.update(wallets)
            .set({ balance: sql`${wallets.balance} + ${userNxt.toFixed(8)}`, updatedAt: now })
            .where(eq(wallets.userId, req.user!.id)).returning({ id: wallets.id });
          if (!nxtWallet) throw new Error("NXT wallet not found; withdrawal rolled back");
          await tx.insert(transactions).values({
            toWalletId: nxtWallet.id, amount: userNxt.toFixed(8), fee: "0",
            type: "staking_reward", status: "confirmed", confirmedAt: now,
            metadata: { stakeId, source: "sats_staking", isEarly, penaltyNxt: penaltyNxt.toFixed(8) },
          });
        }

        if (isEarly && penaltyNxt > 0) {
          const ordinalUnits = Math.round(penaltyNxt * 1e8);
          await tx.execute(sql`
            INSERT INTO orbital_treasury
              (id, source_record_id, source_label, source_wavelength_nm, source_frequency_hz,
               source_psi_channel, source_band, ordinal_nxt_units, operation_type, deposited_by, memo)
            VALUES
              (${randomUUID()}, ${String(stakeId)}, ${'early_exit_penalty'},
               ${580.0}, ${5.17e14}, ${'Ψ(0,0,H)'}, ${'USER'},
               ${ordinalUnits}, ${'EARLY_EXIT_PENALTY'}, ${req.user!.username},
               ${'Early exit penalty: ' + penaltyNxt.toFixed(8) + ' NXT · ' + daysRemaining + ' days remaining on stake #' + stakeId})
          `);
        }

        const [pos] = await tx.select().from(wnusdPositions)
          .where(and(eq(wnusdPositions.stakeId, stakeId), eq(wnusdPositions.status, "active")));
        if (pos) {
          await tx.update(wnusdPositions).set({ status: "redeemed", updatedAt: now })
            .where(eq(wnusdPositions.id, pos.id));
          await tx.insert(wnusdTransactions).values({
            id: randomUUID(), userId: req.user!.id, positionId: pos.id,
            type: "auto_redeem", satsDelta: -Number(pos.collateralSats),
            wnusdDelta: String(-parseFloat(pos.wnusdMinted)), nxtFee: "0",
            colRatioPct: pos.colRatioPct, btcUsdAtTime: String(btcUsd),
          });
        }

        await tx.update(satsStakes).set({ status: "claimed", claimedAt: now })
          .where(eq(satsStakes.id, stakeId));
        return { ok: true, amountSats: stake.amountSats, nxtYield: userNxt.toFixed(8), isEarly, penaltyNxt, daysRemaining };
      });
      if ("error" in result) return res.status(result.status!).json({ error: result.error });
      try {
        await logAction(req, "sats_unstake", "lightning", req.user!.id, { stakeId, ...result });
      } catch (logErr) { console.warn("[UNSTAKE] Audit log failed after payout:", logErr); }
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/extend/:id — re-lock a stake for a further period
  app.post("/api/lightning/extend/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const stakeId = parseInt(req.params.id);
      const { lockDays } = req.body;
      if (![7, 14, 30, 90, 180, 365].includes(lockDays)) return res.status(400).json({ error: "lockDays must be 7, 14, 30, 90, 180, or 365" });
      const RATES: Record<number, string> = { 7: "5.00", 14: "12.00", 30: "28.00", 90: "90.00", 180: "200.00", 365: "420.00" };
      const { db } = await import("./db");
      const { satsStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const [stake] = await db.select().from(satsStakes).where(and(eq(satsStakes.id, stakeId), eq(satsStakes.userId, req.user!.id)));
      if (!stake) return res.status(404).json({ error: "Stake not found" });
      if (stake.status !== "active") return res.status(400).json({ error: `Stake already ${stake.status}` });

      // Additional yield earned on the extended period (stacks on top of existing)
      const extraYield = ((stake.amountSats / 1000) * (parseFloat(RATES[lockDays]) / 100));
      const newTotalYield = (parseFloat(stake.nxtYield ?? "0") + extraYield).toFixed(8);
      const newMaturesAt = new Date(Date.now() + lockDays * 86_400_000);

      await db.update(satsStakes).set({
        lockDays,
        maturesAt: newMaturesAt,
        nxtYield: newTotalYield,
        yieldRatePercent: RATES[lockDays],
      }).where(eq(satsStakes.id, stakeId));

      // Keep WNUSD position active (collateral stays locked — that's the point)
      await logAction(req, "sats_stake_extend", "lightning", req.user!.id, { stakeId, lockDays, extraYield, newTotalYield });
      res.json({ ok: true, stakeId, lockDays, newMaturesAt, newTotalYield, extraYield: extraYield.toFixed(8) });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/lightning/tip — tip a content creator / streamer with sats
  app.post("/api/lightning/tip", authenticate, async (req: Request, res: Response) => {
    try {
      const { recipientUserId: rawId, recipientUsername, amountSats, memo } = req.body;
      if (!rawId && !recipientUsername) return res.status(400).json({ error: "recipientUserId or recipientUsername required" });
      if (!amountSats || amountSats < 1) return res.status(400).json({ error: "Minimum 1 sat" });
      const { db } = await import("./db");
      const { lightningWallets, lightningTransactions, users: usersTable } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      let recipientUserId = rawId;
      if (!Number.isSafeInteger(amountSats) || amountSats < 1 || amountSats > 10_000_000_000)
        return res.status(400).json({ error: "Invalid sats amount" });
      if (!recipientUserId && recipientUsername) {
        const [u] = await db.select().from(usersTable).where(eq(usersTable.username, recipientUsername));
        if (!u) return res.status(404).json({ error: `User '${recipientUsername}' not found` });
        recipientUserId = u.id;
      }
      if (recipientUserId === req.user!.id) return res.status(400).json({ error: "Cannot tip yourself" });
      const senderWallet = await ensureLnWallet(req.user!.id);
      if (senderWallet.satsBalance < amountSats) return res.status(400).json({ error: "Insufficient sats" });
      await ensureLnWallet(recipientUserId);
      const { sql, and, gte } = await import("drizzle-orm");
      const txMemo = memo || `Tip from ${req.user!.username}`;
      await db.transaction(async tx => {
      await tx.execute(sql`SELECT user_id FROM lightning_wallets WHERE user_id IN (${req.user!.id},${recipientUserId}) ORDER BY user_id FOR UPDATE`);
      const debit = await tx.update(lightningWallets).set({ satsBalance: sql`${lightningWallets.satsBalance} - ${amountSats}`, updatedAt: new Date() })
        .where(and(eq(lightningWallets.userId,req.user!.id),gte(lightningWallets.satsBalance,amountSats))).returning({id:lightningWallets.id});
      if (!debit.length) throw new Error("Insufficient available sats");
      await tx.update(lightningWallets).set({ satsBalance: sql`${lightningWallets.satsBalance} + ${amountSats}`, updatedAt: new Date() }).where(eq(lightningWallets.userId, recipientUserId));
      await tx.insert(lightningTransactions).values({ userId: req.user!.id, type: "tip_sent", amountSats, memo: txMemo, status: "completed", completedAt: new Date(), spectralSig: wnspSignTx(req.user!, `tip_sent::${amountSats}::${recipientUserId}::${Date.now()}`) });
      await tx.insert(lightningTransactions).values({ userId: recipientUserId, type: "tip_received", amountSats, memo: txMemo, status: "completed", completedAt: new Date(), spectralSig: wnspSignTx(req.user!, `tip_recv::${amountSats}::${recipientUserId}::${Date.now()}`) });
      });
      await logAction(req, "sats_tip", "lightning", req.user!.id, { recipientUserId, amountSats });
      res.json({ ok: true, amountSats, memo: txMemo, requestId: req.get("Idempotency-Key") ?? req.body.requestId });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── End Lightning ─────────────────────────────────────────────────────────

  // ── NXWV ↔ NXT Rune Swap ─────────────────────────────────────────────────
  const RUNE_SWAP_RATE   = 1;     // 1 NEXUS•WAVELENGTH = 1 NXT (1:1)
  const RUNE_SWAP_MIN    = 100;   // min 100 NXWV per swap
  const RUNE_SWAP_MAX    = 100_000; // max 100k NXWV per swap
  const SERVICE_WALLET_BTC = "bc1pwp8a08guyncsq89yl3k4w9fwfa9efuv8penfw9aprxvlg6qr5u3qce6p6m";

  // Rate endpoint
  app.get("/api/rune-swap/rate", async (_req: Request, res: Response) => {
    res.json({
      rate: RUNE_SWAP_RATE,
      minRune: RUNE_SWAP_MIN,
      maxRune: RUNE_SWAP_MAX,
      serviceWallet: SERVICE_WALLET_BTC,
      description: "1 NEXUS•WAVELENGTH ↔ 1 NXT (1:1 physics parity)",
    });
  });

  // POST /api/rune-swap/nxt-to-rune — user sends NXT, receives NXWV Rune on BTC
  app.post("/api/rune-swap/nxt-to-rune", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { runeAmount, btcAddress } = req.body;

      const runes = parseInt(String(runeAmount));
      if (isNaN(runes) || runes < RUNE_SWAP_MIN)
        return res.status(400).json({ error: `Minimum swap is ${RUNE_SWAP_MIN} NEXUS•WAVELENGTH` });
      if (runes > RUNE_SWAP_MAX)
        return res.status(400).json({ error: `Maximum swap is ${RUNE_SWAP_MAX} NEXUS•WAVELENGTH per transaction` });
      if (!btcAddress || !isValidMainnetBtcAddress(String(btcAddress)))
        return res.status(400).json({ error: "Valid Bitcoin address required for Rune delivery" });

      const nxtNeeded = runes * RUNE_SWAP_RATE;

      // Check NXT balance
      const wallet = await storage.getWallet(user.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const bal = parseFloat(wallet.balance);
      if (bal < nxtNeeded)
        return res.status(402).json({ error: `Insufficient balance. Have ${bal.toFixed(2)} NXT, need ${nxtNeeded} NXT` });

      // Deduct NXT → redirect to the public reserve (NXT never burned; never the founder-held wallet)
      const newBal = (bal - nxtNeeded).toFixed(8);
      await storage.updateWalletBalance(wallet.id, newBal);

      // Closed route; if ever reopened, its NXT goes to the public reserve.
      const treasuryWallet = await storage.getWalletByAddress(PUBLIC_RESERVE_ADDRESS);
      if (treasuryWallet) {
        const tBal = parseFloat(treasuryWallet.balance);
        await storage.updateWalletBalance(treasuryWallet.id, (tBal + nxtNeeded).toFixed(8));
        await storage.createTransaction({
          fromWalletId: wallet.id,
          toWalletId:   treasuryWallet.id,
          amount:       nxtNeeded.toFixed(8),
          fee:          "0.00000000",
          type:         "treasury_deposit",
          metadata:     { reason: "nxt_to_rune_swap", btcAddress, runeAmount: runes, note: "NXT → public reserve; NEXUS•WAVELENGTH queued for BTC delivery" },
        } as any);
      }

      // Record swap
      const { db } = await import("./db");
      const { runeSwaps } = await import("@shared/schema");
      const [row] = await db.insert(runeSwaps).values({
        userId:     user.id,
        username:   user.username,
        direction:  "nxt_to_rune",
        nxtAmount:  nxtNeeded.toFixed(8),
        runeAmount: runes,
        btcAddress,
        status:     "queued",
        rate:       String(RUNE_SWAP_RATE),
        note:       `${nxtNeeded} NXT → public reserve; ${runes} NEXUS•WAVELENGTH queued to ${btcAddress}`,
      }).returning();

      // Telegram alert to admin
      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `💜 <b>Rune Swap Request — NXT→NXWV</b>\n\n` +
          `User: ${user.username}\n` +
          `Amount: <b>${runes} NEXUS•WAVELENGTH</b>\n` +
          `NXT paid: ${nxtNeeded} (→ public reserve)\n` +
          `Deliver to: <code>${btcAddress}</code>\n` +
          `Swap ID: #${row.id}\n\n` +
          `Action: Send ${runes} NEXUS•WAVELENGTH from service wallet to above address on Unisat.`
        );
      } catch { /* non-fatal */ }

      res.json({
        ok: true,
        swapId:     row.id,
        direction:  "nxt_to_rune",
        nxtToTreasury: nxtNeeded.toFixed(8),
        runeAmount: runes,
        btcAddress,
        newBalance: newBal,
        message:    `Swap queued! ${runes} NEXUS•WAVELENGTH will be sent to ${btcAddress.slice(0, 14)}… from service wallet. ${nxtNeeded} NXT redirected to the public reserve.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/pipeline/step2 — NXT → Sats with 1% pipeline fee to Orbital Treasury
  // Pipeline step 2 of 3: converts NXT to sats so user can wrap NXWV in step 3
  app.post("/api/pipeline/step2", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { nxwvGoal } = req.body;

      const goal = parseInt(String(nxwvGoal));
      if (isNaN(goal) || goal < 1_000_000)
        return res.status(400).json({ error: "Minimum pipeline goal is 1,000,000 NXWV (= 1 sat)" });
      if (goal > 21_000_000_000_000)
        return res.status(400).json({ error: "Maximum pipeline goal is 21,000,000,000,000 NXWV per run" });

      // 1 sat = 1,000,000 NXWV → total 21T supply = 21M sats market cap
      const NXWV_PER_SAT  = 1_000_000;
      const SATS_PER_NXT  = 1000;
      const PIPELINE_FEE  = 0.01; // 1% — goes to Orbital Treasury

      const satsToCredit = Math.ceil(goal / NXWV_PER_SAT);      // sats user gets
      const nxtBase      = satsToCredit / SATS_PER_NXT;          // NXT that converts to sats
      const nxtFee       = parseFloat((nxtBase * PIPELINE_FEE).toFixed(8)); // 1% fee
      const nxtTotal     = parseFloat((nxtBase + nxtFee).toFixed(8));        // total deducted

      // Check NXT balance
      const wallet = await storage.getWallet(user.id);
      if (!wallet) return res.status(404).json({ error: "NXT wallet not found" });
      const nxtBal = parseFloat(wallet.balance);
      if (nxtBal < nxtTotal)
        return res.status(402).json({
          error: `Insufficient NXT balance. Have ${nxtBal.toFixed(4)} NXT, need ${nxtTotal.toFixed(4)} NXT`,
          have: nxtBal, need: nxtTotal,
        });

      // Deduct total NXT from user wallet
      const { db: pipelineDb } = await import("./db");
      const newNxtBal = (await changeLegacyNxt(pipelineDb, user.id, -nxtTotal)).balance;

      // Route 1% fee → public reserve (NXT indestructible: never burned; never the founder-held wallet)
      // Closed route; founder decision 1 Dec 2026 applies if it is ever reopened.
      const treasury = await storage.getWalletByAddress(PUBLIC_RESERVE_ADDRESS);
      if (treasury) {
        await changeLegacyNxt(pipelineDb, treasury.userId, nxtFee);
        await storage.createTransaction({
          fromWalletId: wallet.id,
          toWalletId:   treasury.id,
          amount:       nxtFee.toFixed(8),
          fee:          "0.00000000",
          type:         "treasury_deposit",
          metadata:     {
            reason: "pipeline_step2_fee",
            goal,
            nxtBase: nxtBase.toFixed(8),
            nxtFee: nxtFee.toFixed(8),
            satsToCredit,
            note: "1% pipeline fee → public reserve; NXT never burned",
          },
        } as any);
      } else { throw new Error("Public reserve wallet missing; pipeline rolled back"); }

      // Credit sats to Lightning wallet
      const { sql: sqlTag } = await import("drizzle-orm");
      const { db } = await import("./db");

      await db.execute(sqlTag`
        INSERT INTO lightning_wallets (user_id, sats_balance, updated_at)
        VALUES (${user.id}, 0, NOW())
        ON CONFLICT (user_id) DO NOTHING
      `);

      const lwResult = await db.execute(sqlTag`
        UPDATE lightning_wallets
        SET sats_balance = sats_balance + ${String(satsToCredit)},
            updated_at   = NOW()
        WHERE user_id = ${user.id}
        RETURNING sats_balance
      `);

      const lw = (lwResult as any).rows?.[0] ?? (lwResult as any)?.[0];
      const newSatsBal = Number(lw?.sats_balance ?? satsToCredit);

      // Telegram alert
      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `⚡ <b>Pipeline Step 2 — NXT→Sats</b>\n\n` +
          `User: ${user.username}\n` +
          `Goal: <b>${goal.toLocaleString()} NXWV</b>\n` +
          `NXT deducted: ${nxtTotal.toFixed(4)} (${nxtBase.toFixed(4)} base + ${nxtFee.toFixed(4)} fee)\n` +
          `Sats credited: <b>${satsToCredit.toLocaleString()} sats</b>\n` +
          `New NXT bal: ${newNxtBal}\n` +
          `New sats bal: ${newSatsBal.toLocaleString()}\n\n` +
          `Next: user wraps sats → NXWV in step 3.`
        );
      } catch { /* non-fatal */ }

      res.json({
        ok:           true,
        step:         2,
        goal,
        nxtDeducted:  nxtTotal.toFixed(8),
        nxtBase:      nxtBase.toFixed(8),
        nxtFee:       nxtFee.toFixed(8),
        satsCredited: satsToCredit,
        newNxtBal,
        newSatsBal,
        message: `Step 2 complete — ${satsToCredit.toLocaleString()} sats credited. Run step 3 to wrap ${goal.toLocaleString()} NXWV to Bitcoin.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune-swap/rune-to-nxt — user registers their BTC TX; sentinel auto-credits on detection
  app.post("/api/rune-swap/rune-to-nxt", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { runeAmount, btcTxid, btcAddress } = req.body;

      const runes = parseInt(String(runeAmount));
      if (isNaN(runes) || runes < RUNE_SWAP_MIN)
        return res.status(400).json({ error: `Minimum swap is ${RUNE_SWAP_MIN} NEXUS•WAVELENGTH` });
      if (!btcTxid || String(btcTxid).length < 30)
        return res.status(400).json({ error: "Valid Bitcoin transaction ID required" });
      if (btcAddress && !isValidMainnetBtcAddress(String(btcAddress)))
        return res.status(400).json({ error: "That Bitcoin address doesn't look valid — check for typos." });

      const nxtOut = runes * RUNE_SWAP_RATE;

      // Credit NXT immediately on declaration (sentinel will confirm independently)
      const wallet = await storage.getWallet(user.id);
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const bal = parseFloat(wallet.balance);
      const newBal = (bal + nxtOut).toFixed(8);
      await storage.updateWalletBalance(wallet.id, newBal);
      await storage.createTransaction({
        fromWalletId: wallet.id, // self-credit from bridge
        toWalletId:   wallet.id,
        amount:       nxtOut.toFixed(8),
        fee:          "0.00000000",
        type:         "rune_bridge_credit",
        metadata:     { reason: "rune_to_nxt_swap", btcTxid, runeAmount: runes },
      } as any);

      const { db } = await import("./db");
      const { runeSwaps } = await import("@shared/schema");
      const [row] = await db.insert(runeSwaps).values({
        userId:     user.id,
        username:   user.username,
        direction:  "rune_to_nxt",
        nxtAmount:  nxtOut.toFixed(8),
        runeAmount: runes,
        btcAddress: btcAddress ?? null,
        btcTxid,
        status:     "credited",
        rate:       String(RUNE_SWAP_RATE),
        note:       `${runes} NEXUS•WAVELENGTH sent to service wallet; ${nxtOut} NXT credited`,
        completedAt: new Date(),
      }).returning();

      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `💜 <b>Rune Bridge — NXWV→NXT</b>\n\n` +
          `User: ${user.username}\n` +
          `Runes: <b>${runes} NEXUS•WAVELENGTH</b>\n` +
          `NXT credited: ${nxtOut}\n` +
          `BTC Txid: <code>${btcTxid}</code>\n\n` +
          `<a href="https://mempool.space/tx/${btcTxid}">Verify on mempool.space</a>`
        );
      } catch { /* non-fatal */ }

      // ── Nostr broadcast for bridge activity ──────────────────────────────
      try {
        const { publishToNostr } = await import("./nostr-service");
        const bridgeNote = [
          `💜 NEXUS•WAVELENGTH → NXT bridge active!`,
          ``,
          `Someone just bridged ${runes.toLocaleString()} NEXUS•WAVELENGTH Runes from Bitcoin into ${nxtOut.toLocaleString()} NXT on NexusOS.`,
          ``,
          `🔗 BTC Txid: ${btcTxid}`,
          `⚡ Rate: 1 NXWV = 1 NXT · Physics parity`,
          ``,
          `Mint NEXUS•WAVELENGTH on Bitcoin 👇`,
          `https://unisat.io/runes/detail/NEXUS%E2%80%A2WAVELENGTH`,
          ``,
          `Bridge yours at wnsp.io/rune-swap`,
          ``,
          `#Bitcoin #Runes #NEXUSWAVELENGTH #WNSP #NexusOS`,
        ].join("\n");
        await publishToNostr({
          content:  bridgeNote,
          hashtags: ["Bitcoin", "Runes", "NEXUSWAVELENGTH", "WNSP", "NexusOS"],
        });
      } catch { /* non-fatal */ }
      // ─────────────────────────────────────────────────────────────────────

      res.json({
        ok: true,
        swapId:    row.id,
        direction: "rune_to_nxt",
        runeAmount: runes,
        nxtCredited: nxtOut.toFixed(8),
        newBalance:  newBal,
        message:    `${nxtOut} NXT credited to your wallet! Send ${runes} NEXUS•WAVELENGTH to the service wallet on Bitcoin if not already sent.`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune-swap/rune-to-sats — wrap NXWV UTXO, credit sats balance
  app.post("/api/rune-swap/rune-to-sats", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { runeAmount, btcTxid, btcAddress } = req.body;

      // 1 sat = 1,000,000 NXWV → total 21T supply = 21M sats market cap
      const NXWV_PER_SAT = 1_000_000;

      const runes = parseInt(String(runeAmount));
      if (isNaN(runes) || runes < 1_000_000)
        return res.status(400).json({ error: "Minimum 1,000,000 NEXUS•WAVELENGTH (= 1 sat)" });
      if (runes > 21_000_000_000_000)
        return res.status(400).json({ error: "Maximum 21,000,000,000,000 NEXUS•WAVELENGTH per swap" });
      if (!btcTxid || String(btcTxid).length < 30)
        return res.status(400).json({ error: "Valid Bitcoin transaction ID required" });
      if (btcAddress && !isValidMainnetBtcAddress(String(btcAddress)))
        return res.status(400).json({ error: "That Bitcoin address doesn't look valid — check for typos." });

      const satsToCredit = BigInt(Math.floor(runes / NXWV_PER_SAT));

      // Ensure lightning_wallet exists, then credit sats
      const { sql: sqlTag } = await import("drizzle-orm");
      const { db } = await import("./db");

      await db.execute(sqlTag`
        INSERT INTO lightning_wallets (user_id, sats_balance, updated_at)
        VALUES (${user.id}, 0, NOW())
        ON CONFLICT (user_id) DO NOTHING
      `);

      const lwResult2 = await db.execute(sqlTag`
        UPDATE lightning_wallets
        SET sats_balance = sats_balance + ${satsToCredit.toString()},
            updated_at = NOW()
        WHERE user_id = ${user.id}
        RETURNING sats_balance
      `);
      const lw2 = (lwResult2 as any).rows?.[0] ?? (lwResult2 as any)?.[0];
      const newSatsBal = lw2?.sats_balance ?? 0;

      // Record in rune_swaps table
      const { runeSwaps } = await import("@shared/schema");
      const [row] = await db.insert(runeSwaps).values({
        userId:      user.id,
        username:    user.username,
        direction:   "rune_to_sats",
        nxtAmount:   "0",
        runeAmount:  runes,
        btcAddress:  btcAddress ?? null,
        btcTxid,
        status:      "credited",
        rate:        String(RUNE_SWAP_RATE),
        note:        `${runes} NEXUS•WAVELENGTH wrapped → ${satsToCredit.toString()} sats credited`,
        completedAt: new Date(),
      }).returning();

      // Telegram alert
      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `⚡ <b>Rune Wrap — NXWV→Sats</b>\n\n` +
          `User: ${user.username}\n` +
          `Runes wrapped: <b>${runes.toLocaleString()} NEXUS•WAVELENGTH</b>\n` +
          `Sats credited: <b>${satsToCredit.toLocaleString()} sats</b>\n` +
          `Rate: 1 sat = ${NXWV_PER_SAT.toLocaleString()} NXWV\n` +
          `BTC Txid: <code>${btcTxid}</code>\n\n` +
          `<a href="https://mempool.space/tx/${btcTxid}">Verify on mempool.space</a>`
        );
      } catch { /* non-fatal */ }

      // Nostr broadcast
      try {
        const { publishToNostr } = await import("./nostr-service");
        await publishToNostr({
          content: [
            `⚡ NEXUS•WAVELENGTH Rune UTXO wrapped into sats on NexusOS!`,
            ``,
            `${runes.toLocaleString()} NXWV → ${satsToCredit.toLocaleString()} sats (1 sat = 1,000,000 NXWV)`,
            ``,
            `🔗 BTC Txid: ${btcTxid}`,
            ``,
            `Mint NEXUS•WAVELENGTH on Bitcoin 👇`,
            `https://unisat.io/runes/detail/NEXUS%E2%80%A2WAVELENGTH`,
            ``,
            `Wrap your Rune UTXOs at wnsp.io/rune-swap`,
            ``,
            `#Bitcoin #Runes #NEXUSWAVELENGTH #WNSP #NexusOS`,
          ].join("\n"),
          hashtags: ["Bitcoin", "Runes", "NEXUSWAVELENGTH", "WNSP", "NexusOS"],
        });
      } catch { /* non-fatal */ }

      res.json({
        ok: true,
        swapId:       row.id,
        direction:    "rune_to_sats",
        runeAmount:   runes,
        satsCredited: satsToCredit.toString(),
        newSatsBal:   newSatsBal.toString(),
        rate:         NXWV_PER_SAT,
        message: `${satsToCredit.toLocaleString()} sats credited to your Lightning wallet! (${runes.toLocaleString()} NXWV ÷ 1,000,000)`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune-swap/sats-to-rune — spend sats balance, queue NXWV delivery
  app.post("/api/rune-swap/sats-to-rune", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { runeAmount, btcAddress } = req.body;

      // 1 sat = 1,000,000 NXWV → total 21T supply = 21M sats market cap
      const NXWV_PER_SAT = 1_000_000;

      const runes = parseInt(String(runeAmount));
      if (isNaN(runes) || runes < 1_000_000)
        return res.status(400).json({ error: "Minimum 1,000,000 NEXUS•WAVELENGTH (= 1 sat)" });
      if (runes > 21_000_000_000_000)
        return res.status(400).json({ error: "Maximum 21,000,000,000,000 NEXUS•WAVELENGTH per swap" });
      if (!btcAddress || !isValidMainnetBtcAddress(String(btcAddress)))
        return res.status(400).json({ error: "Valid Bitcoin address required for NXWV delivery" });

      const satsCost = BigInt(Math.ceil(runes / NXWV_PER_SAT));

      const { sql: sqlTag } = await import("drizzle-orm");
      const { db } = await import("./db");

      // Ensure lightning_wallet exists
      await db.execute(sqlTag`
        INSERT INTO lightning_wallets (user_id, sats_balance, updated_at)
        VALUES (${user.id}, 0, NOW())
        ON CONFLICT (user_id) DO NOTHING
      `);

      // Check balance & deduct atomically
      const lwResult3 = await db.execute(sqlTag`
        UPDATE lightning_wallets
        SET sats_balance = sats_balance - ${satsCost.toString()},
            updated_at = NOW()
        WHERE user_id = ${user.id}
          AND sats_balance >= ${satsCost.toString()}
        RETURNING sats_balance
      `);
      const lw3 = (lwResult3 as any).rows?.[0] ?? (lwResult3 as any)?.[0];

      if (!lw3) {
        return res.status(400).json({
          error: `Insufficient sats balance. Need ${satsCost.toLocaleString()} sats for ${runes.toLocaleString()} NXWV.`
        });
      }
      const newSatsBal = lw3?.sats_balance ?? 0;

      // Record in rune_swaps table — status "queued" (manual delivery from service wallet)
      const { runeSwaps } = await import("@shared/schema");
      const [row] = await db.insert(runeSwaps).values({
        userId:      user.id,
        username:    user.username,
        direction:   "sats_to_rune",
        nxtAmount:   "0",
        runeAmount:  runes,
        btcAddress:  btcAddress,
        btcTxid:     null,
        status:      "queued",
        rate:        String(NXWV_PER_SAT),
        note:        `${satsCost.toString()} sats spent → ${runes} NEXUS•WAVELENGTH queued for delivery to ${btcAddress}`,
        completedAt: null,
      }).returning();

      // Telegram alert
      try {
        const { sendAdminAlert } = await import("./telegram-bot");
        await sendAdminAlert(
          `🟣 <b>Pipeline Swap — Sats→NXWV</b>\n\n` +
          `User: ${user.username}\n` +
          `Sats spent: <b>${satsCost.toLocaleString()} sats</b>\n` +
          `NXWV queued: <b>${runes.toLocaleString()} NEXUS•WAVELENGTH</b>\n` +
          `Rate: 1 sat = 1,000,000 NXWV\n` +
          `Deliver to: <code>${btcAddress}</code>\n` +
          `Swap ID: #${row.id}`
        );
      } catch { /* non-fatal */ }

      // Nostr broadcast
      try {
        const { publishToNostr } = await import("./nostr-service");
        await publishToNostr({
          content: [
            `🟣⚡ NexusOS Pipeline in action!`,
            ``,
            `${satsCost.toLocaleString()} sats → ${runes.toLocaleString()} NEXUS•WAVELENGTH Runes queued for Bitcoin delivery`,
            ``,
            `The Pipeline: Buy NXT → Convert to Sats → Wrap NXWV on Bitcoin`,
            `1 NXT = 1,000 sats = 1,000,000,000 NXWV`,
            ``,
            `Start your pipeline at wnsp.io/rune-swap`,
            ``,
            `#Bitcoin #Runes #NEXUSWAVELENGTH #WNSP #NexusOS`,
          ].join("\n"),
          hashtags: ["Bitcoin", "Runes", "NEXUSWAVELENGTH", "WNSP", "NexusOS"],
        });
      } catch { /* non-fatal */ }

      res.json({
        ok: true,
        swapId:      row.id,
        direction:   "sats_to_rune",
        runeAmount:  runes,
        satsCost:    satsCost.toString(),
        newSatsBal:  newSatsBal.toString(),
        rate:        NXWV_PER_SAT,
        message: `${runes.toLocaleString()} NXWV queued for delivery to ${btcAddress}! (${satsCost.toLocaleString()} sats deducted)`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/rune-swap/history
  app.get("/api/rune-swap/history", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const { db } = await import("./db");
      const { runeSwaps } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const rows = await db.select().from(runeSwaps)
        .where(eq(runeSwaps.userId, user.id))
        .orderBy(desc(runeSwaps.createdAt)).limit(30);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── End NXWV ↔ NXT Rune Swap ──────────────────────────────────────────────

  // ── Admin: NXWV Pipeline Orders ───────────────────────────────────────────

  // GET /api/admin/orders — KERNEL/admin only
  app.get("/api/admin/orders", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (user.spectralBand !== "KERNEL" && user.role !== "admin" && !user.isAdmin)
        return res.status(403).json({ error: "KERNEL band required" });
      const { db } = await import("./db");
      const { runeSwaps } = await import("@shared/schema");
      const { desc } = await import("drizzle-orm");
      const rows = await db.select().from(runeSwaps)
        .orderBy(desc(runeSwaps.createdAt)).limit(200);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // PATCH /api/admin/orders/:id — mark complete or failed, record txid
  app.patch("/api/admin/orders/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (user.spectralBand !== "KERNEL" && user.role !== "admin" && !user.isAdmin)
        return res.status(403).json({ error: "KERNEL band required" });
      const orderId = parseInt(req.params.id, 10);
      if (isNaN(orderId)) return res.status(400).json({ error: "Invalid order id" });
      const { status, btcTxid } = req.body as { status: string; btcTxid?: string };
      if (!["completed", "failed"].includes(status))
        return res.status(400).json({ error: "status must be completed or failed" });
      const { db } = await import("./db");
      const { runeSwaps } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const update: Record<string, any> = {
        status,
        completedAt: new Date(),
      };
      if (btcTxid && btcTxid.trim()) update.btcTxid = btcTxid.trim();
      const [updated] = await db.update(runeSwaps).set(update)
        .where(eq(runeSwaps.id, orderId)).returning();
      if (!updated) return res.status(404).json({ error: "Order not found" });
      res.json({ ok: true, order: updated });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── End Admin Orders ───────────────────────────────────────────────────────

  // POST /api/nostr/broadcast — fire a Nostr note immediately (any authenticated user)
  app.post("/api/nostr/broadcast", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user) return res.status(401).json({ error: "Login required" });

      const { content, hashtags } = req.body;
      if (!content || String(content).trim().length < 10)
        return res.status(400).json({ error: "Content too short" });

      const { publishToNostr } = await import("./nostr-service");
      const result = await publishToNostr({
        content: String(content).trim(),
        hashtags: Array.isArray(hashtags) ? hashtags : [],
      });

      // Convert hex event ID → note1 bech32 for direct viewer links
      const { bech32 } = await import("bech32");
      const hexBytes = Buffer.from(result.id, "hex");
      const note1    = bech32.encode("note", bech32.toWords(hexBytes));

      res.json({
        ok:      true,
        eventId: result.id,
        note1,
        relays:  result.relays,
        primal:  `https://primal.net/e/${note1}`,
        njump:   `https://njump.me/${note1}`,
        message: `Broadcast sent to ${result.relays.length} relay(s)`,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/swap/stats", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { nxtFbSwaps } = await import("@shared/schema");
      const { count, sum, eq } = await import("drizzle-orm");

      const [{ total }]       = await db.select({ total: count() }).from(nxtFbSwaps);
      const [{ nxtVolume }]   = await db.select({ nxtVolume: sum(nxtFbSwaps.nxtAmount) }).from(nxtFbSwaps);
      const [{ wnspBridged }] = await db.select({ wnspBridged: sum(nxtFbSwaps.wnspAmount) }).from(nxtFbSwaps);
      const [{ a2b }] = await db.select({ a2b: count() }).from(nxtFbSwaps).where(eq(nxtFbSwaps.direction, "nxt_to_fb"));
      const [{ b2a }] = await db.select({ b2a: count() }).from(nxtFbSwaps).where(eq(nxtFbSwaps.direction, "fb_to_nxt"));

      res.json({
        totalSwaps: total ?? 0,
        nxtVolume:  nxtVolume ?? "0",
        wnspBridged: wnspBridged ?? "0",
        nxtToFb:    a2b ?? 0,
        fbToNxt:    b2a ?? 0,
        rate:       { nxtPerWnsp: SWAP_RATE_NXT_PER_WNSP, wnspPerNxt: SWAP_WNSP_PER_NXT },
        bridgeAddress: FRACTAL_BRIDGE_ADDRESS,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── BTC BLOCK SCANNER — on-chain verification + PSBT construction ────────────

  // GET /api/btc/verify-inscription/:id — verify wnsp BRC-20 inscription on-chain
  app.get("/api/btc/verify-inscription/:id", async (req: Request, res: Response) => {
    try {
      const { verifyWnspInscription } = await import("./btc-block-scanner");
      const result = await verifyWnspInscription(decodeURIComponent(req.params.id));
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/verify-rune/:utxo — verify NEXUS•WAVELENGTH Rune UTXO on-chain
  app.get("/api/btc/verify-rune/:utxo", async (req: Request, res: Response) => {
    try {
      const { verifyRuneUtxo } = await import("./btc-block-scanner");
      const result = await verifyRuneUtxo(decodeURIComponent(req.params.utxo));
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/scan-stakes — manually trigger pending stake scan
  app.post("/api/btc/scan-stakes", authenticate, async (req: Request, res: Response) => {
    try {
      const { scanPendingStakes } = await import("./btc-block-scanner");
      const result = await scanPendingStakes();
      res.json({ ok: true, ...result });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/marketplace/psbt/:id — build unsigned PSBT for a listing purchase
  app.post("/api/marketplace/psbt/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const listingId = parseInt(req.params.id);
      const { buyerBtcAddress, buyerUtxoTxid, buyerUtxoVout } = req.body;
      if (!buyerBtcAddress) return res.status(400).json({ error: "buyerBtcAddress required" });

      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [listing] = await db.select().from(marketplaceListings)
        .where(and(eq(marketplaceListings.id, listingId), eq(marketplaceListings.status, "active")));
      if (!listing) return res.status(404).json({ error: "Listing not found" });
      if (listing.sellerId === req.user!.id) return res.status(400).json({ error: "Cannot buy your own listing" });

      const priceSats = listing.priceSats ?? Math.round(parseFloat(listing.priceNxt) * 100); // fallback: 1 NXT ≈ 100 sats
      const feeSats   = Math.round(priceSats * 0.025);

      // Fetch seller's UTXO details from the asset ID
      const { fetchUtxoDetails, constructMarketplacePsbt } = await import("./btc-block-scanner");
      const { getServiceWalletInfo } = await import("./btc-inscription-engine");
      const serviceInfo = getServiceWalletInfo();

      // Parse assetId into txid:vout
      let sellerTxid: string, sellerVout: number;
      if (listing.assetId.includes("i")) {
        // Inscription ID format: txidI0
        const sep = listing.assetId.lastIndexOf("i");
        sellerTxid = listing.assetId.slice(0, sep);
        sellerVout = parseInt(listing.assetId.slice(sep + 1)) || 0;
      } else if (listing.assetId.includes(":")) {
        [sellerTxid, sellerVout] = listing.assetId.split(":").map((s, i) => i === 0 ? s : parseInt(s)) as [string, number];
      } else {
        // Rune ID (BLOCK:TX) — no on-chain UTXO to construct PSBT from
        return res.status(400).json({
          error: "This asset type uses NXT-only settlement. Use the standard buy endpoint.",
          nxtOnly: true,
        });
      }

      const sellerUtxo = await fetchUtxoDetails(sellerTxid, sellerVout);
      if (!sellerUtxo) return res.status(400).json({ error: "Could not fetch seller UTXO from blockchain" });

      // Buyer UTXO (provided by frontend from wallet)
      let buyerUtxo = null;
      if (buyerUtxoTxid) {
        buyerUtxo = await fetchUtxoDetails(buyerUtxoTxid, buyerUtxoVout ?? 0);
      }
      if (!buyerUtxo) {
        // Return PSBT construction params for client-side assembly (buyer provides their UTXO via wallet)
        return res.json({
          ok: true,
          psbtReady: false,
          message: "Connect your Bitcoin wallet and provide a payment UTXO to complete the PSBT",
          listing: { id: listing.id, assetType: listing.assetType, assetId: listing.assetId, priceSats, feeSats },
          sellerUtxo,
        });
      }

      const psbt = await constructMarketplacePsbt({
        sellerUtxo,
        buyerUtxo,
        sellerBtcAddress: req.body.sellerBtcAddress ?? "",
        buyerBtcAddress,
        serviceWalletAddress: serviceInfo?.address ?? "",
        priceSats,
        feeSats,
      });

      res.json({ ok: true, psbtReady: true, ...psbt, priceSats, feeSats });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/track-settlement — register a txid for settlement polling (called after pushPsbt)
  app.post("/api/btc/track-settlement", authenticate, async (req: Request, res: Response) => {
    try {
      const { txid, listingId } = req.body;
      if (!txid || !listingId) return res.status(400).json({ error: "txid and listingId required" });
      const { trackSettlement } = await import("./btc-block-scanner");
      trackSettlement(txid, parseInt(listingId));
      await logAction(req, "settlement_tracked", "marketplace", req.user!.id, { txid, listingId });
      res.json({ ok: true, message: `Tracking txid ${txid.slice(0, 16)}… for listing ${listingId}` });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/broadcast — broadcast a fully-signed PSBT hex to Bitcoin network
  app.post("/api/btc/broadcast", authenticate, async (req: Request, res: Response) => {
    try {
      const { psbtHex, listingId } = req.body;
      if (!psbtHex) return res.status(400).json({ error: "psbtHex required" });

      // Finalize and extract raw tx
      const bitcoin = await import("bitcoinjs-lib");
      const psbt = bitcoin.Psbt.fromHex(psbtHex);
      psbt.finalizeAllInputs();
      const txHex = psbt.extractTransaction().toHex();

      // Broadcast — Blockstream first, mempool.space fallback
      let txid: string | null = null;
      for (const url of ["https://blockstream.info/api/tx", "https://mempool.space/api/tx"]) {
        try {
          const br = await fetch(url, {
            method: "POST", headers: { "Content-Type": "text/plain" }, body: txHex,
            signal: AbortSignal.timeout(15000),
          });
          if (br.ok) { txid = (await br.text()).trim(); break; }
        } catch { /* try next */ }
      }
      if (!txid) throw new Error("Broadcast failed on all APIs");

      await logAction(req, "psbt_broadcast", "marketplace", req.user!.id, { txid, listingId });

      // Wire into settlement poller — auto-marks listing as "sold" once 1 confirmation
      if (listingId) {
        const { trackSettlement } = await import("./btc-block-scanner");
        trackSettlement(txid, parseInt(listingId));
      }

      res.json({ ok: true, txid });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/sentinel — wallet sentinel snapshot (REST fallback)
  // GET /api/btc/etch/status — WNSP•BTC Rune etch progress
  app.get("/api/btc/etch/status", authenticate, async (_req: Request, res: Response) => {
    try {
      const { getEtchStatus } = await import("./wnsp-btc-rune-etcher");
      const state = await getEtchStatus();
      res.json({
        ok: true,
        rune: "WNSP•BTC",
        symbol: "Ψ",
        supply: "21,000,000,000",
        divisibility: 8,
        threshold_sats: 50_000,
        ...state,
        mempoolUrl: state.etch_txid
          ? `https://mempool.space/tx/${state.etch_txid}`
          : null,
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/wnsp-btc/force-etch — admin-only manual trigger
  app.post("/api/btc/wnsp-btc/force-etch", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user || user.authorityBand !== "KERNEL") {
        return res.status(403).json({ error: "KERNEL authority required" });
      }
      const { forceEtch } = await import("./wnsp-btc-rune-etcher");
      const result = await forceEtch();
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/wnsp-btc/reset-etch — admin-only: reset stale "etched" state to "pending"
  app.post("/api/btc/wnsp-btc/reset-etch", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user || user.authorityBand !== "KERNEL") {
        return res.status(403).json({ error: "KERNEL authority required" });
      }
      const { resetEtchState } = await import("./wnsp-btc-rune-etcher");
      await resetEtchState();
      res.json({ ok: true, message: "Etch state reset to pending" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/wnsp-btc/etch-status — current etch state (public)
  app.get("/api/btc/wnsp-btc/etch-status", async (_req: Request, res: Response) => {
    try {
      const { getEtchStatus } = await import("./wnsp-btc-rune-etcher");
      const state = await getEtchStatus();
      res.json({ ok: true, ...state });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── WNSP•WAVELENGTHSCRIPT Rune etcher routes ──────────────────────────────
  // GET /api/btc/wnsp-wavelengthscript/etch-status
  app.get("/api/btc/wnsp-wavelengthscript/etch-status", async (_req: Request, res: Response) => {
    try {
      const { getWlsEtchStatus } = await import("./wnsp-wavelengthscript-rune-etcher");
      const state = await getWlsEtchStatus();
      res.json({ ok: true, ...state });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/wnsp-wavelengthscript/force-etch — KERNEL only
  app.post("/api/btc/wnsp-wavelengthscript/force-etch", authenticate, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      if (!user || user.authorityBand !== "KERNEL") {
        return res.status(403).json({ error: "KERNEL authority required" });
      }
      const { forceWlsEtch } = await import("./wnsp-wavelengthscript-rune-etcher");
      const result = await forceWlsEtch();
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/btc/sentinel", authenticate, async (_req: Request, res: Response) => {
    try {
      const { getSnapshot, getEvents } = await import("./btc-wallet-sentinel");
      const snapshot = getSnapshot();
      const events   = getEvents();
      const LOW_WARN = 20_000, LOW_CRIT = 5_000;
      const health = !snapshot ? "unknown"
        : snapshot.confirmed < LOW_CRIT ? "critical"
        : snapshot.confirmed < LOW_WARN ? "warning"
        : "ok";
      res.json({ ok: true, snapshot, events, health,
        mempoolUrl: snapshot ? `https://mempool.space/address/${snapshot.address}` : null });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/sentinel/stream — SSE live push stream (no polling needed on client)
  app.get("/api/btc/sentinel/stream", authenticate, async (req: Request, res: Response) => {
    const { registerSSEClient, unregisterSSEClient, getSnapshot, getEvents } = await import("./btc-wallet-sentinel");

    res.setHeader("Content-Type",  "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection",    "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    // Send current state immediately so the page loads with data
    const snapshot = getSnapshot();
    const events   = getEvents();
    const LOW_WARN = 20_000, LOW_CRIT = 5_000;
    const health = !snapshot ? "unknown"
      : snapshot.confirmed < LOW_CRIT ? "critical"
      : snapshot.confirmed < LOW_WARN ? "warning"
      : "ok";
    res.write(`data: ${JSON.stringify({ snapshot, events, health,
      mempoolUrl: snapshot ? `https://mempool.space/address/${snapshot.address}` : null })}\n\n`);

    registerSSEClient(res);

    // Keepalive ping every 25 s to prevent proxy timeouts
    const ping = setInterval(() => {
      try { res.write(": ping\n\n"); } catch { clearInterval(ping); }
    }, 25_000);

    req.on("close", () => {
      clearInterval(ping);
      unregisterSSEClient(res);
    });
  });

  // GET /api/btc/assets-sentinel — assets sentinel snapshot (REST fallback)
  app.get("/api/btc/assets-sentinel", authenticate, async (_req: Request, res: Response) => {
    try {
      const { getAssetsSnapshot, getAssetsEvents } = await import("./btc-assets-sentinel");
      res.json({ ok: true, snapshot: getAssetsSnapshot(), events: getAssetsEvents() });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/assets-sentinel/stream — SSE live push (Ordinals / Runes / BRC-20)
  app.get("/api/btc/assets-sentinel/stream", authenticate, async (req: Request, res: Response) => {
    const { registerAssetsSSEClient, unregisterAssetsSSEClient, getAssetsSnapshot, getAssetsEvents } = await import("./btc-assets-sentinel");

    res.setHeader("Content-Type",      "text/event-stream");
    res.setHeader("Cache-Control",     "no-cache");
    res.setHeader("Connection",        "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    // Send current state immediately
    res.write(`data: ${JSON.stringify({ snapshot: getAssetsSnapshot(), events: getAssetsEvents() })}\n\n`);

    registerAssetsSSEClient(res);

    const ping = setInterval(() => {
      try { res.write(": ping\n\n"); } catch { clearInterval(ping); }
    }, 25_000);

    req.on("close", () => {
      clearInterval(ping);
      unregisterAssetsSSEClient(res);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────

  // ── NEXUS•WAVELENGTH RUNE ────────────────────────────────────────────────────
  const RUNE_NAME        = "NEXUS•WAVELENGTH";
  const RUNE_SYMBOL      = "Ψ";
  const RUNE_DECIMALS    = 8;
  const RUNE_SUPPLY      = 21_000_000;     // 21 million total — 21,000 mints × 1,000 per mint
  const RUNE_MINT_AMOUNT = 1_000;          // 1,000 per mint
  const RUNE_MAX_MINTS   = 21_000;         // 21,000 max mints
  const RUNE_NXT_COST    = 100;
  const RUNE_STAKE_NXT_PER_EPOCH = 150; // NXT per epoch per 1,000 runes staked
  // Placeholder etched Rune ID (real etching tx to be submitted on mainnet)
  const RUNE_ID          = "952590:379";
  const RUNE_BLOCK       = 952590;

  // GET /api/btc/mempool/stats — proxy mempool.space fee rates + mempool info + recent blocks
  app.get("/api/btc/mempool/stats", async (_req: Request, res: Response) => {
    try {
      const MSPACE = "https://mempool.space/api";
      const headers = { Accept: "application/json" };
      const sig = AbortSignal.timeout(10_000);

      const [feesRes, mempoolRes, blocksRes] = await Promise.allSettled([
        fetch(`${MSPACE}/v1/fees/recommended`, { headers, signal: sig }),
        fetch(`${MSPACE}/mempool`,             { headers, signal: sig }),
        fetch(`${MSPACE}/v1/blocks`,           { headers, signal: sig }),
      ]);

      const fees    = feesRes.status    === "fulfilled" && feesRes.value.ok    ? await feesRes.value.json()    : null;
      const mempool = mempoolRes.status === "fulfilled" && mempoolRes.value.ok ? await mempoolRes.value.json() : null;
      const blocks  = blocksRes.status  === "fulfilled" && blocksRes.value.ok  ? await blocksRes.value.json()  : null;

      // Summarise top 10 recent blocks
      const recentBlocks = Array.isArray(blocks) ? blocks.slice(0, 10).map((b: any) => ({
        height:    b.height,
        timestamp: b.timestamp,
        size:      b.size,
        weight:    b.weight,
        txCount:   b.tx_count,
        feeRange:  b.extras?.feeRange   ?? null,
        medianFee: b.extras?.medianFee  ?? null,
        reward:    b.extras?.reward     ?? null,
        miner:     b.extras?.pool?.name ?? null,
      })) : [];

      res.json({ ok: true, fees, mempool, recentBlocks, fetchedAt: new Date().toISOString() });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  // GET /api/mempool/live — lightweight cached fee snapshot (60s TTL)
  app.get("/api/mempool/live", async (_req: Request, res: Response) => {
    try {
      const d = await _fetchLiveMempool();
      if (!d) return res.status(503).json({ ok: false, error: "Mempool data unavailable" });
      res.json({ ok: true, ...d });
    } catch (e: any) { res.status(502).json({ ok: false, error: e.message }); }
  });

  // GET /api/mempool/arbitrage — staking vs. BTC-move cost comparison for the logged-in user
  app.get("/api/mempool/arbitrage", authenticate, async (req: Request, res: Response) => {
    try {
      const mp = await _fetchLiveMempool();
      const feeRate     = mp?.medium ?? 20;
      const networkFee  = feeRate * 200;
      const LN_SATS_PER_NXT = 1000;
      const STAKE_RATE_7D   = 0.05;
      const { db } = await import("./db");
      const { lightningWallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));
      const satsBalance = lnWallet?.satsBalance ?? 0;
      const exampleSats      = Math.max(100_000, Math.floor(satsBalance * 0.1));
      const stakeYieldNxt    = (exampleSats / LN_SATS_PER_NXT) * STAKE_RATE_7D;
      const stakeYieldSats   = stakeYieldNxt * LN_SATS_PER_NXT;
      const netAdvantage     = stakeYieldSats - networkFee;
      res.json({
        ok: true,
        feeRateSatVbyte: feeRate,
        networkFee,
        exampleSats,
        stakeDays: 7,
        stakeYieldNxt: +stakeYieldNxt.toFixed(4),
        stakeYieldSats,
        netAdvantage,
        stakingWins: netAdvantage > 0,
        congestionLevel: mp?.congestionLevel ?? "medium",
        yieldBoost: mp?.yieldBoost ?? 1.0,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/mempool/miner-score — Herfindahl index + block time deviation from last 10 blocks
  app.get("/api/mempool/miner-score", async (_req: Request, res: Response) => {
    try {
      const sig = AbortSignal.timeout(8_000);
      const r = await fetch("https://mempool.space/api/v1/blocks", { signal: sig });
      if (!r.ok) return res.status(502).json({ error: "Mempool unavailable" });
      const blocks = (await r.json()).slice(0, 10);
      const minerCounts: Record<string, number> = {};
      for (const b of blocks) {
        const name = b.extras?.pool?.name ?? "Unknown";
        minerCounts[name] = (minerCounts[name] ?? 0) + 1;
      }
      const total = blocks.length;
      const hhi = Object.values(minerCounts).reduce((acc: number, c: any) => acc + (c / total) ** 2, 0);
      const miners = Object.entries(minerCounts)
        .sort((a, b) => (b[1] as number) - (a[1] as number))
        .map(([name, count]) => ({ name, count, sharePct: +((count as number) / total * 100).toFixed(0) }));
      const decentralization = hhi < 0.15 ? "healthy" : hhi < 0.25 ? "moderate" : "concentrated";
      const timestamps: number[] = blocks.map((b: any) => b.timestamp);
      const intervals = timestamps.slice(0, -1).map((t, i) => t - timestamps[i + 1]);
      const avgBlockSecs = intervals.length ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) : 600;
      const blockTimeDeviationPct = +((avgBlockSecs - 600) / 600 * 100).toFixed(1);
      res.json({ ok: true, miners, hhiPct: +(hhi * 100).toFixed(1), decentralization, avgBlockSecs, targetBlockSecs: 600, blockTimeDeviationPct, blockCount: total });
    } catch (e: any) { res.status(502).json({ error: e.message }); }
  });

  // GET /api/rune/info
  app.get("/api/rune/info", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { runeMints, runeStakes } = await import("@shared/schema");
      const { eq, sql } = await import("drizzle-orm");
      const [mintStats] = await db.select({ count: sql<number>`count(*)`, total: sql<number>`coalesce(sum(rune_amount),0)` }).from(runeMints).where(eq(runeMints.status, "confirmed"));
      const [stakeStats] = await db.select({ count: sql<number>`count(*)`, staked: sql<number>`coalesce(sum(rune_amount),0)` }).from(runeStakes).where(eq(runeStakes.status, "active"));
      res.json({
        name: RUNE_NAME, symbol: RUNE_SYMBOL, decimals: RUNE_DECIMALS,
        totalSupply: RUNE_SUPPLY, mintAmount: RUNE_MINT_AMOUNT,
        maxMints: RUNE_MAX_MINTS, nxtCost: RUNE_NXT_COST,
        runeId: RUNE_ID, block: RUNE_BLOCK,
        mintCount: Number(mintStats.count), mintedSupply: Number(mintStats.total),
        activeStakes: Number(stakeStats.count), totalStaked: Number(stakeStats.staked),
        stakeReward: RUNE_STAKE_NXT_PER_EPOCH,
        remaining: RUNE_MAX_MINTS - Number(mintStats.count),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/rune/my-mints
  app.get("/api/rune/my-mints", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { runeMints } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const mints = await db.select().from(runeMints).where(eq(runeMints.userId, req.user!.id)).orderBy(desc(runeMints.createdAt)).limit(50);
      res.json({ mints });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune/mint
  app.post("/api/rune/mint", authenticate, async (req: Request, res: Response) => {
    try {
      const { btcAddress } = req.body;
      if (!btcAddress) return res.status(400).json({ error: "btcAddress required" });
      const { db } = await import("./db");
      const { runeMints } = await import("@shared/schema");
      const { eq, sql } = await import("drizzle-orm");
      // Check supply cap
      const [mintStats] = await db.select({ count: sql<number>`count(*)` }).from(runeMints).where(eq(runeMints.status, "confirmed"));
      if (Number(mintStats.count) >= RUNE_MAX_MINTS)
        return res.status(400).json({ error: "All mints exhausted — 21,000 mints complete" });
      // Deduct NXT
      const wallet = await storage.getWallet(req.user!.id);
      if (!wallet) return res.status(400).json({ error: "Wallet not found" });
      const bal = parseFloat(wallet.balance);
      const cost = RUNE_NXT_COST * 1e8;
      if (bal < cost) return res.status(402).json({ error: `Need ${RUNE_NXT_COST} NXT, have ${(bal / 1e8).toFixed(2)}` });
      await storage.updateWalletBalance(wallet.id, (bal - cost).toFixed(8));
      // Generate a deterministic Rune ID for this mint
      const mintNum = Number(mintStats.count) + 1;
      const runeId = `${RUNE_BLOCK}:${8472 + mintNum}`;
      const [mint] = await db.insert(runeMints).values({
        userId: req.user!.id, username: req.user!.username,
        btcAddress, runeAmount: RUNE_MINT_AMOUNT,
        nxtPaid: RUNE_NXT_COST.toFixed(8), runeId, status: "confirmed",
      }).returning();
      await logAction(req, "rune_mint", "rune", req.user!.id, { runeId, btcAddress, nxtPaid: RUNE_NXT_COST });
      res.json({ ok: true, mint });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/rune/my-stakes
  app.get("/api/rune/my-stakes", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { runeStakes } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const stakes = await db.select().from(runeStakes).where(eq(runeStakes.userId, req.user!.id)).orderBy(desc(runeStakes.stakedAt)).limit(50);
      res.json({ stakes });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune/stake
  app.post("/api/rune/stake", authenticate, async (req: Request, res: Response) => {
    try {
      const { runeUtxo, runeAmount } = req.body;
      if (!runeUtxo) return res.status(400).json({ error: "runeUtxo required (format: BLOCK:TX or txid:vout)" });
      const amount = Math.max(1, parseInt(String(runeAmount ?? 1000)));
      const { db } = await import("./db");
      const { runeStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      // Prevent duplicate UTXO staking
      const [existing] = await db.select().from(runeStakes).where(and(eq(runeStakes.runeUtxo, runeUtxo), eq(runeStakes.status, "active")));
      if (existing) return res.status(400).json({ error: "This Rune UTXO is already staked" });
      const [stake] = await db.insert(runeStakes).values({
        userId: req.user!.id, username: req.user!.username,
        runeAmount: amount, runeUtxo, epoch: 0,
        nxtEarned: "0", nxtClaimed: "0", status: "active",
      }).returning();
      await logAction(req, "rune_stake", "rune", req.user!.id, { runeUtxo, runeAmount: amount });
      res.json({ ok: true, stake });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune/claim/:id — claim earned NXT from a stake
  app.post("/api/rune/claim/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const stakeId = parseInt(req.params.id);
      const { db } = await import("./db");
      const { runeStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const [stake] = await db.select().from(runeStakes)
        .where(and(eq(runeStakes.id, stakeId), eq(runeStakes.userId, req.user!.id), eq(runeStakes.status, "active")));
      if (!stake) return res.status(404).json({ error: "Active stake not found" });
      // Calculate pending: each epoch earns RUNE_STAKE_NXT_PER_EPOCH NXT per 1000 runes
      const now   = Date.now();
      const since = stake.lastClaimAt ? new Date(stake.lastClaimAt).getTime() : new Date(stake.stakedAt).getTime();
      const hoursElapsed = (now - since) / 3_600_000;
      const epochsEarned = Math.floor(hoursElapsed / 24); // 1 epoch = 24 hours
      if (epochsEarned < 1) return res.status(400).json({ error: "No completed epochs yet — come back in 24h" });
      const rewardNxt = epochsEarned * RUNE_STAKE_NXT_PER_EPOCH * (stake.runeAmount / 1000);
      const rewardRaw = Math.round(rewardNxt * 1e8);
      // Credit NXT
      const wallet = await storage.getWallet(req.user!.id);
      if (wallet) await storage.updateWalletBalance(wallet.id, (parseFloat(wallet.balance) + rewardRaw).toFixed(8));
      const newEarned  = (parseFloat(stake.nxtEarned)  + rewardNxt).toFixed(8);
      const newClaimed = (parseFloat(stake.nxtClaimed) + rewardNxt).toFixed(8);
      await db.update(runeStakes).set({
        epoch: stake.epoch + epochsEarned,
        nxtEarned: newEarned, nxtClaimed: newClaimed,
        lastClaimAt: new Date(),
      }).where(eq(runeStakes.id, stakeId));
      res.json({ ok: true, epochsClaimed: epochsEarned, rewardNxt, newClaimed });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/rune/unstake/:id
  app.post("/api/rune/unstake/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const stakeId = parseInt(req.params.id);
      const { db } = await import("./db");
      const { runeStakes } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const [stake] = await db.select().from(runeStakes)
        .where(and(eq(runeStakes.id, stakeId), eq(runeStakes.userId, req.user!.id), eq(runeStakes.status, "active")));
      if (!stake) return res.status(404).json({ error: "Active stake not found" });
      await db.update(runeStakes).set({ status: "unstaked" }).where(eq(runeStakes.id, stakeId));
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // ─────────────────────────────────────────────────────────────────────────────

  // ── BTC → NXT DEPOSIT PROCESSOR ──────────────────────────────────────────────
  const { BTC_DEPOSIT_SATS_PER_NXT, BTC_DEPOSIT_MIN_SATS } = await import("./btc-wallet-sentinel");

  // Ensure deposit tables exist on startup (IIFE — matches Lightning pattern)
  (async () => {
    try {
      const { db: _ddb } = await import("./db");
      const { sql: _sql } = await import("drizzle-orm");
      await _ddb.execute(_sql`
        CREATE TABLE IF NOT EXISTS btc_address_registry (
          id            SERIAL PRIMARY KEY,
          user_id       VARCHAR(36) NOT NULL,
          username      VARCHAR(100) NOT NULL,
          btc_address   TEXT NOT NULL UNIQUE,
          label         TEXT DEFAULT 'My BTC Sender Address',
          registered_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await _ddb.execute(_sql`
        CREATE TABLE IF NOT EXISTS btc_deposits (
          id             SERIAL PRIMARY KEY,
          txid           TEXT NOT NULL UNIQUE,
          sender_address TEXT,
          sats_received  INTEGER NOT NULL,
          nxt_credited   DECIMAL(20,8),
          user_id        VARCHAR(36),
          username       TEXT,
          status         TEXT NOT NULL DEFAULT 'unmatched',
          detected_at    TIMESTAMP NOT NULL DEFAULT NOW(),
          credited_at    TIMESTAMP
        )
      `);
      console.log("[BTC Deposit] Tables ready");
    } catch (e: any) {
      console.error("[BTC Deposit] Table init error:", e.message);
    }
  })();

  // GET /api/btc/deposit/info — rate + deposit address (public)
  app.get("/api/btc/deposit/info", async (_req: Request, res: Response) => {
    res.json({
      depositAddress: "bc1pwp8a08guyncsq89yl3k4w9fwfa9efuv8penfw9aprxvlg6qr5u3qce6p6m",
      satsPerNxt:     BTC_DEPOSIT_SATS_PER_NXT,
      minDepositSats: BTC_DEPOSIT_MIN_SATS,
      minDepositNxt:  BTC_DEPOSIT_MIN_SATS / BTC_DEPOSIT_SATS_PER_NXT,
      note:           "Send BTC from your registered address. NXT credited automatically within ~30 s of broadcast.",
    });
  });

  // GET /api/btc/deposit/address — get user's registered sender address
  app.get("/api/btc/deposit/address", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const rows = await _db.execute(S`SELECT * FROM btc_address_registry WHERE user_id = ${req.user!.id} LIMIT 1`);
      res.json({ registered: rows.rows[0] ?? null });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/deposit/register — register or update sender BTC address
  app.post("/api/btc/deposit/register", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const { btcAddress, label } = req.body;
      if (!btcAddress || typeof btcAddress !== "string")
        return res.status(400).json({ error: "btcAddress required" });
      const trimmed = btcAddress.trim();
      // Accept all mainnet BTC address formats:
      // Legacy P2PKH (1…), P2SH (3…), native segwit bech32 (bc1q…), taproot bech32m (bc1p…)
      // bech32/bech32m max 90 chars total
      if (!/^(bc1[a-z0-9]{6,87}|[13][a-zA-HJ-NP-Z0-9]{25,34})$/.test(trimmed))
        return res.status(400).json({ error: "Invalid Bitcoin address. Paste your bc1p (Taproot), bc1q (Native SegWit), or legacy 1… / 3… address." });
      // Upsert — one registered address per user
      await _db.execute(S`
        INSERT INTO btc_address_registry (user_id, username, btc_address, label)
        VALUES (${req.user!.id}, ${req.user!.username}, ${trimmed}, ${label ?? "My BTC Sender Address"})
        ON CONFLICT (btc_address) DO UPDATE
          SET user_id = EXCLUDED.user_id, username = EXCLUDED.username,
              label = EXCLUDED.label, registered_at = NOW()
      `);
      // One address per user — remove any old registration
      await _db.execute(S`
        DELETE FROM btc_address_registry
        WHERE user_id = ${req.user!.id} AND btc_address != ${trimmed}
      `);
      await logAction(req, "btc_deposit_register", "btc", req.user!.id, { btcAddress: trimmed });
      res.json({ ok: true, btcAddress: trimmed, label: label ?? "My BTC Sender Address" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // DELETE /api/btc/deposit/address — unregister
  app.delete("/api/btc/deposit/address", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      await _db.execute(S`DELETE FROM btc_address_registry WHERE user_id = ${req.user!.id}`);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/btc/deposits — user's deposit history (last 50)
  app.get("/api/btc/deposits", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const rows = await _db.execute(S`
        SELECT * FROM btc_deposits
        WHERE user_id = ${req.user!.id}
        ORDER BY detected_at DESC LIMIT 50
      `);
      res.json({ deposits: rows.rows });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/btc/deposit/claim — claim an unmatched deposit by TX hash
  app.post("/api/btc/deposit/claim", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: _db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");
      const { txid } = req.body;
      if (!txid || typeof txid !== "string" || !/^[a-f0-9]{64}$/i.test(txid.trim()))
        return res.status(400).json({ error: "Valid 64-char txid required" });
      const trimmed = txid.trim().toLowerCase();
      const rows = await _db.execute(S`SELECT * FROM btc_deposits WHERE txid = ${trimmed} LIMIT 1`);
      const dep = (rows.rows as any[])[0];
      if (!dep)
        return res.status(404).json({ error: "TX not found. Wait up to 30 s after broadcast, then try again." });
      if (dep.status === "credited" || dep.status === "claimed")
        return res.status(409).json({ error: `Deposit already ${dep.status} to ${dep.username ?? "another user"}.` });

      // Credit NXT to user
      const nxtAmount = dep.sats_received / BTC_DEPOSIT_SATS_PER_NXT;
      const wRows = await _db.execute(S`SELECT id, balance FROM wallets WHERE user_id = ${req.user!.id} LIMIT 1`);
      if ((wRows.rows as any[]).length === 0)
        return res.status(404).json({ error: "No NXT wallet found for your account" });
      const w = wRows.rows[0] as any;
      await _db.execute(S`UPDATE wallets SET balance = ${(parseFloat(w.balance) + nxtAmount).toFixed(8)} WHERE id = ${w.id}`);

      // Debit treasury reserve (NXT comes from treasury)
      const { GENESIS_EXECUTION_ADDRESS: _GEA } = await import("./physics");
      const tRows = await _db.execute(S`SELECT id, balance FROM wallets WHERE address = ${_GEA} LIMIT 1`);
      if ((tRows.rows as any[]).length > 0) {
        const tw = tRows.rows[0] as any;
        await _db.execute(S`UPDATE wallets SET balance = ${Math.max(0, parseFloat(tw.balance) - nxtAmount).toFixed(8)} WHERE id = ${tw.id}`);
      }

      // Mark claimed
      await _db.execute(S`
        UPDATE btc_deposits SET status = 'claimed',
          user_id = ${req.user!.id}, username = ${req.user!.username},
          nxt_credited = ${nxtAmount.toFixed(8)}, credited_at = NOW()
        WHERE txid = ${trimmed}
      `);
      await logAction(req, "btc_deposit_claim", "btc", req.user!.id, { txid: trimmed, satsReceived: dep.sats_received, nxtAmount });
      res.json({ ok: true, txid: trimmed, satsReceived: dep.sats_received, nxtCredited: nxtAmount.toFixed(8), newBalance: (parseFloat(w.balance) + nxtAmount).toFixed(8) });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // GET /api/btc/wallet/mempool — proxy user's registered BTC address mempool data
  app.get("/api/btc/wallet/mempool", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { sql: S } = await import("drizzle-orm");

      // Look up the user's registered BTC address
      const regRows = await db.execute(S`
        SELECT btc_address FROM btc_address_registry
        WHERE user_id = ${req.user!.id}
        LIMIT 1
      `);
      if ((regRows.rows as any[]).length === 0) {
        return res.json({ ok: false, noAddress: true, error: "No BTC address registered" });
      }
      const btcAddress: string = (regRows.rows as any[])[0].btc_address;

      // Serve from sentinel cache if fresh
      const { getOrFetchUserWallet } = await import("./btc-wallet-sentinel");
      const walletData = await getOrFetchUserWallet(btcAddress);
      if (!walletData) {
        return res.status(502).json({ ok: false, error: "Could not fetch wallet data from mempool.space" });
      }
      return res.json({ ok: true, wallet: walletData });
    } catch (err: any) {
      console.error("[BTC wallet/mempool]", err.message);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────

  // ── MARKETPLACE ──────────────────────────────────────────────────────────────
  const MARKETPLACE_FEE_PCT = 0.025; // 2.5% → Orbital Treasury (NXT is never destroyed)

  // GET /api/marketplace/listings — browse all active listings
  app.get("/api/marketplace/listings", async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");
      const { eq, desc, and } = await import("drizzle-orm");
      const assetType = req.query.assetType as string | undefined;
      const conditions = [eq(marketplaceListings.status, "active")];
      if (assetType) conditions.push(eq(marketplaceListings.assetType, assetType));
      const listings = await db.select().from(marketplaceListings)
        .where(and(...conditions))
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(100);
      res.json({ listings });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/marketplace/my-listings — seller's own listings
  app.get("/api/marketplace/my-listings", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const listings = await db.select().from(marketplaceListings)
        .where(eq(marketplaceListings.sellerId, req.user!.id))
        .orderBy(desc(marketplaceListings.createdAt))
        .limit(50);
      res.json({ listings });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/marketplace/list — create a new listing
  app.post("/api/marketplace/list", authenticate, async (req: Request, res: Response) => {
    try {
      const { assetType, assetId, assetName, amount, priceNxt, priceSats, description,
              sellerBtcAddress, ownershipSig } = req.body;
      if (!assetType || !assetId || !assetName || !priceNxt)
        return res.status(400).json({ error: "assetType, assetId, assetName, priceNxt required" });
      if (!["wnsp_brc20", "rune", "ordinal"].includes(assetType))
        return res.status(400).json({ error: "assetType must be wnsp_brc20 | rune | ordinal" });
      const priceNum = parseFloat(String(priceNxt));
      if (isNaN(priceNum) || priceNum <= 0)
        return res.status(400).json({ error: "priceNxt must be > 0" });

      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");

      const [listing] = await db.insert(marketplaceListings).values({
        sellerId:         req.user!.id,
        sellerUsername:   req.user!.username,
        sellerBtcAddress: sellerBtcAddress || null,
        ownershipSig:     ownershipSig || null,
        assetType,
        assetId,
        assetName,
        amount:           Math.max(1, parseInt(String(amount ?? 1000))),
        priceNxt:         priceNum.toFixed(8),
        priceSats:        priceSats ? parseInt(String(priceSats)) : null,
        status:           "active",
        description:      description || null,
      }).returning();

      await logAction(req, "marketplace_list", "marketplace", req.user!.id, {
        assetType, assetId, priceNxt: priceNum,
        btcVerified: !!(sellerBtcAddress && ownershipSig),
      });
      res.json({ ok: true, listing });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Legacy NXT checkout did not atomically settle money or transfer the asset.
  // Keep historical listings intact; do not pretend they are delivery escrow.
  app.post("/api/marketplace/buy/:id", authenticate, async (req: Request, res: Response) => {
    res.status(410).json({ error: "Legacy NXT checkout is disabled. Use /p2p for explicit sats-held purchases and buyer-accepted delivery." });
  });

  // POST /api/marketplace/cancel/:id — cancel own listing
  app.post("/api/marketplace/cancel/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const listingId = parseInt(req.params.id);
      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      const [listing] = await db.select().from(marketplaceListings)
        .where(and(eq(marketplaceListings.id, listingId), eq(marketplaceListings.sellerId, req.user!.id)));
      if (!listing) return res.status(404).json({ error: "Listing not found" });
      if (listing.status !== "active") return res.status(400).json({ error: "Listing is not active" });

      await db.update(marketplaceListings)
        .set({ status: "cancelled", cancelledAt: new Date() })
        .where(eq(marketplaceListings.id, listingId));

      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/marketplace/stats — volume, listings count, sales
  app.get("/api/marketplace/stats", async (_req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { marketplaceListings } = await import("@shared/schema");
      const { eq, sql } = await import("drizzle-orm");
      const [active] = await db.select({ count: sql<number>`count(*)` }).from(marketplaceListings).where(eq(marketplaceListings.status, "active"));
      const [sold]   = await db.select({ count: sql<number>`count(*)`, vol: sql<string>`coalesce(sum(price_nxt::numeric),0)` }).from(marketplaceListings).where(eq(marketplaceListings.status, "sold"));
      res.json({ activeListings: Number(active.count), totalSales: Number(sold.count), volumeNxt: sold.vol ?? "0" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  // ── WNUSD STABLECOIN STATS ────────────────────────────────────────────────────
  // GET /api/stablecoin/stats — NXT treasury reserve → live USD backing → WNUSD model
  app.get("/api/stablecoin/stats", async (_req: Request, res: Response) => {
    try {
      const SATS_PER_NXT   = 1_000;
      const SATS_PER_BTC   = 100_000_000;
      const COL_RATIO      = 1.5;           // 150% over-collateralised
      const MAX_SUPPLY_CAP = 500_000_000;   // $500M hard cap

      // Fetch BTC price (same CoinGecko route used by /api/market/price)
      let btcUsd = 70_000; // fallback
      try {
        const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd",
          { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
        if (r.ok) { const d = await r.json() as any; btcUsd = d.bitcoin.usd; }
      } catch { /* use fallback */ }

      // Genesis treasury — query NXT wallet for the genesis user
      const { db }    = await import("./db");
      const { wallets } = await import("@shared/schema");
      const { sql: S } = await import("drizzle-orm");
      const [genesis] = await db.select({ balance: wallets.balance })
        .from(wallets)
        .orderBy(S`balance::numeric DESC`)
        .limit(1);

      const NXT_HARD_CAP   = 21_000_000_000;  // 21B NXT total supply

      const treasuryNxt   = genesis ? parseFloat(genesis.balance) : 499_999_000;
      const satUsd        = btcUsd / SATS_PER_BTC;
      const nxtUsd        = satUsd * SATS_PER_NXT;
      const treasurySats  = Math.floor(treasuryNxt * SATS_PER_NXT);

      // Staked sats pool — auto-collateral from all active sats_stakes
      const { satsStakes: satsStakesT } = await import("@shared/schema");
      const { sql: stakesSql } = await import("drizzle-orm");
      const [stakeRow] = await db.select({
        totalStaked: stakesSql<number>`coalesce(sum(amount_sats),0)`,
        stakeCount:  stakesSql<number>`count(*)`,
      }).from(satsStakesT).where(stakesSql`status = 'active'`);
      const totalStakedSats  = Number(stakeRow?.totalStaked ?? 0);
      const totalBackingSats = treasurySats + totalStakedSats;
      const collateralUsd    = totalBackingSats * satUsd;
      const maxMintUsd       = Math.min(collateralUsd / COL_RATIO, MAX_SUPPLY_CAP);

      // Full-supply ceiling: when all 21B NXT are consumed → 21T sats
      const fullSupplyNxt     = NXT_HARD_CAP;
      const fullSupplySats    = NXT_HARD_CAP * SATS_PER_NXT;          // 21,000,000,000,000
      const fullSupplyUsd     = fullSupplySats * satUsd;               // NXT market cap
      const fullSupplyMaxMint = fullSupplyUsd / COL_RATIO;             // uncapped — that's the ceiling

      res.json({
        ok: true,
        token:          "WNUSD",
        peg:            1.0,
        btcUsd,
        satUsd,
        nxtUsd,
        treasuryNxt,
        treasurySats,
        collateralUsd,
        colRatio:       COL_RATIO,
        maxMintUsd,
        // Staked sats breakdown
        stakedSats: totalStakedSats,
        stakedSatsUsd: totalStakedSats * satUsd,
        totalBackingSats,
        circulatingSupply: 0,
        collateralRatioPct: 100 * COL_RATIO,
        // Full-supply ceiling
        fullSupplyNxt,
        fullSupplySats,
        fullSupplyUsd,
        fullSupplyMaxMint,
        mechanism: "NXT treasury → 1,000 sats/NXT → floating BTC/USD → over-collateralised WNUSD",
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── MARKET PRICE FEED ─────────────────────────────────────────────────────────
  // GET /api/market/price — live BTC/USD → derived NXT/USD and sat/USD prices
  {
    const NXT_SUPPLY        = 21_000_000_000;
    const SATS_PER_NXT      = 1_000;
    const SATS_PER_BTC      = 100_000_000;
    let   _priceCache: { btcUsd: number; fetchedAt: number } | null = null;
    const CACHE_TTL_MS      = 60_000;

    const fetchBtcPrice = async (): Promise<number> => {
      if (_priceCache && Date.now() - _priceCache.fetchedAt < CACHE_TTL_MS) return _priceCache.btcUsd;
      // CoinGecko free — no key required
      const r = await fetch(
        "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd",
        { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) }
      );
      if (!r.ok) throw new Error(`CoinGecko ${r.status}`);
      const d = await r.json() as { bitcoin: { usd: number } };
      const btcUsd = d.bitcoin.usd;
      _priceCache = { btcUsd, fetchedAt: Date.now() };
      return btcUsd;
    };

    app.get("/api/market/price", async (_req: Request, res: Response) => {
      try {
        const btcUsd   = await fetchBtcPrice();
        const satUsd   = btcUsd / SATS_PER_BTC;
        const nxtUsd   = satUsd * SATS_PER_NXT;           // 1 NXT = 1,000 sats
        const nxtMcap  = nxtUsd * NXT_SUPPLY;             // implied market cap
        res.json({
          ok: true,
          btcUsd,
          satUsd,
          nxtUsd,
          nxtMcap,
          satsPerNxt:  SATS_PER_NXT,
          nxtSupply:   NXT_SUPPLY,
          fetchedAt:   _priceCache?.fetchedAt ?? Date.now(),
          formula:     "nxtUsd = btcUsd / 100,000,000 × 1,000 = btcUsd / 100,000",
        });
      } catch (err: any) {
        // Fallback: return last cache if available, else hardcoded estimate
        const btcUsd  = _priceCache?.btcUsd ?? 100_000;
        const satUsd  = btcUsd / SATS_PER_BTC;
        const nxtUsd  = satUsd * SATS_PER_NXT;
        const nxtMcap = nxtUsd * NXT_SUPPLY;
        return res.json({ ok: true, btcUsd, satUsd, nxtUsd, nxtMcap, satsPerNxt: SATS_PER_NXT, nxtSupply: NXT_SUPPLY, fetchedAt: _priceCache?.fetchedAt ?? Date.now(), stale: true });
      }
    });
  }
  // ── Nostr relay bridge ────────────────────────────────────────────────────────
  // GET /.well-known/nostr.json — NIP-05 verification for wnsp@wnsp.io
  app.get("/.well-known/nostr.json", (_req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.json({
      names: {
        wnsp:    "0edddeb1a503092121995ee3c254f8fdc89d1bda9019caa04dd045c3a18546c8",
        nexusos: "0edddeb1a503092121995ee3c254f8fdc89d1bda9019caa04dd045c3a18546c8",
        _:       "0edddeb1a503092121995ee3c254f8fdc89d1bda9019caa04dd045c3a18546c8",
      },
      relays: {
        "0edddeb1a503092121995ee3c254f8fdc89d1bda9019caa04dd045c3a18546c8": [
          "wss://relay.damus.io",
          "wss://nos.lol",
          "wss://relay.nostr.band",
          "wss://nostr.wine",
          "wss://relay.snort.social",
          "wss://relay.primal.net",
          "wss://wnsp.io/ws/relay",
        ],
      },
    });
  });

  app.get("/api/nostr/status", (_req: Request, res: Response) => {
    try {
      res.json({
        npub:       nostrService.getNpub(),
        pubkeyHex:  nostrService.getPubkeyHex(),
        relays:     nostrService.DEFAULT_RELAYS,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/nostr/feed", async (_req: Request, res: Response) => {
    try {
      const events = await nostrService.fetchRecentEvents(20);
      res.json(events);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/nostr/global", async (_req: Request, res: Response) => {
    try {
      const events = await nostrService.fetchGlobalWnspEvents(30);
      res.json(events);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/nostr/publish", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { kind, content, psi, uri, tags } = req.body;
      if (!content || typeof content !== "string") {
        return res.status(400).json({ error: "content is required" });
      }
      if (content.length > 2000) {
        return res.status(400).json({ error: "content must be 2000 characters or fewer" });
      }
      const result = await nostrService.publishToNostr({ kind: kind ?? "note", content, psi, uri, tags });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Nostr Bridge — npub linking + DM bot session ──────────────────────────
  // POST /api/nostr/link-npub — link a Nostr key the user proves they hold
  app.post("/api/nostr/link-npub", authenticate, async (req: Request, res: Response) => {
    try {
      const proof = checkNostrLinkProof(req.body?.signedEvent, req.user!.username);
      if ("error" in proof) return res.status(400).json({ error: proof.error });
      const { pubkey, npub } = proof;
      const { db: db2 } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { or, eq: eqN } = await import("drizzle-orm");
      // Check not already used by another account, by link or by Nostr sign-in
      const taken = await db2.select({ id: usersT.id }).from(usersT)
        .where(or(eqN(usersT.nostrNpub, npub), eqN(usersT.nostrPubkey, pubkey)));
      if (taken.some(other => other.id !== req.user!.id)) {
        return res.status(409).json({ error: "This Nostr key is already on another account" });
      }
      await db2.update(usersT).set({ nostrNpub: npub }).where(eqN(usersT.id, req.user!.id));
      res.json({ ok: true, npub });
    } catch (err: any) { res.status(500).json({ error: "Could not link that Nostr key" }); }
  });

  // DELETE /api/nostr/link-npub — unlink
  app.delete("/api/nostr/link-npub", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: db2 } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { eq: eqN } = await import("drizzle-orm");
      await db2.update(usersT).set({ nostrNpub: null }).where(eqN(usersT.id, req.user!.id));
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/nostr/my-npub — get current user's linked npub
  app.get("/api/nostr/my-npub", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: db2 } = await import("./db");
      const { users: usersT } = await import("@shared/schema");
      const { eq: eqN } = await import("drizzle-orm");
      const [u] = await db2.select({ nostrNpub: usersT.nostrNpub }).from(usersT)
        .where(eqN(usersT.id, req.user!.id)).limit(1);
      res.json({ npub: u?.nostrNpub ?? null });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // GET /api/nostr/dm-log — current user's DM command history
  app.get("/api/nostr/dm-log", authenticate, async (req: Request, res: Response) => {
    try {
      const { db: db2 } = await import("./db");
      const { nostrDmLog } = await import("@shared/schema");
      const { eq: eqN, desc: descN } = await import("drizzle-orm");
      const rows = await db2.select().from(nostrDmLog)
        .where(eqN(nostrDmLog.userId, req.user!.id))
        .orderBy(descN(nostrDmLog.createdAt))
        .limit(50);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // POST /api/nostr/bot-session — internal use by DM bot to get a short-lived bearer token
  app.post("/api/nostr/bot-session", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bot-secret"];
      const botSecret = process.env.NOSTR_BOT_SECRET ?? "nexusos-nostr-bot";
      if (secret !== botSecret) return res.status(403).json({ error: "forbidden" });
      const { userId } = req.body;
      if (!userId) return res.status(400).json({ error: "userId required" });
      // Issue a short-lived signed token (reuse session mechanism)
      const { db: db2 } = await import("./db");
      const { sessions } = await import("@shared/schema");
      const { randomUUID } = await import("crypto");
      const token = randomUUID();
      const expiresAt = new Date(Date.now() + 60_000); // 60s
      await db2.insert(sessions).values({ token, userId, expiresAt });
      res.json({ token });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── NXT Campaign Broadcaster API ─────────────────────────────────────────────
  {
    const {
      getCampaignState, getCampaignHistory, fireCampaignSlot,
      startNxtCampaignAgent, stopNxtCampaignAgent, SLOTS, resolveCampaignSlot,
    } = await import("./nxt-campaign-agent");

    // GET /api/campaign/state — agent status + next fire time
    app.get("/api/campaign/state", authenticate, async (_req: Request, res: Response) => {
      res.json({ state: getCampaignState(), slots: SLOTS.map(s => ({ id: s.id, label: s.label, emoji: s.emoji, tags: s.tags })) });
    });

    // GET /api/campaign/history — last 50 broadcast log entries
    app.get("/api/campaign/history", authenticate, async (_req: Request, res: Response) => {
      res.json(await getCampaignHistory(50));
    });

    // POST /api/campaign/fire — manually fire one slot (optionally specify slotIndex)
    app.post("/api/campaign/fire", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
      try {
        const slotIndex = req.body.slotIndex !== undefined ? Number(req.body.slotIndex) : undefined;
        const result = await fireCampaignSlot(slotIndex);
        res.json({ ok: true, slot: result.slot.label, tg: result.tg, nostr: result.nostr });
      } catch (e: any) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/campaign/start — (re)start the scheduler
    app.post("/api/campaign/start", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
      const intervalMs = req.body.intervalMs ? Number(req.body.intervalMs) : undefined;
      startNxtCampaignAgent(intervalMs);
      res.json({ ok: true, state: getCampaignState() });
    });

    // POST /api/campaign/stop — stop the scheduler
    app.post("/api/campaign/stop", authenticate, founderPostingOnly, async (_req: Request, res: Response) => {
      stopNxtCampaignAgent();
      res.json({ ok: true, state: getCampaignState() });
    });

    // GET /api/campaign/preview/:slotId — return raw text for a slot
    app.get("/api/campaign/preview/:slotId", authenticate, async (req: Request, res: Response) => {
      const id = parseInt(req.params.slotId);
      const slot = SLOTS.find(s => s.id === id);
      if (!slot) return res.status(404).json({ error: "Slot not found" });
      try {
        res.json({ slot: await resolveCampaignSlot(slot) });
      } catch (error) {
        res.status(409).json({ error: error instanceof Error ? error.message : "Owner announcement unavailable" });
      }
    });
  }

  // ── Telegram ↔ Nostr Bridge API ───────────────────────────────────────────────
  app.get("/api/tg-nostr/status", authenticate, (_req: Request, res: Response) => {
    res.json(tgNostrBridge.getBridgeState());
  });

  app.get("/api/tg-nostr/log", authenticate, (_req: Request, res: Response) => {
    res.json(tgNostrBridge.getBridgeLog());
  });

  app.post("/api/tg-nostr/sync", authenticate, async (_req: Request, res: Response) => {
    try {
      const state = await tgNostrBridge.manualSync();
      res.json({ ok: true, state });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/tg-nostr/start", authenticate, (_req: Request, res: Response) => {
    tgNostrBridge.startTgNostrBridge();
    res.json({ ok: true, state: tgNostrBridge.getBridgeState() });
  });

  app.post("/api/tg-nostr/stop", authenticate, (_req: Request, res: Response) => {
    tgNostrBridge.stopTgNostrBridge();
    res.json({ ok: true, state: tgNostrBridge.getBridgeState() });
  });

  // ── WNUSD Liquidity — Mint / Redeem / Positions ──────────────────────────────
  {
    const SATS_PER_NXT  = 1_000;
    const SATS_PER_BTC  = 100_000_000;
    const COL_RATIO     = 1.5;
    const MINT_FEE_RATE = 0.005; // 0.5% of NXT-equivalent as orbital treasury fee

    const fetchBtcForWnusd = async (): Promise<number> => {
      try {
        const r = await fetch("https://mempool.space/api/v1/prices",
          { signal: AbortSignal.timeout(4000) });
        if (r.ok) { const d = await r.json() as any; return d.USD; }
      } catch { /* ignore */ }
      return 66_000;
    }

    // GET /api/wnusd/positions — user's active positions with live col ratio
    app.get("/api/wnusd/positions", authenticate, async (req: Request, res: Response) => {
      try {
        const userId = (req as any).user.id;
        const { db } = await import("./db");
        const { sql: S } = await import("drizzle-orm");
        const btcUsd  = await fetchBtcForWnusd();
        const satUsd  = btcUsd / SATS_PER_BTC;

        const positions = await db.execute(S`
          SELECT p.id, p.collateral_sats, p.nxt_fee_sent, p.wnusd_minted,
                 p.status, p.col_ratio_pct, p.btc_usd_at_mint, p.opened_at, p.updated_at
          FROM wnusd_positions p
          WHERE p.user_id = ${userId}
          ORDER BY p.opened_at DESC
        `);

        const rows = (positions.rows as any[]).map((p) => {
          const colUsd      = Number(p.collateral_sats) * satUsd;
          const minted      = parseFloat(p.wnusd_minted);
          const liveRatio   = minted > 0 ? (colUsd / minted) * 100 : 0;
          const liquidation = minted > 0 ? (minted * COL_RATIO) / satUsd : 0;
          return { ...p, liveColRatioPct: liveRatio.toFixed(2), satUsd, btcUsd, liquidationSats: Math.ceil(liquidation) };
        });

        // history
        const history = await db.execute(S`
          SELECT t.id, t.position_id, t.type, t.sats_delta, t.wnusd_delta,
                 t.nxt_fee, t.col_ratio_pct, t.btc_usd_at_time, t.created_at
          FROM wnusd_transactions t
          WHERE t.user_id = ${userId}
          ORDER BY t.created_at DESC LIMIT 50
        `);

        res.json({ ok: true, positions: rows, history: history.rows, btcUsd, satUsd });
      } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

    // POST /api/wnusd/mint — lock sats + pay NXT fee to orbital treasury → mint WNUSD
    app.post("/api/wnusd/mint", authenticate, async (req: Request, res: Response) => {
      try {
        const user   = (req as any).user;
        const userId = user.id;
        const satAmount = parseInt(req.body.satAmount, 10);
        if (!satAmount || satAmount < 10_000) return res.status(400).json({ error: "Minimum 10,000 sats to mint" });

        const { db } = await import("./db");
        const { lightningWallets, wallets } = await import("@shared/schema");
        const { eq, sql: S } = await import("drizzle-orm");

        const btcUsd   = await fetchBtcForWnusd();
        const satUsd   = btcUsd / SATS_PER_BTC;
        const nxtEquiv = satAmount / SATS_PER_NXT;
        const nxtFee   = parseFloat((nxtEquiv * MINT_FEE_RATE).toFixed(8));
        const colUsd   = satAmount * satUsd;
        const wnusdOut = parseFloat((colUsd / COL_RATIO).toFixed(8));
        const colRatio = COL_RATIO * 100;

        // Check balances
        const [lw] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId));
        if (!lw) return res.status(400).json({ error: "No lightning wallet found" });
        if (lw.satsBalance < satAmount) return res.status(400).json({ error: `Insufficient sats — have ${lw.satsBalance.toLocaleString()}, need ${satAmount.toLocaleString()}` });

        const [nxtWallet] = await db.select().from(wallets).where(eq(wallets.userId, userId));
        if (!nxtWallet) return res.status(400).json({ error: "No NXT wallet found" });
        const nxtBalance = parseFloat(nxtWallet.balance);
        if (nxtBalance < nxtFee) return res.status(400).json({ error: `Insufficient NXT for fee — have ${nxtBalance.toFixed(4)}, need ${nxtFee.toFixed(4)}` });

        const posId = crypto.randomUUID();
        const txId  = crypto.randomUUID();
        const otId  = crypto.randomUUID();

        await db.transaction(async (tx) => {
          // 1. Deduct sats from lightning wallet
          await changeLegacySats(tx, userId, -satAmount);

          // 2. Deduct NXT fee from NXT wallet and credit it to the public reserve (previously recorded but credited to no wallet)
          await changeLegacyNxt(tx, userId, -nxtFee); await changeLegacyNxt(tx, PUBLIC_RESERVE_USER_ID, nxtFee);

          // 3. Insert orbital_treasury record (ordinal_nxt_units = NXT fee × 1e8)
          const ordinalUnits = Math.round(nxtFee * 1e8);
          await tx.execute(S`
            INSERT INTO orbital_treasury
              (id, source_record_id, source_label, source_wavelength_nm, source_frequency_hz,
               source_psi_channel, source_band, ordinal_nxt_units, operation_type, deposited_by, memo)
            VALUES
              (${otId}, ${posId}, ${'WNUSD_MINT fee from ' + user.username},
               ${580.0}, ${5.17e14}, ${'Ψ(0,0,H)'}, ${'USER'},
               ${ordinalUnits}, ${'WNUSD_MINT'}, ${user.username},
               ${'WNUSD mint fee: ' + nxtFee.toFixed(8) + ' NXT from ' + satAmount.toLocaleString() + ' sats collateral'})
          `);

          // 4. Create position
          await tx.execute(S`
            INSERT INTO wnusd_positions
              (id, user_id, collateral_sats, nxt_fee_sent, wnusd_minted,
               status, col_ratio_pct, btc_usd_at_mint, opened_at, updated_at)
            VALUES
              (${posId}, ${userId}, ${satAmount}, ${nxtFee.toFixed(8)},
               ${wnusdOut.toFixed(8)}, ${'active'}, ${colRatio.toFixed(2)},
               ${btcUsd.toFixed(2)}, now(), now())
          `);

          // 5. Record transaction
          await tx.execute(S`
            INSERT INTO wnusd_transactions
              (id, user_id, position_id, type, sats_delta, wnusd_delta,
               nxt_fee, col_ratio_pct, btc_usd_at_time, created_at)
            VALUES
              (${txId}, ${userId}, ${posId}, ${'mint'}, ${satAmount},
               ${wnusdOut.toFixed(8)}, ${nxtFee.toFixed(8)},
               ${colRatio.toFixed(2)}, ${btcUsd.toFixed(2)}, now())
          `);

          // 6. Log audit
          await tx.execute(S`
            INSERT INTO audit_logs (id, user_id, action, resource, resource_id, details, status)
            VALUES (gen_random_uuid()::varchar, ${userId}, ${'wnusd_mint'}, ${'wnusd'}, ${posId},
              ${JSON.stringify({ satAmount, nxtFee, wnusdOut, btcUsd, colRatio })}::jsonb, ${'success'})
          `);
        });

        res.json({ ok: true, positionId: posId, wnusdMinted: wnusdOut, satAmount, nxtFee, colRatioPct: colRatio, btcUsd });
      } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

    // POST /api/wnusd/redeem — burn WNUSD → unlock sats back to lightning wallet
    app.post("/api/wnusd/redeem", authenticate, async (req: Request, res: Response) => {
      try {
        const user      = (req as any).user;
        const userId    = user.id;
        const { positionId } = req.body;
        if (!positionId) return res.status(400).json({ error: "positionId required" });

        const { db } = await import("./db");
        const { lightningWallets } = await import("@shared/schema");
        const { eq, sql: S } = await import("drizzle-orm");

        const posRows = await db.execute(S`
          SELECT * FROM wnusd_positions WHERE id = ${positionId} AND user_id = ${userId}
        `);
        const pos = (posRows.rows as any[])[0];
        if (!pos) return res.status(404).json({ error: "Position not found" });
        if (pos.status !== "active") return res.status(400).json({ error: "Position is not active" });
        if (pos.stake_id != null) return res.status(409).json({ error: "Stake-backed collateral must be returned through unstaking, not redeemed twice." });

        // A position's nominal sat-equivalent value is not proof of a sats debit.
        // Admit only the atomic mint path with its debit journal and committed
        // request receipt. Old/bundle positions need separate review, never backfill.
        const backing = await db.execute(S`
          SELECT a.id FROM audit_logs a
          JOIN audit_logs d ON d.resource_id=a.resource_id AND d.user_id=a.user_id
          WHERE a.user_id=${userId} AND a.action='legacy_wallet_request' AND a.status='success'
            AND a.details->'response'->>'positionId'=${positionId}
            AND a.details->'response'->>'satAmount'=${String(pos.collateral_sats)}
            AND d.action='legacy_wallet_delta' AND d.status='success'
            AND d.details->>'route'='POST:/api/wnusd/mint'
            AND (d.details->>'delta')::numeric = -${String(pos.collateral_sats)}::numeric
          LIMIT 1
        `);
        if (!backing.rows.length) return res.status(409).json({
          code:"COLLATERAL_EVIDENCE_REQUIRED",
          error:"Sats redemption is paused for this position: an atomic sats debit receipt is required. Obtain a separate evidence review and approval; no assets were returned.",
        });

        const collateral = Number(pos.collateral_sats);
        const wnusd      = parseFloat(pos.wnusd_minted);
        const btcUsd     = await fetchBtcForWnusd();
        const satUsd     = btcUsd / SATS_PER_BTC;
        const colUsd     = collateral * satUsd;
        const liveRatio  = wnusd > 0 ? (colUsd / wnusd) * 100 : 0;
        const txId       = crypto.randomUUID();

        const [lw] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId));
        if (!lw) return res.status(400).json({ error: "Lightning wallet not found" });

        await db.transaction(async (tx) => {
          // 1. Mark position redeemed
          await tx.execute(S`
            UPDATE wnusd_positions SET status = 'redeemed', updated_at = now()
            WHERE id = ${positionId}
          `);
          // 2. Return collateral sats
          await changeLegacySats(tx, userId, collateral);
          // 3. Record redemption
          await tx.execute(S`
            INSERT INTO wnusd_transactions
              (id, user_id, position_id, type, sats_delta, wnusd_delta,
               nxt_fee, col_ratio_pct, btc_usd_at_time, created_at)
            VALUES
              (${txId}, ${userId}, ${positionId}, ${'redeem'}, ${-collateral},
               ${(-wnusd).toFixed(8)}, ${'0'}, ${liveRatio.toFixed(2)}, ${btcUsd.toFixed(2)}, now())
          `);
          // 4. Audit
          await tx.execute(S`
            INSERT INTO audit_logs (id, user_id, action, resource, resource_id, details, status)
            VALUES (gen_random_uuid()::varchar, ${userId}, ${'wnusd_redeem'}, ${'wnusd'}, ${positionId},
              ${JSON.stringify({ collateral, wnusd, btcUsd })}::jsonb, ${'success'})
          `);
        });

        res.json({ ok: true, satsReturned: collateral, wnusdBurned: wnusd, positionId });
      } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

    // POST /api/wnusd/backfill — create missing WNUSD positions for existing stakes (no NXT charge)
    app.post("/api/wnusd/backfill", authenticate, async (req: Request, res: Response) => {
      try {
        const userId  = (req as any).user.id;
        const { db }  = await import("./db");
        const { sql: S } = await import("drizzle-orm");
        const btcUsd  = await fetchBtcForWnusd();
        const satUsd  = btcUsd / 100_000_000;
        const COL     = 1.5;

        // All active stakes for this user
        const stakes = await db.execute(S`
          SELECT id, amount_sats FROM sats_stakes
          WHERE user_id = ${userId} AND status = 'active'
          ORDER BY id ASC
        `);

        // Stakes already linked to a position
        const linked = await db.execute(S`
          SELECT stake_id FROM wnusd_positions
          WHERE user_id = ${userId} AND stake_id IS NOT NULL
        `);
        const linkedIds = new Set((linked.rows as any[]).map(r => r.stake_id));

        const missing = (stakes.rows as any[]).filter(s => !linkedIds.has(s.id));

        let created = 0;
        for (const stake of missing) {
          const sats    = Number(stake.amount_sats);
          const colUsd  = sats * satUsd;
          const wnusd   = parseFloat((colUsd / COL).toFixed(8));
          const posId   = crypto.randomUUID();
          const txId    = crypto.randomUUID();

          await db.execute(S`
            INSERT INTO wnusd_positions
              (id, user_id, collateral_sats, nxt_fee_sent, wnusd_minted,
               status, col_ratio_pct, btc_usd_at_mint, opened_at, updated_at, stake_id)
            VALUES
              (${posId}, ${userId}, ${sats}, ${"0.00000000"},
               ${wnusd.toFixed(8)}, ${"active"}, ${"150.00"},
               ${btcUsd.toFixed(2)}, now(), now(), ${stake.id})
          `);

          await db.execute(S`
            INSERT INTO wnusd_transactions
              (id, user_id, position_id, type, sats_delta, wnusd_delta,
               nxt_fee, col_ratio_pct, btc_usd_at_time, created_at)
            VALUES
              (${txId}, ${userId}, ${posId}, ${"backfill"}, ${sats},
               ${wnusd.toFixed(8)}, ${"0.00000000"}, ${"150.00"},
               ${btcUsd.toFixed(2)}, now())
          `);

          created++;
        }

        res.json({ ok: true, created, skipped: linkedIds.size, btcUsd,
          message: `${created} position(s) backfilled from existing stakes` });
      } catch (err: any) { res.status(500).json({ error: err.message }); }
    });

    // GET /api/wnusd/stats — global circulating supply for stablecoin/stats
    app.get("/api/wnusd/supply", async (_req: Request, res: Response) => {
      try {
        const { db } = await import("./db");
        const { sql: S } = await import("drizzle-orm");
        const r = await db.execute(S`
          SELECT COALESCE(SUM(wnusd_minted::numeric), 0) AS total_minted,
                 COALESCE(SUM(collateral_sats), 0) AS total_collateral,
                 COUNT(*) AS position_count
          FROM wnusd_positions WHERE status = 'active'
        `);
        const row = (r.rows as any[])[0];
        res.json({ ok: true, totalMinted: parseFloat(row.total_minted), totalCollateralSats: Number(row.total_collateral), positionCount: Number(row.position_count) });
      } catch (err: any) { res.status(500).json({ error: err.message }); }
    });
  }

  // ── Lightning Payment Queue auto-processor — runs every 60s, drains queued invoices ──
  if (automaticFinancialJobsAllowed(process.env.NODE_ENV)) {
    setInterval(() => { processBatchQueue().catch(() => {}); }, 60_000);
    console.log("[LN Queue] Auto-processor started — retrying queued invoices every 60s");
  } else {
    console.info("[Development safety] Lightning queue auto-processor paused.");
  }

  // ── Mempool fee-alert loop — runs every 5 min, sends Telegram alert when fees drop ──
  setInterval(async () => {
    try {
      const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
      if (!TG_TOKEN || _feeAlertSubs.size === 0) return;
      const mp = await _fetchLiveMempool();
      if (!mp) return;
      const isLow = (mp.medium ?? 999) <= 5;
      if (isLow && !_prevFeesWereLow && Date.now() - _lastFeeAlertSentAt > 3_600_000) {
        const msg = `🟢 *Bitcoin fees are low right now!*\n\n⚡ Current rate: *${mp.medium} sat/vB* (Economy: ${mp.slow} sat/vB)\n💡 Good time to withdraw sats to BTC or top up your balance.\n\n→ Open NexusOS Wallet to act now.`;
        for (const chatId of Array.from(_feeAlertSubs)) {
          try {
            await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: chatId, text: msg, parse_mode: "Markdown" }),
              signal: AbortSignal.timeout(5_000),
            });
          } catch { /* non-fatal per-subscriber */ }
        }
        _lastFeeAlertSentAt = Date.now();
        console.log(`[FEE ALERT] Low-fee alert sent to ${_feeAlertSubs.size} subscriber(s) at ${mp.medium} sat/vB`);
      }
      _prevFeesWereLow = isLow;
    } catch { /* non-fatal */ }
  }, 5 * 60_000);

  // ── wSATS — Wrapped Sats ───────────────────────────────────────────────────
  // Mint: lock sats 1:1 → receive wSATS. Tiny NXT fee to orbital_treasury.
  // Redeem: burn wSATS → sats returned to lightning wallet.
  // wSATS pairs with NXWV on the wsats-nxwv LP pool.

  const WSATS_MINT_FEE_RATE = 0.001;  // 0.1% of NXT equivalent
  const WSATS_MIN_SATS      = 1_000;  // minimum 1,000 sats to wrap
  const WSATS_SATS_PER_NXT  = 1_000;

  // GET /api/wsats/positions
  app.get("/api/wsats/positions", authenticate, async (req, res) => {
    try {
      const { db } = await import("./db");
      const { wSatsPositions } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const rows = await db.select().from(wSatsPositions)
        .where(eq(wSatsPositions.userId, req.user!.id));
      const totalMinted = rows.filter(r => r.status === "active")
        .reduce((a, r) => a + r.wsatsMinted, 0);
      res.json({ positions: rows, totalMinted });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/wsats/mint
  app.post("/api/wsats/mint", authenticate, async (req: Request, res: Response) => {
    try {
      const user   = (req as any).user;
      const userId = user.id;
      const satAmount = parseInt(req.body.satAmount, 10);
      if (!satAmount || satAmount < WSATS_MIN_SATS)
        return res.status(400).json({ error: `Minimum ${WSATS_MIN_SATS.toLocaleString()} sats to wrap` });

      const { db } = await import("./db");
      const { lightningWallets, wallets, wSatsPositions, wSatsTransactions } = await import("@shared/schema");
      const { eq, sql: S } = await import("drizzle-orm");

      const [lw] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId));
      if (!lw || lw.satsBalance < satAmount)
        return res.status(400).json({ error: `Insufficient sats — have ${(lw?.satsBalance ?? 0).toLocaleString()}, need ${satAmount.toLocaleString()}` });

      const nxtEquiv = satAmount / WSATS_SATS_PER_NXT;
      const nxtFee   = parseFloat((nxtEquiv * WSATS_MINT_FEE_RATE).toFixed(8));

      const [nxtWallet] = await db.select().from(wallets).where(eq(wallets.userId, userId));
      if (!nxtWallet || parseFloat(nxtWallet.balance) < nxtFee)
        return res.status(400).json({ error: `Insufficient NXT for fee — need ${nxtFee.toFixed(4)} NXT` });

      const posId = crypto.randomUUID();
      const txId  = crypto.randomUUID();
      const otId  = crypto.randomUUID();

      await db.transaction(async (tx) => {
        // 1. Deduct sats from lightning wallet
        await changeLegacySats(tx, userId, -satAmount);

        // 2. Deduct NXT fee and credit it to the public reserve (previously recorded but credited to no wallet)
        await changeLegacyNxt(tx, userId, -nxtFee); await changeLegacyNxt(tx, PUBLIC_RESERVE_USER_ID, nxtFee);

        // 3. Orbital treasury entry (NXT fee — never burned)
        const ordinalUnits = Math.round(nxtFee * 1e8);
        await tx.execute(S`
          INSERT INTO orbital_treasury
            (id, source_record_id, source_label, source_wavelength_nm, source_frequency_hz,
             source_psi_channel, source_band, ordinal_nxt_units, operation_type, deposited_by, memo)
          VALUES
            (${otId}, ${posId}, ${'wSATS_MINT fee from ' + user.username},
             ${580.0}, ${5.17e14}, ${'Ψ(0,0,H)'}, ${'USER'},
             ${ordinalUnits}, ${'WSATS_MINT'}, ${user.username},
             ${'wSATS mint fee: ' + nxtFee.toFixed(8) + ' NXT from ' + satAmount.toLocaleString() + ' sats'})
        `);

        // 4. Create wSATS position
        await tx.execute(S`
          INSERT INTO wsats_positions (id, user_id, sats_locked, wsats_minted, nxt_fee_sent, status, opened_at, updated_at)
          VALUES (${posId}, ${userId}, ${satAmount}, ${satAmount}, ${nxtFee.toFixed(8)}, ${'active'}, now(), now())
        `);

        // 5. Record transaction
        await tx.execute(S`
          INSERT INTO wsats_transactions (id, user_id, position_id, type, sats_delta, wsats_delta, nxt_fee, created_at)
          VALUES (${txId}, ${userId}, ${posId}, ${'mint'}, ${satAmount}, ${satAmount}, ${nxtFee.toFixed(8)}, now())
        `);
      });

      res.json({ ok: true, positionId: posId, wsatsMinted: satAmount, satAmount, nxtFee });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/wsats/redeem
  app.post("/api/wsats/redeem", authenticate, async (req: Request, res: Response) => {
    try {
      const user   = (req as any).user;
      const userId = user.id;
      const { positionId } = req.body;
      if (!positionId) return res.status(400).json({ error: "positionId required" });

      const { db } = await import("./db");
      const { lightningWallets, wSatsPositions, wSatsTransactions } = await import("@shared/schema");
      const { eq, sql: S } = await import("drizzle-orm");

      const [pos] = await db.select().from(wSatsPositions)
        .where(eq(wSatsPositions.id, positionId));
      if (!pos || pos.userId !== userId) return res.status(404).json({ error: "Position not found" });
      if (pos.status !== "active")       return res.status(400).json({ error: "Position already redeemed" });

      const satsBack = pos.satsLocked;
      const txId     = crypto.randomUUID();

      const [lw] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, userId));
      if (!lw) return res.status(400).json({ error: "Lightning wallet not found" });

      await db.transaction(async (tx) => {
        // Return sats
        await changeLegacySats(tx, userId, satsBack);

        // Close position
        await tx.update(wSatsPositions)
          .set({ status: "redeemed", updatedAt: new Date() })
          .where(eq(wSatsPositions.id, positionId));

        // Log
        await tx.execute(S`
          INSERT INTO wsats_transactions (id, user_id, position_id, type, sats_delta, wsats_delta, nxt_fee, created_at)
          VALUES (${txId}, ${userId}, ${positionId}, ${'redeem'}, ${-satsBack}, ${-pos.wsatsMinted}, ${'0'}, now())
        `);
      });

      res.json({ ok: true, satsReturned: satsBack, wsatsBurned: pos.wsatsMinted });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Liquidity Pools ────────────────────────────────────────────────────────

  // GET /api/lp/pools — list all pools (public)
  app.get("/api/lp/pools", async (_req, res) => {
    try { res.json(await lpPools.getPools()); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/lp/positions — authenticated user's LP positions
  app.get("/api/lp/positions", authenticate, async (req, res) => {
    try { res.json(await lpPools.getUserPositions(req.user!.id)); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/lp/quote?poolId=nxt-sats&tokenIn=A&amountIn=1000
  app.get("/api/lp/quote", async (req, res) => {
    try {
      const { poolId, tokenIn, amountIn } = req.query as Record<string, string>;
      if (!poolId || !tokenIn || !amountIn) return res.status(400).json({ error: "poolId, tokenIn, amountIn required" });
      if (tokenIn !== "A" && tokenIn !== "B") return res.status(400).json({ error: "tokenIn must be A or B" });
      const q = await lpPools.quoteSwap(poolId, tokenIn as "A" | "B", parseInt(amountIn));
      res.json(q);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/lp/add — add liquidity
  app.post("/api/lp/add", authenticate, async (req, res) => {
    try {
      const { poolId, amountA, amountB } = req.body;
      if (!poolId || !amountA || !amountB) return res.status(400).json({ error: "poolId, amountA, amountB required" });
      const pool = await lpPools.getPool(poolId);
      if (!pool) return res.status(404).json({ error: "Pool not found" });

      // Deduct from user wallets — NXT-SATS pool uses lightning sats for B, NXT for A
      // NXT-WNUSD pool uses NXT for A, WNUSD (in sats) for B
      const { db } = await import("./db");
      const { wallets, lightningWallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      if (pool.tokenA === "NXT") {
        const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
        if (!wallet) return res.status(400).json({ error: "NXT wallet not found" });
        const nxtBal = parseFloat(wallet.balance);
        const nxtNeeded = amountA / 1e8;
        if (nxtBal < nxtNeeded) return res.status(400).json({ error: `Insufficient NXT balance (have ${nxtBal.toFixed(4)}, need ${nxtNeeded.toFixed(4)})` });
        await changeLegacyNxt(db, req.user!.id, -nxtNeeded);
      }

      if (pool.tokenB === "SATS") {
        const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));
        if (!lnWallet) return res.status(400).json({ error: "Lightning wallet not found" });
        if (lnWallet.satsBalance < amountB) return res.status(400).json({ error: `Insufficient sats (have ${lnWallet.satsBalance}, need ${amountB})` });
        await changeLegacySats(db, req.user!.id, -amountB);
      }

      const result = await lpPools.addLiquidity(req.user!.id, poolId, amountA, amountB);
      res.json(result);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/lp/remove — remove liquidity
  app.post("/api/lp/remove", authenticate, async (req, res) => {
    try {
      const { poolId, lpTokens } = req.body;
      if (!poolId || !lpTokens) return res.status(400).json({ error: "poolId and lpTokens required" });
      const pool = await lpPools.getPool(poolId);
      if (!pool) return res.status(404).json({ error: "Pool not found" });

      const result = await lpPools.removeLiquidity(req.user!.id, poolId, lpTokens);

      // Credit back to user wallets
      const { db } = await import("./db");
      const { wallets, lightningWallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      if (pool.tokenA === "NXT" && result.amountA > 0) {
        const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
        if (wallet) {
          const nxtCredit = result.amountA / 1e8;
          await changeLegacyNxt(db, req.user!.id, nxtCredit);
        } else { throw new Error("NXT wallet missing; liquidity removal rolled back"); }
      }

      if (pool.tokenB === "SATS" && result.amountB > 0) {
        const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));
        if (lnWallet) {
          await changeLegacySats(db, req.user!.id, result.amountB);
        } else { throw new Error("Sats wallet missing; liquidity removal rolled back"); }
      }

      res.json(result);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/lp/swap — execute a swap (no wallet deduction for MVP — pools are self-contained)
  app.post("/api/lp/swap", authenticate, async (req, res) => {
    try {
      const { poolId, tokenIn, amountIn } = req.body;
      if (!poolId || !tokenIn || !amountIn) return res.status(400).json({ error: "poolId, tokenIn, amountIn required" });
      if (tokenIn !== "A" && tokenIn !== "B") return res.status(400).json({ error: "tokenIn must be A or B" });
      const pool = await lpPools.getPool(poolId);
      if (!pool) return res.status(404).json({ error: "Pool not found" });

      // Deduct tokenIn from user wallet
      const { db } = await import("./db");
      const { wallets, lightningWallets } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      const inToken  = tokenIn === "A" ? pool.tokenA : pool.tokenB;
      const outToken = tokenIn === "A" ? pool.tokenB : pool.tokenA;

      if (inToken === "NXT") {
        const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
        if (!wallet) return res.status(400).json({ error: "NXT wallet not found" });
        const nxtNeeded = amountIn / 1e8;
        if (parseFloat(wallet.balance) < nxtNeeded) return res.status(400).json({ error: "Insufficient NXT balance" });
        await changeLegacyNxt(db, req.user!.id, -nxtNeeded);
      } else if (inToken === "SATS") {
        const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));
        if (!lnWallet || lnWallet.satsBalance < amountIn) return res.status(400).json({ error: "Insufficient sats" });
        await changeLegacySats(db, req.user!.id, -amountIn);
      }

      const result = await lpPools.swap(poolId, tokenIn as "A" | "B", amountIn);

      // Credit tokenOut to user wallet
      if (outToken === "NXT" && result.amountOut > 0) {
        const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
        if (!wallet) throw new Error("NXT wallet missing; swap rolled back");
        await changeLegacyNxt(db, req.user!.id, result.amountOut / 1e8);
      } else if (outToken === "SATS" && result.amountOut > 0) {
        const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));
        if (!lnWallet) throw new Error("Sats wallet missing; swap rolled back");
        await changeLegacySats(db, req.user!.id, result.amountOut);
      }

      res.json({ ...result, tokenIn: inToken, tokenOut: outToken });
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // ── Portfolio summary ──────────────────────────────────────────────────────

  // GET /api/portfolio/summary — aggregate balances for the portfolio page
  app.get("/api/portfolio/summary", authenticate, async (req, res) => {
    try {
      const { db } = await import("./db");
      const { wallets, lightningWallets, wnusdPositions, satsStakes, runeMints, runeSwaps, runeStakes } = await import("@shared/schema");
      const { eq, sql: sqlRaw, or } = await import("drizzle-orm");

      const [wallet]   = await db.select().from(wallets).where(eq(wallets.userId, req.user!.id));
      const [lnWallet] = await db.select().from(lightningWallets).where(eq(lightningWallets.userId, req.user!.id));

      const activeWnusd = await db.select().from(wnusdPositions)
        .where(eq(wnusdPositions.userId, req.user!.id));
      const wnusdBalance = activeWnusd
        .filter(p => p.status === "active")
        .reduce((a, p) => a + parseFloat(p.wnusdMinted), 0);

      // Staked sats + pending NXT yield — active positions only
      const { and: andOp } = await import("drizzle-orm");
      const [stakeRow] = await db.select({
        totalSats:  sqlRaw<string>`coalesce(sum(amount_sats), 0)`,
        totalYield: sqlRaw<string>`coalesce(sum(nxt_yield), 0)`,
        count:      sqlRaw<string>`count(*)`,
      }).from(satsStakes).where(andOp(eq(satsStakes.userId, req.user!.id), eq(satsStakes.status, "active")));
      const satsStaked      = Number(stakeRow?.totalSats  ?? 0);
      const nxtYieldPending = stakeRow?.totalYield ?? "0";
      const stakeCount      = Number(stakeRow?.count ?? 0);

      // ── NXWV holdings aggregation ──────────────────────────────────────────
      // Source 1: rune_mints (NXT paid → NXWV delivered)
      const mints = await db.select().from(runeMints)
        .where(eq(runeMints.userId, req.user!.id));
      const SATS_PER_NXT = 1_000;
      const NXWV_PER_SAT_MINT = 1_000_000; // 1 sat = 1,000,000 NXWV — 21T supply = 21M sats

      // Aggregate fulfilled mint orders
      const mintHoldings = mints
        .filter(m => ["delivered", "credited", "completed"].includes(m.status))
        .reduce((a, m) => ({
          nxwv:      a.nxwv + m.runeAmount,
          satsCost:  a.satsCost + parseFloat(m.nxtPaid) * SATS_PER_NXT,
          firstAt:   a.firstAt ? (new Date(m.createdAt) < a.firstAt ? new Date(m.createdAt) : a.firstAt) : new Date(m.createdAt),
        }), { nxwv: 0, satsCost: 0, firstAt: null as Date | null });

      // Source 2: rune_swaps direction=nxt_to_rune (pipeline or direct swap)
      const swaps = await db.select().from(runeSwaps)
        .where(eq(runeSwaps.userId, req.user!.id));
      const swapHoldings = swaps
        .filter(s => s.direction === "nxt_to_rune" && ["queued", "delivered", "completed"].includes(s.status))
        .reduce((a, s) => ({
          nxwv:     a.nxwv + s.runeAmount,
          satsCost: a.satsCost + Math.ceil(s.runeAmount / NXWV_PER_SAT_MINT),
          firstAt:  a.firstAt ? (new Date(s.createdAt) < a.firstAt ? new Date(s.createdAt) : a.firstAt) : new Date(s.createdAt),
        }), { nxwv: 0, satsCost: 0, firstAt: null as Date | null });

      // Source 3: rune_stakes (NXWV staked → NXT yield)
      const stakes = await db.select().from(runeStakes)
        .where(eq(runeStakes.userId, req.user!.id));
      const activeRuneStakes = stakes.filter(s => s.status === "active");
      const stakedNxwv    = activeRuneStakes.reduce((a, s) => a + s.runeAmount, 0);
      const nxwvYieldEarned = stakes.reduce((a, s) => a + parseFloat(s.nxtEarned), 0);
      const nxwvYieldClaimed = stakes.reduce((a, s) => a + parseFloat(s.nxtClaimed), 0);

      const totalNxwv     = mintHoldings.nxwv + swapHoldings.nxwv;
      const totalSatsCost = mintHoldings.satsCost + swapHoldings.satsCost;
      const firstAcquired = mintHoldings.firstAt || swapHoldings.firstAt;

      // Fetch BTC/USD price
      let btcUsd = 65_000;
      try {
        const priceRes = await fetch("https://mempool.space/api/v1/prices");
        if (priceRes.ok) {
          const p = await priceRes.json();
          btcUsd = p.USD ?? 65_000;
        }
      } catch { /* use default */ }

      // NXWV current market value at 1 sat = 1,000,000 NXWV
      const nxwvCurrentSats = Math.floor(totalNxwv / NXWV_PER_SAT_MINT);
      const nxwvCostUsd     = totalSatsCost / 100_000_000 * btcUsd;
      const nxwvCurrentUsd  = nxwvCurrentSats / 100_000_000 * btcUsd;
      const nxwvGainSats    = nxwvCurrentSats - totalSatsCost;
      const nxwvGainPct     = totalSatsCost > 0
        ? ((nxwvCurrentSats - totalSatsCost) / totalSatsCost) * 100
        : 0;

      res.json({
        nxtBalance:     wallet?.balance ?? "0",
        nxtAddress:     wallet?.address ?? "",
        satsBalance:    lnWallet?.satsBalance ?? 0,
        satsStaked,
        nxtYieldPending,
        stakeCount,
        wnusdBalance:   wnusdBalance.toFixed(2),
        btcUsd,
        // ── NXWV disclosure ──
        nxwv: {
          total:          totalNxwv,
          staked:         stakedNxwv,
          liquid:         Math.max(0, totalNxwv - stakedNxwv),
          satsCostBasis:  totalSatsCost,
          currentSats:    nxwvCurrentSats,
          costUsd:        nxwvCostUsd,
          currentUsd:     nxwvCurrentUsd,
          gainSats:       nxwvGainSats,
          gainPct:        nxwvGainPct,
          yieldEarned:    nxwvYieldEarned,
          yieldClaimed:   nxwvYieldClaimed,
          yieldPending:   nxwvYieldEarned - nxwvYieldClaimed,
          nxwvPerSat:     NXWV_PER_SAT_MINT,
          firstAcquired:  firstAcquired?.toISOString() ?? null,
          stakeCount:     activeRuneStakes.length,
        },
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── NXT Airdrop ────────────────────────────────────────────────────────────

  // GET /api/airdrop/campaigns — list active/upcoming campaigns (public)
  app.get("/api/airdrop/campaigns", async (_req, res) => {
    try {
      const { db } = await import("./db");
      const { airdropCampaigns } = await import("@shared/schema");
      const { inArray } = await import("drizzle-orm");
      const campaigns = await db.select().from(airdropCampaigns)
        .where(inArray(airdropCampaigns.status, ["active", "paused"]));
      res.json(campaigns);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/airdrop/stats — aggregate stats (public)
  app.get("/api/airdrop/stats", async (_req, res) => {
    try {
      const { db } = await import("./db");
      const { airdropCampaigns, airdropClaims } = await import("@shared/schema");
      const { sum, count, inArray } = await import("drizzle-orm");

      const [poolRow] = await db.select({
        totalPool:    sum(airdropCampaigns.totalNxtPool),
        totalClaimed: sum(airdropCampaigns.claimedNxt),
        totalClaims:  count(airdropCampaigns.id),
      }).from(airdropCampaigns).where(inArray(airdropCampaigns.status, ["active", "paused", "exhausted"]));

      const [claimantsRow] = await db.select({ n: count(airdropClaims.id) }).from(airdropClaims);

      const totalPool      = parseFloat(poolRow?.totalPool    ?? "0");
      const totalDistrib   = parseFloat(poolRow?.totalClaimed ?? "0");
      const poolRemaining  = Math.max(0, totalPool - totalDistrib);

      res.json({
        totalDistributed: totalDistrib.toFixed(8),
        totalClaimants:   claimantsRow?.n ?? 0,
        poolRemaining:    poolRemaining.toFixed(8),
        campaignCount:    poolRow?.totalClaims ?? 0,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/airdrop/my-claims — authenticated user's claim history
  app.get("/api/airdrop/my-claims", authenticate, async (req, res) => {
    try {
      const { db } = await import("./db");
      const { airdropClaims, airdropCampaigns } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");

      const claims = await db.select().from(airdropClaims)
        .where(eq(airdropClaims.userId, req.user!.id));

      // Enrich with campaign title
      const campaignIds = Array.from(new Set(claims.map(c => c.campaignId)));
      const camps = campaignIds.length
        ? await db.select({ id: airdropCampaigns.id, title: airdropCampaigns.title, emoji: airdropCampaigns.emoji })
            .from(airdropCampaigns)
        : [];
      const campMap = Object.fromEntries(camps.map(c => [c.id, c]));

      res.json(claims.map(c => ({ ...c, campaign: campMap[c.campaignId] ?? null })));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/airdrop/campaigns — create a campaign (any authenticated user; genesis wallet is the funder)
  app.post("/api/airdrop/campaigns", authenticate, async (req, res) => {
    try {
      const { title, description, emoji, perClaimNxt, maxClaims, endsAt, requirements } = req.body;
      if (!title || !description || !perClaimNxt || !maxClaims)
        return res.status(400).json({ error: "title, description, perClaimNxt, maxClaims required" });

      const perClaim = parseFloat(perClaimNxt);
      const max      = parseInt(maxClaims);
      if (perClaim <= 0 || max <= 0)
        return res.status(400).json({ error: "perClaimNxt and maxClaims must be positive" });

      const NXT_CAMPAIGN_CEILING = 85_000_000; // 85M NXT = 85B sats
      if (perClaim * max > NXT_CAMPAIGN_CEILING)
        return res.status(400).json({ error: `Total pool (${(perClaim * max).toLocaleString()} NXT) exceeds the 85M NXT campaign ceiling` });

      const totalPool = perClaim * max;

      // Verify genesis wallet has enough
      const genesisWallet = await storage.getWalletByAddress(GENESIS_EXECUTION_ADDRESS);
      if (!genesisWallet) return res.status(503).json({ error: "Genesis wallet unavailable" });
      if (parseFloat(genesisWallet.balance) < totalPool)
        return res.status(400).json({ error: `Genesis wallet has insufficient NXT (need ${totalPool.toFixed(2)})` });

      const { db } = await import("./db");
      const { airdropCampaigns } = await import("@shared/schema");

      const [campaign] = await db.insert(airdropCampaigns).values({
        title,
        description,
        emoji:        emoji ?? "🎁",
        totalNxtPool: totalPool.toFixed(8),
        perClaimNxt:  perClaim.toFixed(8),
        maxClaims:    max,
        status:       "active",
        requirements: requirements ?? [],
        endsAt:       endsAt ? new Date(endsAt) : null,
      }).returning();

      console.log(`[Airdrop] Campaign #${campaign.id} created — "${title}" · ${perClaim} NXT × ${max} = ${totalPool} NXT`);
      res.json(campaign);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // POST /api/airdrop/claim/:id — claim NXT from a campaign
  app.post("/api/airdrop/claim/:id", authenticate, async (req, res) => {
    try {
      const campaignId = parseInt(req.params.id);
      if (!campaignId) return res.status(400).json({ error: "Invalid campaign id" });

      const { db } = await import("./db");
      const { airdropCampaigns, airdropClaims, wallets } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");

      // Load campaign
      const [campaign] = await db.select().from(airdropCampaigns).where(eq(airdropCampaigns.id, campaignId));
      if (!campaign)                          return res.status(404).json({ error: "Campaign not found" });
      if (campaign.status !== "active")       return res.status(400).json({ error: `Campaign is ${campaign.status}` });
      if (campaign.endsAt && new Date() > campaign.endsAt)
        return res.status(400).json({ error: "Campaign has ended" });
      if (campaign.claimsCount >= campaign.maxClaims)
        return res.status(400).json({ error: "Campaign exhausted — all NXT has been distributed" });

      // One claim per user per campaign
      const [existing] = await db.select().from(airdropClaims)
        .where(and(eq(airdropClaims.campaignId, campaignId), eq(airdropClaims.userId, req.user!.id)));
      if (existing) return res.status(409).json({ error: "You have already claimed this airdrop" });

      // Get user wallet
      const userWallet = await storage.getWallet(req.user!.id);
      if (!userWallet) return res.status(404).json({ error: "Wallet not found" });

      // Get genesis wallet (funder)
      const genesisWallet = await storage.getWalletByAddress(GENESIS_EXECUTION_ADDRESS);
      if (!genesisWallet) return res.status(503).json({ error: "Genesis wallet unavailable" });

      const perClaim  = parseFloat(campaign.perClaimNxt);
      const genBal    = parseFloat(genesisWallet.balance);
      if (genBal < perClaim) return res.status(400).json({ error: "Genesis wallet has insufficient NXT" });

      // Derive spectral channel for the claim
      const wdm         = req.user!.spectralWdm        ?? 200;
      const oam         = req.user!.spectralOam        ?? 25;
      const pol         = (req.user as any).spectralPol ?? "H";
      const wavelengthNm = parseFloat((380 + (wdm / 256) * 400).toFixed(4));
      const frequencyHz  = (3e8) / (wavelengthNm * 1e-9);
      const energyJ      = 6.626e-34 * frequencyHz;
      const psiChannel   = `Ψ(${wdm},${oam},${pol})`;

      // Transfer NXT: Genesis → User (fee-free by constitutional exemption)
      await storage.updateWalletBalance(genesisWallet.id, (genBal - perClaim).toFixed(8));
      await storage.updateWalletBalance(userWallet.id, (parseFloat(userWallet.balance) + perClaim).toFixed(8));

      // Record transaction
      const tx = await storage.createTransaction({
        fromWalletId: genesisWallet.id,
        toWalletId:   userWallet.id,
        amount:       perClaim.toFixed(8),
        fee:          "0.00000000",
        type:         "airdrop_claim",
        wavelength:   wavelengthNm.toString(),
        frequency:    frequencyHz.toFixed(2),
        energyCost:   energyJ.toExponential(8),
        metadata: {
          campaignId,
          campaignTitle: campaign.title,
          psiChannel,
          walletAddress: userWallet.address,
          timestamp: new Date().toISOString(),
          source: "nexusos_airdrop",
        },
      });
      await storage.updateTransactionStatus(tx.id, "confirmed");

      // Record claim
      const [claim] = await db.insert(airdropClaims).values({
        campaignId,
        userId:        req.user!.id,
        walletAddress: userWallet.address,
        amountNxt:     perClaim.toFixed(8),
        psiChannel,
        txId:          String(tx.id),
      }).returning();

      // Update campaign stats + auto-exhaust if maxed
      const newCount = campaign.claimsCount + 1;
      const newTotal = (parseFloat(campaign.claimedNxt) + perClaim).toFixed(8);
      const newStatus = newCount >= campaign.maxClaims ? "exhausted" : "active";
      await db.update(airdropCampaigns).set({
        claimsCount: newCount,
        claimedNxt:  newTotal,
        status:      newStatus,
      }).where(eq(airdropCampaigns.id, campaignId));

      console.log(`[Airdrop] Claim — user=${req.user!.username.slice(0,3)}*** campaign="${campaign.title}" amount=${perClaim} NXT Ψ=${psiChannel}`);

      // Fire event broadcast on every 10th claim
      if (newCount % 10 === 0) {
        campaignAgent.fireEventBroadcast({
          emoji: campaign.emoji ?? "🎁",
          title: `${campaign.title} — ${newCount} Claims Reached!`,
          body: `${newCount} NexusOS users have claimed their airdrop. ${campaign.maxClaims - newCount} spots remaining. Claim yours at wnsp.io/airdrop`,
          hashtags: ["NexusOS", "NXTAirdrop", "WNSP", "FreeNXT"],
        }).catch(() => {/* non-fatal */});
      }

      res.json({
        ok:            true,
        amountNxt:     perClaim.toFixed(8),
        walletAddress: userWallet.address,
        psiChannel,
        txId:          tx.id,
        claimId:       claim.id,
      });
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  // ── Event-driven broadcast ─────────────────────────────────────────────────

  // POST /api/campaign/broadcast — fire an event broadcast immediately
  app.post("/api/campaign/broadcast", authenticate, founderPostingOnly, async (req, res) => {
    try {
      const { emoji, title, body, hashtags } = req.body;
      if (!title || !body) return res.status(400).json({ error: "title and body required" });
      const result = await campaignAgent.fireEventBroadcast({
        emoji:    emoji ?? "📡",
        title,
        body,
        hashtags: hashtags ?? ["NexusOS", "WNSP"],
      });
      res.json({ ok: true, ...result });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ─────────────────────────────────────────────────────────────────────────────

  // ── Crowdfund Hub Routes ──────────────────────────────────────────────────────

  // GET /api/crowdfund/geyser-content — copy-ready Geyser campaign text
  app.get("/api/crowdfund/geyser-content", async (_req: Request, res: Response) => {
    res.json({
      title:       "NexusOS — Physics-Based Civilization OS & Photonic Hardware",
      tagline:     "Replacing cryptographic hashing with electromagnetic wave physics. 21T NXWV Rune sealed on Bitcoin. PHR-1 hardware prototype funding now.",
      description: `NexusOS is the foundational blueprint for a Kardashev Type I civilization built on the Theory of Compression States (Λ=hf/c²).

WHAT WE BUILT (live now):
• WNSP physics engine — replaces cryptographic hashing with Maxwell equation validation
• 51,200 orthogonal Ψ channels (256 WDM × 50 OAM × 2 pol × 2 N_Dir)
• WavelengthScript compiler + WNSP Virtual Machine (browser-native)
• NXT token wallet, P2P media, Lightning payments, governance
• NEXUS•WAVELENGTH (NXWV) — Bitcoin Rune 952596:379, 21 trillion supply, 1,000/1,000 mints sealed, zero premine

WHAT WE'RE FUNDING (Phase 1):
• PHR-1 resonator prototype — 144-turn bifilar coil
• Syncbox Controller firmware
• ZERO-G state demonstration (gravitational de-correlation)
• CZC catch basin hardware implementation
• First 25 Hardware Founder units manufactured

WHY THIS MATTERS:
Every CE lookup that today runs as a table scan in RAM will execute as a physical wavelength selection in a photonic waveguide (~2032). NexusOS is written in the language of the destination hardware. When photonic ASICs arrive, no rewrite is needed.

FULL DISCLOSURE:
• Whitepaper: wnsp.io/research-transparency
• Hardware spec (AGPL-3.0): wnsp.io/hardware-spec
• Tokenomics: wnsp.io/campaign
• Live demo: wnsp.io
• GitHub: github.com/nexusosdaily-code/NexusOS

OPEN SOURCE: AGPL-3.0. All code public. No hidden logic. No admin keys. No team premines.`,
      tags:        ["bitcoin", "photonics", "physics", "openSource", "hardware", "lightning", "nostr"],
      website:     "https://wnsp.io",
      github:      "https://github.com/nexusosdaily-code/NexusOS",
      geyserUrl:   "https://geyser.fund/create",
    });
  });

  // POST /api/crowdfund/zap-goal — publish NIP-75 Zap Goal to Nostr
  app.post("/api/crowdfund/zap-goal", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { title, description, goalSats, phase } = req.body;
      if (!goalSats || goalSats < 1000) return res.status(400).json({ error: "goalSats must be >= 1000" });

      // Get Lightning address from Alby
      let lightningAddr = "nexusos@getalby.com";
      try {
        const albyRes = await fetch("https://api.getalby.com/user/me", {
          headers: { Authorization: `Bearer ${process.env.ALBY_ACCESS_TOKEN}` },
        });
        const albyData = await albyRes.json();
        if (albyData.lightning_address) lightningAddr = albyData.lightning_address;
      } catch { /* use default */ }

      const phaseLabel = phase ?? "Phase 1 — PHR-1 Hardware Prototype";
      const goalTitle  = title ?? `NexusOS ${phaseLabel} Crowdfund`;
      const goalDesc   = description ?? `Fund the ${phaseLabel} of NexusOS — the physics-based civilization OS. AGPL-3.0 open source. Bitcoin-native. No investors — donations only. Full disclosure: wnsp.io/research-transparency | wnsp.io/hardware-spec`;

      const { publishZapGoal } = await import("./nostr-service.js");
      const result = await publishZapGoal({
        title:         goalTitle,
        description:   goalDesc,
        goalMsats:     goalSats * 1000,
        lightningAddr,
        imageUrl:      "https://wnsp.io/crowdfund-og.png",
      });

      // Also fire a promo note
      const { publishToNostr } = await import("./nostr-service.js");
      await publishToNostr({
        content:  `⚡ Crowdfund LIVE on Nostr — NexusOS ${phaseLabel}\n\nGoal: ${goalSats.toLocaleString()} sats\nZap to support building the photonic hardware layer.\n\n🔬 Physics-based OS · AGPL-3.0 · Zero premine\n📄 wnsp.io/research-transparency\n🔧 wnsp.io/hardware-spec\n\n#NexusOS #Bitcoin #Lightning #Crowdfund #Photonics`,
        hashtags: ["NexusOS", "Bitcoin", "Lightning", "Crowdfund", "Photonics"],
        uri:      "https://wnsp.io/crowdfund",
      });

      res.json({ ok: true, ...result, lightningAddr, goalSats });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // GET /api/crowdfund/indiegogo-content — full Indiegogo campaign copy (all sections)
  app.get("/api/crowdfund/indiegogo-content", async (_req: Request, res: Response) => {
    res.json({
      title: "NexusOS — Own a Piece of the First Physics-Based Civilization OS",
      tagline: "Fund the PHR-1 hardware prototype. Get Nexus Shares, on-chain ownership, and a seat at the table. AGPL-3.0. Full blockchain disclosure.",
      shortSummary: "NexusOS replaces cryptographic hashing with electromagnetic wave physics (Λ=hf/c²). The software is live. The blockchain is live. Now we build the hardware. Donors receive Nexus Shares — real ownership, recorded on-chain at their personal wavelength.",
      story: `WHAT IS NEXUSOS?

NexusOS is the foundational software blueprint for a Kardashev Type I civilization — a civilisation powered by physics, not policy.

Instead of cryptographic hashing, we use Maxwell's equations. Instead of arbitrary token economics, fees are derived from E=hf. Instead of DNS, packets are routed by wavelength address. Instead of venture capital, we crowdfund — and donors become owners.

The Theory of Compression States (Λ=hf/c²) defines how the universe stores and transmits information. NexusOS is written in the language of that theory. When photonic hardware arrives (~2032), no rewrite is needed — the architecture already speaks in wavelengths.


WHAT IS LIVE RIGHT NOW?

Every line of code is public. You can verify everything listed below yourself at wnsp.io or on GitHub.

✅ WNSP Physics Engine — Maxwell equation validation on every transaction
✅ 51,200 orthogonal Ψ channels (256 WDM × 50 OAM × 2 pol × 2 N_Dir)
✅ NXT Token Wallet — 8-decimal precision, 21 billion supply, fee = E=hf
✅ WavelengthScript compiler + WNSP Virtual Machine (runs in your browser)
✅ CE→SE Character Encoding — every character mapped to a unique wavelength
✅ P2P Media Layer — chunk-based mesh networking over spectral addresses
✅ Lightning payments via Alby — real Bitcoin, real sats
✅ NEXUS•WAVELENGTH (NXWV) Bitcoin Rune — 952596:379 — 21 trillion supply, sealed
✅ WNSP•BTC Rune — 952733:1958 — sealed on Bitcoin blockchain
✅ Governance System — on-chain protocol parameter voting
✅ WNSP AI OS Kernel — 6-phase boot, persistent state, authority bands
✅ 479 spectral records permanently on-chain
✅ 6 kernel agents running live
✅ All code AGPL-3.0 — no hidden logic, no admin keys, no team premine

Live system: wnsp.io
GitHub: github.com/nexusosdaily-code/NexusOS


WHAT THIS CAMPAIGN FUNDS

Phase 1 — Hardware Prototype (THIS CAMPAIGN):

The PHR-1 is the first physical implementation of ZERO-G state — gravitational de-correlation using a 144-turn bifilar coil resonator, driven by a Syncbox Controller.

Every donation goes directly to:
• PHR-1 resonator board manufacturing (144-turn bifilar coil)
• Syncbox Controller firmware development
• ZERO-G state demonstration — public, verifiable, filmed
• CZC catch basin hardware implementation
• First 25 Hardware Founder units — shipped to top-tier donors
• Open developer SDK (Python, JS, Rust) for Phase 2

This is not a concept. The physics equation is validated. The software is running. We are building the hardware.


WHAT DONORS RECEIVE — OWNERSHIP, NOT JUST A PERK

Every donor receives Nexus Shares — issued on-chain at their personal Ψ channel. This is not a loyalty point or a discount code. It is a verifiable record on the NexusOS blockchain that permanently links your identity to the infrastructure you funded.

TIER 1 — PHOTON (≈$60 / 100,000 sats)
• 100 Nexus Shares (Class C — Community)
• Your name CE→SE encoded at your personal wavelength — permanent
• Founder badge permanently on-chain
• AGPL-3.0 contributor credit in every future release
• Share register entry — publicly verifiable on blockchain
Slots: Unlimited

TIER 2 — RESONATOR (≈$600 / 1,000,000 sats)
• 1,000 Nexus Shares (Class C — Community)
• Everything in Tier 1
• Your name inscribed into a permanent NexusOS blockchain block
• Block hash timestamped at your contribution wavelength
• Early access to WavelengthScript SDK (pre-release)
Slots: Unlimited

TIER 3 — KERNEL AGENT (≈$6,000 / 10,000,000 sats)
• 10,000 Nexus Shares (Class B — Developer)
• Everything in Tier 2
• Dedicated named Ψ channel reserved in the Kernel — permanent
• Named agent entry in the live Agent Bus
• Access to private R&D development channel
• Quarterly shareholder update reports
Slots: 100 only

TIER 4 — HARDWARE FOUNDER (≈$60,000 / 100,000,000 sats)
• 100,000 Nexus Shares (Class A — Hardware Founder)
• Everything in Tier 3
• PHR-1 resonator prototype (first production batch) — physical unit shipped to you
• 144-turn bifilar coil kit
• ZERO-G state demonstration access (live call with the team)
• Seat at the hardware development table
• Vote on hardware roadmap priorities
• Quarterly hardware calls with the founding team
• Revenue share from hardware sales (via Orbital Treasury on-chain)
Slots: 25 only

TIER 5 — NEXUS PARTNER (≈$600,000 / 1,000,000,000 sats)
• 1,000,000 Nexus Shares (Class A+ — Strategic Partner)
• Everything in Tier 4
• Full strategic board seat — vote on all major decisions
• Named co-developer in AGPL-3.0 source headers — permanent
• Revenue share from Nexus Charitable Trust (10% bucket)
• Custom Ψ channel range reserved for your organisation
• Priority access to any future public listing allocation
• Direct line to the founding team
Slots: 5 only


THE ROADMAP

PHASE 0 — PROOF OF PHYSICS ✅ COMPLETE
Λ=hf/c² validated on-chain. CE→SE encoding standard published. 479 spectral records. 6 kernel agents. WNSP/7.1 physics engine deployed.

PHASE 1 — HARDWARE PROTOTYPE ⚡ FUNDING NOW
PHR-1 resonator (144-turn bifilar coil). ZERO-G state demonstration. First 25 Hardware Founder units. CZC catch basin hardware.

PHASE 2 — COMMUNICATION NETWORK (NEXT)
Spectral Relay Mesh (10 physical nodes). OAM Channel Allocator hardware. P2P communication over wavelength addresses — no DNS. WavelengthScript v1.0 compiler release. Open developer SDK.

PHASE 3 — PLANETARY & PUBLIC LISTING (ROADMAP)
Orbital Solar Array photonic feed. Schumann resonance (7.83 Hz) planetary sync. 555 THz first oscillation energy extraction. K1 Energy Market live trading. NexusOS public company listing.


FULL BLOCKCHAIN DISCLOSURE

We disclose everything. This is not a promise — it is a verifiable, live system.

Technical whitepaper: wnsp.io/research-transparency
Hardware specification (AGPL-3.0): wnsp.io/hardware-spec
Tokenomics: wnsp.io/campaign
Live system: wnsp.io
Physics demo: wnsp.io/ce-se-pipeline
Blockchain explorer: wnsp.io/blockchain
GitHub (all code): github.com/nexusosdaily-code/NexusOS
Bitcoin Rune (NXWV): https://ordiscan.com/rune/NEXUS•WAVELENGTH
npm package: npm install nexusos-ce-encoder
Telegram: t.me/troglodytememe
Nostr: @wnsptech


LEGAL & TRANSPARENCY

This campaign is for open-source hardware R&D. Donations fund development, not equity in a company. Nexus Shares are issued on the NexusOS blockchain — they are a record of participation in an open-source project, not securities. All code is AGPL-3.0. There is no premine, no admin keys, no hidden allocation. The blockchain is public and auditable by anyone.

AGPL-3.0 licence: all software is permanently open-source.
First public hardware disclosure: 2026-05-16.
Founders lineage: Maxwell → Planck → Einstein → Tesla → Shannon.


FREQUENTLY ASKED QUESTIONS

Q: Is this an investment?
A: No. Donations fund open-source hardware development. Nexus Shares are a permanent record of your contribution on the NexusOS blockchain, not financial securities.

Q: Where does the money go?
A: 100% to hardware manufacturing (PHR-1 boards, coil kits, Syncbox Controller), firmware development, and shipping to Hardware Founders. All expenditure disclosed publicly.

Q: Is the software real?
A: Yes — wnsp.io is live. The blockchain is live. You can run the physics encoder yourself: npm install nexusos-ce-encoder. All 479 spectral records are verifiable on-chain.

Q: What is a Nexus Share?
A: A Nexus Share is a permanent on-chain record at your personal Ψ channel that links your identity to the NexusOS infrastructure. It is issued when your donation is confirmed.

Q: What is a Ψ channel?
A: Every user gets a deterministic spectral address — Ψ(wdm, oam, pol) — derived from their identity using the WNSP physics protocol. Your channel is permanent and unique.

Q: What is AGPL-3.0?
A: The GNU Affero General Public License v3. It means all code — now and forever — must remain public. No one can take NexusOS private. Not even us.

Q: When does hardware ship?
A: Hardware Founders (Tier 4, 25 slots) receive the first PHR-1 units from the first production batch. Timeline depends on funding — full Phase 1 target is 100M sats (~$60,000).

Q: Can I donate in Bitcoin / Lightning?
A: Yes — donate directly at wnsp.io/crowdfund using Bitcoin Lightning. Indiegogo is for fiat donors.

Q: How do I verify my Nexus Shares?
A: Once issued, your shares appear in the NexusOS blockchain at wnsp.io/blockchain under your Ψ channel address.`,

      // Individual sections for targeted copy-paste
      sections: {
        title:       "NexusOS — Own a Piece of the First Physics-Based Civilization OS",
        tagline:     "Fund the PHR-1 hardware prototype. Get Nexus Shares, on-chain ownership, and a seat at the table. AGPL-3.0. Full blockchain disclosure.",
        heroImage:   "Suggested: screenshot of wnsp.io live dashboard or compression curve visualiser at wnsp.io/compression-explorer",
        videoIdea:   "Suggested: screen recording of wnsp.io/ce-se-pipeline — paste any text, watch it encode to wavelengths in real time",
        tags:        ["physics", "bitcoin", "hardware", "blockchain", "openSource", "photonics", "lightning"],
        category:    "Tech & Innovation",
        campaignType:"Fixed funding (all-or-nothing recommended) OR Flexible funding",
        duration:    "60 days",
      },

      // Quick update for backers (post-launch)
      backerUpdate: {
        subject: `NexusOS Update — ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} | Physics Engine Live | Blockchain Disclosure`,
        body: `Hello NexusOS supporters,

Thank you for backing the first physics-based civilization OS.

WHAT'S LIVE RIGHT NOW (verify yourself):
✅ WNSP physics engine — Maxwell equations on-chain: wnsp.io
✅ NEXUS•WAVELENGTH Bitcoin Rune 952596:379 — 21 trillion supply, sealed
✅ 479 spectral records permanently on-chain
✅ npm install nexusos-ce-encoder — try the physics encoder yourself
✅ All code AGPL-3.0: github.com/nexusosdaily-code/NexusOS

YOUR NEXUS SHARES:
Your shares will be issued on-chain at your personal Ψ channel once your contribution is confirmed. You can verify them at wnsp.io/blockchain.

NEXT MILESTONE:
Phase 1 hardware manufacturing begins when we hit the 100M sats target. PHR-1 units ship to Hardware Founders first.

Full disclosure: wnsp.io/hardware-spec
Live system: wnsp.io
Telegram updates: t.me/troglodytememe

Thank you for believing in the mission.
— NexusOS Team`,
      },
    });
  });

  // GET /api/crowdfund/indiegogo-update — generate Indiegogo update draft (legacy, kept for compat)
  app.get("/api/crowdfund/indiegogo-update", async (_req: Request, res: Response) => {
    const now = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    res.json({
      subject:  `NexusOS Update — ${now} | Physics Engine Live | NXWV Rune Sealed`,
      body: `Hello NexusOS supporters,

Here's your latest update from the NexusOS team.

WHAT'S LIVE RIGHT NOW:
✅ WNSP physics engine — Maxwell equation validation running on-chain
✅ NEXUS•WAVELENGTH (NXWV) Bitcoin Rune — 952596:379 — 21 trillion supply, fully sealed
✅ NXT wallet, Lightning payments, WNSP Virtual Machine
✅ WavelengthScript compiler with browser-native bytecode execution
✅ AGPL-3.0 — all code public at github.com/nexusosdaily-code/NexusOS

WHAT YOUR DONATION FUNDS:
• PHR-1 resonator prototype (144-turn bifilar coil)
• Syncbox Controller firmware
• ZERO-G state demonstration
• First 25 hardware units for Hardware Founders

FULL TRANSPARENCY:
• Technical whitepaper: wnsp.io/research-transparency
• Hardware specification: wnsp.io/hardware-spec
• Live system: wnsp.io

This is not an investment. Donations fund open-source hardware development for a physics-based communication layer. All code released under AGPL-3.0.

Thank you for believing in the mission.

— NexusOS Team
wnsp.io | t.me/troglodytememe`,
    });
  });

  // POST /api/crowdfund/fire-promo — fire promo to Nostr + Telegram
  app.post("/api/crowdfund/fire-promo", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { platform, topic } = req.body; // topic: "crowdfund" | "transmission"

      let broadcastOpts: Parameters<typeof campaignAgent.fireEventBroadcast>[0];

      if (topic === "transmission") {
        broadcastOpts = {
          emoji:    "📡",
          title:    "Transmit Data Over the WNSP Spectral Network — How To",
          body:     `NexusOS has a working P2P data layer. No cloud. No DNS. No middlemen. Just physics.\n\n` +
                    `Step 1 → wnsp.io/transmission\n` +
                    `Step 2 → Type text or upload a file — CE-encoded to a unique λ and Ψ(wdm,oam,pol) channel\n` +
                    `Step 3 → Inspect spectral analysis: wavelength distribution, energy E=hf, NXT fee\n` +
                    `Step 4 → Transmit → Spectral Receipt (permanent on-chain ordinal: λ, Ψ, content hash)\n` +
                    `Step 5 → Retrieve at wnsp.io/spectral-workspace — tune to your wavelength\n\n` +
                    `51,200 orthogonal channels. Physics addressing. No account required to read.\n` +
                    `Runs on silicon today. Migrates to photonic hardware ~2032. Zero rewrite.\n\n` +
                    `👉 wnsp.io/transmission`,
          hashtags: ["NexusOS", "P2P", "WNSP", "Photonics", "Transmission", "Bitcoin"],
        };
      } else if (topic === "owner") {
        broadcastOpts = {
          emoji:    "🏗️",
          title:    "Blockchain Developer-Owners Wanted — NexusOS",
          body:     `Blockchain developers wanted — owners, not employees.\n\n` +
                    `NexusOS is a physics-based OS built on Λ=hf/c². The blockchain is live. The hardware spec is published (AGPL-3.0).\n\n` +
                    `Try the encoder first:\nnpm install nexusos-ce-encoder\n\n` +
                    `Language spec: wavelengthscript.dev\n` +
                    `Hardware spec: wnsp.io/hardware-spec\n\n` +
                    `What you'd own:\n` +
                    `→ WNSP physics-based consensus layer\n` +
                    `→ NXT token economics (21B supply, physics-fee model)\n` +
                    `→ Wallet + governance infrastructure\n` +
                    `→ P2P mesh networking layer\n\n` +
                    `Ownership = protocol revenue share + token allocation + full architectural authority\n\n` +
                    `DM: @wnsptech on X`,
          hashtags: ["NexusOS", "Blockchain", "Bitcoin", "OpenSource", "Photonics", "Hiring"],
        };
      } else {
        broadcastOpts = {
          emoji:    "⚡",
          title:    "NexusOS Crowdfund — Physics Hardware",
          body:     `Fund the PHR-1 resonator prototype — the first physical implementation of ZERO-G state.\n\n🔬 Physics-based OS built on Λ=hf/c²\n🌈 NXWV Rune 952596:379 — sealed on Bitcoin\n📄 Full disclosure: wnsp.io/research-transparency\n🎁 Airdrop: wnsp.io/airdrop\n\nDonate: wnsp.io/crowdfund`,
          hashtags: ["NexusOS", "Bitcoin", "Crowdfund", "PHR1", "Photonics", "Lightning"],
        };
      }

      const result = await campaignAgent.fireEventBroadcast(broadcastOpts);
      res.json({ ok: true, platform: platform ?? "both", topic: topic ?? "crowdfund", ...result });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Post Scheduler ────────────────────────────────────────────────────────────

  // GET /api/scheduled-posts — list all scheduled posts
  app.get("/api/scheduled-posts", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { scheduledPosts } = await import("@shared/schema");
      const { desc } = await import("drizzle-orm");
      const posts = await db.select().from(scheduledPosts).orderBy(desc(scheduledPosts.scheduledAt));
      res.json(posts);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/scheduled-posts — create a new scheduled post
  app.post("/api/scheduled-posts", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { scheduledPosts } = await import("@shared/schema");
      const { title, body, emoji, hashtags, platforms, scheduledAt } = req.body;
      if (!title || !body || !scheduledAt) return res.status(400).json({ error: "title, body, and scheduledAt are required" });
      const fireAt = new Date(scheduledAt);
      if (isNaN(fireAt.getTime())) return res.status(400).json({ error: "Invalid scheduledAt date" });
      if (fireAt <= new Date()) return res.status(400).json({ error: "scheduledAt must be in the future" });
      const [post] = await db.insert(scheduledPosts).values({
        title,
        body,
        emoji: emoji || "📡",
        hashtags: Array.isArray(hashtags) ? hashtags : [],
        platforms: Array.isArray(platforms) ? platforms : ["nostr", "telegram", "discord"],
        scheduledAt: fireAt,
        status: "pending",
      }).returning();
      res.json({ ok: true, post });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/scheduled-posts/:id — cancel a pending post
  app.delete("/api/scheduled-posts/:id", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { scheduledPosts } = await import("@shared/schema");
      const { eq, and } = await import("drizzle-orm");
      const [updated] = await db
        .update(scheduledPosts)
        .set({ status: "cancelled" })
        .where(and(eq(scheduledPosts.id, req.params.id), eq(scheduledPosts.status, "pending")))
        .returning();
      if (!updated) return res.status(404).json({ error: "Post not found or already sent/cancelled" });
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/scheduled-posts/:id/fire-now — fire a pending post immediately
  app.post("/api/scheduled-posts/:id/fire-now", authenticate, founderPostingOnly, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { scheduledPosts } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      const [post] = await db.select().from(scheduledPosts).where(eq(scheduledPosts.id, req.params.id));
      if (!post) return res.status(404).json({ error: "Post not found" });
      if (post.status !== "pending") return res.status(400).json({ error: "Only pending posts can be fired" });
      await db.update(scheduledPosts).set({ status: "sent", sentAt: new Date() }).where(eq(scheduledPosts.id, req.params.id));
      const result = await campaignAgent.fireEventBroadcast({
        emoji: post.emoji, title: post.title, body: post.body, hashtags: post.hashtags,
      });
      const anyOk = result.tg?.ok || result.nostr?.ok || result.discord?.ok;
      await db.update(scheduledPosts).set({ status: anyOk ? "sent" : "failed", result }).where(eq(scheduledPosts.id, req.params.id));
      res.json({ ok: true, result });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ─────────────────────────────────────────────────────────────────────────────

  // ── Community Applications ────────────────────────────────────────────────────
  app.post("/api/community/apply", async (req: Request, res: Response) => {
    try {
      const { name, telegram, nostr, role, why, experience } = req.body;
      if (!name || !role || !why || why.length < 20)
        return res.status(400).json({ error: "name, role, and why (20+ chars) are required" });
      if (!telegram && !nostr)
        return res.status(400).json({ error: "At least one contact method (Telegram or Nostr) is required" });

      const tgToken = process.env.TELEGRAM_BOT_TOKEN;
      const adminId = process.env.TELEGRAM_ADMIN_ID || process.env.TELEGRAM_CHANNEL_ID;
      if (tgToken && adminId) {
        const roleEmoji: Record<string, string> = {
          moderator: "🛡", hype_crew: "📣", raider: "🔁", engager: "💬", creator: "🎨",
        };
        const emoji = roleEmoji[role] ?? "👤";
        await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: adminId,
            parse_mode: "HTML",
            text: [
              `${emoji} <b>Community Application — ${role.replace("_", " ").toUpperCase()}</b>`,
              ``,
              `👤 <b>Name:</b> ${name}`,
              telegram ? `📱 <b>Telegram:</b> ${telegram}` : null,
              nostr    ? `⚡ <b>Nostr:</b> ${nostr}`      : null,
              ``,
              `💬 <b>Why:</b>\n${why}`,
              experience ? `\n📋 <b>Experience:</b>\n${experience}` : null,
            ].filter(Boolean).join("\n"),
          }),
        }).catch(() => {});
      }
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Spectral Bundles — NXT + NXWV Runes + sats → WNUSD ──────────────────────
  app.get("/api/spectral-bundles", authenticate, async (req: Request, res: Response) => {
    try {
      const { db } = await import("./db");
      const { spectralBundles } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const bundles = await db.select().from(spectralBundles)
        .where(eq(spectralBundles.userId, req.user!.id))
        .orderBy(desc(spectralBundles.createdAt));
      res.json(bundles);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/spectral-bundles/create", authenticate, createSpectralBundleHandler(electionPool));

  app.post("/api/spectral-bundles/:id/unwrap", authenticate, async (req: Request, res: Response) => {
    return res.status(409).json({
      code:"BUNDLE_REDEMPTION_PAUSED",
      error:"Bundle unwrapping is paused pending separate collateral evidence review and approval. Historical assets have not been debited, released or marked verified.",
    });
  });

  // ── Quest Hub — entry submission ───────────────────────────────────────────
  app.post("/api/quest/submit", async (req: Request, res: Response) => {
    try {
      const { xHandle, completedTasks, points } = req.body;
      if (!xHandle) return res.status(400).json({ error: "xHandle required" });
      // Log to DB (best-effort) and forward alert to Telegram
      const tgToken  = process.env.TELEGRAM_BOT_TOKEN;
      const adminId  = process.env.TELEGRAM_ADMIN_ID || process.env.TELEGRAM_CHANNEL_ID;
      if (tgToken && adminId) {
        const tasks = Array.isArray(completedTasks) ? completedTasks.join(", ") : "?";
        await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: adminId,
            parse_mode: "HTML",
            text: `🏆 <b>Quest Entry</b>\n👤 ${xHandle}\n✅ Tasks: ${tasks}\n⭐ Points: ${points ?? "?"}`,
          }),
        }).catch(() => {});
      }
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Spectral IDE — Contract CRUD ──────────────────────────────────────────
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function isValidUUID(s: string) { return UUID_RE.test(s); }

  app.get("/api/contracts", authenticate, async (req: any, res) => {
    try {
      const pool = (await import("./db")).pool;
      const { rows } = await pool.query(
        `SELECT id, name, description, source_code, bytecode, assembly, manifest, instr_count, status, app_slug, is_public, deployed_at, created_at, updated_at
         FROM spectral_contracts WHERE user_id = $1 ORDER BY updated_at DESC`,
        [req.user.id]
      );
      res.json(rows);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/contracts", authenticate, async (req: any, res) => {
    try {
      const pool = (await import("./db")).pool;
      const { name, description = "", source_code, bytecode = "", assembly = "", manifest = [], instr_count = 0 } = req.body;
      if (!name || !source_code) return res.status(400).json({ error: "name and source_code required" });
      // BUG-10 FIX: reject oversized payloads before they hit the DB
      if (name.length > 120) return res.status(400).json({ error: "name too long (max 120 chars)" });
      if (source_code.length > 65536) return res.status(400).json({ error: "source_code too long (max 64 KB)" });
      const { rows } = await pool.query(
        `INSERT INTO spectral_contracts (user_id, name, description, source_code, bytecode, assembly, manifest, instr_count, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft') RETURNING *`,
        [req.user.id, name, description, source_code, bytecode, assembly, JSON.stringify(manifest), instr_count]
      );
      res.json(rows[0]);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/contracts/:id", authenticate, async (req: any, res) => {
    // BUG-5 FIX: validate UUID format before any DB call
    if (!isValidUUID(req.params.id)) return res.status(400).json({ error: "invalid contract id" });
    try {
      const pool = (await import("./db")).pool;
      const { name, description, source_code, bytecode, assembly, manifest, instr_count } = req.body;
      if (name && name.length > 120) return res.status(400).json({ error: "name too long (max 120 chars)" });
      if (source_code && source_code.length > 65536) return res.status(400).json({ error: "source_code too long (max 64 KB)" });
      const { rows } = await pool.query(
        `UPDATE spectral_contracts
         SET name=COALESCE($1,name), description=COALESCE($2,description), source_code=COALESCE($3,source_code),
             bytecode=COALESCE($4,bytecode), assembly=COALESCE($5,assembly),
             manifest=COALESCE($6,manifest), instr_count=COALESCE($7,instr_count), updated_at=NOW()
         WHERE id=$8 AND user_id=$9 RETURNING *`,
        [name, description, source_code, bytecode, assembly, manifest ? JSON.stringify(manifest) : null, instr_count, req.params.id, req.user.id]
      );
      if (!rows[0]) return res.status(404).json({ error: "Not found" });
      res.json(rows[0]);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/contracts/:id", authenticate, async (req: any, res) => {
    if (!isValidUUID(req.params.id)) return res.status(400).json({ error: "invalid contract id" });
    try {
      const pool = (await import("./db")).pool;
      await pool.query(`DELETE FROM spectral_contracts WHERE id=$1 AND user_id=$2`, [req.params.id, req.user.id]);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/contracts/:id/deploy", authenticate, async (req: any, res) => {
    if (!isValidUUID(req.params.id)) return res.status(400).json({ error: "invalid contract id" });
    try {
      const pool = (await import("./db")).pool;
      // Check contract belongs to user
      const { rows: check } = await pool.query(`SELECT id, name FROM spectral_contracts WHERE id=$1 AND user_id=$2`, [req.params.id, req.user.id]);
      if (!check[0]) return res.status(404).json({ error: "Not found" });
      // Generate slug from name + short id
      const slug = check[0].name
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
        .slice(0, 40) + "-" + req.params.id.slice(0, 6);
      const { rows } = await pool.query(
        `UPDATE spectral_contracts SET status='deployed', app_slug=$1, is_public=true, deployed_at=NOW(), updated_at=NOW()
         WHERE id=$2 AND user_id=$3 RETURNING *`,
        [slug, req.params.id, req.user.id]
      );
      res.json(rows[0]);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Contract execution history (authenticated) ───────────────────────────
  app.get("/api/contracts/:id/executions", authenticate, async (req: any, res) => {
    if (!isValidUUID(req.params.id)) return res.status(400).json({ error: "invalid contract id" });
    try {
      const pool = (await import("./db")).pool;
      const { rows } = await pool.query(
        `SELECT id, contract_id, channel_load, output, final_registers, final_agents,
                cycle_count, halted, truncated, chain_tx_id, executed_at
         FROM contract_executions WHERE contract_id=$1
           AND EXISTS (SELECT 1 FROM spectral_contracts c WHERE c.id=$1 AND c.user_id=$2)
         ORDER BY executed_at DESC LIMIT 50`,
        [req.params.id, req.user.id]
      );
      res.json(rows);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Public app view — no auth required ───────────────────────────────────
  app.get("/api/app/:slug", optionalAuth, async (req, res) => {
    try {
      const pool = (await import("./db")).pool;
      const { rows } = await pool.query(
        `SELECT id, name, description, source_code, assembly, manifest, instr_count, deployed_at, app_slug, user_id
         FROM spectral_contracts WHERE app_slug=$1 AND is_public=true AND status='deployed'`,
        [req.params.slug]
      );
      if (!rows[0]) return res.status(404).json({ error: "Not found" });
      const { user_id, ...publicContract } = rows[0];
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ ...publicContract, can_execute: req.user?.id === user_id });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Public app execution summaries share registerExplorerRoutes' safe projection.

  // Public previews remain local. Persistent/financial/external actions require the owner.
  const contractActionGuard = createContractActionGuard();
  app.post("/api/app/:slug/run", authenticate, contractActionGuard, async (req, res) => {
    if (!isValidUUID(req.body?.request_id)) return res.status(400).json({ error: "A unique request_id is required for each execution" });
    try {
      const databasePool = (await import("./db")).pool;
      const execution = await contractTransaction(databasePool, async (pool) => {
      const rawLoad = parseInt(req.body?.channel_load ?? "42");
      const channelLoad = Math.max(0, Math.min(100, isNaN(rawLoad) ? 42 : rawLoad));

      // 1. Load deployed contract (with contract wallet balance)
      const { rows: cRows } = await pool.query(
        `SELECT c.id, c.name, c.source_code, c.user_id, c.contract_nxt_balance,
                u.role AS owner_role, u.spectral_band AS owner_band
         FROM spectral_contracts c JOIN users u ON u.id=c.user_id
         WHERE c.app_slug=$1 AND c.is_public=true AND c.status='deployed' FOR UPDATE OF c`,
        [req.params.slug]
      );
      if (!cRows[0]) throw new ContractSecurityError(404, "Contract not found");
      const contract = cRows[0];
      if (contract.user_id !== req.user!.id) {
        throw new ContractSecurityError(403, "Only the contract owner may execute real actions. Public browser previews remain available.");
      }
      await assertUserOutgoingAllowed(req.user!.id, pool);
      const { rows: previous } = await pool.query(`SELECT id FROM contract_executions WHERE id=$1`, [req.body.request_id]);
      if (previous.length) throw new ContractSecurityError(409, "This execution request was already processed; it was not repeated");
      const safetyControlled = contract.user_id === REPLIT_AI_USER_ID || contract.owner_role === "ai_agent" || contract.owner_band === "SYSTEM";
      const checkSafety = async () => {
        if (safetyControlled) await requireSafetyPermit(contract.user_id, contract.id);
      };
      await checkSafety();

      // 2. Load persistent state for this contract
      const { rows: stateRows } = await pool.query(
        `SELECT key, value FROM contract_state WHERE contract_id=$1`,
        [contract.id]
      );
      const initialState: Record<string, any> = Object.create(null);
      for (const r of stateRows) initialState[r.key] = r.value;

      // 3. Run VM server-side with persistent state
      const { runToHalt, fireEffects, ceEncode } = await import("./wnsp_vm");
      const result = runToHalt(contract.source_code, channelLoad, initialState);
      if (result.effects.some(fx => fx.type === "XFER_SATS")) {
        throw new ContractSecurityError(422, "Sats transfers are not supported by this execution route; no changes were applied");
      }
      if (result.effects.length > 128) throw new ContractSecurityError(422, "Too many external actions in one execution");
      const { psi: contractPsi, nm: contractNm } = ceEncode(contract.name);

      // Recheck after computation and before persistent/financial/external effects.
      // Containment cannot be bypassed by an operator's client-side checks.
      await checkSafety();

      // 4. Persist state delta (STORE instructions)
      const stateDeltaKeys = Object.keys(result.stateDelta);
      for (const key of stateDeltaKeys) {
        await checkSafety();
        await pool.query(
          `INSERT INTO contract_state (contract_id, key, value, updated_at)
           VALUES ($1, $2, $3::jsonb, now())
           ON CONFLICT (contract_id, key) DO UPDATE SET value=$3::jsonb, updated_at=now()`,
          [contract.id, key, JSON.stringify(result.stateDelta[key])]
        );
      }

      // 5. Execute XFER_NXT effects from contract wallet
      const transferResults: any[] = [];
      const xferNxtEffects = result.effects.filter(fx => fx.type === "XFER_NXT");
      let contractBalance = String(contract.contract_nxt_balance ?? "0.00000000");
      for (const fx of xferNxtEffects) {
        await checkSafety();
        const amt = contractAmount(fx.amount);
        if (!fx.to || fx.to.length > 256) throw new ContractSecurityError(422, "Invalid transfer destination");
        const { rows: debited } = await pool.query(
          `UPDATE spectral_contracts SET contract_nxt_balance=contract_nxt_balance-$1::numeric
           WHERE id=$2 AND contract_nxt_balance >= $1::numeric RETURNING contract_nxt_balance`,
          [amt, contract.id]
        );
        if (!debited[0]) throw new ContractSecurityError(409, "Insufficient contract balance; no changes were applied");
        contractBalance = debited[0].contract_nxt_balance;
          const { rows: txR } = await pool.query(
            `INSERT INTO blockchain_tx_pool
               (from_address, to_address, amount_nxt, memo, wavelength_nm, psi_channel, fee_paid, status, tx_type, audit_meta)
             VALUES ($1, $2, $3, $4, $5, $6, '0.00000000', 'pending', 'contract_xfer', $7)
             RETURNING id`,
            [contractPsi, fx.to, amt, `CONTRACT_XFER:${contract.id}`, contractNm.toFixed(4), contractPsi,
             JSON.stringify({ contract_id: contract.id, contract_name: contract.name, to: fx.to, amount: amt })]
          );
          transferResults.push({ type: "XFER_NXT", to: fx.to, amount: amt, tx_id: txR[0].id, status: "executed" });
      }

      // 6. Execute SUBCALL effects — sub-contract invocation (depth-1 only)
      const subcallResults: any[] = [];
      const callEffects = result.effects.filter(fx => fx.type === "SUBCALL" && fx.slug);
      for (const fx of callEffects) {
        try {
          await checkSafety();
          const { rows: subRows } = await pool.query(
            `SELECT c.id, c.name, c.source_code, c.user_id,
                    u.role AS owner_role, u.spectral_band AS owner_band
             FROM spectral_contracts c JOIN users u ON u.id=c.user_id
             WHERE c.app_slug=$1 AND c.status='deployed' AND c.is_public=true`,
            [fx.slug]
          );
          if (!subRows[0]) { subcallResults.push({ slug: fx.slug, status: "not_found" }); continue; }
          if (subRows[0].user_id === REPLIT_AI_USER_ID || subRows[0].owner_role === "ai_agent" || subRows[0].owner_band === "SYSTEM") {
            await requireSafetyPermit(subRows[0].user_id, subRows[0].id);
          }
          const subResult = runToHalt(subRows[0].source_code, channelLoad); // no state, no financial ops
          subcallResults.push({
            slug:        fx.slug,
            name:        subRows[0].name,
            output:      subResult.output.map((o: any) => ({ ...o, text: `[${fx.slug}] ${o.text}` })),
            cycle_count: subResult.cycleCount,
            halted:      subResult.halted,
            status:      "executed",
          });
        } catch (callErr: any) {
          subcallResults.push({ slug: fx.slug, status: "error", error: callErr.message });
        }
      }

      // 7. Persist execution record (with full audit fields)
      const effectsCount = transferResults.filter(t => t.status === "executed").length
                         + subcallResults.filter(s => s.status === "executed").length
                         + stateDeltaKeys.length;
      const { rows: execRows } = await pool.query(
        `INSERT INTO contract_executions
           (contract_id, caller_user_id, caller_address, channel_load, output, final_registers,
            final_agents, cycle_count, halted, truncated,
            state_delta, transfer_results, subcall_results, effects_count,
            contract_name, contract_slug, id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         RETURNING id`,
        [
          contract.id, req.user!.id, req.user!.username, channelLoad,
          JSON.stringify(result.output), JSON.stringify(result.registers),
          JSON.stringify(result.agents), result.cycleCount, result.halted, result.truncated,
          JSON.stringify(result.stateDelta),
          JSON.stringify(transferResults),
          JSON.stringify(subcallResults),
          effectsCount,
          contract.name,
          req.params.slug,
          req.body.request_id,
        ]
      );
      const executionId = execRows[0].id;

      // 8. Blockchain audit record — rich tx_type + audit_meta
      let chainTxId: string | null = null;
      {
        const auditMeta = {
          execution_id:    executionId,
          contract_id:     contract.id,
          contract_name:   contract.name,
          contract_slug:   req.params.slug,
          cycle_count:     result.cycleCount,
          halted:          result.halted,
          effects_count:   effectsCount,
          state_keys:      stateDeltaKeys,
          transfer_count:  transferResults.filter((t: any) => t.status === "executed").length,
          subcall_count:   subcallResults.filter((s: any) => s.status === "executed").length,
        };
        const { rows: txRows } = await pool.query(
          `INSERT INTO blockchain_tx_pool
             (from_address, to_address, amount_nxt, memo, wavelength_nm, psi_channel, fee_paid, status, tx_type, audit_meta)
           VALUES ($1, $2, '0.00000000', $3, $4, $5, '0.00000000', 'pending', 'contract_exec', $6)
           RETURNING id`,
          ["CONTRACT_EXECUTOR", contractPsi, `CONTRACT_EXEC:${executionId}`, contractNm.toFixed(4), contractPsi, JSON.stringify(auditMeta)]
        );
        chainTxId = txRows[0].id;
        await pool.query(`UPDATE contract_executions SET chain_tx_id=$1 WHERE id=$2`, [chainTxId, executionId]);
      }

      await checkSafety();
      return { dispatch: () => fireEffects(result.effects, databasePool, contract.name, executionId, contract.id, checkSafety), response: {
        id:               executionId,
        contract_id:      contract.id,
        channel_load:     channelLoad,
        output:           result.output,
        final_registers:  result.registers,
        final_agents:     result.agents,
        cycle_count:      result.cycleCount,
        halted:           result.halted,
        truncated:        result.truncated,
        chain_tx_id:      chainTxId,
        state_delta:      result.stateDelta,
        transfer_results: transferResults,
        subcall_results:  subcallResults,
        contract_balance: contractBalance,
        executed_at:      new Date().toISOString(),
      }};
      });
      // External effects must never fire from a rolled-back execution.
      execution.dispatch().catch((e: Error) => console.warn("[ContractRun] Side-effect error:", e.message));
      res.json(execution.response);
    } catch (e: any) { res.status(e instanceof UnsupportedExecutionError ? 400 : e instanceof ContractSecurityError ? e.status : e.code === "FOUNDER_WALLET_LOCKED" ? 423 : e instanceof SafetyUnavailable ? 503 : 500).json({ error: e instanceof UnsupportedExecutionError || e instanceof ContractSecurityError || e instanceof SafetyUnavailable || e.code === "FOUNDER_WALLET_LOCKED" ? e.message : "Contract execution failed; database changes were rolled back" }); }
  });

  // ── Contract state — owner-only inspection ────────────────────────────────
  // Registered by registerExplorerRoutes with session/expected-owner binding.

  // ── Fund contract wallet — authenticated, deployer only ───────────────────
  app.post("/api/contracts/:id/fund", authenticate, contractActionGuard, async (req: any, res) => {
    if (!isValidUUID(req.params.id)) return res.status(400).json({ error: "Invalid contract id" });
    try {
      const databasePool = (await import("./db")).pool;
      const amountNxt = contractAmount(req.body?.amount_nxt);
      if (Number(amountNxt) > 1_000_000) return res.status(400).json({ error: "Max single fund: 1,000,000 NXT" });
      const funding = await contractTransaction(databasePool, async (pool) => {

      // Verify ownership
      const { rows: cRows } = await pool.query(
        `SELECT id, name, contract_nxt_balance FROM spectral_contracts WHERE id=$1 AND user_id=$2 FOR UPDATE`,
        [req.params.id, req.user.id]
      );
      if (!cRows[0]) throw new ContractSecurityError(404, "Contract not found or not yours");
      await assertUserOutgoingAllowed(req.user.id, pool);
      const { rows: wallets } = await pool.query(
        `UPDATE wallets SET balance=balance-$1::numeric, updated_at=NOW()
         WHERE user_id=$2 AND balance >= $1::numeric RETURNING balance`,
        [amountNxt, req.user.id]
      );
      if (!wallets[0]) throw new ContractSecurityError(409, "Insufficient NXT balance or wallet unavailable");
      const { rows: credited } = await pool.query(
        `UPDATE spectral_contracts SET contract_nxt_balance=contract_nxt_balance+$1::numeric WHERE id=$2 RETURNING contract_nxt_balance`,
        [amountNxt, cRows[0].id]
      );

      // Blockchain record
      const { ceEncode } = await import("./wnsp_vm");
      const { psi } = ceEncode(cRows[0].name);
      const { nm } = ceEncode(req.user.username || "funder");
      await pool.query(
        `INSERT INTO blockchain_tx_pool
           (from_address, to_address, amount_nxt, memo, wavelength_nm, psi_channel, fee_paid, status, tx_type, audit_meta)
         VALUES ($1, $2, $3, $4, $5, $6, '0.00000000', 'pending', 'contract_fund', $7)`,
        [nm.toFixed(4), psi, amountNxt, `CONTRACT_FUND:${cRows[0].id}`, nm.toFixed(4), psi,
         JSON.stringify({ contract_id: cRows[0].id, contract_name: cRows[0].name, funder: req.user.username, amount: amountNxt })]
      );

      return {
        contract_id:          cRows[0].id,
        contract_name:        cRows[0].name,
        funded_nxt:           amountNxt,
        contract_nxt_balance: credited[0].contract_nxt_balance,
        wallet_balance_after: wallets[0].balance,
      };
      });
      res.json(funding);
    } catch (e: any) { res.status(e instanceof ContractSecurityError ? e.status : 500).json({ error: e instanceof ContractSecurityError ? e.message : "Contract funding failed; database changes were rolled back" }); }
  });

  // Explorer reads are centralised in registerExplorerRoutes. In particular,
  // never return ce.*, private state/output or global financial totals here.

  // ── GET /api/analytics/telemetry-report — Coordinator worker categorized telemetry (admin) ──
  app.get("/api/analytics/telemetry-report", authenticate, async (req: Request, res: Response) => {
    if (!req.user || req.user.role !== "admin") {
      return void res.status(403).json({ error: "Admin access required" });
    }
    try {
      const { getLatestTelemetryStatistics } = await import("./telemetry-analyst-worker");
      const report = await getLatestTelemetryStatistics();
      res.json(report);
    } catch (err: any) {
      res.status(503).json({ error: err?.message ?? "Telemetry worker report unavailable" });
    }
  });

  // ── POST /api/analytics/telemetry-report/run — Trigger immediate Ψ-channel worker run (admin) ──
  app.post("/api/analytics/telemetry-report/run", authenticate, async (req: Request, res: Response) => {
    if (!req.user || req.user.role !== "admin") {
      return void res.status(403).json({ error: "Admin access required" });
    }
    try {
      const { triggerTelemetryAnalysisNow } = await import("./telemetry-analyst-worker");
      const report = await triggerTelemetryAnalysisNow();
      res.json(report);
    } catch (err: any) {
      res.status(503).json({ error: err?.message ?? "Telemetry worker run failed" });
    }
  });

  // ── GET /api/analytics/traffic — NexusOS self-monitoring (SYSTEM operator) ──
  app.get("/api/analytics/traffic", authenticate, async (req: Request, res: Response) => {
    try {
      const { db }        = await import("./db");
      const { sql }       = await import("drizzle-orm");
      const windowParam   = (req.query.window as string) || "24h";

      const intervalMap: Record<string, string> = {
        "1h": "1 hour", "24h": "24 hours", "7d": "7 days", "30d": "30 days",
      };
      const interval = intervalMap[windowParam] ?? "24 hours";

      const _totalsResult = await db.execute(sql`
        SELECT
          COUNT(*)::int                                         AS total_hits,
          SUM(CASE WHEN is_bot = false THEN 1 ELSE 0 END)::int AS human_hits,
          SUM(CASE WHEN is_bot = true  THEN 1 ELSE 0 END)::int AS bot_hits
        FROM traffic_logs
        WHERE created_at >= NOW() - ${interval}::interval
      `);
      const totals = (_totalsResult as any).rows?.[0] ?? (_totalsResult as any)[0] ?? {};

      const topPages = await db.execute(sql`
        SELECT
          path,
          COUNT(*)::int                                         AS hits,
          SUM(CASE WHEN is_bot = false THEN 1 ELSE 0 END)::int AS humans,
          SUM(CASE WHEN is_bot = true  THEN 1 ELSE 0 END)::int AS bots
        FROM traffic_logs
        WHERE created_at >= NOW() - ${interval}::interval
        GROUP BY path
        ORDER BY hits DESC
        LIMIT 30
      `);

      const topBots = await db.execute(sql`
        SELECT bot_name AS name, COUNT(*)::int AS hits
        FROM traffic_logs
        WHERE is_bot = true
          AND bot_name IS NOT NULL
          AND bot_name NOT LIKE 'BLOCKED-REFERRER:%'
          AND created_at >= NOW() - ${interval}::interval
        GROUP BY bot_name
        ORDER BY hits DESC
        LIMIT 20
      `);

      const countries = await db.execute(sql`
        SELECT COALESCE(country, 'Unknown') AS country, COUNT(*)::int AS hits
        FROM traffic_logs
        WHERE created_at >= NOW() - ${interval}::interval
        GROUP BY country
        ORDER BY hits DESC
        LIMIT 30
      `);

      const seoIssues = await db.execute(sql`
        SELECT path, COUNT(*)::int AS hits_404
        FROM traffic_logs
        WHERE status_code = 404
          AND is_bot = false
          AND created_at >= NOW() - ${interval}::interval
        GROUP BY path
        ORDER BY hits_404 DESC
        LIMIT 20
      `);

      const recentHits = await db.execute(sql`
        SELECT path, method, status_code, country, is_bot, bot_name, user_agent, created_at
        FROM traffic_logs
        WHERE created_at >= NOW() - ${interval}::interval
        ORDER BY created_at DESC
        LIMIT 60
      `);

      const threats = await db.execute(sql`
        SELECT
          path,
          COALESCE(country, 'Unknown')                        AS country,
          user_agent,
          bot_name,
          COUNT(*)::int                                       AS hits,
          MIN(created_at)                                     AS first_seen,
          MAX(created_at)                                     AS last_seen
        FROM traffic_logs
        WHERE bot_name LIKE 'HONEYPOT:%'
          AND created_at >= NOW() - ${interval}::interval
        GROUP BY path, country, user_agent, bot_name
        ORDER BY hits DESC
        LIMIT 50
      `);

      const threatSummary = await db.execute(sql`
        SELECT
          COUNT(*)::int                                       AS total_probes,
          COUNT(DISTINCT path)::int                          AS unique_paths,
          COUNT(DISTINCT COALESCE(country, 'Unknown'))::int  AS countries_probing,
          COUNT(DISTINCT ip)::int                            AS unique_ips
        FROM traffic_logs
        WHERE bot_name LIKE 'HONEYPOT:%'
          AND created_at >= NOW() - ${interval}::interval
      `);

      // Blocked referrers — constitutional exclusions that returned HTTP 403
      const blockedReferrers = await db.execute(sql`
        SELECT
          REPLACE(bot_name, 'BLOCKED-REFERRER:', '') AS label,
          COUNT(*)::int                              AS hits,
          MAX(created_at)                            AS last_seen,
          COUNT(DISTINCT ip)::int                    AS unique_ips
        FROM traffic_logs
        WHERE bot_name LIKE 'BLOCKED-REFERRER:%'
          AND status_code = 403
          AND created_at >= NOW() - ${interval}::interval
        GROUP BY bot_name
        ORDER BY hits DESC
        LIMIT 50
      `);

      res.json({
        window:       windowParam,
        totalHits:    (totals as any)?.total_hits  ?? 0,
        humanHits:    (totals as any)?.human_hits  ?? 0,
        botHits:      (totals as any)?.bot_hits     ?? 0,
        topPages:     ((topPages  as any).rows as any[]).map((r: any) => ({ path: r.path, hits: r.hits, humans: r.humans, bots: r.bots })),
        topBots:      ((topBots   as any).rows as any[]).map((r: any) => ({ name: r.name, hits: r.hits })),
        countries:    ((countries as any).rows as any[]).map((r: any) => ({ country: r.country, hits: r.hits })),
        seoIssues:    ((seoIssues as any).rows as any[]).map((r: any) => ({ path: r.path, hits404: r.hits_404 })),
        recentHits:   ((recentHits as any).rows as any[]).map((r: any) => ({
          path: r.path, method: r.method, statusCode: r.status_code,
          country: r.country, isBot: r.is_bot, botName: r.bot_name,
          userAgent: r.user_agent, browserSignal: trafficBrowserSignal(r.user_agent), createdAt: r.created_at,
        })),
        threats:      ((threats as any).rows as any[]).map((r: any) => ({
          path: r.path, country: r.country, userAgent: r.user_agent,
          browserSignal: trafficBrowserSignal(r.user_agent),
          botName: r.bot_name, hits: r.hits,
          firstSeen: r.first_seen, lastSeen: r.last_seen,
        })),
        threatSummary: {
          totalProbes:      ((threatSummary as any).rows as any[])[0]?.total_probes     ?? 0,
          uniquePaths:      ((threatSummary as any).rows as any[])[0]?.unique_paths     ?? 0,
          countriesProbing: ((threatSummary as any).rows as any[])[0]?.countries_probing ?? 0,
          uniqueIps:        ((threatSummary as any).rows as any[])[0]?.unique_ips       ?? 0,
        },
        blockedReferrers: ((blockedReferrers as any).rows as any[]).map((r: any) => ({
          label: r.label, hits: r.hits,
          lastSeen: r.last_seen, uniqueIps: r.unique_ips,
        })),
        blockedHits: ((blockedReferrers as any).rows as any[]).reduce((sum: number, r: any) => sum + (r.hits ?? 0), 0),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── GET /api/analytics/countries — full country breakdown ──────────────────
  app.get("/api/analytics/countries", authenticate, async (req: Request, res: Response) => {
    try {
      const { db }  = await import("./db");
      const { sql } = await import("drizzle-orm");
      const window  = (req.query.window as string) || "all";

      const intervalMap: Record<string, string | null> = {
        "1h": "1 hour", "24h": "24 hours", "7d": "7 days", "30d": "30 days", "all": null,
      };
      const interval = intervalMap[window] ?? null;
      const whereClause = interval
        ? sql`WHERE country IS NOT NULL AND country != 'XX' AND created_at >= NOW() - ${interval}::interval`
        : sql`WHERE country IS NOT NULL AND country != 'XX'`;

      const rows = await db.execute(sql`
        SELECT
          country,
          COUNT(*)::int                                                            AS hits,
          COUNT(DISTINCT ip)::int                                                  AS unique_ips,
          SUM(CASE WHEN is_bot = false THEN 1 ELSE 0 END)::int                    AS human_hits,
          COUNT(DISTINCT CASE WHEN is_bot = false THEN ip END)::int               AS human_ips,
          MIN(created_at)                                                          AS first_seen,
          MAX(created_at)                                                          AS last_seen
        FROM traffic_logs
        ${whereClause}
        GROUP BY country
        ORDER BY hits DESC
      `);

      const totalRows = await db.execute(sql`
        SELECT
          COUNT(DISTINCT country)::int AS distinct_countries,
          COUNT(DISTINCT ip)::int      AS total_unique_ips,
          COUNT(*)::int                AS total_hits
        FROM traffic_logs
        WHERE country IS NOT NULL AND country != 'XX'
      `);

      const pendingRows = await db.execute(sql`
        SELECT COUNT(DISTINCT ip)::int AS pending_ips
        FROM traffic_logs
        WHERE (country IS NULL OR country = '') AND ip IS NOT NULL
      `);

      res.json({
        ok: true,
        window,
        summary: {
          distinctCountries: ((totalRows as any).rows as any[])[0]?.distinct_countries ?? 0,
          totalUniqueIps:    ((totalRows as any).rows as any[])[0]?.total_unique_ips   ?? 0,
          totalHits:         ((totalRows as any).rows as any[])[0]?.total_hits         ?? 0,
          pendingEnrichment: ((pendingRows as any).rows as any[])[0]?.pending_ips      ?? 0,
        },
        countries: ((rows as any).rows as any[]).map((r: any) => ({
          country:   r.country,
          hits:      r.hits,
          uniqueIps: r.unique_ips,
          humanHits: r.human_hits,
          humanIps:  r.human_ips,
          firstSeen: r.first_seen,
          lastSeen:  r.last_seen,
        })),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Lab Node Registry — WNSP engineering lab onboarding ──────────────────────
  function assignPsiChannel(name: string, country: string): string {
    const charSum = (s: string) => s.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
    const wdm = charSum(name) % 256;
    const oam = (charSum(country) % 50) + 1;
    const pol = charSum(name + country) % 2 === 0 ? "H" : "V";
    return `\u03a8(${wdm},${oam},${pol})`;
  }

  app.get("/api/labs", async (_req: Request, res: Response) => {
    try {
      const nodes = await storage.getLabNodes("active");
      res.json({ nodes });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/labs/register", async (req: Request, res: Response) => {
    try {
      const ALLOWED_NODE_TYPES  = new Set(["lab", "institution", "independent", "network_hub"]);
      const ALLOWED_CAPS        = new Set(["hardware", "software", "physics", "education", "manufacturing", "networking"]);
      const EMAIL_RE            = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const stripHtml           = (s: string) => s.replace(/<[^>]*>/g, "").replace(/[<>]/g, "").trim();

      const { name, country, nodeType, capabilities, contactEmail, message, agplAcknowledged } = req.body;

      if (!name || !country || !contactEmail) {
        return res.status(400).json({ error: "name, country, and contactEmail are required" });
      }
      if (!agplAcknowledged) {
        return res.status(400).json({ error: "AGPL-3.0 acknowledgment is required" });
      }

      const cleanName    = stripHtml(String(name)).slice(0, 200);
      const cleanCountry = stripHtml(String(country)).slice(0, 100);
      const cleanEmail   = String(contactEmail).trim().toLowerCase().slice(0, 254);
      const cleanMsg     = message ? stripHtml(String(message)).slice(0, 1000) : null;
      const cleanType    = ALLOWED_NODE_TYPES.has(String(nodeType)) ? String(nodeType) : "lab";
      const cleanCaps    = Array.isArray(capabilities)
        ? capabilities.filter((c: unknown) => typeof c === "string" && ALLOWED_CAPS.has(c))
        : [];

      if (!cleanName)               return res.status(400).json({ error: "Lab name is required" });
      if (!EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: "Invalid email address" });

      // IP-based rate limit: max 5 registrations per IP per hour
      const ip = (req.headers["x-forwarded-for"] as string || req.socket.remoteAddress || "unknown").split(",")[0].trim();
      const rateLimitOk = await storage.checkRateLimit(ip, "lab_register", 5, 60 * 60 * 1000);
      if (!rateLimitOk) {
        return res.status(429).json({ error: "Too many registrations from this address. Try again later." });
      }
      await storage.incrementRateLimit(ip, "lab_register", 60 * 60 * 1000);

      const psiChannel = assignPsiChannel(cleanName, cleanCountry);
      const node = await storage.registerLabNode({
        name:             cleanName,
        country:          cleanCountry,
        nodeType:         cleanType,
        capabilities:     cleanCaps,
        contactEmail:     cleanEmail,
        message:          cleanMsg,
        psiChannel,
        agplAcknowledged: true,
        status:           "pending",
      });
      res.json({ node });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Build Catalogue — living log of every shipped build ───────────────────────
  app.get("/api/build-catalogue", async (req, res) => {
    try {
      const { category, status, limit } = req.query;
      const builds = await storage.getBuilds({
        category: category as string | undefined,
        status:   status   as string | undefined,
        limit:    limit ? parseInt(limit as string, 10) : undefined,
      });
      res.json(builds);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/build-catalogue/stats", async (_req, res) => {
    try {
      const stats = await storage.getBuildStats();
      res.json(stats);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/build-catalogue", authenticate, async (req, res) => {
    const user = await storage.getUser(req.user!.id);
    if (!user || !["SYSTEM","KERNEL"].includes((user as any).authorityBand ?? "")) {
      return void res.status(403).json({ error: "KERNEL authority required" });
    }
    try {
      const build = await storage.addBuild(req.body);
      res.json(build);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Ψ Channel Activity Board ──────────────────────────────────────────────────
  app.get("/api/psi-board/activity", async (_req, res) => {
    try {
      const activity = await storage.getPsiBoardActivity();
      res.json(activity);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/psi-board/stats", async (_req, res) => {
    try {
      const stats = await storage.getPsiBoardStats();
      res.json(stats);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Spectral Passport ──────────────────────────────────────────────────────
  app.get("/api/passport", authenticate, async (req, res) => {
    try {
      const { db: pdb }       = await import("./db");
      const { users: usersT, wallets: walletsT, lightningWallets, satsStakes, spectralRecords }
        = await import("@shared/schema");
      const { eq: peq, and: pand, desc: pdesc } = await import("drizzle-orm");
      const userId = req.user!.id;

      const [user] = await pdb.select({
        spectralNm: usersT.spectralNm, spectralWdm: usersT.spectralWdm,
        spectralOam: usersT.spectralOam, spectralPol: usersT.spectralPol,
        spectralBand: usersT.spectralBand,
      }).from(usersT).where(peq(usersT.id, userId)).limit(1);

      const [wallet] = await pdb.select({ balance: walletsT.balance, address: walletsT.address })
        .from(walletsT).where(peq(walletsT.userId, userId)).limit(1);

      const [lw] = await pdb.select({ satsBalance: lightningWallets.satsBalance })
        .from(lightningWallets).where(peq(lightningWallets.userId, userId)).limit(1);

      const stakes = await pdb.select({ amountSats: satsStakes.amountSats })
        .from(satsStakes).where(pand(peq(satsStakes.userId, userId), peq(satsStakes.status, "active")));
      const satsStaked = stakes.reduce((acc: bigint, s: any) => acc + BigInt(s.amountSats || 0), 0n);

      const psiChannel = user?.spectralWdm != null
        ? `Ψ(${user.spectralWdm},${user.spectralOam},${user.spectralPol})`
        : null;

      let channelActivity: any[] = [];
      if (psiChannel) {
        channelActivity = await pdb.select({
          id: spectralRecords.id, content: spectralRecords.content,
          label: spectralRecords.label, wavelengthNm: spectralRecords.wavelengthNm,
          band: spectralRecords.band, createdAt: spectralRecords.createdAt,
        }).from(spectralRecords)
          .where(sql`${spectralRecords.psiChannel} = ${psiChannel} AND ${readableSpectralRecords(userId)}`)
          .orderBy(pdesc(spectralRecords.createdAt))
          .limit(15);
      }

      res.json({
        spectralNm: user?.spectralNm, spectralWdm: user?.spectralWdm,
        spectralOam: user?.spectralOam, spectralPol: user?.spectralPol,
        spectralBand: user?.spectralBand, psiChannel,
        nxtBalance: wallet?.balance?.toString() ?? "0",
        walletAddress: wallet?.address ?? "",
        satsBalance: String(lw?.satsBalance ?? 0),
        satsStaked: satsStaked.toString(),
        channelActivity,
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/passport/broadcast", authenticate, async (req, res) => {
    try {
      const { db: pdb }             = await import("./db");
      const { users: usersT, spectralRecords } = await import("@shared/schema");
      const { eq: peq }             = await import("drizzle-orm");
      const { randomUUID }          = await import("crypto");
      const userId = req.user!.id;
      const { message } = req.body;
      if (!message || typeof message !== "string" || !message.trim())
        return res.status(400).json({ error: "message required" });

      const [user] = await pdb.select({
        username: usersT.username, spectralNm: usersT.spectralNm,
        spectralWdm: usersT.spectralWdm, spectralOam: usersT.spectralOam,
        spectralPol: usersT.spectralPol, spectralBand: usersT.spectralBand,
      }).from(usersT).where(peq(usersT.id, userId)).limit(1);

      if (!user?.spectralNm) return res.status(400).json({ error: "No spectral channel assigned" });

      const nm   = parseFloat(String(user.spectralNm));
      const C    = 299792458;
      const H    = 6.62607015e-34;
      const freq = C / (nm * 1e-9);
      const energy      = H * freq;
      const lambdaMass  = energy / (C * C);
      const psiChannel  = `Ψ(${user.spectralWdm},${user.spectralOam},${user.spectralPol})`;

      const [record] = await pdb.insert(spectralRecords).values({
        id:           randomUUID(),
        label:        `BROADCAST:${user.username}`,
        content:      message.trim().slice(0, 280),
        wavelengthNm: nm.toFixed(4),
        psiChannel,
        wdm:          user.spectralWdm!,
        oam:          user.spectralOam!,
        polarisation: user.spectralPol!,
        band:         user.spectralBand ?? "USER",
        energyJoules: energy.toExponential(6),
        lambdaMassKg: lambdaMass.toExponential(6),
        frequencyHz:  freq.toFixed(4),
        data: { visibility: "public", source: "passport-broadcast", ownerId: userId },
      }).returning();

      res.json({ record });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  installLegacyWalletBoundaries(app);
  return httpServer;
}
