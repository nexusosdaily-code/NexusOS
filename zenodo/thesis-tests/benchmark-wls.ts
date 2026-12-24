import { performance } from "node:perf_hooks";
import { renderSourceCharacterWLS, parseSourceCharacterWLS } from "./shared/wls-source-characters.ts";
import { parseWlsCore } from "./shared/wls-core-parser.ts";
import { compileWlsCore, WlsCoreExecution } from "./shared/wls-core-runtime.ts";

function bench(name: string, iterations: number, fn: () => void) {
  for (let i = 0; i < Math.min(20, iterations); i++) fn();
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    name,
    iterations,
    meanMs: +mean.toFixed(3),
    p50Ms: +times[Math.floor(times.length * 0.5)].toFixed(3),
    p95Ms: +times[Math.floor(times.length * 0.95)].toFixed(3),
  };
}

function makeByBytes(unit: string, maxBytes: number) {
  const unitBytes = Buffer.byteLength(unit, "utf8");
  return unit.repeat(Math.floor(maxBytes / unitBytes));
}

const sampleLine = "channel x := 42\nemit \"Kia ora 中 λ=511nm\"\n";
const src1k = makeByBytes(sampleLine, 1024);
const src16k = makeByBytes(sampleLine, 16384);
const src64k = makeByBytes(sampleLine, 65536);

const map1k = renderSourceCharacterWLS(src1k);
const map16k = renderSourceCharacterWLS(src16k);
const map64k = renderSourceCharacterWLS(src64k);
if (parseSourceCharacterWLS(map64k) !== src64k) throw new Error("Round-trip mismatch");

const progSmall = `fn add(a, b) {\n  collapse a + b\n}\nchannel total := add(21, 21)\nemit total\ncollapse total\n`;
const progMedium = Array.from({ length: 40 }, (_, i) => `channel v${i} := ${i} * 3 + 1`).join("\n") + "\nemit v39\ncollapse v39\n";

const compiledSmall = compileWlsCore(progSmall);
const compiledMedium = compileWlsCore(progMedium);

const execSmall = new WlsCoreExecution(compiledSmall);
execSmall.run();
const execMed = new WlsCoreExecution(compiledMedium);
execMed.run();
if (execSmall.error || execSmall.result !== 42) throw new Error("Small VM check failed");
if (execMed.error || execMed.result !== 118) throw new Error("Medium VM check failed");

const results = [
  bench("WLS-SRC-CHAR/1 encode (1 KB UTF-8)", 200, () => { renderSourceCharacterWLS(src1k); }),
  bench("WLS-SRC-CHAR/1 decode (1 KB UTF-8)", 200, () => { parseSourceCharacterWLS(map1k); }),
  bench("WLS-SRC-CHAR/1 encode (16 KB UTF-8)", 50, () => { renderSourceCharacterWLS(src16k); }),
  bench("WLS-SRC-CHAR/1 decode (16 KB UTF-8)", 50, () => { parseSourceCharacterWLS(map16k); }),
  bench("WLS-SRC-CHAR/1 encode (64 KB ceiling)", 20, () => { renderSourceCharacterWLS(src64k); }),
  bench("WLS-SRC-CHAR/1 decode (64 KB ceiling)", 20, () => { parseSourceCharacterWLS(map64k); }),
  bench("WLS-CORE/1 parse (small, 6 lines)", 500, () => { parseWlsCore(progSmall); }),
  bench("WLS-CORE/1 compile (small, 6 lines)", 500, () => { compileWlsCore(progSmall); }),
  bench("WLS-CORE/1 execute VM (small, 6 lines)", 500, () => { new WlsCoreExecution(compiledSmall).run(); }),
  bench("WLS-CORE/1 parse (medium, 42 lines)", 200, () => { parseWlsCore(progMedium); }),
  bench("WLS-CORE/1 compile (medium, 42 lines)", 200, () => { compileWlsCore(progMedium); }),
  bench("WLS-CORE/1 execute VM (medium, 42 lines)", 200, () => { new WlsCoreExecution(compiledMedium).run(); }),
];

console.log(JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, results }, null, 2));
