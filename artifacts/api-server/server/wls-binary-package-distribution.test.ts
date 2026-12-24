import { describe, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { build } from "esbuild";

const exec = promisify(execFile);
const repository = resolve(".");
const files = [
  "wnsp-model.ts", "wls-binary-compiler.ts", "wls-binary-v2-compiler.ts",
  "wls-library-compiler.ts", "wls-library-sources.generated.ts", "wls-library-inputs.ts",
  "wls-collection-vm.ts", "wls-map-vm.ts", "wls-binary-hash-host.ts", "wls-binary-vm.ts",
  "wls-binary-v2-vm.ts", "wls-execution.ts", "wls-library-catalogue.ts", "wls-library.ts",
  "wls-binary-library-catalogue.ts", "wls-binary-library-sources.generated.ts", "wls-binary-library.ts",
  "wls-binary-stream-compiler.ts", "wls-binary-stream-vm.ts", "wls-binary-stream-library.ts",
  "wls-package.ts", "wls-package-lock.ts",
];

describe("portable offline locked binary source distribution", () => {
  it("runs relocated sources and standalone ESM/CommonJS bundles without the repository, assets or network", async () => {
    const root = await mkdtemp(join(tmpdir(), "wls-binary-distribution-"));
    try {
      const staging = join(root, "staging"), moved = join(root, "relocated source");
      const bundles = join(root, "bundles"), cwd = join(root, "unrelated cwd");
      await mkdir(join(staging, "shared"), { recursive: true });
      await mkdir(bundles); await mkdir(cwd);
      for (const file of files) await cp(join(repository, "shared", file), join(staging, "shared", file));
      // Exact installed host implementation, copied offline; no package install or registry.
      await mkdir(join(staging, "node_modules/@noble"), { recursive: true });
      await cp(join(repository, "node_modules/@noble/hashes"), join(staging, "node_modules/@noble/hashes"), {
        recursive: true, dereference: true,
      });
      await cp(join(repository, "shared/wls-binary-library"), join(staging, "shared/wls-binary-library"), { recursive: true });
      await writeFile(join(staging, "package.json"), '{"type":"module"}');
      await writeFile(join(staging, "tsconfig.json"), '{"compilerOptions":{"target":"ES2022","module":"ESNext","moduleResolution":"bundler"}}');
      await writeFile(join(staging, "library.ts"), `
export * from "./shared/wls-package-lock";
export { resolveCollectionPackage } from "./shared/wls-package";
`);
      await rename(staging, moved);
      const manifest = await readFile(join(repository, "scripts/fixtures/wls-binary-package.json"), "utf8");
      const lock = await readFile(join(repository, "scripts/fixtures/wls-binary-package.lock.json"), "utf8");
      const streamingManifest = await readFile(join(repository, "scripts/fixtures/wls-streaming-package.json"), "utf8");
      const streamingLock = await readFile(join(repository, "scripts/fixtures/wls-streaming-package.lock.json"), "utf8");
      const runner = join(cwd, "audit.cjs");
      await writeFile(runner, `
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
let attempts = 0;
function forbidden() { attempts++; throw new Error("Offline distribution attempted network access"); }
globalThis.fetch = forbidden;
globalThis.WebSocket = forbidden;
for (const [module, methods] of [
  ["node:net", ["connect", "createConnection", "createServer"]],
  ["node:tls", ["connect", "createServer"]],
  ["node:http", ["request", "get", "createServer"]],
  ["node:https", ["request", "get", "createServer"]],
  ["node:dgram", ["createSocket"]],
]) { const api = require(module); for (const method of methods) api[method] = forbidden; }
require("node:net").Socket.prototype.connect = forbidden;
require("node:module").syncBuiltinESMExports();
// Sensitivity control, then require zero attempts from the actual consumer.
assert.throws(() => require("node:net").connect(1, "127.0.0.1"), /Offline distribution/);
assert.equal(attempts, 1); attempts = 0;
(async () => {
  const loaded = await import(pathToFileURL(process.argv[2]).href);
  const api = loaded.executeLockedCollectionPackageProgram ? loaded : loaded.default;
  const manifest = ${JSON.stringify(manifest)}, lock = ${JSON.stringify(lock)};
  assert.equal((await api.verifyCollectionPackageLock(manifest, lock)).verified, true);
  const input = Uint8Array.from({length:65537}, (_, i) => i % 251);
  const before = input.slice();
  const result = await api.executeLockedCollectionPackageProgram(manifest, lock, "binary.sha256", {input});
  assert.deepEqual(result, {
    value: createHash("sha256").update(input).digest("hex"),
    trace: ["SHA256", "RETURN"], hashedBytes: input.length,
  });
  assert.deepEqual(input, before);
  const streamingManifest = ${JSON.stringify(streamingManifest)}, streamingLock = ${JSON.stringify(streamingLock)};
  assert.equal((await api.verifyCollectionPackageLock(streamingManifest, streamingLock)).verified, true);
  const streaming = await api.createLockedStreamingPackageExecution(
    streamingManifest, streamingLock, "stream.sha256", {input: input.length});
  try {
    for(let offset=0; offset<input.length; offset+=65536)
      await streaming.write("input", input.subarray(offset, offset+65536));
    streaming.end("input");
    const streamed = streaming.finish();
    assert.equal(streamed.value, createHash("sha256").update(before).digest("hex"));
    assert.equal(streamed.hashedBytes, input.length);
    assert.deepEqual(streamed.trace.map(item => item.op), ["SHA256_STREAM", "RETURN"]);
    assert.equal(streaming.status.ownedBytes, 0);
    assert.equal(streaming.status.activeHash, false);
    assert.equal(streaming.status.peakOwnedBytes, 65536);
    assert.deepEqual(input, before);
  } finally { streaming.cancel(); }
  await assert.rejects(api.createLockedStreamingPackageExecution(
    streamingManifest+"\\n", streamingLock, "stream.sha256", {input: input.length}), /integrity mismatch/);
  await assert.rejects(api.executeLockedCollectionPackageProgram(manifest+"\\n", lock, "binary.sha256", {input}), /integrity mismatch/);
  await assert.rejects(api.executeLockedCollectionPackageProgram(manifest, lock, "map.size", {input}), /not declared/);
  assert.equal(attempts, 0);
  console.log("offline locked binary PASS");
})().catch(error => { console.error(error); process.exitCode = 1; });
`);
      // Relocated source has only documented local imports and an explicit copied host dependency.
      const sourceResult = await exec(process.execPath, [
        "--import", join(repository, "node_modules/tsx/dist/loader.mjs"),
        runner, join(moved, "library.ts"),
      ], { cwd, timeout: 20_000, env: { PATH: process.env.PATH, TSX_DISABLE_CACHE: "1" } });
      expect(sourceResult.stdout).toBe("offline locked binary PASS\n");
      expect(sourceResult.stderr).toBe("");
      for (const format of ["esm", "cjs"] as const) {
        const outfile = join(bundles, format === "esm" ? "library.mjs" : "library.cjs");
        const built = await build({
          entryPoints: [join(moved, "library.ts")], bundle: true, platform: "browser",
          format, target: "es2022", outfile, metafile: true, logLevel: "silent",
        });
        expect(Object.values(built.metafile!.outputs).flatMap(output => output.imports)).toEqual([]);
        const inputs = Object.keys(built.metafile!.inputs);
        expect(inputs.some(path => path.includes("wls-binary-vm.ts"))).toBe(true);
        expect(inputs.some(path => path.includes("@noble/hashes/sha2.js"))).toBe(true);
        expect(inputs.every(path => resolve(path).startsWith(moved + "/"))).toBe(true);
      }
      // No copied TS, package metadata, node_modules or canonical .wls survives.
      await rm(moved, { recursive: true, force: true });
      expect((await readdir(root)).sort()).toEqual(["bundles", "unrelated cwd"]);
      for (const file of ["library.mjs", "library.cjs"]) {
        const result = await exec(process.execPath, [runner, join(bundles, file)], {
          cwd, timeout: 20_000, env: { PATH: process.env.PATH },
        });
        expect(result.stdout).toBe("offline locked binary PASS\n");
        expect(result.stderr).toBe("");
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});
