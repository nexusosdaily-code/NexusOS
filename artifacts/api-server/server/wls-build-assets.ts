import { randomUUID } from "node:crypto";
import { Writable, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Pool, PoolClient } from "pg";
import { BUILD_ASSET_OWNER_BYTES, BUILD_ASSET_OWNER_COUNT, hasValidBuildAssets, type BuildAssetBinding } from "@shared/wls-build-contract";
import type { VaultBlobStore } from "./wave-vault-storage";
import { VaultByteStream, VaultError } from "./wave-vault-streams";
import { WlsBuildError } from "./wls-build-error";

type Asset = { id: string; size: number; digest: string; object_id: string | null; generation: string | null;
  state: "pending" | "uploading" | "ready" | "attached" | "retry" | "expired"; expires_at: Date };
const retry = () => new WlsBuildError("An attachment was not saved. Retry after the upload check finishes.", 409);
const unavailable = () => new WlsBuildError("Verified private attachment storage is unavailable.", 503);
const columns = "id,size,digest,object_id,generation,state,expires_at";
export const canonicalAssets = (assets: readonly BuildAssetBinding[]) => assets
  .map(({ id, size, digest }) => ({ id, size, digest })).sort((a,b) => a.id.localeCompare(b.id, "en"));
function sameManifest(rows: ReadonlyArray<BuildAssetBinding>, expected: BuildAssetBinding[]) {
  return JSON.stringify(canonicalAssets(rows)) === JSON.stringify(expected);
}
export const lockBuildOwner = (c: PoolClient, owner: string) =>
  c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,14361))", [owner]);

async function checkStoredAsset(blobs: VaultBlobStore, owner: string, row: Asset, generation: string, signal: AbortSignal) {
  await pipeline(blobs.read(owner,row.object_id!,generation), new VaultByteStream(row.size,row.digest),
    new Writable({ write(_chunk,_encoding,done) { done(); } }), { signal });
}

export async function attachBuildAssets(c: PoolClient, owner: string, request: string, expected: BuildAssetBinding[], blobs?: VaultBlobStore) {
  if (!expected.length) {
    if ((await c.query("SELECT id FROM wls_build_assets WHERE owner_id=$1 AND request_id=$2 LIMIT 1", [owner,request])).rowCount)
      throw new WlsBuildError("The reviewed launch omitted its reserved attachments",409);
    return;
  }
  const rows = (await c.query<Asset>(`SELECT ${columns} FROM wls_build_assets
    WHERE owner_id=$1 AND request_id=$2 AND expires_at>now() ORDER BY id FOR UPDATE`, [owner,request])).rows;
  if (!sameManifest(rows,expected) || rows.some(r => r.state !== "ready" || !r.object_id || !r.generation)) throw retry();
  const signal = AbortSignal.timeout(25_000);
  try {
    if (!blobs || !await blobs.ready()) throw unavailable();
    for (const row of rows) await checkStoredAsset(blobs,owner,row,row.generation!,signal);
  } catch {
    throw new WlsBuildError("The saved attachment bytes could not be verified at launch. No receipt was created.",503);
  }
  await c.query(`UPDATE wls_build_assets SET state='attached', expires_at=now()+interval '7 days'
    WHERE owner_id=$1 AND request_id=$2`, [owner,request]);
}

export class WlsBuildAssets {
  private active = new Set<string>();
  private sweeping = false;
  constructor(private pool: Pick<Pool,"connect" | "query">, private blobs: VaultBlobStore) {}

  private async transaction<T>(work: (c: PoolClient) => Promise<T>) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      const result = await work(c);
      await c.query("COMMIT"); return result;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  async reserve(owner: string, request: string, manifest: BuildAssetBinding[]) {
    if (!manifest.length || !hasValidBuildAssets(manifest)) throw new WlsBuildError("Invalid attachment manifest");
    const assets = canonicalAssets(manifest);
    return this.transaction(async c => {
      if (!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR SHARE",[owner])).rowCount)
        throw new WlsBuildError("An active signed-in account is required",403);
      await lockBuildOwner(c,owner);
      const committed = (await c.query(`SELECT asset_manifest FROM wls_build_receipts WHERE owner_id=$1 AND request_id=$2`, [owner,request])).rows[0];
      if (committed) {
        if (!committed.asset_manifest || !sameManifest(committed.asset_manifest,assets)) throw new WlsBuildError("A different build is already saved",409);
        return { ready: assets.map(a => a.id) };
      }
      const rows = (await c.query<Asset>(`SELECT ${columns} FROM wls_build_assets
        WHERE owner_id=$1 AND request_id=$2 ORDER BY id FOR UPDATE`, [owner,request])).rows;
      if (rows.length) {
        if (!sameManifest(rows,assets)) throw new WlsBuildError("The attachment selection changed",409);
        if (rows.some(r => r.state === "expired" || (r.expires_at.getTime() <= Date.now() && r.state !== "retry")))
          throw new WlsBuildError("These staged attachments expired. Select the files again and review the build.",409);
        return { ready: rows.filter(r => r.state === "ready").map(r => r.id) };
      }
      if (!await this.blobs.ready()) throw unavailable();
      const usage = (await c.query(`SELECT count(*)::int AS count,COALESCE(sum(size),0)::int AS bytes
        FROM wls_build_assets WHERE owner_id=$1`, [owner])).rows[0];
      if (usage.count + assets.length > BUILD_ASSET_OWNER_COUNT || usage.bytes + assets.reduce((n,a) => n+a.size,0) > BUILD_ASSET_OWNER_BYTES)
        throw new WlsBuildError("Private build attachment quota reached (64 MiB or 16 attachments per account).",429);
      for (const a of assets) await c.query(`INSERT INTO wls_build_assets(id,owner_id,request_id,size,digest,expires_at)
        VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')`, [a.id,owner,request,a.size,a.digest]);
      return { ready: [] as string[] };
    });
  }

  async upload(owner: string, request: string, id: string, length: number, source: Readable, signal: AbortSignal) {
    if (this.active.has(owner) || this.active.size >= 2) throw new WlsBuildError("Private attachment transfers are busy. Retry shortly.",429);
    this.active.add(owner);
    const transfer = AbortSignal.any([signal,AbortSignal.timeout(120_000)]);
    const stop = () => { if ("complete" in source && !source.complete) source.destroy(); };
    transfer.addEventListener("abort",stop,{ once:true });
    let objectId: string | undefined;
    try {
      if (!await this.blobs.ready()) throw unavailable();
      const row = await this.transaction(async c => {
        if (!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR SHARE",[owner])).rowCount)
          throw new WlsBuildError("An active signed-in account is required",403);
        const row = (await c.query<Asset>(`SELECT ${columns} FROM wls_build_assets
          WHERE owner_id=$1 AND request_id=$2 AND id=$3 AND expires_at>now() FOR UPDATE`,[owner,request,id])).rows[0];
        if (!row) throw new WlsBuildError("Build attachment is unavailable for this account",404);
        if (length !== row.size) throw new WlsBuildError("File length differs from the reviewed attachment",413);
        if (row.state === "ready" || row.state === "attached") return row;
        if (row.state !== "pending") throw retry();
        transfer.throwIfAborted();
        const object = randomUUID();
        await c.query(`UPDATE wls_build_assets SET state='uploading',object_id=$2,expires_at=now()+interval '5 minutes' WHERE id=$1`,[id,object]);
        return { ...row, object_id:object };
      });
      if (row.state === "ready" || row.state === "attached") return;
      objectId = row.object_id!;
      const meter = new VaultByteStream(row.size,row.digest);
      const writing = this.blobs.write(owner,objectId,meter,transfer).catch(error => { meter.destroy(error); throw error; });
      const feeding = pipeline(inputWithoutDestroy(source), meter, { signal:transfer });
      const [fed,written] = await Promise.allSettled([feeding,writing]);
      if (fed.status === "rejected") throw fed.reason;
      if (written.status === "rejected") throw written.reason;
      const generation = written.value;
      // Verify the immutable stored generation independently before reporting a saved attachment.
      await checkStoredAsset(this.blobs,owner,row,generation,transfer);
      transfer.throwIfAborted();
      const saved = await this.pool.query(`UPDATE wls_build_assets SET state='ready',generation=$3,expires_at=now()+interval '1 hour'
        WHERE id=$1 AND object_id=$2 AND state='uploading' AND expires_at>now()
        AND EXISTS(SELECT 1 FROM users WHERE id=$4 AND is_active=true)`, [id,objectId,generation,owner]);
      if (!saved.rowCount) throw retry();
    } catch (error) {
      if (objectId) {
        // If the final SQL response was lost, don't erase an already ready object.
        const changed = await this.pool.query(`UPDATE wls_build_assets SET state='retry',expires_at=now()
          WHERE id=$1 AND object_id=$2 AND state='uploading'`,[id,objectId]).catch(() => null);
        if (changed?.rowCount) await this.sweep(1, id).catch(() => {});
      }
      if (error instanceof VaultError) throw new WlsBuildError(error.message,error.status);
      if (error instanceof WlsBuildError) throw error;
      if (transfer.aborted) throw new WlsBuildError("Upload stopped. Retry to recover any saved attachment.",409);
      throw unavailable();
    } finally { transfer.removeEventListener("abort",stop); this.active.delete(owner); }
  }

  async sweep(limit = 4, only?: string) {
    if (this.sweeping && !only) return;
    if (!only) this.sweeping = true;
    try {
      for (let i = 0; i < limit; i++) {
        const cleanup = await this.transaction(async c => {
          const row = (await c.query<Asset & { owner_id: string }>(`SELECT ${columns},owner_id FROM wls_build_assets
            WHERE expires_at<=now() AND ($1::uuid IS NULL OR id=$1) ORDER BY expires_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [only ?? null])).rows[0];
          if (!row) return false;
          if (row.object_id) {
            try {
              await boundedRemoval(this.blobs.remove(row.owner_id,row.object_id,row.generation ?? undefined));
            } catch {
              // Immutable object identity is never reused, even if timed-out deletion later finishes.
              await c.query(`UPDATE wls_build_assets SET state=$2,expires_at=now()+interval '5 minutes' WHERE id=$1`,
                [row.id,row.state === "retry" ? "retry" : "expired"]);
              return true;
            }
          }
          if (row.state === "retry") await c.query(`UPDATE wls_build_assets
            SET state='pending',object_id=NULL,generation=NULL,expires_at=now()+interval '1 hour' WHERE id=$1`, [row.id]);
          else await c.query("DELETE FROM wls_build_assets WHERE id=$1",[row.id]);
          return true;
        });
        if (!cleanup) break;
      }
    } finally { if (!only) this.sweeping = false; }
  }
}

async function boundedRemoval(removing: Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([removing,new Promise<never>((_,reject) => {
      timer = setTimeout(() => reject(new Error("Asset cleanup timed out")),5_000);
    })]);
  } finally { clearTimeout(timer); }
}
// Never give pipeline ownership of the HTTP socket. On a mismatch the route can still return 4xx.
async function* inputWithoutDestroy(source: Readable) {
  for await (const chunk of source.iterator({ destroyOnReturn:false }))
    for (let offset = 0; offset < chunk.length; offset += 65_536) yield chunk.subarray(offset,offset+65_536);
}
