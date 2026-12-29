import { encodeP2PFecStripes, decodeP2PFecStripe } from "../../shared/p2p-adaptive-telemetry";
import { P2P_FEC_HEADER_BYTES } from "../../shared/p2p-adaptive-telemetry-core";
import { packHubWavelengthFromParts, decodeHubWavelengthInto } from "../../shared/wls-spectral-gap-v2";
import { fromFloat64Array, Q51CheckpointLatch } from "../../shared/wls-spectral-gap-frames";
import { encodeReedSolomonFrame, createQ51HeraldCommit, verifyQ51HeraldCommit } from "../../shared/wls-spectral-resilience";
import { deriveChunkHilbertTuple, mirrorHilbertTuple, StandingWaveAckLatch } from "../../shared/wls-spectral-gap-tuples";

import { createHash } from "node:crypto";
let s = 424242; const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
const bytes = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const masks = new Map<string, [number, number]>();
const mask = (lane: number, i: number) => { const k = lane + ":" + i; let m = masks.get(k);
  if (!m) { const h = createHash("sha256").update("WLS_LANE_BOUND/1|" + k).digest(); m = [h.readUInt32LE(0), h[4] | ((h[5] & 1) << 8)]; masks.set(k, m); } return m; };
const scratch = new Uint32Array(4);
// XORs each symbol of a stripe with the pattern of `lane`; unreadable symbols are left alone (they stay erasures).
const bind = (frame: ArrayBuffer, lane: number) => { const out = frame.slice(0), v = new DataView(out);
  for (let i = 0, o = P2P_FEC_HEADER_BYTES; o < out.byteLength; i++, o += 8) {
    try { decodeHubWavelengthInto(v.getFloat64(o, true), scratch, 0); } catch { continue; }
    const [lo, hi] = mask(lane, i);
    v.setFloat64(o, packHubWavelengthFromParts(scratch[0] as any, (scratch[1] ^ lo) >>> 0, scratch[2] ^ hi), true);
  } return out; };
const OTHER = [0, 1, 3, 4, 5, 15] as const;
const symbols = (data: Uint8Array, lane: any, parity: number) => {
  const n = Math.ceil(data.length / 5), view = new Float64Array(n);
  for (let i = 0; i < n; i++) { const b = (k: number) => data[i * 5 + k] ?? 0;
    view[i] = packHubWavelengthFromParts(lane, (b(0) | b(1) << 8 | b(2) << 16 | b(3) << 24) >>> 0, b(4)); }
  return encodeReedSolomonFrame(fromFloat64Array(lane, view), parity).frame.wavelengths;
};
const put = (base: ArrayBuffer, at: number[], from: Float64Array) => { const out = base.slice(0), v = new DataView(out);
  for (const i of at) v.setFloat64(P2P_FEC_HEADER_BYTES + i * 8, from[i], true); return out; };
const pick = (n: number, k: number) => { const a = [...Array(n).keys()]; for (let i = 0; i < k; i++) { const j = i + rnd(n - i); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
type Tally = { tried: number; original: number; refused: number; foreignAccepted: number; other: number };
const tally = (): Tally => ({ tried: 0, original: 0, refused: 0, foreignAccepted: 0, other: 0 });
const feed = (t: Tally, frame: ArrayBuffer, mine: Uint8Array, theirs: Uint8Array) => { t.tried++;
  try { const d = decodeP2PFecStripe(bind(frame, 2)); if (same(d.bytes, mine)) t.original++; else if (same(d.bytes, theirs)) t.foreignAccepted++; else t.other++; } catch { t.refused++; } };

const whole = tally(), header = tally(), mixLow = tally(), mixHigh = tally(), relabelWhole = tally(), relabelLow = tally(), relabelHigh = tally(), control = tally(), forger = tally(), damaged = tally();
for (const lane of OTHER) for (let trial = 0; trial < 300; trial++) {
  const parity = [1, 2, 4, 8][trial % 4], size = 5 * (8 + rnd(40)), mine = bytes(size), theirs = bytes(size);
  const [plain] = encodeP2PFecStripes({ kind: 0, chunkIndex: trial, payload: mine, paritySymbols: parity });
  const frame = bind(plain, 2);
  const total = size / 5 + parity, all = [...Array(total).keys()];
  const wire = (data: Uint8Array, l: number, label: number) => { const src = symbols(data, l as any, parity), out = new Float64Array(total);
    for (let i = 0; i < total; i++) { decodeHubWavelengthInto(src[i], scratch, 0); const [lo, hi] = mask(l, i);
      out[i] = packHubWavelengthFromParts(label as any, (scratch[1] ^ lo) >>> 0, scratch[2] ^ hi); } return out; };
  const foreign = wire(theirs, lane, lane), relabelled = wire(theirs, lane, 2);
  feed(control, frame, mine, theirs);
  { const d = frame.slice(0), v = new DataView(d), o = P2P_FEC_HEADER_BYTES + 8 * rnd(total);
    v.setFloat64(o, v.getFloat64(o, true) + 2 ** -43 * (1 + rnd(1000)), true); feed(damaged, d, mine, theirs); }
  feed(forger, put(frame, all, wire(theirs, 2, 2)), mine, theirs);
  feed(whole, put(frame, all, foreign), mine, theirs);
  const h = frame.slice(0); new Uint8Array(h)[6] = lane; feed(header, h, mine, theirs);
  feed(mixLow, put(frame, pick(total, 1 + rnd(parity)), foreign), mine, theirs);
  feed(mixHigh, put(frame, pick(total, parity + 1 + rnd(total - parity)), foreign), mine, theirs);
  feed(relabelWhole, put(frame, all, relabelled), mine, theirs);
  if (parity >= 2) feed(relabelLow, put(frame, pick(total, 1 + rnd(Math.floor(parity / 2))), relabelled), mine, theirs);
  feed(relabelHigh, put(frame, pick(total, Math.floor(parity / 2) + 1 + rnd(total - parity - 1)), relabelled), mine, theirs);
}
console.log(JSON.stringify({ control, damaged, forger, whole, header, mixLow, mixHigh, relabelWhole, relabelLow, relabelHigh }, null, 0).replace(/},/g, "},\n"));

