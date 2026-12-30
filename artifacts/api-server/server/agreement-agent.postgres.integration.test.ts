import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { AGREEMENT_ROOT, agreementInputBoundary, registerWaveAgreementRoutes } from "./wave-agreements";
import { AGENT_PROMPT_ROOT, registerAgentPromptRoutes } from "./agent-prompts";
import { createCoordinatorRunner, createCoordinatorStore, type CoordinatorJob, type Queryable } from "./coordinator-jobs";
import { AGREEMENT_AGENT, AGREEMENT_MAX_REMINDERS, agreementAgentHandler } from "./agreement-agent";

/**
 * Agreement Agent against a real disposable PostgreSQL cluster: version
 * notices, merged and limited reminders, visible signature clearing, the
 * person's own prompts, and that the agent never signs for anyone or copies
 * private content into jobs or prompts.
 */
const SECRET = "integration-agreement-agent-secret";
let directory: string, pool: pg.Pool, server: Server, base: string, started = false;
let runAgent: () => Promise<number>;
let handler: ReturnType<typeof agreementAgentHandler>;
const alice = randomUUID(), bob = randomUUID(), carol = randomUUID(), eve = randomUUID();
const addr = { [alice]: "wnsp://Ψ(10,1,H)/alice", [bob]: "wnsp://Ψ(11,2,V)/bob", [carol]: "wnsp://Ψ(12,3,H)/carol", [eve]: "wnsp://Ψ(14,5,H)/eve" };
const hostEnv = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const TITLE = "Secret orchard pact";
const V1 = "Private terms: Alice prunes the plum trees in June.";
const V2 = "Private terms: Bob prunes the plum trees in July.";

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "agreement-agent-pg-"));
  execFileSync("initdb", ["-D", join(directory,"data"), "-A","trust","--no-locale","-U",userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55476 -c max_connections=16`,"-w","start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55476, user: userInfo().username, database: "postgres", password: "", max: 6 });
  await pool.query(`CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE,content text,
    wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,
    lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,
    tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now())`);
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY, username text NOT NULL, is_active boolean NOT NULL DEFAULT true, spectral_nm numeric);
    CREATE TABLE wallets(id varchar PRIMARY KEY, user_id varchar NOT NULL, address text NOT NULL);
    CREATE TABLE wnsp_registry(id serial PRIMARY KEY, wnsp_uri text UNIQUE NOT NULL, registered_by varchar, is_public boolean DEFAULT true,
      resource_type text, resource_id varchar, is_canonical boolean DEFAULT false, created_at timestamptz DEFAULT now())`);
  for (const file of ["20261129_wls_contract_signatures", "20261208_wave_agreements", "20261208_coordinator_jobs", "20261208_agent_prompts"])
    await pool.query(readFileSync(new URL(`../../../migrations/${file}.sql`, import.meta.url), "utf8"));
  const people: [string, string, number][] = [[alice, "alice", 540.25], [bob, "bob", 610.5], [carol, "carol", 455.75], [eve, "eve", 520.5]];
  for (const [id, name, nm] of people) {
    await pool.query("INSERT INTO users(id,username,spectral_nm) VALUES($1,$2,$3)", [id, name, nm]);
    await pool.query("INSERT INTO wallets(id,user_id,address) VALUES($1,$2,$3)", [randomUUID(), id, `NXT-${name.toUpperCase()}-0001`]);
    await pool.query("INSERT INTO wnsp_registry(wnsp_uri,registered_by,is_public,resource_type,resource_id) VALUES($1,$2,true,'user',$2)", [addr[id], id]);
  }
  installMonetaryPoolBoundary(pool);
  const store = createCoordinatorStore(pool as unknown as Queryable);
  await store.registerAgent(AGREEMENT_AGENT);
  const runner = createCoordinatorRunner(store);
  handler = agreementAgentHandler(pool as unknown as Queryable);
  runner.addWorker({ agentId: AGREEMENT_AGENT.agentId, leaseMs: 30_000, handler });
  runAgent = () => runner.drain(AGREEMENT_AGENT.agentId);
  const app = express();
  app.use(AGREEMENT_ROOT, ...agreementInputBoundary);
  const authenticate: express.RequestHandler = (req, res, next) => {
    const id = req.get("x-test-user");
    if (!id) { res.status(401).json({ error: "Sign in required" }); return; }
    (req as any).user = { id };
    next();
  };
  registerWaveAgreementRoutes(app, async () => pool, authenticate, {
    loadSigner: async id => { const r = (await pool.query("SELECT id,spectral_nm FROM users WHERE id=$1", [id])).rows[0];
      return r ? { id: r.id, spectralNm: Number(r.spectral_nm) } : null; },
    contractOptions: { secret: () => SECRET },
  });
  registerAgentPromptRoutes(app, async () => pool, authenticate);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
}, 60_000);

afterAll(async () => {
  await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
  await pool?.end().catch(() => {});
  if (started) execFileSync("pg_ctl", ["-D", join(directory,"data"), "-m","immediate","stop"], { env: hostEnv, stdio: "pipe" });
  rmSync(directory, { recursive: true, force: true });
});

const post = (user: string, path: string, body: unknown, root = AGREEMENT_ROOT, origin = base) => fetch(`${base}${root}${path}`, { method: "POST",
  headers: { "content-type": "application/json", origin, "x-test-user": user, "x-monetary-owner": user }, body: JSON.stringify(body) });
const get = (user: string, path: string, root = AGREEMENT_ROOT) => fetch(`${base}${root}${path}`, { headers: { "x-test-user": user, "x-monetary-owner": user } });
const prompts = async (user: string) => (await (await get(user, "", AGENT_PROMPT_ROOT)).json()).prompts as any[];
const promptRow = async (user: string, id: string) => (await pool.query(
  "SELECT prompt_code, version, reminders, merged_events, dismissed_at, resolved_at FROM agent_prompts WHERE user_id=$1 AND subject_ref=$2", [user, id])).rows[0];
const readyReminders = (id: string) => pool.query("UPDATE coordinator_jobs SET run_after=now() WHERE job_key LIKE $1 AND status='waiting'", [`agreement:remind:${id}:%`]);
const reminderJob = (id: string, version: number, round: number): CoordinatorJob => ({
  id: randomUUID(), jobKey: `test:${randomUUID()}`, kind: "agreement_signature_reminder", targetChannel: AGREEMENT_AGENT.psiChannel,
  priority: 6, status: "running", attempts: 1, maxAttempts: 1, refs: { agreementRef: id, version, round },
} as unknown as CoordinatorJob);

let id: string;

it("tells every participant about a new agreement, with references only", async () => {
  const created = await post(alice, "", { title: TITLE, content: V1, recipients: [addr[bob], addr[carol]] });
  expect(created.status).toBe(201);
  id = (await created.json()).id;
  expect(await runAgent()).toBe(1);
  expect(await promptRow(alice, id)).toMatchObject({ prompt_code: "sign_pending", version: 1, reminders: 0 });
  expect(await promptRow(bob, id)).toMatchObject({ prompt_code: "review_new_version", version: 1 });
  expect(await prompts(carol)).toEqual([expect.objectContaining({ agreementId: id, version: 1, code: "review_new_version", reminders: 0,
    maxReminders: AGREEMENT_MAX_REMINDERS })]);
  // Prompts are the person's own: someone outside the agreement sees nothing.
  expect(await prompts(eve)).toEqual([]);
  // Opening the agreement turns "review" into "sign": review is done, signing is the person's own step.
  await get(bob, `/${id}`);
  expect((await promptRow(bob, id)).prompt_code).toBe("sign_pending");
});

it("reminds at most twice per version, no sooner than a day apart, and skips dismissed prompts", async () => {
  await readyReminders(id);
  expect(await runAgent()).toBe(1);
  for (const user of [alice, bob, carol]) expect((await promptRow(user, id)).reminders).toBe(1);
  // The next round was planned a day later; running it early changes nothing (merged, rate-limited).
  await handler(reminderJob(id, 1, 2));
  for (const user of [alice, bob, carol]) expect((await promptRow(user, id)).reminders).toBe(1);
  // Carol stops reminders for this version; another account cannot dismiss hers.
  const carolPrompt = (await prompts(carol))[0];
  expect((await post(bob, `/${carolPrompt.id}/dismiss`, {}, AGENT_PROMPT_ROOT)).status).toBe(404);
  expect((await post(carol, `/${carolPrompt.id}/dismiss`, {}, AGENT_PROMPT_ROOT, "https://evil.example")).status).toBe(403);
  expect((await post(carol, `/${carolPrompt.id}/dismiss`, {}, AGENT_PROMPT_ROOT)).status).toBe(200);
  expect(await prompts(carol)).toEqual([]);
  await pool.query("UPDATE agent_prompts SET last_reminded_at = now() - interval '25 hours' WHERE subject_ref=$1", [id]);
  await readyReminders(id);
  expect(await runAgent()).toBe(1);
  expect((await promptRow(alice, id)).reminders).toBe(2);
  expect((await promptRow(bob, id)).reminders).toBe(2);
  expect((await promptRow(carol, id)).reminders).toBe(1);
  // The limit holds even if a reminder ran again; no third round is ever queued.
  await pool.query("UPDATE agent_prompts SET last_reminded_at = now() - interval '25 hours' WHERE subject_ref=$1", [id]);
  await handler(reminderJob(id, 1, 2));
  expect((await promptRow(alice, id)).reminders).toBe(2);
  expect(Number((await pool.query("SELECT count(*) FROM coordinator_jobs WHERE job_key LIKE $1", [`agreement:remind:${id}:%`])).rows[0].count))
    .toBe(AGREEMENT_MAX_REMINDERS);
  await expect(handler(reminderJob(id, 1, 3))).rejects.toThrow();
});

it("clears signatures on a text change through a visible job and prompts people again, without signing for anyone", async () => {
  expect(await (await post(alice, `/${id}/sign`, { version: 1, consent: true })).json()).toMatchObject({ counted: true, finalised: false });
  expect((await promptRow(alice, id)).resolved_at).not.toBeNull();
  expect(await prompts(alice)).toEqual([]);
  const amended = await (await post(bob, `/${id}/amendments`, { baseVersion: 1, content: V2, note: "Swap months" })).json();
  expect(amended).toEqual({ version: 2, signaturesToClear: 1, clearing: "queued" });
  const before = await pool.query("SELECT kind,status FROM coordinator_jobs WHERE job_key=$1", [`agreement:clear:${id}:v2`]);
  expect(before.rows[0]).toEqual({ kind: "agreement_clear_signatures", status: "waiting" });
  await runAgent();
  const job = (await pool.query("SELECT status,outcome FROM coordinator_jobs WHERE job_key=$1", [`agreement:clear:${id}:v2`])).rows[0];
  expect(job).toEqual({ status: "finished", outcome: { cleared: 1, prompted: 1 } });
  expect(Number((await pool.query("SELECT count(*) FROM wave_agreement_signatures WHERE agreement_id=$1 AND cleared_at IS NULL", [id])).rows[0].count)).toBe(0);
  // Alice is told her signature no longer counts; Carol's dismissal was for v1 only, so v2 prompts her again with a fresh reminder budget.
  expect(await prompts(alice)).toEqual([expect.objectContaining({ code: "signatures_cleared", version: 2, reminders: 0 })]);
  expect(await promptRow(carol, id)).toMatchObject({ prompt_code: "review_new_version", version: 2, reminders: 0, dismissed_at: null });
  expect((await promptRow(carol, id)).merged_events).toBeGreaterThan(1);
  // Old-version reminders are stale and change nothing.
  await pool.query("UPDATE agent_prompts SET last_reminded_at = NULL WHERE subject_ref=$1", [id]);
  expect(await handler(reminderJob(id, 1, 2))).toEqual({ kind: "finished", outcome: { stale: true, reminded: 0 } });
  // The agent never signed: only Alice's own (now cleared) signature exists, and nothing is final.
  const sigs = (await pool.query("SELECT user_id FROM wave_agreement_signatures WHERE agreement_id=$1", [id])).rows;
  expect(sigs.map(r => r.user_id)).toEqual([alice]);
  expect((await pool.query("SELECT status FROM wave_agreements WHERE id=$1", [id])).rows[0].status).toBe("drafting");
  expect(await count("wls_contract_signatures")).toBe(1);
});

it("resolves everyone's prompts once the people themselves sign, and keeps private content out of jobs and prompts", async () => {
  for (const user of [alice, bob, carol]) await post(user, `/${id}/sign`, { version: 2, consent: true });
  expect((await pool.query("SELECT status FROM wave_agreements WHERE id=$1", [id])).rows[0].status).toBe("final");
  for (const user of [alice, bob, carol]) expect(await prompts(user)).toEqual([]);
  await readyReminders(id);
  await runAgent();
  const jobs = JSON.stringify((await pool.query("SELECT job_key,kind,refs,outcome,error_code,person_prompt FROM coordinator_jobs")).rows);
  const promptRows = JSON.stringify((await pool.query("SELECT subject_ref,prompt_code,version,reminders FROM agent_prompts")).rows);
  const apiView = JSON.stringify([await prompts(alice), await prompts(bob)]);
  for (const leak of [TITLE, V1, V2, "plum", "Swap months", "alice", "bob", "carol", addr[alice], addr[bob], alice, bob, carol])
    for (const text of [jobs, promptRows, apiView]) expect(text).not.toContain(leak);
  // No job ever parked waiting on a person: prompts reach people directly.
  expect(Number((await pool.query("SELECT count(*) FROM coordinator_jobs WHERE status='awaiting_person'")).rows[0].count)).toBe(0);
});

const count = async (table: string) => Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
