import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import type { PortablePins } from "@shared/wls-portable-proof";
import { checkContractBlockLink, contractContentHash, verifyAnyPortableProof, verifyContractEvidence } from "@shared/wls-contract-signature";
import { compareObservation } from "@shared/receipt-observation";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { portableKeyId, sealPortableProof } from "./wls-portable-issuer";
import { contractInputBoundary, registerContractSignatureRoutes } from "./wls-contract-signatures";

const SECRET = "integration-contract-secret-0123";
let directory: string, pool: pg.Pool, server: Server, base: string, started = false, secret: string | null = SECRET;
const alice = randomUUID(), bob = randomUUID();
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
const keyId = portableKeyId(spki);
const pins: PortablePins = { [keyId]: { spki, kind: "pilot", notBefore: "2026-01-01T00:00:00.000Z" } };
const issuer = { keyId, pin: pins[keyId], seal: (p: any) => sealPortableProof(p, privateKey) } as any;
const hostEnv = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "contract-sig-pg-"));
  execFileSync("initdb", ["-D", join(directory,"data"), "-A","trust","--no-locale","-U",userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55461 -c max_connections=12`,"-w","start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55461, user: userInfo().username, database: "postgres", password: "", max: 4 });
  await pool.query(`CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE,content text,
    wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,
    lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,
    tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now())`);
  await pool.query(readFileSync(new URL("../../../migrations/20261129_wls_contract_signatures.sql", import.meta.url), "utf8"));
  await pool.query(`INSERT INTO blockchain_blocks(id,block_number,content,psi_channel,nxt_reward,tx_count,transactions)
    VALUES($1,3,'unrelated block','Ψ(1,1,H)',0,0,'[]')`, [randomUUID()]);
  installMonetaryPoolBoundary(pool);
  const app = express();
  app.use("/api/wls/contract-signatures", ...contractInputBoundary);
  const authenticate: express.RequestHandler = (req, res, next) => {
    const id = req.get("x-test-user");
    if (!id) { res.status(401).json({ error: "Sign in required" }); return; }
    (req as any).user = { id, username: id === alice ? "alice-private-name" : "bob", email: "private@example.com" };
    next();
  };
  registerContractSignatureRoutes(app, async () => pool, authenticate,
    async id => ({ id, spectralNm: id === alice ? 540.25 : 610.5 }), () => issuer, { secret: () => secret });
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

const sign = (user: string, body: unknown) => fetch(`${base}/api/wls/contract-signatures/sign`, { method: "POST",
  headers: { "content-type": "application/json", origin: base, "x-test-user": user, "x-monetary-owner": user }, body: JSON.stringify(body) });
const get = (user: string, path: string) => fetch(`${base}${path}`, { headers: { "x-test-user": user, "x-monetary-owner": user } });
const count = async () => Number((await pool.query("SELECT count(*) FROM wls_contract_signatures")).rows[0].count);

it("refuses with 503 and writes nothing when the lattice secret is missing", async () => {
  secret = null;
  try {
    const res = await sign(alice, { requestId: randomUUID(), content: "Terms", consent: true });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("LATTICE_SECRET_REQUIRED");
    expect(await count()).toBe(0);
    expect(Number((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count)).toBe(1);
  } finally { secret = SECRET; }
});

it("rejects unauthenticated, cross-origin and unconsented requests", async () => {
  const body = { requestId: randomUUID(), content: "Terms", consent: true };
  expect((await fetch(`${base}/api/wls/contract-signatures/sign`, { method: "POST",
    headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) })).status).toBe(401);
  expect((await fetch(`${base}/api/wls/contract-signatures/sign`, { method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "x-test-user": alice, "x-monetary-owner": alice },
    body: JSON.stringify(body) })).status).toBe(403);
  expect((await sign(alice, { ...body, consent: false })).status).toBe(400);
  expect(await count()).toBe(0);
});

it("signs, replays idempotently, exports owner-only evidence and verifies offline", async () => {
  const content = "Agreement between parties.\nClause 1: confidential.";
  const requestId = randomUUID();
  const res = await sign(alice, { requestId, content, consent: true });
  expect(res.status).toBe(200);
  const signed = await res.json();
  expect(signed).toMatchObject({ replayed: false, contentHash: await contractContentHash(content), custody: "operator_custodial" });
  // Text is never stored.
  expect(JSON.stringify((await pool.query("SELECT * FROM wls_contract_signatures")).rows)).not.toContain("confidential");

  const again = await (await sign(alice, { requestId, content, consent: true })).json();
  expect(again).toMatchObject({ receiptId: signed.receiptId, replayed: true });
  expect((await sign(alice, { requestId, content: "changed", consent: true })).status).toBe(409);
  expect(await count()).toBe(1);

  // Another account cannot read or export it; same response as a missing receipt.
  for (const file of ["portable-proof", "block-link"]) {
    expect((await get(bob, `/api/wls/contract-signatures/${signed.receiptId}/${file}`)).status).toBe(404);
    expect((await get(bob, `/api/wls/contract-signatures/${randomUUID()}/${file}`)).status).toBe(404);
  }
  expect((await (await get(bob, "/api/wls/contract-signatures/mine")).json()).items).toEqual([]);
  expect((await (await get(alice, "/api/wls/contract-signatures/mine")).json()).items).toHaveLength(1);

  const { proof } = await (await get(alice, `/api/wls/contract-signatures/${signed.receiptId}/portable-proof`)).json();
  const { link } = await (await get(alice, `/api/wls/contract-signatures/${signed.receiptId}/block-link`)).json();
  expect(proof).not.toContain("confidential");
  const view = await verifyAnyPortableProof(proof, pins, Date.now() + 60_000);
  if (view.kind !== "contract") throw new Error("expected a contract proof");
  expect(view.contractSigned.signerKeyId).toBe(signed.signerKeyId);
  await expect(checkContractBlockLink(link, view.contractClaim, { record: view.contractRecord, signed: view.contractSigned }))
    .resolves.toMatchObject({ number: signed.blockNumber, hash: signed.blockHash });

  // A second account signing the same text gets a different signer key.
  const bobSigned = await (await sign(bob, { requestId: randomUUID(), content, consent: true })).json();
  expect(bobSigned.signerKeyId).not.toBe(signed.signerKeyId);
  expect(bobSigned.contentHash).toBe(signed.contentHash);

  // Explorer: address-only, verifiable, and comparable with the owner's proof.
  const listing = await (await fetch(`${base}/api/explorer/contract-signatures`)).json();
  expect(listing.kind).toBe("wls_contract");
  expect(listing.records).toHaveLength(2);
  const text = JSON.stringify(listing);
  for (const leak of [alice, bob, "alice-private-name", "private@example.com", "confidential", view.contractSigned.publicKey, signed.signerKeyId])
    expect(text).not.toContain(leak);
  const record = listing.records.find((r: any) => r.record.receiptId === signed.receiptId);
  await verifyContractEvidence(record);
  expect((await compareObservation(proof, JSON.stringify(record))).status).toBe("matched");
  expect((await compareObservation(link, JSON.stringify(record))).status).toBe("matched");
}, 60_000);
