import { afterAll,beforeAll,beforeEach,describe,expect,it,vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from "node:fs";
import { tmpdir,userInfo } from "node:os";
import { join } from "node:path";
import { createServer,type Server } from "node:http";
import { createHash,randomBytes,randomUUID } from "node:crypto";
import { Readable,Writable } from "node:stream";
import express from "express";
import { LANE_TAG_LANES,laneTag } from "@shared/wls-lane-hardening";
import cookieParser from "cookie-parser";
import { build } from "esbuild";
import { chromium,firefox,webkit } from "playwright-core";
import pg from "pg";
import { WaveVault,VAULT_LIST_SQL } from "./wave-vault-service";
import { performance } from "node:perf_hooks";
import { VaultTransfers } from "./wave-vault-transfers";
import type { VaultBlobStore } from "./wave-vault-storage";
import { notifySessionRevoked } from "./session-lifecycle";
import { generatePilotDevice, openSyntheticFile, SYNTHETIC_FILE } from "../../../scripts/fixtures/vault-encryption-pilot";
const ids=vi.hoisted(()=>({owner:"10000000-0000-4000-8000-000000000001",friend:"10000000-0000-4000-8000-000000000002",stranger:"10000000-0000-4000-8000-000000000003",muted:"10000000-0000-4000-8000-000000000004"}));
const fixture=vi.hoisted(()=>({pool:null as pg.Pool|null,rate:true}));
vi.mock("./db",()=>({pool:{query:(...a:any[])=>(fixture.pool!.query as any)(...a),connect:()=>fixture.pool!.connect()}}));
vi.mock("./storage",()=>({storage:{
  checkRateLimit:async()=>fixture.rate,
  incrementRateLimit:async()=>{},
  // A browser context may carry a fixture_session cookie so two "devices" of one account have distinct sessions.
  getActiveSocketSessions:async(list:string[])=>list.flatMap(session=>{
    const userId=Object.values(ids).find(id=>session==="session-"+id||session.startsWith("session-"+id+"-"));
    return userId?[{id:session,userId,expiresAt:new Date(Date.now()+60_000)}]:[];
  }),
}}));
vi.mock("./auth",()=>({authenticate(req:any,res:any,next:()=>void){
  const id=req.headers["x-fixture-user"]??req.cookies?.fixture_user;
  if(!Object.values(ids).includes(id)){res.sendStatus(401);return;}
  const device=typeof req.cookies?.fixture_session==="string"&&/^[a-z0-9]{1,16}$/.test(req.cookies.fixture_session)?"-"+req.cookies.fixture_session:"";
  req.user={id};req.session={id:"session-"+id+device,userId:id,expiresAt:new Date(Date.now()+60_000)};next();
}}));
vi.mock("./wnsp-address-resolution",()=>({
  walletWaveForUser:async(_pool:unknown,id:string)=>`wnsp://Ψ(12,3,H)/${id}`,
  resolveWalletWave:async(_pool:unknown,address:string)=>{
    const userId=Object.values(ids).find(id=>address===`wnsp://Ψ(12,3,H)/${id}`);
    if(!userId)throw new Error("Unknown synthetic address");return{userId,address};
  },
}));
vi.mock("./objectStorage",()=>({objectStorageClient:{bucket(){throw new Error("Real App Storage forbidden in fixture");}}}));
import { registerWaveVaultRoutes } from "./wave-vault-routes";
import { waveVaultInputBoundary,waveVaultInputError } from "./wave-vault-boundary";
import { SOCIAL_BROADCAST_DRAFT_FOLDER, SOCIAL_BROADCAST_DRAFT_LIMITS } from "@shared/wave-vault";
import { ManualSocial } from "./manual-social-service";
import { registerManualSocialRoutes } from "./manual-social-routes";
import { socialProviderFixture, syntheticMP4 } from "./manual-social-provider.fixture";
import { validateShortMedia } from "./manual-social-media";

class MemoryBlobs implements VaultBlobStore {
  values=new Map<string,Buffer>();enabled=true;failRemove=false;failWrite=false;
  /** Bytes per second the fixture storage accepts (0 = unlimited); slows TCP backpressure for native progress checks. */
  bytesPerSecond=0;
  async ready(){return this.enabled;}
  key(user:string,id:string){return user+"/"+id;}
  async write(user:string,id:string,source:Readable,signal?:AbortSignal){
    if(this.failWrite)throw new Error("Synthetic storage write failure");
    const parts:Buffer[]=[];for await(const part of source){
      if(signal?.aborted)throw new Error("Aborted");
      if(this.bytesPerSecond)await new Promise(done=>setTimeout(done,Math.ceil(part.length/this.bytesPerSecond*1000)));
      if(signal?.aborted)throw new Error("Aborted");
      parts.push(Buffer.from(part));
    }
    const key=this.key(user,id);if(this.values.has(key))throw new Error("Immutable object already exists");
    this.values.set(key,Buffer.concat(parts));return"1";
  }
  read(user:string,id:string){const data=this.values.get(this.key(user,id));if(!data)throw new Error("Object absent");return Readable.from([data]);}
  async remove(user:string,id:string){if(this.failRemove)throw new Error("Synthetic cleanup failure");this.values.delete(this.key(user,id));}
}
let pool:pg.Pool,server:Server,origin:string,directory:string,started=false,clientBundle:string,signerBundle:string,legacySealerBundle:string;
let blobs:MemoryBlobs,vault:WaveVault,transfers:VaultTransfers;
let social= socialProviderFixture();
let broadcastBrowser: Awaited<ReturnType<typeof import("./social-broadcast.browser.fixture").installSocialBroadcastFixture>> | undefined;
const wave=(id:string)=>`wnsp://Ψ(12,3,H)/${id}`;
const input=(size=5)=>({name:"你好-document.mp4",folder:"Private/Family",mediaType:"video/mp4",size});
beforeAll(async()=>{
  // No DATABASE_URL, application storage, credentials or funded accounts.
  directory=mkdtempSync(join(tmpdir(),"wnsp-vault-pg-"));
  execFileSync("initdb",["-D",join(directory,"data"),"-A","trust","--no-locale","-U",userInfo().username],{stdio:"pipe"});
  execFileSync("pg_ctl",["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55441 -c max_connections=20`,"-w","start"],{stdio:"pipe"});
  started=true;
  pool=new pg.Pool({host:directory,port:55441,database:"postgres",user:userInfo().username,password:"",max:8});
  fixture.pool=pool;
  await pool.query(`
    CREATE TABLE users(id varchar(36) PRIMARY KEY,is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE wave_vault_files(id varchar(36) PRIMARY KEY,owner_id varchar(36) NOT NULL REFERENCES users,
      owner_wave text NOT NULL,uri text NOT NULL UNIQUE,name text NOT NULL,folder text NOT NULL DEFAULT '',locked_details text,
      media_type text NOT NULL DEFAULT 'application/octet-stream',size bigint NOT NULL CHECK(size>=0 AND size<=268435456),
      sha256 varchar(64),generation text,status text NOT NULL DEFAULT 'pending',lane_tag varchar(32),
      created_at timestamp NOT NULL DEFAULT now(),updated_at timestamp NOT NULL DEFAULT now(),expires_at timestamp NOT NULL,
      CHECK(status IN ('pending','uploading','ready','failed','deleting','deleted')),
      CHECK(status<>'ready' OR (sha256 IS NOT NULL AND generation IS NOT NULL)));
    CREATE TABLE wave_vault_grants(file_id varchar(36) NOT NULL REFERENCES wave_vault_files ON DELETE CASCADE,
      user_id varchar(36) NOT NULL REFERENCES users,wave_address text NOT NULL,key_wrap text,details_key_wrap text,created_at timestamp NOT NULL DEFAULT now(),UNIQUE(file_id,user_id));
    CREATE TABLE wave_vault_pq_publish_history(user_id varchar(36) PRIMARY KEY REFERENCES users ON DELETE CASCADE,
      first_published_at timestamp NOT NULL DEFAULT now(),unpublished_at timestamp);
    CREATE TABLE wave_vault_pq_bundles(user_id varchar(36) PRIMARY KEY REFERENCES users ON DELETE CASCADE,
      bundle_json text NOT NULL,device_address varchar(80) NOT NULL,signer_key_id varchar(64) NOT NULL,
      kem_key_id varchar(64) NOT NULL,published_at timestamp NOT NULL DEFAULT now(),updated_at timestamp NOT NULL DEFAULT now());
  `);
  // Apply the real additive easy-sharing migration (waiting shares column + index).
  await pool.query(readFileSync("migrations/20261209_wave_vault_easy_sharing.sql","utf8"));
  // Apply the real additive version 2 key column migration.
  await pool.query(readFileSync("migrations/20261210_wave_vault_pq_bundle_v2.sql","utf8"));
  // Apply the real additive per-file encryption version label migration (twice: it must be idempotent).
  await pool.query(readFileSync("migrations/20261211_wave_vault_encryption_version.sql","utf8"));
  await pool.query(readFileSync("migrations/20261211_wave_vault_encryption_version.sql","utf8"));
  // Owner-chosen version 2 upgrade (twice: it must be idempotent).
  await pool.query(readFileSync("migrations/20261212_wave_vault_upgrade.sql","utf8"));
  await pool.query(readFileSync("migrations/20261212_wave_vault_upgrade.sql","utf8"));
  blobs=new MemoryBlobs();
  const bundle=await build({
    stdin:{contents:`import React from "react";import{createRoot}from"react-dom/client";
      import{QueryClient,QueryClientProvider}from"@tanstack/react-query";
      import Page from ${JSON.stringify(join(process.cwd(),"client/src/pages/wave-vault.tsx"))};
      createRoot(document.getElementById("root")).render(React.createElement(QueryClientProvider,
        {client:new QueryClient()},React.createElement(Page)));`,resolveDir:process.cwd(),loader:"tsx"},
    bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",
    // Vite supplies the base path in the real app; the device-link QR code builds its URL from it.
    define:{"import.meta.env.BASE_URL":JSON.stringify("/")},
    alias:{"@":join(process.cwd(),"client/src"),"@shared":join(process.cwd(),"shared")},
    plugins:[{name:"fixture-auth-only",setup(plugin){
      plugin.onResolve({filter:/use-auth$/},()=>({path:"synthetic-auth",namespace:"fixture"}));
      plugin.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:
        `import React from "react";export function useAuth(){
          const id=React.useSyncExternalStore(window.subscribeFixture,()=>window.fixtureUser);
          return {user:{id,username:"Fixture account"},isAuthenticated:true,isLoading:false};}`,loader:"js",resolveDir:process.cwd()}));
    }}],
  });
  clientBundle=bundle.outputFiles[0].text;
  // The real Device Signer panel, used to restore a .wlskey.json recovery file in a fresh browser.
  const signer=await build({
    stdin:{contents:`import React from "react";import{createRoot}from"react-dom/client";
      import{WlsDeviceSignerPanel}from ${JSON.stringify(join(process.cwd(),"client/src/components/WlsDeviceSignerPanel.tsx"))};
      createRoot(document.getElementById("root")).render(React.createElement(WlsDeviceSignerPanel));`,resolveDir:process.cwd(),loader:"tsx"},
    bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",
    define:{"import.meta.env.BASE_URL":JSON.stringify("/")},
    alias:{"@":join(process.cwd(),"client/src"),"@shared":join(process.cwd(),"shared")},
  });
  signerBundle=signer.outputFiles[0].text;
  // Seals an older version 1 file in the browser with the key already stored there (as earlier releases did).
  const legacySealer=await build({
    stdin:{contents:`import{sealPrivateVaultRecord,sealPrivateVaultChunkedRecord}from"@shared/wls-self-custodial-tx";
      import{ensureStoredPairedDeviceIdentity,PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,PRIVATE_VAULT_CHUNKED_MEDIA_TYPE}from"@/lib/private-vault-crypto";
      window.LegacyVaultSealer={async uploadV1(name,bytes,chunked){
        const owner=await ensureStoredPairedDeviceIdentity();if(!owner)throw new Error("No key on this device");
        const payload=new Uint8Array(bytes);
        const body=chunked
          ?(await sealPrivateVaultChunkedRecord({payload,contentType:"application/octet-stream",chunkSize:65536},owner)).toUint8Array()
          :new TextEncoder().encode(JSON.stringify(await sealPrivateVaultRecord({payload,recordType:"wave_vault_file",contentType:"application/octet-stream"},owner)));
        const mediaType=chunked?PRIVATE_VAULT_CHUNKED_MEDIA_TYPE:PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE;
        const created=await fetch("/api/wave-vault",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({name,folder:"",mediaType,size:body.length})});
        if(created.status!==201)throw new Error("reserve "+created.status+" "+await created.text());
        const id=(await created.json()).file.id;
        const put=await fetch("/api/wave-vault/"+id+"/content",{method:"PUT",credentials:"include",headers:{"Content-Type":"application/octet-stream"},body});
        if(!put.ok)throw new Error("upload "+put.status+" "+await put.text());
        return id;
      }};`,resolveDir:process.cwd(),loader:"ts"},
    bundle:true,write:false,format:"iife",platform:"browser",
    alias:{"@":join(process.cwd(),"client/src"),"@shared":join(process.cwd(),"shared")},
  });
  legacySealerBundle=legacySealer.outputFiles[0].text;
  const pilotBundle=await build({
    entryPoints:["scripts/fixtures/vault-encryption-pilot.ts"],bundle:true,write:false,
    format:"iife",globalName:"SyntheticVaultPilot",platform:"browser",
  });
  await pool.query(readFileSync("migrations/20261122_manual_social.sql","utf8"));
  const app=express();app.use(cookieParser());
  app.get("/synthetic-pilot.js",(_req,res)=>res.type("application/javascript").send(pilotBundle.outputFiles[0].text));
  app.get("/fixture",(req,res)=>{
    const fixtureUser=Object.values(ids).find(id=>id===req.query.user)??ids.owner;
    res.cookie("fixture_user",fixtureUser,{httpOnly:true,sameSite:"lax"});
    if(typeof req.query.session==="string"&&/^[a-z0-9]{1,16}$/.test(req.query.session))res.cookie("fixture_session",req.query.session,{httpOnly:true,sameSite:"lax"});
    res.send(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div>
      <script>window.fixtureUser=${JSON.stringify(fixtureUser)};window.fixtureListeners=new Set();
      window.subscribeFixture=cb=>{window.fixtureListeners.add(cb);return()=>window.fixtureListeners.delete(cb)};
      window.switchFixture=id=>{window.fixtureUser=id;window.fixtureListeners.forEach(cb=>cb())};</script>
      <script src="/fixture.js"></script></body></html>`);
  });
  app.get("/fixture.js",(_req,res)=>res.type("application/javascript").send(clientBundle));
  app.get("/signer-fixture",(_req,res)=>res.send(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script src="/signer-fixture.js"></script></body></html>`));
  app.get("/signer-fixture.js",(_req,res)=>res.type("application/javascript").send(signerBundle));
  app.get("/legacy-sealer.js",(_req,res)=>res.type("application/javascript").send(legacySealerBundle));
  app.get("/api/directory/recipients",(req,res)=>{
    if(!Object.values(ids).includes(req.cookies?.fixture_user)){res.sendStatus(401);return;}
    res.setHeader("Cache-Control","private, no-store");
    res.json({recipients:[{username:"Family fixture",waveAddress:wave(ids.friend)}],hasMore:false});
  });
  app.use("/api/wave-vault",...waveVaultInputBoundary,waveVaultInputError);
  ({vault,transfers}=registerWaveVaultRoutes(app,blobs));
  app.use("/api/manual-social",express.json({limit:"16kb"}));
  registerManualSocialRoutes(app,new ManualSocial(pool,vault,
    new Proxy(social.provider,{get(_target,prop){const value=Reflect.get(social.provider,prop);return typeof value==="function"?value.bind(social.provider):value;}}),
    p=>social.config(p)));
  server=createServer(app);
  if(process.env.WNSP_SOCIAL_BROADCAST_BROWSER_TEST==="1"){
    const {installSocialBroadcastFixture}=await import("./social-broadcast.browser.fixture");
    broadcastBrowser=await installSocialBroadcastFixture(app,server,ids);
  }
  await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));
  origin=`http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async()=>{
  broadcastBrowser?.close();
  transfers?.dispose();
  if(server)await new Promise<void>(done=>server.close(()=>done()));
  await pool?.end();
  if(started)execFileSync("pg_ctl",["-D",join(directory,"data"),"-m","immediate","-w","stop"],{stdio:"pipe"});
  if(directory)rmSync(directory,{recursive:true,force:true});
});
beforeEach(async()=>{
  await pool.query("TRUNCATE users,wave_vault_files,wave_vault_grants,wave_vault_pq_bundles,wave_vault_pq_publish_history CASCADE");
  await pool.query("INSERT INTO users(id) VALUES($1),($2),($3),($4)",Object.values(ids));
  blobs.values.clear();blobs.enabled=true;blobs.failRemove=false;blobs.failWrite=false;blobs.bytesPerSecond=0;fixture.rate=true;
  social=socialProviderFixture();
});
const signal=()=>new AbortController().signal;
type NativeEngine=typeof chromium;
/** Launches one native engine. Missing executables/libraries are explicit skips, never passes. */
async function launchNativeEngine(engine:NativeEngine,test:{skip:(note?:string)=>void},purpose:string){
    const executablePath=engine===chromium
      ?process.env.WNSP_TEST_CHROMIUM_PATH||(existsSync("/repl/tools/bin/chromium")?"/repl/tools/bin/chromium":engine.executablePath())
      :engine.executablePath();
    if(!existsSync(executablePath)){
      const reason=`UNAVAILABLE ${engine.name()}: missing ${executablePath}. Install matching engines with node node_modules/playwright-core/cli.js install ${engine.name()}; ${purpose} NOT verified.`;
      process.stderr.write(reason+"\n");
      test.skip(reason);
    }
    // Missing executables/libraries are explicit skips, never passes. Other
    // launch/runtime failures must fail, with no fallback to a different engine.
    // Nix's downloaded engines need their own closure. Never expose that
    // override to the Nix-packaged Chromium or disposable PostgreSQL processes.
    const libraryPath=process.env.WNSP_TEST_BROWSER_LIBRARY_PATH;
    const browserEnv=engine!==chromium&&libraryPath
      ?Object.fromEntries([
        ["LD_LIBRARY_PATH",libraryPath],
        ...["HOME","PATH","TMPDIR","XDG_CACHE_HOME","LIBGL_ALWAYS_SOFTWARE","EGL_PLATFORM",
          "__EGL_VENDOR_LIBRARY_FILENAMES","LIBGL_DRIVERS_PATH"]
          .filter(key=>process.env[key]).map(key=>[key,process.env[key]!]),
      ]):undefined;
    return engine.launch({executablePath,headless:true,
      ...(browserEnv?{env:browserEnv}:{}),
      ...(engine===chromium?{args:["--no-sandbox"]}:{})}).catch(error=>{
      const message=String(error);
      if(/Host system is missing dependencies|lib[\w.+-]+\.so(?:\.\d+)*: cannot open shared object file/.test(message)){
        const dependency=message.split("\n").find(line=>/missing dependencies|cannot open shared object file/.test(line));
        const reason=`UNAVAILABLE ${engine.name()}: ${dependency?.trim()}. Install the engine's host libraries; ${purpose} NOT verified.`;
        process.stderr.write(reason+"\n");
        test.skip(reason);
      }
      throw error;
    });
}

describe("manual social publication over authenticated HTTP",()=>{
  const call=(path="",options:{method?:string;body?:unknown;user?:string|null}={})=>fetch(`${origin}/api/manual-social${path}`,{
    method:options.method??"GET",redirect:"manual",headers:{"content-type":"application/json",
      ...(options.user===null?{}:{"x-fixture-user":options.user??ids.owner})},
    body:options.body===undefined?undefined:JSON.stringify(options.body),
  });
  async function begin(provider:"instagram"|"youtube"){
    const r=await call(`/connect/${provider}`,{method:"POST"});
    expect(r.status).toBe(200);
    const consent=new URL((await r.json()).url);
    expect(consent.origin).toBe(provider==="instagram"?"https://www.facebook.com":"https://accounts.google.com");
    if (provider==="youtube") expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    else expect(consent.searchParams.get("config_id")).toBe("9876543");
    return consent.searchParams.get("state")!;
  }
  async function finish(provider:string,state:string,code:string,user?:string){
    const r=await call(`/connect/${provider}?${new URLSearchParams({state,code})}`,{user});
    expect(r.status).toBe(303);
    return r.headers.get("location");
  }
  async function connect(provider:"instagram"|"youtube"){
    expect(await finish(provider,await begin(provider),"granted")).toBe("/social-broadcast?social=connected");
    const snap=await (await call()).json();
    return snap.accounts.find((a:any)=>a.provider===provider);
  }
  async function draft(provider:"instagram"|"youtube",variant=1,folder=SOCIAL_BROADCAST_DRAFT_FOLDER){
    const media=syntheticMP4(720,1280,4,variant);
    validateShortMedia(media,provider);
    const f=await vault.create(ids.owner,wave(ids.owner),{name:"synthetic.mp4",folder,mediaType:"video/mp4",size:media.length});
    const saved=await vault.upload(ids.owner,f.id,Readable.from([media]),signal());
    return {draftId:f.id,sha256:saved.sha256};
  }
  const review=(a:any,media:{draftId:string;sha256:string|null},provider:"instagram"|"youtube")=>({
    accountId:a.id,accountRevision:a.revision,...media,caption:"Synthetic caption",
    title:provider==="youtube"?"Synthetic Shorts upload":"",visibility:provider==="youtube"?"private":"account",
    madeForKids:provider==="youtube"?false:null,approved:true,
  });
  const submit=(body:unknown,user?:string)=>call("/jobs",{method:"POST",body,user});
  const check=(id:string,user?:string)=>call(`/jobs/${id}/check`,{method:"POST",user});

  it("binds single-use consent to the member, rejects missing scope and unsupported accounts, and seals tokens",async()=>{
    expect((await call("",{user:null})).status).toBe(401);
    const pending=await begin("youtube");
    expect(await finish("youtube",pending,"granted",ids.friend)).toBe("/social-broadcast?social=expired");
    expect(social.state.calls).toEqual([]);
    expect(await finish("youtube",pending,"scope")).toBe("/social-broadcast?social=scope");
    expect(await finish("youtube",pending,"granted")).toBe("/social-broadcast?social=expired");
    expect(await finish("instagram",await begin("instagram"),"unsupported")).toBe("/social-broadcast?social=unsupported");
    const a=await connect("youtube");
    expect(a).toMatchObject({provider:"youtube",label:"Synthetic YouTube Channel"});
    const owner=await call();expect(owner.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await owner.text()).not.toContain("google-refresh");
    expect((await (await call("",{user:ids.friend})).json()).accounts).toEqual([]);
    expect((await pool.query("SELECT credential FROM manual_social_accounts")).rows[0].credential).not.toContain("google-refresh");
    expect((await call(`/accounts/${a.id}`,{method:"DELETE",user:ids.friend})).status).toBe(404);
    expect((await call(`/accounts/${a.id}`,{method:"DELETE"})).status).toBe(204);
    expect((await (await call()).json()).accounts).toEqual([]);
  });

  it("keeps YouTube uncertain until owner readback proves processing and the reviewed visibility, without resending",async()=>{
    const a=await connect("youtube"), media=await draft("youtube");
    const details=review(a,media,"youtube");
    const other=await draft("youtube",2,"Private/Family");
    expect(()=>validateShortMedia(Buffer.from("not a video"),"youtube")).toThrow(/MP4/);
    expect(()=>validateShortMedia(syntheticMP4(1280,720),"youtube")).toThrow(/portrait/);
    expect((await submit({...details,approved:false})).status).toBe(400);
    expect((await submit({...details,...other})).status).toBe(404);
    expect((await submit(details,ids.friend)).status).toBe(404);
    expect(social.state.uploads).toEqual([]);
    social.state.loseGoogleUpload=true;
    const r=await submit(details);expect(r.status).toBe(200);
    const job=await r.json();expect(job).toMatchObject({state:"unknown",resultUrl:null,canCheck:true});
    expect((await check(job.id,ids.friend)).status).toBe(404);
    expect(await (await check(job.id)).json()).toMatchObject({state:"processing",resultUrl:null});
    social.state.googleProcessing="succeeded";social.state.googleVisibility="unlisted";
    expect(await (await check(job.id)).json()).toMatchObject({state:"unknown",resultUrl:null});
    social.state.googleVisibility="private";
    expect(await (await check(job.id)).json()).toMatchObject({state:"confirmed",resultUrl:"https://www.youtube.com/watch?v=AbCdEF12345"});
    expect(await (await submit(details)).json()).toMatchObject({id:job.id,state:"confirmed"});
    expect(social.state.uploads).toEqual([{provider:"youtube",digest:media.sha256}]);
    expect(social.state.googleChecks).toBe(1);
    expect(await (await call()).text()).not.toContain("synthetic-secret-url");
  });

  it("uploads exact bytes to Instagram and permits only one publish under concurrent status checks",async()=>{
    const a=await connect("instagram"), media=await draft("instagram");
    const details=review(a,media,"instagram");
    const r=await submit(details);expect(r.status).toBe(200);
    const job=await r.json();expect(job).toMatchObject({state:"processing",resultUrl:null});
    expect(social.state.metaPublishes).toBe(0);
    social.state.instagramStatus="FINISHED";
    await Promise.all([check(job.id),check(job.id)]);
    expect(await (await check(job.id)).json()).toMatchObject({state:"confirmed",resultUrl:"https://www.instagram.com/reel/fixture/"});
    const media2=await draft("instagram",2);
    const second=await (await submit(review(a,media2,"instagram"))).json();
    social.state.loseMetaPublish=true;
    expect(await (await check(second.id)).json()).toMatchObject({state:"unknown",resultUrl:null});
    social.state.instagramStatus="PUBLISHED";
    expect(await (await check(second.id)).json()).toMatchObject({state:"unknown",resultUrl:null});
    expect((await (await submit(review(a,media2,"instagram"))).json()).id).toBe(second.id);
    expect(social.state.metaPublishes).toBe(2);
    expect(social.state.uploads).toEqual([{provider:"instagram",digest:media.sha256},{provider:"instagram",digest:media2.sha256}]);
  });

  it.skipIf(process.env.WNSP_SOCIAL_BROADCAST_BROWSER_TEST!=="1")("reviews the exact draft, destination and caption before a mobile browser can publish",async()=>{
    const a=await connect("youtube"), media=await draft("youtube");
    const browser=await chromium.launch({executablePath:process.env.WNSP_TEST_CHROMIUM_PATH||"/repl/tools/bin/chromium",args:["--no-sandbox"],
      env:Object.fromEntries(["HOME","PATH","TMPDIR","LANG"].filter(k=>process.env[k]).map(k=>[k,process.env[k]!]))});
    try {
      const page=await browser.newPage({viewport:{width:390,height:844}});
      page.setDefaultTimeout(6500);
      await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
      await page.goto(`${origin}/broadcast-fixture/compose/${ids.owner}`);
      await page.getByRole("button",{name:/synthetic\.mp4/i}).click();
      const publish=page.getByTestId("button-social-publish");
      await page.getByTestId("select-social-account").selectOption(a.id);
      expect(await publish.isDisabled()).toBe(true);
      await page.getByTestId("input-social-title").fill("Test title");
      await page.getByTestId("input-social-caption").fill("First caption");
      await page.getByTestId("radio-visibility-private").check();
      await page.getByTestId("radio-kids-no").check();
      await page.getByTestId("checkbox-social-approve").check();
      expect(await publish.isEnabled()).toBe(true);
      await page.getByTestId("input-social-caption").fill("Changed caption");
      expect(await publish.isDisabled()).toBe(true);
      expect(social.state.uploads).toEqual([]);
      await page.getByTestId("checkbox-social-approve").check();
      const posted=page.waitForRequest(r=>r.method()==="POST"&&new URL(r.url()).pathname==="/api/manual-social/jobs");
      await publish.click();
      expect((await posted).postDataJSON()).toEqual({...review(a,media,"youtube"),title:"Test title",caption:"Changed caption"});
      await page.locator("[data-testid^='status-job-']").filter({hasText:"Provider processing"}).waitFor();
      expect(await page.locator("[data-testid^='link-job-result-']").count()).toBe(0);
      expect(social.state.uploads).toEqual([{provider:"youtube",digest:media.sha256}]);
      expect(errors).toEqual([]);
    }finally{await browser.close();}
  },30_000);
});
const create=(size=5)=>vault.create(ids.owner,wave(ids.owner),input(size));
async function ready(bytes=Buffer.from("hello")){
  const file=await create(bytes.length);await vault.upload(ids.owner,file.id,Readable.from([bytes]),signal());return file;
}
async function request(path="",user:string|null=ids.owner,body?:unknown,method=body?"POST":"GET"){
  return fetch(origin+"/api/wave-vault"+path,{method,
    headers:{"Content-Type":"application/json",...(user?{"x-fixture-user":user}:{})},
    body:body?JSON.stringify(body):undefined});
}
async function bytes(user:string,id:string){
  const chunks:Buffer[]=[];await vault.download(user,id,new Writable({write(c,_e,done){chunks.push(Buffer.from(c));done();}}),signal());
  return Buffer.concat(chunks);
}

it.skipIf(process.env.WNSP_SOCIAL_BROADCAST_BROWSER_TEST!=="1")("uploads drafts and sends exact bytes over real private and public P2P signaling",async()=>{
  const {verifySocialBroadcastBrowser}=await import("./social-broadcast.browser.fixture");
  if(!broadcastBrowser)throw new Error("Social Broadcast fixture missing");
  await verifySocialBroadcastBrowser(origin,ids,broadcastBrowser.dropAllSockets);
},90_000);

it("keeps browser fixture keys off the actual vault routes, catalogue and blob boundary",async()=>{
  const browser=await chromium.launch({
    executablePath:process.env.WNSP_TEST_CHROMIUM_PATH||"/repl/tools/bin/chromium",
    headless:true,args:["--no-sandbox"],
  });
  try {
    const ownerContext=await browser.newContext(),recipientContext=await browser.newContext();
    const owner=await ownerContext.newPage(),recipient=await recipientContext.newPage();
    const outbound:string[]=[];
    for(const page of [owner,recipient]){
      page.on("request",req=>{
        const url=new URL(req.url());
        expect(url.origin).toBe(origin);
        if(url.pathname.startsWith("/api/"))outbound.push(req.postData()??"");
      });
    }
    await owner.goto(origin+"/fixture?user="+ids.owner);
    await recipient.goto(origin+"/fixture?user="+ids.friend);
    for(const page of [owner,recipient])await page.addScriptTag({url:origin+"/synthetic-pilot.js"});
    const init=async(page:typeof owner)=>page.evaluate(async()=>{
      const w=window as any;
      w.pilotDevice=await w.SyntheticVaultPilot.generatePilotDevice();
      return{publicKeys:w.pilotDevice.publicKeys,fingerprint:w.pilotDevice.fingerprint};
    });
    // Only public keys/pins cross independent fixture control; private keys
    // remain in separate browser contexts and never enter Node/server state.
    const senderPublic=await init(owner),recipientPublic=await init(recipient);
    const handle=await owner.evaluate(async({publicKeys,fingerprint})=>{
      const w=window as any,p=w.SyntheticVaultPilot;
      const packet=await p.sealSyntheticFile(w.pilotDevice,publicKeys,fingerprint);
      return p.uploadSyntheticPacket(packet);
    },recipientPublic);
    expect((await request(`/${handle.vaultId}/grants`,ids.owner,{address:wave(ids.friend)})).status).toBe(200);
    const read=async(page:typeof owner)=>page.evaluate(async({handle,senderPublic})=>{
      const w=window as any,p=w.SyntheticVaultPilot;
      const packet=await p.downloadSyntheticPacket(handle);
      return p.openSyntheticFile(packet,w.pilotDevice,senderPublic.publicKeys,senderPublic.fingerprint,handle.packetId);
    },{handle,senderPublic});
    expect(await read(owner)).toEqual(SYNTHETIC_FILE);
    expect(await read(recipient)).toEqual(SYNTHETIC_FILE);
    const row=(await pool.query("SELECT * FROM wave_vault_files WHERE id=$1",[handle.vaultId])).rows[0];
    const stored=blobs.values.get(blobs.key(ids.owner,handle.vaultId))!;
    expect(row.name).toBe(`${handle.packetId}.bin`);
    expect(row.folder).toBe("");
    expect(row.media_type).toBe("application/octet-stream");
    expect(Number(row.size)).toBe(stored.length);
    expect(row.sha256).toBe(createHash("sha256").update(stored).digest("hex"));
    const serverView=JSON.stringify({row,requests:outbound,blob:stored.toString("utf8")});
    for(const value of Object.values(SYNTHETIC_FILE))expect(serverView).not.toContain(value);
    expect(serverView).not.toContain("privateKey");
    const operator=await generatePilotDevice();
    await expect(openSyntheticFile(stored,operator,senderPublic.publicKeys,senderPublic.fingerprint,handle.packetId))
      .rejects.toThrow("No participant envelope");
    await expect(openSyntheticFile(stored,{...operator,fingerprint:recipientPublic.fingerprint},
      senderPublic.publicKeys,senderPublic.fingerprint,handle.packetId)).rejects.toThrow();
    // A storage/DB operator can recompute the vault's SHA-256. The browser
    // must still reject the modified packet using the independent sender pin.
    const modified=JSON.parse(stored.toString("utf8"));
    modified.ciphertext=(modified.ciphertext[0]==="A"?"B":"A")+modified.ciphertext.slice(1);
    const changed=Buffer.from(JSON.stringify(modified));
    expect(changed.length).toBe(stored.length);
    blobs.values.set(blobs.key(ids.owner,handle.vaultId),changed);
    await pool.query("UPDATE wave_vault_files SET sha256=$2 WHERE id=$1",
      [handle.vaultId,createHash("sha256").update(changed).digest("hex")]);
    // Changing the hash alone no longer passes the saved lane check.
    await expect(read(recipient)).rejects.toThrow("409");
    // The lane check is public too, so the operator can recompute it.
    await pool.query("UPDATE wave_vault_files SET lane_tag=$2 WHERE id=$1",
      [handle.vaultId,laneTag(LANE_TAG_LANES.WAVE_VAULT,"file",createHash("sha256").update(changed).digest("hex"))]);
    await expect(read(recipient)).rejects.toThrow("Invalid sender signature");
    blobs.values.set(blobs.key(ids.owner,handle.vaultId),stored);
    await pool.query("UPDATE wave_vault_files SET sha256=$2,lane_tag=$3 WHERE id=$1",
      [handle.vaultId,row.sha256,laneTag(LANE_TAG_LANES.WAVE_VAULT,"file",row.sha256)]);
    // Revoke platform access without deleting/re-encrypting fixture bytes.
    expect((await request(`/${handle.vaultId}/grants/${ids.friend}`,ids.owner,undefined,"DELETE")).status).toBe(200);
    expect((await request(`/${handle.vaultId}/content`,ids.friend)).status).toBe(404);
    expect((await request(`/${handle.vaultId}/content`,ids.stranger)).status).toBe(404);
    expect(await read(owner)).toEqual(SYNTHETIC_FILE);
  } finally {await browser.close();}
},30_000);

it("listing performance preserves access while using owner and grantee indexes",async()=>{
  // Match existing production schema declarations; no live database or DDL.
  await pool.query(`CREATE INDEX IF NOT EXISTS wave_vault_owner_idx ON wave_vault_files(owner_id,status);
    CREATE INDEX IF NOT EXISTS wave_vault_grantee_idx ON wave_vault_grants(user_id);
    INSERT INTO users(id) SELECT 'performance-user-'||n FROM generate_series(1,150) n;
    INSERT INTO wave_vault_files(id,owner_id,owner_wave,uri,name,size,sha256,generation,status,expires_at,created_at)
    SELECT 'performance-file-'||u||'-'||n,'performance-user-'||u,'wnsp://Ψ(12,3,H)/fixture',
      'wnsp://Ψ(12,3,H)/fixture/files/'||u||'/'||n,'synthetic.txt',5,repeat('a',64),'1',
      CASE WHEN n=200 THEN 'deleted' WHEN n=199 THEN 'pending' ELSE 'ready' END,
      now()+interval '1 hour',timestamp '2026-01-01'+(u*200+n)*interval '1 second'
      FROM generate_series(1,150) u CROSS JOIN generate_series(1,200) n;
    INSERT INTO wave_vault_grants(file_id,user_id,wave_address)
    SELECT id,'performance-user-1','wnsp://Ψ(12,3,H)/fixture'
      FROM wave_vault_files WHERE id IN ('performance-file-1-1','performance-file-2-1',
      'performance-file-2-199','performance-file-2-200','performance-file-3-1');
    INSERT INTO wave_vault_grants(file_id,user_id,wave_address)
    SELECT id,'10000000-0000-4000-8000-000000000003','wnsp://Ψ(12,3,H)/fixture'
      FROM wave_vault_files WHERE split_part(id,'-',4)::integer<=50;
    UPDATE users SET is_active=false WHERE id='performance-user-3';
    ANALYZE users; ANALYZE wave_vault_files; ANALYZE wave_vault_grants;`);
  const legacy=`SELECT f.* FROM wave_vault_files f JOIN users owner ON owner.id=f.owner_id
    WHERE f.status<>'deleted' AND (f.owner_id=$1 OR (owner.is_active=true AND f.status='ready'
      AND EXISTS(SELECT 1 FROM wave_vault_grants g WHERE g.file_id=f.id AND g.user_id=$1)))
    ORDER BY f.created_at DESC LIMIT 400`;
  const user="performance-user-1";
  const previous=await pool.query(legacy,[user]);
  const revised=await pool.query(VAULT_LIST_SQL,[user]);
  expect(revised.rows).toEqual(previous.rows);
  expect(revised.rows).toHaveLength(200); // 199 owned + one eligible incoming.
  expect(new Set(revised.rows.map(row=>row.id)).size).toBe(200);
  const samples:number[][]=[[],[]];
  const queries=[legacy,VAULT_LIST_SQL];
  for(let i=0;i<10;i++)for(const index of i%2?[1,0]:[0,1]){
    const start=performance.now();await pool.query(queries[index],[user]);
    if(i>=3)samples[index].push(performance.now()-start);
  }
  const plan=(await pool.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+VAULT_LIST_SQL,[user])).rows[0]["QUERY PLAN"][0];
  const planText=JSON.stringify(plan);
  expect(planText).toContain("wave_vault_owner_idx");
  expect(planText).toContain("wave_vault_grantee_idx");
  const medians=samples.map(values=>values.sort((a,b)=>a-b)[3]);
  process.stdout.write("VAULT_SYNTHETIC_QUERY_BASELINE "+JSON.stringify({
    totalFiles:30000,returned:revised.rowCount,legacyMedianMs:medians[0],
    revisedMedianMs:medians[1],revisedPlanExecutionMs:plan["Execution Time"],
    scope:"disposable local PostgreSQL; existing indexes; not production latency",
  })+"\n");
  // Revocation and inactive-owner rules remain immediate on the next request.
  await pool.query("DELETE FROM wave_vault_grants WHERE user_id=$1 AND file_id='performance-file-2-1'",[user]);
  expect((await vault.list(user)).files).toHaveLength(199);
  const capped = await pool.query(VAULT_LIST_SQL,[ids.stranger]);
  expect(capped.rows).toHaveLength(400);
  expect(capped.rows).toEqual((await pool.query(legacy,[ids.stranger])).rows);
});
describe("private wave filing with real isolated PostgreSQL",()=>{
  it("keeps Social Broadcast drafts owner-only even if a stale grant exists",async()=>{
    const content=Buffer.from("private broadcast draft");
    const reservation=await request("",ids.owner,{...input(content.length),folder:SOCIAL_BROADCAST_DRAFT_FOLDER});
    expect(reservation.status).toBe(201);
    const {file}=await reservation.json();
    expect((await vault.upload(ids.owner,file.id,Readable.from([content]),signal())).status).toBe("ready");
    expect(await bytes(ids.owner,file.id)).toEqual(content);
    expect((await request(`/${file.id}/grants`,ids.owner,{address:wave(ids.friend)})).status).toBe(409);
    expect((await request(`/${file.id}`,ids.owner,{name:file.name,folder:""},"PATCH")).status).toBe(409);
    const ordinary=await ready();
    expect((await request(`/${ordinary.id}`,ids.owner,{name:ordinary.name,folder:SOCIAL_BROADCAST_DRAFT_FOLDER},"PATCH")).status).toBe(409);
    // Even a grant left by an older writer cannot provide a catalogue entry or bytes.
    await pool.query("INSERT INTO wave_vault_grants(file_id,user_id,wave_address) VALUES($1,$2,$3)",
      [file.id,ids.friend,wave(ids.friend)]);
    expect((await (await request("",ids.friend)).json()).files).not.toEqual(expect.arrayContaining([expect.objectContaining({id:file.id})]));
    expect((await request(`/${file.id}/content`,ids.friend)).status).toBe(404);
    expect((await request(`/${file.id}/content`,ids.stranger)).status).toBe(404);
    expect((await request(`/${file.id}/content`,null)).status).toBe(401);
    expect((await request(`/${file.id}`,ids.friend,undefined,"DELETE")).status).toBe(404);
    expect((await request(`/${file.id}`,ids.owner,undefined,"DELETE")).status).toBe(200);
    expect(blobs.values.has(blobs.key(ids.owner,file.id))).toBe(false);
  });
  it("bounds reservations in the reserved Social Broadcast folder",async()=>{
    const draft={...input(1),folder:SOCIAL_BROADCAST_DRAFT_FOLDER};
    expect((await request("",ids.owner,{...draft,size:SOCIAL_BROADCAST_DRAFT_LIMITS.maxBytes+1})).status).toBe(413);
    for(let n=0;n<SOCIAL_BROADCAST_DRAFT_LIMITS.maxFiles-1;n++){
      await vault.create(ids.owner,wave(ids.owner),draft);
    }
    const results=await Promise.allSettled([vault.create(ids.owner,wave(ids.owner),draft),vault.create(ids.owner,wave(ids.owner),draft)]);
    expect(results.map(result=>result.status).sort()).toEqual(["fulfilled","rejected"]);
    expect((await vault.list(ids.owner)).files.filter(f=>f.folder===SOCIAL_BROADCAST_DRAFT_FOLDER)).toHaveLength(10);
    expect((await request("",ids.friend,draft)).status).toBe(201);
  });
  it("stores complete original bytes and immutable coordinate/catalogue metadata",async()=>{
    const payload=Buffer.from([0,255,12,78,92]),file=await ready(payload);
    const list=await vault.list(ids.owner),stored=list.files[0];
    expect(stored.uri).toBe(wave(ids.owner)+"/files/"+file.id);
    expect(stored.sha256).toBe(createHash("sha256").update(payload).digest("hex"));
    expect(await bytes(ids.owner,file.id)).toEqual(payload);
    expect(JSON.stringify(list)).not.toContain("generation");
    expect((await vault.list(ids.stranger)).files).toHaveLength(0);
  });
  it("uses authenticated permissions, never possession of a URI or guessed UUID",async()=>{
    const file=await ready();
    await expect(vault.file(ids.stranger,file.id)).rejects.toThrow("unavailable");
    expect((await request(`/${file.id}/content`,ids.stranger)).status).toBe(404);
    expect((await request(`/${file.id}/content`,null)).status).toBe(401);
    expect((await request(`/${file.id}`,ids.stranger,{name:"stolen",folder:""},"PATCH")).status).toBe(404);
  });
  it("shares with one stable account, revokes future reads and forbids forwarding/deletion by recipients",async()=>{
    const file=await ready();
    await vault.grant(ids.owner,file.id,ids.friend,wave(ids.friend));
    expect((await vault.list(ids.friend)).files[0].isOwner).toBe(false);
    expect(await bytes(ids.friend,file.id)).toEqual(Buffer.from("hello"));
    await expect(vault.grant(ids.friend,file.id,ids.stranger,wave(ids.stranger))).rejects.toThrow("unavailable");
    await expect(vault.remove(ids.friend,file.id)).rejects.toThrow("unavailable");
    await vault.revoke(ids.owner,file.id,ids.friend);
    await expect(bytes(ids.friend,file.id)).rejects.toThrow("unavailable");
    expect((await vault.list(ids.stranger)).files).toHaveLength(0);
  });
  it("closes an in-flight transfer on grant or session revocation",async()=>{
    const file=await ready();await vault.grant(ids.owner,file.id,ids.friend,wave(ids.friend));
    const ticket=transfers.start(ids.friend,"session-"+ids.friend,file.id,false);
    await vault.revoke(ids.owner,file.id,ids.friend);expect(ticket.signal.aborted).toBe(true);ticket.finish();
    const owner=transfers.start(ids.owner,"session-"+ids.owner,file.id,false);
    notifySessionRevoked("session-"+ids.owner);expect(owner.signal.aborted).toBe(true);owner.finish();
  });
  it("rejects duplicate uploads and never exposes pending files to a recipient",async()=>{
    const file=await create();
    await expect(vault.grant(ids.owner,file.id,ids.friend,wave(ids.friend))).rejects.toThrow("verified");
    const out=await Promise.allSettled([
      vault.upload(ids.owner,file.id,Readable.from([Buffer.from("hello")]),signal()),
      vault.upload(ids.owner,file.id,Readable.from([Buffer.from("hello")]),signal()),
    ]);
    expect(out.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect((await vault.file(ids.owner,file.id)).status).toBe("ready");
  });
  it("cleans up incomplete bytes without a ready catalogue record",async()=>{
    const file=await create(10);
    await expect(vault.upload(ids.owner,file.id,Readable.from([Buffer.from("short")]),signal())).rejects.toThrow();
    expect((await vault.file(ids.owner,file.id)).status).toBe("failed");
    expect(blobs.values.size).toBe(0);expect((await vault.list(ids.owner)).usedBytes).toBe("0");
  });
  it("does not hang or claim success when storage fails before consuming the upload",async()=>{
    const file=await create();blobs.failWrite=true;
    await expect(vault.upload(ids.owner,file.id,Readable.from([Buffer.from("hello")]),signal())).rejects.toThrow("storage write");
    expect((await vault.file(ids.owner,file.id)).status).toBe("failed");
  });
  it("detects corrupted bytes before releasing the final download chunk",async()=>{
    const file=await ready();blobs.values.set(blobs.key(ids.owner,file.id),Buffer.from("wrong"));
    const writes:Buffer[]=[];
    await expect(vault.download(ids.owner,file.id,new Writable({write(c,_e,next){writes.push(c);next();}}),signal())).rejects.toThrow("integrity");
    expect(writes).toHaveLength(0);
  });
  it("serializes quota reservations from competing uploads",async()=>{
    for(let n=0;n<3;n++)await create(256*1024*1024);
    const out=await Promise.allSettled([create(256*1024*1024),create(256*1024*1024)]);
    expect(out.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect((await vault.list(ids.owner)).usedBytes).toBe(String(1024*1024*1024));
  });
  it("releases expired unused reservations but never silently drops stored data",async()=>{
    const f=await create(256*1024*1024);
    await pool.query("UPDATE wave_vault_files SET expires_at=now()-interval '1 second' WHERE id=$1",[f.id]);
    await create(0);
    await expect(vault.file(ids.owner,f.id)).rejects.toThrow("unavailable");
    expect((await vault.list(ids.owner)).usedBytes).toBe("0");
  });
  it("keeps deletion private and quota held until physical cleanup succeeds",async()=>{
    const f=await ready();await vault.grant(ids.owner,f.id,ids.friend,wave(ids.friend));blobs.failRemove=true;
    await expect(vault.remove(ids.owner,f.id)).rejects.toThrow("cleanup is pending");
    expect((await vault.file(ids.owner,f.id)).status).toBe("deleting");
    await expect(bytes(ids.friend,f.id)).rejects.toThrow("unavailable");
    expect((await vault.list(ids.owner)).usedBytes).toBe("5");
    blobs.failRemove=false;await vault.remove(ids.owner,f.id);
    expect((await vault.list(ids.owner)).usedBytes).toBe("0");
  });
  it("does not grant access after concurrent deletion",async()=>{
    const f=await ready();
    await Promise.allSettled([vault.remove(ids.owner,f.id),vault.grant(ids.owner,f.id,ids.friend,wave(ids.friend))]);
    await expect(bytes(ids.friend,f.id)).rejects.toThrow("unavailable");
  });
  it("serves unsafe types as private attachments with no inline execution",async()=>{
    const payload=Buffer.from("<script>window.compromised=true</script>");
    const f=await vault.create(ids.owner,wave(ids.owner),{...input(payload.length),name:"private.html",mediaType:"text/html"});
    const uploaded=await fetch(origin+`/api/wave-vault/${f.id}/content`,{method:"PUT",
      headers:{"x-fixture-user":ids.owner,"Content-Type":"application/octet-stream"},body:payload});
    expect(uploaded.status).toBe(200);
    const response=await request(`/${f.id}/content`);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(payload);
  });
  it("authenticates before parsing oversized metadata, validates folder paths and enforces rate limits",async()=>{
    expect((await request("",null,{name:"x".repeat(60_000)})).status).toBe(401);
    expect((await request("",ids.owner,{name:"x".repeat(60_000)})).status).toBe(413);
    expect((await request("",ids.owner,{...input(),folder:"../private"})).status).toBe(400);
    expect((await request("",ids.owner,{...input(),ownerId:ids.stranger})).status).toBe(400);
    expect((await request("",ids.owner,{...input(),mediaType:"video/mp4; codecs=avc1"})).status).toBe(201);
    fixture.rate=false;expect((await request("",ids.owner,input())).status).toBe(429);
  });
  it("fails closed when private storage protection cannot be verified",async()=>{
    blobs.enabled=false;
    expect((await (await request()).json()).storageReady).toBe(false);
    expect((await request("",ids.owner,input())).status).toBe(503);
    expect((await vault.list(ids.owner)).files).toHaveLength(0);
  });
  it("preserves empty files and owner-only rename/move without altering content",async()=>{
    const f=await ready(Buffer.alloc(0));
    await vault.rename(ids.owner,f.id,"empty.bin","Archives/2026");
    expect(await bytes(ids.owner,f.id)).toEqual(Buffer.alloc(0));
    expect((await vault.file(ids.owner,f.id)).folder).toBe("Archives/2026");
  });
  it("stores only a placeholder and an unreadable record for locked names, through upload, list, rename and sharing",async()=>{
    const {ensureDeviceKemIdentity,exportDevicePqPublicBundle,generateDeviceIdentity,sealPrivateVaultRecord,wrapPrivateVaultRecordKeyForRecipient}=
      await import("@shared/wls-self-custodial-tx");
    const {lockVaultFileDetails,openVaultFileDetails,wrapVaultFileDetailsForRecipient}=
      await import("../../nexusos/src/lib/locked-vault-file-details");
    const ownerKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(91)),new Uint8Array(64).fill(92));
    const friendKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(93)),new Uint8Array(64).fill(94));
    const envelope=await sealPrivateVaultRecord({payload:"rune bytes",coordinate:{wdm:12,oam:3,pol:"H",dir:"+k"},
      recordType:"wave_vault_file",contentType:"image/png"},ownerKey);
    const ciphertext=Buffer.from(JSON.stringify(envelope));
    const lockedDetails=await lockVaultFileDetails({name:"rune2.png",folder:"Art/Runes"},ownerKey);
    const sealedMeta={name:"Locked file",folder:"",mediaType:"application/vnd.wls.pq-envelope+json",size:ciphertext.length,lockedDetails};

    // The real name may not travel in plain fields, and only device-locked files may carry a locked name.
    expect((await request("",ids.owner,{...sealedMeta,name:"rune2.png"})).status).toBe(400);
    expect((await request("",ids.owner,{...sealedMeta,folder:"Art"})).status).toBe(400);
    expect((await request("",ids.owner,{...sealedMeta,mediaType:"image/png"})).status).toBe(400);
    expect((await request("",ids.owner,{...sealedMeta,lockedDetails:{...lockedDetails,keyEnvelope:{...lockedDetails.keyEnvelope,ownerAddress:friendKey.address}}})).status).toBe(400);
    const created=await request("",ids.owner,sealedMeta);
    expect(created.status).toBe(201);
    const {file}=await created.json();
    await vault.upload(ids.owner,file.id,Readable.from([ciphertext]),signal());

    const row=(await pool.query("SELECT name,folder,locked_details,encryption_version FROM wave_vault_files WHERE id=$1",[file.id])).rows[0];
    // Locked names are sealed with version 2; the version 1 file itself is labelled version 1.
    expect(JSON.parse(row.locked_details).keyEnvelope.schema).toBe("WLS_PQ_ENVELOPE/2");
    expect(row.encryption_version).toBe(1);
    expect(row.name).toBe("Locked file");
    expect(row.folder).toBe("");
    expect(row.locked_details).not.toContain("rune2");
    expect(row.locked_details).not.toContain("Runes");
    const ownerList=await (await request()).json();
    const listed=ownerList.files.find((f:any)=>f.id===file.id);
    expect(listed.name).toBe("Locked file");
    expect(listed.encryptionVersion).toBe(1);
    expect(await openVaultFileDetails(listed.lockedDetails,ownerKey)).toEqual({name:"rune2.png",folder:"Art/Runes"});
    const download=await fetch(`${origin}/api/wave-vault/${file.id}/content`,{headers:{"x-fixture-user":ids.owner}});
    expect(download.headers.get("content-disposition")).not.toContain("rune2");
    await download.arrayBuffer();

    // Renaming keeps the name locked and the same details key; plain renames and key swaps are refused.
    expect((await request(`/${file.id}`,ids.owner,{name:"rune3.png",folder:"Art"},"PATCH")).status).toBe(409);
    const otherKey=await lockVaultFileDetails({name:"rune3.png",folder:"Art"},ownerKey);
    expect((await request(`/${file.id}`,ids.owner,{name:"Locked file",folder:"",lockedDetails:otherKey},"PATCH")).status).toBe(400);
    const renamedDetails=await lockVaultFileDetails({name:"rune3.png",folder:"Art/Final"},ownerKey,{existing:listed.lockedDetails});
    expect((await request(`/${file.id}`,ids.owner,{name:"Locked file",folder:"",lockedDetails:renamedDetails},"PATCH")).status).toBe(200);

    // Sharing: the locked name must go to the same recipient key as the file key.
    const bundle=exportDevicePqPublicBundle(friendKey);
    const keyWrap=await wrapPrivateVaultRecordKeyForRecipient(envelope,ownerKey,bundle);
    const detailsKeyWrap=await wrapVaultFileDetailsForRecipient(renamedDetails,ownerKey,bundle);
    expect((await request(`/${file.id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap})).status).toBe(400);
    expect((await request(`/${file.id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap:detailsKeyWrap,detailsKeyWrap:keyWrap})).status).toBe(400);
    expect((await request(`/${file.id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap,detailsKeyWrap})).status).toBe(200);
    const friendList=await (await request("",ids.friend)).json();
    const shared=friendList.files.find((f:any)=>f.id===file.id);
    expect(shared.name).toBe("Locked file");
    expect(await openVaultFileDetails(shared.lockedDetails,friendKey,shared.recipientDetailsKeyWrap))
      .toEqual({name:"rune3.png",folder:"Art/Final"});

    // Older files keep their stored names and cannot be given a locked name afterwards.
    const older=await ready();
    expect((await request(`/${older.id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap,detailsKeyWrap})).status).toBe(400);
    expect((await request(`/${older.id}`,ids.owner,{name:"Locked file",folder:"",lockedDetails:renamedDetails},"PATCH")).status).toBe(409);
    expect((await request(`/${older.id}`,ids.owner,{name:"older.mp4",folder:"Private"},"PATCH")).status).toBe(200);
    const olderListed=(await (await request()).json()).files.find((f:any)=>f.id===older.id);
    expect(olderListed).toMatchObject({name:"older.mp4",folder:"Private"});
    expect(olderListed.lockedDetails).toBeUndefined();
    expect(olderListed.encryptionVersion).toBeUndefined();

    // A new owner-only version 2 file is labelled version 2 and still shares with either wrap version.
    const {sealPrivateVaultRecordV2,sealPrivateVaultChunkedRecordV2,openAnySharedVaultRecord,wrapAnyVaultRecordForRecipient}=
      await import("@shared/wave-vault-owner-v2");
    const v2Envelope=await sealPrivateVaultRecordV2({payload:"v2 rune bytes",coordinate:{wdm:12,oam:3,pol:"H",dir:"+k"},
      recordType:"wave_vault_file",contentType:"image/png"},ownerKey);
    const v2Bytes=Buffer.from(JSON.stringify(v2Envelope));
    const v2Details=await lockVaultFileDetails({name:"rune4.png",folder:""},ownerKey);
    const v2Created=await request("",ids.owner,{...sealedMeta,size:v2Bytes.length,lockedDetails:v2Details});
    expect(v2Created.status).toBe(201);
    const v2File=(await v2Created.json()).file;
    await vault.upload(ids.owner,v2File.id,Readable.from([v2Bytes]),signal());
    expect((await pool.query("SELECT encryption_version FROM wave_vault_files WHERE id=$1",[v2File.id])).rows[0].encryption_version).toBe(2);
    expect((await (await request()).json()).files.find((f:any)=>f.id===v2File.id).encryptionVersion).toBe(2);
    const v2Wrap=await wrapAnyVaultRecordForRecipient(v2Envelope,ownerKey,bundle,null);
    const v2DetailsWrap=await wrapVaultFileDetailsForRecipient(v2Details,ownerKey,bundle);
    expect((await request(`/${v2File.id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap:v2Wrap,detailsKeyWrap:v2DetailsWrap})).status).toBe(200);
    const v2Shared=(await (await request("",ids.friend)).json()).files.find((f:any)=>f.id===v2File.id);
    expect(v2Shared.encryptionVersion).toBe(2);
    const v2Download=await fetch(`${origin}/api/wave-vault/${v2File.id}/content`,{headers:{"x-fixture-user":ids.friend}});
    const v2Opened=await openAnySharedVaultRecord(JSON.parse(Buffer.from(await v2Download.arrayBuffer()).toString("utf8")),v2Shared.recipientKeyWrap,friendKey);
    expect(new TextDecoder().decode(v2Opened.plaintextBytes)).toBe("v2 rune bytes");

    // Chunked version 2 containers are labelled from their magic bytes.
    const chunked=(await sealPrivateVaultChunkedRecordV2({payload:new Uint8Array(70_000).fill(5),coordinate:{wdm:12,oam:3,pol:"H",dir:"+k"},chunkSize:65536},ownerKey)).toUint8Array();
    const chunkedCreated=await request("",ids.owner,{...sealedMeta,mediaType:"application/vnd.wls.pq-envelope-chunked+bin",size:chunked.length,
      lockedDetails:await lockVaultFileDetails({name:"big.bin",folder:""},ownerKey)});
    const chunkedFile=(await chunkedCreated.json()).file;
    await vault.upload(ids.owner,chunkedFile.id,Readable.from([Buffer.from(chunked.subarray(0,5)),Buffer.from(chunked.subarray(5))]),signal());
    expect((await (await request()).json()).files.find((f:any)=>f.id===chunkedFile.id).encryptionVersion).toBe(2);
  });
  // Founder decision, 30 December 2026: the full audit does not run Linux WebKit.
  for(const engine of [chromium,firefox,...(process.env.WNSP_NO_LINUX_WEBKIT_TEST==="1"?[]:[webkit])]){
  it(`${engine.name()}: refreshes an already-open independent receiver after grant and restored-page revoke`,async(test)=>{
    const browser=await launchNativeEngine(engine,test,"lifecycle");
    try {
      const receiverContext=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
      const senderContext=await browser.newContext({viewport:{width:1024,height:768}});
      const receiver=await receiverContext.newPage(),sender=await senderContext.newPage();
      await receiver.clock.install();
      const runtimeErrors:string[]=[];
      receiver.on("pageerror",error=>runtimeErrors.push(error.message));
      sender.on("pageerror",error=>runtimeErrors.push(error.message));
      await receiver.goto(origin+`/fixture?user=${ids.friend}`);
      await receiver.getByTestId("vault-tab-shared").click();
      await receiver.getByTestId("vault-empty").waitFor();
      const receiverNavigations:string[]=[];
      receiver.on("framenavigated",frame=>{if(frame===receiver.mainFrame())receiverNavigations.push(frame.url());});
      await sender.goto(origin+"/fixture");
      await sender.getByTestId("vault-upload-open").click();
      // Wave Vault now sets up a key and turns locking on by default; this test covers plain files.
      await sender.getByTestId("vault-encrypt-toggle").waitFor({timeout:15_000});
      await sender.getByTestId("vault-generate-device-key").waitFor({state:"detached",timeout:15_000});
      await sender.getByTestId("vault-encrypt-toggle").uncheck();
      const payload=Buffer.concat([Buffer.from("Private family file: separate sender and receiver sessions"),Buffer.from([0,255,128,13,10])]);
      await sender.getByTestId("vault-file-input").setInputFiles({
        name:"family-test.txt",mimeType:"text/plain",buffer:payload,
      });
      const createdPromise=sender.waitForResponse(r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="POST");
      await sender.getByTestId("vault-upload-submit").click();
      const id=(await (await createdPromise).json()).file.id;
      await sender.getByTestId(`vault-share-${id}`).click();
      await sender.getByTestId("vault-grant-address").fill(wave(ids.friend));
      await sender.getByRole("button",{name:"Grant access",exact:true}).click();
      await sender.getByTestId(`vault-revoke-${ids.friend}`).waitFor();
      // No receiver reload, account switch, manual Refresh or synthetic focus event:
      // the foreground interval must discover a grant made by a different session.
      await receiver.getByTestId(`vault-file-${id}`).waitFor({timeout:15_000});
      expect(receiverNavigations).toEqual([]);
      expect(await receiver.evaluate(()=>(window as any).fixtureUser)).toBe(ids.friend);
      const downloaded=receiver.waitForEvent("download");
      await receiver.getByTestId(`vault-download-${id}`).click();
      expect(readFileSync(await (await downloaded).path())).toEqual(payload);
      // Switch only AFTER discovery/download: a new account key must not be
      // responsible for discovering the incoming grant. Reuse the populated cache
      // to test isolation, with both server cookies and client identity changed.
      await receiverContext.addCookies([{name:"fixture_user",value:ids.stranger,url:origin,httpOnly:true,sameSite:"Lax"}]);
      await receiver.evaluate(id=>(window as any).switchFixture(id),ids.stranger);
      await receiver.getByTestId("vault-tab-shared").click();
      await receiver.getByTestId("vault-empty").waitFor();
      expect(await receiver.getByTestId(`vault-file-${id}`).count()).toBe(0);
      const isolatedIndex=await receiverContext.request.get(origin+"/api/wave-vault");
      expect(isolatedIndex.status()).toBe(200);
      expect((await isolatedIndex.json()).files).toEqual([]);
      expect((await receiverContext.request.get(origin+`/api/wave-vault/${id}/content`)).status()).toBe(404);
      await receiverContext.addCookies([{name:"fixture_user",value:ids.friend,url:origin,httpOnly:true,sameSite:"Lax"}]);
      await receiver.evaluate(id=>(window as any).switchFixture(id),ids.friend);
      await receiver.getByTestId("vault-tab-shared").click();
      await receiver.getByTestId(`vault-file-${id}`).waitFor();
      // Stop polling before revocation so a later interval cannot accidentally
      // satisfy the restoration assertion if the pageshow handler is removed.
      await receiver.clock.pauseAt(await receiver.evaluate(()=>Date.now()+1_000));
      sender.on("dialog",dialog=>void dialog.accept());
      await sender.getByTestId(`vault-revoke-${ids.friend}`).click();
      await sender.getByText("No addresses have access yet.").waitFor();
      expect(await receiver.getByTestId(`vault-file-${id}`).isVisible()).toBe(true);
      const restoredIndex=receiver.waitForResponse(r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="GET");
      // Exercise the restored-page handler deterministically, not browser BFCache
      // eligibility or real iOS suspension. Linux WebKit is not physical iPhone proof.
      await receiver.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
      expect((await (await restoredIndex).json()).files).toEqual([]);
      await receiver.clock.resume();
      await receiver.getByTestId("vault-empty").waitFor({timeout:10_000});
      expect(await receiver.getByTestId(`vault-file-${id}`).count()).toBe(0);
      expect((await receiverContext.request.get(origin+`/api/wave-vault/${id}/content`)).status()).toBe(404);
      expect((await senderContext.request.get(origin+`/api/wave-vault/${id}/content`)).status()).toBe(200);
      expect(receiverNavigations).toEqual([]);
      expect(runtimeErrors).toEqual([]);
      await receiverContext.close();await senderContext.close();
    } finally {await browser.close();}
  },60_000);
  it(`${engine.name()}: reports rising native upload progress and cancels mid-transfer without storing a file`,async(test)=>{
    const browser=await launchNativeEngine(engine,test,"upload progress");
    // Disk-backed, multi-MiB random sources selected through the real file input.
    const size=16*1024*1024;
    const sourceDir=mkdtempSync(join(tmpdir(),"wnsp-vault-progress-"));
    const completePath=join(sourceDir,"progress-complete.bin"),cancelPath=join(sourceDir,"progress-cancel.bin");
    const payload=randomBytes(size);
    writeFileSync(completePath,payload);writeFileSync(cancelPath,randomBytes(size));
    // Slow fixture storage so TCP backpressure paces the browser's real bytes-sent events.
    blobs.bytesPerSecond=4*1024*1024;
    try {
      const context=await browser.newContext({viewport:{width:1024,height:768}});
      const page=await context.newPage(),runtimeErrors:string[]=[];
      page.on("pageerror",error=>runtimeErrors.push(error.message));
      await page.goto(origin+"/fixture");
      // Record every rendered "Uploading N%" in the dialog, as the person sees it.
      const watchProgress=()=>page.evaluate(()=>{
        const seen:number[]=[];(window as any).progressSeen=seen;
        const record=()=>{
          const text=document.querySelector('[data-testid="vault-transfer-progress-dialog"]')?.textContent??"";
          const match=/Uploading (\d+)%/.exec(text);
          if(match&&seen[seen.length-1]!==Number(match[1]))seen.push(Number(match[1]));
        };
        new MutationObserver(record).observe(document.body,{subtree:true,childList:true,characterData:true});
      });
      const progressSeen=()=>page.evaluate(()=>[...(window as any).progressSeen] as number[]);
      const openPlainUpload=async(path:string)=>{
        await page.getByTestId("vault-upload-open").click();
        await page.getByTestId("vault-generate-device-key").waitFor({state:"detached",timeout:15_000});
        await page.getByTestId("vault-encrypt-toggle").uncheck();
        await page.getByTestId("vault-file-input").setInputFiles(path);
      };

      // 1. Complete upload: progress must rise through intermediate values before the file is ready.
      await openPlainUpload(completePath);
      await watchProgress();
      const created=page.waitForResponse(r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="POST");
      const put=page.waitForResponse(r=>/\/api\/wave-vault\/[0-9a-f-]+\/content$/.test(r.url())&&r.request().method()==="PUT",{timeout:60_000});
      await page.getByTestId("vault-upload-submit").click();
      const id=(await (await created).json()).file.id;
      const putResponse=await put;
      expect(putResponse.status()).toBe(200);
      // Chromium's inspector may evict the response body after a large request; check the server record.
      expect((await pool.query("SELECT status FROM wave_vault_files WHERE id=$1",[id])).rows[0]?.status).toBe("ready");
      await page.getByTestId(`vault-download-${id}`).waitFor({timeout:15_000});
      const completeSeen=await progressSeen();
      const partial=completeSeen.filter(value=>value>0&&value<100);
      expect(partial.length,`observed ${JSON.stringify(completeSeen)}`).toBeGreaterThanOrEqual(2);
      for(let i=1;i<completeSeen.length;i++)expect(completeSeen[i]).toBeGreaterThan(completeSeen[i-1]);
      expect(blobs.values.get(ids.owner+"/"+id)?.equals(payload)).toBe(true);
      // Progress clears after completion.
      await page.getByTestId("vault-upload-dialog").waitFor({state:"detached",timeout:10_000});
      expect(await page.getByTestId("vault-upload-progress").count()).toBe(0);
      expect(await page.getByTestId("vault-transfer-progress-banner").count()).toBe(0);

      // 2. Cancel mid-transfer: the request aborts, the server keeps no file, progress clears.
      blobs.bytesPerSecond=1024*1024;
      await openPlainUpload(cancelPath);
      await watchProgress();
      const cancelCreated=page.waitForResponse(r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="POST");
      const putFailed=page.waitForEvent("requestfailed",{predicate:r=>r.method()==="PUT",timeout:30_000});
      await page.getByTestId("vault-upload-submit").click();
      const cancelId=(await (await cancelCreated).json()).file.id;
      await page.waitForFunction(()=>((window as any).progressSeen as number[]).some(v=>v>0&&v<100),undefined,{timeout:30_000});
      expect(blobs.values.has(ids.owner+"/"+cancelId)).toBe(false);
      await page.getByRole("button",{name:"Cancel uploads",exact:true}).click();
      expect((await putFailed).url()).toBe(origin+`/api/wave-vault/${cancelId}/content`);
      await page.getByText("Upload cancelled: progress-cancel.bin").waitFor({timeout:10_000});
      expect(await page.getByTestId("vault-upload-progress").count()).toBe(0);
      expect(await page.getByTestId("vault-upload-dialog").count()).toBe(0);
      expect(await page.getByText(/Uploading \d+%/).count()).toBe(0);
      expect(Math.max(...await progressSeen())).toBeLessThan(100);
      // The server saw the disconnect and recorded a failed, byte-free reservation.
      await expect.poll(async()=>(await pool.query("SELECT status FROM wave_vault_files WHERE id=$1",[cancelId])).rows[0]?.status,{timeout:15_000}).toBe("failed");
      expect(blobs.values.has(ids.owner+"/"+cancelId)).toBe(false);
      expect((await context.request.get(origin+`/api/wave-vault/${cancelId}/content`)).status()).not.toBe(200);
      expect(runtimeErrors).toEqual([]);
      await context.close();
    } finally {await browser.close();rmSync(sourceDir,{recursive:true,force:true});}
  },120_000);
  }
  it("handles real browser upload/download, sharing and account-switch privacy",async()=>{
    const browser=await chromium.launch({executablePath:process.env.WNSP_TEST_CHROMIUM_PATH||"/repl/tools/bin/chromium",headless:true,args:["--no-sandbox"]});
    try {
      const context=await browser.newContext({viewport:{width:402,height:874},acceptDownloads:true});
      const page=await context.newPage(),runtimeErrors:string[]=[];
      page.on("pageerror",error=>runtimeErrors.push(error.message));
      await page.goto(origin+"/fixture");
      await page.getByTestId("vault-upload-open").click();
      // Locked uploads are on by default once the automatic key exists; this test covers plain files.
      await page.getByTestId("vault-generate-device-key").waitFor({state:"detached",timeout:15_000});
      await page.getByTestId("vault-encrypt-toggle").uncheck();
      const payload=Buffer.from("<script>window.compromised=true</script>");
      await page.getByTestId("vault-file-input").setInputFiles({name:"private.html",mimeType:"text/html",buffer:payload});
      await page.getByTestId("vault-upload-folder").fill("Private/Family");
      const reserved=page.waitForResponse(response=>response.url()===origin+"/api/wave-vault"&&response.request().method()==="POST",{timeout:10_000});
      await page.getByTestId("vault-upload-submit").click();
      const created=await reserved;
      expect(created.status()).toBe(201);
      const id=(await created.json()).file.id;
      await page.getByTestId(`vault-download-${id}`).waitFor({timeout:10_000});
      const downloaded=page.waitForEvent("download");
      await page.getByTestId(`vault-download-${id}`).click();
      expect(readFileSync(await (await downloaded).path())).toEqual(payload);
      expect(await page.evaluate(()=>Boolean((window as any).compromised))).toBe(false);
      await page.getByTestId(`vault-share-${id}`).click();
      await page.getByTestId("recipient-picker-open").click();
      await page.getByTestId("recipient-picker-select").click();
      expect(await page.getByTestId("vault-grant-address").inputValue()).toBe(wave(ids.friend));
      expect(await vault.grants(ids.owner,id)).toHaveLength(0);
      await page.getByRole("button",{name:"Grant access",exact:true}).click();
      await page.getByTestId(`vault-revoke-${ids.friend}`).waitFor({timeout:10_000});
      await page.getByRole("button",{name:"Close access dialog"}).click();
      await context.addCookies([{name:"fixture_user",value:ids.friend,url:origin,httpOnly:true,sameSite:"Lax"}]);
      await page.evaluate(id=>(window as any).switchFixture(id),ids.friend);
      await page.getByTestId("vault-tab-shared").click();
      await page.getByTestId(`vault-file-${id}`).waitFor({timeout:10_000});
      await page.getByTestId("vault-tab-owned").click();
      await page.getByTestId("vault-empty").waitFor({timeout:10_000});
      // A refresh must not strand a failed physical deletion behind a disabled button.
      blobs.failRemove=true;
      await expect(vault.remove(ids.owner,id)).rejects.toThrow("cleanup is pending");
      await page.reload();
      const retry=page.getByTestId(`vault-delete-${id}`);
      await retry.waitFor({timeout:10_000});
      expect(await retry.isEnabled()).toBe(true);
      expect(await retry.innerText()).toContain("Retry cleanup");
      blobs.failRemove=false;
      page.once("dialog",dialog=>void dialog.accept());
      await retry.click();
      await page.getByTestId(`vault-file-${id}`).waitFor({state:"hidden",timeout:10_000});
      expect(runtimeErrors).toEqual([]);
      await context.close();
    }finally{await browser.close();}
  },60_000);

  it("stores verified per-recipient PQ key wraps on grants, delivers them to authorized grantees, and stops access on revoke while preserving owner files",async()=>{
    const {
      ensureDeviceKemIdentity,
      exportDevicePqPublicBundle,
      generateDeviceIdentity,
      openPrivateVaultChunkedRecord,
      openPrivateVaultChunkedRecordWithKeyWrap,
      sealPrivateVaultChunkedRecord,
      wrapPrivateVaultChunkedKeyForRecipient,
    }=await import("@shared/wls-self-custodial-tx");

    const ownerKey=await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(71)),
      new Uint8Array(64).fill(72),
    );
    const friendKey=await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(73)),
      new Uint8Array(64).fill(74),
    );
    const plaintext=new Uint8Array(300_000);
    for(let i=0;i<plaintext.length;i++)plaintext[i]=(i*17+5)&0xff;

    const sealed=await sealPrivateVaultChunkedRecord(
      {payload:plaintext,contentType:"application/pdf",chunkSize:64*1024},
      ownerKey,
    );
    const ciphertext=Buffer.from(sealed.toUint8Array());
    const createdFile=await vault.create(ids.owner,wave(ids.owner),{
      name:"sealed-shared.pdf",
      folder:"",
      mediaType:"application/vnd.wls.pq-envelope-chunked+bin",
      size:ciphertext.length,
    });
    await vault.upload(ids.owner,createdFile.id,Readable.from([ciphertext]),signal());
    const id=createdFile.id;

    // Wrap per-file key to grantee's verified ML-KEM-768 public bundle without re-uploading ciphertext
    const keyWrap=await wrapPrivateVaultChunkedKeyForRecipient(
      sealed.toUint8Array(),
      ownerKey,
      exportDevicePqPublicBundle(friendKey),
    );

    // Tampered keyWrap must be rejected by server with 400
    const badGrant=await request(`/${id}/grants`,ids.owner,{
      address:wave(ids.friend),
      keyWrap:{...keyWrap,signature:"00".repeat(3309)},
    });
    expect(badGrant.status).toBe(400);

    // Valid signed keyWrap (~14 KB) is accepted by grant route boundary (32kb)
    const okGrant=await request(`/${id}/grants`,ids.owner,{address:wave(ids.friend),keyWrap});
    expect(okGrant.status).toBe(200);

    // Owner sees grant marked with hasKeyWrap + recipientDeviceAddress
    const ownerGrants=await (await fetch(`${origin}/api/wave-vault/${id}/grants`,{headers:{"x-fixture-user":ids.owner}})).json();
    expect(ownerGrants.grants).toEqual([
      expect.objectContaining({
        userId:ids.friend,
        waveAddress:wave(ids.friend),
        hasKeyWrap:true,
        recipientDeviceAddress:friendKey.address,
        recipientKemKeyId:friendKey.kemKeyId,
      }),
    ]);

    // Grantee lists /api/wave-vault, receives recipientKeyWrap, downloads ciphertext, and decrypts client-side
    const friendList=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json();
    const sharedFile=friendList.files.find((f:any)=>f.id===id);
    expect(sharedFile?.recipientKeyWrap?.wrapId).toBe(keyWrap.wrapId);
    const friendDownload=await fetch(`${origin}/api/wave-vault/${id}/content`,{headers:{"x-fixture-user":ids.friend}});
    expect(friendDownload.status).toBe(200);
    const downloadedBytes=new Uint8Array(await friendDownload.arrayBuffer());
    const openedByFriend=await openPrivateVaultChunkedRecordWithKeyWrap(downloadedBytes,sharedFile.recipientKeyWrap,friendKey);
    expect(openedByFriend.plaintextBytes).toEqual(plaintext);
    expect(openedByFriend.contentType).toBe("application/pdf");

    // Revoking access deletes grant + key_wrap and blocks future downloads while preserving owner's sealed file
    const revokeRes=await fetch(`${origin}/api/wave-vault/${id}/grants/${ids.friend}`,{method:"DELETE",headers:{"x-fixture-user":ids.owner}});
    expect(revokeRes.status).toBe(200);
    expect((await fetch(`${origin}/api/wave-vault/${id}/content`,{headers:{"x-fixture-user":ids.friend}})).status).toBe(404);
    const friendListAfter=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json();
    expect(friendListAfter.files.find((f:any)=>f.id===id)).toBeUndefined();

    // Owner still downloads and decrypts the original sealed file unchanged
    const ownerDownload=await fetch(`${origin}/api/wave-vault/${id}/content`,{headers:{"x-fixture-user":ids.owner}});
    expect(ownerDownload.status).toBe(200);
    const openedByOwner=await openPrivateVaultChunkedRecord(new Uint8Array(await ownerDownload.arrayBuffer()),ownerKey);
    expect(openedByOwner.plaintextBytes).toEqual(plaintext);
  });

  it("encrypts, shares with ML-KEM-768 key wrap, decrypts on an independent recipient browser session, and blocks downloads after revoke",async()=>{
    const { isPrivateVaultChunkedV2Bytes }=await import("@shared/wave-vault-owner-v2");
    const browser=await chromium.launch({
      executablePath:process.env.WNSP_TEST_CHROMIUM_PATH||"/repl/tools/bin/chromium",
      headless:true,
      args:["--no-sandbox"],
    });
    try {
      const ownerContext=await browser.newContext({viewport:{width:1024,height:768},acceptDownloads:true});
      const recipientContext=await browser.newContext({
        viewport:{width:1024,height:768},
        acceptDownloads:true,
        permissions:["clipboard-read","clipboard-write"],
      });
      const owner=await ownerContext.newPage(),recipient=await recipientContext.newPage();
      const runtimeErrors:string[]=[];
      owner.on("pageerror",error=>runtimeErrors.push(`owner: ${error.message}`));
      recipient.on("pageerror",error=>runtimeErrors.push(`recipient: ${error.message}`));

      await recipient.goto(origin+`/fixture?user=${ids.friend}`);
      await owner.goto(origin+`/fixture?user=${ids.owner}`);

      // Generate a paired PQ device key in the recipient browser and copy its public bundle via the UI
      // The encryption key is now created automatically on the first visit.
      await recipient.getByTestId("vault-upload-open").click();
      await recipient.getByTestId("vault-copy-pq-bundle").waitFor({timeout:15_000});
      await recipient.getByRole("button",{name:"Close upload dialog"}).click();
      await recipient.getByTestId("vault-copy-pq-bundle").click();
      await recipient.getByTestId("vault-copy-pq-bundle").filter({hasText:"Encryption key copied"}).waitFor({timeout:10_000});
      const recipientBundleJson=await recipient.evaluate(()=>navigator.clipboard.readText());
      const parsedBundle=JSON.parse(recipientBundleJson);
      expect(parsedBundle.schema).toBe("WLS_PQ_DEVICE_BUNDLE/1");

      // Keep the recipient open on the Shared with me tab with an empty index
      await recipient.getByTestId("vault-tab-shared").click();
      await recipient.getByTestId("vault-empty").waitFor({timeout:10_000});

      // Generate a paired PQ device key in the owner browser and upload a chunked (>256 KiB) sealed file
      await owner.getByTestId("vault-upload-open").click();
      await owner.getByTestId("vault-copy-pq-bundle").waitFor({timeout:15_000});
      expect(await owner.getByTestId("vault-encrypt-toggle").isChecked()).toBe(true);

      const plaintext=Buffer.alloc(300_000);
      for(let i=0;i<plaintext.length;i++)plaintext[i]=(i*31+7)&0xff;
      await owner.getByTestId("vault-file-input").setInputFiles({
        name:"sealed-chunked-notes.bin",
        mimeType:"application/octet-stream",
        buffer:plaintext,
      });
      const createdPromise=owner.waitForResponse(
        r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="POST",
        {timeout:15_000},
      );
      await owner.getByTestId("vault-upload-submit").click();
      const createdRes=await createdPromise;
      expect(createdRes.status()).toBe(201);
      const createdJson=await createdRes.json();
      const id=createdJson.file.id as string;
      expect(createdJson.file.mediaType).toBe("application/vnd.wls.pq-envelope-chunked+bin");
      // The real name never reaches the server in plain text.
      expect(createdRes.request().postData()).not.toContain("sealed-chunked-notes");
      expect(createdJson.file.name).toBe("Locked file");

      await owner.getByTestId(`vault-file-${id}`).waitFor({timeout:15_000});
      await owner.getByTestId(`vault-sealed-badge-${id}`).waitFor({timeout:10_000});
      await owner.getByTestId(`vault-file-${id}`).getByRole("heading",{name:"sealed-chunked-notes.bin"}).waitFor({timeout:10_000});

      // Stored server bytes must be the chunked sealed container, never raw plaintext
      const storedBytes=blobs.values.get(blobs.key(ids.owner,id));
      expect(storedBytes).toBeDefined();
      expect(storedBytes!.equals(plaintext)).toBe(false);
      // New owner-only files are sealed with version 2 (X-Wing) on the owner's device.
      expect(isPrivateVaultChunkedV2Bytes(new Uint8Array(storedBytes!))).toBe(true);
      await owner.getByTestId(`vault-file-version-${id}`).waitFor({timeout:10_000});
      expect(await owner.getByTestId(`vault-file-version-${id}`).textContent()).toBe("File v2");

      // Owner opens Access dialog, pastes recipient's PQ bundle, streams chunked header, wraps key, and grants access
      await owner.getByTestId(`vault-share-${id}`).click();
      await owner.getByTestId("vault-access-dialog").waitFor({timeout:10_000});
      await owner.getByTestId("vault-grant-address").fill(wave(ids.friend));
      await owner.getByTestId("vault-grant-pq-bundle").fill(recipientBundleJson);
      expect(await owner.getByTestId("vault-grant-submit").innerText()).toContain("Share to their key");

      const headerReadPromise=owner.waitForRequest(
        r=>r.url()===origin+`/api/wave-vault/${id}/content`&&r.method()==="GET",
        {timeout:15_000},
      );
      const grantResPromise=owner.waitForResponse(
        r=>r.url()===origin+`/api/wave-vault/${id}/grants`&&r.request().method()==="POST",
        {timeout:15_000},
      );
      await owner.getByTestId("vault-grant-submit").click();
      await headerReadPromise;
      const grantRes=await grantResPromise;
      expect(grantRes.status()).toBe(200);
      expect(grantRes.request().postDataJSON()?.keyWrap?.recipientAddress).toBe(parsedBundle.address);
      expect(grantRes.request().postDataJSON()?.detailsKeyWrap?.recipientAddress).toBe(parsedBundle.address);

      await owner.getByTestId(`vault-grant-wrapped-${ids.friend}`).waitFor({timeout:10_000});
      await owner.getByTestId(`vault-revoke-${ids.friend}`).waitFor({timeout:10_000});

      // Recipient discovers the shared sealed file in its already-open session and downloads decrypted plaintext
      await recipient.getByTestId(`vault-file-${id}`).waitFor({timeout:15_000});
      await recipient.getByTestId(`vault-sealed-badge-${id}`).waitFor({timeout:10_000});
      await recipient.getByTestId(`vault-key-wrapped-badge-${id}`).waitFor({timeout:10_000});
      // Phone width: the unlocked real name fits the row without sideways scrolling.
      await recipient.setViewportSize({width:390,height:844});
      await recipient.getByTestId(`vault-file-${id}`).getByRole("heading",{name:"sealed-chunked-notes.bin"}).waitFor({timeout:10_000});
      expect(await recipient.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);

      const recipientDownloadPromise=recipient.waitForEvent("download",{timeout:15_000});
      await recipient.getByTestId(`vault-download-${id}`).click();
      const recipientDownload=await recipientDownloadPromise;
      expect(recipientDownload.suggestedFilename()).toBe("sealed-chunked-notes.bin");
      expect(readFileSync(await recipientDownload.path())).toEqual(plaintext);

      // Owner revokes the grant; recipient's shared file is removed and subsequent downloads are blocked
      owner.once("dialog",dialog=>void dialog.accept());
      await owner.getByTestId(`vault-revoke-${ids.friend}`).click();
      await owner.getByText("No addresses have access yet.").waitFor({timeout:10_000});
      await owner.getByRole("button",{name:"Close access dialog"}).click();

      expect((await recipientContext.request.get(origin+`/api/wave-vault/${id}/content`)).status()).toBe(404);
      await recipient.getByTestId("vault-empty").waitFor({timeout:15_000});
      expect(await recipient.getByTestId(`vault-file-${id}`).count()).toBe(0);
      expect((await (await recipientContext.request.get(origin+"/api/wave-vault")).json()).files).toEqual([]);

      // Owner still downloads and decrypts the original sealed file intact
      const ownerDownloadPromise=owner.waitForEvent("download",{timeout:15_000});
      await owner.getByTestId(`vault-download-${id}`).click();
      const ownerDownload=await ownerDownloadPromise;
      expect(ownerDownload.suggestedFilename()).toBe("sealed-chunked-notes.bin");
      expect(readFileSync(await ownerDownload.path())).toEqual(plaintext);

      expect(runtimeErrors).toEqual([]);
      await recipientContext.close();
      await ownerContext.close();
    } finally {
      await browser.close();
    }
  },60_000);

  it("opens version 2 and older version 1 locked files on a linked device and after restoring a recovery file, and fails closed without the key",async()=>{
    const { isPrivateVaultChunkedV2Bytes }=await import("@shared/wave-vault-owner-v2");
    const browser=await chromium.launch({executablePath:process.env.WNSP_TEST_CHROMIUM_PATH||"/repl/tools/bin/chromium",headless:true,args:["--no-sandbox"]});
    try {
      // Three independent browser contexts of the SAME account, each its own "device" (own storage and session).
      const contextA=await browser.newContext({viewport:{width:1024,height:900},acceptDownloads:true});
      const contextB=await browser.newContext({viewport:{width:1024,height:900},acceptDownloads:true});
      const contextC=await browser.newContext({viewport:{width:1024,height:900},acceptDownloads:true});
      const deviceA=await contextA.newPage(),deviceB=await contextB.newPage(),deviceC=await contextC.newPage();
      const runtimeErrors:string[]=[];
      for(const [label,page] of [["A",deviceA],["B",deviceB],["C",deviceC]] as const){
        page.on("pageerror",error=>runtimeErrors.push(label+": "+error.message));
        page.on("request",req=>expect(new URL(req.url()).origin).toBe(origin));
      }
      const history=async()=>(await (await request()).json()).pqPublishHistory;

      // Device A: the key is created and published automatically on the first visit.
      await deviceA.goto(origin+"/fixture?user="+ids.owner+"&session=a");
      await deviceA.getByTestId("vault-upload-open").click();
      await deviceA.getByTestId("vault-copy-pq-bundle").waitFor({timeout:15_000});
      await expect.poll(async()=>(await history()).everPublished,{timeout:15_000}).toBe(true);
      expect(await deviceA.getByTestId("vault-encrypt-toggle").isChecked()).toBe(true);

      // Lock a single (small) and a chunked (>256 KiB) file through the real upload form.
      const files:{id:string;name:string;bytes:Buffer;version:1|2}[]=[];
      const uploadLocked=async(name:string,bytes:Buffer)=>{
        if(!await deviceA.getByTestId("vault-file-input").isVisible())await deviceA.getByTestId("vault-upload-open").click();
        expect(await deviceA.getByTestId("vault-encrypt-toggle").isChecked()).toBe(true);
        await deviceA.getByTestId("vault-file-input").setInputFiles({name,mimeType:"application/octet-stream",buffer:bytes});
        const created=deviceA.waitForResponse(r=>r.url()===origin+"/api/wave-vault"&&r.request().method()==="POST",{timeout:15_000});
        await deviceA.getByTestId("vault-upload-submit").click();
        const response=await created;
        expect(response.status()).toBe(201);
        expect(response.request().postData()).not.toContain(name);
        const id=(await response.json()).file.id as string;
        await deviceA.getByTestId("vault-file-"+id).getByRole("heading",{name}).waitFor({timeout:20_000});
        files.push({id,name,bytes,version:2});
        return id;
      };
      const singleBytes=Buffer.from(Array.from({length:2048},(_,i)=>(i*13+1)&0xff));
      const chunkedBytes=Buffer.from(Array.from({length:300_000},(_,i)=>(i*29+3)&0xff));
      const singleId=await uploadLocked("linked-single.bin",singleBytes);
      const chunkedId=await uploadLocked("linked-chunked.bin",chunkedBytes);
      const singleStored=blobs.values.get(blobs.key(ids.owner,singleId))!;
      expect(JSON.parse(singleStored.toString("utf8")).schema).toBe("WLS_PQ_ENVELOPE/2");
      expect(isPrivateVaultChunkedV2Bytes(new Uint8Array(blobs.values.get(blobs.key(ids.owner,chunkedId))!))).toBe(true);

      // Older version 1 files sealed on device A with the same key (as earlier releases did), single and chunked.
      await deviceA.addScriptTag({url:origin+"/legacy-sealer.js"});
      const legacy=async(name:string,bytes:Buffer,chunked:boolean)=>{
        const id=await deviceA.evaluate(({name,bytes,chunked})=>(window as any).LegacyVaultSealer.uploadV1(name,bytes,chunked),{name,bytes:[...bytes],chunked});
        files.push({id,name,bytes,version:1});
        return id;
      };
      const v1Single=await legacy("legacy-single.bin",Buffer.from(Array.from({length:1500},(_,i)=>(i*7+11)&0xff)),false);
      const v1Chunked=await legacy("legacy-chunked.bin",Buffer.from(Array.from({length:280_000},(_,i)=>(i*41+5)&0xff)),true);
      expect(JSON.parse(blobs.values.get(blobs.key(ids.owner,v1Single))!.toString("utf8")).schema).toBe("WLS_PQ_ENVELOPE/1");
      expect(isPrivateVaultChunkedV2Bytes(new Uint8Array(blobs.values.get(blobs.key(ids.owner,v1Chunked))!))).toBe(false);
      for(const file of files)expect(blobs.values.get(blobs.key(ids.owner,file.id))!.includes(file.bytes.subarray(0,64))).toBe(false);
      await deviceA.reload();

      const label=async(page:typeof deviceA,id:string)=>{
        await page.getByTestId("vault-file-version-"+id).waitFor({timeout:15_000});
        return page.getByTestId("vault-file-version-"+id).textContent();
      };
      const openAll=async(page:typeof deviceA)=>{
        for(const file of files){
          expect(await label(page,file.id)).toBe("File v"+file.version);
          await page.getByTestId("vault-file-"+file.id).getByRole("heading",{name:file.name}).waitFor({timeout:15_000});
          const downloaded=page.waitForEvent("download",{timeout:20_000});
          await page.getByTestId("vault-download-"+file.id).click();
          const download=await downloaded;
          expect(download.suggestedFilename()).toBe(file.name);
          expect(readFileSync(await download.path())).toEqual(file.bytes);
        }
      };
      // Device A itself still opens every file.
      await openAll(deviceA);

      // Device B: a fresh browser of the same account. Without the key every locked file fails closed.
      await deviceB.goto(origin+"/fixture?user="+ids.owner+"&session=b");
      await deviceB.getByTestId("vault-device-link-receive-open").waitFor({timeout:15_000});
      expect(await deviceB.evaluate(()=>localStorage.getItem("nexusos_device_identity_v1"))).toBeNull();
      let noDownload=0;deviceB.on("download",()=>{noDownload++;});
      for(const file of files){
        expect(await label(deviceB,file.id)).toBe("File v"+file.version);
        const content=deviceB.waitForResponse(r=>r.url()===origin+"/api/wave-vault/"+file.id+"/content",{timeout:15_000});
        await deviceB.getByTestId("vault-download-"+file.id).click();
        expect((await content).status()).toBe(200);
        await deviceB.getByText("This file is locked on-device. Restore or load your device key on this device to open it.").waitFor({timeout:15_000});
        await deviceB.getByRole("button",{name:"Dismiss & refresh"}).click();
      }
      // Version 2 locked names stay hidden too.
      expect(await deviceB.getByRole("heading",{name:"linked-single.bin"}).count()).toBe(0);
      expect(noDownload).toBe(0);

      // "Add another device": A shows a code, B enters it, both show the same words, then A sends the key.
      await deviceA.getByTestId("vault-device-link-start").click();
      const code=(await deviceA.getByTestId("vault-device-link-code-text").textContent())!.trim();
      await deviceB.getByTestId("vault-device-link-receive-open").click();
      await deviceB.getByTestId("vault-device-link-code-input").fill(code);
      await deviceB.getByTestId("vault-device-link-connect").click();
      await deviceB.getByTestId("vault-device-link-receive-phrase").waitFor({timeout:15_000});
      await deviceA.getByTestId("vault-device-link-send-phrase").waitFor({timeout:15_000});
      const wordsB=await deviceB.getByTestId("vault-device-link-receive-phrase").locator("li").allTextContents();
      expect(wordsB.length).toBeGreaterThan(0);
      expect(await deviceA.getByTestId("vault-device-link-send-phrase").locator("li").allTextContents()).toEqual(wordsB);
      await deviceA.getByTestId("vault-device-link-send-match").click();
      await deviceB.getByTestId("vault-device-link-receive-match").click();
      await deviceA.getByTestId("vault-device-link-sent").waitFor({timeout:20_000});
      await deviceB.getByTestId("vault-device-link-done").waitFor({timeout:20_000});
      await openAll(deviceB);

      // Recovery file: saved on device A, restored in a third fresh browser through Device Signer.
      await deviceA.getByTestId("vault-device-link-sent-done").click();
      await deviceA.getByTestId("vault-checklist-backup").click();
      await deviceA.getByTestId("vault-recovery-passphrase").fill("synthetic recovery words");
      await deviceA.getByTestId("vault-recovery-confirm").fill("synthetic recovery words");
      const backupDownload=deviceA.waitForEvent("download",{timeout:20_000});
      await deviceA.getByTestId("vault-recovery-download").click();
      const backup=await backupDownload;
      expect(backup.suggestedFilename()).toMatch(/\.wlskey\.json$/);
      const backupText=readFileSync(await backup.path(),"utf8");
      expect(backupText).not.toContain("kemSecretKey");

      await deviceC.goto(origin+"/signer-fixture?user="+ids.owner+"&session=c");
      expect(await deviceC.evaluate(()=>localStorage.getItem("nexusos_device_identity_v1"))).toBeNull();
      await deviceC.getByRole("button",{name:"Restore from backup file"}).click();
      await deviceC.getByTestId("input-restore-key-file").setInputFiles({name:backup.suggestedFilename(),mimeType:"application/json",buffer:Buffer.from(backupText)});
      await deviceC.getByLabel("Backup password").fill("synthetic recovery words");
      await deviceC.getByRole("button",{name:"Unlock & restore"}).click();
      await deviceC.getByRole("button",{name:"Remember on this device"}).click({timeout:20_000});
      await deviceC.getByTestId("button-confirm-device-action").click();
      await expect.poll(()=>deviceC.evaluate(()=>localStorage.getItem("nexusos_device_identity_v1")!==null),{timeout:10_000}).toBe(true);
      await deviceC.goto(origin+"/fixture?user="+ids.owner+"&session=c");
      await openAll(deviceC);

      // The linked and restored keys are the same key as device A's, not new keys.
      const address=(page:typeof deviceA)=>page.evaluate(()=>JSON.parse(localStorage.getItem("nexusos_device_identity_v1")!).address);
      const addressA=await address(deviceA);
      expect(await address(deviceB)).toBe(addressA);
      expect(await address(deviceC)).toBe(addressA);
      expect(runtimeErrors).toEqual([]);
      await contextA.close();await contextB.close();await contextC.close();
    } finally {await browser.close();}
  },150_000);

  it("publishes, rotates, looks up, and unpublishes verified WLS_PQ_DEVICE_BUNDLE/1 public bundles per account",async()=>{
    const {
      ensureDeviceKemIdentity,
      exportDevicePqPublicBundle,
      generateDeviceIdentity,
      verifyDevicePqPublicBundle,
    }=await import("@shared/wls-self-custodial-tx");

    const friendKeyV1=await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(91)),
      new Uint8Array(64).fill(92),
    );
    const friendKeyV2=await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(93)),
      new Uint8Array(64).fill(94),
    );
    const bundleV1=exportDevicePqPublicBundle(friendKeyV1);
    const bundleV2=exportDevicePqPublicBundle(friendKeyV2);

    // Lookup before opt-in returns null
    const emptyLookup=await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{
      headers:{"x-fixture-user":ids.owner},
    });
    expect(emptyLookup.status).toBe(200);
    expect((await emptyLookup.json()).publishedPqBundle).toBeNull();

    // Tampered bundle is rejected with 400
    const badPublish=await request("/pq-bundle",ids.friend,{bundle:{...bundleV1,kemPublicKey:"00".repeat(1184)}});
    expect(badPublish.status).toBe(400);

    // Valid bundle publishes (~13.3 KB, passes 32 KB boundary)
    const okPublish=await request("/pq-bundle",ids.friend,{bundle:bundleV1});
    expect(okPublish.status).toBe(200);
    const publishBody=await okPublish.json();
    expect(publishBody.publishedPqBundle.deviceAddress).toBe(bundleV1.address);
    expect(publishBody.publishedPqBundle.kemKeyId).toBe(bundleV1.kemKeyId);

    // GET /api/wave-vault includes the member's own published bundle
    const friendVault=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json();
    expect(friendVault.publishedPqBundle?.deviceAddress).toBe(bundleV1.address);

    // Owner looks up friend's published bundle by wave address and verifies ML-DSA-65 signature client-side
    const lookupRes=await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{
      headers:{"x-fixture-user":ids.owner},
    });
    expect(lookupRes.status).toBe(200);
    const lookupBody=await lookupRes.json();
    const verifiedV1=await verifyDevicePqPublicBundle(lookupBody.publishedPqBundle.bundle);
    expect(verifiedV1.bundle.address).toBe(bundleV1.address);

    // Rotating replaces the stored bundle
    const okRotate=await request("/pq-bundle",ids.friend,{bundle:bundleV2});
    expect(okRotate.status).toBe(200);
    const rotatedLookup=await (await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{
      headers:{"x-fixture-user":ids.owner},
    })).json();
    const verifiedV2=await verifyDevicePqPublicBundle(rotatedLookup.publishedPqBundle.bundle);
    expect(verifiedV2.bundle.address).toBe(bundleV2.address);

    // Unpublishing removes it
    const delRes=await fetch(`${origin}/api/wave-vault/pq-bundle`,{method:"DELETE",headers:{"x-fixture-user":ids.friend}});
    expect(delRes.status).toBe(200);
    const afterDelete=await (await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{
      headers:{"x-fixture-user":ids.owner},
    })).json();
    expect(afterDelete.publishedPqBundle).toBeNull();
  });
  it("publishes automatically only once, and never again after a deliberate unpublish",async()=>{
    const {ensureDeviceKemIdentity,exportDevicePqPublicBundle,generateDeviceIdentity}=await import("@shared/wls-self-custodial-tx");
    const key=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(101)),new Uint8Array(64).fill(102));
    const bundle=exportDevicePqPublicBundle(key);
    const history=async()=>(await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json()).pqPublishHistory;
    expect(await history()).toEqual({everPublished:false,unpublishedAt:null});
    expect((await request("/pq-bundle",ids.friend,{bundle,automatic:true})).status).toBe(200);
    expect((await history()).everPublished).toBe(true);
    // A second automatic publish is refused even while published.
    expect((await request("/pq-bundle",ids.friend,{bundle,automatic:true})).status).toBe(409);
    expect((await fetch(`${origin}/api/wave-vault/pq-bundle`,{method:"DELETE",headers:{"x-fixture-user":ids.friend}})).status).toBe(200);
    expect((await history()).unpublishedAt).toEqual(expect.any(String));
    // After unpublishing, automatic publishing stays refused; manual publish still works.
    expect((await request("/pq-bundle",ids.friend,{bundle,automatic:true})).status).toBe(409);
    const lookup=async()=>(await (await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{headers:{"x-fixture-user":ids.owner}})).json()).publishedPqBundle;
    expect(await lookup()).toBeNull();
    expect((await request("/pq-bundle",ids.friend,{bundle})).status).toBe(200);
    expect((await lookup())?.kemKeyId).toBe(bundle.kemKeyId);
    expect((await history()).unpublishedAt).toBeNull();
  });

  it("completes a waiting share only from the owner and only to the recipient's published key",async()=>{
    const {ensureDeviceKemIdentity,exportDevicePqPublicBundle,generateDeviceIdentity,sealPrivateVaultChunkedRecord,wrapPrivateVaultChunkedKeyForRecipient}=await import("@shared/wls-self-custodial-tx");
    const ownerKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(111)),new Uint8Array(64).fill(112));
    const friendKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(113)),new Uint8Array(64).fill(114));
    const otherKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(115)),new Uint8Array(64).fill(116));
    const sealed=await sealPrivateVaultChunkedRecord({payload:new Uint8Array(70_000).fill(7),contentType:"application/pdf",chunkSize:64*1024},ownerKey);
    const ciphertext=Buffer.from(sealed.toUint8Array());
    const created=await vault.create(ids.owner,wave(ids.owner),{name:"waiting.pdf",folder:"",mediaType:"application/vnd.wls.pq-envelope-chunked+bin",size:ciphertext.length});
    await vault.upload(ids.owner,created.id,Readable.from([ciphertext]),signal());
    const id=created.id;

    // Waiting shares carry no wrap and need a locked file.
    expect((await request(`/${id}/grants`,ids.owner,{address:wave(ids.friend),waitForKey:true})).status).toBe(200);
    const plain=await ready();
    const plainWaiting=await request(`/${plain.id}/grants`,ids.owner,{address:wave(ids.friend),waitForKey:true});
    expect(plainWaiting.status,await plainWaiting.clone().text()).toBe(400);
    const ownerGrants=await (await fetch(`${origin}/api/wave-vault/${id}/grants`,{headers:{"x-fixture-user":ids.owner}})).json();
    expect(ownerGrants.grants).toEqual([expect.objectContaining({userId:ids.friend,hasKeyWrap:false,waitingForKey:true})]);
    const friendList=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json();
    expect(friendList.files.find((file:{id:string})=>file.id===id)).toEqual(expect.objectContaining({waitingForOwnerShare:true}));

    // Before the recipient publishes, the owner sees the share without a key.
    let ownerVault=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.owner}})).json();
    expect(ownerVault.waitingShares).toEqual([expect.objectContaining({fileId:id,userId:ids.friend,recipientPqBundle:null})]);
    const friendBundle=exportDevicePqPublicBundle(friendKey);
    const goodWrap=await wrapPrivateVaultChunkedKeyForRecipient(sealed.toUint8Array(),ownerKey,friendBundle);
    // Cannot complete before the recipient has a published key.
    expect((await request(`/${id}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:goodWrap})).status).not.toBe(200);

    expect((await request("/pq-bundle",ids.friend,{bundle:friendBundle})).status).toBe(200);
    ownerVault=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.owner}})).json();
    expect(ownerVault.waitingShares[0].recipientPqBundle.kemKeyId).toBe(friendBundle.kemKeyId);

    // Non-owners cannot complete it.
    expect((await request(`/${id}/grants/${ids.friend}/complete`,ids.friend,{keyWrap:goodWrap})).status).not.toBe(200);
    expect((await request(`/${id}/grants/${ids.friend}/complete`,ids.stranger,{keyWrap:goodWrap})).status).not.toBe(200);
    // A wrap to a different key is rejected.
    const wrongWrap=await wrapPrivateVaultChunkedKeyForRecipient(sealed.toUint8Array(),ownerKey,exportDevicePqPublicBundle(otherKey));
    const wrong=await request(`/${id}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:wrongWrap});
    expect(wrong.status).toBe(409);
    expect((await wrong.json()).error).toMatch(/does not match the recipient's published encryption key/);
    let row=(await pool.query("SELECT key_wrap,waiting_for_key FROM wave_vault_grants WHERE file_id=$1",[id])).rows[0];
    expect(row).toEqual({key_wrap:null,waiting_for_key:true});

    // The owner completes it to the published key.
    expect((await request(`/${id}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:goodWrap})).status).toBe(200);
    row=(await pool.query("SELECT key_wrap IS NOT NULL AS wrapped,waiting_for_key FROM wave_vault_grants WHERE file_id=$1",[id])).rows[0];
    expect(row).toEqual({wrapped:true,waiting_for_key:false});
    // Completing twice is refused; nothing is waiting any more.
    expect((await request(`/${id}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:goodWrap})).status).not.toBe(200);
    ownerVault=await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.owner}})).json();
    expect(ownerVault.waitingShares).toEqual([]);
    const friendAfter=(await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json()).files.find((file:{id:string})=>file.id===id);
    expect(friendAfter.waitingForOwnerShare).toBeFalsy();
    expect(friendAfter.recipientKeyWrap?.recipientKemKeyId).toBe(friendBundle.kemKeyId);
  });

  it("publishes a version 2 key, shares with it, and keeps version 1 shares working",async()=>{
    const {ensureDeviceKemIdentity,exportDevicePqPublicBundle,generateDeviceIdentity,sealPrivateVaultChunkedRecord,wrapPrivateVaultChunkedKeyForRecipient}=await import("@shared/wls-self-custodial-tx");
    const {exportDevicePqV2PublicBundle,openSharedVaultChunkedRecord,wrapPrivateVaultChunkedKeyForRecipientV2}=await import("@shared/wave-vault-pq-v2");
    const ownerKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(121)),new Uint8Array(64).fill(122));
    const friendKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(123)),new Uint8Array(64).fill(124));
    const otherKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(125)),new Uint8Array(64).fill(126));
    const friendV1=exportDevicePqPublicBundle(friendKey);
    const friendV2=await exportDevicePqV2PublicBundle(friendKey);
    const payload=new Uint8Array(70_000).fill(9);
    const sealed=await sealPrivateVaultChunkedRecord({payload,contentType:"application/pdf",chunkSize:64*1024},ownerKey);
    const ciphertext=Buffer.from(sealed.toUint8Array());
    const mk=async(name:string)=>{
      const created=await vault.create(ids.owner,wave(ids.owner),{name,folder:"",mediaType:"application/vnd.wls.pq-envelope-chunked+bin",size:ciphertext.length});
      await vault.upload(ids.owner,created.id,Readable.from([ciphertext]),signal());
      return created.id;
    };
    const lookup=async()=>(await (await fetch(`${origin}/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(wave(ids.friend))}`,{headers:{"x-fixture-user":ids.owner}})).json()).publishedPqBundle;

    // A version 1 publish has no version 2 part.
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1})).status).toBe(200);
    expect((await lookup()).bundleV2).toBeNull();
    const v1File=await mk("v1.pdf");
    const v1Wrap=await wrapPrivateVaultChunkedKeyForRecipient(sealed.toUint8Array(),ownerKey,friendV1);
    expect((await request(`/${v1File}/grants`,ids.owner,{address:wave(ids.friend),keyWrap:v1Wrap})).status).toBe(200);
    // A version 2 wrap is refused while no version 2 key is published.
    const v2Wrap=await wrapPrivateVaultChunkedKeyForRecipientV2(sealed.toUint8Array(),ownerKey,friendV2);
    const early=await mk("early.pdf");
    expect((await request(`/${early}/grants`,ids.owner,{address:wave(ids.friend),waitForKey:true})).status).toBe(200);
    expect((await request(`/${early}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:v2Wrap})).status).toBe(409);

    // A version 2 bundle from another device key is refused; the matching one is stored.
    const otherV2=await exportDevicePqV2PublicBundle(otherKey);
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1,bundleV2:otherV2})).status).toBe(400);
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1,bundleV2:{...friendV2,kemKeyId:"0".repeat(64)}})).status).toBe(400);
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1,bundleV2:friendV2})).status).toBe(200);
    const published=await lookup();
    expect(published.bundleV2).toEqual(friendV2);
    expect(published.kemKeyIdV2).toBe(friendV2.kemKeyId);

    // Version 2 waiting share completes; a direct version 2 grant is accepted.
    expect((await request(`/${early}/grants/${ids.friend}/complete`,ids.owner,{keyWrap:v2Wrap})).status).toBe(200);
    const v2File=await mk("v2.pdf");
    expect((await request(`/${v2File}/grants`,ids.owner,{address:wave(ids.friend),keyWrap:v2Wrap})).status).toBe(200);
    const tampered=await request(`/${v2File}/grants`,ids.owner,{address:wave(ids.friend),keyWrap:{...v2Wrap,createdAt:"2026-01-01T00:00:00.000Z"}});
    expect(tampered.status).toBe(400);
    const grants=(await (await fetch(`${origin}/api/wave-vault/${v2File}/grants`,{headers:{"x-fixture-user":ids.owner}})).json()).grants;
    expect(grants).toEqual([expect.objectContaining({userId:ids.friend,hasKeyWrap:true,keyWrapVersion:2})]);
    const v1Grants=(await (await fetch(`${origin}/api/wave-vault/${v1File}/grants`,{headers:{"x-fixture-user":ids.owner}})).json()).grants;
    expect(v1Grants).toEqual([expect.objectContaining({userId:ids.friend,hasKeyWrap:true,keyWrapVersion:1})]);

    // The recipient opens both the earlier version 1 share and the new version 2 shares.
    const files=(await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json()).files;
    for(const id of [v1File,early,v2File]){
      const file=files.find((item:{id:string})=>item.id===id);
      const opened=await openSharedVaultChunkedRecord(sealed.toUint8Array(),file.recipientKeyWrap,friendKey);
      expect(opened.plaintextBytes).toEqual(payload);
    }
    // Republishing without a version 2 part clears it, so a stale X-Wing key never lingers.
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1})).status).toBe(200);
    expect((await lookup()).bundleV2).toBeNull();
  });

  it("upgrades a version 1 locked file only after the version 2 copy is confirmed, re-wrapping or listing each share",async()=>{
    const {ensureDeviceKemIdentity,exportDevicePqPublicBundle,generateDeviceIdentity,sealPrivateVaultChunkedRecord,wrapPrivateVaultChunkedKeyForRecipient}=await import("@shared/wls-self-custodial-tx");
    const {exportDevicePqV2PublicBundle}=await import("@shared/wave-vault-pq-v2");
    const {sealPrivateVaultChunkedRecordV2,wrapAnyVaultChunkedForRecipient,openAnySharedVaultChunkedRecord,openAnyPrivateVaultChunkedRecord}=await import("@shared/wave-vault-owner-v2");
    const ownerKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(131)),new Uint8Array(64).fill(132));
    const friendKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(133)),new Uint8Array(64).fill(134));
    const mutedKey=await ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(135)),new Uint8Array(64).fill(136));
    const chunked="application/vnd.wls.pq-envelope-chunked+bin";
    const payload=new Uint8Array(70_000).fill(5);
    const v1=Buffer.from((await sealPrivateVaultChunkedRecord({payload,contentType:"application/pdf",chunkSize:64*1024},ownerKey)).toUint8Array());
    const v2=Buffer.from((await sealPrivateVaultChunkedRecordV2({payload,contentType:"application/pdf",chunkSize:64*1024},ownerKey)).toUint8Array());
    const created=await vault.create(ids.owner,wave(ids.owner),{name:"old.pdf",folder:"",mediaType:chunked,size:v1.length});
    await vault.upload(ids.owner,created.id,Readable.from([v1]),signal());
    const id=created.id;
    const friendV1=exportDevicePqPublicBundle(friendKey),friendV2=await exportDevicePqV2PublicBundle(friendKey);
    const mutedV1=exportDevicePqPublicBundle(mutedKey);
    expect((await request("/pq-bundle",ids.friend,{bundle:friendV1,bundleV2:friendV2})).status).toBe(200);
    expect((await request("/pq-bundle",ids.muted,{bundle:mutedV1})).status).toBe(200);
    for(const [user,bundle] of [[ids.friend,friendV1],[ids.muted,mutedV1]] as const){
      const keyWrap=await wrapPrivateVaultChunkedKeyForRecipient(v1,ownerKey,bundle);
      expect((await request(`/${id}/grants`,ids.owner,{address:wave(user),keyWrap})).status).toBe(200);
    }
    // The muted recipient withdraws their key before the upgrade, so their share cannot be re-wrapped.
    expect((await request("/pq-bundle",ids.muted,undefined,"DELETE")).status).toBe(200);
    const put=(url:string,body:Buffer,user=ids.owner)=>fetch(origin+url,{method:"PUT",headers:{"Content-Type":"application/octet-stream","x-fixture-user":user},body});
    const fileRow=async()=>(await pool.query("SELECT blob_id,encryption_version,sha256,size FROM wave_vault_files WHERE id=$1",[id])).rows[0];
    const before=await fileRow();
    expect(before).toMatchObject({blob_id:null,encryption_version:1});

    // Only the owner may start; a version 1 upload is refused and leaves nothing behind.
    expect((await request(`/${id}/upgrade`,ids.friend,{size:v2.length,mediaType:chunked})).status).toBe(404);
    let begun=await (await request(`/${id}/upgrade`,ids.owner,{size:v1.length,mediaType:chunked})).json();
    const refused=await put(begun.uploadUrl,v1);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/version 2/);
    expect(blobs.values.has(`${ids.owner}/${begun.replacementId}`)).toBe(false);
    expect(await fileRow()).toEqual(before);

    // A confirmed upload with a wrap to the wrong key is refused; the original is unchanged.
    begun=await (await request(`/${id}/upgrade`,ids.owner,{size:v2.length,mediaType:chunked})).json();
    expect((await put(begun.uploadUrl,v2,ids.friend)).status).toBe(404);
    expect((await put(begun.uploadUrl,v2)).status).toBe(200);
    const mutedWrap=await wrapAnyVaultChunkedForRecipient(v2,ownerKey,mutedV1,null);
    const wrong=await request(`/${id}/upgrade/${begun.replacementId}/commit`,ids.owner,{grants:[{userId:ids.muted,keyWrap:mutedWrap}]});
    expect(wrong.status).toBe(409);
    expect(await fileRow()).toEqual(before);
    expect((await bytes(ids.owner,id)).equals(v1)).toBe(true);
    expect((await request(`/${id}/upgrade/${begun.replacementId}/commit`,ids.friend,{grants:[]})).status).toBe(404);

    // The friend's share is re-wrapped to their published version 2 key; the muted share now waits.
    const friendWrap=await wrapAnyVaultChunkedForRecipient(v2,ownerKey,friendV1,friendV2);
    const committed=await request(`/${id}/upgrade/${begun.replacementId}/commit`,ids.owner,{grants:[{userId:ids.friend,keyWrap:friendWrap}]});
    expect(committed.status,await committed.clone().text()).toBe(200);
    const result=await committed.json();
    expect(result.file).toMatchObject({id,encryptionVersion:2,size:v2.length});
    expect(result.needsReshare).toEqual([{userId:ids.muted,waveAddress:wave(ids.muted)}]);
    expect((await bytes(ids.owner,id)).equals(v2)).toBe(true);
    expect(blobs.values.has(`${ids.owner}/${id}`)).toBe(false); // old bytes removed after the switch
    const opened=await openAnyPrivateVaultChunkedRecord(v2,ownerKey,2);
    expect(opened.plaintextBytes).toEqual(payload);
    const grants=(await (await fetch(`${origin}/api/wave-vault/${id}/grants`,{headers:{"x-fixture-user":ids.owner}})).json()).grants;
    expect(grants).toEqual(expect.arrayContaining([
      expect.objectContaining({userId:ids.friend,hasKeyWrap:true,keyWrapVersion:2}),
      expect.objectContaining({userId:ids.muted,hasKeyWrap:false,waitingForKey:true}),
    ]));
    const friendFile=(await (await fetch(`${origin}/api/wave-vault`,{headers:{"x-fixture-user":ids.friend}})).json()).files.find((f:{id:string})=>f.id===id);
    expect((await openAnySharedVaultChunkedRecord(v2,friendFile.recipientKeyWrap,friendKey)).plaintextBytes).toEqual(payload);

    // Nothing more to upgrade, and deletion also removes the upgraded object.
    expect((await request(`/${id}/upgrade`,ids.owner,{size:v2.length,mediaType:chunked})).status).toBe(409);
    expect((await request(`/${id}`,ids.owner,undefined,"DELETE")).status).toBe(200);
    expect([...blobs.values.keys()].filter(key=>key.startsWith(ids.owner+"/"))).toEqual([]);
  });
});
