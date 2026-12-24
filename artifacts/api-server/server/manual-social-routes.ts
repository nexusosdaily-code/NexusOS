import type { Express, Request, RequestHandler, Response } from "express";
import {
  CheckManualSocialParams, CheckManualSocialResponse, DisconnectManualSocialParams, FinishManualSocialConnectParams,
  GetManualSocialResponse, StartManualSocialConnectParams, StartManualSocialConnectResponse,
  SubmitManualSocialBody, SubmitManualSocialResponse,
} from "@workspace/api-zod";
import type { ZodType } from "zod/v4";
import { authenticate } from "./auth";
import { storage } from "./storage";
import { SocialProviderError } from "./manual-social-provider";
import { VaultError } from "./wave-vault-streams";
import { ManualSocial } from "./manual-social-service";

const prefix="/api/manual-social";
function parse<T>(schema:ZodType<T>,value:unknown) {
  const out=schema.safeParse(value);
  if (!out.success) throw new VaultError(400,"Invalid social publishing request. Review the account and draft again.");
  return out.data;
}
const privateResponse:RequestHandler=(_req,res,next)=>{
  res.set({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
  next();
};
const safe=(fn:(req:Request,res:Response)=>Promise<unknown>):RequestHandler=>async(req,res)=>{
  try {await fn(req,res);}
  catch(error) {
    if (error instanceof VaultError) {res.status(error.status).json({error:error.message});return;}
    if (error instanceof SocialProviderError) {
      res.status(error.kind==="scope"?403:error.kind==="unsupported"||error.kind==="rejected"?409:503).json({error:error.message});return;
    }
    res.status(503).json({error:"The result could not be verified. Refresh publishing activity before trying again."});
  }
};

export function registerManualSocialRoutes(app:Express,service:ManualSocial,auth:RequestHandler=authenticate,
  rate:(owner:string,kind:string,max:number)=>Promise<boolean>=async(owner,kind,max)=>{
    if (!await storage.checkRateLimit(owner,kind,max,60_000)) return false;
    await storage.incrementRateLimit(owner,kind,60_000);
    return true;
  }) {
  async function limit(req:Request,kind:string,max:number) {
    if (!await rate(req.user!.id,`manual_social_${kind}`,max)) throw new VaultError(429,"Wait before making another provider request.");
  }
  app.get(prefix,privateResponse,auth,safe(async(req,res)=>{
    res.json(GetManualSocialResponse.parse(await service.overview(req.user!.id)));
  }));
  app.post(`${prefix}/connect/:provider`,privateResponse,auth,safe(async(req,res)=>{
    const {provider}=parse(StartManualSocialConnectParams,req.params);
    if (!req.session?.id) throw new VaultError(401,"Sign in before connecting a provider account.");
    await limit(req,"connect",5);
    res.json(StartManualSocialConnectResponse.parse(await service.start(req.user!.id,req.session.id,provider)));
  }));
  app.get(`${prefix}/connect/:provider`,privateResponse,auth,async(req,res)=>{
    let outcome="unavailable";
    try {
      const {provider}=parse(FinishManualSocialConnectParams,req.params);
      const state=req.query.state, code=req.query.code;
      if (!req.session?.id || typeof state!=="string" || !/^[A-Za-z0-9_-]{43}$/.test(state)) outcome="expired";
      else {
        // OAuth codes are only accepted with an unspent state bound to this session.
        const value=typeof code==="string"&&code.length>0&&code.length<=4096&&typeof req.query.error==="undefined"?code:null;
        outcome=await service.finish(req.user!.id,req.session.id,provider,state,value);
      }
    } catch(error) {
      if (error instanceof SocialProviderError && (error.kind==="scope" || error.kind==="unsupported")) outcome=error.kind;
    }
    // Redirect only to fixed, known destinations.
    const destinations:Record<string,string>=Object.fromEntries(["connected","declined","expired","scope","unsupported","unavailable"]
      .map(value=>[value,`/social-broadcast?social=${value}`]));
    // nosemgrep: javascript.express.web.tainted-redirect-express.tainted-redirect-express
    res.redirect(303,destinations[outcome] ?? "/social-broadcast?social=unavailable");
  });
  app.delete(`${prefix}/accounts/:id`,privateResponse,auth,safe(async(req,res)=>{
    const {id}=parse(DisconnectManualSocialParams,req.params);
    await service.disconnect(req.user!.id,id);
    res.sendStatus(204);
  }));
  app.post(`${prefix}/jobs`,privateResponse,auth,safe(async(req,res)=>{
    const input=parse(SubmitManualSocialBody.strict(),req.body);
    await limit(req,"submit",8);
    res.json(SubmitManualSocialResponse.parse(await service.submit(req.user!.id,input)));
  }));
  app.post(`${prefix}/jobs/:id/check`,privateResponse,auth,safe(async(req,res)=>{
    const {id}=parse(CheckManualSocialParams,req.params);
    await limit(req,"check",10);
    res.json(CheckManualSocialResponse.parse(await service.check(req.user!.id,id)));
  }));
}
