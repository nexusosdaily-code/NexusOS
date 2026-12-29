import { createHash } from "node:crypto";
import { encodeHubTextFrame, decodeHubTextFrame, encodeHubKeyCheck, decodeHubKeyCheck, unpackHubWavelength, packHubWavelength, decodeHubWavelengthInto, packHubWavelengthFromParts } from "../../shared/wls-spectral-gap-v2";
import { fromFloat64Array } from "../../shared/wls-spectral-gap-frames";
import { encodeReedSolomonFrame, decodeReedSolomonFrame } from "../../shared/wls-spectral-resilience";

// Trial only. Wire form = [data symbols, 2 whole-item check symbols, 4 parity symbols], all XORed with a per-lane, per-position pattern.
const PARITY = 4;
const sha = (s: string) => createHash("sha256").update(s).digest();
const u41 = (h: Buffer, at: number) => BigInt("0x" + h.subarray(at, at + 6).toString("hex")) & ((1n << 41n) - 1n);
const patterns = new Map<string, bigint>();
const pattern = (lane: number, i: number) => { const k = lane + ":" + i; let p = patterns.get(k); if (p === undefined) patterns.set(k, (p = u41(sha("WLS_LANE_BOUND/1|" + k), 0))); return p; };
const check = (lane: number, data: bigint[]) => { const h = sha(`WLS_LANE_ITEM/1|${lane}|${data.length}|${data.join(",")}`); return [u41(h, 0), u41(h, 6)]; };
const data41 = (nm: number) => unpackHubWavelength(nm).data41;
const scratch = new Uint32Array(4);
const xor = (nm: number, lane: number, i: number, label = lane) => { decodeHubWavelengthInto(nm, scratch, 0);
  return packHubWavelength(label as any, ((BigInt(scratch[2]) << 32n) | BigInt(scratch[1])) ^ pattern(lane, i)); };
/** Seals data for `lane`; `label` differs only for an attacker or bug that rewrites the lane header. */
const seal = (lane: number, data: bigint[], label = lane) => {
  const all = [...data, ...check(lane, data)];
  const frame = fromFloat64Array(lane as any, Float64Array.from(all.map(d => packHubWavelength(lane as any, d))));
  return Array.from(encodeReedSolomonFrame(frame, PARITY).frame.wavelengths, (nm, i) => xor(nm, lane, i, label));
};
const open = (lane: number, wire: number[]) => {
  const plain = wire.map((nm, i) => { try { return unpackHubWavelength(nm).laneId === lane ? xor(nm, lane, i) : NaN; } catch { return NaN; } });
  const r = decodeReedSolomonFrame({ laneId: lane as any, dataLength: wire.length - PARITY, parityCount: PARITY, wavelengths: plain });
  const all = Array.from(r.frame.wavelengths, data41), data = all.slice(0, -2), expect = check(lane, data);
  if (all.at(-2) !== expect[0] || all.at(-1) !== expect[1]) throw new Error("whole-item check failed");
  return data;
};

let s = 314159; const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
const text = (n: number) => Array.from({ length: n }, () => String.fromCodePoint(32 + rnd(90))).join("");
const NAMES = ["key check", "messaging", "file sharing", "calls/stream", "wave vault", "receipts/money"];
// The item each feature carries, encoded and finally decoded by the existing library functions.
const item = (lane: number) => {
  if (lane === 0) { const fp = Array.from({ length: 64 }, () => "0123456789abcdef"[rnd(16)]).join(""); return { value: fp, data: encodeHubKeyCheck(fp).wavelengths.map(data41) }; }
  const value = text(8 + rnd(20)); return { value, data: encodeHubTextFrame({ laneId: lane as any, text: value, visibility: "private" }).wavelengths.map(data41) };
};
const read = (lane: number, wire: number[]) => { const w = open(lane, wire).map(d => packHubWavelength(lane as any, d));
  return lane === 0 ? decodeHubKeyCheck(w).fingerprintHex : decodeHubTextFrame(w, lane as any).text; };

const table = new Map<string, number[]>(); // tried, original, refused, altered
const count = (row: string, lane: number, wire: number[], mine: string) => { const r = table.get(row) ?? [0, 0, 0, 0]; table.set(row, r); r[0]++;
  try { r[read(lane, wire) === mine ? 1 : 3]++; } catch { r[2]++; } };
const pick = (n: number, k: number) => { const a = [...Array(n).keys()]; for (let i = 0; i < k; i++) { const j = i + rnd(n - i); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
for (let E = 0; E <= 5; E++) for (let S = 0; S <= 5; S++) {
  if (E === S) continue;
  for (let t = 0; t < 200; t++) {
    const a = item(E), b = item(S), c = item(E);
    const own = seal(E, a.data), asIs = seal(S, b.data), lied = seal(S, b.data, E), sameLane = seal(E, c.data);
    const swap = (from: number[], at: number[]) => own.map((v, i) => (at.includes(i) && i < from.length ? from[i] : v));
    const n = Math.min(own.length, lied.length), row = (x: string) => `${NAMES[E]} | ${x}`;
    count(row("A genuine"), E, own, a.value);
    count(row("B other lane as is"), E, asIs, a.value);
    count(row("C one stray piece"), E, swap(asIs, [rnd(n)]), a.value);
    count(row("D all relabelled"), E, lied, a.value);
    count(row("E 1-2 pieces relabelled"), E, swap(lied, pick(n, 1 + rnd(2))), a.value);
    count(row("F 3+ pieces relabelled"), E, swap(lied, pick(n, 3 + rnd(n - 3))), a.value);
    count(row("G pieces from same lane item"), E, swap(sameLane, pick(Math.min(own.length, sameLane.length), 1 + rnd(5))), a.value);
    count(row("H last piece cut off"), E, own.slice(0, -1), a.value);
    count(row("I one damaged piece"), E, own.map((v, i) => (i === 0 ? v + 2 ** -43 * (1 + rnd(1000)) : v)), a.value);
    count(row("J forger using public method"), E, seal(E, b.data.length && item(E).data), a.value);
  }
}
for (const [k, [tried, original, refused, altered]] of table) console.log(k.padEnd(48), `tried ${tried} original ${original} refused ${refused} altered ${altered}`);
