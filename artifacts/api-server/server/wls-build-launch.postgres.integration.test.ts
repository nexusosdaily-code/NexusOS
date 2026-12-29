import { afterAll, beforeAll, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdtempSync, openAsBlob, readFileSync, rmSync } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { request as rawHttp, type Server } from "node:http";
import { pipeline } from "node:stream/promises";
import express from "express";
import pg from "pg";
import { compileExtendedBuildCore, compileWlsCore } from "@shared/wls-core-runtime";
import { compilePythonWavelength, translatePython } from "@shared/wavelength-python";
import { BUILD_ASSET_BYTES, BUILD_BODY_LIMIT, BUILD_SOURCE_BYTES, EXTENDED_BUILD_PROFILE, WLS_BUILD_SAMPLE, type BuildProfile } from "@shared/wls-build-contract";
import { BUILD_BLOCK_INSERT } from "./wls-build-block";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { registerExplorerRoutes } from "./explorer";
import { buildInputBoundary, registerWlsBuildRoutes } from "./wls-build-routes";
import { browserContentSecurityPolicy } from "./browser-policy";
import { maximumBuildSource } from "../../../tests/browser/wls-build-input-fixture";
import type { VaultBlobStore } from "./wave-vault-storage";
import { WlsBuildAssets } from "./wls-build-assets";
import { fixturePortableIssuer } from "../../../tests/wls-portable-test-issuer";
import { portableCanonical, verifyPortableProof } from "@shared/wls-portable-proof";
import { checkBuildBlockLink } from "@shared/wls-build-link";
import { executeCompiledPythonWls } from "@shared/wavelength-python-vm";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { prepareBuild, PORTABLE_CORE_SOURCE_COMPATIBILITY as sourceVersion } from "@shared/wls-build-launch";
import { prepareReviewedBuild } from "@shared/wls-build-preparation";
import { prepareWlsCoreTextBuild } from "@shared/wls-core-text";
import { WlsBuildRecords } from "./wls-build-records";
import { BUILD_PROFILES, extendedBuildSample } from "@shared/wls-build-contract";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";
import { LEDGER_PROOF_PROFILE, planLedgerBlockProof } from "../../nexusos/src/lib/photonic-ledger-proof";

let directory: string, started = false, pool: pg.Pool, server: Server, base: string;
let browserBundle = "";
const fixtureId = (req: express.Request) => req.get("X-Fixture-User") ??
  req.get("Cookie")?.match(/(?:^|;\s*)wls_fixture_actor=([0-9a-f-]+)/)?.[1];
const [owner, other, inactive, assetOwner, quotaOwner, proofOwner] = Array.from({ length:6 },() => randomUUID());
const browserActors = { chromium:randomUUID(), firefox:randomUUID(), webkit:randomUUID() };
const workflowActors = new Set<string>();
let portableIssuer: ReturnType<typeof fixturePortableIssuer> | undefined;
let disposeAssets: () => void;
let activeUpload: (() => void) | undefined;
let beforeRead: (() => void) | undefined;
let storageAvailable = true, writes = 0, transferChunkPeak = 0, biggestFile: string, oversizeFile: string;
const objectPath = (owner:string,name:string) => join(directory,`${owner}-${name}.asset`);
const store: VaultBlobStore = {
  async ready() { return storageAvailable; },
  async write(owner,id,input,signal) {
    writes++;
    input.on("data", buffer => { transferChunkPeak = Math.max(transferChunkPeak,buffer.length); activeUpload?.(); });
    await pipeline(input,createWriteStream(objectPath(owner,id),{ flags:"wx" }),{ signal });
    return "fixture-generation-1";
  },
  read(owner,id,generation) {
    if (generation !== "fixture-generation-1") throw new Error("Unexpected fixture generation");
    beforeRead?.();
    return createReadStream(objectPath(owner,id),{ highWaterMark:65_536 });
  },
  async remove(owner,id) {
    await unlink(objectPath(owner,id)).catch((error:NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  },
};
const env = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const input = (profile: BuildProfile, source: string) => ({
  requestId: randomUUID(), profile, source, consent: true,
  // The text profile's recorded program is produced by its own reviewed compiler (shared/wls-core-text.ts).
  programDigest: profile === "WLS-CORE-TEXT/1" ? digest(prepareWlsCoreTextBuild(source).program) :
    digest(JSON.stringify({ profile, instructions: profile === "WLS-PY/1"
    ? compilePythonWavelength(translatePython(source)) : profile === EXTENDED_BUILD_PROFILE ?
      compileExtendedBuildCore(source).code : compileWlsCore(source).code })),
});
const launch = "/api/wls/builds/launch", owned = "/api/explorer/owned-builds";
const localOnlyCore = "WLS-CORE/1\nabsorb(468)\nprint(42)";
const localOnlyDiagnostic = "Line 2: this operation is not supported by the effect-free server launch profile.";
const include = (id: string) => `/api/wls/builds/${id}/include`;
const reserve = "/api/wls/builds/assets/reserve";
const assetUrl = (requestId:string,id:string) => `/api/wls/builds/assets/${requestId}/${id}`;
const request = (url: string, body?: unknown, actor = owner, header = actor, origin = base) => fetch(base + url, {
  method: body === undefined ? "GET" : "POST",
  headers: { "X-Fixture-User": actor, "X-WLS-Build-Owner": header,
    ...(body === undefined ? {} : { Origin: origin, "Content-Type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "wlb-"));
  biggestFile = join(directory,"synthetic-16mib.mp4");
  oversizeFile = join(directory,"synthetic-over-limit.mp4");
  const segment = Buffer.from(Uint8Array.from({ length:65_536 },(_,i) => i%251));
  const a = await open(biggestFile,"w"), b = await open(oversizeFile,"w");
  try {
    for (let i=0; i<256; i++) { await a.writeFile(segment); await b.writeFile(segment); }
    await b.writeFile(Buffer.from([251]));
  } finally { await a.close(); await b.close(); }
  execFileSync("initdb", ["-D",join(directory,"data"),"-A","trust","--no-locale","-U",userInfo().username], { env, stdio:"pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"pg.log"),
    "-o",`-h '' -k ${directory} -p 55459 -c max_connections=10`,"-w","start"], { env, stdio:"pipe" });
  started = true;
  pool = new pg.Pool({ host:directory, port:55459, user:userInfo().username, database:"postgres", password:"", max:6 });
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY,is_active boolean NOT NULL);
    CREATE TABLE contract_executions(contract_id uuid);
    CREATE TABLE spectral_contracts(id uuid, is_public boolean, status text, app_slug text);
    CREATE TABLE audit_logs(id varchar,user_id varchar,action text,resource_id varchar,details jsonb,status text,created_at timestamp);
    CREATE TABLE wallets(id varchar PRIMARY KEY,balance_sats bigint,balance_units bigint);
    INSERT INTO wallets VALUES('fixture',123,456);
    CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE,content text,
      wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation char(1),band text,
      energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),
      miner_address text,tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now());`);
  const migration = readFileSync("migrations/20261120_wls_build_receipts.sql", "utf8");
  const assetMigration = readFileSync("migrations/20261120_wls_build_assets.sql", "utf8");
  await pool.query(migration);
  await pool.query(assetMigration);
  await pool.query(migration); // Scoped dev setup is idempotent.
  await pool.query(assetMigration);
  await pool.query("INSERT INTO users VALUES($1,true),($2,true),($3,false),($4,true),($5,true),($6,true)", [owner,other,inactive,assetOwner,quotaOwner,proofOwner]);
  installMonetaryPoolBoundary(pool);
  const app = express();
  app.use("/api/wls/builds", ...buildInputBoundary);
  const auth: express.RequestHandler = (req, res, next) => {
    const id = fixtureId(req);
    if (!id || (!workflowActors.has(id) && ![owner,other,inactive,assetOwner,quotaOwner,proofOwner,...Object.values(browserActors)].includes(id))) { res.sendStatus(401); return; }
    req.user = { id } as Express.User;
    next();
  };
  disposeAssets = registerWlsBuildRoutes(app, async () => pool, auth, store, () => portableIssuer);
  registerExplorerRoutes(app, async () => pool, auth);
  app.get("/api/auth/me", auth, (req, res) => res.json({ user:{ id:req.user!.id } }));
  app.get("/build-fixture.js", (_req,res) => res.type("js").send(browserBundle));
  app.get(["/ce-se-pipeline","/wavelength-lang","/wnsp-vm","/nexus-explorer"], (_req,res) =>
    res.set("Content-Security-Policy",browserContentSecurityPolicy(true)).type("html").send(
      "<!doctype html><html><head><title>WLS build fixture</title></head><body><div id=\"root\"></div><script type=\"module\" src=\"/build-fixture.js\"></script></body></html>"));
  await new Promise<void>(resolve => { server = app.listen(0,"127.0.0.1",resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture must bind a TCP port");
  base = `http://127.0.0.1:${address.port}`;
}, 45_000);

afterAll(async () => {
  try {
    disposeAssets?.();
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool?.end();
  } finally {
    if (started) execFileSync("pg_ctl", ["-D",join(directory,"data"),"-m","immediate","-w","stop"], { env, stdio:"pipe" });
    if (directory) rmSync(directory,{ recursive:true, force:true });
  }
});

it("requires reviewed, effect-free completion for both profiles; isolates owners and reliably retries", async () => {
  const py = input("WLS-PY/1", "# fixture source must not be disclosed\nprint(6 * 7)");
  expect((await request(launch,py,"")).status).toBe(401);
  expect((await request(launch,py,owner,other)).status).toBe(409);
  expect((await request(launch,py,inactive)).status).toBe(403);
  expect((await request(launch,py,owner,owner,"https://elsewhere.invalid")).status).toBe(403);
  expect((await request(launch,{ ...py,consent:false })).status).toBe(400);
  expect((await request(launch,{ ...py,programDigest:"b".repeat(64) })).status).toBe(409);
  expect((await request(launch,input("WLS-PY/1","print(42)\nprint(1 // 0)"))).status).toBe(422);
  const cycleLimit = "def f0():\n    return 1\n" + Array.from({ length:10 },
    (_, i) => `def f${i+1}():\n    return f${i}() + f${i}()\n`).join("") + "print(f10())";
  expect((await request(launch,input("WLS-PY/1",cycleLimit))).status).toBe(422);
  const dormantEffect = input("WLS-CORE/1", `WLS-CORE/1
field unused() { broadcast("no host effects") }
print(42)`);
  expect((await request(launch,dormantEffect)).status).toBe(422);
  const localOnly = await request(launch, {
    ...input("WLS-CORE/1", localOnlyCore),
    assets: [{ id: randomUUID(), size: 1, digest: digest("x") }],
  });
  expect(localOnly.status).toBe(422);
  expect(await localOnly.json()).toEqual({ error: localOnlyDiagnostic });
  expect((await request(launch,{ ...py,source:"a".repeat(BUILD_BODY_LIMIT) })).status).toBe(413);
  expect((await request(launch,{ ...py,source:"à".repeat(BUILD_SOURCE_BYTES / 2 + 1) })).status).toBe(422);
  expect((await (await request(owned)).json()).receipts).toEqual([]);

  // Discard the first response like a disconnected browser; concurrent retries read one receipt.
  const first = await request(launch,py); expect(first.status).toBe(200);
  await first.arrayBuffer();
  const replies = await Promise.all([request(launch,py),request(launch,py)]);
  expect(replies.map(r => r.status)).toEqual([200,200]);
  const [saved, retry] = await Promise.all(replies.map(r => r.json().then(v => v.receipt)));
  expect(saved).toEqual(retry);
  expect(saved).toMatchObject({ profile:"WLS-PY/1", programDigest:py.programDigest, inclusion:"private",publicBlockId:null,
    resultDigest:digest(JSON.stringify({ output:["42"] })) });
  const changed = { ...input("WLS-PY/1","print(43)"), requestId:py.requestId };
  expect((await request(launch,changed)).status).toBe(409);
  const core = input("WLS-CORE/1",WLS_BUILD_SAMPLE);
  const native = (await (await request(launch,core)).json()).receipt;
  expect(native).toMatchObject({ profile:"WLS-CORE/1", programDigest:core.programDigest, inclusion:"private",
    resultDigest:digest(JSON.stringify({ output:["Field defined: double(value) — body awaits invocation","42"],returned:null })) });
  const privateRead = await request(`${owned}?id=${saved.id}`);
  expect(privateRead.headers.get("cache-control")).toBe("no-store");
  expect((await privateRead.json()).receipts).toEqual([saved]);
  expect((await request(`${owned}?id=${saved.id}`,undefined,other)).status).toBe(404);
  expect((await (await request(owned,undefined,other)).json()).receipts).toEqual([]);
  expect((await request(include(saved.id),{ consent:true },other)).status).toBe(404);
  expect((await request(include(saved.id),{ consent:false })).status).toBe(400);
  expect((await pool.query("SELECT id FROM blockchain_blocks")).rows).toEqual([]);
});

it("keeps legacy launches unchanged and admits only explicit supported portable source preparation", async () => {
  const actor = randomUUID();
  workflowActors.add(actor);
  await pool.query("INSERT INTO users VALUES($1,true)", [actor]);
  const walletsBefore = (await pool.query("SELECT * FROM wallets")).rows;
  for (const profile of ["WLS-CORE/1", "WLS-CORE-LAUNCH/2"] as const) {
    const source = `${profile}\nprint(false and missing)`;
    const old = prepareBuild(profile, source);
    expect(() => executePortableBuild(old.program, profile)).toThrow();
    const legacy = { ...input(profile, source), programDigest: digest(old.program) };
    const oldReceipt = (await (await request(launch, legacy, actor)).json()).receipt;
    expect(oldReceipt.programDigest).toBe(digest(old.program));
    const prepared = prepareReviewedBuild(profile, source, sourceVersion);
    const next = { ...legacy, requestId: randomUUID(), sourceCompatibility: sourceVersion, programDigest: digest(prepared.program) };
    expect((await request(launch, { ...next, programDigest: digest(old.program) }, actor)).status).toBe(409);
    const response = await request(launch, next, actor);
    expect(response.status).toBe(200);
    const receipt = (await response.json()).receipt;
    expect(receipt.id).not.toBe(oldReceipt.id);
    expect(receipt).not.toHaveProperty("sourceCompatibility");
    expect(executePortableBuild(prepared.program, profile).result.output).toEqual(["false"]);
    expect((await (await request(launch, next, actor)).json()).receipt).toEqual(receipt);
    for (const unknown of ["future", "", null, 1]) {
      expect((await request(launch, { ...next, sourceCompatibility: unknown }, actor)).status).toBe(400);
    }
    // The service itself also rejects invalid versions before its saved-retry path.
    await expect(new WlsBuildRecords(pool).launch(actor, { ...next, sourceCompatibility: "future" as never })).rejects.toMatchObject({ status: 422 });
    const forbidden = `${profile}\nfield unused() { broadcast("forbidden") }\nprint(false and missing)`;
    expect((await request(launch, { ...next, requestId: randomUUID(), source: forbidden }, actor)).status).toBe(422);
    expect((await (await request(owned + `?id=${oldReceipt.id}`, undefined, actor)).json()).receipts[0]).toEqual(oldReceipt);
  }
  expect((await request(launch, { ...input("WLS-PY/1", "print(42)"), sourceCompatibility: sourceVersion }, actor)).status).toBe(422);
  expect((await pool.query("SELECT * FROM wallets")).rows).toEqual(walletsBefore);
});

it("separates public inclusion, retries a failed append and checks the public chain without private disclosure", async () => {
  const records = (await (await request(owned)).json()).receipts;
  expect(records).toHaveLength(2);
  const [first, second] = records;
  // Force a transaction error before commit; next attempt should use the original private receipt.
  await pool.query("ALTER TABLE blockchain_blocks ADD CONSTRAINT fixture_reject_append CHECK (block_number < 0)");
  expect((await request(include(first.id),{ consent:true }, owner, owner, "https://elsewhere.invalid")).status).toBe(403);
  expect((await request(include(first.id),{ consent:true })).status).toBe(503);
  expect((await (await request(`${owned}?id=${first.id}`)).json()).receipts[0]).toEqual(first);
  expect((await pool.query("SELECT id FROM blockchain_blocks")).rowCount).toBe(0);
  await pool.query("ALTER TABLE blockchain_blocks DROP CONSTRAINT fixture_reject_append");
  const recordsIncluded = await Promise.all([1,2].map(() => request(include(first.id),{ consent:true }).then(r => r.json())));
  expect(recordsIncluded[0]).toEqual(recordsIncluded[1]);
  const included = recordsIncluded[0].receipt;
  expect(included).toMatchObject({ id:first.id,inclusion:"included" });
  const next = (await (await request(include(second.id),{ consent:true })).json()).receipt;
  const publicPage = await fetch(base + "/api/explorer/blocks");
  expect(publicPage.status).toBe(200);
  const publicText = await publicPage.text();
  const blocks = JSON.parse(publicText).items ?? JSON.parse(publicText).records;
  expect(blocks).toHaveLength(2);
  const newest = blocks.find((b: any) => b.id === next.publicBlockId);
  const older = blocks.find((b: any) => b.id === included.publicBlockId);
  expect(newest).toMatchObject({ kind:"wls_build", integrity:"public_linkage_checked",previousHash:older.hash });
  expect(older).toMatchObject({ kind:"wls_build",integrity:"public_linkage_checked",previousHash:"0".repeat(64) });
  const lookup = await fetch(`${base}/api/explorer/blocks/${older.hash}`);
  expect(lookup.status).toBe(200);
  expect((await lookup.json()).block.id).toBe(older.id);
  expect((await fetch(`${base}/api/explorer/blocks/${first.id}`)).status).toBe(404);
  for (const secret of [first.id,second.id,owner,first.resultDigest,second.resultDigest,first.programDigest,second.programDigest,
    "fixture source","WLS-PY/1","WLS-CORE/1"]) expect(publicText).not.toContain(secret);
  expect((await pool.query("SELECT nxt_reward::text,miner_address FROM blockchain_blocks ORDER BY block_number")).rows)
    .toEqual([{ nxt_reward:"0.00000000",miner_address:null },{ nxt_reward:"0.00000000",miner_address:null }]);
  expect((await pool.query("SELECT balance_sats,balance_units FROM wallets")).rows).toEqual([{ balance_sats:"123",balance_units:"456" }]);
  await expect(pool.query(BUILD_BLOCK_INSERT, [randomUUID(),2,"unapproved",null,"[]"])).rejects.toThrow();
});

async function fileDigest(file:string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
async function putFile(requestId:string,id:string,path:string,actor=assetOwner) {
  return fetch(base+assetUrl(requestId,id),{ method:"PUT", headers:{
    "X-Fixture-User":actor,"X-WLS-Build-Owner":actor, Origin:base, "Content-Type":"application/octet-stream",
  }, body:await openAsBlob(path) });
}

it("accepts the independently checked 128 KiB source and 16 MiB private asset, rejects substitutions, and records compact linkage", async () => {
  const build = input(EXTENDED_BUILD_PROFILE,maximumBuildSource());
  const asset = { id:randomUUID(),size:BUILD_ASSET_BYTES,digest:await fileDigest(biggestFile) };
  const bound = { ...build,assets:[asset] };
  const reservation = { requestId:build.requestId,assets:[asset],consent:true };
  expect((await request(launch,{ ...bound,source:build.source+"x" },assetOwner)).status).toBe(422);
  expect((await request(launch,{ ...bound,profile:"WLS-CORE/1" },assetOwner)).status).toBe(422);
  expect((await request(reserve,{ ...reservation,assets:[{ ...asset,size:asset.size+1 }] },assetOwner)).status).toBe(400);
  expect((await request(reserve,{ ...reservation,assets:[asset,{ ...asset,id:randomUUID(),size:1 }] },assetOwner)).status).toBe(400);
  expect((await request(launch,bound,assetOwner)).status).toBe(409);
  storageAvailable = false;
  try { expect((await request(reserve,reservation,assetOwner)).status).toBe(503); }
  finally { storageAvailable = true; }
  expect(await (await request(reserve,reservation,assetOwner)).json()).toEqual({ ready:[] });
  expect((await putFile(build.requestId,asset.id,biggestFile,other)).status).toBe(404);
  expect((await putFile(build.requestId,asset.id,oversizeFile)).status).toBe(413);
  const wrong = join(directory,"substituted.mp4");
  const wrongFile = await open(wrong,"w");
  try { await wrongFile.truncate(BUILD_ASSET_BYTES); } finally { await wrongFile.close(); }
  expect((await putFile(build.requestId,asset.id,wrong)).status).toBe(409);
  expect(await (await request(reserve,reservation,assetOwner)).json()).toEqual({ ready:[] });
  const beforeUpload = performance.now();
  const accepted = await putFile(build.requestId,asset.id,biggestFile);
  const transferMs = performance.now() - beforeUpload;
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  expect(transferChunkPeak).toBeLessThanOrEqual(65_536);
  const ready = (await pool.query("SELECT object_id,generation FROM wls_build_assets WHERE id=$1",[asset.id])).rows[0];
  expect(await fileDigest(objectPath(assetOwner,ready.object_id))).toBe(asset.digest);
  expect(await (await request(reserve,reservation,assetOwner)).json()).toEqual({ ready:[asset.id] });
  expect((await request(launch,build,assetOwner)).status).toBe(409);
  expect((await request(launch,{ ...bound,assets:[{ ...asset,digest:"a".repeat(64) }] },assetOwner)).status).toBe(409);
  const savedFile = await open(objectPath(assetOwner,ready.object_id),"r+");
  try { await savedFile.write(Buffer.from([252]),0,1,0); } finally { await savedFile.close(); }
  expect((await request(launch,bound,assetOwner)).status).toBe(503);
  expect((await (await request(owned,undefined,assetOwner)).json()).receipts).toEqual([]);
  const repairedFixture = await open(objectPath(assetOwner,ready.object_id),"r+");
  try { await repairedFixture.write(Buffer.from([0]),0,1,0); } finally { await repairedFixture.close(); }
  const writesBefore = writes;
  const first = await request(launch,bound,assetOwner);
  expect(first.status,await first.clone().text()).toBe(200);
  await first.arrayBuffer();
  storageAvailable = false; // A saved receipt can be recovered despite a later storage outage.
  let receipt;
  try {
    expect(await (await request(reserve,reservation,assetOwner)).json()).toEqual({ ready:[asset.id] });
    const reply = await request(launch,bound,assetOwner);
    const text = await reply.text();
    expect(text.length).toBeLessThan(1024);
    if (process.env.WLS_BUILD_BENCHMARK === "1") console.info(JSON.stringify({
      assetBytes:asset.size, transferAndStoredVerificationMs:Number(transferMs.toFixed(2)),
      peakIngestChunkBytes:transferChunkPeak, receiptResponseBytes:Buffer.byteLength(text),
    }));
    receipt = JSON.parse(text).receipt;
  } finally { storageAvailable = true; }
  expect(receipt).toMatchObject({ profile:EXTENDED_BUILD_PROFILE,cycles:965,inclusion:"private",
    assets:[{ size:asset.size,digest:asset.digest,disposition:"attached_not_consumed" }] });
  expect(writes).toBe(writesBefore);
  const included = (await (await request(include(receipt.id),{ consent:true },assetOwner)).json()).receipt;
  const publicText = await (await fetch(`${base}/api/explorer/blocks/${included.publicBlockId}`)).text();
  for (const privateDatum of [asset.id,asset.digest,receipt.id,"16777216","synthetic-16mib",assetOwner,ready.object_id])
    expect(publicText).not.toContain(privateDatum);
  expect(JSON.parse(publicText).block).toMatchObject({ kind:"wls_build",integrity:"public_linkage_checked" });

  // Expiry removes bytes without weakening or deleting durable evidence.
  await pool.query("UPDATE wls_build_assets SET expires_at=now()-interval '1 minute' WHERE id=$1",[asset.id]);
  await new WlsBuildAssets(pool,store).sweep();
  expect(existsSync(objectPath(assetOwner,ready.object_id))).toBe(false);
  expect((await (await request(`${owned}?id=${receipt.id}`,undefined,assetOwner)).json()).receipts).toEqual([included]);
},30_000);

it("enforces quota under concurrent reservations, cancels a partial upload, and retries the same unsaved object", async () => {
  const reservation = { requestId:randomUUID(),assets:[{ id:randomUUID(),size:BUILD_ASSET_BYTES,digest:await fileDigest(biggestFile) }],consent:true };
  expect((await request(reserve,reservation,quotaOwner)).status).toBe(200);
  const replies = await Promise.all(Array.from({ length:4 },() => request(reserve,{
    ...reservation,requestId:randomUUID(),assets:[{ ...reservation.assets[0],id:randomUUID() }],
  },quotaOwner)));
  expect(replies.map(r => r.status).sort()).toEqual([200,200,200,429]);
  const id = reservation.assets[0].id;
  const path = assetUrl(reservation.requestId,id);
  const startedUpload = new Promise<void>(resolve => { activeUpload = resolve; });
  const requestPart = rawHttp(base+path,{ method:"PUT",headers:{
    "X-Fixture-User":quotaOwner,"X-WLS-Build-Owner":quotaOwner, "Content-Length":String(BUILD_ASSET_BYTES),
    "Content-Type":"application/octet-stream",Origin:base,
  }});
  requestPart.on("error",()=>{});
  requestPart.write(Buffer.alloc(192*1024));
  await startedUpload;
  activeUpload = undefined;
  let conflicting: Response;
  try { conflicting = await putFile(reservation.requestId,id,biggestFile,quotaOwner); }
  finally { requestPart.destroy(); }
  expect(conflicting.status).toBe(429);
  await expect.poll(async () => (await pool.query("SELECT state FROM wls_build_assets WHERE id=$1",[id])).rows[0]?.state).toBe("pending");
  const recovered = await putFile(reservation.requestId,id,biggestFile,quotaOwner);
  expect(recovered.status,await recovered.clone().text()).toBe(200);
  expect(await (await request(reserve,reservation,quotaOwner)).json()).toEqual({ ready:[id] });
},30_000);

it("limits concurrent launch checks without reading an unadmitted file", async () => {
  const actors = [owner, other, ...Object.values(browserActors)];
  for (const actor of Object.values(browserActors)) await pool.query("INSERT INTO users VALUES($1,true) ON CONFLICT DO NOTHING",[actor]);
  const f = join(directory,"synthetic-short.bin");
  const file = await open(f,"w");
  try { await file.writeFile(Buffer.from("private build evidence")); } finally { await file.close(); }
  const size = Buffer.byteLength("private build evidence"), digest = await fileDigest(f);
  const inputs = actors.map(actor => ({ actor, ...input("WLS-CORE/1",WLS_BUILD_SAMPLE),
    assets:[{ id:randomUUID(),size,digest }] }));
  for (const item of inputs) {
    expect((await request(reserve,{ requestId:item.requestId,assets:item.assets,consent:true },item.actor)).status).toBe(200);
    expect((await putFile(item.requestId,item.assets[0].id,f,item.actor)).status).toBe(200);
  }
  let reads = 0;
  const onRead = new Promise<void>(resolve => { beforeRead = () => { if (++reads === 4) resolve(); }; });
  // Hold completed verification at the shared database write boundary; no asynchronous mock launch.
  const db = await pool.connect();
  let launches: Promise<Response>[] = [];
  try {
    await db.query("BEGIN");
    await db.query("LOCK TABLE wls_build_receipts IN SHARE MODE");
    const start = ({actor,...payload}:(typeof inputs)[number]) => request(launch,payload,actor);
    launches = inputs.slice(0,4).map(start);
    await Promise.race([onRead,new Promise<never>((_,reject) => setTimeout(() => reject(new Error("Four launch checks did not start")),2_000).unref())]);
    expect((await start(inputs[4])).status).toBe(503);
    expect(reads).toBe(4);
  } finally { beforeRead = undefined; await db.query("ROLLBACK"); db.release(); }
  expect((await Promise.all(launches)).map(reply => reply.status)).toEqual([200,200,200,200]);
},15_000);

const engines = ["chromium","firefox","webkit"] as const;
it("exports the exact private program only by owner consent, without changing its receipt or signing earlier records", async () => {
  const source = "print(432 // 2)";
  const program = JSON.stringify({profile:"WLS-PY/1",instructions:compilePythonWavelength(translatePython(source))});
  const archived = (await (await request(launch, input("WLS-PY/1",source),proofOwner)).json()).receipt;
  const exportPath = (id:string) => `/api/wls/builds/${id}/portable-proof`;
  const body = {program, consent:true};
  expect((await request(exportPath(archived.id),body,proofOwner)).status).toBe(404);
  await new Promise(resolve => setTimeout(resolve, 3));
  portableIssuer = fixturePortableIssuer();
  try {
    expect((await request(exportPath(archived.id),body,proofOwner)).status).toBe(404);
    const reply = await request(launch, input("WLS-PY/1",source),proofOwner);
    expect(reply.status).toBe(200);
    const {receipt} = await reply.json();
    expect((await request(exportPath(receipt.id),body,other)).status).toBe(404);
    expect((await request(exportPath(receipt.id),body,proofOwner,other)).status).toBe(409);
    expect((await request(exportPath(receipt.id),{...body,consent:false},proofOwner)).status).toBe(400);
    expect((await request(exportPath(receipt.id),body,proofOwner,proofOwner,"https://other.invalid")).status).toBe(403);
    expect((await request(exportPath(receipt.id),{...body,program:program + " "},proofOwner)).status).toBe(422);
    const exported = await request(exportPath(receipt.id),body,proofOwner);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("no-store");
    const {proof} = await exported.json();
    expect(proof).not.toContain(proofOwner);
    expect(proof).not.toContain(receipt.id);
    expect(proof).not.toContain(source);
    const view = await verifyPortableProof(proof,{[portableIssuer.keyId]:portableIssuer.pin});
    expect(view).toMatchObject({kind:"build",issuer:"pilot",inclusion:"not-claimed",program,resultDigest:receipt.resultDigest});
    expect(digest(JSON.stringify(executeCompiledPythonWls(view.program!).result))).toBe(receipt.resultDigest);
    const read = await (await request(`${owned}?id=${receipt.id}`,undefined,proofOwner)).json();
    expect(read.receipts).toEqual([receipt]);
    const linkPath = (id:string) => `/api/wls/builds/${id}/block-link`;
    expect((await request(linkPath(receipt.id),{consent:true},proofOwner)).status).toBe(404);
    const included = (await (await request(include(receipt.id),{consent:true},proofOwner)).json()).receipt;
    expect(included.blockLinkAvailable).toBe(true);
    for (const [actor, consent, status] of [[other,true,404],[proofOwner,false,400]] as const)
      expect((await request(linkPath(receipt.id),{consent},actor)).status).toBe(status);
    const linkResponse = await request(linkPath(receipt.id),{consent:true},proofOwner);
    expect(linkResponse.status).toBe(200);
    expect(linkResponse.headers.get("cache-control")).toBe("no-store");
    const {link} = await linkResponse.json();
    const binding = await checkBuildBlockLink(link,view.buildLinkClaim!);
    const publicResponse = await fetch(`${base}/api/explorer/blocks/${included.publicBlockId}`);
    expect(publicResponse.status).toBe(200);
    const publicText = await publicResponse.text();
    const block = JSON.parse(publicText).block;
    expect(block).toMatchObject({version:2, blockNumber:binding.number, hash:binding.hash, proofCommitment:binding.commitment});
    const evidence = JSON.parse(link);
    expect(Object.keys(evidence).sort()).toEqual(["block","opening","schema"]);
    for (const privateValue of [proofOwner, receipt.id, program, receipt.programDigest, receipt.resultDigest]) {
      expect(link).not.toContain(privateValue);
      expect(publicText).not.toContain(privateValue);
    }
    expect(publicText).not.toContain(evidence.opening);
    expect(publicText).not.toContain(view.buildLinkClaim!.receiptTag);
    await expect(checkBuildBlockLink(portableCanonical({...evidence,opening:"0".repeat(64)}),view.buildLinkClaim!))
      .rejects.toThrow("does not commit");
    await expect(checkBuildBlockLink(portableCanonical({...evidence,block:{...evidence.block,number:binding.number+1}}),view.buildLinkClaim!))
      .rejects.toThrow("recorded hash");
    const repeated = (await (await request(launch,input("WLS-PY/1",source),proofOwner)).json()).receipt;
    const repeatedExport = await (await request(exportPath(repeated.id),body,proofOwner)).json();
    const repeatedView = await verifyPortableProof(repeatedExport.proof,{[portableIssuer.keyId]:portableIssuer.pin});
    expect(repeatedView.resultDigest).toBe(view.resultDigest);
    expect(repeatedView.buildLinkClaim!.receiptTag).not.toBe(view.buildLinkClaim!.receiptTag);
    await expect(checkBuildBlockLink(link,repeatedView.buildLinkClaim!)).rejects.toThrow("does not commit");
    const legacy = (await (await request(include(archived.id),{consent:true},proofOwner)).json()).receipt;
    expect(legacy.inclusion).toBe("included");
    expect(legacy.blockLinkAvailable).toBeUndefined();
    expect((await request(linkPath(archived.id),{consent:true},proofOwner)).status).toBe(404);
  } finally {portableIssuer = undefined;}
});

it("connects every supported profile to the exact receipt proof and optional public block", async () => {
  portableIssuer = fixturePortableIssuer();
  const walletBefore = (await pool.query("SELECT * FROM wallets ORDER BY id")).rows;
  try {
    for (const profile of BUILD_PROFILES) {
      const actor = randomUUID();
      workflowActors.add(actor);
      await pool.query("INSERT INTO users VALUES($1,true)", [actor]);
      const source = profile === "WLS-PY/1" ? "# WLS-PY/1\nprint(2 + 3)" :
        profile === "WLS-CORE/1" ? WLS_BUILD_SAMPLE : profile === "WLS-CORE-TEXT/1" ?
        'WLS-CORE-TEXT/1\nprint(text_code_sum("Kia ora", 0, text_length("Kia ora"), 128))' : extendedBuildSample;
      const prepared = prepareReviewedBuild(profile, source);
      const response = await request(launch, input(profile, source), actor);
      expect(response.status).toBe(200);
      const {receipt} = await response.json();
      expect(receipt.inclusion).toBe("private");
      const exportPath = `/api/wls/builds/${receipt.id}/portable-proof`;
      const exported = await request(exportPath, {program: prepared.program, consent: true}, actor);
      expect(exported.status).toBe(200);
      const {proof} = await exported.json();
      const view = await verifyPortableProof(proof, {[portableIssuer.keyId]: portableIssuer.pin});
      expect(view.profile).toBe(profile);
      expect(executePortableBuild(view.program!, profile)).toEqual(prepared.run());
      expect((await (await request(`${owned}?id=${receipt.id}`, undefined, actor)).json()).receipts[0].inclusion).toBe("private");
      const inclusion = await request(include(receipt.id), {consent: true}, actor);
      expect(inclusion.status).toBe(200);
      expect((await inclusion.json()).receipt.blockLinkAvailable).toBe(true);
      const linkResponse = await request(`/api/wls/builds/${receipt.id}/block-link`, {consent: true}, actor);
      expect(linkResponse.status).toBe(200);
      const {link} = await linkResponse.json();
      expect((await checkBuildBlockLink(link, view.buildLinkClaim!)).hash).toMatch(/^[a-f0-9]{64}$/);
      await expect(checkBuildBlockLink(link, {...view.buildLinkClaim!, receiptTag: "0".repeat(64)})).rejects.toThrow();
      expect((await request(exportPath, {program: prepared.program, consent: true}, other)).status).toBe(404);
      expect((await request(exportPath, {program: prepared.program, consent: false}, actor)).status).toBe(400);
    }
    expect((await pool.query("SELECT * FROM wallets ORDER BY id")).rows).toEqual(walletBefore);
  } finally { portableIssuer = undefined; }
});

it("exports reloaded Photonic Ledger demonstration blocks, including a full 4,096-character entry, through the shared build proof workflow", async () => {
  portableIssuer = fixturePortableIssuer();
  const walletBefore = (await pool.query("SELECT * FROM wallets ORDER BY id")).rows;
  const blocksBefore = (await pool.query("SELECT count(*)::int AS n FROM blockchain_blocks")).rows[0].n;
  try {
    const actor = randomUUID();
    workflowActors.add(actor);
    await pool.query("INSERT INTO users VALUES($1,true)", [actor]);
    // Build on one "visit", then rebuild from the saved payloads and times as a reload does.
    const commits = [{payload: "Kia ora", timestamp: 1796191568000}, {payload: 'He said "kia ora" 🌊', timestamp: 1796191569000},
      {payload: 'Wave agreement 🌊 "kia ora"\\ '.repeat(160).slice(0, 4096), timestamp: 1796191570000}];
    expect(commits[2].payload.length).toBe(4096);
    const first = new LambdaStateMachine(), reloaded = new LambdaStateMachine();
    for (const machine of [first, reloaded]) for (const c of commits) {
      const tx = machine.compileTransaction(c.payload); tx.timestamp = c.timestamp; machine.commitBlock([tx]);
    }
    expect(reloaded.getChain()).toEqual(first.getChain());
    for (const index of [2, 3]) {
      const plan = planLedgerBlockProof(reloaded.getChain(), index);
      if (!plan.ok) throw new Error(plan.reason);
      const prepared = prepareReviewedBuild(LEDGER_PROOF_PROFILE, plan.source);
      expect(prepared.program).toBe(plan.program);
      const response = await request(launch, input(LEDGER_PROOF_PROFILE, plan.source), actor);
      expect(response.status).toBe(200);
      const {receipt} = await response.json();
      expect(receipt.inclusion).toBe("private");
      expect(receipt.profile).toBe("WLS-CORE-TEXT/1");
      const exported = await request(`/api/wls/builds/${receipt.id}/portable-proof`, {program: plan.program, consent: true}, actor);
      expect(exported.status).toBe(200);
      const {proof} = await exported.json();
      const view = await verifyPortableProof(proof, {[portableIssuer.keyId]: portableIssuer.pin});
      expect(view).toMatchObject({kind: "build", profile: "WLS-CORE-TEXT/1", inclusion: "not-claimed", program: plan.program});
      const replay = executePortableBuild(view.program!, LEDGER_PROOF_PROFILE);
      expect(replay).toEqual(prepared.run());
      const block = reloaded.getChain()[index], printed = JSON.parse(replay.result.output.at(-1)!);
      expect(printed).toMatchObject({kind: "photonic-ledger-demonstration-block", blockIndex: index,
        storedAnchorNm: block.blockWavelengthAnchor, storedAnchorMatches: true, coherent: block.isValidated});
      expect(printed.transactions.t0.payload).toBe(commits[index - 1].payload);
      expect(proof).not.toContain(block.transactions[0].txId);
      expect(proof).not.toContain(String(commits[index - 1].timestamp));
    }
    expect((await pool.query("SELECT count(*)::int AS n FROM blockchain_blocks")).rows[0].n).toBe(blocksBefore);
    expect((await pool.query("SELECT * FROM wallets ORDER BY id")).rows).toEqual(walletBefore);
  } finally { portableIssuer = undefined; }
});

it.runIf(["1", "chromium", "all"].includes(process.env.WLS_BUILD_BROWSER ?? ""))(
  "carries the explicit preparation choice from both real editors through the route and service", async () => {
    const { build } = await import("esbuild");
    const { chromium } = await import("playwright-core");
    browserBundle = (await build({ entryPoints: ["tests/browser/wls-build-entry.tsx"], bundle: true, write: false,
      jsx: "automatic", format: "esm", loader: { ".svg": "dataurl", ".css": "empty" },
      define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "true" },
      alias: { "@": join(process.cwd(), "client/src"), "@shared": join(process.cwd(), "shared") } })).outputFiles[0].text;
    const actor = randomUUID();
    workflowActors.add(actor);
    await pool.query("INSERT INTO users VALUES($1,true)", [actor]);
    const browser = await chromium.launch({ env: browserEnvironment("chromium"),
      ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await context.addCookies([{ name: "wls_fixture_actor", value: actor, url: base }]);
      await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      for (const editor of ["vm", "compiler"] as const) {
        const profile = editor === "vm" ? "WLS-CORE/1" : "WLS-CORE-LAUNCH/2";
        const source = `${profile}\nprint(false and missing)`;
        await page.goto(base + (editor === "vm" ? "/wnsp-vm" : "/wavelength-lang"));
        if (editor === "compiler") await page.getByRole("button", { name: "Compiler → Bytecode" }).click();
        await page.getByTestId(editor === "vm" ? "textarea-vm-source" : "textarea-compiler-source").fill(source);
        if (editor === "vm") await page.getByRole("button", { name: "Compile & Load" }).click();
        else await page.getByTestId("button-compile").click();
        const choice = page.getByTestId("input-portable-source");
        expect(await choice.isChecked()).toBe(false);
        const consent = page.getByRole("checkbox", { name: /I reviewed the compiled instructions/ });
        await consent.check();
        await choice.check();
        expect(await consent.isChecked()).toBe(false);
        const expected = prepareReviewedBuild(profile, source, sourceVersion);
        expect(await page.locator("pre").filter({ hasText: expected.program }).count()).toBe(1);
        await consent.check();
        const responsePromise = page.waitForResponse(r => new URL(r.url()).pathname === launch);
        await page.getByRole("button", { name: "Launch build", exact: true }).click();
        const response = await responsePromise;
        expect(response.status()).toBe(200);
        expect(response.request().postDataJSON()).toMatchObject({
          source, profile, sourceCompatibility: sourceVersion, consent: true, programDigest: digest(expected.program),
        });
        const receipt = (await response.json()).receipt;
        await page.getByRole("link", { name: "Open in My receipts" }).waitFor();
        expect(await choice.isDisabled()).toBe(true);
        expect(receipt.programDigest).toBe(digest(expected.program));
        expect(receipt.resultDigest).toBe(digest(JSON.stringify(executePortableBuild(expected.program, profile).result)));
        expect((await (await request(owned + `?id=${receipt.id}`, undefined, actor)).json()).receipts).toEqual([receipt]);
      }
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  }, 90_000);

function browserEnvironment(engine: (typeof engines)[number]) {
  const env = Object.fromEntries(["HOME","PATH","TMPDIR","XDG_CACHE_HOME","LANG"]
    .filter(key => process.env[key]).map(key => [key,process.env[key]!]));
  if (engine === "chromium" || !existsSync("/nix/store")) return env;
  const host = JSON.parse(execFileSync("nix-instantiate",["--eval","--strict","--json","scripts/browser-host-libraries.nix"],
    { encoding:"utf8",timeout:30_000 }));
  for (const path of [...host.libraryPath.split(":"),host.eglVendor,host.drivers])
    if (!existsSync(path)) throw new Error(`Host browser dependency is not realised: ${path}`);
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  return { ...env, LD_LIBRARY_PATH:host.libraryPath, LIBGL_ALWAYS_SOFTWARE:"1", EGL_PLATFORM:"surfaceless",
    __EGL_VENDOR_LIBRARY_FILENAMES:host.eglVendor, LIBGL_DRIVERS_PATH:host.drivers };
}
it.runIf(["1", "chromium", "all"].includes(process.env.WLS_BUILD_BROWSER ?? ""))(
  "launches and exports all supported VM and compiler examples through the actual shared controls", async () => {
    const {build} = await import("esbuild");
    const {chromium} = await import("playwright-core");
    browserBundle = (await build({entryPoints: ["tests/browser/wls-build-entry.tsx"], bundle: true, write: false,
      jsx: "automatic", format: "esm", loader: {".svg": "dataurl", ".css": "empty"},
      define: {"process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "true"},
      alias: {"@": join(process.cwd(), "client/src"), "@shared": join(process.cwd(), "shared")}})).outputFiles[0].text;
    const browser = await chromium.launch({env: browserEnvironment("chromium"),
      ...(existsSync("/repl/tools/bin/chromium") ? {executablePath: "/repl/tools/bin/chromium"} : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"]});
    portableIssuer = fixturePortableIssuer();
    try {
      const context = await browser.newContext({viewport: {width: 1024, height: 900}, serviceWorkers: "block"});
      await context.addCookies([{name: "wls_fixture_actor", value: proofOwner, url: base}]);
      const forbidden: string[] = [], errors: string[] = [];
      await context.route("**/*", async route => {
        if (new URL(route.request().url()).origin !== base) {
          forbidden.push(route.request().url()); await route.abort();
        } else await route.continue();
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      for (const path of ["/wnsp-vm", "/wavelength-lang"]) for (const [profile, label] of [
        ["WLS-PY/1", "Python build example"], ["WLS-CORE/1", "Pure build example"],
        ["WLS-CORE-LAUNCH/2", "Extended build example"],
      ] as const) {
        const actor = randomUUID();
        workflowActors.add(actor);
        await pool.query("INSERT INTO users VALUES($1,true)", [actor]);
        await context.addCookies([{name: "wls_fixture_actor", value: actor, url: base}]);
        await page.goto(base + path);
        if (path === "/wnsp-vm") {
          await page.getByRole("button", {name: label, exact: true}).click();
          await page.getByRole("button", {name: "Compile & Load"}).click();
        } else {
          if (profile === "WLS-PY/1") {
            await page.getByRole("button", {name: "Transpiler", exact: true}).click();
            await page.getByTestId("textarea-source").fill("print(2 + 3)");
            await page.getByTestId("button-transpile").click();
            await page.getByTestId("button-transpiler-to-compiler").click();
          } else {
            await page.getByRole("button", {name: "Compiler → Bytecode", exact: true}).click();
            await page.getByRole("button", {name: label, exact: true}).click();
          }
          await page.getByTestId("button-compile").click();
        }
        const launchRegion = page.getByRole("region", {name: "Launch build", exact: true});
        await launchRegion.getByText(`Launch build · ${profile}`, {exact: true}).waitFor();
        await launchRegion.getByRole("checkbox", {name: /reviewed the compiled instructions/}).check();
        await launchRegion.getByRole("button", {name: "Launch build", exact: true}).click();
        await launchRegion.getByText(/VM run completed · Receipt recorded/).waitFor();
        await launchRegion.getByRole("checkbox", {name: /I agree to export/}).check();
        const download = page.waitForEvent("download").catch(() => null);
        const exportReply = page.waitForResponse(r => r.url().endsWith("/portable-proof") && r.request().method() === "POST");
        await launchRegion.getByRole("button", {name: "Download private WLS proof", exact: true}).click();
        const reply = await exportReply;
        expect(reply.status(), `${profile}: ${reply.status() === 200 ? "export accepted" : await reply.text()}`).toBe(200);
        const downloaded = await download;
        expect(downloaded, `${profile}: accepted proof must download`).not.toBeNull();
        const text = readFileSync((await downloaded!.path())!, "utf8");
        const view = await verifyPortableProof(text, {[portableIssuer.keyId]: portableIssuer.pin});
        expect(view.profile).toBe(profile);
        expect(executePortableBuild(view.program!, profile).cycles).toBe(view.cycles);
        expect(await launchRegion.getByRole("link", {name: "Open WLS Verifier", exact: true}).getAttribute("href")).toBe("/wls-verifier/");
        await launchRegion.getByRole("link", {name: "Continue to Explorer", exact: true}).click();
        await page.getByRole("link", {name: "Open in WLS Verifier", exact: true}).waitFor();
        await page.getByRole("checkbox", {name: /Include a public commitment/}).check();
        await page.getByRole("button", {name: "Include in NexusOS block", exact: true}).click();
        await page.getByRole("button", {name: "Download WLS block link", exact: true}).waitFor();
        const linkDownload = page.waitForEvent("download");
        await page.getByRole("button", {name: "Download WLS block link", exact: true}).click();
        const link = readFileSync((await (await linkDownload).path())!, "utf8");
        expect((await checkBuildBlockLink(link, view.buildLinkClaim!)).hash).toMatch(/^[a-f0-9]{64}$/);
      }
      expect(forbidden).toEqual([]);
      expect(errors).toEqual([]);
      await context.close();
    } finally { portableIssuer = undefined; await browser.close(); }
  }, 90_000);

for (const engine of engines) {
it.runIf(process.env.WLS_BUILD_BROWSER === "all" || process.env.WLS_BUILD_BROWSER === engine ||
  (engine === "chromium" && process.env.WLS_BUILD_BROWSER === "1"))(`launches from both actual editors and inspects saved evidence in native ${engine}`, async () => {
  const { build } = await import("esbuild");
  const playwright = await import("playwright-core");
  browserBundle = (await build({ entryPoints:["tests/browser/wls-build-entry.tsx"], bundle:true, write:false, jsx:"automatic",format:"esm",
    loader:{ ".svg":"dataurl", ".css":"empty" }, define:{ "process.env.NODE_ENV":'"production"', "import.meta.env.DEV":"true" },
    alias:{ "@":join(process.cwd(),"client/src"), "@shared":join(process.cwd(),"shared") } })).outputFiles[0].text;
  const browser = await playwright[engine].launch({ env:browserEnvironment(engine), ...(engine === "chromium" ? {
    ...(existsSync("/repl/tools/bin/chromium") ? { executablePath:"/repl/tools/bin/chromium" } : {}),
    args:["--no-sandbox","--disable-dev-shm-usage"] } : {}) });
  try {
    const context = await browser.newContext({ viewport:{ width:390,height:844 },serviceWorkers:"block" });
    const blocked: string[] = [], errors: string[] = [], launches: string[] = [], exports: string[] = [];
    let inclusionWrites = 0, assetUploads = 0, reservations = 0;
    await pool.query("INSERT INTO users VALUES($1,true) ON CONFLICT DO NOTHING",[browserActors[engine]]);
    await context.addCookies([{ name:"wls_fixture_actor",value:browserActors[engine],url:base }]);
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) { blocked.push(url.origin); await route.abort(); return; }
      if (url.pathname === launch) {
        const body = route.request().postDataJSON();
        launches.push(body.requestId);
        if (launches.length === 1 || (launches.length === 3 && body.assets?.length === 1)) {
          const settled = await route.fetch();
          expect(settled.status()).toBe(200);
          await route.abort();
          return;
        }
      }
      if (route.request().method() === "PUT" && url.pathname.startsWith("/api/wls/builds/assets/")) assetUploads++;
      if (url.pathname === reserve) reservations++;
      if (url.pathname.endsWith("/portable-proof")) exports.push(url.pathname);
      if (url.pathname.endsWith("/include")) inclusionWrites++;
      await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base + "/wnsp-vm");
    await page.getByTestId("textarea-vm-source").fill(localOnlyCore);
    await page.getByRole("button",{ name:"Compile & Load" }).click();
    await page.getByText(localOnlyDiagnostic, { exact:false }).waitFor();
    expect(await page.getByRole("button",{ name:"Launch build",exact:true }).count()).toBe(0);
    expect(await page.getByLabel("Private build attachments").count()).toBe(0);
    await page.getByTestId("button-vm-run").click();
    await page.getByText("42", { exact:true }).waitFor();
    expect([reservations, assetUploads, launches.length]).toEqual([0,0,0]);

    await page.goto(base + "/ce-se-pipeline");
    await page.getByTestId("code-input").fill("print(41 + 1)");
    await page.getByTestId("btn-run-all").click();
    await page.locator('[data-testid="python-output"]', { hasText:"42" }).waitFor();
    expect(launches).toEqual([]);
    const consent = page.getByRole("checkbox",{ name:/I reviewed the compiled instructions/ });
    const proofDownload = page.getByRole("button",{ name:"Download private WLS proof" });
    expect(await proofDownload.isDisabled()).toBe(true);
    await page.getByText(/Run All alone does not record one/).waitFor();
    await consent.check();
    await page.getByTestId("code-input").fill("print(40 + 2)");
    await page.getByTestId("btn-compile").click();
    expect(await consent.isChecked()).toBe(false);
    await consent.check();
    portableIssuer = fixturePortableIssuer();
    await page.getByRole("button",{ name:"Launch build",exact:true }).click();
    await page.getByRole("button",{ name:"Retry same build" }).click();
    const proofConsent = page.getByRole("checkbox",{ name:/I agree to export the exact compiled program/ });
    await proofConsent.waitFor();
    expect(await proofDownload.isDisabled()).toBe(true);
    const continueToExplorer = page.getByRole("link",{ name:"Continue to Explorer" });
    expect(await continueToExplorer.count()).toBe(0);
    await proofConsent.check();
    const [savedProof] = await Promise.all([page.waitForEvent("download"), proofDownload.click()]);
    expect(savedProof.suggestedFilename()).toBe("wls-private-build.wlsproof");
    const proofPath = await savedProof.path();
    const portableText = readFileSync(proofPath!, "utf8");
    const pins = {[portableIssuer.keyId]:portableIssuer.pin};
    const view = await verifyPortableProof(portableText, pins);
    expect(executeCompiledPythonWls(view.program!).result.output).toEqual(["42"]);
    expect(inclusionWrites).toBe(0);
    await continueToExplorer.waitFor();
    expect(await continueToExplorer.getAttribute("href")).toBe(await page.getByRole("link",{ name:"Open in My receipts" }).getAttribute("href"));
    await continueToExplorer.click();
    await page.getByText("Receipt recorded", { exact:true }).waitFor();
    expect(launches[0]).toEqual(launches[1]);
    expect(inclusionWrites).toBe(0);
    const pythonUrl = page.url();
    expect(new URL(pythonUrl).search).toBe("?view=mine");
    expect(new URL(pythonUrl).hash).toMatch(/^#build=/);
    const exportedId = new URL(pythonUrl).hash.slice("#build=".length);
    expect(exports).toEqual([`/api/wls/builds/${exportedId}/portable-proof`]);
    await page.getByText(view.resultDigest!, { exact:true }).waitFor();
    await page.reload();
    await page.getByText("Receipt recorded",{ exact:true }).waitFor();
    const includeConsent = page.getByRole("checkbox",{ name:/Include a public commitment/ });
    const includeButton = page.getByRole("button",{ name:"Include in NexusOS block" });
    expect(await includeConsent.isChecked()).toBe(false);
    expect(await includeButton.isDisabled()).toBe(true);
    await includeConsent.check();
    await includeButton.click();
    const [linkFile] = await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Download WLS block link"}).click()]);
    expect(linkFile.suggestedFilename()).toBe("wls-build-block-link.wlslink");
    const browserLink = await checkBuildBlockLink(readFileSync((await linkFile.path())!,"utf8"),view.buildLinkClaim!);
    portableIssuer = undefined;
    await page.getByRole("link",{ name:"Inspect public build block" }).click();
    await page.getByText("WLS build launch · non-financial",{ exact:true }).first().waitFor();
    await page.getByText("Public linkage checked",{ exact:true }).first().waitFor();
    await page.getByText(browserLink.commitment,{exact:true}).waitFor();
    await page.getByText(browserLink.hash,{exact:true}).waitFor();
    expect(inclusionWrites).toBe(1);
    expect(await verifyPortableProof(portableText, pins)).toEqual(view);

    await page.goto(base + "/wavelength-lang");
    await page.getByRole("button",{ name:"Compiler → Bytecode" }).click();
    await page.getByTestId("textarea-compiler-source").fill(maximumBuildSource());
    await page.getByTestId("button-compile").click();
    await page.getByTestId("button-open-in-vm").click();
    await consent.check();
    const fileInput = page.getByLabel("Private build attachments");
    await fileInput.setInputFiles(oversizeFile);
    await page.getByText("Choose up to four non-empty files, no more than 16 MiB total.").waitFor();
    expect(await consent.isChecked()).toBe(false);
    await fileInput.setInputFiles(biggestFile);
    await page.getByText("Selected locally; not uploaded",{ exact:false }).waitFor();
    await page.locator("summary",{ hasText:"Reviewed SHA-256" }).click();
    await page.getByText(await fileDigest(biggestFile),{ exact:true }).waitFor();
    await consent.check();
    await page.getByRole("button",{ name:"Launch build",exact:true }).click();
    await page.getByRole("button",{ name:"Retry same build" }).click();
    await page.getByRole("link",{ name:"Open in My receipts" }).click();
    await page.getByRole("heading",{ name:"WLS-CORE-LAUNCH/2 build" }).waitFor();
    await page.getByText("1 verified private attachment · attached, not consumed by the VM").waitFor();
    expect(launches).toHaveLength(4);
    expect(launches[2]).toBe(launches[3]);
    expect(assetUploads).toBe(1);
    expect(inclusionWrites).toBe(1);

    const independent = await browser.newContext({ serviceWorkers:"block" });
    await independent.addCookies([{ name:"wls_fixture_actor",value:owner,url:base }]);
    const pageOther = await independent.newPage();
    await pageOther.goto(pythonUrl);
    await pageOther.getByText("No matching build receipt for this account.").waitFor();
    expect(await pageOther.getByText("Receipt recorded",{ exact:true }).count()).toBe(0);
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
  } finally { portableIssuer = undefined; await browser.close(); }
}, 90_000);
}
