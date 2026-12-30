import { pipeline } from "node:stream/promises";
import { Readable, Writable } from "node:stream";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { File } from "@google-cloud/storage";
import { objectStorageClient } from "./objectStorage";
import { VaultByteStream, VaultError } from "./wave-vault-streams";
export interface VaultBlobStore {
  ready():Promise<boolean>;
  write(owner:string,id:string,source:Readable,signal?:AbortSignal):Promise<string>;
  read(owner:string,id:string,generation:string,range?:{start:number;end:number}):Readable;
  remove(owner:string,id:string,generation?:string):Promise<void>;
}
type StorageCheckStage = "configuration" | "bucket-metadata" | "probe-write" | "probe-metadata" |
  "probe-read" | "anonymous-access" | "probe-cleanup";
type StorageCheckFailure = "missing-path" | "invalid-path" | "privacy-unverified" | "access-denied" |
  "not-found" | "unavailable" | "timeout" | "invalid-probe" | "unexpected";

class ProbeError extends Error {
  constructor(readonly reason: StorageCheckFailure) { super("Private storage check did not pass"); }
}

function storageCheckFailure(error: unknown): StorageCheckFailure {
  if (error instanceof ProbeError) return error.reason;
  if (!error || typeof error !== "object") return "unexpected";
  const { code, name, cause } = error as { code?: unknown; name?: unknown; cause?: { code?: unknown } };
  if (name === "TimeoutError" || code === "ETIMEDOUT" || cause?.code === "ETIMEDOUT" ||
      cause?.code === "UND_ERR_CONNECT_TIMEOUT") return "timeout";
  if (code === 401 || code === 403) return "access-denied";
  if (code === 404) return "not-found";
  if (code === 429 || code === 500 || code === 502 || code === 503 || code === 504 ||
      code === "ECONNRESET" || code === "ECONNREFUSED" || code === "EAI_AGAIN" ||
      cause?.code === "ECONNRESET" || cause?.code === "ECONNREFUSED" || cause?.code === "EAI_AGAIN")
    return "unavailable";
  return "unexpected";
}

/** Never signs a public URL, accepts an uploaded object path or changes bucket IAM. */
export class PrivateVaultBlobStore implements VaultBlobStore {
  constructor(private readonly namespace: "wave-vault" | "wls-build-assets" | "spectral-videos" | "public-broadcasts" = "wave-vault") {}
  readiness:"unverified"|"not-configured"|"not-private"|"ready"|"check-failed"="unverified";
  private checkedAt:number|undefined;private verified=false;
  private cacheMs=30_000;
  private stage:StorageCheckStage="configuration";
  private lastWarning:{stage:StorageCheckStage;reason:StorageCheckFailure;at:number}|undefined;
  private checking:Promise<boolean>|undefined;
  private pendingProbe:{file:File;generation?:string}|undefined;

  private warn(reason:StorageCheckFailure) {
    if(this.namespace!=="wls-build-assets")return;
    // A transient failure must not reuse a positive result. Only shorten the
    // negative cache; don't repeat the failed action inside the same request.
    if(reason==="unavailable"||reason==="timeout")this.cacheMs=5_000;
    const at=Date.now(),stage=this.stage;
    if(this.lastWarning?.stage===stage&&this.lastWarning.reason===reason&&at-this.lastWarning.at<60_000)return;
    this.lastWarning={stage,reason,at};
    console.warn(`[wls-build-storage] verification failed stage=${stage} reason=${reason}`);
  }

  private async bounded<T>(operation:Promise<T>):Promise<T> {
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      return await Promise.race([operation,new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(new ProbeError("timeout")),5000);
      })]);
    } finally {if(timer)clearTimeout(timer);}
  }
  private async cleanProbe() {
    const probe=this.pendingProbe;
    if(!probe)return;
    await this.bounded(probe.file.delete({ignoreNotFound:true,
      ...(probe.generation?{ifGenerationMatch:probe.generation}:{})}));
    this.pendingProbe=undefined;
  }
  /** Managed Replit buckets enforce privacy but deny bucket-admin metadata.
   * Verify permitted object operations and anonymous denial instead. Only
   * non-sensitive random probe bytes are written; no user upload is admitted
   * before the probe has also been removed successfully. */
  private async verifyManagedBucket(bucket:string) {
    this.stage="probe-cleanup";
    await this.cleanProbe();
    const id=randomUUID();
    const file=this.file("probe",id);
    const bytes=randomBytes(32);
    this.pendingProbe={file};
    let failureStage:StorageCheckStage|undefined;
    try {
      try {
        this.stage="probe-write";
        await pipeline(Readable.from([bytes]),file.createWriteStream({
          resumable:false,validation:"crc32c",preconditionOpts:{ifGenerationMatch:0},
          metadata:{contentType:"application/octet-stream",cacheControl:"private, no-store"},
        }),{signal:AbortSignal.timeout(8000)});
      } catch(error) {
        // A pre-existing object is not ours to remove, even for a UUID collision.
        if((error as {code?:number}).code===412)this.pendingProbe=undefined;
        throw error;
      }
      this.stage="probe-metadata";
      const [metadata]=await this.bounded(file.getMetadata());
      if(!metadata.generation)throw new ProbeError("invalid-probe");
      const generation=String(metadata.generation);
      this.pendingProbe!.generation=generation;
      const meter=new VaultByteStream(bytes.length,createHash("sha256").update(bytes).digest("hex"));
      this.stage="probe-read";
      await pipeline(this.file("probe",id,generation).createReadStream({validation:"crc32c"}),
        meter,new Writable({write(_chunk,_encoding,done){done();}}),{signal:AbortSignal.timeout(8000)});
      this.stage="anonymous-access";
      const response=await fetch(`https://storage.googleapis.com/${bucket}/${encodeURIComponent(file.name)}?generation=${generation}`,{
        method:"HEAD",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(5000),
      });
      if(response.status===200){
        this.readiness="not-private";
        throw new ProbeError("privacy-unverified");
      }
      if(response.status!==401&&response.status!==403) {
        const reason=storageCheckFailure({code:response.status});
        throw new ProbeError(reason==="unavailable"?reason:"privacy-unverified");
      }
      return true;
    } catch(error) {
      failureStage=this.stage;
      throw error;
    } finally {
      this.stage="probe-cleanup";
      try {
        await this.cleanProbe();
      } catch(error) {
        this.readiness="check-failed";
        throw error;
      }
      if(failureStage)this.stage=failureStage;
    }
  }
  private file(owner:string,id:string,generation?:string) {
    const dir=process.env.PRIVATE_OBJECT_DIR;
    if(!dir || !/^\/[^/]+\/.+/.test(dir)) throw new VaultError(503,"Private App Storage is not configured");
    if(!/^[a-zA-Z0-9_-]{1,64}$/.test(owner)||!/^[a-f0-9-]{36}$/i.test(id)) throw new VaultError(400,"Invalid storage identity");
    const [bucket,...prefix]=dir.slice(1).replace(/\/$/,"").split("/");
    return objectStorageClient.bucket(bucket).file(`${prefix.join("/")}/${this.namespace}/${owner}/${id}`,generation?{generation}:undefined);
  }
  async ready() {
    if(this.checking)return this.checking;
    const startedAt=Date.now();
    if(this.checkedAt!==undefined&&startedAt-this.checkedAt<this.cacheMs)return this.verified;
    this.checking=this.verify();
    try{return await this.checking;}finally{
      this.checkedAt=this.namespace==="wls-build-assets"?Date.now():startedAt;
      this.checking=undefined;
    }
  }
  private async verify() {
    this.cacheMs=30_000;this.verified=false;
    this.readiness="check-failed";
    this.stage="configuration";
    const dir=process.env.PRIVATE_OBJECT_DIR;
    if(!dir||!/^\/[^/]+\/.+/.test(dir)){
      this.readiness="not-configured";
      this.warn(dir?"invalid-path":"missing-path");
      return false;
    }
    try {
      this.stage="bucket-metadata";
      const file=this.file("probe","00000000-0000-4000-8000-000000000000");
      const [meta]=await this.bounded(file.bucket.getMetadata());
      this.verified=meta.iamConfiguration?.publicAccessPrevention==="enforced";
      this.readiness=this.verified?"ready":"not-private";
      if(!this.verified)this.warn("privacy-unverified");
    } catch(error) {
      const bucket=dir.split("/")[1];
      if((error as {code?:number}|null)?.code===403&&
        /^replit-objstore-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(bucket)){
        try {
          this.verified=await this.verifyManagedBucket(bucket);
          if(this.verified)this.readiness="ready";
        } catch(probeError) {
          this.verified=false;
          this.warn(storageCheckFailure(probeError));
        }
      } else this.warn(storageCheckFailure(error));
    }
    if(this.verified)this.lastWarning=undefined;
    return this.verified;
  }
  async write(owner:string,id:string,source:Readable,signal?:AbortSignal) {
    if(!await this.ready()) throw new VaultError(503,"Private storage protection could not be verified");
    const file=this.file(owner,id);
    await pipeline(source,file.createWriteStream({
      resumable:false,validation:"crc32c",preconditionOpts:{ifGenerationMatch:0},
      metadata:{contentType:"application/octet-stream",cacheControl:"private, no-store"},
    }),{signal});
    const [metadata]=this.namespace === "wls-build-assets" ? await this.bounded(file.getMetadata()) : await file.getMetadata();
    if(!metadata.generation)throw new VaultError(503,"Storage receipt is unavailable");
    return String(metadata.generation);
  }
  read(owner:string,id:string,generation:string,range?:{start:number;end:number}){
    // A partial read cannot be checked against the whole-object checksum.
    return this.file(owner,id,generation).createReadStream(range?{validation:false,start:range.start,end:range.end}:{validation:"crc32c"});
  }
  async remove(owner:string,id:string,generation?:string) {
    await this.file(owner,id,generation).delete({ignoreNotFound:true,...(generation?{ifGenerationMatch:generation}:{})});
  }
}
