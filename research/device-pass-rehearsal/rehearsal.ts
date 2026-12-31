/**
 * Rehearsal only: device passes and four ways of sharing one file between 16
 * pretend devices. Not connected to the website or its sign-in. Not reviewed.
 * Run: node --import tsx research/device-pass-rehearsal/rehearsal.ts
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { callWlsCoreMath, compileWlsCoreMath } from "../../shared/wls-core-math";

const rules = compileWlsCoreMath(readFileSync(new URL("./rules.wls", import.meta.url), "utf8"));
const torus = (i: number) => [0, 1, 2, 3].map(way => callWlsCoreMath(rules, "torus", [i, way]) as number);
const subtle = globalThis.crypto.subtle;
const ALG = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const b64 = (value: ArrayBuffer) => Buffer.from(value).toString("base64url");

// ── Devices and passes ──────────────────────────────────────────────────────
type Device = { id: string; keys: CryptoKeyPair; passes: Pass[] };
type Body = { device: string; issuer: string; expires: number };
type Pass = Body & { signature: string };

async function newDevice(): Promise<Device> {
  const keys = await subtle.generateKey(ALG, false, ["sign", "verify"]); // private half not exportable
  return { id: b64(await subtle.exportKey("raw", keys.publicKey)), keys, passes: [] };
}
const sign = async (device: Device, message: unknown) => b64(await subtle.sign(SIGN, device.keys.privateKey, bytes(message)));
async function verify(id: string, message: unknown, signature: string) {
  const key = await subtle.importKey("raw", Buffer.from(id, "base64url"), ALG, false, ["verify"]);
  return subtle.verify(SIGN, key, Buffer.from(signature, "base64url"), bytes(message));
}
const passText = (p: Body) => ["NEXUS-DEVICE-PASS/0", p.device, p.issuer, p.expires];
async function issue(by: Device, to: Device, expires: number): Promise<Pass[]> {
  const body = { device: to.id, issuer: by.id, expires };
  return [...by.passes, { ...body, signature: await sign(by, passText(body)) }];
}

/** `root` is the first device of the verifier's own family, which it already holds. */
async function check(root: string, peer: { id: string; passes: Pass[] }, answer: (challenge: unknown) => Promise<string>,
  now: number, removed: Set<string>): Promise<string> {
  let signer = root, signed = peer.passes.length <= 4, fresh = true, kept = !removed.has(peer.id);
  for (const pass of peer.passes) {
    signed &&= pass.issuer === signer && await verify(signer, passText(pass), pass.signature);
    fresh &&= pass.expires > now;
    kept &&= !removed.has(pass.device) && !removed.has(pass.issuer);
    signer = pass.device;
  }
  signed &&= signer === peer.id;
  const challenge = ["NEXUS-DEVICE-HELLO/0", root, peer.id, b64(randomBytes(32))];
  const holds = await verify(peer.id, challenge, await answer(challenge));
  return callWlsCoreMath(rules, "admit", [signed, fresh, kept, holds]) as string;
}

/** Three matching words from the two public keys and the one-time number. */
const WORDS = "river lamp seven stone cloud maple ember harbour orbit willow copper meadow signal falcon pearl cedar".split(" ");
const words = (a: string, b: string, once: string) =>
  [...createHash("sha256").update(JSON.stringify([a, b, once])).digest().subarray(0, 3)].map(n => WORDS[n % 16]).join(", ");

async function passTests() {
  const now = 1_000_000, later = now + 1000, removed = new Set<string>();
  const tablet = await newDevice(), phone = await newDevice(), laptop = await newDevice(), stranger = await newDevice();
  const once = b64(randomBytes(16));
  const shown = words(tablet.id, phone.id, once);
  assert.equal(shown, words(tablet.id, phone.id, once));
  phone.passes = await issue(tablet, phone, later);
  laptop.passes = await issue(phone, laptop, later);
  const as = (d: Device) => (c: unknown) => sign(d, c);
  const run = async (name: string, peer: { id: string; passes: Pass[] }, holder: Device, expected: string, at = now) => {
    const result = await check(tablet.id, peer, as(holder), at, removed);
    assert.equal(result, expected, name);
    console.log(`  ${name.padEnd(46)} ${result}`);
  };
  console.log(`Pairing words shown on both screens: ${shown}`);
  await run("phone added by tablet", phone, phone, "admitted");
  await run("laptop added by phone", laptop, laptop, "admitted");
  const notSigned = "refused: pass not signed by this family";
  await run("stranger with no pass", stranger, stranger, notSigned);
  const own = await newDevice(); stranger.passes = await issue(own, stranger, later);
  await run("stranger with a pass from their own device", stranger, stranger, notSigned);
  await run("copied pass, stranger's device", { id: phone.id, passes: phone.passes }, stranger,
    "refused: device cannot prove it holds the key");
  await run("phone's pass edited onto stranger", { id: stranger.id, passes: [{ ...phone.passes[0], device: stranger.id }] }, stranger, notSigned);
  await run("expiry date edited", { id: phone.id, passes: [{ ...phone.passes[0], expires: later + 999 }] }, phone, notSigned);
  await run("expired pass", phone, phone, "refused: pass expired", later + 1);
  removed.add(phone.id);
  await run("removed phone", phone, phone, "refused: device removed");
  await run("device added by the removed phone", laptop, laptop, "refused: device removed");
}

// ── Sharing one file ────────────────────────────────────────────────────────
const N = 16, PIECES = 160, PIECE = 16 * 1024, DETECT = 10;
const file = Array.from({ length: PIECES }, () => randomBytes(PIECE));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const manifest = file.map(sha);

function random(seed: number) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Layout = "one sender" | "simple tree" | "relay chain" | "torus" | "random mesh";
const LAYOUTS: Layout[] = ["one sender", "simple tree", "relay chain", "torus", "random mesh"];

/** Who each device may send to. */
function links(layout: Layout, rnd: () => number): Set<number>[] {
  const out = Array.from({ length: N }, () => new Set<number>());
  if (layout === "torus") out.forEach((s, i) => torus(i).forEach(j => s.add(j)));
  else if (layout === "random mesh") {
    // Two random rings: everyone joined, about four neighbours each.
    for (let ring = 0; ring < 2; ring++) {
      const order = [...Array(N).keys()].sort(() => rnd() - 0.5);
      order.forEach((a, k) => { const b = order[(k + 1) % N]; out[a].add(b); out[b].add(a); });
    }
  } else for (let i = 1; i < N; i++) out[layout === "one sender" ? 0 : layout === "relay chain" ? i - 1 : (i - 1) >> 1].add(i);
  return out;
}

/** One round: each device sends at most one piece (phone upload is the limit). */
function share(layout: Layout, seed: number, leave: number, liar: boolean) {
  const rnd = random(seed), out = links(layout, rnd);
  const have = Array.from({ length: N }, (_, i) => new Set<number>(i === 0 ? manifest.map((_, p) => p) : []));
  const alive = Array(N).fill(true);
  const others = [...Array(N - 1).keys()].map(i => i + 1).sort(() => rnd() - 0.5);
  const leavers = others.slice(0, leave), bad = liar ? others[leave] : -1;
  const banned = new Set<string>();
  const dependent = layout === "one sender" || layout === "simple tree" || layout === "relay chain";
  const parent = (i: number) => out.findIndex(s => s.has(i));
  const orphanedAt = new Map<number, number>();
  let sent = 0, refused = 0, sourceSent = 0;
  for (let round = 1; round <= 5000; round++) {
    if (round === 40) for (const i of leavers) alive[i] = false;
    // Trees and chains repair themselves after a delay, as a sensible design would.
    if (dependent) for (let i = 1; i < N; i++) {
      const p = parent(i);
      if (!alive[i] || p < 0 || (alive[p] && !banned.has(`${p}>${i}`))) continue;
      if (!orphanedAt.has(i)) orphanedAt.set(i, round);
      if (round - orphanedAt.get(i)! < DETECT) continue;
      let q = parent(p); while (q > 0 && (!alive[q] || banned.has(`${q}>${i}`))) q = parent(q);
      out[p].delete(i); out[Math.max(q, 0)].add(i); orphanedAt.delete(i);
    }
    const coming = Array.from({ length: N }, () => new Set<number>());
    const moves: [number, number, number][] = [];
    const count = manifest.map((_, p) => have.reduce((n, h, i) => n + (alive[i] && h.has(p) ? 1 : 0), 0));
    for (const i of [...Array(N).keys()].sort(() => rnd() - 0.5)) {
      if (!alive[i]) continue;
      const wants = [...out[i]].filter(j => alive[j] && !banned.has(`${i}>${j}`)).map(j => ({ j,
        pieces: [...have[i]].filter(p => !have[j].has(p) && !coming[j].has(p)) })).filter(w => w.pieces.length);
      if (!wants.length) continue;
      // Serve the neighbour that is furthest behind, with the rarest piece.
      wants.sort((a, b) => have[a.j].size + coming[a.j].size - have[b.j].size - coming[b.j].size || rnd() - 0.5);
      const { j, pieces } = wants[0];
      const rarest = Math.min(...pieces.map(p => count[p]));
      const choice = pieces.filter(p => count[p] === rarest);
      const p = choice[Math.floor(rnd() * choice.length)];
      coming[j].add(p); moves.push([i, j, p]);
    }
    for (const [i, j, p] of moves) {
      sent++; if (i === 0) sourceSent++;
      let data = file[p];
      if (i === bad) { data = Buffer.from(data); data[0] ^= 1; }
      // To keep the run short, unaltered pieces reuse their known fingerprint; altered ones are hashed.
      if ((data === file[p] ? manifest[p] : sha(data)) !== manifest[p]) { refused++; banned.add(`${i}>${j}`); continue; }
      have[j].add(p);
    }
    const waiting = have.filter((h, i) => alive[i] && h.size < PIECES).length;
    if (!waiting) return { done: true, rounds: round, sourceSent, sent, refused };
  }
  return { done: false, rounds: 5000, sourceSent, sent, refused };
}

function sharingTests() {
  assert.ok(file.every((piece, p) => sha(piece) === manifest[p]));
  for (const i of Array(N).keys()) {
    const n = torus(i);
    assert.equal(new Set(n).size, 4);
    for (const j of n) assert.ok(torus(j).includes(i));
  }
  const cases = [["all stay", 0, false], ["2 leave", 2, false], ["5 leave", 5, false], ["1 alters pieces", 0, true]] as const;
  for (const [name, leave, liar] of cases) {
    console.log(`\n${name} (median of 25 runs; ${PIECES} pieces)`);
    console.log("  layout        finished   rounds   first device sends (pieces)");
    for (const layout of LAYOUTS) {
      const runs = Array.from({ length: 25 }, (_, s) => share(layout, s + 1, leave, liar));
      const mid = (f: (r: (typeof runs)[number]) => number) => runs.map(f).sort((a, b) => a - b)[12];
      const done = runs.filter(r => r.done).length;
      console.log(`  ${layout.padEnd(13)} ${`${done}/25`.padEnd(10)} ${String(done ? mid(r => r.rounds) : "-").padEnd(8)} ${mid(r => r.sourceSent)}`);
    }
  }
}

console.log("Device passes");
await passTests();
sharingTests();
