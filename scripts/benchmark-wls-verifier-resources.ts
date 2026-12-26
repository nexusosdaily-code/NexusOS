import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { resourceFixtures } from "./fixtures/wls-verifier-resource-fixtures";
import { portableDigest, verifyPortableProof } from "../shared/wls-portable-proof";
import { executePortableBuild } from "../shared/wls-portable-replay";

// Intentionally accepts no proof path, URL, key, upload destination or device identifier.
const child = process.argv[2] === "--synthetic-child";
if ((!child && process.argv.length !== 2) || (child && process.argv.length !== 3))
  throw new Error("No arguments supported (except the internal synthetic child mode).");
const round = (n: number) => Number(n.toFixed(3));
const percentile = (values: number[], fraction: number) =>
  round([...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]);
const fingerprintFiles = [
  "shared/wls-portable-proof.ts", "shared/wls-portable-replay.ts", "shared/wls-build-contract.ts",
  "shared/wavelength-python-vm.ts", "shared/wls-core-runtime.ts", "shared/vm-security.ts",
  "artifacts/wls-verifier/src/verifier-client.ts", "artifacts/wls-verifier/src/replay.worker.ts",
  "scripts/fixtures/wls-verifier-resource-fixtures.ts", "scripts/benchmark-wls-verifier-resources.ts",
];

async function measure() {
  const { cases, pins, now } = await resourceFixtures();
  const reports = [];
  for (const fixture of cases) {
    const verifyMs: number[] = [], replayMs: number[] = [], sampledHeapBytes: number[] = [];
    let programBytes: number | undefined, cycles: number | undefined;
    for (let i = 0; i < 12; i++) {
      globalThis.gc?.();
      const started = performance.now();
      const view = await verifyPortableProof(fixture.text, pins, now).then(
        value => { assert.equal(fixture.expected, "verified", `${fixture.name}: unexpected acceptance`); return value; },
        error => {
          assert.ok(fixture.expected instanceof RegExp, `${fixture.name}: unexpected verification failure: ${error}`);
          assert.match(String(error.message), fixture.expected); return undefined;
        });
      const verified = performance.now();
      // Endpoint samples are not an allocation peak. maxRSS below includes fixture generation + imports.
      const afterVerify = process.memoryUsage().heapUsed;
      if (view?.kind === "build") {
        programBytes = Buffer.byteLength(view.program!);
        cycles = view.cycles;
        let result: "match" | "mismatch" | "rejected";
        try {
          const run = executePortableBuild(view.program!, view.profile!);
          result = run.cycles === view.cycles &&
            await portableDigest(JSON.stringify(run.result)) === view.resultDigest ? "match" : "mismatch";
        } catch { result = "rejected"; }
        assert.equal(result, fixture.replay, `${fixture.name}: replay outcome`);
      }
      const replayed = performance.now();
      if (i >= 2) {
        verifyMs.push(verified - started);
        if (view?.kind === "build") replayMs.push(replayed - verified);
        sampledHeapBytes.push(Math.max(afterVerify, process.memoryUsage().heapUsed));
      }
    }
    reports.push({ case: fixture.name, proofBytes: Buffer.byteLength(fixture.text),
      programBytes, cycles, blocks: fixture.blocks,
      expected: fixture.expected === "verified" ? "verified" : "rejected", replay: fixture.replay,
      verifyMsP50: percentile(verifyMs, .5), verifyMsP95: percentile(verifyMs, .95),
      replayMsP95: replayMs.length ? percentile(replayMs, .95) : null,
      sampledHeapMiBMax: round(Math.max(...sampledHeapBytes) / 2 ** 20) });
  }
  return { heapLimitFlag: process.execArgv.find(arg => arg.startsWith("--max-old-space-size")),
    warmups: 2, measuredRunsPerCase: 10, cases: reports,
    processMaxRssMiB: round(process.resourceUsage().maxRSS / 1024) };
}

if (child) {
  console.log(JSON.stringify(await measure()));
} else {
  const runs = [];
  for (const heapMiB of [64, 128]) {
    const started = performance.now();
    const run = spawnSync(process.execPath, ["--expose-gc", `--max-old-space-size=${heapMiB}`,
      "--import", "tsx", fileURLToPath(import.meta.url), "--synthetic-child"], {
      timeout: 20_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024, encoding: "utf8",
      env: Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].filter(key => process.env[key])
        .map(key => [key, process.env[key]!])),
    });
    runs.push({ heapMiB, processWallMs: round(performance.now() - started),
      status: run.status, signal: run.signal, error: run.error?.message,
      result: run.status === 0 ? JSON.parse(run.stdout) : null,
      // All children process generated fixtures only; never print selected proof data.
      failure: run.status === 0 ? undefined : run.stderr.slice(-1500) });
  }
  console.log(JSON.stringify({ schema: "wls-verifier-synthetic-resources/1",
    evidence: "Node engine only; not Android, browser, worker watchdog or device-memory evidence",
    at: new Date().toISOString(), node: process.version, v8: process.versions.v8,
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    hostTotalMemoryMiB: round(totalmem() / 2 ** 20),
    scope: "Sequential isolated children; fixed clock; no private proofs, secrets, network or application state",
    deadlinePerChildMs: 20_000,
    fingerprints: Object.fromEntries(fingerprintFiles.map(path =>
      [path, createHash("sha256").update(readFileSync(path)).digest("hex")])), runs }, null, 2));
  if (runs.some(run => run.status !== 0)) process.exitCode = 1;
}
