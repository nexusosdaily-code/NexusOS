import type { Express,Request,Response } from "express";
import { z } from "zod";
import { pool } from "./db";
import { storage } from "./storage";
import { authenticate } from "./auth";
import { resolveWalletWave,walletWaveForUser } from "./wnsp-address-resolution";
import { ElectionError } from "./governance/community-election-service";
import { WaveVault } from "./wave-vault-service";
import { PrivateVaultBlobStore,type VaultBlobStore } from "./wave-vault-storage";
import { VaultError } from "./wave-vault-streams";
import { VaultTransfers } from "./wave-vault-transfers";
import { DeviceLinkRelay } from "./wave-vault-device-links";
import { sessionLifecycle } from "./session-lifecycle";
import { DEVICE_LINK_CIPHERTEXT_RE, DEVICE_LINK_CIPHERTEXT_V2_RE, DEVICE_LINK_ID_RE, DEVICE_LINK_IV_RE, DEVICE_LINK_IV_V2_RE, DEVICE_LINK_KEM_CIPHERTEXT_RE, DEVICE_LINK_KEM_CIPHERTEXT_V2_RE, DEVICE_LINK_KEM_PUBLIC_KEY_RE, DEVICE_LINK_KEM_PUBLIC_KEY_V2_RE, DEVICE_LINK_MAC_RE, DEVICE_LINK_SCHEMA_V2 } from "@shared/wave-vault-device-link";
import { LOCKED_FILE_DETAILS_SCHEMA, MAX_LOCKED_FILE_DETAILS_BYTES, SEALED_VAULT_MEDIA_TYPES, WAVE_VAULT_LIMITS } from "@shared/wave-vault";
import { MAX_DEVICE_PQ_BUNDLE_BYTES, MAX_PRIVATE_VAULT_KEY_WRAP_BYTES, verifyDevicePqPublicBundle } from "@shared/wls-self-custodial-tx";
import { verifyAnyPrivateVaultEnvelopeOuter } from "@shared/wave-vault-owner-v2";
import { verifyAnyPrivateVaultRecipientKeyWrapOuter, verifyMatchingV2Bundle, type AnyPrivateVaultRecipientKeyWrap } from "@shared/wave-vault-pq-v2";
const uuid=z.string().uuid();
const filename=z.string().trim().min(1).max(200).refine(s=>!/[\/\\\x00-\x1f\x7f]/.test(s)&&Buffer.from(s).toString("utf8")===s,"Invalid filename");
const folder=z.string().trim().max(200).refine(s=>!/[\\\x00-\x1f\x7f]/.test(s)&&s.split("/").every(p=>p!==""&&p!=="."&&p!=="..")||s==="","Use a normal folder path");
const lockedDetailsShape=z.object({
  schema:z.literal(LOCKED_FILE_DETAILS_SCHEMA),
  keyEnvelope:z.record(z.string(),z.unknown()),
  ivHex:z.string().regex(/^[0-9a-f]{24}$/),
  ciphertextHex:z.string().regex(/^(?:[0-9a-f]{2}){17,4096}$/),
}).strict();
const metadata=z.object({name:filename,folder:folder.default(""),mediaType:z.string().trim().min(1).max(160).refine(s=>! /[\x00-\x1f\x7f]/.test(s),"Invalid media type").default("application/octet-stream"),
  size:z.number().int().min(0).max(WAVE_VAULT_LIMITS.maxFileBytes),lockedDetails:lockedDetailsShape.optional()}).strict();
/** Checks the shape, size and owner signature of a locked details record without reading it. */
async function verifiedLockedDetails(input:z.infer<typeof lockedDetailsShape>) {
  const json=JSON.stringify(input);
  if(Buffer.byteLength(json,"utf8")>MAX_LOCKED_FILE_DETAILS_BYTES)throw new VaultError(413,"Locked file details exceed maximum size");
  let envelopeId:string;
  // Version 1 (ML-KEM-768) and version 2 (X-Wing) details keys are both owner-signed.
  try{envelopeId=(await verifyAnyPrivateVaultEnvelopeOuter(input.keyEnvelope)).envelope.envelopeId;}
  catch{throw new VaultError(400,"Invalid or tampered locked file details");}
  return {json,keyEnvelopeId:envelopeId};
}
/** Accepts version 1 (ML-KEM-768) and version 2 (X-Wing) key wraps; both are owner-signed. */
async function verifiedKeyWrap(input:Record<string,unknown>,label:string):Promise<{json:string;wrap:AnyPrivateVaultRecipientKeyWrap;version:1|2}> {
  const json=JSON.stringify(input);
  if(Buffer.byteLength(json,"utf8")>MAX_PRIVATE_VAULT_KEY_WRAP_BYTES)throw new VaultError(413,`${label} exceeds maximum size`);
  try{const {version,wrap}=await verifyAnyPrivateVaultRecipientKeyWrapOuter(input);return {json,wrap,version};}
  catch{throw new VaultError(400,`Invalid or tampered ${label.toLowerCase()}`);}
}
function parse<T>(schema:z.ZodType<T>,input:unknown):T {
  const r=schema.safeParse(input);if(!r.success)throw new VaultError(400,r.error.issues[0]?.message??"Invalid private file request");return r.data;
}
function attachment(name:string) {
  return `attachment; filename="private-file.bin"; filename*=UTF-8''${encodeURIComponent(name).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
const safe=(handler:(req:Request,res:Response)=>Promise<unknown>)=>async(req:Request,res:Response)=>{
  res.set({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
  try{await handler(req,res);}
  catch(error:any){
    if(res.headersSent){res.destroy();return;}
    if(error instanceof VaultError){res.status(error.status).json({error:error.message});return;}
    if(error instanceof ElectionError){res.status(error.status).json({error:"Use an exact registered wave address belonging to an active wallet"});return;}
    console.error("[wave-vault] service unavailable", {
      code: typeof error?.code === "string" ? error.code : "unknown",
      name: typeof error?.name === "string" ? error.name : "Error",
    });
    res.status(503).json({error:"Private file service unavailable; refresh to check the stored outcome"});
  }
};
export function registerWaveVaultRoutes(app:Express,blobs:VaultBlobStore=new PrivateVaultBlobStore()) {
  const vault=new WaveVault(pool,blobs);
  const transfers=new VaultTransfers(vault,ids=>storage.getActiveSocketSessions(ids));
  app.get("/api/wave-vault",authenticate,safe(async(req,res)=>{
    const [address,listing,storageReady,publishedPqBundle,pqPublishHistory,waitingShares]=await Promise.all([
      walletWaveForUser(pool,req.user!.id),
      vault.list(req.user!.id),
      blobs.ready(),
      vault.getPublishedPqBundle(req.user!.id),
      vault.getPqPublishHistory(req.user!.id),
      vault.waitingShares(req.user!.id),
    ]);
    res.json({address,...listing,storageReady,publishedPqBundle,pqPublishHistory,waitingShares,limits:WAVE_VAULT_LIMITS});
  }));
  app.get("/api/wave-vault/pq-bundle/lookup",authenticate,safe(async(req,res)=>{
    const address=parse(z.string().trim().min(1,"Exact registered wave address is required").max(300),req.query.address);
    const target=await resolveWalletWave(pool,address);
    const publishedPqBundle=await vault.getPublishedPqBundle(target.userId);
    res.json({address:target.address,publishedPqBundle});
  }));
  app.post("/api/wave-vault/pq-bundle",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_pq_bundle",20,60_000))throw new VaultError(429,"Wait before updating your published PQ bundle");
    const input=parse(z.object({bundle:z.record(z.string(),z.unknown()),bundleV2:z.record(z.string(),z.unknown()).optional(),
      automatic:z.literal(true).optional()}).strict(),req.body);
    const serialized=JSON.stringify(input.bundle);
    if(Buffer.byteLength(serialized,"utf8")>MAX_DEVICE_PQ_BUNDLE_BYTES)throw new VaultError(413,"PQ public bundle exceeds maximum size");
    let verifiedBundle;
    try{({bundle:verifiedBundle}=await verifyDevicePqPublicBundle(input.bundle));}
    catch{throw new VaultError(400,"Invalid or tampered WLS_PQ_DEVICE_BUNDLE/1 public bundle");}
    // Optional version 2 (X-Wing) bundle: must verify and belong to the same device key.
    let bundleV2:{json:string;kemKeyId:string}|null=null;
    if(input.bundleV2!==undefined){
      if(Buffer.byteLength(JSON.stringify(input.bundleV2),"utf8")>MAX_DEVICE_PQ_BUNDLE_BYTES)throw new VaultError(413,"PQ public bundle exceeds maximum size");
      const v2=await verifyMatchingV2Bundle(verifiedBundle,input.bundleV2);
      if(!v2)throw new VaultError(400,"Invalid WLS_PQ_DEVICE_BUNDLE/2 public bundle, or it belongs to a different device key");
      bundleV2={json:JSON.stringify(v2),kemKeyId:v2.kemKeyId};
    }
    const publishedPqBundle=await vault.publishPqBundle(req.user!.id,verifiedBundle,JSON.stringify(verifiedBundle),input.automatic===true,bundleV2);
    res.json({publishedPqBundle});
  }));
  app.delete("/api/wave-vault/pq-bundle",authenticate,safe(async(req,res)=>{
    await vault.unpublishPqBundle(req.user!.id);
    res.json({ok:true});
  }));
  app.post("/api/wave-vault",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_create",10,60_000))throw new VaultError(429,"Wait before creating more files");
    const {lockedDetails,...input}=parse(metadata,req.body);
    let lockedDetailsJson:string|null=null;
    if(lockedDetails){
      if(!(SEALED_VAULT_MEDIA_TYPES as readonly string[]).includes(input.mediaType))
        throw new VaultError(400,"Only files locked on your device can have a locked name");
      lockedDetailsJson=(await verifiedLockedDetails(lockedDetails)).json;
    }
    const address=await walletWaveForUser(pool,req.user!.id);
    const file=await vault.create(req.user!.id,address,input,lockedDetailsJson);
    res.status(201).json({file,uploadUrl:`/api/wave-vault/${file.id}/content`});
  }));
  app.put("/api/wave-vault/:id/content",authenticate,safe(async(req,res)=>{
    const id=parse(uuid,req.params.id);
    if(!req.is("application/octet-stream")||req.headers["content-encoding"]&&req.headers["content-encoding"]!=="identity")
      throw new VaultError(415,"Send original, uncompressed bytes as application/octet-stream");
    const file=await vault.file(req.user!.id,id,true);
    if(req.headers["content-length"]&&Number(req.headers["content-length"])!==Number(file.size))throw new VaultError(400,"Upload length does not match its reservation");
    const ticket=transfers.start(req.user!.id,req.session!.id,id,true);
    const disconnected=()=>ticket.abort();
    req.once("aborted",disconnected);res.once("close",disconnected);
    try{res.json({file:await vault.upload(req.user!.id,id,req,ticket.signal)});}
    finally{ticket.finish();req.off("aborted",disconnected);res.off("close",disconnected);}
  }));
  app.get("/api/wave-vault/:id/content",authenticate,safe(async(req,res)=>{
    const id=parse(uuid,req.params.id),file=await vault.file(req.user!.id,id);
    if(file.status!=="ready")throw new VaultError(409,"File upload is not verified yet");
    const ticket=transfers.start(req.user!.id,req.session!.id,id,false);
    const disconnected=()=>ticket.abort();res.once("close",disconnected);
    res.set({"Content-Type":"application/octet-stream","Content-Disposition":attachment(file.name),
      "Content-Length":String(file.size),"Content-Security-Policy":"default-src 'none'; sandbox"});
    try{await vault.download(req.user!.id,id,res,ticket.signal);}
    finally{ticket.finish();res.off("close",disconnected);}
  }));
  app.patch("/api/wave-vault/:id",authenticate,safe(async(req,res)=>{
    const id=parse(uuid,req.params.id),input=parse(z.object({name:filename,folder,lockedDetails:lockedDetailsShape.optional()}).strict(),req.body);
    const lockedDetails=input.lockedDetails?await verifiedLockedDetails(input.lockedDetails):null;
    res.json({file:await vault.rename(req.user!.id,id,input.name,input.folder,lockedDetails)});
  }));
  app.delete("/api/wave-vault/:id",authenticate,safe(async(req,res)=>{
    await vault.remove(req.user!.id,parse(uuid,req.params.id));res.json({ok:true});
  }));
  app.get("/api/wave-vault/:id/grants",authenticate,safe(async(req,res)=>{
    res.json({grants:await vault.grants(req.user!.id,parse(uuid,req.params.id))});
  }));
  app.post("/api/wave-vault/:id/grants",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_grant",30,60_000))throw new VaultError(429,"Wait before sharing more files");
    const id=parse(uuid,req.params.id),input=parse(z.object({
      address:z.string().trim().min(1).max(300),
      keyWrap:z.record(z.string(),z.unknown()).optional(),
      detailsKeyWrap:z.record(z.string(),z.unknown()).optional(),
      waitForKey:z.literal(true).optional(),
    }).strict(),req.body);
    if(input.waitForKey&&(input.keyWrap!==undefined||input.detailsKeyWrap!==undefined))
      throw new VaultError(400,"A waiting share cannot include a key wrap");
    const keyWrap=input.keyWrap!==undefined?await verifiedKeyWrap(input.keyWrap,"Recipient key wrap"):null;
    const detailsKeyWrap=input.detailsKeyWrap!==undefined?await verifiedKeyWrap(input.detailsKeyWrap,"Locked name key wrap"):null;
    if(detailsKeyWrap&&(!keyWrap||keyWrap.wrap.recipientAddress!==detailsKeyWrap.wrap.recipientAddress||
      keyWrap.wrap.recipientKemKeyId!==detailsKeyWrap.wrap.recipientKemKeyId))
      throw new VaultError(400,"The locked name must be shared to the same recipient key as the file");
    await vault.file(req.user!.id,id,true);
    const target=await resolveWalletWave(pool,input.address);
    await vault.grant(req.user!.id,id,target.userId,target.address,keyWrap?.json??null,
      detailsKeyWrap?{json:detailsKeyWrap.json,sourceEnvelopeId:detailsKeyWrap.wrap.sourceEnvelopeId}:null,input.waitForKey===true);res.json({ok:true});
  }));
  // Finishes a waiting share with key wraps made on the owner's device.
  app.post("/api/wave-vault/:id/grants/:userId/complete",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_grant",30,60_000))throw new VaultError(429,"Wait before sharing more files");
    const id=parse(uuid,req.params.id),target=parse(uuid,req.params.userId),input=parse(z.object({
      keyWrap:z.record(z.string(),z.unknown()),
      detailsKeyWrap:z.record(z.string(),z.unknown()).optional(),
    }).strict(),req.body);
    const keyWrap=await verifiedKeyWrap(input.keyWrap,"Recipient key wrap");
    const detailsKeyWrap=input.detailsKeyWrap!==undefined?await verifiedKeyWrap(input.detailsKeyWrap,"Locked name key wrap"):null;
    await vault.completeWaitingGrant(req.user!.id,id,target,
      {json:keyWrap.json,recipientAddress:keyWrap.wrap.recipientAddress,recipientKemKeyId:keyWrap.wrap.recipientKemKeyId,version:keyWrap.version},
      detailsKeyWrap?{json:detailsKeyWrap.json,sourceEnvelopeId:detailsKeyWrap.wrap.sourceEnvelopeId,
        recipientAddress:detailsKeyWrap.wrap.recipientAddress,recipientKemKeyId:detailsKeyWrap.wrap.recipientKemKeyId}:null);
    res.json({ok:true});
  }));
  // Owner-chosen upgrade of a version 1 locked file to version 2: the device re-seals it,
  // uploads the new bytes beside the old ones and the server switches only after confirmation.
  app.post("/api/wave-vault/:id/upgrade",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_upgrade",10,60_000))throw new VaultError(429,"Wait before upgrading more files");
    const id=parse(uuid,req.params.id),input=parse(z.object({
      size:z.number().int().min(0).max(WAVE_VAULT_LIMITS.maxFileBytes),
      mediaType:z.enum(SEALED_VAULT_MEDIA_TYPES as unknown as [string,...string[]]),
    }).strict(),req.body);
    const {replacementId}=await vault.beginUpgrade(req.user!.id,id,input);
    res.status(201).json({replacementId,uploadUrl:`/api/wave-vault/${id}/upgrade/${replacementId}/content`});
  }));
  app.put("/api/wave-vault/:id/upgrade/:replacementId/content",authenticate,safe(async(req,res)=>{
    const id=parse(uuid,req.params.id),replacementId=parse(uuid,req.params.replacementId);
    if(!req.is("application/octet-stream")||req.headers["content-encoding"]&&req.headers["content-encoding"]!=="identity")
      throw new VaultError(415,"Send original, uncompressed bytes as application/octet-stream");
    await vault.file(req.user!.id,id,true);
    // The file stays readable during the upgrade, so the transfer is tied to its ready state.
    const ticket=transfers.start(req.user!.id,req.session!.id,id,false);
    const disconnected=()=>ticket.abort();
    req.once("aborted",disconnected);res.once("close",disconnected);
    try{res.json({upgrade:await vault.uploadUpgrade(req.user!.id,id,replacementId,req,ticket.signal)});}
    finally{ticket.finish();req.off("aborted",disconnected);res.off("close",disconnected);}
  }));
  app.post("/api/wave-vault/:id/upgrade/:replacementId/commit",authenticate,safe(async(req,res)=>{
    const id=parse(uuid,req.params.id),replacementId=parse(uuid,req.params.replacementId),input=parse(z.object({
      grants:z.array(z.object({
        userId:uuid,
        keyWrap:z.record(z.string(),z.unknown()),
        detailsKeyWrap:z.record(z.string(),z.unknown()).optional(),
      }).strict()).max(50),
    }).strict(),req.body);
    const wraps=[];
    for(const g of input.grants){
      const keyWrap=await verifiedKeyWrap(g.keyWrap,"Recipient key wrap");
      const detailsKeyWrap=g.detailsKeyWrap!==undefined?await verifiedKeyWrap(g.detailsKeyWrap,"Locked name key wrap"):null;
      wraps.push({userId:g.userId,
        keyWrap:{json:keyWrap.json,recipientAddress:keyWrap.wrap.recipientAddress,recipientKemKeyId:keyWrap.wrap.recipientKemKeyId,version:keyWrap.version},
        detailsKeyWrap:detailsKeyWrap?{json:detailsKeyWrap.json,sourceEnvelopeId:detailsKeyWrap.wrap.sourceEnvelopeId,
          recipientAddress:detailsKeyWrap.wrap.recipientAddress,recipientKemKeyId:detailsKeyWrap.wrap.recipientKemKeyId}:null});
    }
    res.json(await vault.commitUpgrade(req.user!.id,id,replacementId,wraps));
  }));
  app.delete("/api/wave-vault/:id/upgrade/:replacementId",authenticate,safe(async(req,res)=>{
    await vault.cancelUpgrade(req.user!.id,parse(uuid,req.params.id),parse(uuid,req.params.replacementId));res.json({ok:true});
  }));
  app.delete("/api/wave-vault/:id/grants/:userId",authenticate,safe(async(req,res)=>{
    await vault.revoke(req.user!.id,parse(uuid,req.params.id),parse(uuid,req.params.userId));res.json({ok:true});
  }));
  // "Add another device": a memory-only relay for opaque pairing messages. The
  // server never receives the code's secret, so it cannot open the key it relays.
  const deviceLinks=new DeviceLinkRelay().start();
  sessionLifecycle.on("session",(id:string)=>deviceLinks.dropSession(id));
  sessionLifecycle.on("user",(id:string)=>deviceLinks.dropUser(id));
  const linkId=z.string().regex(DEVICE_LINK_ID_RE,"Unknown device code");
  app.post("/api/wave-vault/device-links",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_device_link",10,60_000))throw new VaultError(429,"Wait a minute before making another device code");
    parse(z.object({}).strict(),req.body??{});
    res.status(201).json({link:deviceLinks.create(req.user!.id,req.session!.id)});
  }));
  app.get("/api/wave-vault/device-links/:linkId",authenticate,safe(async(req,res)=>{
    res.json({link:deviceLinks.read(req.user!.id,parse(linkId,req.params.linkId))});
  }));
  app.post("/api/wave-vault/device-links/:linkId/join",authenticate,safe(async(req,res)=>{
    if(!await storage.checkRateLimit(req.user!.id,"wave_vault_device_link_join",10,60_000))throw new VaultError(429,"Wait a minute before entering another device code");
    const id=parse(linkId,req.params.linkId),input=parse(z.object({
      kemPublicKey:z.string().regex(DEVICE_LINK_KEM_PUBLIC_KEY_RE,"Invalid device key"),
      mac:z.string().regex(DEVICE_LINK_MAC_RE,"Invalid device code check"),
      // Version 2 (X-Wing) offer from newer devices; both fields or neither.
      kemPublicKeyV2:z.string().regex(DEVICE_LINK_KEM_PUBLIC_KEY_V2_RE,"Invalid device key").optional(),
      macV2:z.string().regex(DEVICE_LINK_MAC_RE,"Invalid device code check").optional(),
    }).strict().refine(v=>(v.kemPublicKeyV2===undefined)===(v.macV2===undefined),"Invalid device key"),req.body);
    res.json({link:deviceLinks.join(req.user!.id,req.session!.id,id,input)});
  }));
  app.post("/api/wave-vault/device-links/:linkId/confirm",authenticate,safe(async(req,res)=>{
    const id=parse(linkId,req.params.linkId);parse(z.object({}).strict(),req.body??{});
    res.json({link:deviceLinks.confirm(req.user!.id,req.session!.id,id)});
  }));
  app.post("/api/wave-vault/device-links/:linkId/deliver",authenticate,safe(async(req,res)=>{
    const id=parse(linkId,req.params.linkId),input=parse(z.union([z.object({
      kemCiphertextHex:z.string().regex(DEVICE_LINK_KEM_CIPHERTEXT_RE,"Invalid key transfer"),
      ivHex:z.string().regex(DEVICE_LINK_IV_RE,"Invalid key transfer"),
      ciphertextHex:z.string().regex(DEVICE_LINK_CIPHERTEXT_RE,"Invalid key transfer"),
    }).strict(),z.object({
      schema:z.literal(DEVICE_LINK_SCHEMA_V2),
      kemCiphertext:z.string().regex(DEVICE_LINK_KEM_CIPHERTEXT_V2_RE,"Invalid key transfer"),
      iv:z.string().regex(DEVICE_LINK_IV_V2_RE,"Invalid key transfer"),
      ciphertext:z.string().regex(DEVICE_LINK_CIPHERTEXT_V2_RE,"Invalid key transfer"),
    }).strict()]),req.body);
    res.json({link:deviceLinks.deliver(req.user!.id,req.session!.id,id,input)});
  }));
  app.post("/api/wave-vault/device-links/:linkId/collect",authenticate,safe(async(req,res)=>{
    const id=parse(linkId,req.params.linkId);parse(z.object({}).strict(),req.body??{});
    res.json({payload:deviceLinks.collect(req.user!.id,req.session!.id,id)});
  }));
  app.delete("/api/wave-vault/device-links/:linkId",authenticate,safe(async(req,res)=>{
    deviceLinks.cancel(req.user!.id,parse(linkId,req.params.linkId));res.json({ok:true});
  }));
  return {vault,transfers,deviceLinks};
}
