import { packSqueezedHubWavelength, unpackSqueezedHubWavelength } from "../../shared/wls-spectral-gap-v2";
import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "../../shared/wls-spectral-gap";
let s = 987654321987n; const rnd = (b: number) => { s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n<<64n)-1n); return s >> (64n - BigInt(b)); };
const M51 = (1n<<51n)-1n, M47 = (1n<<47n)-1n;
const par = (x: bigint) => { let p = 0n; while (x) { p ^= x & 1n; x >>= 1n; } return p; };
const v = new DataView(new ArrayBuffer(8));
const designs = {
  today: { store: (nm: number) => { v.setFloat64(0, nm); return v.getBigUint64(0); },
    read: (x: bigint, r: 1|2) => { v.setBigUint64(0, x); return unpackSqueezedHubWavelength(v.getFloat64(0), r); } },
  oneCopy: { store: (nm: number) => { const q = unpackWavelengthTo51Bits(nm); return q | ((q>>47n)<<51n); },
    read: (x: bigint, r: 1|2) => { const q = x & M51; if ((x>>51n) !== (q>>47n)) throw 0; return unpackSqueezedHubWavelength(pack51BitsToWavelength(q), r); } },
  hardened: { store: (nm: number) => { const q = unpackWavelengthTo51Bits(nm), l = q>>47n; return q | (l<<51n) | (l<<55n) | (par(q & M47)<<59n); },
    read: (x: bigint, r: 1|2) => { const q = x & M51, l = q>>47n;
      if (((x>>51n)&15n) !== l || ((x>>55n)&15n) !== l || (x>>60n) !== 0n) throw 0;
      const d = unpackSqueezedHubWavelength(pack51BitsToWavelength(q), r);
      if ((par(q & M47) ^ ((x>>59n)&1n)) !== BigInt(d.correctedBits & 1)) throw 0; return d; } },
};

for (const r of [1,2] as const) {
  const bits = r===1?41:35, max = (1n<<BigInt(bits))-1n;
  const words = Array.from({length: 1500}, (_, n) => { const lane = (n%6) as any, data = n<6 ? 0n : n<12 ? max : rnd(bits); return { lane, data, nm: packSqueezedHubWavelength(lane, data, r) }; });
  for (const [name, d] of Object.entries(designs)) {
    if (name !== "hardened") continue;
    const stored = words.map(w => d.store(w.nm));
    const run = (mask: bigint, n: number) => { try { const o = d.read(stored[n] ^ mask, r); return o.payload === words[n].data && o.laneId === words[n].lane ? 0 : 2; } catch { return 1; } };
    console.log("r="+r, "undamaged recovered", words.filter((_, n) => run(0n, n) === 0).length, "of", words.length);
    for (const k of [1,2,3]) {
      const count = k===3 ? 60 : words.length; let patterns=0, mixed=0, wrong=0, total=0;
      const go = (mask: bigint) => { patterns++; const seen = new Set<number>(); for (let n=0;n<count;n++){ const o=run(mask,n); seen.add(o); total++; if(o===2) wrong++; } if (seen.size>1) mixed++; };
      for (let a=0;a<64;a++) { if(k===1) go(1n<<BigInt(a)); else for (let b=a+1;b<64;b++) { if(k===2) go((1n<<BigInt(a))|(1n<<BigInt(b))); else for (let c=b+1;c<64;c++) go((1n<<BigInt(a))|(1n<<BigInt(b))|(1n<<BigInt(c))); } }
      console.log(`r=${r} bits=${k} patterns=${patterns} words=${count} total=${total} wrong=${wrong} (${(100*wrong/total).toFixed(3)}%) patternsWhoseOutcomeDependsOnData=${mixed}`);
    }
  }
}
