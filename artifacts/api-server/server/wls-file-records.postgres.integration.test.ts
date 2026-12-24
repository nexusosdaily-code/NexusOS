import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { WlsFileRecords, WLS_RECORD_PREFIX } from "./wls-file-records";
import { registerWlsFileRoutes } from "./wls-file-routes";
import { OfflineWlsFileRelayPolicy, WLS_RELAY_LIMITS } from "./wls-file-relay-policy";
import { resolveWlsFileRecipient } from "./wls-file-recipient";
import { waveRecipientDirectory } from "./wave-recipient-directory";
import { publicBlock } from "./explorer";
import { WLS_FILE_SOURCE, type WlsFileSelection } from "@shared/wls-file-execution";
import { installMonetaryPoolBoundary, verifiedPosting } from "./monetary-policy";
import { fixturePortableIssuer } from "../../../tests/wls-portable-test-issuer";
import { verifyPortableProof } from "@shared/wls-portable-proof";
import { readFileReference, fileReferenceText, requireExplorerMatch } from "@shared/wls-verifier-handoff";
import { WlsOfflineRecords } from "./wls-offline-records";
import { registerWlsOfflineRoutes, wlsOfflinePilotEnabled } from "./wls-offline-routes";
import { canonicalDeviceSignature } from "../../nexusos-offline/lib/ble-channel";
import { p256 } from "@noble/curves/nist.js";
import {
  OFFLINE_PROFILE, ackMessage, acceptMessage, consentMessage, offlineBinding, offlineDigest, offlineProgram,
  type OfflineAuthority, type OfflineEvidence, type OfflineRole,
} from "@shared/wls-offline";

let directory: string, pool: pg.Pool, server: Server, base: string, started = false;
const alice = randomUUID(), bob = randomUUID(), other = randomUUID();
const wave = "wnsp://Ψ(1,2,H)/recipient";
let records: WlsFileRecords;
let portableIssuer: ReturnType<typeof fixturePortableIssuer> | undefined;
const hostEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
const select = (): WlsFileSelection => ({ id: randomUUID(), recipient: wave, name: "PRIVATE-file.bin", size: 4, digest: "a".repeat(64) });
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "wls-records-pg-"));
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "postgres.log"),
    "-o", `-h '' -k ${directory} -p 55448 -c max_connections=16`, "-w", "start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55448, user: userInfo().username, database: "postgres", password: "", max: 10 });
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY,is_active boolean NOT NULL,username text);
    CREATE TABLE sessions(id varchar PRIMARY KEY,user_id varchar NOT NULL,expires_at timestamptz NOT NULL);
    CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE NOT NULL,content text NOT NULL,
      wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,
      energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric,
      miner_address text,tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now());
    CREATE TABLE wallets(id text,balance numeric,user_id varchar,address text);
    INSERT INTO wallets(id,balance) VALUES('untouched',42);
    CREATE TABLE wnsp_registry(id text PRIMARY KEY,wnsp_uri text,registered_by varchar,
      resource_type text,resource_id text,is_public boolean DEFAULT true,
      is_canonical boolean DEFAULT true,created_at timestamptz DEFAULT now());`);
  await pool.query(readFileSync("migrations/20261118_wls_file_operations.sql", "utf8"));
  await pool.query(readFileSync("migrations/20261121_wls_file_invites.sql", "utf8"));
  await pool.query(readFileSync("migrations/20261122_wls_offline_pilot.sql", "utf8"));
  for (const id of [alice, bob, other]) await pool.query("INSERT INTO users VALUES($1,true)", [id]);
  await pool.query("UPDATE users SET username=id");
  await pool.query("INSERT INTO wallets(id,user_id,address) VALUES('recipient-wallet',$1,'internal-wallet-address')", [bob]);
  await pool.query("INSERT INTO wnsp_registry(id,wnsp_uri,registered_by,resource_type,resource_id) VALUES('recipient',$1,$2,'user',$3)", [wave, bob, bob]);
  installMonetaryPoolBoundary(pool);
  records = new WlsFileRecords(pool);
  const app = express(); app.set("trust proxy", "loopback"); app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  const pilot = new WlsOfflineRecords(pool);
  app.use((req, res, next) => {
    const actor = req.get("Cookie")?.match(/^auth_token=([a-f0-9-]+)$/)?.[1];
    req.cookies = actor ? { auth_token: actor } : {};
    if (req.get("X-Test-Reconcile-Lost") === "yes") {
      res.json = () => {
        // Begin the response, then lose the connection after the receipt commits.
        // A pre-header disconnect can be transparently retried by some clients.
        res.set({ "Content-Type": "application/json", "Content-Length": "1000" }).write('{"receiptId":');
        setTimeout(() => res.destroy(), 10);
        return res;
      };
    }
    next();
  });
  registerWlsOfflineRoutes(app, pilot, async (req, res, next) => {
    if (!(await pool.query("SELECT id FROM users WHERE id=$1 AND is_active=true", [req.cookies.auth_token])).rowCount) { res.status(401).end(); return; }
    req.user = { id: req.cookies.auth_token } as Express.User;
    req.session = { id: req.cookies.auth_token } as Express.Request["session"];
    next();
  });
  registerWlsFileRoutes(app, records, async (req, res, next) => {
    const actor = req.cookies.auth_token ?? req.headers["x-test-actor"];
    if (![alice, bob, other].includes(String(actor)) && !(req.cookies.auth_token &&
        (await pool.query(`SELECT 1 FROM sessions WHERE id=$1 AND user_id=$1 AND expires_at>clock_timestamp()`, [actor])).rowCount)) {
      res.status(401).end(); return;
    }
    req.user = { id: String(actor) } as Express.User; next();
  }, address => resolveWlsFileRecipient(pool, address), () => portableIssuer, true);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/wls/files/`;
}, 30000);
afterAll(async () => {
  if (server) await new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); });
  if (pool) await pool.end();
  if (started) execFileSync("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"], { env: hostEnv, stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});
async function api(path: string, actor: string, body?: unknown, expected = actor, origin?: string) {
  return fetch(base + path, { headers: { "Content-Type": "application/json", "X-Test-Actor": actor,
    "X-WLS-Owner": expected, Origin: origin ?? new URL(base).origin },
  ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }) });
}
async function verified(selection = select()) {
  await records.admit(alice, bob, WLS_FILE_SOURCE, selection, true);
  await records.accept(bob, selection.id);
  return records.verify(bob, selection.id, selection.digest, selection.size);
}
async function acknowledged(selection = select()) {
  const result = await verified(selection);
  return records.acknowledge(bob, selection.id, result.ackToken!);
}
it("exports only a prospectively included, blinded public acknowledgement in an authenticated checkpoint", async () => {
  portableIssuer = fixturePortableIssuer();
  try {
    const first = select(), second = select();
    await acknowledged(first);
    const target = await records.recover(alice,first.id);
    await acknowledged(second);
    const tip = await records.recover(bob,second.id);
    expect((await fetch(base + "public-proof/" + randomUUID())).status).toBe(404);
    const result = await fetch(base + "public-proof/" + target.block!.id);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    const {proof} = await result.json();
    for (const privateValue of [alice,bob,first.id,first.name,first.digest,wave,WLS_FILE_SOURCE])
      expect(proof).not.toContain(privateValue);
    const parsed = JSON.parse(proof);
    expect(parsed.payload.chain.map((entry:{number:number}) => entry.number)).toEqual([target.block!.number,tip.block!.number]);
    const view = await verifyPortableProof(proof,{[portableIssuer.keyId]:portableIssuer.pin});
    expect(view).toMatchObject({kind:"file",inclusion:"verified",blockNumber:target.block!.number});
    portableIssuer = fixturePortableIssuer(new Date(Date.now()+60_000).toISOString());
    expect((await fetch(base + "public-proof/" + target.block!.id)).status).toBe(404);
  } finally {portableIssuer = undefined;}
});

let pilotIp = "192.0.2.10";
function pilotCall(path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  return fetch(`${base}offline/${path}`, { headers: { "X-Forwarded-For": pilotIp, ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }) });
}
function testDevice(role: OfflineRole) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = publicKey.export({ format: "jwk" });
  return { role, publicKey: `04${Buffer.from(x!, "base64url").toString("hex")}${Buffer.from(y!, "base64url").toString("hex")}`,
    sign: (message: string) => canonicalDeviceSignature(sign("sha256", Buffer.from(message), privateKey).toString("hex")) };
}
async function enroll(account: string, key: ReturnType<typeof testDevice>, mode: "enrol" | "resume" = "enrol") {
  const secret = randomBytes(32).toString("hex");
  const confirmation = randomBytes(6).toString("hex");
  const proof = offlineDigest(secret);
  const init = await pilotCall("pair", { proof, confirmation: offlineDigest(confirmation), publicKey: key.publicKey, role: key.role, mode });
  expect(init.status).toBe(200);
  const { id } = await init.json();
  const exchange = () => pilotCall("exchange", { id, secret, signature: key.sign(offlineBinding("browser-pairing", { id, proof })) });
  expect((await exchange()).status).toBe(401);
  const approve = (origin: string, code: string) => fetch(`${base}offline/approve/${id}`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin, Cookie: `auth_token=${account}`, "X-Forwarded-For": pilotIp },
    body: new URLSearchParams({ confirmation: code }),
  });
  const origin = new URL(base).origin;
  expect((await approve("https://foreign.invalid", confirmation)).status).toBe(403);
  expect((await approve(origin, "xyz")).status).toBe(400);
  expect((await approve(origin, confirmation)).status).toBe(200);
  const finished = await exchange();
  expect(finished.status).toBe(200);
  return await finished.json() as { authority: OfflineAuthority; token: string };
}
async function testAccount(address: string) {
  const id = randomUUID();
  await pool.query("INSERT INTO users VALUES($1,true,$2)", [id, id]);
  await pool.query("INSERT INTO sessions VALUES($1,$2,clock_timestamp()+interval '1 hour')", [id, id]);
  await pool.query("INSERT INTO wallets(id,user_id,address) VALUES($1,$2,$3)", [id, id, id]);
  await pool.query(`INSERT INTO wnsp_registry(id,wnsp_uri,registered_by,resource_type,resource_id)
    VALUES($1,$2,$3,'user',$4)`, [id, address, id, id]);
  return id;
}
function evidenceFor(sender: OfflineAuthority, receiver: OfflineAuthority, send: ReturnType<typeof testDevice>,
  receive: ReturnType<typeof testDevice>, override: Partial<OfflineEvidence["operation"]> = {}): OfflineEvidence {
  const sent = { authority: sender.id, ephemeral: testDevice(sender.role).publicKey, challenge: randomBytes(32).toString("hex"), sending: true };
  const recv = { authority: receiver.id, ephemeral: testDevice(receiver.role).publicKey, challenge: randomBytes(32).toString("hex"), sending: false };
  const selection = { id: randomUUID(), name: "disposable-test.bin", size: 65536, digest: offlineDigest(new Uint8Array(65536)), ...override };
  const time = Date.now();
  const { sourceHash, programHash } = offlineProgram(selection, receiver.address);
  const operation = { ...selection, profile: OFFLINE_PROFILE, sender: sender.id, recipient: receiver.id,
    senderAccount: sender.account, recipientAccount: receiver.account, sourceHash, programHash, approved: time,
    exchange: sender.role === "central" ? { central: sent, peripheral: recv } : { central: recv, peripheral: sent }, ...override };
  const offer = { operation, consent: send.sign(consentMessage(operation)) };
  const acceptance = { accepted: time, signature: receive.sign(acceptMessage(offer, time)) };
  return { ...offer, acceptance, acknowledgement: { verified: time, acknowledged: time,
    signature: receive.sign(ackMessage(offer, acceptance, time, time)) } };
}

it("requires explicit development opt-in and refuses deployment activation", () => {
  expect(wlsOfflinePilotEnabled({ NODE_ENV: "development" })).toBe(false);
  expect(wlsOfflinePilotEnabled({ NODE_ENV: "production", WLS_OFFLINE_PILOT: "1" })).toBe(false);
  expect(wlsOfflinePilotEnabled({ NODE_ENV: "development", WLS_OFFLINE_PILOT: "1", REPLIT_DEPLOYMENT: "1" })).toBe(false);
  expect(wlsOfflinePilotEnabled({ NODE_ENV: "development", WLS_OFFLINE_PILOT: "1" })).toBe(true);
});

it("reconciles both offline directions, recovers a lost reply, and keeps all evidence off the public chain", async () => {
  const galaxy = testDevice("central"), ipad = testDevice("peripheral"), third = testDevice("central");
  const a = await testAccount("wnsp://Ψ(8,2,H)/offline-a"), b = await testAccount("wnsp://Ψ(8,3,V)/offline-b");
  const c = await testAccount("wnsp://Ψ(8,4,H)/offline-c");
  const alpha = await enroll(a, galaxy), beta = await enroll(b, ipad), outsider = await enroll(c, third);
  const peer = await pilotCall("peer", { device: beta.authority.device, address: beta.authority.address }, alpha.token);
  expect(peer.status).toBe(200);
  expect(await peer.json()).toEqual(beta.authority);
  expect((await pilotCall("peer", { device: beta.authority.device, address: alpha.authority.address }, alpha.token)).status).toBe(404);
  expect((await pilotCall("peer", { device: alpha.authority.device, address: alpha.authority.address }, alpha.token)).status).toBe(404);
  const before = (await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count;
  const first = evidenceFor(alpha.authority, beta.authority, galaxy, ipad);
  const dropped = await pilotCall("reconcile", first, beta.token, { "X-Test-Reconcile-Lost": "yes" });
  expect(dropped.status).toBe(200);
  await expect(dropped.json()).rejects.toThrow();
  const settled = (await pool.query(`SELECT receipt_id,evidence FROM wls_offline_evidence WHERE operation_id=$1`, [first.operation.id])).rows;
  expect(settled).toHaveLength(1);
  expect(settled[0].evidence).toEqual(first);
  const resumed = await enroll(a, galaxy, "resume");
  expect(resumed.authority.id).toBe(alpha.authority.id);
  const [resend, partner] = await Promise.all([pilotCall("reconcile", first, resumed.token), pilotCall("reconcile", first, beta.token)]);
  expect([resend.status, partner.status]).toEqual([200, 200]);
  const receipt = await resend.json();
  expect(await partner.json()).toEqual(receipt);
  expect(receipt.receiptId).toBe(settled[0].receipt_id);
  expect(typeof receipt.deviceReported.acknowledged).toBe("number");
  expect(Date.parse(receipt.serverAcceptedAt)).toBeGreaterThanOrEqual(receipt.deviceReported.acknowledged);
  for (const token of [alpha.token, beta.token]) {
    const read = await pilotCall(`receipts/${receipt.receiptId}`, undefined, token);
    expect(read.status).toBe(200);
    expect(read.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await read.json()).toEqual(receipt);
  }
  expect((await pilotCall(`receipts/${receipt.receiptId}`, undefined, outsider.token)).status).toBe(404);
  expect(await (await pilotCall("receipts", undefined, outsider.token)).json()).toEqual([]);
  expect((await pilotCall(`receipts/${receipt.receiptId}`)).status).toBe(401);
  await expect(records.includedReceipt(a, receipt.receiptId)).rejects.toMatchObject({ status: 404 });
  expect((await pilotCall("reconcile", first, outsider.token)).status).toBe(404);
  expect((await pilotCall("reconcile", first)).status).toBe(401);
  expect((await api(`recover/${first.operation.id}`, a, {}, a)).status).toBe(401); // not the pilot's browser session
  await expect(records.recover(a, first.operation.id)).rejects.toMatchObject({ status: 404 });
  expect(await records.list(a)).toEqual([]);
  const reverse = evidenceFor(beta.authority, alpha.authority, ipad, galaxy);
  const both = await Promise.all([pilotCall("reconcile", reverse, beta.token), pilotCall("reconcile", reverse, alpha.token)]);
  expect(both.map(response => response.status)).toEqual([200, 200]);
  expect(await both[0].json()).toEqual(await both[1].json());
  expect((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count).toBe(before);
  const signals = await pool.query("SELECT count(*) FROM wls_file_signals WHERE operation_id IN ($1,$2)", [first.operation.id, reverse.operation.id]);
  expect(signals.rows[0].count).toBe("0");
});

it("rejects changed, conflicting, bad-clock, expired and revoked pilot evidence without a receipt", async () => {
  pilotIp = "192.0.2.11";
  const galaxy = testDevice("central"), ipad = testDevice("peripheral");
  const a = await testAccount("wnsp://Ψ(9,2,H)/rejection-a"), b = await testAccount("wnsp://Ψ(9,3,V)/rejection-b");
  const alpha = await enroll(a, galaxy), beta = await enroll(b, ipad);
  const same = () => evidenceFor(alpha.authority, beta.authority, galaxy, ipad);
  const clean = same();
  const first = await pilotCall("reconcile", clean, alpha.token);
  expect(first.status).toBe(200);
  expect((await pilotCall("reconcile", { ...clean, operation: { ...clean.operation, name: "changed.bin" } }, beta.token)).status).toBe(422);
  expect((await pilotCall("reconcile", evidenceFor(alpha.authority, beta.authority, galaxy, ipad,
    { id: clean.operation.id, name: "conflicting-but-signed.bin" }), alpha.token)).status).toBe(409);
  const badClock = evidenceFor(alpha.authority, beta.authority, galaxy, ipad, { approved: Date.now() + 7_200_000 });
  expect((await pilotCall("reconcile", badClock, beta.token)).status).toBe(422);
  const wrongProgram = evidenceFor(alpha.authority, beta.authority, galaxy, ipad, { programHash: "f".repeat(64) });
  expect((await pilotCall("reconcile", wrongProgram, alpha.token)).status).toBe(422);
  const malleable = same();
  const signature = p256.Signature.fromHex(malleable.acknowledgement.signature, "der");
  malleable.acknowledgement.signature = new p256.Signature(signature.r, p256.Point.CURVE().n - signature.s).toHex("der");
  expect((await pilotCall("reconcile", malleable, alpha.token)).status).toBe(422);
  const noSignature = same();
  expect((await pilotCall("reconcile", { ...noSignature, consent: undefined }, alpha.token)).status).toBe(400);
  const expired = same();
  await pool.query("UPDATE wls_offline_authorities SET expires_at=clock_timestamp() WHERE id=$1", [beta.authority.id]);
  expect((await pilotCall("reconcile", expired, alpha.token)).status).toBe(410);
  const renewed = await enroll(b, ipad);
  expect(renewed.authority.id).not.toBe(beta.authority.id);
  expect((await pilotCall("reconcile", expired, renewed.token)).status).toBe(410);
  const revoked = evidenceFor(alpha.authority, renewed.authority, galaxy, ipad);
  expect((await pilotCall(`revoke/${alpha.authority.device}`, {}, alpha.token)).status).toBe(200);
  expect((await pilotCall("reconcile", revoked, renewed.token)).status).toBe(403);
  expect((await pilotCall("reconcile", revoked, alpha.token)).status).toBe(401);
  await pool.query("DELETE FROM sessions WHERE user_id=$1", [b]);
  const priorReceipt = await first.json();
  expect((await pilotCall(`receipts/${priorReceipt.receiptId}`, undefined, renewed.token)).status).toBe(401);
  expect((await pool.query("SELECT operation_id FROM wls_offline_evidence WHERE operation_id=ANY($1::uuid[])",
    [[badClock, wrongProgram, malleable, noSignature, expired, revoked].map(value => value.operation.id)])).rows).toEqual([]);
});

it("opens the original nearby receipt in WLS Files, explicitly includes once, and verifies only the exact blinded block", async () => {
  pilotIp = "192.0.2.13";
  const galaxy = testDevice("central"), ipad = testDevice("peripheral");
  const sender = await testAccount("wnsp://Ψ(10,2,H)/handoff-a");
  const recipient = await testAccount("wnsp://Ψ(10,3,V)/handoff-b");
  const a = await enroll(sender, galaxy), b = await enroll(recipient, ipad);
  const signed = evidenceFor(a.authority, b.authority, galaxy, ipad);
  const sameFile = evidenceFor(a.authority, b.authority, galaxy, ipad);
  const browser = (path: string, actor: string, body?: unknown, override: Record<string, string> = {}) =>
    fetch(base + path, { headers: { Cookie: `auth_token=${actor}`, "X-WLS-Owner": actor, Origin: new URL(base).origin,
      "Content-Type": "application/json", ...override },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }) });
  const count = async () => Number((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count);
  const before = await count();
  expect(await (await browser("nearby-receipts", sender)).json()).toEqual([]);
  expect((await browser(`nearby-receipts/${signed.operation.id}/include`, sender, { permission: true })).status).toBe(404);
  const saved = await (await pilotCall("reconcile", signed, a.token)).json();
  const savedSameFile = await (await pilotCall("reconcile", sameFile, b.token)).json();
  const read = `receipts/${saved.receiptId}`;
  const include = `nearby-receipts/${saved.receiptId}/include`;
  expect(await count()).toBe(before);
  for (const actor of [sender, recipient]) {
    expect(await (await browser("nearby-receipts", actor)).json()).toHaveLength(2);
    const detail = await browser(read, actor);
    expect(detail.headers.get("cache-control")).toBe("no-store");
    expect(await detail.json()).toEqual({ offline: saved, block: null, canInclude: true });
  }
  expect(await (await browser("nearby-receipts", other)).json()).toEqual([]);
  expect((await browser(read, other)).status).toBe(404);
  expect((await browser(include, other, { permission: true })).status).toBe(404);
  expect((await browser(include, sender, { permission: true }, { "X-WLS-Owner": recipient })).status).toBe(409);
  expect((await browser(include, sender, { permission: true }, { Origin: "https://elsewhere.invalid" })).status).toBe(403);
  expect((await browser(include, sender, { permission: true }, { Authorization: `Bearer ${a.token}` })).status).toBe(401);
  for (const input of [{}, { permission: false }, { permission: true, digest: signed.operation.digest }])
    expect((await browser(include, sender, input)).status).toBe(400);
  // No implicit backfill or publication of receipts saved before eligibility.
  const oldNonce = (await pool.query(`SELECT commitment_nonce FROM wls_file_operations WHERE id=$1`,
    [savedSameFile.id])).rows[0];
  await pool.query(`UPDATE wls_file_operations SET commitment_nonce='' WHERE id=$1`, [savedSameFile.id]);
  expect((await (await browser(`receipts/${savedSameFile.receiptId}`, sender)).json()).canInclude).toBe(false);
  expect((await browser(`nearby-receipts/${savedSameFile.receiptId}/include`, sender, { permission: true })).status).toBe(409);
  await pool.query(`UPDATE wls_file_operations SET commitment_nonce=$2 WHERE id=$1`, [savedSameFile.id, oldNonce.commitment_nonce]);
  expect(await count()).toBe(before);

  portableIssuer = fixturePortableIssuer();
  try {
    const [one, two] = await Promise.all([sender, recipient].map(actor => browser(include, actor, { permission: true })));
    expect([one.status, two.status]).toEqual([200, 200]);
    const included = await one.json();
    expect(await two.json()).toEqual(included);
    expect(await (await browser(read, recipient)).json()).toEqual(included);
    expect(await (await pilotCall("reconcile", signed, b.token)).json()).toEqual(saved);
    expect(await count()).toBe(before + 1);
    const second = await (await browser(`nearby-receipts/${savedSameFile.receiptId}/include`, recipient, { permission: true })).json();
    const getProof = async (id: string) => (await (await fetch(base + `public-proof/${id}`)).json()).proof as string;
    const selected = readFileReference(fileReferenceText({ kind: "file", ...included.block }));
    const proof = await getProof(included.block.id);
    const pins = { [portableIssuer.keyId]: portableIssuer.pin };
    const verified = await verifyPortableProof(proof, pins);
    expect(verified.kind).toBe("file");
    if (!verified.fileBlock) throw new Error("Expected file acknowledgement");
    const target = verified.fileBlock;
    expect(() => requireExplorerMatch(selected, { kind: "file", ...target })).not.toThrow();
    const different = await verifyPortableProof(await getProof(second.block.id), pins);
    if (!different.fileBlock) throw new Error("Expected file acknowledgement");
    expect(() => requireExplorerMatch(selected, { kind: "file", ...different.fileBlock! })).toThrow(/different record/);
    const publicRows = JSON.stringify(await records.publicBlocks());
    for (const privateValue of [saved.name, saved.digest, sender, recipient, signed.consent, signed.acknowledgement.signature])
      expect(proof + publicRows).not.toContain(privateValue);
    const changed = { ...signed, acknowledgement: { ...signed.acknowledgement, signature: sameFile.acknowledgement.signature } };
    await pool.query("UPDATE wls_offline_evidence SET evidence=$2 WHERE operation_id=$1", [saved.id, changed]);
    try {
      expect((await fetch(base + `public-proof/${included.block.id}`)).status).toBe(404);
      expect((await browser(read, sender)).status).toBe(409);
      expect((await browser(include, sender, { permission: true })).status).toBe(409);
    } finally {
      await pool.query("UPDATE wls_offline_evidence SET evidence=$2 WHERE operation_id=$1", [saved.id, signed]);
    }
  } finally { portableIssuer = undefined; }
});

it("resolves a rotated invitation privately and consumes it once with an exact recoverable admission", async () => {
  expect((await api("invites/issue", alice, {})).status).toBe(400);
  expect((await api("invites/issue", bob, {}, bob, "https://other.invalid")).status).toBe(403);
  const first = await api("invites/issue", bob, {});
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("no-store");
  const { token: old } = await first.json();
  const second = await api("invites/issue", bob, {});
  expect(second.status).toBe(200);
  const { token, expiresAt } = await second.json();
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(token).not.toBe(old);
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(290_000);
  expect((await pool.query("SELECT token_hash FROM wls_file_invites WHERE recipient_id=$1", [bob])).rows[0].token_hash).not.toBe(token);
  expect((await api("invites/resolve", alice, { token: old })).status).toBe(404);
  expect((await api("invites/resolve", bob, { token })).status).toBe(404);
  expect((await api("invites/resolve", alice, { token }, other)).status).toBe(409);
  await api("invites/revoke", other, { token });
  for (const actor of [alice, other]) {
    const lookup = await api("invites/resolve", actor, { token });
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toEqual({ address: wave, expiresAt });
  }
  const intent = () => ({ source: WLS_FILE_SOURCE, selection: select(), permission: true, invite: token });
  const attempts = [intent(), intent()];
  const accounts = [alice, other];
  const results = await Promise.all(attempts.map((body, i) => api("admit", accounts[i], body)));
  expect(results.map(r => r.status).sort()).toEqual([200, 404]);
  const winner = results.findIndex(r => r.ok), body = attempts[winner], account = accounts[winner];
  const admitted = await results[winner].json();
  expect(admitted).toMatchObject({ id: body.selection.id, state: "requested" });
  expect(admitted).not.toHaveProperty("invite");
  expect((await api("invites/resolve", alice, { token })).status).toBe(404);
  expect(await (await api("admit", account, body)).json()).toEqual(admitted);
  expect((await api("admit", account, { ...body, invite: undefined })).status).toBe(409);
  expect((await api("admit", account, { ...body, selection: { ...body.selection, digest: "b".repeat(64) } })).status).toBe(409);
  await records.cancel(bob, admitted.id);
});

it("rejects revoked and expired invites and rolls consumption back if operation insertion fails", async () => {
  const issue = async () => (await (await api("invites/issue", bob, {})).json()).token as string;
  const expired = await issue();
  await pool.query("UPDATE wls_file_invites SET expires_at=clock_timestamp() WHERE recipient_id=$1", [bob]);
  const submit = (invite: string, selection = select()) => api("admit", alice,
    { source: WLS_FILE_SOURCE, selection, permission: true, invite });
  expect((await submit(expired)).status).toBe(404);
  const revoked = await issue();
  await api("invites/revoke", bob, { token: revoked });
  expect((await submit(revoked)).status).toBe(404);
  const usable = await issue(), selection = select();
  const fault = new WlsFileRecords({ connect: async () => {
    const client = await pool.connect();
    return new Proxy(client, { get(target, key) {
      if (key === "query") return (sql: string, params?: unknown[]) => {
        if (sql.startsWith("INSERT INTO wls_file_operations")) throw new Error("Synthetic operation insert failure");
        return client.query(sql, params);
      };
      const member = Reflect.get(target, key);
      return typeof member === "function" ? member.bind(target) : member;
    } });
  } });
  await expect(fault.admit(alice, bob, WLS_FILE_SOURCE, selection, true, usable)).rejects.toThrow("Synthetic operation insert failure");
  expect((await api("invites/resolve", alice, { token: usable })).status).toBe(200);
  expect((await submit(usable, selection)).status).toBe(200);
  await records.cancel(bob, selection.id);
});
it("checks actual authentication, expected owner, origin, strict input and canonical recipient", async () => {
  expect((await api("operations", "anonymous")).status).toBe(401);
  expect((await api("operations", alice, undefined, bob)).status).toBe(409);
  const body = { source: WLS_FILE_SOURCE, selection: select(), permission: true };
  expect((await api("admit", alice, body, alice, "https://other.invalid")).status).toBe(403);
  expect((await api("admit", alice, { ...body, bytecode: [] })).status).toBe(400);
  expect((await api("admit", alice, { ...body, permission: false })).status).toBe(400);
  const admitted = await api("admit", alice, body);
  expect(admitted.status).toBe(200); expect(admitted.headers.get("cache-control")).toBe("no-store");
  expect((await admitted.json()).cycles).toBeGreaterThan(0);
});
it("admits the exact directory URI through the real resolver even when the wallet address differs", async () => {
  const directory = await waveRecipientDirectory(pool, alice, "");
  const entry = directory.recipients.find(row => row.waveAddress === wave)!;
  expect(entry).toBeTruthy();
  const selection = { ...select(), recipient: entry.waveAddress };
  const admitted = await api("admit", alice, { source: WLS_FILE_SOURCE, selection, permission: true });
  expect(admitted.status).toBe(200);
  const operation = await admitted.json();
  expect(operation.recipient).toBe(wave);
  expect(operation.recipientId).toBe(bob);
  expect((await records.list(bob)).some(row => row.id === selection.id)).toBe(true);
  const accepted = await api(`accept/${selection.id}`, bob, {});
  expect(accepted.status).toBe(200);
});
it("rejects unregistered same-channel paths, forged ownership and inactive recipients without creating operations", async () => {
  await pool.query(`INSERT INTO wnsp_registry(id,wnsp_uri,registered_by,resource_type,resource_id)
    VALUES('forged','wnsp://Ψ(1,2,H)/forged',$1,'user',$2)`, [alice, bob]);
  for (const recipient of ["wnsp://Ψ(1,2,H)/unregistered", "wnsp://Ψ(1,2,H)/forged", "internal-wallet-address"]) {
    const selection = { ...select(), recipient };
    expect((await api("admit", alice, { source: WLS_FILE_SOURCE, selection, permission: true })).status).toBe(400);
    expect((await pool.query("SELECT id FROM wls_file_operations WHERE id=$1", [selection.id])).rowCount).toBe(0);
  }
  await pool.query("UPDATE users SET is_active=false WHERE id=$1", [bob]);
  try {
    const selection = select();
    expect((await api("admit", alice, { source: WLS_FILE_SOURCE, selection, permission: true })).status).toBe(400);
    expect((await pool.query("SELECT id FROM wls_file_operations WHERE id=$1", [selection.id])).rowCount).toBe(0);
  } finally { await pool.query("UPDATE users SET is_active=true WHERE id=$1", [bob]); }
});
it("deduplicates concurrent exact requests and rejects altered content and nonparticipants", async () => {
  const selection = select();
  const rows = await Promise.all(Array.from({ length: 6 }, () => records.admit(alice, bob, WLS_FILE_SOURCE, selection, true)));
  expect(new Set(rows.map(row => row.id)).size).toBe(1);
  expect((await pool.query("SELECT count(*)::int AS n FROM wls_file_operations WHERE id=$1", [selection.id])).rows[0].n).toBe(1);
  await expect(records.admit(alice, bob, WLS_FILE_SOURCE, { ...selection, name: "changed.bin" }, true)).rejects.toThrow();
  await expect(records.accept(other, selection.id)).rejects.toThrow();
  await expect(records.verify(bob, selection.id, selection.digest, selection.size)).rejects.toThrow();
  await records.cancel(alice, selection.id);
});
it("authorizes an offline relay plan only from real recipient acceptance, without exposing a relay route", async () => {
  const selection = select();
  const startsAt = Date.now();
  const policy = new OfflineWlsFileRelayPolicy({
    startsAt, endsAt: startsAt + WLS_RELAY_LIMITS.pilotMs, allowedUserIds: [alice, bob, other],
    budgetMicros: 10_000n, fixedCostMicros: 0n, attemptCostMicros: 0n, egressMicrosPerGB: 50_000n,
  });
  expect((await api("admit", alice, { source: WLS_FILE_SOURCE, selection, permission: true })).status).toBe(200);
  const plan = async (actor: string) => policy.planCredential(actor, await records.readRelayRequest(actor, selection.id), Date.now());
  expect((await api(`accept/${selection.id}`, alice, {})).status).toBe(409);
  expect(await plan(alice)).toEqual({ ok: false, reason: "ineligible" });
  expect(await plan(bob)).toEqual({ ok: false, reason: "ineligible" });
  const accepted = await api(`accept/${selection.id}`, bob, {});
  expect(accepted.status).toBe(200);
  expect(accepted.headers.get("cache-control")).toBe("no-store");
  expect(await accepted.json()).not.toHaveProperty("credential");
  expect(await records.readRelayRequest(other, selection.id)).toBeNull();
  expect(await plan(other)).toEqual({ ok: false, reason: "ineligible" });
  const snapshot = await records.readRelayRequest(alice, selection.id);
  expect(snapshot).toEqual({
    operationId: selection.id, senderId: alice, recipientId: bob,
    senderActive: true, recipientActive: true, state: "accepted", acceptedAt: expect.any(Number),
  });
  const [sender, recipient] = await Promise.all([plan(alice), plan(bob)]);
  expect(sender).toMatchObject({ ok: true, credential: { operationId: selection.id, participantId: alice } });
  expect(recipient).toMatchObject({ ok: true, credential: { operationId: selection.id, participantId: bob } });
  expect((await api(`relay/${selection.id}`, alice, {})).status).toBe(404);
  expect((await api(`relay/${selection.id}`, bob)).status).toBe(404);

  for (const inactive of [alice, bob]) {
    await pool.query("UPDATE users SET is_active=false WHERE id=$1", [inactive]);
    try {
      expect(await plan(alice)).toEqual({ ok: false, reason: "ineligible" });
      expect(await plan(bob)).toEqual({ ok: false, reason: "ineligible" });
    } finally { await pool.query("UPDATE users SET is_active=true WHERE id=$1", [inactive]); }
  }
  expect((await api(`cancel/${selection.id}`, bob, {})).status).toBe(200);
  expect(await plan(alice)).toEqual({ ok: false, reason: "ineligible" });
  expect(policy.admitEgress(bob, await records.readRelayRequest(bob, selection.id), Date.now(), 1))
    .toEqual({ ok: false, reason: "ineligible" });
});
it("rejects premature, wrong-sized, spoofed and wrong-token acknowledgements", async () => {
  const selection = select();
  await records.admit(alice, bob, WLS_FILE_SOURCE, selection, true);
  await expect(records.recover(alice, selection.id)).rejects.toThrow();
  await records.accept(bob, selection.id);
  await expect(records.verify(bob, selection.id, selection.digest, selection.size + 1)).rejects.toThrow();
  const result = await records.verify(bob, selection.id, selection.digest, selection.size);
  expect(result.ackToken).toBeTruthy();
  expect((await records.list(alice)).find(row => row.id === selection.id)?.ackToken).toBeUndefined();
  await expect(records.acknowledge(alice, selection.id, result.ackToken!)).rejects.toThrow();
  await expect(records.acknowledge(bob, selection.id, "0".repeat(64))).rejects.toThrow();
  await records.acknowledge(bob, selection.id, result.ackToken!);
  await records.acknowledge(bob, selection.id, result.ackToken!);
  const included = await records.recover(alice, selection.id);
  expect(included.block?.integrity).toBe("linkage_checked");
});
it("recovers once using a fresh service after actual inclusion transaction failure", async () => {
  const operation = await acknowledged();
  let fail = true;
  const broken = new WlsFileRecords({ connect: async () => {
    const c = await pool.connect();
    return new Proxy(c, { get(target, key) {
      if (key !== "query") { const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value; }
      return (sql: string, values?: unknown[]) => {
        if (fail && sql.startsWith("INSERT INTO blockchain_blocks")) { fail = false; throw new Error("Injected inclusion storage failure"); }
        return c.query(sql, values);
      };
    } });
  } });
  await expect(broken.recover(alice, operation.id)).rejects.toThrow("Injected");
  const retained = (await records.list(alice)).find(row => row.id === operation.id)!;
  expect(retained.state).toBe("receipted"); expect(retained.receiptId).toBeTruthy();
  const fresh = new WlsFileRecords(pool);
  const results = await Promise.all([fresh.recover(alice, operation.id), fresh.recover(bob, operation.id)]);
  expect(results[0].receiptId).toBe(retained.receiptId);
  expect(results[0].block).toEqual(results[1].block);
  expect((await pool.query("SELECT count(*)::int AS n FROM wls_file_signals WHERE operation_id=$1", [operation.id])).rows[0].n).toBe(0);
  expect((await pool.query("SELECT balance::text FROM wallets WHERE id='untouched'")).rows[0].balance).toBe("42");
});
it("projects only blinded public evidence through the existing explorer shape", async () => {
  const operation = await acknowledged();
  const result = await records.recover(bob, operation.id);
  const blocks = await records.publicBlocks();
  const text = JSON.stringify(blocks);
  for (const secret of [alice, bob, operation.name, operation.digest, wave, WLS_FILE_SOURCE])
    expect(text).not.toContain(secret);
  const row = (await pool.query("SELECT *,true AS wls FROM blockchain_blocks WHERE id=$1", [result.block!.id])).rows[0];
  const projected = publicBlock(row, undefined, blocks);
  expect(projected.kind).toBe("wls_file"); expect(projected.integrity).toBe("public_linkage_checked");
  expect(projected.receiptId).toBe(result.receiptId);
});
it("cancels before acknowledgement and enforces active accounts", async () => {
  const selection = select();
  await records.admit(alice, bob, WLS_FILE_SOURCE, selection, true);
  await records.cancel(bob, selection.id);
  await expect(records.accept(bob, selection.id)).rejects.toThrow();
  await expect(records.signal(alice, selection.id, {})).rejects.toThrow();
  await expect(records.recover(bob, selection.id)).rejects.toThrow();
  await pool.query("UPDATE users SET is_active=false WHERE id=$1", [other]);
  await expect(records.admit(other, bob, WLS_FILE_SOURCE, select(), true)).rejects.toThrow();
});
it("rejects fabricated valid-hash envelopes and private receipt tampering", async () => {
  const before = await acknowledged();
  const included = await records.recover(alice, before.id);
  await pool.query(`UPDATE wls_file_operations SET body=jsonb_set(body,'{digest}','\"forged\"') WHERE id=$1`, [before.id]);
  expect((await records.publicBlocks()).find(row => row.id === included.block!.id)?.integrity).toBe("unavailable");
  const tip = (await pool.query("SELECT max(block_number) AS n FROM blockchain_blocks")).rows[0].n;
  const unsigned = { version: 1, number: tip + 1, receiptId: randomUUID(), previousHash: included.block!.hash, commitment: "b".repeat(64) };
  const hash = createHash("sha256").update(JSON.stringify(Object.fromEntries(
    Object.entries({ domain: WLS_RECORD_PREFIX, ...unsigned }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))).digest("hex");
  // Deliberate database-corruption fixture, not an application write path.
  await verifiedPosting(() => pool.query(`INSERT INTO blockchain_blocks(id,block_number,content,tx_count,nxt_reward,transactions)
    VALUES($1,$2,$3,1,0,$4)`, [randomUUID(), tip + 1, WLS_RECORD_PREFIX + JSON.stringify({ ...unsigned, hash }), JSON.stringify([unsigned.receiptId])]));
  expect((await records.publicBlocks()).at(-1)?.integrity).toBe("unavailable");
  const next = await acknowledged();
  await expect(records.recover(alice, next.id)).rejects.toThrow("linkage");
});
