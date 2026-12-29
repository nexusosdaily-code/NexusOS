import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { contractContentHash, verifyContractSignedRecord } from "@shared/wls-contract-signature";
import { agreementAnchorNm, agreementLinkHash, planAgreementProof, prepareAgreementProof, AGREEMENT_ZERO_HASH } from "@shared/wave-agreement";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { AGREEMENT_ROOT, agreementInputBoundary, registerWaveAgreementRoutes } from "./wave-agreements";
import { createCoordinatorRunner, createCoordinatorStore, type Queryable } from "./coordinator-jobs";
import { AGREEMENT_AGENT, agreementAgentHandler } from "./agreement-agent";

/**
 * Wave Agreements against a real disposable PostgreSQL cluster: registration
 * gate, participant-only access, append-only versions, signature clearing,
 * finalisation, per-participant chain links and the final WLS proof replay.
 */
const SECRET = "integration-agreement-secret-0123";
let directory: string, pool: pg.Pool, server: Server, base: string, started = false;
let runAgent: () => Promise<number>;
const alice = randomUUID(), bob = randomUUID(), carol = randomUUID(), dave = randomUUID(), eve = randomUUID();
const addr = { [alice]: "wnsp://Ψ(10,1,H)/alice", [bob]: "wnsp://Ψ(11,2,V)/bob", [carol]: "wnsp://Ψ(12,3,H)/carol", [eve]: "wnsp://Ψ(14,5,H)/eve" };
const hostEnv = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "wave-agreement-pg-"));
  execFileSync("initdb", ["-D", join(directory,"data"), "-A","trust","--no-locale","-U",userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55474 -c max_connections=16`,"-w","start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55474, user: userInfo().username, database: "postgres", password: "", max: 6 });
  await pool.query(`CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE,content text,
    wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,
    lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,
    tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now())`);
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY, username text NOT NULL, is_active boolean NOT NULL DEFAULT true, spectral_nm numeric);
    CREATE TABLE wallets(id varchar PRIMARY KEY, user_id varchar NOT NULL, address text NOT NULL);
    CREATE TABLE wnsp_registry(id serial PRIMARY KEY, wnsp_uri text UNIQUE NOT NULL, registered_by varchar, is_public boolean DEFAULT true,
      resource_type text, resource_id varchar, is_canonical boolean DEFAULT false, created_at timestamptz DEFAULT now())`);
  await pool.query(readFileSync(new URL("../../../migrations/20261129_wls_contract_signatures.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../../migrations/20261208_wave_agreements.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../../migrations/20261208_coordinator_jobs.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../../migrations/20261208_agent_prompts.sql", import.meta.url), "utf8"));
  const people: [string, string, number][] = [[alice, "alice", 540.25], [bob, "bob", 610.5], [carol, "carol", 455.75], [dave, "dave", 500.5], [eve, "eve", 520.5]];
  for (const [id, name, nm] of people) {
    await pool.query("INSERT INTO users(id,username,spectral_nm) VALUES($1,$2,$3)", [id, name, nm]);
    await pool.query("INSERT INTO wallets(id,user_id,address) VALUES($1,$2,$3)", [randomUUID(), id, `NXT-${name.toUpperCase()}-0001`]);
    // Dave has no registered wave address; Eve's is private (not listed).
    if (id !== dave) await pool.query("INSERT INTO wnsp_registry(wnsp_uri,registered_by,is_public,resource_type,resource_id) VALUES($1,$2,$3,'user',$2)",
      [addr[id], id, id !== eve]);
  }
  installMonetaryPoolBoundary(pool);
  const store = createCoordinatorStore(pool as unknown as Queryable);
  await store.registerAgent(AGREEMENT_AGENT);
  const runner = createCoordinatorRunner(store);
  runner.addWorker({ agentId: AGREEMENT_AGENT.agentId, leaseMs: 30_000, handler: agreementAgentHandler(pool as unknown as Queryable) });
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

const post = (user: string, path: string, body: unknown) => fetch(`${base}${AGREEMENT_ROOT}${path}`, { method: "POST",
  headers: { "content-type": "application/json", origin: base, "x-test-user": user, "x-monetary-owner": user }, body: JSON.stringify(body) });
const get = (user: string, path: string) => fetch(`${base}${AGREEMENT_ROOT}${path}`, { headers: { "x-test-user": user, "x-monetary-owner": user } });
const count = async (table: string) => Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

it("refuses unregistered starters and unregistered or unlisted recipients, creating nothing", async () => {
  expect(await (await get(dave, "/eligibility")).json()).toMatchObject({ registered: false });
  expect(await (await get(alice, "/eligibility")).json()).toMatchObject({ registered: true, waveAddress: addr[alice] });
  const starter = await post(dave, "", { title: "T", content: "Terms", recipients: [addr[alice]] });
  expect(starter.status).toBe(403);
  expect((await starter.json()).code).toBe("WAVE_ADDRESS_REQUIRED");
  for (const recipient of ["wnsp://Ψ(13,4,H)/dave", addr[eve]]) {
    const res = await post(alice, "", { title: "T", content: "Terms", recipients: [addr[bob], recipient] });
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("RECIPIENT_NOT_REGISTERED");
  }
  expect((await post(alice, "", { title: "T", content: "Terms", recipients: [addr[alice]] })).status).toBe(422);
  expect((await post(alice, "", { title: "T", content: "x".repeat(4097), recipients: [addr[bob]] })).status).toBe(400);
  expect((await fetch(`${base}${AGREEMENT_ROOT}`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example",
    "x-test-user": alice, "x-monetary-owner": alice }, body: JSON.stringify({ title: "T", content: "Terms", recipients: [addr[bob]] }) })).status).toBe(403);
  expect(await count("wave_agreements")).toBe(0);
});

it("keeps versions in order, clears signatures on change, finalises on one version and proves it", async () => {
  const v1 = "Shared garden roster\n1. Alice waters on Monday.\n2. Bob weeds on Tuesday.";
  const created = await post(alice, "", { title: "Garden roster", content: v1, recipients: [addr[bob], addr[carol]] });
  expect(created.status).toBe(201);
  const { id } = await created.json();

  // Only participants can read it; others get the same 404 as a missing agreement.
  expect((await get(dave, `/${id}`)).status).toBe(404);
  expect((await get(eve, `/${id}`)).status).toBe(404);
  expect((await get(eve, `/${randomUUID()}`)).status).toBe(404);
  expect((await post(eve, `/${id}/comments`, { version: 1, body: "hi" })).status).toBe(404);
  expect((await (await get(eve, "")).json()).items).toEqual([]);
  const bobList = (await (await get(bob, "")).json()).items;
  expect(bobList).toHaveLength(1);
  expect(bobList[0]).toMatchObject({ newVersion: true, participants: 3, signed: 0 });

  expect((await post(bob, `/${id}/comments`, { version: 1, body: "Can we swap days?" })).status).toBe(201);

  // Alice signs v1, then Bob amends: Alice's signature is cleared.
  const aliceV1 = await (await post(alice, `/${id}/sign`, { version: 1, consent: true })).json();
  expect(aliceV1).toMatchObject({ counted: true, finalised: false });
  expect((await post(alice, `/${id}/sign`, { version: 1, consent: false })).status).toBe(400);
  const v2 = v1.replace("Monday", "Tuesday").replace("Bob weeds on Tuesday", "Bob weeds on Monday");
  const amended = await (await post(bob, `/${id}/amendments`, { baseVersion: 1, content: v2, note: "Swap days" })).json();
  expect(amended).toEqual({ version: 2, signaturesToClear: 1, clearing: "queued" });
  // Clearing is the Agreement Agent's visible job; until it runs the old signature already cannot count.
  const pending = await (await get(alice, `/${id}`)).json();
  expect(pending.signatureClearingPending).toBe(true);
  expect(pending.participants.every((p: any) => p.signature === "unsigned")).toBe(true);
  expect(await runAgent()).toBeGreaterThanOrEqual(2);
  expect((await pool.query("SELECT status FROM coordinator_jobs WHERE job_key=$1", [`agreement:clear:${id}:v2`])).rows[0].status).toBe("finished");
  // A stale base version never overwrites.
  const stale = await post(carol, `/${id}/amendments`, { baseVersion: 1, content: v1 + "\n3. Carol mulches.", note: "" });
  expect(stale.status).toBe(409);
  expect((await stale.json()).code).toBe("VERSION_CHANGED");
  // Signing an older version is refused.
  expect((await post(carol, `/${id}/sign`, { version: 1, consent: true })).status).toBe(409);
  // Versions are append-only in the database itself.
  await expect(pool.query("UPDATE wave_agreement_versions SET content='x' WHERE agreement_id=$1", [id])).rejects.toThrow(/append-only/);
  await expect(pool.query("DELETE FROM wave_agreement_versions WHERE agreement_id=$1", [id])).rejects.toThrow(/append-only/);

  const detail = await (await get(alice, `/${id}`)).json();
  expect(detail.versions.map((v: any) => [v.version, v.kind, v.content])).toEqual([[1, "draft", v1], [2, "amendment", v2]]);
  expect(detail.versions[1]).toMatchObject({ author: "bob", note: "Swap days", contentHash: await contractContentHash(v2), anchorNm: agreementAnchorNm(v2) });
  expect(detail.signatureClearingPending).toBe(false);
  expect(detail.signatureHistory).toEqual([expect.objectContaining({ version: 1, username: "alice", cleared: true, receiptId: aliceV1.receiptId })]);
  expect(detail.participants.every((p: any) => p.signature === "unsigned")).toBe(true);
  expect(detail.comments).toEqual([expect.objectContaining({ author: "bob", version: 1, body: "Can we swap days?" })]);
  expect((await get(alice, `/${id}/proof-bundle`)).status).toBe(409);

  // Everyone signs v2; it becomes final only on the last signature.
  expect(await (await post(alice, `/${id}/sign`, { version: 2, consent: true })).json()).toMatchObject({ counted: true, finalised: false });
  expect(await (await post(bob, `/${id}/sign`, { version: 2, consent: true })).json()).toMatchObject({ finalised: false });
  // A retry of the same signature does not sign twice.
  expect(await (await post(bob, `/${id}/sign`, { version: 2, consent: true })).json()).toMatchObject({ replayed: true });
  expect(await (await post(carol, `/${id}/sign`, { version: 2, consent: true })).json()).toMatchObject({ finalised: true });
  expect(await count("wls_contract_signatures")).toBe(4);
  expect((await post(alice, `/${id}/amendments`, { baseVersion: 2, content: v2 + "!", note: "" })).status).toBe(409);
  expect((await post(alice, `/${id}/sign`, { version: 2, consent: true })).status).toBe(409);

  const final = await (await get(carol, `/${id}`)).json();
  expect(final).toMatchObject({ status: "final", finalVersion: 2 });
  expect(final.myLink).toMatchObject({ position: 1, previousAnchorNm: null, previousLinkHash: AGREEMENT_ZERO_HASH, anchorNm: agreementAnchorNm(v2) });

  // One proof covers the final text, every signature and each chain link, and the Verifier replay reproduces it.
  const bundle = await (await get(bob, `/${id}/proof-bundle`)).json();
  expect(bundle).toMatchObject({ version: 2, text: v2, contentHash: await contractContentHash(v2) });
  expect(bundle.signatures).toHaveLength(3);
  expect(new Set(bundle.signatures.map((s: any) => s.signerKeyId)).size).toBe(3);
  for (const s of bundle.signatures) expect(s.contentHash).toBe(bundle.contentHash);
  const proofText = JSON.stringify(bundle);
  for (const leak of [alice, bob, carol, "alice", addr[alice]]) expect(proofText).not.toContain(leak);
  const plan = await prepareAgreementProof(bundle);
  if (!plan.ok) throw new Error(plan.reason);
  const replay = executePortableBuild(plan.program, "WLS-CORE-TEXT/1");
  const result = JSON.parse(replay.result.output.at(-1)!);
  expect(result).toMatchObject({ kind: "wave-agreement-final", agreementId: id, version: 2, participants: 3,
    allSignedFinal: true, allLinkedByAnchor: true, anchorMatches: true, contentSha256: bundle.contentHash });
  // A tampered bundle is refused. v1 and v2 hold the same characters in a different
  // order, so they share an anchor: only the fingerprint check tells them apart.
  expect(agreementAnchorNm(v1)).toBe(agreementAnchorNm(v2));
  expect((await prepareAgreementProof({ ...bundle, text: v1 })).ok).toBe(false);
  expect((await prepareAgreementProof({ ...bundle, text: v2 + " " })).ok).toBe(false);
  expect(planAgreementProof({ ...bundle, signatures: bundle.signatures.map((s: any, i: number) => i ? s : { ...s, contentHash: "f".repeat(64) }) }).ok).toBe(false);
  // Each signature record verifies with ML-DSA-65 and names the final fingerprint.
  for (const row of (await pool.query("SELECT signed_record FROM wls_contract_signatures WHERE content_hash=$1", [bundle.contentHash])).rows)
    await verifyContractSignedRecord(row.signed_record);
}, 180_000);

it("links a second final agreement into each participant's own chain by the previous anchor", async () => {
  const text = "Second agreement: shared tools are returned by Sunday.";
  const { id } = await (await post(bob, "", { title: "Tools", content: text, recipients: [addr[alice]] })).json();
  await post(bob, `/${id}/sign`, { version: 1, consent: true });
  expect(await (await post(alice, `/${id}/sign`, { version: 1, consent: true })).json()).toMatchObject({ finalised: true });
  const { links } = await (await get(alice, "/chain")).json();
  expect(links.map((l: any) => l.position)).toEqual([2, 1]);
  const [second, first] = links;
  expect(second.previousAnchorNm).toBe(first.anchorNm);
  expect(second.previousLinkHash).toBe(first.linkHash);
  expect(second.linkHash).toBe(await agreementLinkHash({ agreementId: id, version: 1, contentHash: second.contentHash, anchorNm: second.anchorNm,
    signerKeyId: second.signerKeyId, position: 2, previousAnchorNm: first.anchorNm, previousLinkHash: first.linkHash }));
  const bundle = await (await get(alice, `/${id}/proof-bundle`)).json();
  expect((await prepareAgreementProof(bundle)).ok).toBe(true);
  // Carol was not part of this agreement; her chain is unchanged.
  expect((await (await get(carol, "/chain")).json()).links).toHaveLength(1);
}, 120_000);
