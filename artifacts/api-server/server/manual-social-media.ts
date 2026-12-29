import { Writable } from "node:stream";
import { SOCIAL_BROADCAST_DRAFT_FOLDER, SOCIAL_BROADCAST_DRAFT_LIMITS } from "@shared/wave-vault";
import type { WaveVault } from "./wave-vault-service";
import { VaultError } from "./wave-vault-streams";
import { digest, type Provider } from "./manual-social-provider";

type Atom = { type: string; offset: number; end: number };
const unsupported = () => new VaultError(415,"Choose a 3–180 second square or portrait MP4 encoded with H.264 and, if present, AAC audio. Rotation metadata alone is not supported.");

/** A deliberately narrow MP4 pilot, inspected before any bytes leave the vault. */
export function validateShortMedia(bytes: Buffer, provider: Provider) {
  let budget = 4096;
  function atoms(offset: number, end: number) {
    const result: Atom[] = [];
    while (offset < end) {
      if (--budget < 0 || offset + 8 > end) throw unsupported();
      let size = bytes.readUInt32BE(offset), header = 8;
      const type = bytes.toString("ascii",offset+4,offset+8);
      if (size === 1) {
        if (offset + 16 > end) throw unsupported();
        const wide = bytes.readBigUInt64BE(offset+8);
        if (wide > BigInt(end-offset)) throw unsupported();
        header=16;size=Number(wide);
      } else if (size === 0) size=end-offset;
      if (size < header || offset+size > end) throw unsupported();
      result.push({type,offset:offset+header,end:offset+size}); offset+=size;
    }
    return result;
  }
  function all(list: Atom[], type: string) { return list.filter(a=>a.type===type); }
  function one(list: Atom[], type: string, min=0) {
    const found=all(list,type);
    if (found.length!==1 || found[0].end-found[0].offset<min) throw unsupported();
    return found[0];
  }
  const child=(box:Atom)=>atoms(box.offset,box.end);
  const root=atoms(0,bytes.length);
  // No MP4 fragments, external media, or decoration-only files in the initial format.
  const ftyp=one(root,"ftyp",8), mdat=one(root,"mdat",1);
  if (ftyp.offset>16 || mdat.end<=mdat.offset || all(root,"moof").length) throw unsupported();
  const movie=child(one(root,"moov")), header=one(movie,"mvhd",20);
  const length=(box:Atom)=> {
    const o=box.offset, v=bytes[o];
    if (v===0 && box.end-o>=20) return Number(bytes.readUInt32BE(o+16))/bytes.readUInt32BE(o+12);
    if (v===1 && box.end-o>=32) return Number(bytes.readBigUInt64BE(o+24))/bytes.readUInt32BE(o+20);
    throw unsupported();
  };
  const duration=length(header), tracks=all(movie,"trak");
  if (!Number.isFinite(duration) || duration<3 || duration>180 || tracks.length>2) throw unsupported();
  let foundVideo=0, foundAudio=0;
  for (const track of tracks) {
    const boxes=child(track), tkhd=one(boxes,"tkhd",84), media=child(one(boxes,"mdia"));
    const h=one(media,"hdlr",12), kind=bytes.toString("ascii",h.offset+8,h.offset+12);
    const mediaDuration=length(one(media,"mdhd",20));
    if (!Number.isFinite(mediaDuration) || mediaDuration<=0 || mediaDuration>180) throw unsupported();
    const minf=child(one(media,"minf")), stbl=child(one(minf,"stbl")), stsd=one(stbl,"stsd",16);
    const refs=child(one(minf,"dinf")), dref=one(refs,"dref",12);
    const source=one(atoms(dref.offset+8,dref.end),"url ",4);
    if (bytes.readUInt32BE(dref.offset+4)!==1 || bytes.readUInt32BE(source.offset)!==1 || source.end-source.offset!==4) throw unsupported();
    const entries=atoms(stsd.offset+8,stsd.end);
    if (entries.length!==1 || bytes.readUInt32BE(stsd.offset+4)!==1) throw unsupported();
    const entry=entries[0];
    if (entry.end-entry.offset<8 || bytes.readUInt16BE(entry.offset+6)!==1) throw unsupported();
    if (kind==="soun" && entry.type==="mp4a" && ++foundAudio===1) continue;
    if (kind!=="vide" || !["avc1","avc3"].includes(entry.type) || ++foundVideo!==1 || entry.end-entry.offset<78) throw unsupported();
    const t=tkhd.offset, v=bytes[t], matrix=v===0?t+40:v===1?t+52:-1;
    if (matrix<0 || matrix+44>tkhd.end ||
      ![65536,0,0,0,65536,0,0,0,1073741824].every((x,i)=>bytes.readInt32BE(matrix+4*i)===x)) throw unsupported();
    const width=bytes.readUInt16BE(entry.offset+24), height=bytes.readUInt16BE(entry.offset+26);
    if (width!==bytes.readUInt32BE(matrix+36)/65536 || height!==bytes.readUInt32BE(matrix+40)/65536 ||
       width<320 || height>1920 || width>height || (provider==="instagram" && width/height<0.56-0.005)) throw unsupported();
  }
  if (foundVideo!==1) throw unsupported();
}

export async function verifiedSocialMedia(vault: WaveVault, owner: string, id: string, sha256: string, provider: Provider) {
  const f = await vault.file(owner,id,true);
  if (f.folder!==SOCIAL_BROADCAST_DRAFT_FOLDER || f.status!=="ready" || f.sha256!==sha256)
    throw new VaultError(404,"Verified private broadcast draft is not available.");
  const size=Number(f.size);
  if (!Number.isInteger(size) || size<32 || size>SOCIAL_BROADCAST_DRAFT_LIMITS.maxBytes || f.media_type!=="video/mp4")
    throw unsupported();
  const bytes=Buffer.alloc(size);
  let offset=0;
  await vault.download(owner,id,new Writable({write(chunk: Buffer,_encoding,done){
    if (offset+chunk.length>size) { done(unsupported());return; }
    chunk.copy(bytes,offset); offset+=chunk.length; done();
  }}),AbortSignal.timeout(20_000));
  if (offset!==size || digest(bytes)!==sha256) throw new VaultError(409,"Stored draft verification failed. No media was submitted.");
  validateShortMedia(bytes,provider);
  return {bytes,name:String(f.name)};
}
