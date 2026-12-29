import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export type Provider = "instagram" | "youtube";
export type Visibility = "public" | "unlisted" | "private" | "account";
export type Config = { provider: Provider; id: string; secret: string; redirect: string; key: Buffer; metaConfig?: string };
export type Credential = { externalId: string; label: string; token: string };
const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const META_SCOPES = ["instagram_basic", "instagram_content_publish", "pages_show_list", "pages_read_engagement"];
const META_VERSION = "v27.0";
const META_GRAPH = `https://graph.facebook.com/${META_VERSION}`;
const YOUTUBE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
const tokenSchema = z.string().min(1).max(8192).regex(/^[!-~]+$/);
const metaId = z.string().regex(/^\d{5,32}$/);
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const youtubeId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const idResponse = z.object({ id: metaId });
const query = (url: string, params: Record<string,string>) => `${url}?${new URLSearchParams(params)}`;
const form = (params: Record<string,string>) => new URLSearchParams(params);
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const oauth = (token: string) => ({ Authorization: `OAuth ${token}` });

export class SocialProviderError extends Error {
  constructor(readonly kind: "scope" | "unsupported" | "unavailable" | "rejected" | "unknown", message: string) { super(message); }
}

export function providerConfig(provider: Provider, env = process.env): Config | null {
  const id = provider === "instagram" ? env.SOCIAL_META_CLIENT_ID : env.SOCIAL_GOOGLE_CLIENT_ID;
  const secret = provider === "instagram" ? env.SOCIAL_META_CLIENT_SECRET : env.SOCIAL_GOOGLE_CLIENT_SECRET;
  const metaConfig = env.SOCIAL_META_CONFIG_ID;
  const key = env.SOCIAL_CREDENTIAL_KEY;
  if (!id || !secret || (provider === "instagram" && !metaConfig) || !key || !/^[a-fA-F0-9]{64}$/.test(key)) return null;
  try {
    const origin = new URL(env.SOCIAL_OAUTH_ORIGIN ?? "");
    if (origin.protocol !== "https:" || origin.origin !== env.SOCIAL_OAUTH_ORIGIN) return null;
    return { provider, id, secret, metaConfig, key: Buffer.from(key,"hex"), redirect: `${origin.origin}/api/manual-social/connect/${provider}` };
  } catch { return null; }
}

export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export function seal(key: Buffer, context: string, value: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key,nonce);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([nonce,cipher.update(value,"utf8"),cipher.final(),cipher.getAuthTag()]).toString("base64url");
}
export function unseal(key: Buffer, context: string, value: string): string {
  const bytes = Buffer.from(value,"base64url");
  const decipher = createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString("utf8");
}

export function consentUrl(config: Config, state: string, verifier: string) {
  const common = { client_id:config.id, redirect_uri:config.redirect, state, response_type:"code" };
  return config.provider === "instagram"
    ? query(`https://www.facebook.com/${META_VERSION}/dialog/oauth`,{...common,config_id:config.metaConfig!,override_default_response_type:"true"})
    : query("https://accounts.google.com/o/oauth2/v2/auth",{...common,scope:GOOGLE_SCOPES.join(" "),
      access_type:"offline",prompt:"consent",code_challenge_method:"S256",
      code_challenge:createHash("sha256").update(verifier).digest("base64url")});
}

export class SocialProvider {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private async request(url: string, options: RequestInit = {}, canHaveSent = false, acceptedRedirect = false) {
    const signal = AbortSignal.timeout(canHaveSent ? 45_000 : 12_000);
    let res: Response;
    try { res = await this.fetcher(url,{...options,signal,redirect:"manual"}); }
    catch { throw new SocialProviderError(canHaveSent ? "unknown" : "unavailable","The provider did not return a response. No automatic resend was attempted."); }
    if (res.ok || (acceptedRedirect && res.status === 308)) return res;
    // Fixed messages only; provider bodies can contain tokens, IDs, captions and filenames.
    void res.body?.cancel().catch(() => {});
    if (canHaveSent && (res.status >= 500 || res.status === 408 || res.status === 409 || res.status === 429 || res.status < 400))
      throw new SocialProviderError("unknown","The provider did not confirm the outcome. No automatic resend was attempted.");
    if (res.status === 401 || res.status === 403) throw new SocialProviderError("scope","The provider rejected authorisation. Check permissions, app approval and account eligibility.");
    if (res.status >= 500 || res.status === 429) throw new SocialProviderError("unavailable","The provider is not available right now.");
    throw new SocialProviderError("rejected","The provider rejected the request. Check the account, media and platform requirements.");
  }

  private async json<T>(response: Response, schema: z.ZodType<T>, outcome: "unknown" | "unavailable" = "unavailable") {
    try {
      if (!response.body) throw new Error("missing");
      const reader = response.body.getReader();
      const parts: Uint8Array[] = []; let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 256 * 1024) { await reader.cancel(); throw new Error("oversized"); }
          parts.push(part.value);
        }
      } finally { reader.releaseLock(); }
      return schema.parse(JSON.parse(Buffer.concat(parts,size).toString("utf8")));
    } catch { throw new SocialProviderError(outcome,"The provider response could not be verified."); }
  }

  async authorize(config: Config, code: string, verifier: string): Promise<Credential[]> {
    if (config.provider === "youtube") {
      const grant = await this.json(await this.request("https://oauth2.googleapis.com/token", { method:"POST",
        body:form({code,client_id:config.id,client_secret:config.secret,redirect_uri:config.redirect,
          grant_type:"authorization_code",code_verifier:verifier}) }),z.object({
            access_token:tokenSchema,refresh_token:tokenSchema.optional(),scope:z.string().optional(),
          }));
      if (!grant.refresh_token || !GOOGLE_SCOPES.every(scope=>grant.scope?.split(/\s+/).includes(scope)))
        throw new SocialProviderError("scope","Both YouTube read and upload permissions are required.");
      const channel = await this.googleChannel(grant.access_token);
      return [{...channel,token:grant.refresh_token}];
    }
    const short = await this.json(await this.request(query(`${META_GRAPH}/oauth/access_token`,{
      code,client_id:config.id,client_secret:config.secret,redirect_uri:config.redirect,
    })),z.object({access_token:tokenSchema}));
    const {access_token:token} = await this.json(await this.request(query(`${META_GRAPH}/oauth/access_token`,{
      grant_type:"fb_exchange_token",client_id:config.id,client_secret:config.secret,fb_exchange_token:short.access_token,
    })),z.object({access_token:tokenSchema}));
    const grant = await this.json(await this.request(`${META_GRAPH}/me/permissions`,{headers:bearer(token)}),
      z.object({data:z.array(z.object({permission:z.string(),status:z.string()})).max(100)}));
    if (!META_SCOPES.every(scope=>grant.data.some(p=>p.permission===scope&&p.status==="granted")))
      throw new SocialProviderError("scope","Meta did not grant all required Instagram and Page permissions.");
    const pages = await this.json(await this.request(query(`${META_GRAPH}/me/accounts`,{
      fields:"id,access_token,tasks,instagram_business_account{id,username}",limit:"30",
    }),{headers:bearer(token)}),z.object({data:z.array(z.object({
      access_token:tokenSchema.optional(),tasks:z.array(z.string()).optional(),
      instagram_business_account:z.object({id:metaId,username:z.string().regex(/^[\w.]{1,30}$/)}).nullish(),
    })).max(30)}));
    const credentials = new Map<string,Credential>();
    for (const p of pages.data) {
      const ig = p.instagram_business_account;
      if (ig && p.access_token && p.tasks?.some(t => t === "CREATE_CONTENT" || t === "MANAGE" || t === "PROFILE_PLUS_CREATE_CONTENT" || t === "PROFILE_PLUS_FULL_CONTROL"))
        credentials.set(ig.id,{externalId:ig.id,label:`@${ig.username}`,token:p.access_token});
    }
    if (!credentials.size) throw new SocialProviderError("unsupported","No eligible Instagram professional account linked to a granted Facebook Page was found.");
    if (credentials.size > 10) throw new SocialProviderError("unsupported","Grant access to no more than ten eligible Pages at a time.");
    return [...credentials.values()];
  }

  private async googleChannel(token: string) {
    const {items} = await this.json(await this.request(query(`${YOUTUBE}/channels`,{part:"id,snippet",mine:"true",maxResults:"2"}),{headers:bearer(token)}),
      z.object({items:z.array(z.object({id:channelId,snippet:z.object({title:z.string().min(1).max(150)})})).max(2).optional()}));
    if (items?.length !== 1) throw new SocialProviderError("unsupported","Authorise exactly one YouTube channel. A Google login alone does not create a channel.");
    return {externalId:items[0].id,label:items[0].snippet.title};
  }

  async access(config: Config, externalId: string, stored: string): Promise<string> {
    if (config.provider === "instagram") return tokenSchema.parse(stored);
    const token = (await this.json(await this.request("https://oauth2.googleapis.com/token",{method:"POST",
      body:form({client_id:config.id,client_secret:config.secret,refresh_token:stored,grant_type:"refresh_token"})}),
      z.object({access_token:tokenSchema,scope:z.string().optional()})));
    if (token.scope && !GOOGLE_SCOPES.every(scope=>token.scope!.split(/\s+/).includes(scope)))
      throw new SocialProviderError("scope","YouTube permissions changed. Reconnect with both read and upload access.");
    if ((await this.googleChannel(token.access_token)).externalId !== externalId)
      throw new SocialProviderError("scope","Google no longer authorises the same YouTube channel.");
    return token.access_token;
  }

  async newReel(account: string, token: string, caption: string) {
    const {id,uri} = await this.json(await this.request(`${META_GRAPH}/${metaId.parse(account)}/media`,
      {method:"POST",headers:bearer(token),body:form({media_type:"REELS",upload_type:"resumable",caption,share_to_feed:"true"})}),
      z.object({id:metaId,uri:z.string()}));
    if (uri !== `https://rupload.facebook.com/ig-api-upload/${META_VERSION}/${id}`)
      throw new SocialProviderError("unavailable","Meta did not return a recognised direct-upload endpoint.");
    return id;
  }
  async uploadReel(container: string, token: string, bytes: Buffer) {
    const {success} = await this.json(await this.request(
      `https://rupload.facebook.com/ig-api-upload/${META_VERSION}/${metaId.parse(container)}`,{method:"POST",
        body:new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.length) as BodyInit,
        headers:{...oauth(token),offset:"0",file_size:String(bytes.length),"Content-Type":"application/octet-stream",
          "Content-Length":String(bytes.length)}},true),z.object({success:z.boolean()}),"unknown");
    if (!success) throw new SocialProviderError("rejected","Meta rejected the Reel upload.");
  }
  async reelStatus(container: string, token: string) {
    return (await this.json(await this.request(query(`${META_GRAPH}/${metaId.parse(container)}`,{fields:"status_code"}),
      {headers:bearer(token)}),z.object({status_code:z.string()}))).status_code;
  }
  async publishReel(account: string, container: string, token: string) {
    return (await this.json(await this.request(`${META_GRAPH}/${metaId.parse(account)}/media_publish`,
      {method:"POST",headers:bearer(token),body:form({creation_id:metaId.parse(container)})},true),idResponse,"unknown")).id;
  }
  async reelResult(mediaId: string, externalId: string, token: string) {
    const result = await this.json(await this.request(query(`${META_GRAPH}/${metaId.parse(mediaId)}`,{fields:"id,owner,media_product_type,permalink"}),
      {headers:bearer(token)}),z.object({id:metaId,owner:z.object({id:metaId}),media_product_type:z.string(),permalink:z.string()}));
    if (result.id !== mediaId || result.owner.id !== externalId || result.media_product_type !== "REELS" ||
      !/^https:\/\/www\.instagram\.com\/(?:reel|p)\/[a-zA-Z0-9_-]+\/?$/.test(result.permalink))
      throw new SocialProviderError("unknown","Meta did not confirm a Reel permalink for the selected account.");
    return result.permalink;
  }

  async newYouTube(token: string, input: {title:string;caption:string;visibility:Visibility;madeForKids:boolean|null}, size: number) {
    const res = await this.request(query(YOUTUBE_UPLOAD,{uploadType:"resumable",part:"snippet,status"}),{
      method:"POST",headers:{...bearer(token),"Content-Type":"application/json","X-Upload-Content-Length":String(size),
        "X-Upload-Content-Type":"video/mp4"},body:JSON.stringify({
          snippet:{title:input.title,description:input.caption,categoryId:"22"},
          status:{privacyStatus:input.visibility,selfDeclaredMadeForKids:input.madeForKids},
        }),
    });
    const location = res.headers.get("location") ?? "";
    void res.body?.cancel().catch(()=>{});
    return this.safeYouTubeSession(location);
  }
  private safeYouTubeSession(location: string) {
    try {
      const url = new URL(location);
      if (url.origin === "https://www.googleapis.com" && `${url.origin}${url.pathname}` === YOUTUBE_UPLOAD &&
          !url.hash && !url.username && !url.password && url.searchParams.get("uploadType") === "resumable" &&
          /^[A-Za-z0-9_-]{1,1500}$/.test(url.searchParams.get("upload_id") ?? "")) return url.href;
    } catch { /* reject all off-provider destinations */ }
    throw new SocialProviderError("unavailable","Google did not return a recognised direct-upload endpoint.");
  }
  async uploadYouTube(handle: string, token: string, bytes: Buffer) {
    const res = await this.request(this.safeYouTubeSession(handle),{method:"PUT",headers:{...bearer(token),"Content-Type":"video/mp4",
      "Content-Length":String(bytes.length),"Content-Range":`bytes 0-${bytes.length-1}/${bytes.length}`},
      body:new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.length) as BodyInit},true,true);
    return this.youTubeUploadResult(res);
  }
  async recoverYouTube(handle: string, token: string, size: number) {
    const res = await this.request(this.safeYouTubeSession(handle),{method:"PUT",headers:{...bearer(token),
      "Content-Length":"0","Content-Range":`bytes */${size}`}},true,true);
    return this.youTubeUploadResult(res);
  }
  private async youTubeUploadResult(res: Response) {
    if (res.status === 308) { void res.body?.cancel().catch(()=>{}); return null; }
    return (await this.json(res,z.object({id:youtubeId}),"unknown")).id;
  }
  async youTubeResult(id: string, token: string, externalId: string) {
    const {items} = await this.json(await this.request(query(`${YOUTUBE}/videos`,{
      part:"snippet,status,processingDetails",id:youtubeId.parse(id),
    }),{headers:bearer(token)}),z.object({items:z.array(z.object({
      id:youtubeId,snippet:z.object({channelId}),status:z.object({uploadStatus:z.string(),privacyStatus:z.string()}),
      processingDetails:z.object({processingStatus:z.string()}).optional(),
    })).max(1)}));
    const item = items[0];
    if (!item || item.id !== id || item.snippet.channelId !== externalId) return null;
    return {upload:item.status.uploadStatus,processing:item.processingDetails?.processingStatus,
      visibility:item.status.privacyStatus,url:`https://www.youtube.com/watch?v=${id}`};
  }
}
