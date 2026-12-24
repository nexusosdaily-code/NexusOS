import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import express from "express";
import pg from "pg";
import { compileWlsCore } from "@shared/wls-core-runtime";
import { WLS_BUILD_SAMPLE } from "@shared/wls-build-contract";
import { plainCheckReason, plainPrompt, proofJobKey } from "@shared/coordinator-proof-integrity";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { buildInputBoundary, registerWlsBuildRoutes, type BuildEvents } from "./wls-build-routes";
import { WlsBuildRecords } from "./wls-build-records";
import { fixturePortableIssuer } from "../../../tests/wls-portable-test-issuer";
import {
  auditChainReceipts, checkLedgerHistories, createProofIntegrityAgents, ProofProgramHandoff,
  type ProofIntegrityAgents,
} from "./coordinator-proof-integrity-agents";
import type { Queryable } from "./coordinator-jobs";

// Disposable, socket-only PostgreSQL; never the application database.
const PORT = 55471;
let directory: string, started = false, pool: pg.Pool, server: Server, base: string;
let agents: ProofIntegrityAgents;
let pending: Promise<unknown>[] = [];
const owner = randomUUID();
const issuer = fixturePortableIssuer(new Date(Date.now() - 60_000).toISOString());
const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const program = JSON.stringify({ profile: "WLS-CORE/1", instructions: compileWlsCore(WLS_BUILD_SAMPLE).code });
const programDigest = createHash("sha256").update(program).digest("hex");

const request = (url: string, body?: unknown) => fetch(base + url, {
  method: body === undefined ? "GET" : "POST",
  headers: { "X-Fixture-User": owner, "X-WLS-Build-Owner": owner,
    ...(body === undefined ? {} : { Origin: base, "Content-Type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const launchBuild = async (requestId = randomUUID()) => {
  const res = await request("/api/wls/builds/launch", { requestId, profile: "WLS-CORE/1", source: WLS_BUILD_SAMPLE, programDigest, consent: true });
  expect(res.status).toBe(200);
  return (await res.json()).receipt.id as string;
};
const settle = async () => { while (pending.length) { const p = pending; pending = []; await Promise.all(p); } };
const jobByKey = async (key: string) => (await agents.store.listJobsByKeys([key]))[0];
/** Everything a check could touch: build receipts, blocks and chain receipts. */
const records = async () => JSON.stringify((await pool.query(`SELECT
  (SELECT coalesce(json_agg(r ORDER BY r.id),'[]') FROM wls_build_receipts r) AS receipts,
  (SELECT coalesce(json_agg(b ORDER BY b.block_number),'[]') FROM blockchain_blocks b) AS blocks,
  (SELECT coalesce(json_agg(a ORDER BY a.id),'[]') FROM audit_logs a) AS audit`)).rows[0]);

async function newAgents(handoff = new ProofProgramHandoff()) {
  return createProofIntegrityAgents({
    db: pool as unknown as Queryable, handoff,
    headBlock: async () => Number((await pool.query("SELECT COALESCE(max(block_number),-1)::int AS n FROM blockchain_blocks")).rows[0].n),
    stage0Fingerprint: () => null,
    deps: {
      proofs: async () => new WlsBuildRecords(pool),
      proofNotBefore: () => issuer.pin.notBefore,
      ledger: () => checkLedgerHistories(pool),
      receipts: () => auditChainReceipts(pool),
      stage0: async () => ({ sourceCatalogDrift: false, routeCensusDrift: false }),
    },
  });
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "coord-proof-"));
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "pg.log"),
    "-o", `-h '' -k ${directory} -p ${PORT} -c max_connections=20`, "-w", "start"], { env, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: PORT, user: userInfo().username, database: "postgres", password: "", max: 8 });
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY,is_active boolean NOT NULL);
    CREATE TABLE audit_logs(id varchar,user_id varchar,action text,resource_id varchar,details jsonb,status text,created_at timestamp);
    CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE,content text,
      wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation char(1),band text,
      energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),
      miner_address text,tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now());`);
  await pool.query(readFileSync("migrations/20261120_wls_build_receipts.sql", "utf8"));
  await pool.query(readFileSync("migrations/20261120_wls_build_assets.sql", "utf8"));
  await pool.query(readFileSync("migrations/20261208_coordinator_jobs.sql", "utf8"));
  await pool.query("INSERT INTO users VALUES($1,true)", [owner]);
  installMonetaryPoolBoundary(pool);
  const app = express();
  app.use("/api/wls/builds", ...buildInputBoundary);
  app.use((req, res, next) => {
    if (req.get("X-Fixture-User") !== owner) { res.sendStatus(401); return; }
    req.user = { id: owner } as Express.User; next();
  });
  // The same fire-and-forget hooks as production; the test awaits them before asserting.
  const events: BuildEvents = {
    buildLaunched: (id, p) => { pending.push(agents.onBuildLaunched(id, p)); },
    buildIncluded: id => { pending.push(agents.onBuildIncluded(id)); },
    proofDownloaded: (part, id) => { pending.push(agents.onProofDownloaded(part, id)); },
    proofChecks: async ids => new Map((await agents.store.listJobsByKeys(ids.map(id => proofJobKey("build", id))))
      .map(j => [String(j.refs.buildRef), j])),
  };
  registerWlsBuildRoutes(app, async () => pool, (_req, _res, next) => next(), undefined, () => issuer, events);
  await new Promise<void>(done => { server = app.listen(0, "127.0.0.1", () => done()); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise(done => server?.close(done));
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  await pool.query("DELETE FROM coordinator_jobs; DELETE FROM coordinator_agents;");
  agents = await newAgents();
});

describe("proof agent", () => {
  it("pre-checks a finished build, prompts the owner, and finishes when the owner downloads", async () => {
    const before = await records();
    const id = await launchBuild();
    await settle();
    const job = await jobByKey(proofJobKey("build", id));
    expect(job).toMatchObject({ status: "awaiting_person", personPrompt: "download_checked_proof", errorCode: null });
    expect(plainPrompt(job.personPrompt)).toMatch(/download/i);
    expect(job.refs).toEqual({ buildRef: id });
    // Only the launch itself wrote anything; the check wrote no record.
    const afterLaunch = await records();
    expect(afterLaunch).not.toBe(before);
    expect(agents.handoff.size).toBe(0);

    // The owner's build list shows the pre-check.
    const list = await (await request("/api/explorer/owned-builds")).json();
    expect(list.receipts.find((r: { id: string }) => r.id === id).proofCheck).toMatchObject({ status: "awaiting_person", prompt: "download_checked_proof" });

    // The download is the owner's own action, signed by the export route — not the agent.
    const res = await request(`/api/wls/builds/${id}/portable-proof`, { program, consent: true });
    expect(res.status).toBe(200);
    await settle();
    const done = await jobByKey(proofJobKey("build", id));
    expect(done).toMatchObject({ status: "finished", outcome: { checked: true, personActed: true } });
    expect(await records()).toBe(afterLaunch);
  });

  it("finishes when the owner downloads after the agent's original deadline has passed", async () => {
    const id = await launchBuild();
    await settle();
    const key = proofJobKey("build", id);
    const waiting = await jobByKey(key);
    expect(waiting).toMatchObject({ status: "awaiting_person", deadlineAt: null });
    // Simulate a deadline left over from enqueue that has since expired (owner returns late).
    await pool.query("UPDATE coordinator_jobs SET deadline_at = now() - interval '1 hour' WHERE id=$1", [waiting.id]);
    await agents.store.sweep();
    expect(await jobByKey(key)).toMatchObject({ status: "awaiting_person" });
    const res = await request(`/api/wls/builds/${id}/portable-proof`, { program, consent: true });
    expect(res.status).toBe(200);
    await settle();
    await agents.store.sweep();
    expect(await jobByKey(key)).toMatchObject({ status: "finished", errorCode: null, deadlineAt: null });
  });

  it("merges duplicate events and a retried launch into one job", async () => {
    const requestId = randomUUID();
    const id = await launchBuild(requestId);
    expect(await launchBuild(requestId)).toBe(id); // a retried launch does not record a new build
    await agents.onBuildLaunched(id, program);
    await settle();
    const rows = (await pool.query("SELECT count(*)::int AS n FROM coordinator_jobs WHERE job_key=$1", [proofJobKey("build", id)])).rows[0].n;
    expect(rows).toBe(1);
  });

  it("reports a plain reason and changes nothing when the program was not retained", async () => {
    const id = await launchBuild();
    await settle();
    // Simulate a restart: the old job is gone from memory and the new process holds no program.
    await pool.query("DELETE FROM coordinator_jobs");
    agents = await newAgents();
    const before = await records();
    await agents.store.enqueue({ jobKey: proofJobKey("build", id), kind: "proof_build_precheck", targetChannel: "Ψ(125,20,H)", refs: { buildRef: id } });
    await agents.runner.drain("proof_agent");
    const job = await jobByKey(proofJobKey("build", id));
    expect(job).toMatchObject({ status: "failed", errorCode: "program_not_retained", attempts: 1 });
    expect(plainCheckReason(job.errorCode)).toMatch(/no longer held/);
    expect(await records()).toBe(before);
  });

  it("fails a mismatched program without changing records", async () => {
    const id = await launchBuild();
    await settle();
    await pool.query("DELETE FROM coordinator_jobs");
    const before = await records();
    await agents.onBuildLaunched(id, JSON.stringify({ profile: "WLS-CORE/1", instructions: [] }));
    expect(await jobByKey(proofJobKey("build", id))).toMatchObject({ status: "failed", errorCode: "program_digest_mismatch" });
    expect(await records()).toBe(before);
  });
});

describe("integrity agent", () => {
  it("checks the block link and ledger histories after inclusion, merging repeated events", async () => {
    const id = await launchBuild();
    await settle();
    const res = await request(`/api/wls/builds/${id}/include`, { consent: true });
    expect(res.status).toBe(200);
    await settle();
    const head = (await pool.query("SELECT max(block_number)::int AS n FROM blockchain_blocks")).rows[0].n;
    expect(await jobByKey(proofJobKey("block_link", id))).toMatchObject({ status: "awaiting_person", personPrompt: "download_checked_block_link" });
    expect(await jobByKey(`integrity:ledger:${head}`)).toMatchObject({ status: "finished", outcome: { passed: true, buildBlocks: 1, monetaryBlocks: 0, fileBlocks: 0 } });
    expect(await jobByKey(`integrity:receipts:${head}`)).toMatchObject({ status: "finished", outcome: { passed: true, externalFunding: 0, verifiedLightning: 0 } });
    const before = await records();
    await agents.onBuildIncluded(id);
    await agents.onStartup();
    expect((await pool.query("SELECT count(*)::int AS n FROM coordinator_jobs")).rows[0].n).toBe(4);
    expect(await records()).toBe(before);
  });

  it("flags a broken build history for review without repairing it", async () => {
    const id = await launchBuild();
    await settle();
    await request(`/api/wls/builds/${id}/include`, { consent: true });
    await settle();
    // Tamper with the committed block, then add an unrelated block so a new check is due.
    const raw = new pg.Pool({ host: directory, port: PORT, user: userInfo().username, database: "postgres", password: "", max: 1 });
    let n: number;
    try {
      const tampered = await raw.query(`UPDATE blockchain_blocks SET content=replace(content,'"commitment":"','"commitment":"0') WHERE content LIKE 'NEXUS_WLS_BUILD%'`);
      expect(tampered.rowCount).toBeGreaterThan(0);
      n = (await raw.query("SELECT max(block_number)::int AS n FROM blockchain_blocks")).rows[0].n + 1;
      await raw.query("INSERT INTO blockchain_blocks(id,block_number,content) VALUES($1,$2,'unrelated')", [randomUUID(), n]);
    } finally { await raw.end(); }
    const before = await records();
    await agents.onStartup();
    expect(await jobByKey(`integrity:ledger:${n}`)).toMatchObject({ status: "failed", errorCode: "build_chain_needs_review" });
    expect(plainCheckReason("build_chain_needs_review")).toMatch(/needs a person's review/);
    expect(await records()).toBe(before);
  });
});
