import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import crypto from "node:crypto";
import pg from "pg";
import { createServer, type Server } from "node:http";
import express from "express";
import ts from "typescript";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import * as orm from "drizzle-orm";
import * as schema from "@shared/schema";
import { transactionAwareDatabase, afterWalletCommit, walletScope } from "./wallet-transaction-context";
import { enforceWalletOutgoingLock } from "./founder-wallet-lock";
import { changeLegacySats, changeLegacyNxt } from "./legacy-sats";
import { settleLegacyInvoice } from "./legacy-invoice-settlement";
import { assertNewQueueInvoice, processLegacyLightningQueue, DefinitivePaymentFailure } from "./legacy-lightning-payments";
import { purchase } from "./p2p-commerce";
import { createSpectralBundleHandler } from "./spectral-bundle-create-handler";
import { ownedMonetaryReceipts,monetaryDigest } from "./monetary-verification";
import { createVerifiedStakingHandler,stakingSnapshot,ownedStakingOffers } from "./verified-sats-staking";
import { verifiedLightningService } from "./verified-lightning";
import { bech32 } from "bech32";
import { installMonetaryPoolBoundary,monetaryReceiptOwnerBoundary } from "./monetary-policy";
import { applyApprovedCorrection, inspectCorrection } from "./lightning-balance-correction";
import { createInternalFinance } from "./internal-finance";
import { verifyFinanceEvidence } from "@shared/internal-finance";

// This is the only database boundary. No app startup, environment URL or real
// provider module is imported by the route fixture.
const fixture = vi.hoisted(() => ({ db: null as any, pool: null as pg.Pool | null }));
vi.mock("./db", () => ({
  db: new Proxy({}, { get: (_t, key) => {
    const value = fixture.db[key]; return typeof value === "function" ? value.bind(fixture.db) : value;
  }}),
  pool: { connect: () => fixture.pool!.connect(), query: (...args: any[]) => (fixture.pool!.query as any)(...args) },
}));
import { installLegacyWalletBoundaries, LEGACY_WALLET_ROUTES, BLOCKED_LEGACY_WALLET_ROUTES, legacyWalletJob } from "./legacy-wallet-transaction";
import * as lpPools from "./lp-pools";
import { processBtcWithdrawalQueue } from "./btc-withdrawal-attempt";
import { address, payments, Transaction } from "bitcoinjs-lib";

let pool: pg.Pool, server: Server, directory: string, origin: string, started = false;
const paid = vi.fn(async () => true), pay = vi.fn(async () => "fixture-paid");
const bundlePrice = vi.fn(async () => ({ ok: true, json: async () => ({ USD: 66000 }) }));
const sendBtc = vi.fn(async (hex: string) => Transaction.fromHex(hex).getId());
const btcDestination = payments.p2wpkh({ hash: Buffer.alloc(20, 2) }).address!;
const effects: Array<() => void | Promise<void>> = [];
let failAudit = false, failService = false, dropTipResponse = false, loseCommitAck = false;
let dropBundleResponse = false, loseBundleCommitAck = false;
let swapBarrier: (() => Promise<void>) | undefined;
const source = ts.createSourceFile("routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true);
const handlers = new Map<string, { method: string; code: string }>(), functions = new Map<string, string>();
function walk(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(source));
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === "app" && node.arguments.length &&
      ts.isStringLiteral(node.arguments[0])) {
    const fn = node.arguments.at(-1)!;
    if (ts.isArrowFunction(fn)) handlers.set(node.arguments[0].text, { method: node.expression.name.text, code: fn.getText(source) });
  }
  ts.forEachChild(node, walk);
}
walk(source);
const scope: Record<string, any> = {
  crypto,
  // Extracted legacy handlers credit fees to the public reserve; the fixture's synthetic fee account stands in for it.
  PUBLIC_RESERVE_USER_ID: "treasury", PUBLIC_RESERVE_ADDRESS: "NXT-FIXTURE-TREASURY", changeLegacySats, changeLegacyNxt, settleLegacyInvoice, assertNewQueueInvoice, legacyWalletJob, sendBtcOnChain: sendBtc,
  processBtcWithdrawalQueue, broadcastTx: sendBtc,
  constructBtcWithdrawal: async (destination: string, amount: number) => {
    const script = payments.p2wpkh({ hash: Buffer.alloc(20, 1) }).output!;
    const tx = new Transaction();
    tx.addInput(Buffer.alloc(32, 1), 0); tx.setWitness(0, [Buffer.alloc(64, 1)]);
    tx.addOutput(address.toOutputScript(destination), BigInt(amount));
    return { txHex: tx.toHex(), serviceScript: Buffer.from(script).toString("hex"),
      inputs: [{ txid: "01".repeat(32), vout: 0, valueSats: String(amount + 100), script: Buffer.from(script).toString("hex") }] };
  },
  // Outbox persistence is tested, but automatic sending is not run by HTTP tests.
  afterWalletCommit: (effect: () => void) => effects.push(effect),
  lnCheckInvoice: paid, lnDecodeInvoice: async () => 100,
  lnPayInvoice: pay, isUserOutgoingLocked: async () => false,
  checkWithdrawalLimits: async () => null, checkSwapLimits: async () => { await swapBarrier?.(); return null; },
  fireLargeSwapAlert: async () => {}, detectLnProvider: () => "fixture",
  lnCreateInvoice: async () => ({ payment_hash: randomUUID(), payment_request: `fixture-invoice-${randomUUID()}` }),
  _wallets: new Map(), _totalFed: 0, tgAlert: async () => {},
  LN_SATS_PER_NXT: 1000, API_KEY_FEE_SATS: 5000, PROPOSAL_FEE_SATS: 10000,
  COMMUNITY_MINT_SATS_FEE: 50000, COMMUNITY_MINT_WNSP_AMT: "1000",
  WSATS_MIN_SATS: 1000, WSATS_SATS_PER_NXT: 1000, WSATS_MINT_FEE_RATE: .001,
  COL_RATIO: 1.5, SATS_PER_BTC: 100000000, SATS_PER_NXT: 1000, MINT_FEE_RATE: .001,
  RUNE_SWAP_RATE: 1, PROPOSAL_DURATION_MS: 3600000,
  deriveChannel: () => ({ wdm: 10, nm: 550 }), getBand: () => "SYSTEM",
  hasAuthority: () => true, checkC0005: () => ({ passed: true }),
  fetchBtcForWnusd: async () => 66000, fetch: async () => ({ ok: true, json: async () => ({ USD: 66000 }) }),
  isValidMainnetBtcAddress: () => true, _fetchLiveMempool: async () => ({ fast: 1, medium: 1, slow: 1 }),
  lpPools, sql: orm.sql, ledgerEvent: async () => {},
  fireAutoSweep: () => {}, // Tested separately as an explicit job; no scheduling.
  lnurlPayBatchInvoices: async (_addr: string, amount: number) => [{ amountSats: amount, payment_request: `ln-fixture-${randomUUID()}`, payment_hash: randomUUID() }],
  logAction: async (req: any, action: string) => {
    if (failAudit) throw new Error("Synthetic audit failure");
    await fixture.db.insert(schema.auditLogs).values({ userId: req.user.id, action, resource: "fixture" });
  },
};
scope.fixtureImport = async (path: string) => {
  if (path === "./db" || path === "./db.js") return fixture;
  if (path.includes("shared/schema")) return schema;
  if (path === "drizzle-orm") return orm;
  if (path === "crypto") return crypto;
  if (path.includes("btc-withdrawal-processor")) return { processWithdrawalQueue: async () => {} };
  if (path.includes("telegram-bot")) return { sendAdminAlert: async () => {} };
  if (path.includes("nostr-service")) return { publishToNostr: async () => {} };
  if (path.includes("btc-bridge-service")) return { btcBridge: { queueRawContent: async () => {
    if (failService) throw new Error("Synthetic service failure");
    const [row] = await fixture.db.insert(schema.btcInscriptionQueue).values({
      eventType: "fixture", eventRef: randomUUID(), anchorName: "fixture", inscriptionContent: "{}",
      contentBytes: 2, psiChannel: "fixture", triggeredBy: "fixture",
    }).returning();
    return { id: row.id };
  }} };
  if (path.includes("physics")) return { GENESIS_EXECUTION_ADDRESS: "NXT-FIXTURE-TREASURY" };
  if (path.includes("lattice-identity")) throw new Error("No real signing keys in fixture");
  if (path.includes("founder-wallet-lock")) return { isUserOutgoingLocked: async () => false };
  throw new Error(`Unmocked dependency prohibited: ${path}`);
};
scope.storage = {
  createApiKey: async (userId: string, name: string, permissions: string[]) => {
    if (failService) throw new Error("Synthetic key service failure");
    const [apiKey] = await fixture.db.insert(schema.apiKeys).values({ userId, name, permissions, keyHash: "fixture", keyPrefix: "fixture" }).returning();
    return { key: "SYNTHETIC-KEY", apiKey };
  },
  getGovernanceParam: async () => ({ value: "1", category: "fixture" }),
  createGovernanceProposal: async (values: any) => {
    if (failService) throw new Error("Synthetic proposal service failure");
    const [row] = await fixture.db.insert(schema.governanceProposals).values(values).returning(); return row;
  },
  getUserByUsername: async (name: string) => (await fixture.db.select().from(schema.users).where(orm.eq(schema.users.username, name)))[0],
  getWalletByUserId: async (id: string) => (await fixture.db.select().from(schema.wallets).where(orm.eq(schema.wallets.userId, id)))[0],
  getWallet: async (id: string) => (await fixture.db.select().from(schema.wallets).where(orm.eq(schema.wallets.userId, id)))[0],
  getWalletByAddress: async (address:string) => (await fixture.db.select().from(schema.wallets).where(orm.eq(schema.wallets.address,address)))[0],
  updateWalletBalance: async (id: string, balance: string) => fixture.db.update(schema.wallets).set({ balance }).where(orm.eq(schema.wallets.id, id)),
  createTransaction: async () => {},
};
function compile(code: string) {
  const js = ts.transpileModule(`const result=(${code.replaceAll("import(", "fixtureImport(")});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return new Function(...Object.keys(scope), `${js};return result;`)(...Object.values(scope));
}
function namedFunction(path: string, name: string) {
  const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true);
  let text: string | undefined;
  const visit=(node:ts.Node)=>{if(ts.isFunctionDeclaration(node)&&node.name?.text===name) text=node.getText(source).replace(/^export\s+/,"");ts.forEachChild(node,visit);};
  visit(source); if(!text) throw new Error(`Missing fixture function ${name}`);
  return compile(text);
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "wnsp-legacy-pg-"));
  execFileSync("initdb", ["-D",join(directory,"data"),"-A","trust","--no-locale","-U",userInfo().username], { stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55441 -c max_connections=20`,"-w","start"], { stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55441, user: userInfo().username, database: "postgres", password: "", max: 10 });
  fixture.pool = pool;
  const base = transactionAwareDatabase(drizzle(pool, { schema }));
  fixture.db = new Proxy(base, { get(target, property) {
    if (property === "transaction") return async (...args: any[]) => {
      const outer = !walletScope.getStore();
      const result = await (target.transaction as any)(...args);
      if (outer && loseBundleCommitAck && result?.receiptId) {
        loseBundleCommitAck = false; throw new Error("Lost bundle COMMIT acknowledgement");
      }
      if (outer && loseCommitAck) { loseCommitAck = false; throw new Error("Lost COMMIT acknowledgement"); }
      return result;
    };
    return Reflect.get(target, property);
  } });
  // Derive the fixture column names, types and defaults from the real schema,
  // without invoking application initialisers or any migration against app data.
  const tables = [schema.users,schema.wallets,schema.lightningWallets,schema.lightningTransactions,schema.auditLogs,
    schema.apiKeys,schema.governanceProposals,schema.btcInscriptionQueue,schema.communityMints,schema.satsStakes,
    schema.wnusdPositions,schema.wnusdTransactions,schema.wSatsPositions,schema.wSatsTransactions,schema.blockchainBlocks,
    schema.liquidityPools,schema.lpPositions,schema.runeSwaps,schema.transactions,
     schema.p2pListings,schema.p2pListingRecipients,schema.p2pOrders,schema.p2pOrderEvents,schema.spectralBundles,schema.externalPaymentHolds];
  const dialect = new PgDialect();
  const literal = (v: any) => typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : typeof v === "object" ? `'${JSON.stringify(v).replaceAll("'", "''")}'` : String(v);
  for (const table of tables) {
    const config = getTableConfig(table);
    const columns = config.columns.map(col => {
      let d = "";
      if (col.default !== undefined) {
        if (col.default instanceof orm.SQL) {
          const query = dialect.sqlToQuery(col.default);
          d = " DEFAULT " + query.sql.replace(/\$(\d+)/g, (_s, n) => literal(query.params[Number(n)-1]));
        } else d = " DEFAULT " + literal(col.default);
      }
      return `"${col.name}" ${col.getSQLType()}${col.primary ? " PRIMARY KEY" : ""}${col.notNull ? " NOT NULL" : ""}${col.isUnique ? " UNIQUE" : ""}${d}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
    for (const idx of config.indexes.filter(i => i.config.unique)) {
      const names = idx.config.columns.map(c => `"${(c as any).name}"`).join(",");
      await pool.query(`CREATE UNIQUE INDEX "${idx.config.name}" ON "${config.name}" (${names})`);
    }
  }
  // Exercise the prospective access path with the real financial/replay tests.
  await pool.query(readFileSync("migrations/20261117_spectral_bundle_receipt_lookup.sql", "utf8"));
  await pool.query(`CREATE TABLE lightning_payment_queue(id serial PRIMARY KEY,user_id varchar(36),tx_id integer,
    invoice text,amount_sats bigint,status text DEFAULT 'queued',attempts integer DEFAULT 0,last_error text,paid_at timestamp,created_at timestamp DEFAULT now());
    CREATE TABLE orbital_treasury(id varchar(36),source_record_id text,source_label text,source_wavelength_nm numeric,
      source_frequency_hz numeric,source_psi_channel text,source_band text,ordinal_nxt_units bigint,operation_type text,deposited_by text,memo text);
    CREATE TABLE watched_btc_feeds(id serial PRIMARY KEY,address text,txid text UNIQUE,sats_received bigint,note text,credited_at timestamp DEFAULT now())`);
  for (const name of ["ensureLnWallet", "wnspSignTx", "queueBatchPayments"]) scope[name] = compile(functions.get(name)!);
  // queueBatchPayments closes over processBatchQueue; it is deliberately inert
  // until explicitly exercised through the mocked-provider worker below.
  scope.processBatchQueue = async () => {};
  scope.queueBatchPayments = compile(functions.get("queueBatchPayments")!);
  const app = express(); app.use(express.json());
  app.use(async (req: any, res, next) => {
    const [user] = await fixture.db.select().from(schema.users).where(orm.eq(schema.users.id, req.get("x-user") ?? "a"));
    req.user = user;
    return enforceWalletOutgoingLock(req, res, next);
  });
  app.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body: any) => {
      if (dropBundleResponse && ["/api/spectral-bundles/create","/api/verified-sats-staking"].includes(req.path) && body?.ok) {
        dropBundleResponse = false; res.socket!.destroy(); return res;
      }
      if (dropTipResponse && req.path === "/api/lightning/tip") {
        dropTipResponse = false; res.socket!.destroy(); return res;
      }
      return json(body);
    };
    next();
  });
  for (const [path, { method, code }] of handlers) {
    if ([...LEGACY_WALLET_ROUTES, "/api/lightning/invoice/check", "/api/lightning/invoice/:hash",
      "/api/lightning/invoice/recheck-pending", "/api/lightning/unstake/:id", "/api/wnusd/redeem",
      "/api/wsats/redeem", "/api/admin/fix-ln-balance", "/api/spectral-bundles/:id/unwrap",
      ...Object.keys(BLOCKED_LEGACY_WALLET_ROUTES)].includes(path)) {
      (app as any)[method](path, compile(code));
    }
  }
  // Each request gets a fresh handler: no in-memory state can supply recovery.
  app.post("/api/spectral-bundles/create", (req,res)=>createSpectralBundleHandler(pool)(req,res));
  app.post("/api/verified-sats-staking",(req,res)=>createVerifiedStakingHandler(fixture.db)(req,res));
  app.get("/api/verified-sats-staking",monetaryReceiptOwnerBoundary,async(req,res)=>{
    const offers=await fixture.db.transaction(async(tx:any)=>{
      await tx.execute(orm.sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
      return ownedStakingOffers(tx,req.user!.id);
    });
    res.json(offers);
  });
  installLegacyWalletBoundaries(app);
  server = createServer(app); await new Promise<void>(done => server.listen(0,"127.0.0.1",done));
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: any, init?: RequestInit) => {
    if (input === "https://mempool.space/api/v1/prices") return bundlePrice();
    if (typeof input !== "string" || !input.startsWith(`${origin}/`)) throw new Error("Provider/network calls forbidden in fixture");
    return nativeFetch(input, init);
  });
}, 60000);
afterAll(async () => {
  vi.unstubAllGlobals();
  if (server) await new Promise<void>(done => server.close(() => done()));
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D",join(directory,"data"),"-m","immediate","-w","stop"], { stdio: "pipe" });
  if (directory) rmSync(directory,{ recursive: true, force: true });
});
beforeEach(async () => {
  effects.length = 0; failAudit = failService = dropTipResponse = loseCommitAck = false; swapBarrier = undefined; paid.mockClear(); pay.mockClear(); sendBtc.mockClear();
  dropBundleResponse = loseBundleCommitAck = false;
  bundlePrice.mockClear();
  await pool.query(`TRUNCATE users,wallets,lightning_wallets,lightning_transactions,audit_logs,api_keys,
    governance_proposals,btc_inscription_queue,community_mints,sats_stakes,wnusd_positions,wnusd_transactions,
    wsats_positions,wsats_transactions,liquidity_pools,lp_positions,rune_swaps,p2p_listings,p2p_listing_recipients,
     p2p_orders,p2p_order_events,lightning_payment_queue,orbital_treasury,transactions,watched_btc_feeds,spectral_bundles,blockchain_blocks RESTART IDENTITY CASCADE`);
  for (const id of ["a","b","seller","treasury"]) {
    await fixture.db.insert(schema.users).values({ id, username: id, passwordHash: "synthetic-only" });
    await fixture.db.insert(schema.wallets).values({ id, userId: id, address: `NXT-FIXTURE-${id.toUpperCase()}`, balance: "1000" });
    await fixture.db.insert(schema.lightningWallets).values({ userId: id, satsBalance: id === "seller" ? 0 : 100000, totalDeposited: 100000 });
  }
});
async function post(path: string, body: any = {}, key = randomUUID(), user = "a") {
  if(path==="/api/spectral-bundles/create")body={confirmPublic:true,...body};
  return fetch(origin+path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key, "x-user": user }, body: JSON.stringify(body) });
}
async function balance(user = "a") { return BigInt((await pool.query("SELECT sats_balance FROM lightning_wallets WHERE user_id=$1", [user])).rows[0].sats_balance); }
async function listing(amount = 90000) {
  const id = randomUUID();
  await fixture.db.insert(schema.p2pListings).values({ id,sellerId:"seller",sellerWave:"fixture",title:"Synthetic sale",category:"file",priceSats:amount,isPublic:true });
  return id;
}
async function invoice(amount = 100, hash = randomUUID()) {
  const [row] = await fixture.db.insert(schema.lightningTransactions).values({
    userId: "a", type: "deposit", amountSats: amount, paymentHash: hash, paymentRequest: `fixture-${hash}`, spectralSig: "ORIGINAL-SIGNATURE",
  }).returning(); return row;
}
describe("verified sats staking against disposable PostgreSQL",()=>{
  const postStake=async(body:any,user="a")=>{
    const r=await fetch(`${origin}/api/verified-sats-staking`,{method:"POST",
      headers:{"content-type":"application/json","x-user":user,"X-Monetary-Owner":user},body:JSON.stringify({confirmPublic:true,...body})});
    return {status:r.status,body:await r.json()};
  };
  const approve=async(intent:any,userId="a",fundingUserId="treasury")=>{
    await pool.query("UPDATE users SET username='Nexus',role='admin' WHERE id='treasury'");
    const snapshot=await fixture.db.transaction((tx:any)=>stakingSnapshot(tx,userId,intent.stakeId));
    const id=randomUUID();
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
      VALUES($1,'treasury','sats_staking_approved','sats_staking',$2,$3,'success')`,[id,userId,JSON.stringify({
      version:2,userId,intent,snapshotHash:monetaryDigest(snapshot),expiresAt:"2099-01-01T00:00:00.000Z",
      rewardFundingUserId:fundingUserId,evidence:{backingReviewed:true,rewardFundingReviewed:true,
        backingReference:"synthetic reviewed principal custody",rewardFundingReference:"synthetic reviewed reward funding",
        noHistoricalRepair:true,noLinkedIssuance:true},
    })]);
    return {approvalId:id,requestId:randomUUID(),intent,confirmPublic:true,...(intent.operation==="unstake"?{maximumPenaltyUnits:snapshot.stake?.rewardUnits??"0"}:{})};
  };
  const start=async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const result=await postStake(request);
    expect(result.status,JSON.stringify(result.body)).toBe(200);
    return {request,result:result.body};
  };
  const financial=async()=>{
    const state:any={};
    for(const table of ["wallets","lightning_wallets","sats_stakes","transactions","lightning_transactions",
      "wnusd_positions","wnusd_transactions","orbital_treasury","blockchain_blocks","audit_logs"])
      state[table]=(await pool.query(`SELECT row_to_json(t) AS row FROM ${table} t
        ${table==="audit_logs"?"WHERE action<>'sats_staking_declined_v2'":""} ORDER BY row_to_json(t)::text`)).rows;
    return state;
  };
  it("durably refuses an expired exact request and permits a separately reviewed replacement",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    await pool.query(`UPDATE audit_logs SET details=jsonb_set(details,'{expiresAt}','"2000-01-01T00:00:00.000Z"') WHERE id=$1`,[request.approvalId]);
    const before=await financial();
    const replies=await Promise.all(Array.from({length:12},()=>postStake(request)));
    expect(replies.every(r=>r.status===423)).toBe(true);
    expect(replies[0].body).toMatchObject({outcome:"not_posted",requestId:request.requestId,approvalId:request.approvalId,
      requestDigest:monetaryDigest(request)});
    expect(new Set(replies.map(r=>monetaryDigest(r.body))).size).toBe(1);
    expect(await financial()).toEqual(before);
    expect((await pool.query("SELECT count(*) FROM audit_logs WHERE action='sats_staking_declined_v2'")).rows[0].count).toBe("1");
    // Even if eligibility changes, the refused ID must never execute later.
    await pool.query(`UPDATE audit_logs SET details=jsonb_set(details,'{expiresAt}','"2099-01-01T00:00:00.000Z"') WHERE id=$1`,[request.approvalId]);
    expect((await postStake(request)).body).toEqual(replies[0].body);
    const replacement=await approve(request.intent);
    const posted=await postStake(replacement);
    expect(posted.status,JSON.stringify(posted.body)).toBe(200);
    await verifyFinanceEvidence(posted.body.publicEvidence);
    expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("1");
  });
  it("does not assert a terminal refusal when its durable journal cannot be saved",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
    await pool.query(`CREATE FUNCTION reject_staking_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='sats_staking_declined_v2' THEN RAISE EXCEPTION 'synthetic refusal persistence failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_staking_refusal BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_staking_refusal()`);
    try{
      expect((await postStake(request)).body).toMatchObject({outcome:"unknown"});
      expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("0");
    }finally{await pool.query("DROP TRIGGER reject_staking_refusal ON audit_logs; DROP FUNCTION reject_staking_refusal()");}
    await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='a'");
    expect((await postStake(request)).status).toBe(200);
  });
  it("preserves a synthetic old private staking profile without retroactive publication",async()=>{
    const {request,result}=await start();
    await pool.query("DELETE FROM audit_logs WHERE action='monetary_public_adapter_v2'");
    await pool.query("DELETE FROM blockchain_blocks WHERE block_number=1");
    const posting=(await pool.query("SELECT id,details FROM audit_logs WHERE action='sats_staking_posted'")).rows[0];
    delete posting.details.confirmPublic;
    await pool.query("UPDATE audit_logs SET details=$1 WHERE id=$2",[JSON.stringify(posting.details),posting.id]);
    const privateRow=(await pool.query("SELECT details FROM audit_logs WHERE id=$1",[result.receiptId])).rows[0].details;
    privateRow.receipt.source=posting.details;
    privateRow.commitment=monetaryDigest({nonce:privateRow.nonce,receipt:privateRow.receipt});
    await pool.query("UPDATE audit_logs SET details=$1 WHERE id=$2",[JSON.stringify(privateRow),result.receiptId]);
    const block={version:1,blockNumber:0,receiptId:result.receiptId,commitment:privateRow.commitment,previousHash:"0".repeat(64)};
    await pool.query("UPDATE blockchain_blocks SET content=$1 WHERE block_number=0",["NEXUS_MONETARY_V1:"+JSON.stringify({...block,hash:monetaryDigest(block)})]);
    const recovered=await postStake({...request,confirmPublic:undefined});
    expect(recovered.status,JSON.stringify(recovered.body)).toBe(200);
    expect(recovered.body.publicEvidence).toBeUndefined();
    expect((await createInternalFinance(pool).publicRecords()).records).toEqual([]);
    const oldBytes=(await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[result.receiptId])).rows[0].details;
    const exit=await postStake(await approve({operation:"unstake",stakeId:result.stake.stakeId}));
    expect(exit.status,JSON.stringify(exit.body)).toBe(200);
    await verifyFinanceEvidence(exit.body.publicEvidence);
    expect((await createInternalFinance(pool).publicRecords()).records).toEqual([exit.body.publicEvidence]);
    expect((await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[result.receiptId])).rows[0].details).toBe(oldBytes);
  });
  it("blocks a new child action if its disclosed parent's public evidence was removed",async()=>{
    const {result}=await start();
    const request=await approve({operation:"unstake",stakeId:result.stake.stakeId});
    await pool.query("DELETE FROM audit_logs WHERE action='monetary_public_adapter_v2'");
    const before=await financial();
    expect((await postStake(request)).status).toBe(503);
    expect(await financial()).toEqual(before);
  });
  it("requires prospective disclosure, publishes only the new projection and recovers while held",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const before=await financial();
    expect((await postStake({...request,confirmPublic:undefined})).status).toBe(400);
    expect(await financial()).toEqual(before);
    const posted=await postStake({...request,requestId:randomUUID()});
    expect(posted.status,JSON.stringify(posted.body)).toBe(200);
    await verifyFinanceEvidence(posted.body.publicEvidence);
    const publicRecords=await createInternalFinance(pool).publicRecords();
    expect(publicRecords.records).toEqual([posted.body.publicEvidence]);
    const json=JSON.stringify(publicRecords.records);
    for(const hidden of ["userId","stakeId","username","Nexus","synthetic reviewed","approvalId",
      "requestId","backingReference","rewardFundingReference","psiChannel","positionId"])expect(json).not.toContain(hidden);
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
    expect((await postStake({...request,requestId:posted.body.requestId})).body).toEqual(posted.body);
    const after=await financial();
    const next=await approve({operation:"stake",amountSats:1000,lockDays:7});
    expect((await postStake(next)).status).toBe(423);
    // Approval is read-only apart from its private review row.
    expect((await financial()).wallets).toEqual(after.wallets);
  });
  it.each(["stake","claim","extend","unstake"])("atomically rolls back %s when mandatory public inclusion fails",async(operation)=>{
    let stakeId:number|undefined;
    if(operation!=="stake"){
      const {result}=await start();stakeId=result.stake.stakeId;
      if(operation!=="unstake"){vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(Date.parse(result.stake.maturesAt)+1);}
    }
    try{
      const request=await approve(operation==="stake"?{operation,amountSats:1000,lockDays:7}:
        {operation,stakeId,...(operation==="extend"?{lockDays:14}:{})});
      const before=await financial();
      await pool.query(`CREATE FUNCTION reject_public_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='monetary_public_adapter_v2' THEN RAISE EXCEPTION 'synthetic public failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_public_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_public_receipt()`);
      try{
        expect((await postStake(request)).status).toBe(503);
        expect(await financial()).toEqual(before);
      }finally{await pool.query("DROP TRIGGER reject_public_receipt ON audit_logs; DROP FUNCTION reject_public_receipt()");}
      const posted=await postStake(request);
      expect(posted.status,JSON.stringify(posted.body)).toBe(200);
      await verifyFinanceEvidence(posted.body.publicEvidence);
    }finally{vi.useRealTimers();}
  });
  it("funds exact rewards, journals all effects, verifies and deduplicates more callers than pool connections",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const results=await Promise.all(Array.from({length:14},()=>postStake(request)));
    expect(results.map(r=>r.status)).toEqual(Array(14).fill(200));
    expect(new Set(results.map(r=>r.body.receiptId)).size).toBe(1);
    const proof=results[0].body.verification;
    expect(proof.inclusion).toBe("verified");expect(proof.asset).toBe("SATS");expect(proof.decimals).toBe(0);
    expect((await pool.query("SELECT balance::text FROM wallets WHERE user_id='treasury'")).rows[0].balance).toBe("999.99942466");
    expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("1");
    expect((await pool.query("SELECT count(*) FROM wnusd_positions")).rows[0].count).toBe("0");
    const alternate=await postStake({...request,requestId:randomUUID()});
    expect(alternate.status).toBe(409);
    expect((await postStake({...request,intent:{...request.intent,amountSats:2000}})).status).toBe(409);
    expect(await fixture.db.transaction((tx:any)=>ownedMonetaryReceipts(tx,"b"))).toEqual([]);
  });
  it("funds new rewards from the sign-in-disabled public reserve and publishes the reserve as the funder",async()=>{
    const reserve="00000000-0000-4000-8000-0000005e5e7e";
    await pool.query(`INSERT INTO users(id,username,password_hash,role,is_active) VALUES($1,'orbital-public-reserve','!sign-in-disabled','system',false)`,[reserve]);
    await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-PUBLIC-RESERVE',1000)",[reserve]);
    const founderBefore=(await pool.query("SELECT balance::text FROM wallets WHERE user_id='treasury'")).rows[0].balance;
    const posted=await postStake(await approve({operation:"stake",amountSats:1000,lockDays:7},"a",reserve));
    expect(posted.status,JSON.stringify(posted.body)).toBe(200);
    expect((await pool.query("SELECT balance::text FROM wallets WHERE user_id=$1",[reserve])).rows[0].balance).toBe("999.99942466");
    expect((await pool.query("SELECT balance::text FROM wallets WHERE user_id='treasury'")).rows[0].balance).toBe(founderBefore);
    expect(posted.body.publicEvidence.record.terms.fundingAddress).toBe("NXT-PUBLIC-RESERVE");
    await verifyFinanceEvidence(posted.body.publicEvidence);
    // Nobody else may be named as the funder by a founder approval.
    expect((await postStake(await approve({operation:"stake",amountSats:1000,lockDays:7},"a","b"))).status).toBe(423);
  });
  it("refuses a stake whose promised reward would exceed 10% of the treasury, moving nothing",async()=>{
    await pool.query("UPDATE wallets SET balance=0.00575339 WHERE user_id='treasury'");
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const before=await financial();
    const refused=await postStake(request);
    expect(refused.status).toBe(423);
    expect(JSON.stringify(refused.body)).toContain("10% of the treasury");
    const after=await financial();
    for(const table of ["wallets","lightning_wallets","sats_stakes","orbital_treasury"]) expect(after[table]).toEqual(before[table]);
    await pool.query("UPDATE wallets SET balance=0.00575340 WHERE user_id='treasury'");
    expect((await postStake(await approve({operation:"stake",amountSats:1000,lockDays:7}))).status).toBe(200);
  });
  it("rolls back principal, funding, position and journal when durable inclusion fails",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    await pool.query(`CREATE FUNCTION reject_staking_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='monetary_staking_receipt_v2' THEN RAISE EXCEPTION 'synthetic inclusion failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_staking_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_staking_receipt()`);
    try {
      const before=await financial();
      expect((await postStake(request)).status).toBe(503);
      expect(await financial()).toEqual(before);
    }finally{await pool.query("DROP TRIGGER reject_staking_receipt ON audit_logs; DROP FUNCTION reject_staking_receipt()");}
    expect((await postStake(request)).status).toBe(200);
  });
  it("retains exact early penalty in treasury and returns principal only once under concurrent withdrawals",async()=>{
    const {result}=await start();
    const request=await approve({operation:"unstake",stakeId:result.stake.stakeId});
    const results=await Promise.all(Array.from({length:12},()=>postStake(request)));
    expect(results.every(r=>r.status===200)).toBe(true);
    expect(new Set(results.map(r=>r.body.receiptId)).size).toBe(1);
    const r=results[0].body;
    expect(r.principalDelta).toBe("1000");expect(r.feeSats).toBe("0");
    expect(BigInt(r.penaltyUnits)+BigInt(r.rewardUnits)).toBe(57534n);
    expect(BigInt(r.penaltyUnits)).toBeGreaterThan(56000n);
    expect((await pool.query("SELECT ordinal_nxt_units::text FROM orbital_treasury")).rows).toEqual([{ordinal_nxt_units:r.penaltyUnits}]);
    expect((await pool.query("SELECT deposited_by,memo FROM orbital_treasury")).rows).toEqual([
      {deposited_by:"verified-staking",memo:"Reserved NXT; not burned"},
    ]);
    expect((await pool.query("SELECT sats_balance::text FROM lightning_wallets WHERE user_id='a'")).rows[0].sats_balance).toBe("100000");
    const proof=await fixture.db.transaction((tx:any)=>ownedMonetaryReceipts(tx,"a"));
    expect(proof.every((p:any)=>p.inclusion==="verified")).toBe(true);
  });
  it("claims once then extends with a fresh funding debit and withdraws matured principal",async()=>{
    const {result}=await start();
    const stakeId=result.stake.stakeId;
    // Advance the application clock, never rewrite historical maturity evidence.
    const realNow=Date.now;
    const advance=Date.now()+8*86400000;
    const clock=vi.spyOn(Date,"now").mockReturnValue(advance);
    // Handler timestamps use new Date(), so fake only Date, not network timers.
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(advance);
    try{
      const claim=await approve({operation:"claim",stakeId});
      const claims=await Promise.all(Array.from({length:12},()=>postStake(claim)));
      expect(new Set(claims.map(r=>r.body.receiptId)).size).toBe(1);
      const claimed=claims[0];
      expect(claimed.status,JSON.stringify(claimed.body)).toBe(200);
      expect(claimed.body.rewardUnits).toBe("57534");
      const empty=await approve({operation:"claim",stakeId});
      expect((await postStake(empty)).status).toBe(423);
      const extend=await approve({operation:"extend",stakeId,lockDays:14});
      const extensions=await Promise.all(Array.from({length:12},()=>postStake(extend)));
      expect(new Set(extensions.map(r=>r.body.receiptId)).size).toBe(1);
      const extended=extensions[0];
      expect(extended.status,JSON.stringify(extended.body)).toBe(200);
      expect(extended.body.stake.rewardUnits).toBe("134246");
      vi.setSystemTime(advance+15*86400000);
      const withdrawal=await postStake(await approve({operation:"unstake",stakeId}));
      expect(withdrawal.status,JSON.stringify(withdrawal.body)).toBe(200);
      expect(withdrawal.body.penaltyUnits).toBe("0");expect(withdrawal.body.rewardUnits).toBe("134246");
      expect((await pool.query("SELECT balance::text FROM wallets WHERE user_id='a'")).rows[0].balance).toBe("1000.00191780");
    }finally{vi.useRealTimers();clock.mockRestore();Date.now=realNow;}
  });
  it("rejects historical, altered, restricted, unfunded and cross-account operations without moving value",async()=>{
    const missing=await approve({operation:"claim",stakeId:999});
    expect((await postStake(missing)).status).toBe(423);
    const req=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const baseline=await financial();
    expect((await postStake(req,"b")).status).toBe(423);
    expect(await financial()).toEqual(baseline);
    await pool.query("UPDATE wallets SET balance=0 WHERE user_id='treasury'");
    expect((await postStake(req)).status).toBe(423);
    expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("0");
    await pool.query("UPDATE wallets SET balance=1000 WHERE user_id='treasury'");
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
    expect((await postStake(req)).status).toBe(423);
    await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='a'");
    const posted=await postStake({...req,requestId:randomUUID()});
    expect(posted.status).toBe(200);
    await pool.query("UPDATE transactions SET amount=amount+1 WHERE type='staking_reward_reserve'");
    const proof=await fixture.db.transaction((tx:any)=>ownedMonetaryReceipts(tx,"a",posted.body.receiptId));
    expect(proof[0].inclusion).toBe("reconciliation_required");
    expect((await postStake({...req,requestId:posted.body.requestId})).status).toBe(423);
  });
  it("recovers the same committed receipt after losing the commit acknowledgement",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    loseBundleCommitAck=true; // existing fixture loses acknowledgement for any receipt-bearing result
    expect((await postStake(request)).status).toBe(503);
    const posted=await postStake(request);
    expect(posted.status).toBe(200);expect(posted.body.verification.inclusion).toBe("verified");
    expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("1");
  });
  it("recovers a lost HTTP confirmation and rejects a stale owner header",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const changed=await fetch(`${origin}/api/verified-sats-staking`,{method:"POST",
      headers:{"content-type":"application/json","x-user":"a","X-Monetary-Owner":"b"},body:JSON.stringify(request)});
    expect(changed.status).toBe(409);
    dropBundleResponse=true;
    await expect(postStake(request)).rejects.toThrow();
    const result=await postStake(request);
    expect(result.status).toBe(200);
    expect((await pool.query("SELECT count(*) FROM sats_stakes")).rows[0].count).toBe("1");
    expect((await postStake(request)).body.receiptId).toBe(result.body.receiptId);
  });
  it.each(["claim","extend","unstake"])("rolls back every %s effect on inclusion failure and recovers after a lost confirmation",async(operation)=>{
    const {result}=await start();
    if(operation!=="unstake"){vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(Date.parse(result.stake.maturesAt)+1);}
    try{
      const request=await approve({operation,stakeId:result.stake.stakeId,...(operation==="extend"?{lockDays:14}:{})});
      const before=await financial();
      await pool.query(`CREATE FUNCTION reject_staking_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='monetary_staking_receipt_v2' THEN RAISE EXCEPTION 'synthetic inclusion failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_staking_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_staking_receipt()`);
      try{
        expect((await postStake(request)).status).toBe(503);
        expect(await financial()).toEqual(before);
      }finally{await pool.query("DROP TRIGGER reject_staking_receipt ON audit_logs; DROP FUNCTION reject_staking_receipt()");}
      loseBundleCommitAck=true;
      expect((await postStake(request)).status).toBe(503);
      const recovered=await postStake(request);
      expect(recovered.status).toBe(200);expect(recovered.body.verification.inclusion).toBe("verified");
      expect((await postStake(request)).body).toEqual(recovered.body);
      expect((await pool.query("SELECT count(*) FROM lightning_transactions WHERE type=$1",[`verified_${operation}`])).rows[0].count).toBe("1");
    }finally{vi.useRealTimers();}
  });
  it.each([[15768,"1"],[15769,"2"],[15770,"2"]])("rounds early penalty half-up at %i milliseconds remaining",async(remaining,penalty)=>{
    const {result}=await start();
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(Date.parse(result.stake.maturesAt)-Number(remaining));
    try{
      const request=await approve({operation:"unstake",stakeId:result.stake.stakeId});
      const before=await financial();
      const rejected=await postStake({...request,maximumPenaltyUnits:"0"});
      expect(rejected.status).toBe(423);
      expect(await financial()).toEqual(before);
      const posted=await postStake({...request,requestId:randomUUID()});
      expect(posted.status,JSON.stringify(posted.body)).toBe(200);
      expect(posted.body.penaltyUnits).toBe(penalty);
      expect(BigInt(posted.body.rewardUnits)+BigInt(penalty)).toBe(57534n);
      expect(posted.body.principalDelta).toBe("1000");
    }finally{vi.useRealTimers();}
  });
  it("offers owner-bound exact quotes, holds unsupported positions, and recovers from the server after browser storage loss",async()=>{
    const request=await approve({operation:"stake",amountSats:1000,lockDays:7});
    const read=async(owner="a",header=owner)=>{
      const r=await fetch(`${origin}/api/verified-sats-staking`,{headers:{"x-user":owner,"X-Monetary-Owner":header}});
      return {status:r.status,body:await r.json()};
    };
    expect((await read("b","a")).status).toBe(409);
    expect((await read("b")).body.offers).toEqual([]);
    const quote=(await read()).body.offers[0];
    expect(quote.reason).toBeNull();expect(quote.quote).toMatchObject({principalDelta:"-1000",fundingUnits:"57534",feeSats:"0"});
    await pool.query("UPDATE wallets SET balance=0 WHERE user_id='treasury'");
    expect((await read()).body.offers[0].reason).toContain("funding is unavailable");
    await pool.query("UPDATE wallets SET balance=1000 WHERE user_id='treasury'");
    const posted=await postStake(request);
    const recovery=(await read()).body.offers[0].recoveryRequest;
    expect(recovery).toEqual(request);
    expect((await postStake(recovery)).body.receiptId).toBe(posted.body.receiptId);
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
    const heldBalances=await financial();
    expect((await postStake(recovery)).body.receiptId).toBe(posted.body.receiptId);
    expect(await financial()).toEqual(heldBalances);
    await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='a'");
    const historical=(await pool.query(`INSERT INTO sats_stakes(user_id,amount_sats,lock_days,matures_at,nxt_yield)
      VALUES('a',1000,7,now()-interval '1 day',1) RETURNING id`)).rows[0].id;
    await approve({operation:"unstake",stakeId:historical});
    const held=(await read()).body.offers.find((o:any)=>o.intent.stakeId===historical);
    expect(held.reason).toContain("Historical or missing stake");
    const untouched=await financial();
    expect((await postStake({approvalId:held.approvalId,requestId:randomUUID(),intent:held.intent,maximumPenaltyUnits:"100000000"})).status).toBe(423);
    expect(await financial()).toEqual(untouched);
  });
  it("leaves V1 bundle receipt bytes unchanged when appending and verifying V2 staking",async()=>{
    const oldResponse=await post("/api/spectral-bundles/create",{nxtAmount:"1"});
    expect(oldResponse.status).toBe(200);
    const bundle=await oldResponse.json();
    const saved=(await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[bundle.receiptId])).rows[0].details;
    const oldBlock=(await pool.query("SELECT content FROM blockchain_blocks ORDER BY block_number LIMIT 1")).rows[0].content;
    const {result}=await start();
    expect((await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[bundle.receiptId])).rows[0].details).toBe(saved);
    expect((await pool.query("SELECT content FROM blockchain_blocks ORDER BY block_number LIMIT 1")).rows[0].content).toBe(oldBlock);
    const verified=await fixture.db.transaction((tx:any)=>ownedMonetaryReceipts(tx,"a"));
    expect(verified.map((r:any)=>r.receiptId).sort()).toEqual([bundle.receiptId,result.receiptId].sort());
    expect(verified.every((r:any)=>r.inclusion==="verified")).toBe(true);
  });
});

describe("audited legacy routes against socket-only PostgreSQL", () => {
  describe("prospective collateral and correction boundaries", () => {
    const create = "/api/spectral-bundles/create";
    const financialState = async () => {
      const state: Record<string, unknown> = {};
      for (const table of ["users","wallets","lightning_wallets","lightning_transactions",
        "spectral_bundles","wnusd_positions","wnusd_transactions","transactions","audit_logs"]) {
        state[table] = (await pool.query(`SELECT row_to_json(t) record FROM ${table} t ORDER BY id`)).rows;
      }
      return state;
    };
    it("disables the unaudited setter even for Nexus admin and approval-shaped inputs", async () => {
      await pool.query("UPDATE users SET username='Nexus',role='admin' WHERE id='a'");
      const before=await financialState();
      for (const body of [{targetUserId:"b",correctSats:999999}, {}, {approvalId:randomUUID(),correctionKey:"synthetic-approved"}]) {
        const response=await post("/api/admin/fix-ln-balance",body);
        expect(response.status).toBe(423);
        expect(await response.json()).toMatchObject({code:"APPROVED_CORRECTION_REQUIRED"});
      }
      expect(await financialState()).toEqual(before);
    });
    it.each([
      {nxtAmount:1,satsAmount:1}, {nxtAmount:1,runesAmount:1},
      {satsAmount:0.1}, {runesAmount:"0.00000001"}, {nxtAmount:1,satsAmount:"1junk"},
      {nxtAmount:"1junk"}, {nxtAmount:-1}, {nxtAmount:"Infinity"}, {nxtAmount:0},
      {nxtAmount:1,satsAmount:[]}, {nxtAmount:1,runesAmount:true},
      {nxtAmount:"0.000000001"}, {nxtAmount:"1000000000000"},
    ])("rejects unsupported or malformed input before price calls and all writes: %j", async body => {
      const before=await financialState();
      const response=await post(create,body);
      expect([400,422]).toContain(response.status);
      expect(bundlePrice).not.toHaveBeenCalled();
      expect(await financialState()).toEqual(before);
    });
    it("posts NXT, position and linked receipts together without claiming sats custody", async () => {
      const response=await post(create,{nxtAmount:"12.12345678",runesAmount:0,satsAmount:"0"});
      expect(response.status).toBe(200);
      const body=await response.json();
      expect(body).toMatchObject({ok:true,bundle:{nxtLocked:"12.12345678",satsLocked:0,runesLocked:0}});
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("987.87654322");
      expect(await balance()).toBe(100000n);
      const audit=(await pool.query("SELECT details FROM audit_logs WHERE action='spectral_bundle_nxt_posted'")).rows[0].details;
      expect(audit).toMatchObject({satsDebited:"0",runesDebited:"0",valuationOnly:true});
      expect((await pool.query("SELECT collateral_sats FROM wnusd_positions WHERE id=$1",[audit.positionId])).rows[0].collateral_sats).toBe("0");
      expect((await pool.query("SELECT metadata FROM transactions WHERE id=$1",[audit.receiptId])).rows[0].metadata)
        .toMatchObject({bundleId:body.bundle.id,positionId:audit.positionId,asset:"NXT"});
      expect((await pool.query("SELECT type,sats_delta FROM wnusd_transactions WHERE position_id=$1",[audit.positionId])).rows)
        .toEqual([{type:"bundle_mint",sats_delta:"0"}]);
      const before=await financialState();
      expect((await post("/api/wnusd/redeem",{positionId:audit.positionId})).status).toBe(409);
      expect((await post(`/api/spectral-bundles/${body.bundle.id}/unwrap`)).status).toBe(409);
      expect(await financialState()).toEqual(before);
    });
    it("posts concurrent identical intents once and returns the same linked result", async () => {
      const key=randomUUID();
      // Exceed the 10-connection pool to catch nested-pool lock-check stalls.
      const responses=await Promise.all(Array.from({length:15},()=>post(create,{nxtAmount:10},key)));
      expect(responses.map(r=>r.status)).toEqual(Array(15).fill(200));
      const bodies=await Promise.all(responses.map(r=>r.json()));
      for (const body of bodies) expect(body).toEqual(bodies[0]);
      const body=bodies[0];
      expect(body).toMatchObject({ok:true,requestId:key,positionId:expect.any(String),receiptId:expect.any(String)});
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("990.00000000");
      for (const table of ["spectral_bundles","wnusd_positions","wnusd_transactions","transactions","audit_logs"]) {
        expect((await pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n).toBe(table==="audit_logs" ? "3" : "1");
      }
      expect((await pool.query("SELECT metadata FROM transactions WHERE id=$1",[body.receiptId])).rows[0].metadata)
        .toMatchObject({bundleId:body.bundle.id,positionId:body.positionId});
      const before=await financialState();
      bundlePrice.mockClear();
      bundlePrice.mockRejectedValueOnce(new Error("Price offline on retry"));
      expect(await (await post(create,{nxtAmount:"10.00000000"},key)).json()).toEqual(body);
      expect(bundlePrice).not.toHaveBeenCalled();
      expect(await financialState()).toEqual(before);
      // Different intents remain legitimate separate postings if funds remain.
      bundlePrice.mockReset().mockImplementation(async()=>({ok:true,json:async()=>({USD:66000})}));
      expect((await post(create,{nxtAmount:10})).status).toBe(200);
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("980.00000000");
    });
    it.each(["HTTP","COMMIT"])("recovers the committed bundle after a lost %s acknowledgement", async loss => {
      const key=randomUUID();
      if (loss==="HTTP") {
        dropBundleResponse=true;
        await expect(post(create,{nxtAmount:10},key)).rejects.toThrow();
      } else {
        loseBundleCommitAck=true;
        const response=await post(create,{nxtAmount:10},key);
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({outcome:"unknown"});
      }
      const before=await financialState();
      const original=(await pool.query("SELECT details FROM audit_logs WHERE action='spectral_bundle_nxt_posted'")).rows[0].details.response;
      // Recovery reads the committed database receipt, not a new valuation.
      const replies=await Promise.all([post(create,{nxtAmount:10},key),post(create,{nxtAmount:10},key)]);
      for (const reply of replies) {
        expect(reply.status).toBe(200);
        const recovered=await reply.json();
        expect(recovered).toMatchObject(original);
        await verifyFinanceEvidence(recovered.publicEvidence);
      }
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("990.00000000");
      expect(await financialState()).toEqual(before);
    });
    it("rejects changed payloads, requires an intent, and scopes keys to the account", async () => {
      const key=randomUUID();
      expect((await post(create,{nxtAmount:10},key)).status).toBe(200);
      const before=await financialState();
      expect((await post(create,{nxtAmount:11},key)).status).toBe(409);
      expect((await post(create,{nxtAmount:10,satsAmount:1},key)).status).toBe(422);
      for (const id of ["", "not-a-key"]) {
        expect((await post(create,{nxtAmount:10},id)).status).toBe(400);
      }
      expect((await fetch(origin+create,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({nxtAmount:10})})).status).toBe(400);
      expect(await financialState()).toEqual(before);
      const other=await post(create,{nxtAmount:10},key,"b");
      expect(other.status).toBe(200);
      expect((await other.json()).bundle.userId).toBe("b");
      expect((await pool.query("SELECT balance FROM wallets WHERE id='b'")).rows[0].balance).toBe("990.00000000");
    });
    it("accepts the client's body intent and rejects concurrent conflicting reuse", async () => {
      const key=randomUUID();
      const response=await fetch(origin+create,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({nxtAmount:"10",runesAmount:0,satsAmount:0,idempotencyKey:key,confirmPublic:true})});
      expect(response.status).toBe(200);
      const body=await response.json();
      expect(await (await post(create,{nxtAmount:10},key)).json()).toEqual(body);
      const before=await financialState();
      expect((await post(create,{nxtAmount:10,idempotencyKey:randomUUID()},key)).status).toBe(400);
      expect((await post(create,{nxtAmount:10,ignored:true},key)).status).toBe(400);
      expect(await financialState()).toEqual(before);
      const concurrentKey=randomUUID();
      const results=await Promise.all([post(create,{nxtAmount:10},concurrentKey),post(create,{nxtAmount:"10.00000001"},concurrentKey)]);
      expect(results.map(r=>r.status).sort()).toEqual([200,409]);
      expect((await pool.query("SELECT count(*) n FROM spectral_bundles")).rows[0].n).toBe("2");
    });
    it("recovers while held without a new debit, but applies holds to every new intent", async () => {
      const key=randomUUID();
      const original=await (await post(create,{nxtAmount:1000},key)).json();
      expect(await (await post(create,{nxtAmount:1000},key)).json()).toEqual(original);
      await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
      let before=await financialState();
      expect((await post(create,{nxtAmount:1000},key)).status).toBe(200);
      expect((await post(create,{nxtAmount:1})).status).toBe(423);
      expect(await financialState()).toEqual(before);
      await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='a';UPDATE wallets SET locked_balance=1 WHERE id='a'");
      before=await financialState();
      expect((await post(create,{nxtAmount:1000},key)).status).toBe(200);
      expect((await post(create,{nxtAmount:1})).status).toBe(400);
      expect(await financialState()).toEqual(before);
    });
    it.each(["spectral_bundles","wnusd_positions","wnusd_transactions","transactions","audit_logs"])(
      "rolls back the NXT debit and all records when %s cannot be stored", async table => {
        const key=randomUUID();
        const before=await financialState();
        await pool.query(`CREATE FUNCTION reject_bundle_write() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'Synthetic posting failure'; END $$;
          CREATE TRIGGER reject_bundle_write BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION reject_bundle_write()`);
        try {
          expect((await post(create,{nxtAmount:10},key)).status).toBe(503);
          expect(await financialState()).toEqual(before);
        } finally { await pool.query(`DROP TRIGGER reject_bundle_write ON ${table}; DROP FUNCTION reject_bundle_write()`); }
        expect((await post(create,{nxtAmount:10},key)).status).toBe(200);
        expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("990.00000000");
      });
    it("cannot overspend NXT under concurrent submissions", async () => {
      const responses=await Promise.all(Array.from({length:5},()=>post(create,{nxtAmount:700})));
      expect(responses.filter(r=>r.status===200)).toHaveLength(1);
      expect(responses.filter(r=>r.status===400)).toHaveLength(4);
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("300.00000000");
      for (const table of ["spectral_bundles","wnusd_positions","wnusd_transactions","transactions","audit_logs"]) {
        expect((await pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n).toBe(table==="audit_logs" ? "3" : "1");
      }
    });
    it("rechecks a wallet hold applied while the price request was pending", async () => {
      bundlePrice.mockImplementationOnce(async () => {
        await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
        return {ok:true,json:async()=>({USD:66000})};
      });
      expect((await post(create,{nxtAmount:10})).status).toBe(423);
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("1000.00000000");
      expect((await pool.query("SELECT count(*) n FROM spectral_bundles")).rows[0].n).toBe("0");
    });
    it.each(["missing","insufficient"])("does not post collateral with a %s wallet", async state => {
      if (state==="missing") await pool.query("DELETE FROM wallets WHERE id='a'");
      const before=await financialState();
      expect((await post(create,{nxtAmount:1001})).status).toBe(400);
      expect(await financialState()).toEqual(before);
    });
    it("does not post a bundle using an invalid price", async () => {
      bundlePrice.mockImplementationOnce(async()=>({ok:true,json:async()=>({USD:0})}));
      const before=await financialState();
      expect((await post(create,{nxtAmount:10})).status).toBe(503);
      expect(await financialState()).toEqual(before);
    });
    it("preserves outgoing holds and locked NXT without mutation", async () => {
      await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
      let before=await financialState();
      expect((await post(create,{nxtAmount:1})).status).toBe(423);
      expect(await financialState()).toEqual(before);
      await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='a'; UPDATE wallets SET locked_balance=1 WHERE id='a'");
      before=await financialState();
      expect((await post(create,{nxtAmount:1})).status).toBe(400);
      expect(await financialState()).toEqual(before);
    });
    it("leaves unproven historical positions unchanged on sats redemption", async () => {
      const id=randomUUID();
      await fixture.db.insert(schema.wnusdPositions).values({id,userId:"a",collateralSats:1000,
        nxtFeeSent:"0",wnusdMinted:"0.4",colRatioPct:"150",btcUsdAtMint:"66000"});
      const before=await financialState();
      const response=await post("/api/wnusd/redeem",{positionId:id});
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({code:"COLLATERAL_EVIDENCE_REQUIRED"});
      expect(await financialState()).toEqual(before);
    });
    it("does not unwrap old mixed collateral or redeem unrelated positions of equal value", async () => {
      const bundleId=randomUUID();
      await fixture.db.insert(schema.spectralBundles).values({
        id:bundleId,userId:"a",nxtLocked:"10",runesLocked:1,satsLocked:1000,totalSatsEq:12000,
        totalUsdValue:"7.92",wnusdMinted:"5.28",colRatioPct:"150",btcUsdAtMint:"66000",psiChannel:"fixture",
      });
      await fixture.db.insert(schema.wnusdPositions).values([1,2].map(()=>({
        id:randomUUID(),userId:"a",collateralSats:12000,nxtFeeSent:"0",
        wnusdMinted:"5.28",colRatioPct:"150",btcUsdAtMint:"66000",
      })));
      const before=await financialState();
      const response=await post(`/api/spectral-bundles/${bundleId}/unwrap`);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({code:"BUNDLE_REDEMPTION_PAUSED"});
      expect(bundlePrice).not.toHaveBeenCalled();
      expect(await financialState()).toEqual(before);
    });
    it("applies synthetic evidence-bound corrections only once across concurrent replays", async () => {
      const userId=randomUUID(),founderId=randomUUID(),approvalId=randomUUID();
      await fixture.db.insert(schema.users).values([
        {id:userId,username:"SyntheticCorrection",passwordHash:"fixture"},
        {id:founderId,username:"Nexus",role:"admin",passwordHash:"fixture"},
      ]);
      await fixture.db.insert(schema.lightningWallets).values({userId,satsBalance:100,totalDeposited:100});
      const {snapshotHash}=await inspectCorrection(pool,userId);
      const correctionKey="synthetic-correction-only";
      await fixture.db.insert(schema.auditLogs).values({
        id:approvalId,userId:founderId,action:"lightning_balance_correction_approved",
        resource:"lightning_wallet",resourceId:userId,status:"success",
        details:{correctionKey,userId,snapshotHash,target:{satsBalance:"90",totalDeposited:"100",totalWithdrawn:"0"},
          reason:"Synthetic correction replay fixture only",evidence:{
            deposits:"synthetic deposit review",withdrawals:"synthetic withdrawal review",
            otherActivity:"synthetic activity review",priorApprovals:"synthetic approval review"},
          expiresAt:"2099-01-01T00:00:00.000Z"},
      });
      const results=await Promise.all(Array.from({length:3},()=>applyApprovedCorrection(pool,approvalId,correctionKey)));
      expect(results.filter(r=>r.status==="applied")).toHaveLength(1);
      expect(results.filter(r=>r.status==="already_applied")).toHaveLength(2);
      expect(await balance(userId)).toBe(90n);
      expect((await pool.query("SELECT count(*) n FROM lightning_transactions WHERE type='balance_correction'")).rows[0].n).toBe("1");
      expect((await pool.query("SELECT count(*) n FROM audit_logs WHERE action='lightning_balance_correction_applied'")).rows[0].n).toBe("1");
    });
  });
  describe("tip intent recovery", () => {
    const path = "/api/lightning/tip";
    const body = { recipientUsername: "b", amountSats: 1000, memo: "Synthetic stream tip" };
    const counts = async () => (await pool.query(`SELECT
      (SELECT count(*)::int FROM lightning_transactions WHERE type='tip_sent') sent,
      (SELECT count(*)::int FROM lightning_transactions WHERE type='tip_received') received,
      (SELECT count(*)::int FROM audit_logs WHERE action='legacy_wallet_request') receipts`)).rows[0];

    it("replays one committed receipt for concurrent duplicate requests, but a new intent tips again", async () => {
      const key = randomUUID();
      const replies = await Promise.all(Array.from({ length: 5 }, () => post(path, body, key)));
      expect(replies.map(r => r.status)).toEqual([200, 200, 200, 200, 200]);
      const receipts = await Promise.all(replies.map(r => r.json()));
      for (const receipt of receipts) expect(receipt).toEqual(receipts[0]);
      expect(receipts[0]).toMatchObject({ ok: true, requestId: key, amountSats: 1000 });
      expect(await balance()).toBe(99000n); expect(await balance("b")).toBe(101000n);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
      expect((await post(path, body, randomUUID())).status).toBe(200);
      expect(await balance()).toBe(98000n);
      expect(await counts()).toEqual({ sent: 2, received: 2, receipts: 2 });
      expect(pay).not.toHaveBeenCalled(); expect(paid).not.toHaveBeenCalled(); expect(sendBtc).not.toHaveBeenCalled();
    });

    it("recovers after the HTTP confirmation is lost without a second debit", async () => {
      const key = randomUUID();
      dropTipResponse = true;
      await expect(post(path, body, key)).rejects.toThrow();
      expect(await balance()).toBe(99000n);
      expect((await post(path, body, key)).status).toBe(200);
      expect(await balance()).toBe(99000n);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
    });

    it("reports an unknown commit outcome truthfully, then recovers the durable receipt", async () => {
      const key = randomUUID();
      loseCommitAck = true;
      const response = await post(path, body, key);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ outcome: "unknown" });
      expect(await balance()).toBe(99000n);
      expect((await post(path, body, key)).status).toBe(200);
      expect(await balance()).toBe(99000n);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
    });

    it.each([
      { amountSats: 1001 }, { recipientUsername: "seller" }, { memo: "Different tip" },
    ])("rejects conflicting reuse without changing any balances: %j", async change => {
      const key = randomUUID();
      expect((await post(path, body, key)).status).toBe(200);
      expect((await post(path, { ...body, ...change }, key)).status).toBe(409);
      expect(await balance()).toBe(99000n); expect(await balance("b")).toBe(101000n);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
    });

    it("binds identical keys to the authenticated sender, not to a shared global intent", async () => {
      const key = randomUUID();
      expect((await post(path, body, key)).status).toBe(200);
      expect((await post(path, body, key, "treasury")).status).toBe(200);
      expect(await balance()).toBe(99000n); expect(await balance("treasury")).toBe(99000n);
      expect(await balance("b")).toBe(102000n);
      expect(await counts()).toEqual({ sent: 2, received: 2, receipts: 2 });
    });

    it("rolls back both balances and both transaction entries if receipt storage fails", async () => {
      const key = randomUUID();
      await pool.query(`CREATE FUNCTION reject_tip_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='legacy_wallet_request' THEN RAISE EXCEPTION 'Synthetic receipt failure'; END IF;
        RETURN NEW; END $$;
        CREATE TRIGGER reject_tip_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_tip_receipt()`);
      try {
        expect((await post(path, body, key)).status).toBe(503);
        expect(await balance()).toBe(100000n); expect(await balance("b")).toBe(100000n);
        expect(await counts()).toEqual({ sent: 0, received: 0, receipts: 0 });
      } finally { await pool.query("DROP TRIGGER reject_tip_receipt ON audit_logs; DROP FUNCTION reject_tip_receipt()"); }
      expect((await post(path, body, key)).status).toBe(200);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
    });

    it("does not spend sats held for a purchase, and still checks outgoing authority on replay", async () => {
      const key = randomUUID();
      expect((await post(path, body, key)).status).toBe(200);
      await purchase(pool, await listing(98000), "a", "fixture", randomUUID());
      expect(await balance()).toBe(1000n);
      // A committed replay succeeds even when the original balance has changed.
      expect((await post(path, body, key)).status).toBe(200);
      expect((await post(path, { ...body, amountSats: 1001 })).status).toBe(400);
      await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='a'");
      expect((await post(path, body, key)).status).toBe(423);
      expect((await post(path, body)).status).toBe(423);
      expect(await balance()).toBe(1000n);
      expect(await counts()).toEqual({ sent: 1, received: 1, receipts: 1 });
    });

    it("preserves an indefinite founder hold and accepts incoming credits to the held wallet", async () => {
      await pool.query("UPDATE users SET username='UncJuddy' WHERE id='a'");
      expect((await post(path, body)).status).toBe(423);
      expect((await post(path, { ...body, recipientUsername: "UncJuddy" }, randomUUID(), "b")).status).toBe(200);
      expect(await balance()).toBe(101000n);
    });
  });

  it("applies the staged non-destructive record widening without changing any history", async () => {
    await pool.query("ALTER TABLE rune_swaps ALTER COLUMN rune_amount TYPE integer;ALTER TABLE rune_swaps ALTER COLUMN rate TYPE numeric(10,4)");
    await fixture.db.insert(schema.runeSwaps).values({userId:"a",username:"a",direction:"historical",nxtAmount:"123.456",runeAmount:123456,rate:"1.2345",note:"Preserve exact historical record"});
    const before=(await pool.query("SELECT row_to_json(r) record FROM rune_swaps r")).rows;
    await pool.query(readFileSync("migrations/20261027_legacy_sats_record_capacity.sql","utf8"));
    expect((await pool.query("SELECT row_to_json(r) record FROM rune_swaps r")).rows).toEqual(before);
    await fixture.db.insert(schema.runeSwaps).values({userId:"a",username:"a",direction:"sats_to_rune",nxtAmount:"0",runeAmount:21000000000000,rate:"1000000"});
    expect((await pool.query("SELECT rune_amount::text FROM rune_swaps WHERE direction='sats_to_rune'")).rows[0].rune_amount).toBe("21000000000000");
  });
  it("rolls back a swap rather than deducting sats when the other wallet is missing", async () => {
    await pool.query("DELETE FROM wallets WHERE user_id='a'");
    expect((await post("/api/lightning/swap/to-nxt",{amountSats:1000})).status).toBe(500);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT count(*) n FROM lightning_transactions")).rows[0].n).toBe("0");
  });
  it("serializes duplicate provider deposits across different wallets even if duplicate invoice text differs", async () => {
    const first=await invoice();
    const [second]=await fixture.db.insert(schema.lightningTransactions).values({
      userId:"b",type:"deposit",amountSats:100,paymentHash:first.paymentHash,paymentRequest:"fixture-historical-alias",
    }).returning();
    const results=await Promise.all([
      fetch(origin+`/api/lightning/invoice/check?txId=${first.id}`),
      fetch(origin+`/api/lightning/invoice/check?txId=${second.id}`,{headers:{"x-user":"b"}}),
    ]);
    expect(results.map(r=>r.status)).toEqual([200,200]);
    expect(await balance("a")+await balance("b")).toBe(200100n);
  });
  it("holds the old writer's row lock until its debit and token credit have committed", async () => {
    let entered!:()=>void, release!:()=>void;
    const ready=new Promise<void>(resolve=>{entered=resolve;}), gate=new Promise<void>(resolve=>{release=resolve;});
    swapBarrier=async()=>{entered();await gate;};
    const old=post("/api/lightning/swap/to-nxt",{amountSats:50000});
    await ready;
    const hold=purchase(pool,await listing(80000),"a","fixture",randomUUID()).then(()=>true,()=>false);
    release();
    expect((await old).status).toBe(200); expect(await hold).toBe(false);
    expect(await balance()).toBe(50000n);
    expect((await pool.query("SELECT balance FROM wallets WHERE user_id='a'")).rows[0].balance).toBe("1050.00000000");
  });
  it("credits an invoice concurrently with a hold without overwriting either operation", async () => {
    const row=await invoice(2000);
    const [response] = await Promise.all([
      fetch(origin+`/api/lightning/invoice/check?txId=${row.id}`),
      purchase(pool,await listing(99000),"a","fixture",randomUUID()),
    ]);
    expect(response.status).toBe(200); expect(await balance()).toBe(3000n);
  });
  it.each([
    ["/api/lightning/swap/to-nxt", { amountSats: 1000 }, -1000n, 200],
    ["/api/lightning/swap/to-sats", { nxtAmount: 1 }, 1000n, 200],
    ["/api/governance/proposals", { title:"Fixture",rationale:"Fixture rationale",parameterKey:"fixture",proposedValue:"2" }, -10000n, 201],
    ["/api/lightning/withdraw-to-btc", { amountSats: 10000,btcAddress:"bc1qfixture000000000000000000000000000" }, -10000n, 200],
    ["/api/lightning/withdraw-to-btc", { amountSats: 1000,btcAddress:"fixture@example.test" }, -1000n, 200],
    ["/api/lightning/send-to-ln-address", { amountSats:1000,lightningAddress:"fixture@example.test" }, -1000n, 200],
    ["/api/lightning/send", { recipientUsername:"b",amountSats:1000 }, -1000n, 200],
    ["/api/lightning/tip", { recipientUserId:"b",amountSats:1000 }, -1000n, 200],
    ["/api/lightning/stake", { amountSats:1000,lockDays:7 }, -1000n, 200],
    ["/api/wsats/mint", { satAmount:1000 }, -1000n, 200],
    ["/api/wnusd/mint", { satAmount:10000 }, -10000n, 200],
    ["/api/rune-swap/sats-to-rune", { runeAmount:1000000,btcAddress:"fixture" }, -1n, 200],
    ["/api/pipeline/step2", { nxwvGoal:1000000 }, 1n, 200],
    ["/api/lightning/invoice", { amountSats:1000 }, 0n, 200],
  ])("commits and retries the real legacy handler once: %s", async (path,body,delta,status) => {
    const key=randomUUID();
    const first=await post(path,body,key), value=await first.json();
    expect(first.status, JSON.stringify(value)).toBe(status);
    const repeated=await post(path,body,key);
    expect(repeated.status).toBe(status);
    expect(await repeated.json()).toEqual(value);
    expect(await balance()).toBe(100000n+delta);
    expect((await pool.query("SELECT count(*) n FROM audit_logs WHERE action='legacy_wallet_request'")).rows[0].n).toBe("1");
  });
  it("a rejected proposal rolls back its fee, and failed services cannot partially commit", async () => {
    expect((await post("/api/governance/proposals",{})).status).toBe(400);
    expect(await balance()).toBe(100000n);
    failService=true;
    expect((await post("/api/community/mint")).status).toBe(500);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT count(*) n FROM lightning_transactions")).rows[0].n).toBe("0");
  });
  it("redemptions are single-use across retries and cannot separately return stake-backed collateral", async () => {
    const wsats=await (await post("/api/wsats/mint",{satAmount:1000})).json();
    const position=(await pool.query("SELECT id FROM wsats_positions")).rows[0].id;
    const responses=await Promise.all([post("/api/wsats/redeem",{positionId:position}),post("/api/wsats/redeem",{positionId:position})]);
    expect(responses.filter(r=>r.status===200)).toHaveLength(1);
    expect(await balance()).toBe(100000n);
    const minted=await (await post("/api/wnusd/mint",{satAmount:10000})).json();
    expect(minted.positionId).toBeTruthy();
    const redeemed=await Promise.all([post("/api/wnusd/redeem",{positionId:minted.positionId}),post("/api/wnusd/redeem",{positionId:minted.positionId})]);
    expect(redeemed.filter(r=>r.status===200)).toHaveLength(1);
    expect(await balance()).toBe(100000n);
    await post("/api/lightning/stake",{amountSats:1000,lockDays:7});
    const backed=(await pool.query("SELECT id FROM wnusd_positions WHERE stake_id IS NOT NULL")).rows[0].id;
    expect((await post("/api/wnusd/redeem",{positionId:backed})).status).toBe(409);
    expect(await balance()).toBe(99000n);
  });
  it("unstaking returns principal once even when two requests race", async () => {
    await post("/api/lightning/stake",{amountSats:1000,lockDays:7});
    await pool.query("UPDATE sats_stakes SET nxt_yield=0,matures_at=now()-interval '1 day'");
    const id=(await pool.query("SELECT id FROM sats_stakes")).rows[0].id;
    const results=await Promise.all([post(`/api/lightning/unstake/${id}`),post(`/api/lightning/unstake/${id}`)]);
    expect(results.filter(r=>r.status===200)).toHaveLength(1);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT count(*) n FROM lightning_transactions WHERE type='unstake'")).rows[0].n).toBe("1");
  });
  it("locks shared LP reserves and rolls back both wallet debit and pool writes on failure", async () => {
    await fixture.db.insert(schema.liquidityPools).values({ poolId:"fixture",name:"Fixture",tokenA:"NXT",tokenB:"SATS",feeBps:30 });
    let response=await post("/api/lp/add",{poolId:"fixture",amountA:100000000,amountB:50000});
    const added=await response.json(); expect(response.status,JSON.stringify(added)).toBe(200);
    expect(await balance()).toBe(50000n);
    response=await post("/api/lp/swap",{poolId:"fixture",tokenIn:"B",amountIn:1000});
    expect(response.status,JSON.stringify(await response.json())).toBe(200);
    expect(await balance()).toBe(49000n);
    const count=Number((await pool.query("SELECT lp_tokens FROM lp_positions WHERE user_id='a'")).rows[0].lp_tokens);
    const key=randomUUID();
    response=await post("/api/lp/remove",{poolId:"fixture",lpTokens:count},key);
    expect(response.status,JSON.stringify(await response.json())).toBe(200);
    expect((await post("/api/lp/remove",{poolId:"fixture",lpTokens:count},key)).status).toBe(200);
    expect(await balance()).toBe(100000n);
    const before=await pool.query("SELECT * FROM liquidity_pools");
    await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_reject_lp CHECK(action<>'legacy_wallet_request') NOT VALID");
    try {
      expect((await post("/api/lp/add",{poolId:"fixture",amountA:100000000,amountB:1000})).status).toBe(503);
      expect(await balance()).toBe(100000n);
      expect((await pool.query("SELECT * FROM liquidity_pools")).rows).toEqual(before.rows);
    } finally { await pool.query("ALTER TABLE audit_logs DROP CONSTRAINT fixture_reject_lp"); }
  });
  it("installs every inventoried boundary and rejects unsupported credits/corrections without provider calls", async () => {
    for (const path of Object.keys(BLOCKED_LEGACY_WALLET_ROUTES)) expect((await post(path)).status).toBe(423);
    expect(paid).not.toHaveBeenCalled(); expect(await balance()).toBe(100000n);
  });
  it.each([
    ["/api/lightning/swap/to-nxt", { amountSats: 50000 }],
    ["/api/lightning/pay", { bolt11: "fixture-invoice" }],
    ["/api/lightning/send-to-ln-address", { amountSats: 50000, lightningAddress: "fixture@example.test" }],
    ["/api/community/mint", {}],
    ["/api/wsats/mint", { satAmount: 50000 }],
  ])("does not overwrite a concurrent P2P hold: %s", async (path, body) => {
    const id = await listing(99000);
    const outcomes = await Promise.allSettled([post(path, body), purchase(pool,id,"a","fixture",randomUUID())]);
    const old = outcomes[0];
    if (old.status !== "fulfilled") throw old.reason;
    const response = old.value as Response;
    const result = await response.json();
    expect([200,201,400,402]).toContain(response.status);
    if (response.status >= 400) expect(String(result.error)).toMatch(/Insufficient/i);
    const held = BigInt((await pool.query("SELECT COALESCE(sum(amount_sats),0) n FROM p2p_orders")).rows[0].n);
    expect(await balance()).toBeGreaterThanOrEqual(0n);
    expect(await balance()+held).toBeLessThanOrEqual(100000n);
    expect(response.status < 300 || outcomes[1].status === "fulfilled").toBe(true);
  });
  it("polls, rechecks, and legacy hash polling credit one invoice once, preserving its signature", async () => {
    const row = await invoice();
    const results = await Promise.all([
      fetch(origin+`/api/lightning/invoice/check?txId=${row.id}`),
      post("/api/lightning/invoice/recheck-pending"),
      fetch(origin+`/api/lightning/invoice/${row.paymentHash}`),
    ]);
    expect(results.map(r => r.status)).toEqual([200,200,200]);
    expect(await balance()).toBe(100100n);
    expect((await pool.query("SELECT spectral_sig FROM lightning_transactions WHERE id=$1",[row.id])).rows[0].spectral_sig).toBe("ORIGINAL-SIGNATURE");
  });
  it("does not credit historical duplicate invoice rows or interpret a withdrawal as a deposit", async () => {
    const first = await invoice(), second = await invoice(100,first.paymentHash!);
    await fetch(origin+`/api/lightning/invoice/check?txId=${first.id}`);
    await fetch(origin+`/api/lightning/invoice/check?txId=${second.id}`);
    await pool.query("UPDATE lightning_transactions SET type='withdrawal' WHERE id=$1",[second.id]);
    expect((await fetch(origin+`/api/lightning/invoice/check?txId=${second.id}`)).status).toBe(404);
    expect(await balance()).toBe(100100n);
  });
  it("rolls back invoice credit/state together on audit failure", async () => {
    const row = await invoice(); failAudit = true;
    expect((await fetch(origin+`/api/lightning/invoice/check?txId=${row.id}`)).status).toBe(500);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT status FROM lightning_transactions WHERE id=$1",[row.id])).rows[0].status).toBe("pending");
  });
  it("reserves withdrawal and outbox once across retries and rejects invoice reuse with another key", async () => {
    const key=randomUUID(), body={ bolt11:"fixture-unique-invoice" };
    const responses = await Promise.all([post("/api/lightning/pay",body,key),post("/api/lightning/pay",body,key)]);
    expect(responses.map(r=>r.status)).toEqual([200,200]);
    expect(await responses[0].json()).toEqual(await responses[1].json());
    expect(await balance()).toBe(99900n);
    expect((await pool.query("SELECT count(*) n FROM lightning_payment_queue")).rows[0].n).toBe("1");
    expect(pay).not.toHaveBeenCalled();
    expect((await post("/api/lightning/pay",body)).status).toBeGreaterThanOrEqual(400);
    expect(await balance()).toBe(99900n);
  });
  it("rolls back withdrawal and outbox if audit fails, without calling a provider", async () => {
    failAudit = true;
    expect((await post("/api/lightning/pay",{bolt11:"fixture-rollback"})).status).toBe(500);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT count(*) n FROM lightning_payment_queue")).rows[0].n).toBe("0");
    expect(pay).not.toHaveBeenCalled();
  });
  it("retries fees once and rejects the same key with changed fields", async () => {
    const key=randomUUID();
    expect((await post("/api/community/mint",{},key)).status).toBe(200);
    expect((await post("/api/community/mint",{},key)).status).toBe(200);
    expect(await balance()).toBe(50000n);
    expect((await post("/api/community/mint",{changed:true},key)).status).toBe(409);
    expect((await pool.query("SELECT count(*) n FROM community_mints")).rows[0].n).toBe("1");
  });
  it("guards malformed amounts and requires stable retry identities", async () => {
    for (const amountSats of [-1,1.5,"100",1e30]) expect((await post("/api/lightning/swap/to-nxt",{amountSats})).status).toBe(400);
    expect((await fetch(origin+"/api/community/mint",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})).status).toBe(400);
    expect(await balance()).toBe(100000n);
  });
  it("journalled background jobs cannot debit twice or spend held funds", async () => {
    const action=async()=>{await changeLegacySats(fixture.db,"a",-50000);};
    await Promise.all([legacyWalletJob("a","fixture-job",action),legacyWalletJob("a","fixture-job",action)]);
    expect(await balance()).toBe(50000n);
    await purchase(pool,await listing(49000),"a","fixture",randomUUID());
    await expect(legacyWalletJob("a","fixture-job-2",action)).rejects.toThrow("Insufficient");
    expect(await balance()).toBe(1000n);
  });
  it("runs after-commit effects only after a successful committed scope", async () => {
    const calls=vi.fn();
    await legacyWalletJob("a","effect-test",async()=>{afterWalletCommit(calls);});
    expect(calls).toHaveBeenCalledOnce();
    await expect(legacyWalletJob("a","effect-rollback",async()=>{afterWalletCommit(calls);throw new Error("rollback");})).rejects.toThrow();
    expect(calls).toHaveBeenCalledOnce();
  });
});

describe("NexusOS monetary receipt inclusion using synthetic funds", () => {
  it("requires new bundle disclosure and rolls back every effect if the public receipt or its block fails",async()=>{
    expect((await post("/api/spectral-bundles/create",{nxtAmount:"1",confirmPublic:undefined})).status).toBe(400);
    for(const target of ["receipt","block"]){
      await pool.query(`CREATE FUNCTION reject_public_bundle() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF ${target==="receipt"?"NEW.action='monetary_public_adapter_v2'":"NEW.block_number=1"}
        THEN RAISE EXCEPTION 'synthetic mandatory public failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_public_bundle BEFORE INSERT ON ${target==="receipt"?"audit_logs":"blockchain_blocks"}
        FOR EACH ROW EXECUTE FUNCTION reject_public_bundle()`);
      try{
        expect((await post("/api/spectral-bundles/create",{nxtAmount:"1"})).status).toBe(503);
        expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("1000.00000000");
        for(const table of ["transactions","spectral_bundles","wnusd_positions","wnusd_transactions","audit_logs","blockchain_blocks"])
          expect((await pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n).toBe("0");
      }finally{await pool.query(`DROP TRIGGER reject_public_bundle ON ${target==="receipt"?"audit_logs":"blockchain_blocks"}; DROP FUNCTION reject_public_bundle()`);}
    }
  });
  it("keeps a synthetic pre-disclosure V1 bundle private during recovery and new public operations",async()=>{
    const key=randomUUID(),r=await post("/api/spectral-bundles/create",{nxtAmount:"1"},key);
    const result=await r.json();expect(r.status).toBe(200);
    // Construct a historical V1 fixture without changing the original private
    // receipt bytes: disclosure was not part of that old profile.
    const bytes=(await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[result.receiptId])).rows[0].details;
    await pool.query("DELETE FROM blockchain_blocks WHERE block_number=1");
    await pool.query("DELETE FROM audit_logs WHERE action='monetary_public_adapter_v2'");
    await pool.query("UPDATE audit_logs SET details=details-'confirmPublic' WHERE action='spectral_bundle_nxt_posted'");
    expect((await createInternalFinance(pool).publicRecords()).records).toEqual([]);
    const recovered=await (await post("/api/spectral-bundles/create",{nxtAmount:"1",confirmPublic:undefined},key)).json();
    expect(recovered.publicEvidence).toBeUndefined();expect(recovered.receiptId).toBe(result.receiptId);
    const fresh=await mint();
    expect((await createInternalFinance(pool).publicRecords()).records).toEqual([fresh.publicEvidence]);
    expect((await pool.query("SELECT details::text FROM audit_logs WHERE id=$1",[result.receiptId])).rows[0].details).toBe(bytes);
    expect((await ownedMonetaryReceipts(fixture.db,"a",result.receiptId))[0].inclusion).toBe("verified");
  });
  it("rejects injected private fields on public readback and never replaces lost public evidence on retry",async()=>{
    const key=randomUUID(),r=await post("/api/spectral-bundles/create",{nxtAmount:"1"},key);
    const result=await r.json();expect(r.status).toBe(200);
    const json=JSON.stringify((await createInternalFinance(pool).publicRecords()).records);
    for(const hidden of [result.bundle.id,result.positionId,result.requestId,"psiChannel","metadata","userId"])expect(json).not.toContain(hidden);
    await pool.query(`UPDATE audit_logs SET details=jsonb_set(details,'{receipt,notes}','"private synthetic note"')
      WHERE action='monetary_public_adapter_v2'`);
    await expect(createInternalFinance(pool).publicRecords()).rejects.toThrow();
    expect((await post("/api/spectral-bundles/create",{nxtAmount:"1"},key)).status).toBe(503);
    expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("999.00000000");
    expect((await pool.query("SELECT count(*) FROM transactions")).rows[0].count).toBe("1");
  });
  it("enforces the production pool boundary on real PostgreSQL clients without blocking locked reads",async()=>{
    const guarded=new pg.Pool({...pool.options,max:2});
    installMonetaryPoolBoundary(guarded);
    try{
      expect((await guarded.query("SHOW listen_addresses")).rows[0].listen_addresses).toBe("");
      await expect(guarded.query("UPDATE wallets SET balance=0 WHERE id='a'")).rejects.toMatchObject({code:"MONETARY_VERIFICATION_REQUIRED"});
      const client=await guarded.connect();
      try{
        await client.query("BEGIN");
        await client.query("SELECT * FROM wallets WHERE id='a' FOR UPDATE");
        await expect(client.query("UPDATE wallets SET balance=0 WHERE id='a'")).rejects.toMatchObject({code:"MONETARY_VERIFICATION_REQUIRED"});
        await client.query("ROLLBACK");
      }finally{client.release();}
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("1000.00000000");
    }finally{await guarded.end();}
  });
  async function mint(user="a", amount="1.00000001") {
    const response=await post("/api/spectral-bundles/create",{nxtAmount:amount},randomUUID(),user);
    expect(response.status).toBe(200);
    return response.json();
  }
  it("atomically binds exact NXT debit and linked WNUSD issuance with zero mining reward",async()=>{
    const result=await mint();
    const receipts=await ownedMonetaryReceipts(fixture.db,"a");
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({receiptId:result.receiptId,amountUnits:"100000001",feeUnits:"0",
      inclusion:"verified",settlement:"internal_posted",issuance:{asset:"WNUSD"}});
    expect(result.verification).toMatchObject({receiptId:result.receiptId,commitment:receipts[0].commitment});
    expect((await pool.query("SELECT nxt_reward FROM blockchain_blocks")).rows).toEqual([{nxt_reward:"0.00000000"},{nxt_reward:"0.00000000"}]);
    expect(await ownedMonetaryReceipts(fixture.db,"b")).toEqual([]);
  });
  it("preserves valid version-one bundle receipts before and after a verified Lightning receipt",async()=>{
    const first=await mint();
    const preimage="01".repeat(32), paymentHash=crypto.createHash("sha256").update(Buffer.from(preimage,"hex")).digest("hex");
    const invoice=bech32.encode("lnbc1u",[...Array(7).fill(0),1,1,20,...bech32.toWords(Buffer.from(paymentHash,"hex")),...Array(104).fill(0)],20000);
    const provider={account:async()=>"synthetic-btc",submit:vi.fn(async()=>{}),reader:{
      bitcoinTransaction:vi.fn(),outgoingLightning:vi.fn(async()=>({
        provider:"blink",account:"synthetic-btc",network:"bitcoin-mainnet",direction:"SEND",reference:"synthetic",
        invoice,paymentHash,amountSats:"100",feeSats:"1",outcome:"paid",preimage,
      })),
    }};
    const lightning=verifiedLightningService(pool,provider);
    // Seed an exact pre-cutover obligation, not a newly opened reservation.
    // The real service's new-spending gate intentionally remains closed.
    const id=randomUUID(), requestId=randomUUID(), receiptId=randomUUID();
    const wallet=(await pool.query("SELECT id FROM lightning_wallets WHERE user_id='a'")).rows[0];
    const t=(await pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,payment_hash,payment_request,status)
      VALUES('a','withdrawal',100,$1,$2,'processing') RETURNING id`,[paymentHash,invoice])).rows[0];
    await pool.query("UPDATE lightning_wallets SET sats_balance=sats_balance-110,total_withdrawn=total_withdrawn+110 WHERE user_id='a'");
    const details={version:1,payload:{invoice,feeReserveSats:"10"},amountSats:"100",paymentHash,provider:"blink",account:"synthetic-btc",
      network:"bitcoin-mainnet",transactionId:t.id,receiptId,state:"pending",createdAt:new Date().toISOString(),
      authorisation:{owner:"a",requestId,invoice,paymentHash,amountSats:"100",feeReserveSats:"10",reservedSats:"110",
        walletId:wallet.id,provider:"blink",account:"synthetic-btc",network:"bitcoin-mainnet"}};
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
      VALUES($1,'a','verified_lightning_intent_v1','withdrawal',$2,$3::jsonb,'success')`,[id,String(t.id),JSON.stringify(details)]);
    await lightning.submit("a",id);
    const second=await mint();
    expect((await ownedMonetaryReceipts(fixture.db,"a")).map(r=>({id:r.receiptId,inclusion:r.inclusion})))
      .toEqual(expect.arrayContaining([{id:first.receiptId,inclusion:"verified"},{id:second.receiptId,inclusion:"verified"}]));
    expect((await lightning.list("a"))[0]).toMatchObject({state:"settled",inclusion:"verified"});
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count).toBe("5");
  });
  it.each([
    "UPDATE transactions SET amount=amount+0.00000001",
    "UPDATE transactions SET fee=0.00000001",
    "UPDATE wnusd_positions SET wnusd_minted=wnusd_minted+0.00000001",
    "UPDATE wnusd_transactions SET wnusd_delta=wnusd_delta+0.00000001",
    "UPDATE spectral_bundles SET sats_locked=1",
    "UPDATE blockchain_blocks SET transactions='[]'::jsonb",
    "UPDATE blockchain_blocks SET nxt_reward=1",
    "UPDATE blockchain_blocks SET block_number=block_number+42",
    "UPDATE audit_logs SET details=jsonb_set(details,'{nonce}','\"wrong\"') WHERE action='monetary_receipt_v1'",
    "UPDATE audit_logs SET status='failed' WHERE action='spectral_bundle_nxt_posted'",
    "UPDATE audit_logs SET details=jsonb_set(details,'{response,bundle,nxtLocked}','\"999.00000000\"') WHERE action='spectral_bundle_nxt_posted'",
  ])("refuses verified status after evidence tampering: %s",async query=>{
    await mint();
    await pool.query(query);
    expect((await ownedMonetaryReceipts(fixture.db,"a"))[0].inclusion).toBe("reconciliation_required");
  });
  it("serializes different accounts into one linked segment and detects a removed ancestor",async()=>{
    await Promise.all([mint("a"),mint("b")]);
    expect((await pool.query("SELECT block_number FROM blockchain_blocks ORDER BY block_number")).rows)
      .toEqual([{block_number:0},{block_number:1},{block_number:2},{block_number:3}]);
    expect((await ownedMonetaryReceipts(fixture.db,"a"))[0].inclusion).toBe("verified");
    expect((await ownedMonetaryReceipts(fixture.db,"b"))[0].inclusion).toBe("verified");
    await pool.query("DELETE FROM blockchain_blocks WHERE block_number=0");
    expect((await ownedMonetaryReceipts(fixture.db,"a"))[0].inclusion).toBe("reconciliation_required");
    expect((await ownedMonetaryReceipts(fixture.db,"b"))[0].inclusion).toBe("reconciliation_required");
  });
  it("rolls back the financial posting when block persistence fails",async()=>{
    await pool.query("ALTER TABLE blockchain_blocks ADD CONSTRAINT fixture_no_monetary_block CHECK(tx_count=0) NOT VALID");
    try {
      const response=await post("/api/spectral-bundles/create",{nxtAmount:"1"});
      expect(response.status).toBe(503);
      expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe("1000.00000000");
      for(const table of ["transactions","spectral_bundles","wnusd_positions","wnusd_transactions","audit_logs","blockchain_blocks"]){
        expect((await pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n).toBe("0");
      }
    } finally {await pool.query("ALTER TABLE blockchain_blocks DROP CONSTRAINT fixture_no_monetary_block");}
  });
  it("does not replay a verified success after inclusion is lost, and never debits again",async()=>{
    const key=randomUUID(),body={nxtAmount:"1"};
    expect((await post("/api/spectral-bundles/create",body,key)).status).toBe(200);
    const balanceBefore=(await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance;
    await pool.query("DELETE FROM blockchain_blocks");
    expect((await post("/api/spectral-bundles/create",body,key)).status).toBe(503);
    expect((await pool.query("SELECT balance FROM wallets WHERE id='a'")).rows[0].balance).toBe(balanceBefore);
    expect((await pool.query("SELECT count(*) n FROM transactions")).rows[0].n).toBe("1");
  });
  it("places only a blinded commitment and random receipt identity on the public chain",async()=>{
    const result=await mint("a","1.00000001");
    const content=(await pool.query("SELECT content FROM blockchain_blocks")).rows[0].content;
    expect(content).toContain(result.receiptId);
    for(const hidden of [result.requestId,result.bundle.id,result.positionId,"amountUnits","WNUSD","nonce","authorisation","fromWalletId"]){
      expect(content).not.toContain(hidden);
    }
    const privateRow=(await pool.query("SELECT details FROM audit_logs WHERE action='monetary_receipt_v1'")).rows[0].details;
    expect(privateRow.nonce).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("mock-provider withdrawal worker", () => {
  async function queued(invoices = ["fixture-worker"]) {
    const response = await post("/api/lightning/pay", {bolt11:invoices[0]});
    expect(response.status).toBe(200);
    const {txId}=await response.json();
    return txId as number;
  }
  it("concurrent workers pay a reserved invoice once and never replay completed payments", async () => {
    const id=await queued();
    await Promise.all([processLegacyLightningQueue(pool,pay,async()=>false,id),processLegacyLightningQueue(pool,pay,async()=>false,id)]);
    await processLegacyLightningQueue(pool,pay,async()=>false,id);
    expect(pay).toHaveBeenCalledOnce(); expect(await balance()).toBe(99900n);
  });
  it("unknown outcomes neither refund nor retry, even after restart", async () => {
    const id=await queued();
    const unknown=vi.fn(async()=>{throw new Error("Timeout after provider may have paid");});
    await processLegacyLightningQueue(pool,unknown,async()=>false,id);
    await processLegacyLightningQueue(pool,unknown,async()=>false,id);
    expect(unknown).toHaveBeenCalledOnce(); expect(await balance()).toBe(99900n);
    expect((await pool.query("SELECT status FROM lightning_payment_queue WHERE tx_id=$1",[id])).rows[0].status).toBe("unknown");
  });
  it("definitive rejection refunds once and cannot be resent after refund", async () => {
    const id=await queued();
    await purchase(pool,await listing(99000),"a","fixture",randomUUID());
    const rejected=vi.fn(async()=>{throw new DefinitivePaymentFailure("Mocked definite rejection");});
    await processLegacyLightningQueue(pool,rejected,async()=>false,id);
    await processLegacyLightningQueue(pool,rejected,async()=>false,id);
    expect(rejected).toHaveBeenCalledOnce(); expect(await balance()).toBe(1000n);
    expect((await pool.query("SELECT amount_sats FROM p2p_orders")).rows[0].amount_sats).toBe("99000");
    expect((await pool.query("SELECT count(*) n FROM lightning_transactions WHERE type='withdrawal_refund'")).rows[0].n).toBe("1");
  });
  it("a partially successful batch refunds only its definitively rejected invoice", async () => {
    let id!:number;
    await legacyWalletJob("a","fixture-batch",async()=>{
      await changeLegacySats(fixture.db,"a",-300,{withdrawn:300});
      const [parent]=await fixture.db.insert(schema.lightningTransactions).values({
        userId:"a",type:"withdrawal",amountSats:300,status:"queued",paymentRequest:"fixture-batch",
      }).returning();id=parent.id;
      const entries=[{amountSats:100,payment_request:"fixture-batch-paid"},{amountSats:200,payment_request:"fixture-batch-rejected"}];
      await scope.queueBatchPayments("a",id,entries);
      await scope.queueBatchPayments("a",id,entries);
    });
    expect((await pool.query("SELECT count(*) n FROM lightning_payment_queue")).rows[0].n).toBe("2");
    const provider=vi.fn(async(invoice:string)=>{
      if(invoice.endsWith("rejected")) throw new DefinitivePaymentFailure("Definitively rejected");
      return "SYNTHETIC-RECEIPT";
    });
    await Promise.all([processLegacyLightningQueue(pool,provider,async()=>false,id),processLegacyLightningQueue(pool,provider,async()=>false,id)]);
    expect(provider).toHaveBeenCalledTimes(2);expect(await balance()).toBe(99900n);
    expect((await pool.query("SELECT status FROM lightning_transactions WHERE id=$1",[id])).rows[0].status).toBe("partially_refunded");
  });
  it("rolls back all reservation rows if any outbox write fails", async () => {
    await pool.query("ALTER TABLE lightning_payment_queue ADD CONSTRAINT fixture_outbox_failure CHECK(invoice<>'fixture-outbox-fail')");
    try {
      expect((await post("/api/lightning/pay",{bolt11:"fixture-outbox-fail"})).status).toBe(500);
      expect(await balance()).toBe(100000n);
      expect((await pool.query("SELECT count(*) n FROM lightning_transactions")).rows[0].n).toBe("0");
    } finally {await pool.query("ALTER TABLE lightning_payment_queue DROP CONSTRAINT fixture_outbox_failure");}
  });
  it("refund journal failure rolls back the refund; a possibly paid processing item cannot be retried", async () => {
    const id=await queued();
    await pool.query("ALTER TABLE lightning_transactions ADD CONSTRAINT fixture_no_refund CHECK(type<>'withdrawal_refund')");
    try {
      await expect(processLegacyLightningQueue(pool,async()=>{throw new DefinitivePaymentFailure("Rejected");},async()=>false,id)).rejects.toThrow();
      expect(await balance()).toBe(99900n);
      await processLegacyLightningQueue(pool,pay,async()=>false,id);
      expect(pay).not.toHaveBeenCalled();
      expect((await pool.query("SELECT status FROM lightning_payment_queue WHERE tx_id=$1",[id])).rows[0].status).toBe("processing");
    } finally { await pool.query("ALTER TABLE lightning_transactions DROP CONSTRAINT fixture_no_refund"); }
  });
});

describe("other shared-wallet writers",()=>{
  it("the real on-chain processor claims once before mocked broadcast and never sends historical pending rows",async()=>{
    const response=await post("/api/lightning/withdraw-to-btc",{amountSats:10000,btcAddress:btcDestination});
    expect(response.status).toBe(200);
    const worker=namedFunction("server/btc-withdrawal-processor.ts","processWithdrawalQueue");
    await fixture.db.insert(schema.lightningTransactions).values({userId:"a",type:"withdrawal",amountSats:1000,status:"pending",btcAddress:"fixture-history"});
    await Promise.all([worker(),worker()]);
    expect(sendBtc).toHaveBeenCalledOnce();
    expect((await pool.query("SELECT status FROM lightning_transactions WHERE btc_address='fixture-history'")).rows[0].status).toBe("pending");
    expect(await balance()).toBe(90000n);
  });
  it("an ambiguous on-chain broadcast cannot be retried or automatically refunded",async()=>{
    await post("/api/lightning/withdraw-to-btc",{amountSats:10000,btcAddress:btcDestination});
    sendBtc.mockRejectedValueOnce(new Error("Network failed after possible broadcast"));
    const worker=namedFunction("server/btc-withdrawal-processor.ts","processWithdrawalQueue");
    await worker();await worker();
    expect(sendBtc).toHaveBeenCalledOnce();expect(await balance()).toBe(90000n);
    expect((await pool.query("SELECT status FROM lightning_transactions")).rows[0].status).toBe("unknown");
  });
  it("a watched BTC provider event is recorded once for review and never credits a balance",async()=>{
    const credit=namedFunction("server/wnsp-io-liquidity.ts","creditToBalance");
    await Promise.all([credit(100,"fixture-btc-event","fixture","fixture"),credit(100,"fixture-btc-event","fixture","fixture")]);
    expect(await balance()).toBe(100000n);
    expect((await pool.query("SELECT count(*) n FROM watched_btc_feeds")).rows[0].n).toBe("1");
    expect((await pool.query("SELECT count(*) n FROM lightning_transactions WHERE type='btc_deposit'")).rows[0].n).toBe("0");
  });
});
