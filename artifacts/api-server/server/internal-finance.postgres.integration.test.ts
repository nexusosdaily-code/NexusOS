import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import { createServer } from "node:http";
import { createInternalFinance, registerInternalFinance, ensurePublicReserve } from "./internal-finance";
import { installMonetaryPoolBoundary, monetaryRequestBoundary } from "./monetary-policy";
import { verifyFinanceEvidence } from "@shared/internal-finance";
import { seedStakingHistory, padMonetarySegment, stakingLineage, seedBundleReceipt } from "./public-finance-scaling-fixture";
import { stakingSource } from "./verified-sats-staking";
import { drizzle } from "drizzle-orm/node-postgres";
import * as monetary from "./monetary-verification";
import { adapterPublicEvidence } from "./adapter-public-finance";

const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
let dir: string, started = false, pool: pg.Pool, service: ReturnType<typeof createInternalFinance>;
const owner = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002";
const founder = "00000000-0000-4000-8000-000000000003", position = "00000000-0000-4000-8000-000000000004";
const treasuryUser = "00000000-0000-4000-8000-0000005e5e7e", TREASURY = "NXT-PUBLIC-RESERVE";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "finance-test-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "pg.log"),
    "-o", `-h '' -k ${dir} -p 55473 -c max_connections=12`, "-w", "start"], { env, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: dir, port: 55473, user: userInfo().username, database: "postgres", password: "", max: 8 });
  await pool.query(`
    CREATE TABLE users(id text PRIMARY KEY,username text UNIQUE,password_hash text,role text,is_active boolean,withdrawals_blocked boolean DEFAULT false);
    CREATE TABLE wallets(id text PRIMARY KEY,user_id text,address text UNIQUE,balance numeric(30,8),locked_balance numeric(30,8) DEFAULT 0,updated_at timestamp DEFAULT now());
    CREATE TABLE lightning_wallets(id serial PRIMARY KEY,user_id text UNIQUE,sats_balance bigint,updated_at timestamp DEFAULT now());
    CREATE TABLE sats_stakes(id serial PRIMARY KEY,user_id text,amount_sats bigint,lock_days integer,nxt_yield numeric(30,8),status text,staked_at timestamp,matures_at timestamp,claimed_at timestamp);
    CREATE TABLE wnusd_positions(id text PRIMARY KEY,user_id text,stake_id integer,collateral_sats bigint,nxt_fee_sent numeric(30,8),wnusd_minted numeric(30,8),status text,col_ratio_pct numeric,btc_usd_at_mint numeric,updated_at timestamp DEFAULT now());
    CREATE TABLE wnusd_transactions(id text PRIMARY KEY,user_id text,position_id text,type text,sats_delta bigint,wnusd_delta numeric(30,8),nxt_fee numeric,col_ratio_pct numeric,btc_usd_at_time numeric);
    CREATE TABLE transactions(id text PRIMARY KEY,from_wallet_id text,to_wallet_id text,amount numeric(30,8),fee numeric,type text,status text,confirmed_at timestamp,metadata jsonb);
    CREATE TABLE lightning_transactions(id serial PRIMARY KEY,user_id text,type text,amount_sats bigint,status text,memo text,completed_at timestamp,created_at timestamp DEFAULT now());
    CREATE TABLE spectral_bundles(id text PRIMARY KEY,user_id text,nxt_locked numeric(30,8),runes_locked numeric,sats_locked bigint,total_sats_eq bigint,total_usd_value numeric,wnusd_minted numeric(30,8),col_ratio_pct numeric,btc_usd_at_mint numeric,status text);
    CREATE TABLE orbital_treasury(id text PRIMARY KEY,source_record_id text,source_label text,source_wavelength_nm numeric,source_frequency_hz numeric,source_psi_channel text,source_band text,ordinal_nxt_units bigint,operation_type text,deposited_by text,memo text,deposited_at timestamp DEFAULT now());
    CREATE TABLE audit_logs(id text PRIMARY KEY,user_id text,action text,resource text,resource_id text,details jsonb,status text,created_at timestamp DEFAULT now());
    CREATE TABLE blockchain_blocks(id text PRIMARY KEY,block_number integer UNIQUE,content text,wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,tx_count integer,transactions jsonb);`);
  service = createInternalFinance(pool);
}, 60000);
afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await pool.query(`TRUNCATE users,wallets,lightning_wallets,sats_stakes,wnusd_positions,wnusd_transactions,
    transactions,lightning_transactions,audit_logs,blockchain_blocks,orbital_treasury,spectral_bundles RESTART IDENTITY`);
  await pool.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-owner','user',true),($2,'synthetic-recipient','user',true),($3,'Nexus','admin',true)`, [owner, other, founder]);
  await ensurePublicReserve(pool);
  await pool.query("UPDATE wallets SET balance=100000000000 WHERE user_id=$1", [treasuryUser]);
  await pool.query("UPDATE lightning_wallets SET sats_balance=1000000 WHERE user_id=$1", [treasuryUser]);
  for (const [id, addr] of [[owner, "NXT-OWNER"], [other, "NXT-RECIPIENT"], [founder, "NXT-FOUNDER"]]) {
    await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,$2,500000000)", [id, addr]);
    await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,10000)", [id]);
  }
  await pool.query(`INSERT INTO sats_stakes(user_id,amount_sats,lock_days,nxt_yield,status,staked_at,matures_at)
    VALUES($1,800,7,2,'active','2000-01-01','2000-01-08')`, [owner]);
  await pool.query(`INSERT INTO wnusd_positions(id,user_id,stake_id,collateral_sats,nxt_fee_sent,wnusd_minted,status,col_ratio_pct,btc_usd_at_mint)
    VALUES($1,$2,1,800,0,10,'active',150,66000)`, [position, owner]);
  await pool.query(`INSERT INTO wnusd_transactions(id,user_id,position_id,type,sats_delta,wnusd_delta)
    VALUES($1,$2,$3,'auto_mint',800,10)`, [randomUUID(), owner, position]);
});
const q = (intent: any) => service.quote(owner, { intent, confirmPublic: true });
const post = async (quoteId: string, requestId = randomUUID()) => {
  const result = await service.post(owner, { quoteId, requestId, confirmPublic: true });
  if (result.outcome !== "posted") throw new Error(result.reason);
  return result;
};
async function approve() {
  const state = await service.state(founder);
  return service.review(founder, { stakeId: 1, snapshotHash: state.stakes[0].snapshotHash,
    evidence: "Reviewed original registration issuance, conversion and staking records.",
    rewardFundingAddress: "NXT-FOUNDER", confirmInternalIssuance: true, confirmPublic: true });
}
describe("isolated internal monetary restoration", () => {
  it("benchmarks a mixed 50-record page with deep staking ancestry and a large segment", async () => {
    const seeded = await seedStakingHistory(pool, owner, founder);
    await stakingSource(drizzle(pool), seeded.privateIds[0], owner);
    // Keep fifteen overlapping staking histories (depths 60–74) on this page.
    // The other 35 records exercise the independent internal-ledger reader.
    for (let i = 0; i < 35; i++) {
      await post((await q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "1" })).quoteId);
    }
    await padMonetarySegment(pool, 4000);
    const client = await pool.connect(), query = client.query.bind(client);
    let count = 0, segmentReads = 0;
    client.query = ((...args: any[]) => {
      count++;
      const text = typeof args[0] === "string" ? args[0] : args[0].text;
      if (/FROM blockchain_blocks/i.test(text) && /LIMIT 10001/i.test(text)) segmentReads++;
      return (query as any)(...args);
    }) as any;
    const measured = createInternalFinance({ connect: async () => ({
      query: client.query.bind(client), release() {},
    }) } as any);
    try {
      const times: number[] = [], queries: number[] = [], segments: number[] = [];
      let expected: unknown;
      for (let i = 0; i < 4; i++) {
        count = 0; segmentReads = 0;
        const start = performance.now(), page = await measured.publicRecords();
        const elapsed = performance.now() - start;
        expect(page.records).toHaveLength(50);
        expect(page.records.filter(r => r.version === 2)).toHaveLength(15);
        expect(JSON.stringify(page)).not.toContain("DO-NOT-DISCLOSE");
        if (expected) expect(page).toEqual(expected); else expected = page;
        for (const record of page.records) await verifyFinanceEvidence(record);
        if (i) { times.push(elapsed); queries.push(count); segments.push(segmentReads); }
      }
      console.info("PUBLIC_FINANCE_SCALING", JSON.stringify({ blocks: 4000, ancestry: "60–74", records: 50,
        samplesMs: times, queries, segmentReads: segments, medianMs: [...times].sort((a, b) => a - b)[1] }));
      expect(segments).toEqual([1, 1, 1]);
      expect(Math.max(...queries)).toBeLessThan(1500);
      // Optional expensive control on the identical snapshot data. This also
      // proves exact public output parity against the uncached verifier.
      if (process.env.WNSP_FINANCE_BASELINE === "1") {
        const spy = vi.spyOn(monetary, "withMonetaryReadSnapshot").mockImplementation(async (tx, work) => work(tx));
        try {
          count = 0; segmentReads = 0;
          const start = performance.now(), control = await measured.publicRecords();
          console.info("PUBLIC_FINANCE_UNCACHED_CONTROL", JSON.stringify({ ms: performance.now() - start, queries: count, segmentReads }));
          expect(control).toEqual(expected);
        } finally { spy.mockRestore(); }
      }
    } finally {
      client.query = query as any;
      client.release();
    }
  }, 240000);
  it("benchmarks a 50-record page spread across distinct owners and adapters without cross-receipt disclosure", async () => {
    // 10 internal-transfer owners (two receipts each), 10 bundle owners and
    // five staking owners (four disclosed receipts after two private legacy
    // receipts each), interleaved on one page with a 4,000-block segment.
    const id = (kind: string, n: number) => `00000000-0000-4000-8000-${kind}${String(n).padStart(11, "0")}`;
    const addressOf = new Map<string, string>(), privateMarkers = new Set<string>([owner, other, founder,
      "synthetic-owner", "synthetic-recipient", "DO-NOT-DISCLOSE", "synthetic backing only", "snapshotHash", "reviewer"]);
    const addOwner = async (kind: string, n: number) => {
      const user = id(kind, n), address = `NXT-MIX-${kind.toUpperCase()}${n}`;
      await pool.query("INSERT INTO users(id,username,role,is_active) VALUES($1,$2,'user',true)", [user, `synthetic-mixed-${kind}${n}`]);
      await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,$2,500000000)", [user, address]);
      await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,10000)", [user]);
      addressOf.set(user, address); privateMarkers.add(user); privateMarkers.add(`synthetic-mixed-${kind}${n}`);
      return user;
    };
    const internalOwners: string[] = [], bundleOwners: string[] = [], stakingOwners: string[] = [];
    for (let n = 0; n < 10; n++) { internalOwners.push(await addOwner("a", n)); bundleOwners.push(await addOwner("b", n)); }
    for (let n = 0; n < 5; n++) stakingOwners.push(await addOwner("c", n));
    // Public receipt ID -> owning address and every address it may name.
    const expected = new Map<string, { owner: string; kind: string; allowed: Set<string>; sourceCommitment?: string; parentCommitment?: string | null }>();
    const lineages = [] as Awaited<ReturnType<typeof stakingLineage>>[];
    for (const [k, user] of stakingOwners.entries()) {
      const lineage = await stakingLineage(pool, user, founder, { stakeId: 200 + k, legacyPrivate: 2, privateNote: `LEGACY-PRIVATE-${k}` });
      privateMarkers.add(`LEGACY-PRIVATE-${k}`);
      for (let i = 0; i < 2; i++) {
        const legacy = await lineage.append();
        expect(legacy.publicId).toBeNull();
        for (const v of [legacy.privateId, legacy.approvalId, legacy.requestId]) privateMarkers.add(v);
      }
      lineages.push(lineage);
    }
    for (let r = 0; r < 20; r++) {
      const sender = internalOwners[r % 10], requestId = randomUUID();
      const quote = await service.quote(sender, { intent: { operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: String(r + 1) }, confirmPublic: true });
      const posted = await service.post(sender, { quoteId: quote.quoteId, requestId, confirmPublic: true });
      if (posted.outcome !== "posted") throw new Error(posted.reason);
      privateMarkers.add(requestId); privateMarkers.add(quote.quoteId);
      expected.set(posted.evidence.record.receiptId, { owner: sender, kind: "internal", allowed: new Set([addressOf.get(sender)!, "NXT-RECIPIENT"]) });
      const k = r % 5, lineage = lineages[k], parentCommitment = lineage.commitments.at(-1)!;
      const staked = await lineage.append();
      for (const v of [staked.privateId, staked.approvalId, staked.requestId]) privateMarkers.add(v);
      expected.set(staked.publicId!, { owner: stakingOwners[k], kind: "staking", sourceCommitment: staked.commitment, parentCommitment,
        allowed: new Set([addressOf.get(stakingOwners[k])!, "NXT-FOUNDER"]) });
      if (r % 2 === 0) {
        const holder = bundleOwners[r / 2], bundle = await seedBundleReceipt(pool, holder, BigInt(r / 2 + 1) * 100000000n);
        for (const v of [bundle.privateId, bundle.bundleId, bundle.positionId, bundle.requestId, bundle.auditId]) privateMarkers.add(v);
        expected.set(bundle.publicId, { owner: holder, kind: "bundle", allowed: new Set([addressOf.get(holder)!]) });
      }
    }
    expect(expected.size).toBe(50);
    await padMonetarySegment(pool, 4000);
    const client = await pool.connect(), query = client.query.bind(client);
    let count = 0, segmentReads = 0;
    client.query = ((...args: any[]) => {
      count++;
      const text = typeof args[0] === "string" ? args[0] : args[0].text;
      if (/FROM blockchain_blocks/i.test(text) && /LIMIT 10001/i.test(text)) segmentReads++;
      return (query as any)(...args);
    }) as any;
    const measured = createInternalFinance({ connect: async () => ({ query: client.query.bind(client), release() {} }) } as any);
    const sample = async () => {
      count = 0; segmentReads = 0;
      const start = performance.now(), page = await measured.publicRecords();
      return { page, ms: performance.now() - start, queries: count, segmentReads };
    };
    const cached: Awaited<ReturnType<typeof sample>>[] = [], uncached: typeof cached = [];
    try {
      // One unreported warmup, then three samples, for each reader.
      for (let i = 0; i < 4; i++) cached.push(await sample());
      const spy = vi.spyOn(monetary, "withMonetaryReadSnapshot").mockImplementation(async (tx, work) => work(tx));
      try { for (let i = 0; i < 4; i++) uncached.push(await sample()); } finally { spy.mockRestore(); }
    } finally {
      client.query = query as any;
      client.release();
    }
    const page = cached[0].page;
    for (const s of [...cached, ...uncached]) expect(s.page).toEqual(page);
    const summary = (series: typeof cached) => {
      const timed = series.slice(1), ms = timed.map(s => s.ms);
      return { samplesMs: ms, queries: timed.map(s => s.queries), segmentReads: timed.map(s => s.segmentReads), medianMs: [...ms].sort((a, b) => a - b)[1] };
    };
    const cachedSummary = summary(cached), uncachedSummary = summary(uncached);
    console.info("PUBLIC_FINANCE_MIXED_OWNER_SCALING", JSON.stringify({ blocks: 4000, records: 50, owners: 25,
      internal: 20, bundle: 10, staking: 20, legacyPrivatePerStakingOwner: 2, cached: cachedSummary, uncached: uncachedSummary }));
    expect(cachedSummary.segmentReads).toEqual([1, 1, 1]);
    expect(Math.min(...uncachedSummary.segmentReads)).toBeGreaterThan(1);
    expect(Math.max(...cachedSummary.queries)).toBeLessThan(Math.min(...uncachedSummary.queries));
    expect(Math.max(...cachedSummary.queries)).toBeLessThan(600);

    // Exact composition: every seeded public receipt, nothing else.
    expect(page.records).toHaveLength(50);
    expect(new Set(page.records.map(r => r.record.receiptId))).toEqual(new Set(expected.keys()));
    expect(page.records.filter(r => r.version === 1)).toHaveLength(20);
    expect(page.records.filter(r => (r.record as any).operation === "bundle")).toHaveLength(10);
    expect(new Set(page.records.map(r => (r.record as any).from)).size).toBe(25);
    // Private source IDs, owners, usernames, approvals, request IDs, bundle
    // links and legacy-history notes never appear on the public page.
    const pageJson = JSON.stringify(page);
    for (const marker of privateMarkers) expect(pageJson, marker).not.toContain(marker);
    const named = (value: unknown, out = new Set<string>()): Set<string> => {
      if (typeof value === "string" && value.startsWith("NXT-")) out.add(value);
      else if (value && typeof value === "object") for (const v of Object.values(value)) named(v, out);
      return out;
    };
    for (const evidence of page.records) {
      const record: any = evidence.record, want = expected.get(record.receiptId)!;
      await verifyFinanceEvidence(evidence);
      // Each receipt names only its own owner and its own counterparties.
      expect(record.from).toBe(addressOf.get(want.owner));
      expect([...named(record)].filter(a => !want.allowed.has(a))).toEqual([]);
      if (want.kind === "staking") {
        // Ancestry links stay inside the same owner's lineage, including the
        // first disclosed receipt after private legacy history.
        expect(record.sourceCommitment).toBe(want.sourceCommitment);
        expect(record.terms.parentCommitment).toBe(want.parentCommitment);
      }
      // A fresh single-receipt read gives the same projection as the page.
      expect((await service.publicRecord(record.receiptId)).record).toEqual(evidence);
    }
  }, 300000);
  it("keeps the second mixed-owner public page fast, private and equal to its single-receipt reads", async () => {
    // 90 public receipts: 40 internal transfers from 10 owners, 40 disclosed
    // staking receipts from 5 owners (eight each after two private legacy
    // receipts), and 10 bundles from 10 owners. Page one holds the newest 50,
    // so every staking lineage is split across the before cursor.
    const id = (kind: string, n: number) => `00000000-0000-4000-8000-${kind}${String(n).padStart(11, "0")}`;
    const addressOf = new Map<string, string>(), privateMarkers = new Set<string>([owner, other, founder,
      "synthetic-owner", "synthetic-recipient", "DO-NOT-DISCLOSE", "synthetic backing only", "snapshotHash", "reviewer"]);
    const addOwner = async (kind: string, n: number) => {
      const user = id(kind, n), address = `NXT-PAGE2-${kind.toUpperCase()}${n}`;
      await pool.query("INSERT INTO users(id,username,role,is_active) VALUES($1,$2,'user',true)", [user, `synthetic-page2-${kind}${n}`]);
      await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,$2,500000000)", [user, address]);
      await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,10000)", [user]);
      addressOf.set(user, address); privateMarkers.add(user); privateMarkers.add(`synthetic-page2-${kind}${n}`);
      return user;
    };
    const internalOwners: string[] = [], bundleOwners: string[] = [], stakingOwners: string[] = [];
    for (let n = 0; n < 10; n++) { internalOwners.push(await addOwner("a", n)); bundleOwners.push(await addOwner("b", n)); }
    for (let n = 0; n < 5; n++) stakingOwners.push(await addOwner("c", n));
    // Seed order (oldest first) of public receipt IDs and their expectations.
    const order: string[] = [];
    const expected = new Map<string, { owner: string; kind: string; allowed: Set<string>; sourceCommitment?: string; parentCommitment?: string | null }>();
    const lineages = [] as Awaited<ReturnType<typeof stakingLineage>>[];
    for (const [k, user] of stakingOwners.entries()) {
      const lineage = await stakingLineage(pool, user, founder, { stakeId: 300 + k, legacyPrivate: 2, privateNote: `PAGE2-LEGACY-PRIVATE-${k}` });
      privateMarkers.add(`PAGE2-LEGACY-PRIVATE-${k}`);
      for (let i = 0; i < 2; i++) {
        const legacy = await lineage.append();
        expect(legacy.publicId).toBeNull();
        for (const v of [legacy.privateId, legacy.approvalId, legacy.requestId]) privateMarkers.add(v);
      }
      lineages.push(lineage);
    }
    for (let r = 0; r < 40; r++) {
      const sender = internalOwners[r % 10], requestId = randomUUID();
      const quote = await service.quote(sender, { intent: { operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: String(r + 1) }, confirmPublic: true });
      const posted = await service.post(sender, { quoteId: quote.quoteId, requestId, confirmPublic: true });
      if (posted.outcome !== "posted") throw new Error(posted.reason);
      privateMarkers.add(requestId); privateMarkers.add(quote.quoteId);
      order.push(posted.evidence.record.receiptId);
      expected.set(posted.evidence.record.receiptId, { owner: sender, kind: "internal", allowed: new Set([addressOf.get(sender)!, "NXT-RECIPIENT"]) });
      const k = r % 5, lineage = lineages[k], parentCommitment = lineage.commitments.at(-1)!;
      const staked = await lineage.append();
      for (const v of [staked.privateId, staked.approvalId, staked.requestId]) privateMarkers.add(v);
      order.push(staked.publicId!);
      expected.set(staked.publicId!, { owner: stakingOwners[k], kind: "staking", sourceCommitment: staked.commitment, parentCommitment,
        allowed: new Set([addressOf.get(stakingOwners[k])!, "NXT-FOUNDER"]) });
      if (r % 4 === 0) {
        const holder = bundleOwners[r / 4], bundle = await seedBundleReceipt(pool, holder, BigInt(r / 4 + 1) * 100000000n);
        for (const v of [bundle.privateId, bundle.bundleId, bundle.positionId, bundle.requestId, bundle.auditId]) privateMarkers.add(v);
        order.push(bundle.publicId);
        expected.set(bundle.publicId, { owner: holder, kind: "bundle", allowed: new Set([addressOf.get(holder)!]) });
      }
    }
    expect(expected.size).toBe(90);
    await padMonetarySegment(pool, 4000);
    const first = await service.publicRecords();
    expect(first.records).toHaveLength(50);
    expect(first.records.map(r => r.record.receiptId)).toEqual(order.slice(40).reverse());
    const cursor = first.nextCursor!;
    expect(cursor).toBe(first.records.at(-1)!.block.blockNumber);

    const client = await pool.connect(), query = client.query.bind(client);
    let count = 0, segmentReads = 0;
    client.query = ((...args: any[]) => {
      count++;
      const text = typeof args[0] === "string" ? args[0] : args[0].text;
      if (/FROM blockchain_blocks/i.test(text) && /LIMIT 10001/i.test(text)) segmentReads++;
      return (query as any)(...args);
    }) as any;
    const measured = createInternalFinance({ connect: async () => ({ query: client.query.bind(client), release() {} }) } as any);
    const sample = async () => {
      count = 0; segmentReads = 0;
      const start = performance.now(), page = await measured.publicRecords(cursor);
      return { page, ms: performance.now() - start, queries: count, segmentReads };
    };
    const cached: Awaited<ReturnType<typeof sample>>[] = [], uncached: typeof cached = [];
    try {
      for (let i = 0; i < 4; i++) cached.push(await sample());
      const spy = vi.spyOn(monetary, "withMonetaryReadSnapshot").mockImplementation(async (tx, work) => work(tx));
      try { for (let i = 0; i < 4; i++) uncached.push(await sample()); } finally { spy.mockRestore(); }
    } finally {
      client.query = query as any;
      client.release();
    }
    const page = cached[0].page;
    for (const s of [...cached, ...uncached]) expect(s.page).toEqual(page);
    const summary = (series: typeof cached) => {
      const timed = series.slice(1), ms = timed.map(s => s.ms);
      return { samplesMs: ms, queries: timed.map(s => s.queries), segmentReads: timed.map(s => s.segmentReads), medianMs: [...ms].sort((a, b) => a - b)[1] };
    };
    const cachedSummary = summary(cached), uncachedSummary = summary(uncached);
    console.info("PUBLIC_FINANCE_MIXED_OWNER_PAGE2", JSON.stringify({ blocks: 4000, records: page.records.length, owners: 25,
      internal: 40, bundle: 10, staking: 40, legacyPrivatePerStakingOwner: 2, cached: cachedSummary, uncached: uncachedSummary }));
    expect(cachedSummary.segmentReads).toEqual([1, 1, 1]);
    expect(Math.min(...uncachedSummary.segmentReads)).toBeGreaterThan(1);
    expect(Math.max(...cachedSummary.queries)).toBeLessThan(Math.min(...uncachedSummary.queries));
    expect(Math.max(...cachedSummary.queries)).toBeLessThan(600);

    // Exactly the 40 oldest public receipts, newest first, and no further page.
    expect(page.records.map(r => r.record.receiptId)).toEqual(order.slice(0, 40).reverse());
    expect(page.nextCursor).toBeNull();
    expect(page.records.every(r => r.block.blockNumber < cursor)).toBe(true);
    const kinds = page.records.map(r => expected.get(r.record.receiptId)!.kind);
    for (const kind of ["internal", "staking", "bundle"]) expect(kinds).toContain(kind);
    const pageJson = JSON.stringify(page);
    for (const marker of privateMarkers) expect(pageJson, marker).not.toContain(marker);
    const named = (value: unknown, out = new Set<string>()): Set<string> => {
      if (typeof value === "string" && value.startsWith("NXT-")) out.add(value);
      else if (value && typeof value === "object") for (const v of Object.values(value)) named(v, out);
      return out;
    };
    for (const evidence of page.records) {
      const record: any = evidence.record, want = expected.get(record.receiptId)!;
      await verifyFinanceEvidence(evidence);
      expect(record.from).toBe(addressOf.get(want.owner));
      expect([...named(record)].filter(a => !want.allowed.has(a))).toEqual([]);
      if (want.kind === "staking") {
        expect(record.sourceCommitment).toBe(want.sourceCommitment);
        expect(record.terms.parentCommitment).toBe(want.parentCommitment);
      }
      expect((await service.publicRecord(record.receiptId)).record).toEqual(evidence);
    }
    // Every staking lineage crosses the cursor: a page-two parent has its
    // child on page one, linked by the same owner's commitment.
    const pageTwoSources = new Map(page.records.filter(r => (r.record as any).sourceCommitment)
      .map(r => [(r.record as any).sourceCommitment as string, (r.record as any).from as string]));
    const crossings = new Set(first.records.filter(r => pageTwoSources.get((r.record as any).terms?.parentCommitment) === (r.record as any).from)
      .map(r => (r.record as any).from));
    expect(crossings).toEqual(new Set(stakingOwners.map(u => addressOf.get(u)!)));
  }, 300000);
  it("rechecks off-page staking ancestors and refuses changed authority, journals, envelopes and blocks", async () => {
    const { privateIds, publicIds } = await seedStakingHistory(pool, owner, founder, 6);
    const id = publicIds.at(-1)!;
    await expect(service.publicRecord(id)).resolves.toBeDefined();
    const root = privateIds[0], rootPublic = publicIds[0];
    const mutations = [
      [`UPDATE audit_logs SET details=jsonb_set(details,'{evidence,backingReviewed}','false')
        WHERE id=(SELECT details->>'approvalId' FROM audit_logs WHERE action='sats_staking_posted' AND details->>'receiptId'=$1)`, root],
      [`UPDATE lightning_transactions SET amount_sats=1 WHERE id=(SELECT (details->>'lightningId')::integer
        FROM audit_logs WHERE action='sats_staking_posted' AND details->>'receiptId'=$1)`, root],
      [`UPDATE audit_logs SET details=jsonb_set(details,'{receipt,source,principalDelta}','"0"') WHERE id=$1`, root],
      [`UPDATE audit_logs SET details=jsonb_set(details,'{receipt,amountUnits}','"999"') WHERE id=$1`, rootPublic],
      [`UPDATE blockchain_blocks SET tx_count=2 WHERE transactions ? $1`, root],
      [`UPDATE transactions SET amount=1 WHERE metadata->>'stakingReceiptId'=$1`, root],
      [`DELETE FROM audit_logs WHERE id=$1`, rootPublic],
    ];
    for (const [text, value] of mutations) {
      // Save/restore entire synthetic tables so every refusal is independent.
      await pool.query(`CREATE TABLE saved_audit AS TABLE audit_logs`);
      await pool.query(`CREATE TABLE saved_ln AS TABLE lightning_transactions`);
      await pool.query(`CREATE TABLE saved_tx AS TABLE transactions`);
      await pool.query(`CREATE TABLE saved_blocks AS TABLE blockchain_blocks`);
      try {
        await pool.query(text, [value]);
        await expect(service.publicRecord(id)).rejects.toThrow();
      } finally {
        await pool.query(`TRUNCATE audit_logs,lightning_transactions,transactions,blockchain_blocks;
          INSERT INTO audit_logs SELECT * FROM saved_audit; INSERT INTO lightning_transactions SELECT * FROM saved_ln;
          INSERT INTO transactions SELECT * FROM saved_tx; INSERT INTO blockchain_blocks SELECT * FROM saved_blocks;
          DROP TABLE saved_audit,saved_ln,saved_tx,saved_blocks`);
      }
    }
    await expect(service.publicRecord(id)).resolves.toBeDefined();
  });
  it("keeps one read-only repeatable snapshot during concurrent changes, then refuses the next request", async () => {
    const { privateIds } = await seedStakingHistory(pool, owner, founder, 6);
    const client = await pool.connect();
    let changed = false;
    const measured = createInternalFinance({ connect: async () => ({
      async query(...args: any[]) {
        const result = await (client.query as any)(...args);
        if (!changed && typeof args[0] === "string" && args[0].includes("SELECT id,action FROM audit_logs")) {
          changed = true;
          expect((await client.query("SHOW transaction_isolation")).rows[0].transaction_isolation).toBe("repeatable read");
          expect((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only).toBe("on");
          // A second socket connection commits a change after this request's
          // snapshot is established, but before any ancestry is read.
          await pool.query(`UPDATE transactions SET amount=1 WHERE metadata->>'stakingReceiptId'=$1`, [privateIds[0]]);
        }
        return result;
      },
      release() {},
    }) } as any);
    try {
      expect((await measured.publicRecords()).records).toHaveLength(6);
      expect(changed).toBe(true);
    } finally { client.release(); }
    await expect(service.publicRecords()).rejects.toThrow("requires reconciliation");
  });
  it("keeps the explicit monetary segment and staking depth refusals", async () => {
    const { publicIds } = await seedStakingHistory(pool, owner, founder, 102);
    // Depth 100 is allowed; depth 101 must not be rescued by reused ancestor rows.
    await expect(service.publicRecord(publicIds[100])).resolves.toBeDefined();
    await expect(service.publicRecord(publicIds[101])).rejects.toThrow("requires reconciliation");
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await monetary.withMonetaryReadSnapshot(drizzle(c), async reader => {
        await adapterPublicEvidence(reader, publicIds[100]);
        await expect(adapterPublicEvidence(reader, publicIds[101])).rejects.toThrow("requires reconciliation");
      });
    } finally { await c.query("ROLLBACK"); c.release(); }
    await padMonetarySegment(pool, 10001);
    await expect(service.publicRecord(publicIds[0])).rejects.toMatchObject({ status: 423, message: "Chain requires extended verification" });
    await expect(service.publicRecords()).rejects.toMatchObject({ status: 423, message: "Chain requires extended verification" });
  }, 30000);
  async function review(actor: string, stakeId: number, extra: Record<string, unknown>) {
    const state = await service.state(founder);
    return service.review(actor, { stakeId, snapshotHash: state.stakes.find(s => s.id === stakeId)!.snapshotHash,
      evidence: "Founder decision recorded on 29 November 2026 for this exact stake.",
      confirmInternalIssuance: true, confirmPublic: true, ...extra });
  }
  async function founderStake() {
    await pool.query("UPDATE sats_stakes SET user_id=$1 WHERE id=1", [founder]);
    await pool.query("UPDATE wnusd_positions SET user_id=$1 WHERE stake_id=1", [founder]);
    await pool.query("UPDATE wnusd_transactions SET user_id=$1 WHERE position_id=$2", [founder, position]);
    await review(founder, 1, { rewardSource: "waived" });
    return service.quote(founder, { intent: { operation: "claim", stakeId: 1, retireLinkedWnusd: true }, confirmPublic: true });
  }
  const totalNxt = async () => (await pool.query("SELECT SUM(balance)::text t FROM wallets")).rows[0].t;
  it("refuses any new reward creation", async () => {
    await expect(review(founder, 1, { rewardSource: "protocol_issuance" })).rejects.toThrow(/retired/);
    await expect(review(owner, 1, { rewardSource: "funded_wallet", rewardFundingAddress: "NXT-FOUNDER" })).rejects.toThrow(/Founder authorisation/);
    await expect(review(founder, 1, { rewardSource: "protocol_issuance", rewardFundingAddress: "NXT-FOUNDER" })).rejects.toThrow(/Choose exactly one/);
  });
  it("records a waived reward once in the treasury journal and returns principal only, with supply unchanged", async () => {
    const before = await totalNxt();
    const quote = await founderStake(), request = { quoteId: quote.quoteId, requestId: randomUUID(), confirmPublic: true };
    expect(quote.effects.filter(e => e.asset === "NXT")).toEqual([]);
    const result = await service.post(founder, request);
    if (result.outcome !== "posted") throw new Error("Claim was not posted");
    expect(await service.post(founder, request)).toEqual(result);
    const state = await service.state(founder);
    expect(state.nxtUnits8).toBe("50000000000000000");
    expect(state.internalSats).toBe("10800");
    expect(await totalNxt()).toBe(before);
    const checked = await verifyFinanceEvidence(result.evidence);
    expect(checked.record.terms.rewardWaived).toBe(true);
    const journal = (await pool.query("SELECT ordinal_nxt_units::text u,operation_type,source_record_id FROM orbital_treasury")).rows;
    expect(journal).toEqual([{ u: "0", operation_type: "STAKING_REWARD_WAIVER", source_record_id: "1" }]);
  });
  it("accepts a waiver only once and only for the founder-approved owners", async () => {
    await expect(review(founder, 1, { rewardSource: "waived" })).rejects.toThrow(/founder-approved/);
    expect((await pool.query("SELECT count(*)::int n FROM orbital_treasury")).rows[0].n).toBe(0);
    await pool.query("UPDATE users SET username='UncJuddy' WHERE id=$1", [owner]);
    await review(founder, 1, { rewardSource: "waived" });
    await expect(review(founder, 1, { rewardSource: "waived" })).rejects.toThrow(/already recorded/);
    expect((await pool.query("SELECT count(*)::int n FROM orbital_treasury")).rows[0].n).toBe(1);
  });
  it("will not accept rewards changed after review", async () => {
    await approve();
    await pool.query("UPDATE sats_stakes SET nxt_yield=3 WHERE id=1");
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true })).rejects.toThrow(/current founder/);
  });
  it("rolls a waived claim and WNUSD retirement back if its required public receipt fails", async () => {
    const quote = await founderStake(), request = { quoteId: quote.quoteId, requestId: randomUUID(), confirmPublic: true };
    await pool.query(`CREATE FUNCTION reject_protocol_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='monetary_internal_receipt_v3' THEN RAISE EXCEPTION 'synthetic claim receipt failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_protocol_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_protocol_receipt()`);
    try {
      await expect(service.post(founder, request)).rejects.toMatchObject({ cause: { message: "synthetic claim receipt failure" } });
      const unchanged = await service.state(founder);
      expect(unchanged.internalSats).toBe("10000");
      expect(unchanged.stakes.find(s => s.id === 1)?.status).toBe("active");
      expect(unchanged.positions[0].outstandingUnits8).toBe("1000000000");
    } finally { await pool.query("DROP TRIGGER reject_protocol_receipt ON audit_logs; DROP FUNCTION reject_protocol_receipt()"); }
    expect((await service.post(founder, request)).outcome).toBe("posted");
  });
  it("posts exact address-only transfers and recovers a lost confirmation once", async () => {
    const quote = await q({ operation: "transfer", asset: "NXT", recipient: "NXT-RECIPIENT", amountUnits: "100000000" });
    const request = randomUUID(), a = await post(quote.quoteId, request), b = await post(quote.quoteId, request);
    expect(b).toEqual(a);
    expect((await service.state(owner)).nxtUnits8).toBe("49999999900000000");
    expect((await service.state(other)).nxtUnits8).toBe("50000000100000000");
    expect((await verifyFinanceEvidence(a.evidence)).integrity).toBe("commitment_and_record_checked");
    const publicJson = JSON.stringify(await service.publicRecords());
    for (const secret of ["synthetic-owner", "synthetic-recipient", owner, other, "evidence:", "snapshotHash", "reviewer"]) expect(publicJson).not.toContain(secret);
    expect((await service.publicRecords()).records).toHaveLength(1);
  });
  const totals = async () => (await pool.query(`SELECT (SELECT SUM(balance)::text FROM wallets) n,
    (SELECT SUM(sats_balance)::text FROM lightning_wallets) s`)).rows[0];
  const treasuryState = () => service.state(treasuryUser);
  it("converts at the founding rate with the treasury reserve as counterparty and a 0.5% fee, conserving both assets", async () => {
    const before = await totals();
    const first = await q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" });
    expect(first.effects).toEqual(expect.arrayContaining([
      { address: "NXT-OWNER", asset: "NXT", deltaUnits: "-100000000" }, { address: TREASURY, asset: "NXT", deltaUnits: "100000000" },
      { address: "NXT-OWNER", asset: "SATS", deltaUnits: "995" }, { address: TREASURY, asset: "SATS", deltaUnits: "-995" },
    ]));
    const out = await post(first.quoteId);
    const checked = await verifyFinanceEvidence(out.evidence);
    expect(checked.record.feeUnits).toBe("5");
    expect(checked.record.terms).toMatchObject({ swapProfile: "treasury_reserve_v1", counterparty: TREASURY, feeAsset: "SATS" });
    expect((await service.state(owner)).internalSats).toBe("10995");
    const second = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1000" });
    await post(second.quoteId);
    expect((await service.state(owner)).nxtUnits8).toBe("49999999999500000");
    expect((await service.state(owner)).internalSats).toBe("9995");
    expect((await treasuryState()).internalSats).toBe("1000005");
    expect((await treasuryState()).nxtUnits8).toBe("10000000000000500000");
    expect(await totals()).toEqual(before);
    expect((await pool.query("SELECT count(*)::int n FROM lightning_transactions WHERE type='deposit'")).rows[0].n).toBe(0);
  });
  it("refuses tampered fees or a missing treasury side in conversion evidence", async () => {
    const out = await post((await q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).quoteId);
    const tamper = async (edit: (r: any) => void) => {
      const copy = JSON.parse(JSON.stringify(out.evidence)); edit(copy.record);
      await expect(verifyFinanceEvidence(copy)).rejects.toThrow();
    };
    await tamper(r => { r.feeUnits = "0"; });
    await tamper(r => { r.effects = r.effects.filter((e: any) => e.address !== TREASURY); });
    await tamper(r => { delete r.terms.swapProfile; });
  });
  it("limits conversions by the reserve, per-swap size, purchases and the treasury itself, with no exemptions", async () => {
    await pool.query("UPDATE lightning_wallets SET sats_balance=994 WHERE user_id=$1", [treasuryUser]);
    await expect(q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).rejects.toThrow(/reserve cannot cover/);
    await pool.query("UPDATE lightning_wallets SET sats_balance=1000000 WHERE user_id=$1", [treasuryUser]);
    await pool.query("UPDATE lightning_wallets SET sats_balance=10000000 WHERE user_id=$1", [founder]);
    await expect(service.quote(founder, { intent: { operation: "swap", direction: "sats_to_nxt", amountUnits: "500001" }, confirmPublic: true }))
      .rejects.toThrow(/Single conversion limit/);
    await pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,status,created_at)
      VALUES($1,'swap_to_nxt',10000000000,'completed','2020-01-01')`, [owner]);
    await expect(q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" })).rejects.toThrow(/Lifetime NXT purchase limit/);
    await expect(q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).resolves.toBeTruthy();
    await pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,status) VALUES($1,'swap_to_sats',999999,'completed')`, [other]);
    await expect(service.quote(other, { intent: { operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" }, confirmPublic: true }))
      .rejects.toThrow(/Daily conversion limit/);
    await expect(service.quote(treasuryUser, { intent: { operation: "swap", direction: "sats_to_nxt", amountUnits: "1000" }, confirmPublic: true }))
      .rejects.toThrow(/restricted/);
  });
  it("keeps the public reserve a sign-in-disabled system account that only accepts exact identity", async () => {
    await ensurePublicReserve(pool); // idempotent
    expect((await pool.query("SELECT username,role,is_active,password_hash FROM users WHERE id=$1", [treasuryUser])).rows)
      .toEqual([{ username: "orbital-public-reserve", role: "system", is_active: false, password_hash: "!sign-in-disabled" }]);
    expect((await pool.query("SELECT count(*)::int n FROM wallets WHERE user_id=$1", [treasuryUser])).rows[0].n).toBe(1);
    // A lookalike or reactivated account is not the public reserve.
    await pool.query("UPDATE users SET is_active=true WHERE id=$1", [treasuryUser]);
    await expect(q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).rejects.toThrow(/public reserve wallet is unavailable/);
    await pool.query("UPDATE users SET is_active=false,role='user' WHERE id=$1", [treasuryUser]);
    await expect(q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).rejects.toThrow(/public reserve wallet is unavailable/);
    await pool.query("UPDATE users SET role='system',withdrawals_blocked=true WHERE id=$1", [treasuryUser]);
    await expect(q({ operation: "swap", direction: "nxt_to_sats", amountUnits: "100000000" })).rejects.toThrow(/restricted/);
  });
  it("lets anyone fund the public reserve through a publicly recorded transfer, but not other inactive accounts", async () => {
    const before = (await treasuryState()).internalSats;
    await post((await q({ operation: "transfer", asset: "SATS", recipient: TREASURY, amountUnits: "250" })).quoteId);
    expect((await treasuryState()).internalSats).toBe((BigInt(before) + 250n).toString());
    expect((await service.publicRecords()).records[0].record.to).toBe(TREASURY);
    await pool.query("UPDATE users SET is_active=false WHERE id=$1", [other]);
    await expect(q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "1" })).rejects.toThrow(/active recipient/);
  });
  it("rolls back all balances when mandatory receipt persistence fails", async () => {
    const quote = await q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "100" });
    await pool.query(`CREATE FUNCTION reject_finance_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='monetary_internal_receipt_v3' THEN RAISE EXCEPTION 'synthetic receipt failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_receipt BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_finance_receipt()`);
    try {
      await expect(post(quote.quoteId)).rejects.toMatchObject({ cause: { message: "synthetic receipt failure" } });
      expect((await service.state(owner)).internalSats).toBe("10000");
      expect((await service.publicRecords()).records).toHaveLength(0);
    } finally { await pool.query("DROP TRIGGER reject_receipt ON audit_logs; DROP FUNCTION reject_finance_receipt()"); }
  });
  it("prevents changed snapshots, wrong owners, reused quotes and parallel double spending", async () => {
    const quote = await q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "9000" });
    expect(await service.post(other, { quoteId: quote.quoteId, requestId: randomUUID(), confirmPublic: true })).toMatchObject({ outcome: "not_posted", reason: expect.stringContaining("Quote missing") });
    const results = await Promise.allSettled([post(quote.quoteId), post(quote.quoteId)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await service.state(owner)).internalSats).toBe("1000");
    const stale = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" });
    await pool.query("UPDATE lightning_wallets SET sats_balance=sats_balance+1 WHERE user_id=$1", [owner]);
    await expect(post(stale.quoteId)).rejects.toThrow("changed");
  });
  it("requires exact founder review and optional WNUSD return, then claims once atomically", async () => {
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true })).rejects.toThrow("review");
    await approve();
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: false })).rejects.toThrow("encumbered");
    const quote = await q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true });
    const result = await post(quote.quoteId);
    expect(result.evidence.record.effects).toEqual(expect.arrayContaining([
      { address: "NXT-OWNER", asset: "SATS", deltaUnits: "800" },
      { address: "NXT-OWNER", asset: "WNUSD", deltaUnits: "-1000000000" },
      { address: "NXT-FOUNDER", asset: "NXT", deltaUnits: "-200000000" },
    ]));
    expect((await service.state(owner)).internalSats).toBe("10800");
    expect((await pool.query("SELECT status FROM sats_stakes WHERE id=1")).rows[0].status).toBe("claimed");
    expect((await pool.query("SELECT status FROM wnusd_positions WHERE id=$1", [position])).rows[0].status).toBe("redeemed");
    const closed = (await service.state(owner)).positions.find(p => p.id === position)!;
    expect(closed.outstandingUnits8).toBe("0");
    expect(closed.collateralSats).toBe("0");
    expect(closed.issuanceUnits8).toBe("1000000000");
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true })).rejects.toThrow("already claimed");
  });
  it("mints optionally at reviewed original terms and reverses partial lots without losing collateral", async () => {
    await approve();
    const mintQuote = await q({ operation: "mint", amountSats: "101", ratioPositionId: position });
    await post(mintQuote.quoteId);
    const state = await service.state(owner), lot = state.positions.find(p => p.stakeId === null)!;
    expect(lot.issuanceUnits8).toBe("126250000");
    const partial = await q({ operation: "redeem", positionId: lot.id, returnUnits8: "62500000" });
    await post(partial.quoteId);
    const remaining = (await service.state(owner)).positions.find(p => p.id === lot.id)!;
    const last = await q({ operation: "redeem", positionId: lot.id, returnUnits8: remaining.outstandingUnits8 });
    await post(last.quoteId);
    expect((await service.state(owner)).internalSats).toBe("10000");
    expect((await service.state(owner)).positions.find(p => p.id === lot.id)?.status).toBe("redeemed");
  });
  it("preserves maturity and account holds even with an existing review", async () => {
    await pool.query("UPDATE sats_stakes SET matures_at='2100-01-01' WHERE id=1");
    await approve();
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true })).rejects.toThrow("lock period");
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1", [owner]);
    await expect(q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" })).rejects.toThrow("locked");
  });
  it("honours the production SQL guard without granting raw callers a bypass", async () => {
    const guarded = new pg.Pool({ host: dir, port: 55473, user: userInfo().username, database: "postgres", password: "" });
    installMonetaryPoolBoundary(guarded);
    try {
      await expect(guarded.query("UPDATE wallets SET balance=0")).rejects.toMatchObject({ code: "MONETARY_VERIFICATION_REQUIRED" });
      const protectedService = createInternalFinance(guarded);
      const quote = await protectedService.quote(owner, { intent: { operation: "swap", direction: "sats_to_nxt", amountUnits: "10" }, confirmPublic: true });
      await protectedService.post(owner, { quoteId: quote.quoteId, requestId: randomUUID(), confirmPublic: true });
      expect((await protectedService.state(owner)).internalSats).toBe("9990");
    } finally { await guarded.end(); }
  });
  it("permanently refuses stale requests so a delayed copy cannot later post", async () => {
    const quote = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" }), requestId = randomUUID();
    await pool.query("UPDATE lightning_wallets SET sats_balance=9999 WHERE user_id=$1", [owner]);
    const refused = await service.post(owner, { quoteId: quote.quoteId, requestId, confirmPublic: true });
    expect(refused).toMatchObject({ outcome: "not_posted", requestId, quoteId: quote.quoteId });
    await pool.query("UPDATE lightning_wallets SET sats_balance=10000 WHERE user_id=$1", [owner]);
    expect(await service.post(owner, { quoteId: quote.quoteId, requestId, confirmPublic: true })).toEqual(refused);
    expect((await service.publicRecords()).records).toHaveLength(0);
    expect((await service.state(owner)).internalSats).toBe("10000");
  });
  it("recovers committed requests even when an outgoing hold is added afterwards", async () => {
    const quote = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" }), requestId = randomUUID();
    const posted = await post(quote.quoteId, requestId);
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1", [owner]);
    expect(await service.post(owner, { quoteId: quote.quoteId, requestId, confirmPublic: true })).toEqual(posted);
    expect((await service.state(owner)).internalSats).toBe("9999");
  });
  it("can initialize a zero-only internal wallet atomically with a first credit", async () => {
    await pool.query("DELETE FROM lightning_wallets WHERE user_id=$1", [other]);
    expect((await service.state(other)).internalSats).toBe("0");
    const quote = await q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "3" });
    await post(quote.quoteId);
    expect((await service.state(other)).internalSats).toBe("3");
  });
  it("does not let reused request IDs on separate owners corrupt one another's evidence", async () => {
    const requestId = randomUUID(), quote = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" });
    const one = await post(quote.quoteId, requestId);
    const second = await service.quote(other, { intent: { operation: "swap", direction: "sats_to_nxt", amountUnits: "1" }, confirmPublic: true });
    const two = await service.post(other, { quoteId: second.quoteId, requestId, confirmPublic: true });
    expect(two.outcome).toBe("posted");
    expect(await post(quote.quoteId, requestId)).toEqual(one);
    expect((await service.publicRecords()).records).toHaveLength(2);
  });
  it("rejects authoritative ledger tampering instead of presenting an intact envelope as a posted result", async () => {
    const quote = await q({ operation: "swap", direction: "sats_to_nxt", amountUnits: "1" });
    await post(quote.quoteId);
    await pool.query("UPDATE lightning_transactions SET amount_sats=123");
    await expect(service.publicRecords()).rejects.toThrow("ledger does not match");
  });
  it("rejects a hidden earlier principal return even if a stake was marked active again", async () => {
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource_id,details,status)
      VALUES($1,$2,'sats_unstake','1','{"stakeId":1}','success')`, [randomUUID(), owner]);
    await approve();
    await expect(q({ operation: "claim", stakeId: 1, retireLinkedWnusd: true })).rejects.toThrow("earlier principal return");
  });
  it("enforces real HTTP authentication, owner binding, same origin and public allowlists", async () => {
    const app = express();
    app.use(express.json()); app.use(monetaryRequestBoundary);
    registerInternalFinance(app, async () => pool, (req, res, next) => {
      if (req.get("X-Synthetic-Actor") !== owner) { res.sendStatus(401); return; }
      req.user = { id: owner } as any; next();
    });
    const server = createServer(app);
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    const address = server.address() as { port: number }, base = `http://127.0.0.1:${address.port}`;
    const call = (path: string, body?: unknown, extra: Record<string, string> = {}) => fetch(base + "/api/internal-finance/" + path, {
      method: body === undefined ? "GET" : "POST", headers: { "X-Synthetic-Actor": owner,
        "X-Monetary-Owner": owner, ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: base }), ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    try {
      expect((await fetch(base + "/api/internal-finance/state")).status).toBe(401);
      expect((await call("state", undefined, { "X-Monetary-Owner": other })).status).toBe(409);
      const intent = { operation: "swap", direction: "sats_to_nxt", amountUnits: "1" };
      expect((await call("quote", { intent, confirmPublic: true }, { Origin: "https://evil.invalid", "X-Forwarded-Host": "evil.invalid" })).status).toBe(403);
      expect((await call("quote", { intent, confirmPublic: false })).status).toBe(400);
      expect((await call("quote", { intent: { ...intent, amountUnits: 1 }, confirmPublic: true })).status).toBe(400);
      expect((await call("repair", {})).status).toBe(423);
      const quote = await (await call("quote", { intent, confirmPublic: true })).json();
      const posted = await call("post", { quoteId: quote.quoteId, requestId: randomUUID(), confirmPublic: true });
      expect(posted.status).toBe(200); expect(posted.headers.get("cache-control")).toBe("no-store");
      expect((await posted.json()).outcome).toBe("posted");
      const publicResponse = await fetch(base + "/api/internal-finance/public");
      expect(publicResponse.status).toBe(200); expect(publicResponse.headers.get("cache-control")).toBe("no-store");
      const doc = await publicResponse.json();
      expect(doc.records).toHaveLength(1);
      await verifyFinanceEvidence(doc.records[0]);
      expect(JSON.stringify(doc)).not.toContain(owner);
      expect((await call("public?before=2147483648")).status).toBe(400);
    } finally { await new Promise<void>(r => server.close(() => r())); }
  });
  it("pages past the first fifty authoritative public records without omission", async () => {
    for (let i = 0; i < 51; i++) {
      const quote = await q({ operation: "transfer", asset: "SATS", recipient: "NXT-RECIPIENT", amountUnits: "1" });
      await post(quote.quoteId);
    }
    const first = await service.publicRecords(), last = await service.publicRecords(first.nextCursor!);
    expect(first.records).toHaveLength(50); expect(first.nextCursor).toBe(1);
    expect(last.records.map(e => e.block.blockNumber)).toEqual([0]); expect(last.nextCursor).toBeNull();
    expect(new Set([...first.records, ...last.records].map(e => e.record.receiptId)).size).toBe(51);
    expect((await service.publicRecords(0)).records).toEqual([]);
  });
});
