import { expect } from "vitest";
import { digest, SocialProvider, type Config, type Provider } from "./manual-social-provider";

export function syntheticMP4(width=720,height=1280,seconds=4,variant=1) {
  const box=(kind:string,...parts:Buffer[])=>{
    const head=Buffer.alloc(8);head.writeUInt32BE(parts.reduce((n,v)=>n+v.length,8));head.write(kind,4,"ascii");
    return Buffer.concat([head,...parts]);
  };
  const clock=Buffer.alloc(20);clock.writeUInt32BE(1000,12);clock.writeUInt32BE(seconds*1000,16);
  const tkhd=Buffer.alloc(84);
  [65536,0,0,0,65536,0,0,0,1073741824].forEach((x,i)=>tkhd.writeInt32BE(x,40+i*4));
  tkhd.writeUInt32BE(width*65536,76);tkhd.writeUInt32BE(height*65536,80);
  const hdlr=Buffer.alloc(12);hdlr.write("vide",8);
  const avc1=Buffer.alloc(78);avc1.writeUInt16BE(1,6);avc1.writeUInt16BE(width,24);avc1.writeUInt16BE(height,26);
  const count=Buffer.from([0,0,0,0,0,0,0,1]);
  return Buffer.concat([box("ftyp",Buffer.from("isom\x00\x00\x00\x01","latin1")),
    box("moov",box("mvhd",clock),box("trak",box("tkhd",tkhd),box("mdia",box("hdlr",hdlr),box("mdhd",clock),
      box("minf",box("dinf",box("dref",count,box("url ",Buffer.from([0,0,0,1])))),box("stbl",box("stsd",count,box("avc1",avc1))))))),
    box("mdat",Buffer.from([variant,7,3]))]);
}

export function socialProviderFixture() {
  const state = {
    calls: [] as string[], uploads: [] as Array<{provider:Provider; digest:string}>,
    metaPublishes:0, googleChecks:0, instagramStatus:"IN_PROGRESS", googleProcessing:"processing",
    googleVisibility:"private", loseGoogleUpload:false, loseMetaPublish:false, rejectGoogleUpload:false,
    invalidGoogleLocation:false,
  };
  const meta="12345678", container="12345679", reel="12345680", yt="AbCdEF12345", channel="UC1234567890123456789012";
  const ytscope="https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
  const config=(provider:Provider):Config=>({provider,id:"fixture",secret:"provider-client-fixture",key:Buffer.alloc(32,6),
    redirect:`https://social-preview.invalid/api/manual-social/connect/${provider}`,metaConfig:"9876543"});
  const provider=new SocialProvider((async (input,init)=>{
    const url=new URL(String(input)), method=init?.method??"GET", headers=new Headers(init?.headers);
    const route=url.hostname+url.pathname;
    state.calls.push(`${method} ${route}`);
    expect(init?.redirect).toBe("manual");
    const json=(v:unknown,status=200)=>Response.json(v,{status});
    if (route==="oauth2.googleapis.com/token") {
      const body=init?.body as URLSearchParams;
      expect(body.get("client_id")).toBe("fixture");
      if (body.get("grant_type")==="authorization_code") {
        expect(body.get("code_verifier")).toMatch(/^[\w-]{64}$/);
        return json({access_token:body.get("code")==="unsupported"?"no-channel":"google-access",
          refresh_token:"google-refresh-fixture",scope:body.get("code")==="scope"?"https://www.googleapis.com/auth/youtube.upload":ytscope});
      }
      expect(body.get("refresh_token")).toBe("google-refresh-fixture");
      return json({access_token:"google-access",scope:ytscope});
    }
    if (route==="www.googleapis.com/youtube/v3/channels") {
      expect(url.searchParams.get("mine")).toBe("true");
      return json({items:headers.get("authorization")==="Bearer no-channel"?[]:[{id:channel,snippet:{title:"Synthetic YouTube Channel"}}]});
    }
    if (route==="graph.facebook.com/v27.0/oauth/access_token") {
      if (url.searchParams.has("grant_type")) return json({access_token:`long-${url.searchParams.get("fb_exchange_token")}`});
      return json({access_token:url.searchParams.get("code")});
    }
    if (route==="graph.facebook.com/v27.0/me/permissions") return json({data:["instagram_basic","instagram_content_publish","pages_show_list","pages_read_engagement"]
      .filter(p=>headers.get("authorization")!=="Bearer long-scope"||p!=="instagram_content_publish").map(permission=>({permission,status:"granted"}))});
    if (route==="graph.facebook.com/v27.0/me/accounts") return json({data:headers.get("authorization")==="Bearer long-unsupported"?[]:[
      {access_token:"meta-page-token-fixture",tasks:["CREATE_CONTENT"],instagram_business_account:{id:meta,username:"synthetic.reels"}},
    ]});
    if (route===`graph.facebook.com/v27.0/${meta}/media`&&method==="POST") {
      const form=init?.body as URLSearchParams;
      expect(form.get("media_type")).toBe("REELS");expect(form.get("upload_type")).toBe("resumable");
      expect([...form.keys()].sort()).toEqual(["caption","media_type","share_to_feed","upload_type"]);
      expect(headers.get("authorization")).toBe("Bearer meta-page-token-fixture");
      return json({id:container,uri:`https://rupload.facebook.com/ig-api-upload/v27.0/${container}`});
    }
    if (route===`rupload.facebook.com/ig-api-upload/v27.0/${container}`&&method==="POST") {
      expect(headers.get("authorization")).toBe("OAuth meta-page-token-fixture");
      expect(headers.get("offset")).toBe("0");
      const bytes=Buffer.from(init?.body as Uint8Array);
      expect(headers.get("file_size")).toBe(String(bytes.length));expect(headers.has("file_url")).toBe(false);
      state.uploads.push({provider:"instagram",digest:digest(bytes)});
      return json({success:true});
    }
    if (route===`graph.facebook.com/v27.0/${container}`&&method==="GET") return json({status_code:state.instagramStatus});
    if (route===`graph.facebook.com/v27.0/${meta}/media_publish`&&method==="POST") {
      expect(String(init?.body)).toBe(`creation_id=${container}`);state.metaPublishes++;
      if (state.loseMetaPublish) throw new Error("fixture response lost after acceptance");
      return json({id:reel});
    }
    if (route===`graph.facebook.com/v27.0/${reel}`&&method==="GET") return json({id:reel,owner:{id:meta},
      media_product_type:"REELS",permalink:"https://www.instagram.com/reel/fixture/"});
    if (route==="www.googleapis.com/upload/youtube/v3/videos") {
      if (method==="POST") {
        expect(headers.get("authorization")).toBe("Bearer google-access");
        expect(url.searchParams.get("uploadType")).toBe("resumable");
        expect(headers.get("x-upload-content-type")).toBe("video/mp4");
        const value=JSON.parse(String(init?.body));
        expect(Object.keys(value)).toEqual(["snippet","status"]);
        expect(value.status).toEqual({privacyStatus:"private",selfDeclaredMadeForKids:false});
        return new Response(null,{headers:{location:state.invalidGoogleLocation?
          "https://other.invalid/upload/youtube/v3/videos?uploadType=resumable&upload_id=fixture":
          "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=synthetic-secret-url"}});
      }
      const range=headers.get("content-range");
      if (range?.startsWith("bytes */")) {
        state.googleChecks++;
        expect(init?.body).toBeUndefined();
        return json({id:yt});
      }
      const bytes=Buffer.from(init?.body as Uint8Array);
      expect(range).toBe(`bytes 0-${bytes.length-1}/${bytes.length}`);
      if(state.rejectGoogleUpload)return json({error:"provider raw rejection must never be exposed"},403);
      state.uploads.push({provider:"youtube",digest:digest(bytes)});
      if (state.loseGoogleUpload) throw new Error("fixture response lost after intake");
      return json({id:yt});
    }
    if (route==="www.googleapis.com/youtube/v3/videos"&&method==="GET") return json({items:[{id:yt,snippet:{channelId:channel},
      status:{uploadStatus:state.googleProcessing==="succeeded"?"processed":"uploaded",privacyStatus:state.googleVisibility},
      processingDetails:{processingStatus:state.googleProcessing}}]});
    throw new Error(`Unexpected fixture request ${method} ${route}`);
  }) as typeof fetch);
  return {state,provider,config};
}
