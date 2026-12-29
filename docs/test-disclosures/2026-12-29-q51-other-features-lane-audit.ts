import { encodeHubTextFrame, decodeHubTextFrame, encodeHubKeyCheck, decodeHubKeyCheck, unpackHubWavelength, packHubWavelength } from "../../shared/wls-spectral-gap-v2";
import { deriveChunkHilbertTuple } from "../../shared/wls-spectral-gap-tuples";
import { fromFloat64Array, decodeLaneTextFrame, Q51CheckpointLatch, WaveVaultQ51ResumeController } from "../../shared/wls-spectral-gap-frames";

let s = 99991; const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
const text = (n: number) => Array.from({ length: n }, () => String.fromCodePoint(32 + rnd(90))).join("");
const NAMES: Record<number, string> = { 0: "key check", 1: "messaging", 2: "file sharing", 3: "calls/stream", 4: "wave vault", 5: "receipts/money" };
const relabel = (nm: number, lane: any) => packHubWavelength(lane, unpackHubWavelength(nm).data41);
const run = (fn: () => string, mine: string) => { try { return fn() === mine ? "original" : "accepted-other"; } catch { return "refused"; } };
const table: Record<string, Record<string, number>> = {};
const count = (row: string, result: string) => { const r = (table[row] ??= { tried: 0, original: 0, refused: 0, "accepted-other": 0 }); r.tried++; r[result]++; };

for (const E of [1, 2, 3, 4, 5] as const) for (const S of [1, 2, 3, 4, 5] as const) {
  if (E === S) continue;
  for (let t = 0; t < 250; t++) {
    const n = 4 + rnd(30), mine = text(n), theirs = text(n);
    const own = encodeHubTextFrame({ laneId: E, text: mine, visibility: "private" }).wavelengths;
    const foreign = encodeHubTextFrame({ laneId: S, text: theirs, visibility: "private" }).wavelengths;
    const open = (w: number[]) => decodeLaneTextFrame(fromFloat64Array(E, Float64Array.from(w)), E).text;
    const i = rnd(n), mix = (x: number) => own.map((v, k) => (k === i ? x : v));
    const row = (c: string) => `${NAMES[E]} | ${c}`;
    count(row("A genuine"), run(() => open(own), mine));
    count(row("B other lane as is"), run(() => open(foreign), mine));
    count(row("C one stray piece"), run(() => open(mix(foreign[i])), mine));
    count(row("D all relabelled"), run(() => open(foreign.map(v => relabel(v, E))), mine));
    const piece = relabel(foreign[i], E);
    if (theirs[i] !== mine[i]) count(row("E one piece relabelled"), run(() => open(mix(piece)), mine));
  }
}
for (const S of [1, 2, 3, 4, 5] as const) for (let t = 0; t < 250; t++) {
  const fp = () => Array.from({ length: 64 }, () => "0123456789abcdef"[rnd(16)]).join("");
  const mine = fp(), theirs = fp(), own = encodeHubKeyCheck(mine).wavelengths, foreign = encodeHubKeyCheck(theirs).wavelengths.map(v => relabel(v, S));
  const open = (w: number[]) => decodeHubKeyCheck(w).fingerprintHex, i = rnd(7), mix = (x: number) => own.map((v, k) => (k === i ? x : v));
  const row = (c: string) => `key check | ${c}`;
  count(row("A genuine"), run(() => open(own), mine));
  count(row("B other lane as is"), run(() => open(foreign), mine));
  count(row("C one stray piece"), run(() => open(mix(foreign[i])), mine));
  count(row("D all relabelled"), run(() => open(foreign.map(v => relabel(v, 0))), mine));
  count(row("E one piece relabelled"), run(() => open(mix(relabel(foreign[i], 0))), mine));
}
for (const [k, v] of Object.entries(table)) console.log(k.padEnd(42), `tried ${v.tried} original ${v.original} refused ${v.refused} acceptedOther ${v["accepted-other"]}`);
// Wave Vault resume: a saved checkpoint from another lane placed where the vault looks for its own.
for (const S of [0, 1, 2, 3, 5] as const) {
  const store = new Map<string, string>(); const st = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => void store.set(k, v), delete: (k: string) => void store.delete(k) };
  const latch = new Q51CheckpointLatch({ sessionId: "u1", subsystem: "wave_vault_upload", laneId: S, totalBytes: 100, store: st } as any);
  latch.recordVerifiedChunk({ chunkIndex: 0, wordCount: 1, byteLength: 5, payloadOrDigestHex: "ab".repeat(32), forwardTuple: deriveChunkHilbertTuple({ sessionId: "u1", laneId: S, chunkIndex: 0, payloadAnchorHex: "ab".repeat(32), dir: "+k" }) } as any);
  const [[key, raw]] = [...store]; store.clear(); store.set(key.replace(`:${S}:`, ":4:"), raw);
  let out = "ACCEPTED"; try { const r = WaveVaultQ51ResumeController.beginOrResume({ uploadId: "u1", totalBytes: 100, store: st }); out = r.resumed ? "ACCEPTED" : "ignored"; } catch (e: any) { out = "refused: " + e.message; }
  console.log(`wave vault resume, checkpoint from lane ${S}: ${out}`);
}
