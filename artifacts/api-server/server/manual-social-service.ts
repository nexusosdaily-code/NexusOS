import { randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ManualSocialJob, ManualSocialOverview, ManualSocialReview } from "@workspace/api-zod";
import type { WaveVault } from "./wave-vault-service";
import { VaultError } from "./wave-vault-streams";
import { verifiedSocialMedia } from "./manual-social-media";
import { consentUrl, digest, providerConfig, seal, SocialProvider, SocialProviderError, unseal,
  type Config, type Credential, type Provider } from "./manual-social-provider";

type Account = {id:string; owner_id:string; provider:Provider; revision:string; external_id:string; label:string; credential:string; connected_at:Date};
type Job = {id:string;owner_id:string;provider:Provider;account_id:string;account_revision:string;external_id:string;account_label:string;
  file_name:string; byte_size:number;state:ManualSocialJob["state"]; visibility:ManualSocialJob["visibility"];
  message:string;handle:string|null;media_id:string|null;result_url:string|null;updated_at:Date;
  version:string;publish_claimed:boolean;available?:boolean};
type State = Job["state"];
const connectContext = (owner:string,provider:Provider,version:string) => JSON.stringify(["social-connect/v1",owner,provider,version]);
const accountContext = (a:Pick<Account,"owner_id"|"provider"|"external_id"|"revision">) =>
  JSON.stringify(["social-account/v1",a.owner_id,a.provider,a.external_id,a.revision]);
const uploadContext = (j:Job) => JSON.stringify(["social-youtube-upload/v1",j.owner_id,j.id]);
const busyWindow = 120_000;
const stale = (job:Job) => Date.now()-new Date(job.updated_at).getTime()>busyWindow;
const isBusy = (job:Job) => job.state==="preparing" || job.state==="publishing";
const terminal = (job:Job) => job.state==="confirmed" || job.state==="failed";
const uncertain = "The previous request did not return confirmation. No second upload or publish will be attempted for these bytes.";
const draftMissing = () => new VaultError(404,"Verified private broadcast draft is not available.");

function visibleJob(job:Job, current=true): ManualSocialJob {
  const state = isBusy(job)&&stale(job)?"unknown":job.state;
  return {id:job.id,provider:job.provider,accountLabel:job.account_label,fileName:job.file_name,
    state,visibility:job.visibility,updatedAt:new Date(job.updated_at).toISOString(),
    message:state!==job.state?uncertain:job.message,resultUrl:state==="confirmed"?job.result_url:null,
    canCheck:current && !terminal(job) && (!isBusy(job)||stale(job)) && !!(job.media_id||job.handle),
  };
}

export class ManualSocial {
  private buffers = 0;
  constructor(readonly db:Pool, readonly vault:WaveVault, readonly provider=new SocialProvider(),
    readonly config=providerConfig, readonly media=verifiedSocialMedia) {}

  private configured(provider:Provider) {
    const config=this.config(provider);
    if (!config) throw new VaultError(503,"This destination needs provider app setup and permissions before it can connect.");
    return config;
  }
  private async transaction<T>(fn:(client:PoolClient)=>Promise<T>) {
    const client=await this.db.connect();
    try {
      await client.query("BEGIN");
      const result=await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally {client.release();}
  }
  private async activeOwner(client:PoolClient, owner:string) {
    if (!(await client.query("SELECT id FROM users WHERE id=$1 AND is_active=true FOR UPDATE",[owner])).rowCount)
      throw new VaultError(403,"An active NexusOS account is required.");
  }
  async overview(owner:string): Promise<ManualSocialOverview> {
    const destinations = (["instagram","youtube"] as const).map(provider=>({
      provider,configured:!!this.config(provider),
      message:provider==="instagram"
        ? "Requires a professional Instagram account linked to a Facebook Page, Meta app approval or a test role, and permission to publish Reels."
        : "Requires a YouTube channel, Google OAuth read and upload consent, and an enabled YouTube Data API project. Access may be limited to approved testers.",
    }));
    // An unconfigured workspace should remain usable even before its feature schema has been applied.
    if (!destinations.some(d=>d.configured)) return {destinations,accounts:[],jobs:[]};
    const [accounts,jobs]=await Promise.all([
      this.db.query<Account>(`SELECT id,provider,revision,label,connected_at FROM manual_social_accounts
        WHERE owner_id=$1 ORDER BY connected_at DESC LIMIT 20`,[owner]),
      this.db.query<Job>(`SELECT j.*,EXISTS(SELECT 1 FROM manual_social_accounts a
        WHERE a.id=j.account_id AND a.owner_id=j.owner_id AND a.revision=j.account_revision) AS available
        FROM manual_social_jobs j WHERE j.owner_id=$1 ORDER BY j.updated_at DESC LIMIT 30`,[owner]),
    ]);
    return {destinations,accounts:accounts.rows.map(account=>({id:account.id,revision:account.revision,provider:account.provider,
      label:account.label,connectedAt:new Date(account.connected_at).toISOString()})),
      jobs:jobs.rows.map(job=>visibleJob(job,!!job.available&&!!this.config(job.provider)))};
  }

  async start(owner:string,session:string,provider:Provider) {
    const config=this.configured(provider), state=randomBytes(32).toString("base64url"),
      version=randomUUID(), verifier=randomBytes(48).toString("base64url");
    await this.transaction(async client=>{
      await this.activeOwner(client,owner);
      await client.query("DELETE FROM manual_social_connect WHERE expires_at<=now()");
      await client.query(`INSERT INTO manual_social_connect(state,owner_id,session_id,provider,verifier,version,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes') ON CONFLICT(owner_id,provider) DO UPDATE
        SET state=excluded.state, session_id=excluded.session_id, verifier=excluded.verifier,version=excluded.version,expires_at=excluded.expires_at`,
        [digest(state),owner,session,provider,seal(config.key,connectContext(owner,provider,version),verifier),version]);
    });
    return {url:consentUrl(config,state,verifier)};
  }

  async finish(owner:string,session:string,provider:Provider,state:string,code:string|null) {
    const config=this.configured(provider), hash=digest(state), used=`used:${hash}`;
    const marker=(await this.db.query<{version:string;verifier:string}>(`UPDATE manual_social_connect SET state=$5
      WHERE state=$1 AND owner_id=$2 AND session_id=$3 AND provider=$4 AND expires_at>now() RETURNING version,verifier`,
      [hash,owner,session,provider,used])).rows[0];
    if (!marker) return "expired";
    try {
      if (!code) return "declined";
      const verifier=unseal(config.key,connectContext(owner,provider,marker.version),marker.verifier);
      const credentials=await this.provider.authorize(config,code,verifier);
      return await this.transaction(async client=>{
        await this.activeOwner(client,owner);
        const valid=await client.query(`SELECT state FROM manual_social_connect
          WHERE state=$1 AND version=$2 AND owner_id=$3 AND expires_at>now() FOR UPDATE`,[used,marker.version,owner]);
        if (!valid.rowCount) return "expired";
        const accounts=await client.query<{external_id:string}>("SELECT external_id FROM manual_social_accounts WHERE owner_id=$1 AND provider=$2",[owner,provider]);
        if (new Set([...accounts.rows.map(a=>a.external_id),...credentials.map(a=>a.externalId)]).size>10)
          return "unsupported";
        if ((await client.query(`SELECT j.id FROM manual_social_jobs j WHERE j.owner_id=$1 AND j.provider=$2
          AND j.state IN ('preparing','publishing') AND j.updated_at>now()-interval '2 minutes' LIMIT 1`,[owner,provider])).rowCount)
          return "unavailable";
        for (const credential of credentials) await this.storeConnection(client,owner,config,credential);
        return "connected";
      });
    } finally {
      await this.db.query("DELETE FROM manual_social_connect WHERE state=$1 AND version=$2 AND owner_id=$3",[used,marker.version,owner]);
    }
  }
  private async storeConnection(client:PoolClient,owner:string,config:Config,value:Credential) {
    const revision=randomUUID();
    const credential=seal(config.key,accountContext({owner_id:owner,provider:config.provider,external_id:value.externalId,revision}),value.token);
    await client.query(`INSERT INTO manual_social_accounts(id,owner_id,provider,revision,external_id,label,credential)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(owner_id,provider,external_id) DO UPDATE SET
      revision=excluded.revision,label=excluded.label,credential=excluded.credential,connected_at=now()`,
      [randomUUID(),owner,config.provider,revision,value.externalId,value.label,credential]);
  }

  async disconnect(owner:string,id:string) {
    await this.transaction(async client=>{
      await this.activeOwner(client,owner);
      const a=(await client.query<Account>("SELECT provider FROM manual_social_accounts WHERE owner_id=$1 AND id=$2 FOR UPDATE",[owner,id])).rows[0];
      if (!a) throw new VaultError(404,"Connected account not found.");
      if ((await client.query(`SELECT id FROM manual_social_jobs WHERE owner_id=$1 AND account_id=$2
        AND state IN ('preparing','publishing') AND updated_at>now()-interval '2 minutes' LIMIT 1`,[owner,id])).rowCount)
        throw new VaultError(409,"A request already sent to this provider is still in progress. Wait for its outcome before disconnecting.");
      await client.query("DELETE FROM manual_social_connect WHERE owner_id=$1 AND provider=$2",[owner,a.provider]);
      await client.query("DELETE FROM manual_social_accounts WHERE owner_id=$1 AND id=$2",[owner,id]);
    });
  }
  private async account(owner:string,id:string,revision:string,client:Pool|PoolClient=this.db,lock=false) {
    const a=(await client.query<Account>(`SELECT * FROM manual_social_accounts WHERE owner_id=$1 AND id=$2 AND revision=$3${lock?" FOR UPDATE":""}`,
      [owner,id,revision])).rows[0];
    if (!a) throw new VaultError(404,"Connected account changed or is unavailable. Select and review it again.");
    return a;
  }
  private async token(config:Config,a:Account) {
    let credential: string;
    try {credential=unseal(config.key,accountContext(a),a.credential);}
    catch {throw new VaultError(409,"Stored connection could not be verified. Reconnect this account.");}
    return this.provider.access(config,a.external_id,credential);
  }
  private validateReview(provider:Provider,input:ManualSocialReview) {
    if (input.approved!==true) throw new VaultError(400,"Review and approve this exact publication.");
    const badText=(text:string)=>/[\x00-\x08\x0B-\x1F\x7F]/.test(text)||Buffer.from(text).toString("utf8")!==text;
    if (badText(input.caption)||badText(input.title)) throw new VaultError(400,"Use ordinary text for the reviewed caption and title.");
    if (provider==="youtube" && (!input.title.trim() || /[<>\n]/.test(input.title) || /[<>]/.test(input.caption) ||
      typeof input.madeForKids!=="boolean" || input.visibility==="account"))
      throw new VaultError(400,"YouTube requires a title without brackets, a caption without angle brackets, a made-for-kids choice and a visibility.");
    if (provider==="instagram" && (input.title!=="" || input.visibility!=="account" || input.madeForKids!==null))
      throw new VaultError(400,"Instagram Reels follow the selected account’s audience settings.");
  }
  private async exactJob(owner:string,a:Account,sha:string) {
    return (await this.db.query<Job>(`SELECT * FROM manual_social_jobs WHERE owner_id=$1 AND provider=$2 AND external_id=$3 AND digest=$4`,
      [owner,a.provider,a.external_id,sha])).rows[0];
  }
  private async update(j:Job,next:State,message:string,delta:Partial<Pick<Job,"handle"|"media_id"|"result_url">>={}) {
    const {rows}=await this.db.query<Job>(`UPDATE manual_social_jobs SET state=$3,message=$4,handle=$5,media_id=$6,
      result_url=$7,updated_at=now(),version=$9 WHERE id=$1 AND owner_id=$2 AND version=$8 RETURNING *`,
      [j.id,j.owner_id,next,message,delta.handle===undefined?j.handle:delta.handle,
        delta.media_id===undefined?j.media_id:delta.media_id,delta.result_url===undefined?j.result_url:delta.result_url,j.version,randomUUID()]);
    if (!rows[0]) throw new VaultError(409,"This job changed. Refresh the current status.");
    return rows[0];
  }

  async submit(owner:string,input:ManualSocialReview) {
    const a=await this.account(owner,input.accountId,input.accountRevision),config=this.configured(a.provider);
    this.validateReview(a.provider,input);
    const existing=await this.exactJob(owner,a,input.sha256);
    if (existing) return visibleJob(existing,existing.account_revision===a.revision);
    const draft=await this.vault.file(owner,input.draftId,true);
    if (draft.sha256!==input.sha256) throw draftMissing();
    if (this.buffers>=3) throw new VaultError(429,"Three uploads are being handled. Try again after one finishes.");
    this.buffers++;
    try { return await this.startUpload(owner,a,config,input,draft); }
    finally { this.buffers--; }
  }

  private async startUpload(owner:string,a:Account,config:Config,input:ManualSocialReview,draft:{name:string;size:string|number}) {
    // Limit memory before reading; a busy owner cannot buffer multiple 32 MiB requests.
    let job=await this.transaction(async client=>{
      await this.activeOwner(client,owner);
      await this.account(owner,a.id,a.revision,client,true);
      if ((await client.query(`SELECT id FROM manual_social_jobs WHERE owner_id=$1 AND state='preparing'
        AND updated_at>now()-interval '2 minutes' LIMIT 1`,[owner])).rowCount) return null;
      if (Number((await client.query(`SELECT count(*) FROM manual_social_jobs WHERE owner_id=$1
        AND updated_at>now()-interval '1 hour'`,[owner])).rows[0].count)>=15)
        throw new VaultError(429,"Too many recent external publishing attempts. Wait before trying again.");
      return (await client.query<Job>(`INSERT INTO manual_social_jobs(id,owner_id,account_id,account_revision,external_id,provider,
        account_label,draft_id,file_name,digest,byte_size,visibility,state,message,version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'preparing','Verifying the reviewed file and account.',$13)
        ON CONFLICT(owner_id,provider,external_id,digest) DO NOTHING RETURNING *`,
        [randomUUID(),owner,a.id,a.revision,a.external_id,a.provider,a.label,input.draftId,String(draft.name),
          input.sha256,Number(draft.size),input.visibility,randomUUID()])).rows[0];
    });
    if (!job) {
      const duplicate=await this.exactJob(owner,a,input.sha256);
      if (duplicate) return visibleJob(duplicate,duplicate.account_revision===a.revision);
      throw new VaultError(409,"Another file for your account is being prepared. Wait for it before sending another.");
    }
    let mayHaveSent=false;
    try {
      const {bytes}=await this.media(this.vault,owner,input.draftId,input.sha256,a.provider);
      const token=await this.token(config,a);
      if (a.provider==="instagram") {
        const handle=await this.provider.newReel(a.external_id,token,input.caption);
        job=await this.update(job,"preparing","Uploading only the approved Reel bytes to Meta.",{handle});
        mayHaveSent=true;
        await this.provider.uploadReel(handle,token,bytes);
        job=await this.update(job,"processing","Meta received the upload. Check and finish when the Reel is ready.");
      } else {
        const session=await this.provider.newYouTube(token,input,bytes.length);
        job=await this.update(job,"preparing","Uploading only the approved video bytes to YouTube.",{handle:seal(config.key,uploadContext(job),session)});
        mayHaveSent=true;
        const mediaId=await this.provider.uploadYouTube(session,token,bytes);
        job=await this.update(job,mediaId?"processing":"unknown",mediaId
          ?"YouTube accepted the upload; processing and visibility are not yet confirmed.":uncertain,
          mediaId?{media_id:mediaId,handle:null}:{});
      }
      return visibleJob(job);
    } catch(error) {
      // If a local validation failed, or a harmless upload-session create failed, release the exact-byte
      // reservation. There was no video request; an explicit corrected review can safely start again.
      if (!mayHaveSent) {
        await this.db.query("DELETE FROM manual_social_jobs WHERE id=$1 AND owner_id=$2 AND state='preparing'",[job.id,owner]);
        throw error;
      }
      const definitive=error instanceof SocialProviderError && (error.kind==="rejected" || error.kind==="scope");
      return visibleJob(await this.update(job,definitive?"failed":"unknown",
        definitive?error.message:uncertain,definitive?{handle:null}:{}));
    }
  }

  async check(owner:string,id:string) {
    let j=(await this.db.query<Job>("SELECT * FROM manual_social_jobs WHERE owner_id=$1 AND id=$2",[owner,id])).rows[0];
    if (!j) throw new VaultError(404,"Publishing job not found.");
    if (terminal(j)||(!j.handle&&!j.media_id)||(isBusy(j)&&!stale(j))) return visibleJob(j,false);
    const a=await this.account(owner,j.account_id,j.account_revision),config=this.configured(j.provider);
    const token=await this.token(config,a);
    if (j.provider==="youtube") {
      if (!j.media_id && j.handle) {
        let handle:string;
        try {handle=unseal(config.key,uploadContext(j),j.handle);}
        catch {throw new VaultError(409,"The saved upload reference cannot be verified. Look in YouTube Studio before trying again.");}
        let mediaId:string|null;
        try {mediaId=await this.provider.recoverYouTube(handle,token,j.byte_size);}
        catch(error) {
          if (error instanceof SocialProviderError&&error.kind==="rejected")
            return visibleJob(await this.update(j,"unknown","The upload session is no longer available. Check YouTube Studio; NexusOS will not upload these bytes again.",{handle:null}));
          throw error;
        }
        if (!mediaId) return visibleJob(await this.update(j,"unknown","YouTube has not confirmed a complete upload. No bytes will be resent automatically."));
        j=await this.update(j,"processing","YouTube returned a video ID. Checking processing and visibility.",{media_id:mediaId,handle:null});
      }
      if (!j.media_id) return visibleJob(j);
      const result=await this.provider.youTubeResult(j.media_id,token,j.external_id);
      if (!result) return visibleJob(await this.update(j,"unknown","YouTube has not confirmed this video on the selected channel."));
      if (["failed","rejected","deleted"].includes(result.upload)||["failed","terminated"].includes(result.processing??""))
        return visibleJob(await this.update(j,"failed","YouTube reported that the video did not finish processing."));
      if (result.upload!=="processed"||result.processing!=="succeeded")
        return visibleJob(await this.update(j,"processing","YouTube is still processing. No confirmed result yet."));
      if (result.visibility!==j.visibility)
        return visibleJob(await this.update(j,"unknown","YouTube reported a different visibility than approved. Inspect the video in YouTube Studio; do not re-upload."));
      return visibleJob(await this.update(j,"confirmed",`YouTube confirmed processing with ${j.visibility} visibility. YouTube determines Shorts classification.`,
        {result_url:result.url}));
    }
    if (j.media_id) return this.confirmReel(j,token);
    if (!j.handle) return visibleJob(j,false);
    const status=await this.provider.reelStatus(j.handle,token);
    if (status==="PUBLISHED") return visibleJob(await this.update(j,"unknown",
      "Meta reports this container was published but did not confirm a media ID and permalink. Check the selected Instagram account; do not repost.",{handle:null}));
    if (j.publish_claimed) return visibleJob(await this.update(j,"unknown",`Meta may have published this Reel. ${uncertain}`,
      status==="ERROR"||status==="EXPIRED"?{handle:null}:{}));
    if (status==="ERROR"||status==="EXPIRED") {
      return visibleJob(await this.update(j,"failed","Meta reported that the Reel container failed or expired before confirmation.",{handle:null}));
    }
    if (status!=="FINISHED") return visibleJob(await this.update(j,status==="IN_PROGRESS"?"processing":"unknown",
      status==="IN_PROGRESS"?"Meta is processing the Reel. Check again before finishing.":"Meta has not confirmed that this Reel is ready."));
    const candidate=j;
    // The account row lock orders disconnect/reauthorisation against the only allowed publish claim.
    j=await this.transaction(async client=>{
      await this.activeOwner(client,owner);
      await this.account(owner,a.id,a.revision,client,true);
      const {rows}=await client.query<Job>(`UPDATE manual_social_jobs SET state='publishing',publish_claimed=true,
        message='Sending the single approved publish request to Meta.',updated_at=now(),version=$4
        WHERE id=$1 AND owner_id=$2 AND version=$3 AND publish_claimed=false RETURNING *`,[candidate.id,owner,candidate.version,randomUUID()]);
      if (!rows[0]) throw new VaultError(409,"This job changed. Refresh the current status.");
      return rows[0];
    });
    let mediaId:string;
    try {mediaId=await this.provider.publishReel(a.external_id,j.handle!,token);}
    catch(error){
      const rejected=error instanceof SocialProviderError&&(error.kind==="rejected"||error.kind==="scope");
      return visibleJob(await this.update(j,rejected?"failed":"unknown",rejected?error.message:`Meta may have published this Reel. ${uncertain}`,rejected?{handle:null}:{}));
    }
    j=await this.update(j,"processing","Meta returned a media ID. Checking the selected account and permalink.",{media_id:mediaId,handle:null});
    return this.confirmReel(j,token);
  }
  private async confirmReel(j:Job,token:string) {
    try {
      const url=await this.provider.reelResult(j.media_id!,j.external_id,token);
      return visibleJob(await this.update(j,"confirmed","Meta confirmed the Reel and its permalink.",{result_url:url}));
    } catch(error) {
      if (!(error instanceof SocialProviderError)) throw error;
      return visibleJob(await this.update(j,"unknown","Meta has not yet confirmed a Reel permalink for the selected account. No second publish will be sent."));
    }
  }
}
