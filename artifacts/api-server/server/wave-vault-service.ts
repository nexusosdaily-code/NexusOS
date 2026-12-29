import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { pipeline } from "node:stream/promises";
import type { Readable, Writable } from "node:stream";
import { LOCKED_FILE_PLACEHOLDER_NAME, SEALED_VAULT_MEDIA_TYPES, SEALED_VAULT_VERSION_PROBE_BYTES, sealedVaultVersionLabel, SOCIAL_BROADCAST_DRAFT_FOLDER, SOCIAL_BROADCAST_DRAFT_LIMITS, WAVE_VAULT_LIMITS, type LockedVaultFileDetails, type PublishedVaultPqBundle, type VaultFile, type VaultPqPublishHistory, type WaitingVaultShare } from "@shared/wave-vault";
import { LANE_TAG_LANES, laneTag, passesLane } from "@shared/wls-lane-hardening";
import type { DevicePqPublicBundle } from "@shared/wls-self-custodial-tx";
import type { PqV2DevicePublicBundle } from "@shared/wls-pq-envelope-v2";
import { privateVaultKeyWrapVersion, type AnyPrivateVaultRecipientKeyWrap } from "@shared/wave-vault-pq-v2";
import type { VaultBlobStore } from "./wave-vault-storage";
import { VaultByteStream, VaultError } from "./wave-vault-streams";

export type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: any[] }> };

/** A person's published version 2 public key for private messages, or null if they have none. */
export async function publishedMessageKey(db: Queryable, userId: string): Promise<PqV2DevicePublicBundle | null> {
  const row = (await db.query(
    `SELECT b.bundle_v2_json FROM wave_vault_pq_bundles b JOIN users u ON u.id=b.user_id
      WHERE b.user_id=$1 AND u.is_active=true`, [userId],
  )).rows[0];
  return row?.bundle_v2_json ? JSON.parse(row.bundle_v2_json) : null;
}

function parseStoredKeyWrap(raw: unknown): AnyPrivateVaultRecipientKeyWrap | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as AnyPrivateVaultRecipientKeyWrap)
      : null;
  } catch {
    return null;
  }
}

function parseStoredLockedDetails(raw: unknown): LockedVaultFileDetails | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as LockedVaultFileDetails)
      : null;
  } catch {
    return null;
  }
}

function parseStoredPqBundleRow(row: any): PublishedVaultPqBundle | null {
  if (!row || typeof row.bundle_json !== "string" || !row.bundle_json) return null;
  try {
    const parsed = JSON.parse(row.bundle_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    let bundleV2: PqV2DevicePublicBundle | null = null;
    if (typeof row.bundle_v2_json === "string" && row.bundle_v2_json) {
      const v2 = JSON.parse(row.bundle_v2_json);
      if (v2 && typeof v2 === "object" && !Array.isArray(v2)) bundleV2 = v2 as PqV2DevicePublicBundle;
    }
    return {
      bundle: parsed as DevicePqPublicBundle,
      bundleV2,
      kemKeyIdV2: bundleV2 && typeof row.kem_key_id_v2 === "string" ? row.kem_key_id_v2 : null,
      deviceAddress: String(row.device_address),
      signerKeyId: String(row.signer_key_id),
      kemKeyId: String(row.kem_key_id),
      publishedAt: new Date(row.published_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  } catch {
    return null;
  }
}

export function vaultFileJSON(row:any,user:string,recipientKeyWrap?:AnyPrivateVaultRecipientKeyWrap|null,recipientDetailsKeyWrap?:AnyPrivateVaultRecipientKeyWrap|null,waitingForOwnerShare?:boolean):VaultFile {
  const base:VaultFile={id:row.id,ownerId:row.owner_id,ownerWave:row.owner_wave,uri:row.uri,name:row.name,
    folder:row.folder,mediaType:row.media_type,size:Number(row.size),sha256:row.sha256,
    status:row.status,createdAt:new Date(row.created_at).toISOString(),isOwner:row.owner_id===user};
  if(recipientKeyWrap!==undefined) base.recipientKeyWrap=recipientKeyWrap;
  if((SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(row.media_type)&&(row.encryption_version===1||row.encryption_version===2))
    base.encryptionVersion=row.encryption_version;
  // Locked names: the server only holds an encrypted record it cannot read.
  const lockedDetails=parseStoredLockedDetails(row.locked_details);
  if(lockedDetails){
    base.lockedDetails=lockedDetails;
    if(recipientDetailsKeyWrap!==undefined) base.recipientDetailsKeyWrap=recipientDetailsKeyWrap;
  }
  if(waitingForOwnerShare) base.waitingForOwnerShare=true;
  return base;
}
export function waveFileURI(address:string,id:string) {
  if(!/^wnsp:\/\/Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$/.test(address))
    throw new VaultError(403,"Register your own wave-channel URI before creating a private file");
  return `${address.replace(/\/+$/,"")}/files/${id}`;
}
/** Separate indexable owner/grantee paths; UNION deduplicates self-grants.
 * Keep owner existence, activity, status and the final limit exactly as before.
 */
export const VAULT_LIST_SQL = `SELECT f.* FROM wave_vault_files f JOIN (
  SELECT mine.id FROM wave_vault_files mine JOIN users owner ON owner.id=mine.owner_id
    WHERE mine.owner_id=$1 AND mine.status<>'deleted'
  UNION
  SELECT shared.id FROM wave_vault_grants g
    JOIN wave_vault_files shared ON shared.id=g.file_id
    JOIN users owner ON owner.id=shared.owner_id
    WHERE g.user_id=$1 AND shared.status='ready' AND owner.is_active=true
      AND shared.folder<>'${SOCIAL_BROADCAST_DRAFT_FOLDER}'
) visible ON visible.id=f.id ORDER BY f.created_at DESC LIMIT 400`;
/** Storage object currently holding a file's bytes (an upgrade switches it to the new object). */
export const storedBlobId=(row:{id:string;blob_id?:string|null})=>row.blob_id||row.id;
/** Bytes held by unfinished upgrades count against the owner's quota until confirmed or cancelled. */
const ACTIVE_UPGRADE_BYTES_SQL=`SELECT COALESCE(SUM(size),0) FROM wave_vault_replacements
  WHERE owner_id=$1 AND status IN ('pending','uploading','uploaded') AND expires_at>now()`;
export type UpgradeKeyWrap={userId:string;
  keyWrap:{json:string;recipientAddress:string;recipientKemKeyId:string;version:1|2};
  detailsKeyWrap:{json:string;sourceEnvelopeId:string;recipientAddress:string;recipientKemKeyId:string}|null};
export class WaveVault {
  readonly events=new EventEmitter();
  constructor(readonly pool:Pool,readonly blobs:VaultBlobStore){}
  async list(user:string) {
    const [files,used,wraps]=await Promise.all([
      this.pool.query(VAULT_LIST_SQL,[user]),
      this.pool.query(`SELECT COALESCE(SUM(size),0) AS used FROM wave_vault_files
        WHERE owner_id=$1 AND status IN ('pending','uploading','ready','deleting')`,[user]),
      this.pool.query(`SELECT file_id, key_wrap, details_key_wrap, waiting_for_key FROM wave_vault_grants
        WHERE user_id=$1 AND (key_wrap IS NOT NULL OR details_key_wrap IS NOT NULL OR waiting_for_key)`,[user]),
    ]);
    const waitingFiles=new Set<string>();
    const wrapByFile=new Map<string,AnyPrivateVaultRecipientKeyWrap>();
    const detailsWrapByFile=new Map<string,AnyPrivateVaultRecipientKeyWrap>();
    for(const w of wraps.rows){
      const parsed=parseStoredKeyWrap(w.key_wrap);
      if(parsed) wrapByFile.set(w.file_id,parsed);
      const details=parseStoredKeyWrap(w.details_key_wrap);
      if(details) detailsWrapByFile.set(w.file_id,details);
      if(w.waiting_for_key&&!parsed) waitingFiles.add(w.file_id);
    }
    return {
      files:files.rows.map(r=>r.owner_id===user?vaultFileJSON(r,user)
        :vaultFileJSON(r,user,wrapByFile.get(r.id)??null,detailsWrapByFile.get(r.id)??null,waitingFiles.has(r.id))),
      usedBytes:String(used.rows[0].used),
    };
  }
  async file(user:string,id:string,ownerOnly=false) {
    const {rows}=await this.pool.query(`SELECT f.* FROM wave_vault_files f JOIN users owner ON owner.id=f.owner_id
      WHERE f.id=$1 AND f.status<>'deleted' AND owner.is_active=true AND
      (f.owner_id=$2 OR ($3=false AND f.status='ready' AND f.folder<>$4 AND EXISTS(
        SELECT 1 FROM wave_vault_grants g WHERE g.file_id=f.id AND g.user_id=$2)))`,[id,user,ownerOnly,SOCIAL_BROADCAST_DRAFT_FOLDER]);
    if(!rows.length) throw new VaultError(404,"Private file unavailable");
    return rows[0];
  }
  async create(user:string,address:string,input:{name:string;folder:string;mediaType:string;size:number},lockedDetailsJson:string|null=null) {
    if(lockedDetailsJson!==null&&(input.name!==LOCKED_FILE_PLACEHOLDER_NAME||input.folder!==""))
      throw new VaultError(400,"Locked file names must be sent only inside the locked details record");
    if(!Number.isSafeInteger(input.size)||input.size<0||input.size>WAVE_VAULT_LIMITS.maxFileBytes)throw new VaultError(413,"File exceeds the private vault limit");
    const broadcastDraft=input.folder===SOCIAL_BROADCAST_DRAFT_FOLDER;
    if(broadcastDraft&&input.size>SOCIAL_BROADCAST_DRAFT_LIMITS.maxBytes)
      throw new VaultError(413,"Social Broadcast drafts are limited to 32 MiB per file");
    if(!await this.blobs.ready())throw new VaultError(503,"Private App Storage protection is not configured or verified");
    const id=randomUUID(),uri=waveFileURI(address,id),c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      if(!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR UPDATE",[user])).rows.length)
        throw new VaultError(403,"Active account required");
      await c.query("UPDATE wave_vault_files SET status='deleted',updated_at=now() WHERE owner_id=$1 AND status='pending' AND expires_at<=now()",[user]);
      const usage=(await c.query(`SELECT count(*) AS files,count(*) FILTER (WHERE folder=$2) AS drafts,COALESCE(SUM(size) FILTER
        (WHERE status IN ('pending','uploading','ready','deleting')),0)+(${ACTIVE_UPGRADE_BYTES_SQL}) AS used
        FROM wave_vault_files WHERE owner_id=$1 AND status<>'deleted'`,[user,SOCIAL_BROADCAST_DRAFT_FOLDER])).rows[0];
      if(broadcastDraft&&Number(usage.drafts)>=SOCIAL_BROADCAST_DRAFT_LIMITS.maxFiles)
        throw new VaultError(409,"Social Broadcast draft limit reached; discard a draft first");
      if(Number(usage.files)>=WAVE_VAULT_LIMITS.maxFiles || BigInt(usage.used)+BigInt(input.size)>BigInt(WAVE_VAULT_LIMITS.maxAccountBytes))
        throw new VaultError(409,"Private vault quota reached; delete files or unused reservations first");
      const row=(await c.query(`INSERT INTO wave_vault_files
        (id,owner_id,owner_wave,uri,name,folder,media_type,size,locked_details,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '1 hour') RETURNING *`,
        [id,user,address,uri,input.name,input.folder,input.mediaType,input.size,lockedDetailsJson])).rows[0];
      await c.query("COMMIT");return vaultFileJSON(row,user);
    } catch(error){await c.query("ROLLBACK");throw error;}
    finally{c.release();}
  }
  async upload(user:string,id:string,source:Readable,signal:AbortSignal) {
    if(!await this.blobs.ready())throw new VaultError(503,"Private storage protection could not be verified");
    const row=(await this.pool.query(`UPDATE wave_vault_files SET status='uploading',expires_at=now()+interval '10 minutes',updated_at=now()
      WHERE id=$1 AND owner_id=$2 AND status='pending' AND expires_at>now() RETURNING *`,[id,user])).rows[0];
    if(!row)throw new VaultError(409,"File is unavailable, already uploading or its reservation expired");
    try {
      const meter=new VaultByteStream(Number(row.size),undefined,SEALED_VAULT_VERSION_PROBE_BYTES);
      const writing=this.blobs.write(user,id,meter,signal).catch(error=>{meter.destroy(error);throw error;});
      const outcomes=await Promise.allSettled([
        pipeline(source,meter,{signal}),writing,
      ]);
      const error=outcomes.find(r=>r.status==="rejected");
      if(error?.status==="rejected")throw error.reason;
      if(signal.aborted)throw new VaultError(409,"Upload cancelled");
      const generation=(outcomes[1] as PromiseFulfilledResult<string>).value;
      const encryptionVersion=(SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(row.media_type)
        ?sealedVaultVersionLabel(meter.head):null;
      const ready=(await this.pool.query(`UPDATE wave_vault_files SET status='ready',sha256=$3,generation=$4,encryption_version=$5,lane_tag=$6,updated_at=now()
        WHERE id=$1 AND owner_id=$2 AND status='uploading' RETURNING *`,[id,user,meter.digest,generation,encryptionVersion,laneTag(LANE_TAG_LANES.WAVE_VAULT,"file",meter.digest!)])).rows[0];
      if(!ready)throw new VaultError(409,"The upload reservation is no longer active");
      return vaultFileJSON(ready,user);
    } catch(error) {
      let removed=false;
      try{await this.blobs.remove(user,id);removed=true;}catch{/* keep quota reserved until cleanup succeeds */}
      await this.pool.query(`UPDATE wave_vault_files SET status=$3,updated_at=now()
        WHERE id=$1 AND owner_id=$2 AND status IN ('uploading','deleting')`,[id,user,removed?"failed":"deleting"]);
      throw error;
    }
  }
  async download(user:string,id:string,destination:Writable,signal:AbortSignal) {
    const file=await this.file(user,id);
    if(file.status!=="ready")throw new VaultError(409,"This file has not completed upload verification");
    if(!passesLane(LANE_TAG_LANES.WAVE_VAULT,"file",file.sha256,file.lane_tag))
      throw new VaultError(409,"This file's saved record failed its lane check");
    if(!await this.blobs.ready())throw new VaultError(503,"Private storage protection could not be verified");
    await pipeline(this.blobs.read(file.owner_id,storedBlobId(file),file.generation),
      new VaultByteStream(Number(file.size),file.sha256),destination,{signal});
  }
  async rename(user:string,id:string,name:string,folder:string,lockedDetails:{json:string;keyEnvelopeId:string}|null=null) {
    const current=await this.file(user,id,true);
    if(current.folder===SOCIAL_BROADCAST_DRAFT_FOLDER||folder===SOCIAL_BROADCAST_DRAFT_FOLDER)
      throw new VaultError(409,"Social Broadcast drafts cannot be moved or renamed");
    const currentLocked=parseStoredLockedDetails(current.locked_details);
    if(currentLocked&&!lockedDetails)
      throw new VaultError(409,"This file's name is locked; rename it on a device that holds your encryption key");
    if(lockedDetails){
      // Keep the same details key so existing recipients can still read the new name.
      if(!currentLocked)throw new VaultError(409,"This file's name is not locked; older files keep their stored name");
      if(currentLocked.keyEnvelope?.envelopeId!==lockedDetails.keyEnvelopeId)
        throw new VaultError(400,"Locked details must keep the file's existing details key");
      if(name!==LOCKED_FILE_PLACEHOLDER_NAME||folder!=="")
        throw new VaultError(400,"Locked file names must be sent only inside the locked details record");
    }
    const row=(await this.pool.query(`UPDATE wave_vault_files SET name=$3,folder=$4,
      locked_details=COALESCE($5,locked_details),updated_at=now()
      WHERE id=$1 AND owner_id=$2 AND status IN ('pending','ready','failed') RETURNING *`,[id,user,name,folder,lockedDetails?.json??null])).rows[0];
    if(!row)throw new VaultError(409,"Cannot rename a file during upload or deletion");
    return vaultFileJSON(row,user);
  }
  async remove(user:string,id:string) {
    const file=await this.file(user,id,true);
    const claimed=(await this.pool.query(`UPDATE wave_vault_files SET status='deleting',updated_at=now()
      WHERE id=$1 AND owner_id=$2 AND (status IN ('pending','ready','failed','deleting') OR (status='uploading' AND expires_at<=now()))
      RETURNING id`,[id,user])).rows.length;
    if(!claimed)throw new VaultError(409,"Cancel the active upload before deleting this file");
    this.events.emit("revoke",id);
    // Any unfinished version 2 upgrade of this file is abandoned with it.
    await this.pool.query(`UPDATE wave_vault_replacements SET status='abandoned',updated_at=now()
      WHERE file_id=$1 AND owner_id=$2 AND status IN ('pending','uploading','uploaded')`,[id,user]);
    try{
      await this.blobs.remove(user,storedBlobId(file),file.generation??undefined);
      await this.cleanupUpgrades(user,id,true);
    }
    catch{throw new VaultError(503,"Access is closed but storage cleanup is pending; retry deletion");}
    await this.pool.query("UPDATE wave_vault_files SET status='deleted',updated_at=now() WHERE id=$1 AND owner_id=$2 AND status='deleting'",[id,user]);
  }
  async grants(user:string,id:string) {
    await this.file(user,id,true);
    return (await this.pool.query("SELECT user_id,wave_address,key_wrap,waiting_for_key,created_at FROM wave_vault_grants WHERE file_id=$1 ORDER BY created_at",[id]))
      .rows.map(g=>{
        const parsed=parseStoredKeyWrap(g.key_wrap);
        return {
          userId:g.user_id,
          waveAddress:g.wave_address,
          createdAt:new Date(g.created_at).toISOString(),
          hasKeyWrap:Boolean(parsed),
          recipientDeviceAddress:parsed?.recipientAddress??null,
          recipientKemKeyId:parsed?.recipientKemKeyId??null,
          keyWrapVersion:parsed?privateVaultKeyWrapVersion(parsed):null,
          waitingForKey:Boolean(g.waiting_for_key)&&!parsed,
        };
      });
  }
  async grant(user:string,id:string,target:string,address:string,keyWrapJson?:string|null,
    detailsKeyWrap?:{json:string;sourceEnvelopeId:string}|null,waitForKey=false) {
    // Take the same file lock as delete; never re-create access after deletion.
    const c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      const row=(await c.query("SELECT owner_id,status,folder,media_type,locked_details FROM wave_vault_files WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(!row||row.owner_id!==user)throw new VaultError(404,"Private file unavailable");
      const locked=parseStoredLockedDetails(row.locked_details);
      if(detailsKeyWrap&&!locked)throw new VaultError(400,"This file has no locked name to share");
      if(detailsKeyWrap&&locked?.keyEnvelope?.envelopeId!==detailsKeyWrap.sourceEnvelopeId)
        throw new VaultError(400,"The locked name key wrap does not belong to this file");
      if(locked&&keyWrapJson&&!detailsKeyWrap)
        throw new VaultError(400,"Share the locked name together with the file key");
      if(row.folder===SOCIAL_BROADCAST_DRAFT_FOLDER)
        throw new VaultError(409,"Social Broadcast drafts cannot be shared through Wave Vault");
      if(row.status!=="ready")throw new VaultError(409,"Only verified files can be shared");
      if(target===user)throw new VaultError(400,"The owner already has access");
      if(waitForKey&&(keyWrapJson||detailsKeyWrap))throw new VaultError(400,"A waiting share cannot include a key wrap");
      if(waitForKey&&!(SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(row.media_type))
        throw new VaultError(400,"Only locked files can wait for the recipient's key");
      if(!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR UPDATE",[target])).rows.length)
        throw new VaultError(404,"Recipient unavailable");
      const existing=(await c.query("SELECT 1 FROM wave_vault_grants WHERE file_id=$1 AND user_id=$2",[id,target])).rows.length;
      const incoming=(await c.query(`SELECT count(*) AS n FROM wave_vault_grants g
        JOIN wave_vault_files f ON f.id=g.file_id WHERE g.user_id=$1 AND f.status='ready'`,[target])).rows[0].n;
      if(!existing&&Number(incoming)>=WAVE_VAULT_LIMITS.maxSharedFiles)throw new VaultError(409,"Recipient shared-file limit reached");
      const n=(await c.query("SELECT count(*) AS n FROM wave_vault_grants WHERE file_id=$1",[id])).rows[0].n;
      if(Number(n)>=50 && !(await c.query("SELECT 1 FROM wave_vault_grants WHERE file_id=$1 AND user_id=$2",[id,target])).rows.length)
        throw new VaultError(409,"A private file supports at most 50 recipients");
      // A key wrap always ends waiting; a waiting request never replaces an existing wrap.
      await c.query(`INSERT INTO wave_vault_grants(file_id,user_id,wave_address,key_wrap,details_key_wrap,waiting_for_key) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(file_id,user_id) DO UPDATE SET wave_address=EXCLUDED.wave_address,
          key_wrap=COALESCE(EXCLUDED.key_wrap,wave_vault_grants.key_wrap),
          details_key_wrap=COALESCE(EXCLUDED.details_key_wrap,wave_vault_grants.details_key_wrap),
          waiting_for_key=CASE WHEN COALESCE(EXCLUDED.key_wrap,wave_vault_grants.key_wrap) IS NOT NULL THEN false
            ELSE (wave_vault_grants.waiting_for_key OR EXCLUDED.waiting_for_key) END`,
        [id,target,address,keyWrapJson??null,detailsKeyWrap?.json??null,waitForKey&&!keyWrapJson]);
      await c.query("COMMIT");
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  /** Owner-only list of waiting shares, with each recipient's currently published key if any. */
  async waitingShares(user:string):Promise<WaitingVaultShare[]> {
    const {rows}=await this.pool.query(
      `SELECT g.file_id,g.user_id,g.wave_address,b.bundle_json,b.bundle_v2_json,b.device_address,b.signer_key_id,b.kem_key_id,b.kem_key_id_v2,b.published_at,b.updated_at
       FROM wave_vault_grants g
       JOIN wave_vault_files f ON f.id=g.file_id
       JOIN users r ON r.id=g.user_id
       LEFT JOIN wave_vault_pq_bundles b ON b.user_id=g.user_id
       WHERE f.owner_id=$1 AND f.status='ready' AND g.waiting_for_key AND g.key_wrap IS NULL AND r.is_active=true
       ORDER BY g.created_at LIMIT 200`,
      [user],
    );
    return rows.map(r=>({fileId:r.file_id,userId:r.user_id,waveAddress:r.wave_address,recipientPqBundle:parseStoredPqBundleRow(r)}));
  }
  /**
   * Finishes a waiting share with a key wrap made on the owner's device. Only the
   * owner may complete it, only while it is still waiting, and only to the exact
   * key the recipient has published now.
   */
  async completeWaitingGrant(user:string,id:string,target:string,
    keyWrap:{json:string;recipientAddress:string;recipientKemKeyId:string;version:1|2},
    detailsKeyWrap:{json:string;sourceEnvelopeId:string;recipientAddress:string;recipientKemKeyId:string}|null) {
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const row=(await c.query("SELECT owner_id,status,locked_details FROM wave_vault_files WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(!row||row.owner_id!==user)throw new VaultError(404,"Private file unavailable");
      if(row.status!=="ready")throw new VaultError(409,"Only verified files can be shared");
      const grant=(await c.query("SELECT key_wrap,waiting_for_key FROM wave_vault_grants WHERE file_id=$1 AND user_id=$2 FOR UPDATE",[id,target])).rows[0];
      if(!grant||!grant.waiting_for_key||grant.key_wrap)throw new VaultError(409,"This share is not waiting for a key");
      const bundle=(await c.query(`SELECT b.device_address,b.kem_key_id,b.kem_key_id_v2 FROM wave_vault_pq_bundles b JOIN users u ON u.id=b.user_id
        WHERE b.user_id=$1 AND u.is_active=true`,[target])).rows[0];
      if(!bundle)throw new VaultError(409,"The recipient has no published encryption key yet");
      // Version 1 wraps go to the published ML-KEM-768 key, version 2 wraps to its X-Wing key.
      const publishedKemKeyId=(version:1|2)=>version===2?bundle.kem_key_id_v2:bundle.kem_key_id;
      if(keyWrap.recipientAddress!==bundle.device_address||!publishedKemKeyId(keyWrap.version)||
        keyWrap.recipientKemKeyId!==publishedKemKeyId(keyWrap.version))
        throw new VaultError(409,"The key wrap does not match the recipient's published encryption key");
      const locked=parseStoredLockedDetails(row.locked_details);
      if(locked&&!detailsKeyWrap)throw new VaultError(400,"Share the locked name together with the file key");
      if(detailsKeyWrap&&!locked)throw new VaultError(400,"This file has no locked name to share");
      if(detailsKeyWrap&&locked?.keyEnvelope?.envelopeId!==detailsKeyWrap.sourceEnvelopeId)
        throw new VaultError(400,"The locked name key wrap does not belong to this file");
      if(detailsKeyWrap&&(detailsKeyWrap.recipientAddress!==bundle.device_address||detailsKeyWrap.recipientKemKeyId!==keyWrap.recipientKemKeyId))
        throw new VaultError(400,"The locked name must be shared to the same recipient key as the file");
      await c.query(`UPDATE wave_vault_grants SET key_wrap=$3,details_key_wrap=COALESCE($4,details_key_wrap),waiting_for_key=false
        WHERE file_id=$1 AND user_id=$2`,[id,target,keyWrap.json,detailsKeyWrap?.json??null]);
      await c.query("COMMIT");
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  /**
   * Starts an owner-chosen upgrade of a version 1 locked file to version 2. The owner's
   * device opens and re-seals the file; the new bytes go to a separate storage object and
   * the file switches to them only in commitUpgrade. Nothing here runs automatically.
   */
  async beginUpgrade(user:string,id:string,input:{size:number;mediaType:string}) {
    if(!(SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(input.mediaType))
      throw new VaultError(400,"An upgrade must upload a locked file");
    if(!Number.isSafeInteger(input.size)||input.size<0||input.size>WAVE_VAULT_LIMITS.maxFileBytes)throw new VaultError(413,"File exceeds the private vault limit");
    if(!await this.blobs.ready())throw new VaultError(503,"Private App Storage protection is not configured or verified");
    await this.cleanupUpgrades(user).catch(()=>{});
    const replacementId=randomUUID(),c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      if(!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR UPDATE",[user])).rows.length)
        throw new VaultError(403,"Active account required");
      const file=(await c.query("SELECT * FROM wave_vault_files WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(!file||file.owner_id!==user||file.status==="deleted")throw new VaultError(404,"Private file unavailable");
      if(file.status!=="ready")throw new VaultError(409,"Only verified files can be upgraded");
      if(file.folder===SOCIAL_BROADCAST_DRAFT_FOLDER)throw new VaultError(409,"Social Broadcast drafts cannot be upgraded");
      if(!(SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(file.media_type)||file.encryption_version!==1)
        throw new VaultError(409,"Only locked files on encryption version 1 can be upgraded");
      if((await c.query(`SELECT 1 FROM wave_vault_replacements WHERE file_id=$1 AND status='uploading' AND expires_at>now()`,[id])).rows.length)
        throw new VaultError(409,"An upgrade of this file is already uploading");
      // A new start replaces any earlier unfinished attempt for the same file.
      await c.query(`UPDATE wave_vault_replacements SET status='abandoned',updated_at=now()
        WHERE file_id=$1 AND status IN ('pending','uploaded')`,[id]);
      const used=(await c.query(`SELECT COALESCE(SUM(size) FILTER (WHERE status IN ('pending','uploading','ready','deleting')),0)
        +(${ACTIVE_UPGRADE_BYTES_SQL}) AS used FROM wave_vault_files WHERE owner_id=$1 AND status<>'deleted'`,[user])).rows[0].used;
      if(BigInt(used)+BigInt(input.size)>BigInt(WAVE_VAULT_LIMITS.maxAccountBytes))
        throw new VaultError(409,"Private vault quota reached; the upgrade needs room for a second copy until it finishes");
      await c.query(`INSERT INTO wave_vault_replacements(id,file_id,owner_id,media_type,size,expires_at)
        VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')`,[replacementId,id,user,input.mediaType,input.size]);
      await c.query("COMMIT");
    } catch(error){await c.query("ROLLBACK");throw error;}
    finally{c.release();}
    await this.cleanupUpgrades(user,id).catch(()=>{});
    return {replacementId};
  }
  /** Stores the new bytes beside the old ones. They must be a version 2 locked file. */
  async uploadUpgrade(user:string,id:string,replacementId:string,source:Readable,signal:AbortSignal) {
    if(!await this.blobs.ready())throw new VaultError(503,"Private storage protection could not be verified");
    const row=(await this.pool.query(`UPDATE wave_vault_replacements SET status='uploading',expires_at=now()+interval '10 minutes',updated_at=now()
      WHERE id=$1 AND file_id=$2 AND owner_id=$3 AND status='pending' AND expires_at>now() RETURNING *`,[replacementId,id,user])).rows[0];
    if(!row)throw new VaultError(409,"This upgrade is unavailable, already uploading or expired; start it again");
    try {
      const meter=new VaultByteStream(Number(row.size),undefined,SEALED_VAULT_VERSION_PROBE_BYTES);
      const writing=this.blobs.write(user,replacementId,meter,signal).catch(error=>{meter.destroy(error);throw error;});
      const outcomes=await Promise.allSettled([pipeline(source,meter,{signal}),writing]);
      const error=outcomes.find(r=>r.status==="rejected");
      if(error?.status==="rejected")throw error.reason;
      if(signal.aborted)throw new VaultError(409,"Upload cancelled");
      if(sealedVaultVersionLabel(meter.head)!==2)throw new VaultError(400,"An upgrade must upload a version 2 locked file");
      const generation=(outcomes[1] as PromiseFulfilledResult<string>).value;
      const uploaded=(await this.pool.query(`UPDATE wave_vault_replacements SET status='uploaded',sha256=$4,generation=$5,
        expires_at=now()+interval '1 hour',updated_at=now()
        WHERE id=$1 AND file_id=$2 AND owner_id=$3 AND status='uploading' RETURNING id,size,sha256`,[replacementId,id,user,meter.digest,generation])).rows[0];
      if(!uploaded)throw new VaultError(409,"The upgrade is no longer active");
      return {replacementId,size:Number(uploaded.size),sha256:uploaded.sha256 as string};
    } catch(error) {
      let removed=false;
      try{await this.blobs.remove(user,replacementId);removed=true;}catch{/* retried by cleanupUpgrades */}
      await this.pool.query(`UPDATE wave_vault_replacements SET status=$4,updated_at=now()
        WHERE id=$1 AND file_id=$2 AND owner_id=$3 AND status IN ('uploading','uploaded','abandoned')`,[replacementId,id,user,removed?"done":"abandoned"]);
      throw error;
    }
  }
  /**
   * Switches the file to its confirmed version 2 bytes in one transaction. Each share that
   * could open the old file either gets the owner's new key wrap (checked against the
   * recipient's published key) or becomes a waiting share the owner must finish. The locked
   * name record is kept unchanged. The old object is removed only after the switch.
   */
  async commitUpgrade(user:string,id:string,replacementId:string,wraps:UpgradeKeyWrap[]) {
    const c=await this.pool.connect();
    let file:any;const needsReshare:{userId:string;waveAddress:string}[]=[];
    try{
      await c.query("BEGIN");
      const current=(await c.query("SELECT * FROM wave_vault_files WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(!current||current.owner_id!==user||current.status==="deleted")throw new VaultError(404,"Private file unavailable");
      if(current.status!=="ready")throw new VaultError(409,"Only verified files can be upgraded");
      if(current.encryption_version!==1)throw new VaultError(409,"Only locked files on encryption version 1 can be upgraded");
      const rep=(await c.query("SELECT * FROM wave_vault_replacements WHERE id=$1 AND file_id=$2 AND owner_id=$3 FOR UPDATE",[replacementId,id,user])).rows[0];
      if(!rep||rep.status!=="uploaded"||new Date(rep.expires_at).getTime()<=Date.now())
        throw new VaultError(409,"The new version 2 upload is not confirmed or has expired; the original file is unchanged");
      const grants=(await c.query("SELECT user_id,wave_address,key_wrap FROM wave_vault_grants WHERE file_id=$1 ORDER BY created_at FOR UPDATE",[id])).rows;
      const byUser=new Map(grants.map(g=>[g.user_id as string,g]));
      const bundles=new Map((await c.query(`SELECT b.user_id,b.device_address,b.kem_key_id,b.kem_key_id_v2 FROM wave_vault_pq_bundles b
        JOIN users u ON u.id=b.user_id WHERE b.user_id=ANY($1::varchar[]) AND u.is_active=true`,[wraps.map(w=>w.userId)])).rows
        .map(b=>[b.user_id as string,b]));
      const locked=parseStoredLockedDetails(current.locked_details);
      const wrapped=new Map<string,UpgradeKeyWrap>();
      for(const w of wraps){
        if(wrapped.has(w.userId))throw new VaultError(400,"Each share can be re-wrapped only once");
        const grant=byUser.get(w.userId);
        if(!grant||!grant.key_wrap)throw new VaultError(409,"Only shares that could open the old file are re-wrapped during an upgrade");
        const bundle=bundles.get(w.userId);
        const publishedKemKeyId=bundle?(w.keyWrap.version===2?bundle.kem_key_id_v2:bundle.kem_key_id):null;
        if(!bundle||w.keyWrap.recipientAddress!==bundle.device_address||!publishedKemKeyId||w.keyWrap.recipientKemKeyId!==publishedKemKeyId)
          throw new VaultError(409,"A key wrap does not match the recipient's published encryption key");
        if(locked&&!w.detailsKeyWrap)throw new VaultError(400,"Share the locked name together with the file key");
        if(w.detailsKeyWrap&&!locked)throw new VaultError(400,"This file has no locked name to share");
        if(w.detailsKeyWrap&&locked?.keyEnvelope?.envelopeId!==w.detailsKeyWrap.sourceEnvelopeId)
          throw new VaultError(400,"The locked name key wrap does not belong to this file");
        if(w.detailsKeyWrap&&(w.detailsKeyWrap.recipientAddress!==bundle.device_address||w.detailsKeyWrap.recipientKemKeyId!==w.keyWrap.recipientKemKeyId))
          throw new VaultError(400,"The locked name must be shared to the same recipient key as the file");
        wrapped.set(w.userId,w);
      }
      for(const g of grants){
        if(!g.key_wrap)continue; // waiting or key-less shares are unchanged
        const w=wrapped.get(g.user_id);
        if(w){
          await c.query(`UPDATE wave_vault_grants SET key_wrap=$3,details_key_wrap=COALESCE($4,details_key_wrap),waiting_for_key=false
            WHERE file_id=$1 AND user_id=$2`,[id,g.user_id,w.keyWrap.json,w.detailsKeyWrap?.json??null]);
        }else{
          // The old wrap opens only the old bytes; the owner's device finishes this share later.
          await c.query("UPDATE wave_vault_grants SET key_wrap=NULL,waiting_for_key=true WHERE file_id=$1 AND user_id=$2",[id,g.user_id]);
          needsReshare.push({userId:g.user_id,waveAddress:g.wave_address});
        }
      }
      file=(await c.query(`UPDATE wave_vault_files SET blob_id=$2,size=$3,sha256=$4,generation=$5,media_type=$6,encryption_version=2,lane_tag=$7,updated_at=now()
        WHERE id=$1 RETURNING *`,[id,replacementId,rep.size,rep.sha256,rep.generation,rep.media_type,laneTag(LANE_TAG_LANES.WAVE_VAULT,"file",rep.sha256)])).rows[0];
      await c.query(`UPDATE wave_vault_replacements SET status='retiring',old_blob_id=$2,old_generation=$3,updated_at=now() WHERE id=$1`,
        [replacementId,storedBlobId(current),current.generation]);
      await c.query("COMMIT");
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
    // Transfers of the old bytes stop; the old object is then removed.
    this.events.emit("revoke",id);
    await this.cleanupUpgrades(user,id).catch(()=>{});
    return {file:vaultFileJSON(file,user),needsReshare};
  }
  async cancelUpgrade(user:string,id:string,replacementId:string) {
    const row=(await this.pool.query(`UPDATE wave_vault_replacements SET status='abandoned',updated_at=now()
      WHERE id=$1 AND file_id=$2 AND owner_id=$3 AND status IN ('pending','uploaded') RETURNING id`,[replacementId,id,user])).rows[0];
    if(!row)throw new VaultError(409,"This upgrade is uploading, already finished or unavailable");
    await this.cleanupUpgrades(user,id).catch(()=>{});
  }
  /**
   * Removes storage objects no longer needed: abandoned or expired upgrade uploads, and the
   * old bytes of a finished upgrade. `strict` reports any failure (used by deletion).
   */
  async cleanupUpgrades(user:string,fileId?:string,strict=false) {
    await this.pool.query(`UPDATE wave_vault_replacements SET status='abandoned',updated_at=now()
      WHERE owner_id=$1 AND ($2::varchar IS NULL OR file_id=$2) AND status IN ('pending','uploading','uploaded') AND expires_at<=now()`,[user,fileId??null]);
    const {rows}=await this.pool.query(`SELECT id,status,generation,old_blob_id,old_generation FROM wave_vault_replacements
      WHERE owner_id=$1 AND ($2::varchar IS NULL OR file_id=$2) AND status IN ('abandoned','retiring') ORDER BY updated_at LIMIT 50`,[user,fileId??null]);
    let failure:unknown=null;
    for(const r of rows){
      try{
        if(r.status==="retiring")await this.blobs.remove(user,r.old_blob_id,r.old_generation??undefined);
        else await this.blobs.remove(user,r.id,r.generation??undefined);
        await this.pool.query("UPDATE wave_vault_replacements SET status='done',updated_at=now() WHERE id=$1 AND status=$2",[r.id,r.status]);
      }catch(error){failure??=error;}
    }
    if(strict&&failure)throw failure;
  }
  async revoke(user:string,id:string,target:string) {
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const f=(await c.query("SELECT owner_id,status FROM wave_vault_files WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(!f||f.owner_id!==user||f.status==="deleted")throw new VaultError(404,"Private file unavailable");
      await c.query("DELETE FROM wave_vault_grants WHERE file_id=$1 AND user_id=$2",[id,target]);
      await c.query("COMMIT");
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
    this.events.emit("revoke",id,target);
  }
  async allowed(user:string,id:string,upload:boolean) {
    try{const row=await this.file(user,id,upload);return row.status===(upload?"uploading":"ready");}catch{return false;}
  }
  async getPublishedPqBundle(user:string):Promise<PublishedVaultPqBundle|null> {
    const {rows}=await this.pool.query(
      `SELECT b.bundle_json,b.bundle_v2_json,b.device_address,b.signer_key_id,b.kem_key_id,b.kem_key_id_v2,b.published_at,b.updated_at
       FROM wave_vault_pq_bundles b
       JOIN users u ON u.id=b.user_id
       WHERE b.user_id=$1 AND u.is_active=true`,
      [user],
    );
    return rows.length?parseStoredPqBundleRow(rows[0]):null;
  }
  async getPqPublishHistory(user:string):Promise<VaultPqPublishHistory> {
    const {rows}=await this.pool.query("SELECT unpublished_at FROM wave_vault_pq_publish_history WHERE user_id=$1",[user]);
    return {everPublished:rows.length>0,unpublishedAt:rows[0]?.unpublished_at?new Date(rows[0].unpublished_at).toISOString():null};
  }
  /**
   * Publishes a verified public bundle. `automatic` is the one-time publish after
   * automatic key setup: it succeeds only for a person who has never published,
   * so it never re-publishes after a deliberate unpublish.
   */
  /**
   * `bundleV2` is the optional version 2 (X-Wing) bundle for the same device key,
   * already verified by the caller. Publishing without it clears any earlier one, so a
   * stale X-Wing key never outlives the version 1 key it was published with.
   */
  async publishPqBundle(user:string,bundle:DevicePqPublicBundle,bundleJson:string,automatic=false,
    bundleV2:{json:string;kemKeyId:string}|null=null):Promise<PublishedVaultPqBundle> {
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      if(!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR UPDATE",[user])).rows.length)
        throw new VaultError(403,"Active account required");
      if(automatic){
        const first=(await c.query(`INSERT INTO wave_vault_pq_publish_history(user_id) VALUES($1)
          ON CONFLICT(user_id) DO NOTHING RETURNING user_id`,[user])).rows.length;
        const existing=(await c.query("SELECT 1 FROM wave_vault_pq_bundles WHERE user_id=$1",[user])).rows.length;
        if(!first||existing)throw new VaultError(409,"Automatic publishing only happens once; publish your key yourself");
      }else{
        await c.query(`INSERT INTO wave_vault_pq_publish_history(user_id) VALUES($1)
          ON CONFLICT(user_id) DO UPDATE SET unpublished_at=NULL`,[user]);
      }
      const row=(await c.query(
        `INSERT INTO wave_vault_pq_bundles(user_id,bundle_json,device_address,signer_key_id,kem_key_id,bundle_v2_json,kem_key_id_v2,published_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,now(),now())
         ON CONFLICT(user_id) DO UPDATE SET
           bundle_json=EXCLUDED.bundle_json,
           device_address=EXCLUDED.device_address,
           signer_key_id=EXCLUDED.signer_key_id,
           kem_key_id=EXCLUDED.kem_key_id,
           bundle_v2_json=EXCLUDED.bundle_v2_json,
           kem_key_id_v2=EXCLUDED.kem_key_id_v2,
           updated_at=now()
         RETURNING bundle_json,bundle_v2_json,device_address,signer_key_id,kem_key_id,kem_key_id_v2,published_at,updated_at`,
        [user,bundleJson,bundle.address,bundle.signerKeyId,bundle.kemKeyId,bundleV2?.json??null,bundleV2?.kemKeyId??null],
      )).rows[0];
      await c.query("COMMIT");
      const parsed=parseStoredPqBundleRow(row);
      if(!parsed)throw new VaultError(500,"Could not persist published PQ bundle");
      return parsed;
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async unpublishPqBundle(user:string):Promise<void> {
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      await c.query("DELETE FROM wave_vault_pq_bundles WHERE user_id=$1",[user]);
      // Remember the deliberate unpublish so automatic publishing never undoes it.
      await c.query(`INSERT INTO wave_vault_pq_publish_history(user_id,unpublished_at) VALUES($1,now())
        ON CONFLICT(user_id) DO UPDATE SET unpublished_at=now()`,[user]);
      await c.query("COMMIT");
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
}
