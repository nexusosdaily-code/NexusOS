import { encodeP2PFecStripes, decodeP2PFecStripe } from "../../shared/p2p-adaptive-telemetry";
import { P2P_FEC_HEADER_BYTES } from "../../shared/p2p-adaptive-telemetry-core";
import { packHubWavelengthFromParts } from "../../shared/wls-spectral-gap-v2";
import { fromFloat64Array, Q51CheckpointLatch } from "../../shared/wls-spectral-gap-frames";
import { encodeReedSolomonFrame, createQ51HeraldCommit, verifyQ51HeraldCommit } from "../../shared/wls-spectral-resilience";
import { deriveChunkHilbertTuple, mirrorHilbertTuple, StandingWaveAckLatch } from "../../shared/wls-spectral-gap-tuples";

let s = 13371337; const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
const bytes = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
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
  try { const d = decodeP2PFecStripe(frame); if (same(d.bytes, mine)) t.original++; else if (same(d.bytes, theirs)) t.foreignAccepted++; else t.other++; } catch { t.refused++; } };

const whole = tally(), header = tally(), mixLow = tally(), mixHigh = tally(), relabelWhole = tally(), relabelLow = tally(), relabelHigh = tally(), control = tally();
for (const lane of OTHER) for (let trial = 0; trial < 300; trial++) {
  const parity = [1, 2, 4, 8][trial % 4], size = 5 * (8 + rnd(40)), mine = bytes(size), theirs = bytes(size);
  const [frame] = encodeP2PFecStripes({ kind: 0, chunkIndex: trial, payload: mine, paritySymbols: parity });
  const total = size / 5 + parity, all = [...Array(total).keys()];
  const foreign = symbols(theirs, lane, parity), relabelled = symbols(theirs, 2, parity);
  feed(control, frame, mine, theirs);
  feed(whole, put(frame, all, foreign), mine, theirs);
  const h = frame.slice(0); new Uint8Array(h)[6] = lane; feed(header, h, mine, theirs);
  feed(mixLow, put(frame, pick(total, 1 + rnd(parity)), foreign), mine, theirs);
  feed(mixHigh, put(frame, pick(total, parity + 1 + rnd(total - parity)), foreign), mine, theirs);
  feed(relabelWhole, put(frame, all, relabelled), mine, theirs);
  if (parity >= 2) feed(relabelLow, put(frame, pick(total, 1 + rnd(Math.floor(parity / 2))), relabelled), mine, theirs);
  feed(relabelHigh, put(frame, pick(total, Math.floor(parity / 2) + 1 + rnd(total - parity - 1)), relabelled), mine, theirs);
}
console.log(JSON.stringify({ control, whole, header, mixLow, mixHigh, relabelWhole, relabelLow, relabelHigh }, null, 0).replace(/},/g, "},\n"));

const why = (fn: () => unknown) => { try { fn(); return "ACCEPTED"; } catch (e: any) { return "refused: " + e.message; } };
const p = (laneId: any) => ({ sessionId: "s1", laneId, fileSizeBytes: 100, chunkBytes: 16384, adaptiveFec: true, squeezingLevel: 1 as const, blindRelayCoding: false, pqVersion: 0 as const });
for (const lane of [0, 1, 3, 4, 5]) {
  const c = createQ51HeraldCommit(p(lane));
  console.log("herald lane", lane, "as file:", why(() => verifyQ51HeraldCommit(c, p(2))), "| label edited:", why(() => verifyQ51HeraldCommit({ ...c, laneId: 2 } as any, p(2))));
  const up = (l: number) => deriveChunkHilbertTuple({ sessionId: "s1", laneId: l, chunkIndex: 0, payloadAnchorHex: "ab", dir: "+k" });
  const latch = new StandingWaveAckLatch(); latch.latchOutgoing(0, up(2));
  console.log("ack lane", lane, why(() => latch.acknowledge(0, mirrorHilbertTuple(up(lane)))));
  const store = new Map<string, string>(); const st = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => void store.set(k, v), delete: (k: string) => void store.delete(k) };
  const other = new Q51CheckpointLatch({ sessionId: "s1", subsystem: "p2p_file_transfer", laneId: lane as any, totalBytes: 100, store: st } as any).snapshot();
  console.log("checkpoint lane", lane, why(() => new Q51CheckpointLatch({ sessionId: "s1", subsystem: "p2p_file_transfer", laneId: 2, totalBytes: 100, initialCheckpoint: other } as any)),
    "| label edited:", why(() => new Q51CheckpointLatch({ sessionId: "s1", subsystem: "p2p_file_transfer", laneId: 2, totalBytes: 100, initialCheckpoint: { ...other, laneId: 2 } } as any)));
}
