import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ownedMonetaryReceipts, reviewMonetarySegment } from "./monetary-verification";
import { readOwnedLightningPayments } from "./verified-lightning";
import { monetaryReceiptOwnerBoundary } from "./monetary-policy";
import type { ExplorerBlock, ExplorerContract, ExplorerExecution, ExplorerPage, ExplorerSearchResult } from "@shared/explorer";
import { WlsFileRecords } from "./wls-file-records";
import type { WlsFileBlock } from "@shared/wls-file-execution";
import { BUILD_BLOCK_PREFIX, readBuildChain } from "./wls-build-block";
import { CONTRACT_BLOCK_PREFIX, readContractChain } from "./wls-contract-block";

const PREFIX = "NEXUS_MONETARY_V1:";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const SLUG = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;
// Large/legacy payloads and arbitrary transaction arrays never leave the DB.
const BLOCK_COLUMNS = `id,block_number,mined_at,
  content LIKE 'NEXUS_MONETARY_V1:%' AS monetary,
  content LIKE 'NEXUS_WLS_FILE_V1:%' AS wls,
  starts_with(content,'${BUILD_BLOCK_PREFIX}') AS build,
  starts_with(content,'${CONTRACT_BLOCK_PREFIX}') AS contract_signature,
  CASE WHEN (content LIKE 'NEXUS_MONETARY_V1:%' OR content LIKE 'NEXUS_WLS_FILE_V1:%') AND octet_length(content)<2048 THEN content ELSE NULL END AS content,
  tx_count,nxt_reward::text,
  CASE WHEN content LIKE 'NEXUS_MONETARY_V1:%' AND jsonb_typeof(transactions)='array'
    THEN CASE WHEN jsonb_array_length(transactions)<=2 THEN transactions ELSE NULL END ELSE NULL END AS transactions`;
class InvalidSearch extends Error {}
class NotFound extends Error {}
export function explorerPage(query: Record<string, unknown>) {
  const integer = (v: unknown, fallback: number, max: number) => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || !/^(0|[1-9]\d{0,5})$/.test(v) || Number(v) > max) throw new InvalidSearch("Invalid page");
    return Number(v);
  };
  const limit = integer(query.limit, 25, 100);
  if (!limit) throw new InvalidSearch("Invalid page size");
  return { limit, offset: integer(query.offset, 0, 100000) };
}
function date(value: unknown): string | null {
  const n = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return n && Number.isFinite(n.getTime()) ? n.toISOString() : null;
}
function envelope(row: any) {
  try {
    if (!row.monetary || typeof row.content !== "string" || !row.content.startsWith(PREFIX)) return null;
    const b = JSON.parse(row.content.slice(PREFIX.length));
    if (Object.keys(b).sort().join(",") !== "blockNumber,commitment,hash,previousHash,receiptId,version" ||
      b.version !== 1 || b.blockNumber !== row.block_number || !UUID.test(b.receiptId) ||
      !HASH.test(b.hash) || !HASH.test(b.previousHash) || !HASH.test(b.commitment)) return null;
    return b;
  } catch { return null; }
}
async function segment(c: PoolClient) {
  const { rows } = await c.query(`SELECT ${BLOCK_COLUMNS} FROM blockchain_blocks
    WHERE content LIKE $1 ORDER BY block_number LIMIT 10001`, [PREFIX + "%"]);
  let checked: ReturnType<typeof reviewMonetarySegment> | undefined;
  if (rows.length <= 10000) {
    try { checked = reviewMonetarySegment(rows); } catch { /* all public linkage claims fail closed */ }
  }
  return { rows, checked, exceeded: rows.length > 10000 };
}
export function publicBlock(row: any, checked?: ReturnType<typeof reviewMonetarySegment>, files?: WlsFileBlock[],
    builds?: Awaited<ReturnType<typeof readBuildChain>>, contracts?: Awaited<ReturnType<typeof readContractChain>>): ExplorerBlock {
  if (row.contract_signature) {
    const record = contracts?.get(row.id);
    return { id: row.id, blockNumber: row.block_number, recordedAt: date(row.mined_at), kind: "wls_contract",
      version: record ? 1 : null, hash: record?.hash ?? null, previousHash: record?.previousHash ?? null,
      receiptId: record?.receiptId ?? null, commitment: record?.commitment ?? null, transactionCount: record ? 1 : null,
      integrity: record ? "public_linkage_checked" : "reconciliation_required" };
  }
  if (row.build) {
    const record = builds?.get(row.id);
    return { id: row.id, blockNumber: row.block_number, recordedAt: date(row.mined_at), kind: "wls_build",
      version: record?.version ?? null, hash: record?.hash ?? null, previousHash: record?.previousHash ?? null,
      receiptId: record?.receiptId ?? null, commitment: record?.commitment ?? null, transactionCount: record ? 1 : null,
      ...(record?.version === 2 ? {proofCommitment:record.proofCommitment} : {}),
      integrity: record ? "public_linkage_checked" : "reconciliation_required" };
  }
  if (row.wls) {
    const record = files?.find(b => b.id === row.id && b.number === row.block_number);
    const valid = record?.integrity === "linkage_checked";
    return { id: row.id, blockNumber: row.block_number, recordedAt: date(row.mined_at), kind: "wls_file",
      version: record ? 1 : null, hash: record?.hash ?? null, previousHash: record?.previousHash ?? null,
      receiptId: record?.receiptId === "unavailable" ? null : record?.receiptId ?? null,
      commitment: record?.commitment ?? null, transactionCount: valid ? 1 : null,
      integrity: valid ? "public_linkage_checked" : "reconciliation_required" };
  }
  const b = envelope(row);
  const valid = !!b && checked?.get(b.receiptId)?.block.id === row.id;
  return {
    id: row.id, blockNumber: row.block_number, recordedAt: date(row.mined_at),
    kind: row.monetary ? "monetary" : "legacy",
    version: b?.version === 1 ? 1 : null,
    hash: b?.hash ?? null, previousHash: b?.previousHash ?? null,
    receiptId: b?.receiptId ?? null, commitment: b?.commitment ?? null,
    transactionCount: valid ? 1 : null,
    integrity: !row.monetary ? "legacy_unverified" : valid ? "public_linkage_checked" : "reconciliation_required",
  };
}
const executionColumns = `ce.id,sc.id AS contract_id,sc.name,sc.app_slug,ce.executed_at,ce.cycle_count,ce.halted,ce.truncated`;
const publicContract = `sc.is_public=true AND sc.status='deployed' AND sc.app_slug IS NOT NULL`;
function execution(r: any): ExplorerExecution {
  return { id: r.id, contractId: r.contract_id, contractName: r.name, contractSlug: r.app_slug,
    executedAt: date(r.executed_at), cycleCount: r.cycle_count, halted: r.halted, truncated: r.truncated,
    integrity: "legacy_unverified" };
}
function contract(r: any): ExplorerContract {
  return { id: r.id, name: r.name, slug: r.app_slug, description: r.description, deployedAt: date(r.deployed_at) };
}

/** No posting capability, provider client, worker startup or schema setup. */
export function explorerService(pool: Pick<Pool, "connect">) {
  const fileRecords = new WlsFileRecords(pool);
  async function fileSegment(c: PoolClient, rows: any[]) {
    if (!rows.some(row => row.wls)) return undefined;
    try { return await fileRecords.readPublicBlocks(c); }
    catch { return undefined; } // A failed proof is unavailable, never legacy success.
  }
  async function buildSegment(c: PoolClient, rows: any[]) {
    if (rows.some(row => row.build)) {
      try { return await readBuildChain(c); } catch { /* no verified public evidence */ }
    }
  }
  async function contractSegment(c: PoolClient, rows: any[]) {
    if (rows.some(row => row.contract_signature)) {
      try { return await readContractChain(c); } catch { /* no verified public evidence */ }
    }
  }
  async function read<T>(work: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await c.query("SET LOCAL statement_timeout='5s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  const page = <T>(items: T[], total: number, p: { limit: number; offset: number }): ExplorerPage<T> =>
    ({ items, total, ...p, observedAt: new Date().toISOString() });
  async function overview(c: PoolClient) {
    const r = (await c.query(`SELECT COUNT(*)::int AS count,MAX(block_number) AS highest,
      COUNT(*) FILTER (WHERE content LIKE $1)::int AS monetary FROM blockchain_blocks`, [PREFIX + "%"])).rows[0];
    const e = (await c.query(`SELECT COUNT(*)::int AS count FROM contract_executions ce
      JOIN spectral_contracts sc ON sc.id=ce.contract_id WHERE ${publicContract}`)).rows[0];
    return { blockCount: r.count, highestBlockNumber: r.highest,
      numberingGaps: r.highest === null ? 0 : Math.max(0, r.highest + 1 - r.count),
      monetaryBlockCount: r.monetary, publicExecutionCount: e.count, observedAt: new Date().toISOString() };
  }
  async function blocks(c: PoolClient, p: { limit: number; offset: number }, monetary = false) {
    const where = monetary ? `WHERE content LIKE 'NEXUS_MONETARY_V1:%'` : "";
    const rows = (await c.query(`SELECT ${BLOCK_COLUMNS} FROM blockchain_blocks ${where}
      ORDER BY block_number DESC LIMIT $1 OFFSET $2`, [p.limit, p.offset])).rows;
    const total = (await c.query(`SELECT COUNT(*)::int AS count FROM blockchain_blocks ${where}`)).rows[0].count;
    const s = await segment(c);
    const files = await fileSegment(c, rows);
    const builds = await buildSegment(c, rows);
    const contracts = await contractSegment(c, rows);
    return page(rows.map(r => publicBlock(r, s.checked, files, builds, contracts)), total, p);
  }
  async function block(c: PoolClient, id: string, receipt = false) {
    const s = await segment(c);
    let row;
    let builds: Awaited<ReturnType<typeof readBuildChain>> | undefined;
    if (!receipt && /^(0|[1-9]\d{0,9})$/.test(id) && Number(id) <= 2147483647) {
      row = (await c.query(`SELECT ${BLOCK_COLUMNS} FROM blockchain_blocks WHERE block_number=$1`, [id])).rows[0];
    } else if (!receipt && UUID.test(id)) {
      row = (await c.query(`SELECT ${BLOCK_COLUMNS} FROM blockchain_blocks WHERE id=$1`, [id])).rows[0];
    } else if ((receipt && UUID.test(id)) || HASH.test(id)) {
      if (s.exceeded) throw new Error("Verifier capacity unavailable");
      row = s.rows.find(r => {
        const b = envelope(r);
        return b && (receipt ? b.receiptId === id || b.commitment === id : b.hash === id);
      });
      if (!row && !receipt) {
        builds = await readBuildChain(c);
        const found = [...builds].find(([, b]) => b.hash === id);
        if (found) row = (await c.query(`SELECT ${BLOCK_COLUMNS} FROM blockchain_blocks WHERE id=$1`, [found[0]])).rows[0];
      }
    } else throw new InvalidSearch("Use a block number, UUID or supported hash");
    if (!row) throw new NotFound();
    const neighbours = (await c.query(`SELECT
      (SELECT MAX(block_number) FROM blockchain_blocks WHERE block_number<$1) AS previous,
      (SELECT MIN(block_number) FROM blockchain_blocks WHERE block_number>$1) AS next`, [row.block_number])).rows[0];
    return { block: { ...publicBlock(row, s.checked, await fileSegment(c, [row]), builds ?? await buildSegment(c, [row]), await contractSegment(c, [row])), previousBlockNumber: neighbours.previous, nextBlockNumber: neighbours.next } };
  }
  async function executions(c: PoolClient, p: { limit: number; offset: number }, slug?: string) {
    if (slug !== undefined && (typeof slug !== "string" || !SLUG.test(slug))) throw new InvalidSearch("Invalid public contract slug");
    const where = `${publicContract}${slug ? " AND sc.app_slug=$3" : ""}`;
    const args = slug ? [p.limit, p.offset, slug] : [p.limit, p.offset];
    const rows = (await c.query(`SELECT ${executionColumns} FROM contract_executions ce
      JOIN spectral_contracts sc ON sc.id=ce.contract_id WHERE ${where}
      ORDER BY ce.executed_at DESC,ce.id DESC LIMIT $1 OFFSET $2`, args)).rows;
    const total = (await c.query(`SELECT COUNT(*)::int AS count FROM contract_executions ce
      JOIN spectral_contracts sc ON sc.id=ce.contract_id WHERE ${publicContract}${slug ? " AND sc.app_slug=$1" : ""}`, slug ? [slug] : [])).rows[0].count;
    return page(rows.map(execution), total, p);
  }
  async function executionDetail(c: PoolClient, id: string) {
    if (!UUID.test(id)) throw new NotFound();
    const rows = (await c.query(`SELECT ${executionColumns} FROM contract_executions ce
      JOIN spectral_contracts sc ON sc.id=ce.contract_id WHERE ${publicContract} AND ce.id=$1`, [id])).rows;
    if (!rows[0]) throw new NotFound();
    return { execution: execution(rows[0]) };
  }
  async function contracts(c: PoolClient, p: { limit: number; offset: number }) {
    const rows = (await c.query(`SELECT sc.id,sc.name,sc.app_slug,sc.description,sc.deployed_at
      FROM spectral_contracts sc WHERE ${publicContract} ORDER BY sc.deployed_at DESC,sc.id DESC LIMIT $1 OFFSET $2`, [p.limit, p.offset])).rows;
    const total = (await c.query(`SELECT COUNT(*)::int AS count FROM spectral_contracts sc WHERE ${publicContract}`)).rows[0].count;
    return page(rows.map(contract), total, p);
  }
  async function contractDetail(c: PoolClient, id: string) {
    if (!SLUG.test(id)) throw new NotFound();
    const rows = (await c.query(`SELECT sc.id,sc.name,sc.app_slug,sc.description,sc.deployed_at
      FROM spectral_contracts sc WHERE ${publicContract} AND (sc.id::text=$1 OR sc.app_slug=$1)`, [id])).rows;
    if (!rows[0]) throw new NotFound();
    return { contract: contract(rows[0]) };
  }
  async function search(c: PoolClient, q: unknown) {
    if (typeof q !== "string" || q.length < 1 || q.length > 100) throw new InvalidSearch("Enter a supported identifier");
    const value = q.startsWith("#") ? q.slice(1) : q;
    const results: ExplorerSearchResult[] = [];
    if (/^\d+$/.test(value) || HASH.test(value)) {
      try { const d = await block(c, value); results.push({ type: "block", id: String(d.block.blockNumber), label: `Block #${d.block.blockNumber}` }); }
      catch (e) { if (!(e instanceof NotFound)) throw e; }
    }
    if (UUID.test(value)) {
      try { const d = await block(c, value); results.push({ type: "block", id: String(d.block.blockNumber), label: `Block #${d.block.blockNumber}` }); }
      catch (e) { if (!(e instanceof NotFound)) throw e; }
      try { await executionDetail(c, value); results.push({ type: "execution", id: value, label: "Public contract execution" }); }
      catch (e) { if (!(e instanceof NotFound)) throw e; }
    }
    if (UUID.test(value) || HASH.test(value)) {
      try { const d = await block(c, value, true); results.push({ type: "receipt", id: d.block.receiptId!, label: "Public receipt commitment" }); }
      catch (e) { if (!(e instanceof NotFound)) throw e; }
    }
    if (SLUG.test(value)) {
      try { const d = await contractDetail(c, value); results.push({ type: "contract", id: d.contract.id, label: d.contract.name }); }
      catch (e) { if (!(e instanceof NotFound)) throw e; }
    } else if (!HASH.test(value) && !/^\d+$/.test(value)) throw new InvalidSearch("Use a block number, UUID, hash or public contract slug. Private address history is owner-only.");
    return { results, observedAt: new Date().toISOString() };
  }
  return {
    overview: () => read(overview),
    blocks: (p: { limit: number; offset: number }, monetary = false) => read(c => blocks(c, p, monetary)),
    block: (id: string, receipt = false) => read(c => block(c, id, receipt)),
    executions: (p: { limit: number; offset: number }, slug?: string) => read(c => executions(c, p, slug)),
    execution: (id: string) => read(c => executionDetail(c, id)),
    contracts: (p: { limit: number; offset: number }) => read(c => contracts(c, p)),
    contract: (id: string) => read(c => contractDetail(c, id)),
    search: (q: unknown) => read(c => search(c, q)),
    ownedContractState: (owner: string, slug: string) => read(async c => {
      if (typeof slug !== "string" || !SLUG.test(slug)) throw new InvalidSearch("Invalid contract slug");
      const contract = (await c.query(`SELECT id,contract_nxt_balance::text AS balance
        FROM spectral_contracts WHERE app_slug=$1 AND user_id=$2
          AND is_public=true AND status='deployed'`, [slug, owner])).rows[0];
      if (!contract) throw new NotFound();
      if (typeof contract.balance !== "string" || !/^-?\d{1,30}(?:\.\d{1,8})?$/.test(contract.balance)) throw new Error("Unavailable state");
      const rows = (await c.query(`SELECT
        CASE WHEN octet_length(key)<=256 THEN key ELSE NULL END AS key,
        CASE WHEN octet_length(value::text)<=8192 THEN value ELSE NULL END AS value,
        octet_length(value::text)>8192 AS oversized,updated_at
        FROM contract_state WHERE contract_id=$1 ORDER BY updated_at DESC,key LIMIT 51`, [contract.id])).rows;
      const state = rows.slice(0,50).map(row => {
        const updated_at = date(row.updated_at);
        if (typeof row.key !== "string" || row.oversized || !updated_at) throw new Error("Unavailable state");
        return { key: row.key, value: row.value, updated_at };
      });
      return { state, contract_nxt_balance: contract.balance, truncated: rows.length>50, observedAt: new Date().toISOString() };
    }),
    owned: (owner: string, id?: string) => read(async c => {
      if (id !== undefined && (typeof id !== "string" || !UUID.test(id))) throw new InvalidSearch("Use an exact receipt or intent UUID");
      return { receipts: await ownedMonetaryReceipts(drizzle(c), owner, id),
        payments: await readOwnedLightningPayments(c, owner, id),
        observedAt: new Date().toISOString(), historyLimit: 50 };
    }),
  };
}

export function registerExplorerRoutes(app: Express, pool: () => Promise<Pool>, authenticate: RequestHandler) {
  const service = async () => explorerService(await pool());
  const handle = (work: (req: any) => Promise<unknown>): RequestHandler => async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(await work(req)); }
    catch (e) {
      if (e instanceof NotFound) res.status(404).json({ error: "Public or owned record not found" });
      else if (e instanceof InvalidSearch) res.status(400).json({ error: e.message });
      else res.status(503).json({ error: "Fresh explorer evidence unavailable. No verification can be asserted." });
    }
  };
  app.get("/api/explorer/overview", handle(async () => (await service()).overview()));
  app.get("/api/explorer/stats", handle(async () => (await service()).overview()));
  app.get("/api/explorer/blocks", handle(async req => (await service()).blocks(explorerPage(req.query))));
  app.get("/api/explorer/blocks/:id", handle(async req => (await service()).block(req.params.id)));
  app.get("/api/explorer/receipts", handle(async req => (await service()).blocks(explorerPage(req.query), true)));
  app.get("/api/explorer/receipts/:id", handle(async req => (await service()).block(req.params.id, true)));
  app.get("/api/explorer/executions", handle(async req => (await service()).executions(explorerPage(req.query), req.query.slug)));
  app.get("/api/explorer/execution/:id", handle(async req => (await service()).execution(req.params.id)));
  app.get("/api/explorer/contracts", handle(async req => (await service()).contracts(explorerPage(req.query))));
  app.get("/api/explorer/contracts/:id", handle(async req => (await service()).contract(req.params.id)));
  app.get("/api/explorer/search", handle(async req => (await service()).search(req.query.q)));
  app.get("/api/explorer/owned", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); },
    authenticate, monetaryReceiptOwnerBoundary,
    handle(async req => (await service()).owned(req.user.id, req.query.id)));
  app.get("/api/app/:slug/executions", handle(async req =>
    (await service()).executions(explorerPage(req.query), req.params.slug)));
  app.get("/api/app/:slug/state", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); },
    authenticate, monetaryReceiptOwnerBoundary,
    handle(async req => (await service()).ownedContractState(req.user.id, req.params.slug)));
  // Legacy readers share the same projection. No raw private content fallback.
  app.get("/api/blockchain/chain", handle(async req => {
    const s = await service();
    const p = await s.blocks(explorerPage(req.query));
    return { ...p, blocks: p.items, blockCount: p.total, height: null, latestPsi: null,
      notice: "Bounded privacy-safe projection. Use /api/explorer/overview for highest block number; spectral labels are not hashes." };
  }));
  app.get("/api/blockchain/block/:number", handle(async req => (await service()).block(req.params.number)));
  app.get("/api/blockchain/mempool", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "Legacy mempool inspection is unavailable; existing queues are unchanged. Use owned verified payment evidence." });
  });
  // Public reserve balances and the older treasury journal (no sign-in, addresses only).
  registerPublicTreasury(app, pool);
}
import { registerPublicTreasury } from "./public-treasury";
