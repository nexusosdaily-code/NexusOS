import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { explorerService, registerExplorerRoutes } from "./explorer";
import { monetaryDigest } from "./monetary-verification";
import { installMonetaryPoolBoundary, verifiedPosting } from "./monetary-policy";

let directory: string, pool: pg.Pool, server: Server, base: string, started = false;
const owner = randomUUID(), other = randomUUID(), visible = randomUUID(), hidden = randomUUID();
const run = randomUUID(), hiddenRun = randomUUID(), receiptId = randomUUID(), blockId = randomUUID();
let service: ReturnType<typeof explorerService>;
const hostEnv = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "explorer-pg-"));
  execFileSync("initdb", ["-D", join(directory,"data"), "-A","trust","--no-locale","-U",userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55449 -c max_connections=12`,"-w","start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55449, user: userInfo().username, database: "postgres", password: "", max: 3 });
  await pool.query(`CREATE TABLE blockchain_blocks(id varchar(36),block_number integer UNIQUE,content text,
    tx_count integer,transactions jsonb,nxt_reward numeric(20,8),mined_at timestamptz DEFAULT now());
    CREATE TABLE spectral_contracts(id uuid PRIMARY KEY,name text,app_slug text,description text,status text,
      is_public boolean,deployed_at timestamptz DEFAULT now(),source_code text,contract_nxt_balance numeric,user_id uuid);
    CREATE TABLE contract_state(contract_id uuid,key text,value jsonb NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE TABLE contract_executions(id uuid PRIMARY KEY,contract_id uuid,executed_at timestamptz DEFAULT now(),
      cycle_count integer,halted boolean,truncated boolean,caller_address text,output jsonb,state_delta jsonb);
    CREATE TABLE audit_logs(id varchar(36),user_id varchar(36),action text,resource_id varchar(36),details jsonb,status text,created_at timestamptz DEFAULT now());
    CREATE TABLE wallets(id uuid,user_id uuid);
    CREATE TABLE transactions(id uuid,amount numeric,fee numeric,type text,status text,from_wallet_id uuid,to_wallet_id uuid,metadata jsonb);`);
  await pool.query(`INSERT INTO blockchain_blocks VALUES($1,0,'PRIVATE legacy contents',9,'["PRIVATE legacy transaction"]',50,now())`, [randomUUID()]);
  const unsigned = { version: 1, blockNumber: 5, receiptId, commitment: "a".repeat(64), previousHash: "0".repeat(64) };
  await pool.query(`INSERT INTO blockchain_blocks VALUES($1,5,$2,1,$3,0,now())`, [blockId,
    "NEXUS_MONETARY_V1:" + JSON.stringify({ ...unsigned, hash: monetaryDigest(unsigned) }), JSON.stringify([receiptId])]);
  for (const [id, slug, pub] of [[visible,"visible",true],[hidden,"hidden",false]] as const) {
    await pool.query(`INSERT INTO spectral_contracts(id,name,app_slug,description,status,is_public,source_code,contract_nxt_balance)
      VALUES($1,$2,$3,'Public description','deployed',$4,'PRIVATE source',999)`, [id, slug, slug, pub]);
  }
  await pool.query("UPDATE spectral_contracts SET user_id=$1", [owner]);
  await pool.query("INSERT INTO contract_state(contract_id,key,value) VALUES($1,'secret','\"PRIVATE state value\"')", [visible]);
  for (const [id, contract] of [[run, visible],[hiddenRun, hidden]]) {
    await pool.query(`INSERT INTO contract_executions VALUES($1,$2,now(),10,true,false,'PRIVATE caller','["PRIVATE output"]','{"secret":"PRIVATE state"}')`, [id, contract]);
  }
  for (const [user, id] of [[owner,receiptId],[other,randomUUID()]]) {
    await pool.query(`INSERT INTO audit_logs VALUES($1,$2,'monetary_receipt_v1',$1,$3,'success',now())`,
      [id,user,JSON.stringify({nonce:"PRIVATE nonce",blockNumber:5,commitment:"a".repeat(64),
        receipt:{version:1,receiptId:id,operation:"spectral_bundle_collateral",amountUnits:"90071992547409930001",feeUnits:"0",createdAt:"2026-11-18T00:00:00.000Z"}})]);
  }
  installMonetaryPoolBoundary(pool);
  service = explorerService(pool);
  const app = express();
  registerExplorerRoutes(app, async () => pool, (req,res,next) => {
    const id=req.get("Test-Identity");
    if (id !== owner && id !== other) return void res.status(401).json({ error: "Unauthorised" });
    req.user = { id } as any; next();
  });
  server = app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve => server.on("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D",join(directory,"data"),"-m","immediate","-w","stop"], { env: hostEnv, stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});
it("reports record count, highest number and gaps separately", async () => {
  expect(await service.overview()).toMatchObject({ blockCount: 2, highestBlockNumber: 5, numberingGaps: 4,
    monetaryBlockCount: 1, publicExecutionCount: 1 });
});
it("counts genesis and every stored record rather than the last number or the 25-row page", async () => {
  // This pool belongs only to the disposable PostgreSQL cluster created above.
  const added = (await verifiedPosting(() => pool.query(`INSERT INTO blockchain_blocks(id,block_number,content,tx_count,transactions,nxt_reward)
    SELECT md5('count-fixture-' || n::text),n,'synthetic count record',0,'[]'::jsonb,0
    FROM generate_series(0,26) AS n
    WHERE NOT EXISTS(SELECT 1 FROM blockchain_blocks WHERE block_number=n)
    RETURNING id`))).rows.map(row => row.id);
  try {
    expect(await service.overview()).toMatchObject({
      blockCount: 27, highestBlockNumber: 26, numberingGaps: 0,
    });
    const first = await service.blocks({ limit: 25, offset: 0 });
    const second = await service.blocks({ limit: 25, offset: 25 });
    expect(first.total).toBe(27);
    expect(first.items).toHaveLength(25);
    expect(first.items[0].blockNumber).toBe(26);
    expect(second.total).toBe(27);
    expect(second.items).toHaveLength(2);
    expect(second.items.at(-1)?.blockNumber).toBe(0);
    const publicOverview = await (await fetch(base + "/api/explorer/overview")).json();
    const legacyOverview = await (await fetch(base + "/api/blockchain/chain")).json();
    expect(publicOverview).toMatchObject({ blockCount: 27, highestBlockNumber: 26 });
    expect(legacyOverview).toMatchObject({ blockCount: 27, total: 27 });
    expect(legacyOverview.blocks).toHaveLength(25);
  } finally { await verifiedPosting(() => pool.query("DELETE FROM blockchain_blocks WHERE id=ANY($1::text[])", [added])); }
});
it("pages actual blocks without legacy or private financial payloads", async () => {
  const first = await service.blocks({ limit: 1, offset: 0 });
  expect(first.total).toBe(2); expect(first.items[0].blockNumber).toBe(5);
  expect(first.items[0].integrity).toBe("public_linkage_checked");
  const second = await service.blocks({ limit: 1, offset: 1 });
  expect(second.items[0].integrity).toBe("legacy_unverified");
  expect(JSON.stringify([first, second])).not.toContain("PRIVATE");
});
it("links neighbours and resolves numbers, block UUIDs, real hashes and receipt IDs", async () => {
  const d = await service.block("5");
  expect(d.block).toMatchObject({ previousBlockNumber: 0, nextBlockNumber: null });
  expect((await service.block(blockId)).block.id).toBe(blockId);
  expect((await service.block(d.block.hash!)).block.id).toBe(blockId);
  expect((await service.block(receiptId,true)).block.id).toBe(blockId);
  expect((await service.block(d.block.commitment!,true)).block.id).toBe(blockId);
  expect((await service.blocks({limit:25,offset:0},true)).total).toBe(1);
});
it("finds only eligible public contract metadata and execution summaries", async () => {
  expect((await service.executions({limit:25,offset:0})).total).toBe(1);
  expect((await service.contracts({limit:25,offset:0})).total).toBe(1);
  const detail = await service.execution(run);
  expect(detail.execution.integrity).toBe("legacy_unverified");
  expect(JSON.stringify(detail)).not.toContain("PRIVATE");
  expect(detail.execution).not.toHaveProperty("caller_address");
  expect(await service.search("hidden")).toMatchObject({results:[]});
  await expect(service.execution(hiddenRun)).rejects.toThrow();
  await expect(service.contract(hidden)).rejects.toThrow();
});
it("supports public search without accepting private addresses or injected filters", async () => {
  expect((await service.search("#5")).results[0]).toMatchObject({type:"block",id:"5"});
  expect((await service.search(receiptId)).results.some(r=>r.type==="receipt")).toBe(true);
  expect((await service.search("visible")).results[0].type).toBe("contract");
  await expect(service.search("Ψ(52,3,V)")).rejects.toThrow(/owner-only/);
  await expect(service.executions({limit:1,offset:0},"' OR 1=1--")).rejects.toThrow();
});
it("uses read-only snapshots even when someone attempts a mutation", async () => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await expect(verifiedPosting(()=>c.query("DELETE FROM blockchain_blocks"))).rejects.toMatchObject({code:"25006"});
  } finally { await c.query("ROLLBACK"); c.release(); }
  expect((await service.overview()).blockCount).toBe(2);
});
it("does not read another owner's private receipts, even by exact ID", async () => {
  expect((await service.owned(other,receiptId)).receipts).toEqual([]);
  const owned = await service.owned(owner,receiptId);
  expect(owned.receipts[0]).toMatchObject({amountUnits:"90071992547409930001",inclusion:"reconciliation_required"});
  expect(JSON.stringify(owned)).not.toContain("PRIVATE nonce");
  expect(owned.payments).toEqual([]);
});
it("enforces authentication and expected-owner binding on the native HTTP route", async () => {
  const anonymous=await fetch(base+"/api/explorer/owned");
  expect(anonymous.status).toBe(401);
  expect(anonymous.headers.get("cache-control")).toBe("no-store");
  const headers = {"Test-Identity":owner,"X-Monetary-Owner":other};
  expect((await fetch(base+"/api/explorer/owned",{headers})).status).toBe(409);
  const response=await fetch(base+"/api/explorer/owned",{headers:{...headers,"X-Monetary-Owner":owner}});
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect((await response.json()).receipts).toHaveLength(1);
});
it("applies projection and privacy to legacy readers and direct private lookups", async () => {
  for (const path of ["/api/blockchain/chain","/api/blockchain/block/0","/api/explorer/executions","/api/explorer/execution/"+run,"/api/explorer/contracts","/api/app/visible/executions"]) {
    const response=await fetch(base+path);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("PRIVATE");
  }
  expect((await fetch(base+"/api/explorer/execution/"+hiddenRun)).status).toBe(404);
  expect((await fetch(base+"/api/blockchain/mempool")).status).toBe(503);
  expect((await fetch(base+"/api/explorer/blocks?limit=-1")).status).toBe(400);
});
it("never exposes state or wallet values through anonymous, mismatched or other-owner legacy reads", async () => {
  const path=base+"/api/app/visible/state";
  const anonymous=await fetch(path);
  expect(anonymous.status).toBe(401);expect(anonymous.headers.get("cache-control")).toBe("no-store");
  expect(await anonymous.text()).not.toContain("PRIVATE");
  expect((await fetch(path,{headers:{"Test-Identity":owner,"X-Monetary-Owner":other}})).status).toBe(409);
  const denied=await fetch(path,{headers:{"Test-Identity":other,"X-Monetary-Owner":other}});
  expect(denied.status).toBe(404);expect(await denied.text()).not.toContain("PRIVATE");
  const allowed=await fetch(path,{headers:{"Test-Identity":owner,"X-Monetary-Owner":owner}});
  expect(allowed.headers.get("cache-control")).toBe("no-store");
  expect(await allowed.json()).toMatchObject({contract_nxt_balance:"999",state:[{key:"secret",value:"PRIVATE state value"}],truncated:false});
  await expect(service.ownedContractState(owner,"hidden")).rejects.toThrow();
});
it("bounds owner-only legacy state and rejects oversized evidence without partial success", async () => {
  try {
    await verifiedPosting(()=>pool.query("UPDATE contract_state SET value=to_jsonb(repeat('x',8193)) WHERE contract_id=$1",[visible]));
    const response=await fetch(base+"/api/app/visible/state",{headers:{"Test-Identity":owner,"X-Monetary-Owner":owner}});
    expect(response.status).toBe(503);expect(await response.text()).not.toContain("999");
  } finally {
    await verifiedPosting(()=>pool.query("UPDATE contract_state SET value='\"PRIVATE state value\"' WHERE contract_id=$1",[visible]));
  }
  try {
    await verifiedPosting(()=>pool.query(`INSERT INTO contract_state(contract_id,key,value)
      SELECT $1,'bounded-'||n,'null'::jsonb FROM generate_series(1,51) n`,[visible]));
    const result=await service.ownedContractState(owner,"visible");
    expect(result.state).toHaveLength(50);expect(result.truncated).toBe(true);
  } finally {
    await verifiedPosting(()=>pool.query("DELETE FROM contract_state WHERE key LIKE 'bounded-%'"));
  }
});
it("never treats tampering or inconsistent transaction membership as verified", async () => {
  const original=(await pool.query("SELECT content FROM blockchain_blocks WHERE block_number=5")).rows[0].content;
  await verifiedPosting(()=>pool.query("UPDATE blockchain_blocks SET transactions='[]' WHERE block_number=5"));
  expect((await service.block("5")).block.integrity).toBe("reconciliation_required");
  await verifiedPosting(()=>pool.query("UPDATE blockchain_blocks SET transactions=$1,content=$2 WHERE block_number=5",
    [JSON.stringify([receiptId]),original.replace('"version":1','"version":2')]));
  const malformed=(await service.block("5")).block;
  expect(malformed).toMatchObject({integrity:"reconciliation_required",hash:null,receiptId:null});
  await verifiedPosting(()=>pool.query("UPDATE blockchain_blocks SET content=$1 WHERE block_number=5",[original]));
});
it("serves concurrent reads without pool starvation or financial side effects", async () => {
  const before=(await pool.query("SELECT count(*) FROM audit_logs")).rows[0].count;
  await Promise.all(Array.from({length:10},()=>service.blocks({limit:1,offset:0})));
  expect((await pool.query("SELECT count(*) FROM audit_logs")).rows[0].count).toBe(before);
  expect((await service.overview()).blockCount).toBe(2);
});
it("fails closed at the monetary segment capacity instead of certifying or hiding missing matches", async () => {
  const original=(await pool.query("SELECT content FROM blockchain_blocks WHERE block_number=5")).rows[0].content;
  try {
    await verifiedPosting(()=>pool.query(`INSERT INTO blockchain_blocks
      (id,block_number,content,transactions,nxt_reward)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,n,$1,'[]'::jsonb,'0.00000000'
      FROM generate_series(6,10006) n`,[original]));
    expect((await service.block("5")).block.integrity).toBe("reconciliation_required");
    const response=await fetch(base+"/api/explorer/receipts/"+"a".repeat(64));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("PRIVATE");
  } finally {
    await verifiedPosting(()=>pool.query("DELETE FROM blockchain_blocks WHERE block_number>5"));
  }
});
