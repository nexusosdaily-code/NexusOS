import { createHash, randomBytes } from "node:crypto";
import { unpackHubWavelength, packHubWavelength, decodeHubWavelengthInto, packHubWavelengthFromParts } from "../../shared/wls-spectral-gap-v2";
import { fromFloat64Array } from "../../shared/wls-spectral-gap-frames";
import { encodeReedSolomonFrame, decodeReedSolomonFrame } from "../../shared/wls-spectral-resilience";

// Trial only: a lane wrapper around a feature's bytes, unchanged inside. Block = data symbols + 2 check symbols + 4 parity.
const PARITY = 4, BLOCK = 4000;
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const u41 = (h: Buffer, at: number) => BigInt("0x" + h.subarray(at, at + 6).toString("hex")) & ((1n << 41n) - 1n);
const masks = new Map<string, [number, number]>();
const mask = (lane: number, i: number) => { const k = lane + ":" + i; let m = masks.get(k);
  if (!m) { const h = sha("WLS_LANE_BOUND/1|" + k); masks.set(k, (m = [h.readUInt32LE(0), h[4] | ((h[5] & 1) << 8)])); } return m; };
const s = new Uint32Array(4);
const xor = (nm: number, lane: number, i: number, label = lane) => { decodeHubWavelengthInto(nm, s, 0); const [lo, hi] = mask(lane, i);
  return packHubWavelengthFromParts(label as any, (s[1] ^ lo) >>> 0, s[2] ^ hi); };
type Block = { item: string; index: number; count: number; length: number; wire: Float64Array };
const check = (lane: number, b: Omit<Block, "wire">, bytes: Uint8Array) => { const h = sha(`WLS_LANE_ITEM/1|${lane}|${b.item}|${b.index}|${b.count}|${b.length}|${sha(bytes).toString("hex")}`); return [u41(h, 0), u41(h, 6)]; };
const seal = (lane: number, data: Uint8Array, label = lane): Block[] => {
  const item = sha(data).toString("hex"), count = Math.ceil(data.length / BLOCK);
  return Array.from({ length: count }, (_, index) => {
    const bytes = data.subarray(index * BLOCK, (index + 1) * BLOCK), n = Math.ceil(bytes.length / 5), head = { item, index, count, length: bytes.length };
    const view = new Float64Array(n + 2), at = (k: number) => bytes[k] ?? 0;
    for (let i = 0; i < n; i++) view[i] = packHubWavelengthFromParts(lane as any, (at(5*i) | at(5*i+1) << 8 | at(5*i+2) << 16 | at(5*i+3) << 24) >>> 0, at(5*i+4));
    check(lane, head, bytes).forEach((c, i) => (view[n + i] = packHubWavelength(lane as any, c)));
    const rs = encodeReedSolomonFrame(fromFloat64Array(lane as any, view), PARITY).frame.wavelengths;
    return { ...head, wire: Float64Array.from(rs, (nm, i) => xor(nm, lane, i, label)) };
  });
};
const open = (lane: number, blocks: Block[]) => {
  if (!blocks.length || blocks.length !== blocks[0].count) throw new Error("blocks missing");
  const parts = blocks.map((b, index) => {
    if (b.index !== index || b.count !== blocks[0].count || b.item !== blocks[0].item) throw new Error("block out of place");
    const plain = Array.from(b.wire, (nm, i) => { try { return unpackHubWavelength(nm).laneId === lane ? xor(nm, lane, i) : NaN; } catch { return NaN; } });
    const all = decodeReedSolomonFrame({ laneId: lane as any, dataLength: b.wire.length - PARITY, parityCount: PARITY, wavelengths: plain }).frame.wavelengths;
    const bytes = new Uint8Array(b.length);
    for (let i = 0; i < all.length - 2; i++) { decodeHubWavelengthInto(all[i], s, 0); for (let k = 0; k < 5 && 5*i+k < b.length; k++) bytes[5*i+k] = k < 4 ? (s[1] >>> (8*k)) & 255 : s[2] & 255; }
    const c = check(lane, b, bytes);
    if (unpackHubWavelength(all[all.length-2]).data41 !== c[0] || unpackHubWavelength(all[all.length-1]).data41 !== c[1]) throw new Error("check failed");
    return bytes;
  });
  const out = Buffer.concat(parts);
  if (sha(out).toString("hex") !== blocks[0].item) throw new Error("item fingerprint mismatch");
  return out;
};

// Made-up samples sized like each feature's data.
const json = (o: unknown) => Buffer.from(JSON.stringify(o));
const hex = (n: number) => randomBytes(n).toString("hex");
const samples: [string, number, Buffer][] = [
  ["key check (32 bytes)", 0, randomBytes(32)],
  ["short message", 1, Buffer.from("Kia ora, see you at 6 🌊")],
  ["long message", 1, Buffer.from("a".repeat(2000))],
  ["file piece 16 KiB", 2, randomBytes(16384)],
  ["call setup message", 3, json({ type: "offer", sdp: "v=0\r\n" + hex(2500) })],
  ["call address message", 3, json({ type: "ice-candidate", candidate: hex(70) })],
  ["vault part 1 MiB", 4, randomBytes(1 << 20)],
  ["receipt proof", 5, json({ profile: "sample", amountSats: "1000", signature: hex(1500) })],
];
const refused = (fn: () => Buffer, mine: Buffer) => { try { return fn().equals(mine) ? "original" : "ALTERED"; } catch { return "refused"; } };
for (const [name, lane, data] of samples) {
  let t = performance.now(); const blocks = seal(lane, data); const sealMs = performance.now() - t;
  t = performance.now(); const back = open(lane, blocks); const openMs = performance.now() - t;
  const wire = blocks.reduce((a, b) => a + b.wire.byteLength, 0);
  const tries = data.length > 100000 ? 1 : 20; let cross = 0, total = 0, repaired = 0;
  for (let k = 0; k < tries; k++) for (let other = 0; other <= 5; other++) {
    if (other === lane) continue;
    for (const attack of [seal(other, data), seal(other, data, lane)]) { total++; if (refused(() => open(lane, attack), data) === "refused") cross++; }
    const dmg = blocks.map((b, i) => (i ? b : { ...b, wire: b.wire.slice() })); dmg[0].wire[(k * 7 + other) % dmg[0].wire.length] += 1e-9;
    if (refused(() => open(lane, dmg), data) === "original") repaired++;
  }
  console.log(`${name.padEnd(22)} lane ${lane} bytes ${data.length} -> ${wire} (x${(wire / data.length).toFixed(2)}) seal ${sealMs.toFixed(1)}ms open ${openMs.toFixed(1)}ms same=${back.equals(data)} otherLaneRefused ${cross}/${total} damagedRepaired ${repaired}/${total / 2}`);
}
