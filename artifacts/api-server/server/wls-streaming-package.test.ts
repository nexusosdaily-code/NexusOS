import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolveCollectionPackage, executeCollectionPackageProgram } from "@shared/wls-package";
import { createCollectionPackageLock, verifyCollectionPackageLock, getLockedCollectionPackageSources,
  createLockedStreamingPackageExecution, executeLockedCollectionPackageProgram } from "@shared/wls-package-lock";
import * as library from "@shared/wls-binary-stream-library";
import * as vm from "@shared/wls-binary-stream-vm";
import { BoundedSha256 } from "@shared/wls-binary-hash-host";
import { compileLibraryProgram } from "@shared/wls-execution";

const manifest = readFileSync("scripts/fixtures/wls-streaming-package.json", "utf8");
const locked = () => readFileSync("scripts/fixtures/wls-streaming-package.lock.json", "utf8");
const digest = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const inputOf = (size: number) => Uint8Array.from({ length: size }, (_, i) => i % 251);
afterEach(() => vi.restoreAllMocks());

describe("source-locked streaming SHA-256 dependency", () => {
  it("resolves a distinct exact release and pins the canonical source bytes", async () => {
    const source = library.getStreamProgramSource("stream.sha256");
    expect(source).toBe(readFileSync("shared/wls-binary-stream-library/0.1.0/sha256.wls", "utf8"));
    expect(compileLibraryProgram(source).map(i => i.op)).toEqual(["SHA256_STREAM", "RETURN"]);
    expect(resolveCollectionPackage(manifest)).toMatchObject({
      executionProfile: "WLS-BINARY-STREAM/1",
      dependencies: [library.STREAM_LIBRARY_RELEASE], programs: ["stream.sha256"],
    });
    const lock = await createCollectionPackageLock(manifest);
    expect(JSON.parse(locked())).toEqual(lock);
    expect(lock.manifestSha256).toBe(digest(manifest));
    expect(lock.programs).toEqual([{ id: "stream.sha256", sha256: digest(source) }]);
    expect(await verifyCollectionPackageLock(manifest, locked())).toMatchObject({ verified: true });
    expect(await getLockedCollectionPackageSources(manifest, locked())).toEqual([{ id: "stream.sha256", source }]);
  });

  it.each([0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048576])(
    "executes actual locked source for %i bytes without mutating caller input", async size => {
      const input = inputOf(size), before = input.slice();
      const job = await createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256", { input: size });
      try {
        for (let offset = 0; offset < size; offset += 65536) await job.write("input", input.subarray(offset, offset + 65536));
        job.end("input");
        expect(job.finish()).toMatchObject({
          value: digest(before), hashedBytes: size, declaredBytes: size,
          trace: [{ op: "SHA256_STREAM", line: 2 }, { op: "RETURN", line: 3 }],
        });
        expect(job.status).toMatchObject({ state: "completed", ownedBytes: 0, activeHash: false,
          chunks: Math.ceil(size / 65536), peakOwnedBytes: Math.min(size, 65536) });
        expect(input).toEqual(before);
      } finally { job.cancel(); }
    },
    20_000,
  );

  it.each([
    { executionProfile: "WLS-BINARY/1" }, { executionProfile: "WLS-BINARY/2" },
    { dependencies: { "@wls/streaming-hashing": "^0.1.0" } },
    { dependencies: { "@wls/streaming-hashing": "0.2.0" } },
    { dependencies: { "@wls/streaming-hashing": "0.1.0", "@wls/binary-hashing": "0.1.0" } },
    { programs: ["binary.sha256"] }, { programs: ["toString"] }, { programs: ["../stream.sha256"] },
    { programs: [] }, { programs: ["stream.sha256", "stream.sha256"] }, { unexpected: true },
  ])("rejects incompatible manifests before admitting a job: %j", async change => {
    const admission = vi.spyOn(vm, "createStreamingBinaryExecution");
    await expect(createLockedStreamingPackageExecution(JSON.stringify({
      ...JSON.parse(manifest), ...change,
    }), locked(), "stream.sha256", { input: 0 })).rejects.toThrow();
    expect(admission).not.toHaveBeenCalled();
  });

  it("rejects tampered locks, manifests and source before allocating a streaming job", async () => {
    const admission = vi.spyOn(vm, "createStreamingBinaryExecution");
    const lock = JSON.parse(locked());
    for (const replacement of [
      { ...lock, manifestSha256: "0".repeat(64) },
      { ...lock, programs: [{ id: "stream.sha256", sha256: "0".repeat(64) }] },
      { ...lock, dependencies: [{ ...library.STREAM_LIBRARY_RELEASE, version: "0.2.0" }] },
      { ...lock, package: { ...lock.package, executionProfile: "WLS-BINARY/1" } },
      { ...lock, programs: [{ id: "binary.sha256", sha256: lock.programs[0].sha256 }] },
    ]) await expect(createLockedStreamingPackageExecution(
      manifest, JSON.stringify(replacement), "stream.sha256", { input: 0 },
    )).rejects.toThrow("integrity mismatch");
    await expect(createLockedStreamingPackageExecution(
      manifest + "\n", locked(), "stream.sha256", { input: 0 },
    )).rejects.toThrow("integrity mismatch");
    const original = library.getStreamProgramSource("stream.sha256");
    vi.spyOn(library, "getStreamProgramSource").mockReturnValue(original + "// changed\n");
    await expect(createLockedStreamingPackageExecution(
      manifest, locked(), "stream.sha256", { input: 0 },
    )).rejects.toThrow("integrity mismatch");
    expect(admission).not.toHaveBeenCalled();
  });

  it("uses the source and byte declaration captured before asynchronous verification", async () => {
    const source = library.getStreamProgramSource("stream.sha256");
    const lookup = vi.spyOn(library, "getStreamProgramSource").mockReturnValue(source);
    const counts = { input: 3 };
    const pending = createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256", counts);
    counts.input = 0;
    lookup.mockReturnValue(source + "// changed after capture\n");
    const job = await pending;
    const input = new Uint8Array([97, 98, 99]);
    try {
      const write = job.write("input", input);
      input.fill(0);
      await write;
      job.end("input");
      expect(job.finish().value).toBe(digest("abc"));
    } finally { job.cancel(); }
  });

  it("rejects accessor declarations without invoking them and rejects bad byte bounds", async () => {
    const getter = vi.fn(() => 0);
    const accessor = Object.defineProperty({}, "input", { get: getter });
    const invalid = [accessor, {}, { other: 0 }, { input: 0, extra: 0 }, { input: -1 },
      { input: NaN }, { input: Infinity }, { input: 0.5 }, { input: "3" },
      { input: 256 * 1024 * 1024 + 1 }, Object.assign(Object.create({}), { input: 0 }),
      { input: 0, [Symbol("extra")]: 1 }];
    for (const counts of invalid) await expect(createLockedStreamingPackageExecution(
      manifest, locked(), "stream.sha256", counts as any,
    )).rejects.toThrow();
    expect(getter).not.toHaveBeenCalled();
    const maximum = await createLockedStreamingPackageExecution(
      manifest, locked(), "stream.sha256", { input: 256 * 1024 * 1024 },
    );
    maximum.cancel();
    expect(maximum.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
  });

  it("keeps cancellation independent and permits recovery with the same pinned lock", async () => {
    const signal = new AbortController();
    const first = await createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256",
      { input: 3 }, { signal: signal.signal });
    const second = await createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256", { input: 3 });
    try {
      const pending = first.write("input", new Uint8Array([1, 2, 3]));
      signal.abort(new Error("cancel only first"));
      await expect(pending).rejects.toThrow("cancel only first");
      expect(first.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
      await second.write("input", new Uint8Array([97, 98, 99]));
      second.end("input");
      expect(second.finish().value).toBe(digest("abc"));
    } finally { first.cancel(); second.cancel(); }
    const aborted = new AbortController(); aborted.abort(new Error("pre-aborted"));
    const admission = vi.spyOn(vm, "createStreamingBinaryExecution");
    await expect(createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256",
      { input: 0 }, { signal: aborted.signal })).rejects.toThrow("pre-aborted");
    expect(admission).not.toHaveBeenCalled();
  });

  it("rejects cancellation during lock verification before admission", async () => {
    const controller = new AbortController();
    const admission = vi.spyOn(vm, "createStreamingBinaryExecution");
    const pending = createLockedStreamingPackageExecution(manifest, locked(), "stream.sha256",
      { input: 0 }, { signal: controller.signal });
    controller.abort(new Error("aborted during verification"));
    await expect(pending).rejects.toThrow("aborted during verification");
    expect(admission).not.toHaveBeenCalled();
  });

  it("requires the explicit streaming API rather than disguising a push job as a synchronous result", async () => {
    const finish = vi.spyOn(BoundedSha256.prototype, "finish");
    expect(() => executeCollectionPackageProgram(manifest, "stream.sha256", { input: new Uint8Array() }))
      .toThrow("explicit push execution API");
    await expect(executeLockedCollectionPackageProgram(manifest, locked(), "stream.sha256", {}))
      .rejects.toThrow("explicit push execution API");
    await expect(createLockedStreamingPackageExecution(manifest, locked(), "binary.sha256", { input: 0 }))
      .rejects.toThrow("Unknown streaming library program");
    expect(finish).not.toHaveBeenCalled();
  });
});
