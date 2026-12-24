import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BINARY_LIBRARY_RELEASE, resolveCollectionPackage, executeCollectionPackageProgram } from "@shared/wls-package";
import { createCollectionPackageLock, executeLockedCollectionPackageProgram, getLockedCollectionPackageProgramSource,
  getLockedCollectionPackageSources, verifyCollectionPackageLock } from "@shared/wls-package-lock";
import { BINARY_LIMITS } from "@shared/wls-binary-compiler";
import { LIBRARY_PROGRAM_IDS } from "@shared/wls-library-catalogue";
import * as library from "@shared/wls-binary-library";
import * as host from "@shared/wls-binary-hash-host";
import { compileLibraryProgram } from "@shared/wls-library-compiler";

const manifest = readFileSync("scripts/fixtures/wls-binary-package.json", "utf8");
const digest = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
afterEach(() => vi.restoreAllMocks());

describe("separate source-locked bounded binary dependency", () => {
  it("resolves only the distinct local release and compiles its exact canonical source", async () => {
    expect(resolveCollectionPackage(manifest)).toMatchObject({
      dependencies: [BINARY_LIBRARY_RELEASE], programs: ["binary.sha256"], executionProfile: "WLS-BINARY/1",
    });
    expect(LIBRARY_PROGRAM_IDS).not.toContain("binary.sha256");
    const source = library.getBinaryProgramSource("binary.sha256");
    expect(source).toBe(readFileSync("shared/wls-binary-library/0.1.0/sha256.wls", "utf8"));
    expect(compileLibraryProgram(source).map(i => i.op)).toEqual(["SHA256", "RETURN"]);
    const lock = await createCollectionPackageLock(manifest);
    expect(JSON.parse(readFileSync("scripts/fixtures/wls-binary-package.lock.json", "utf8"))).toEqual(lock);
    expect(lock.manifestSha256).toBe(digest(manifest));
    expect(lock.programs).toEqual([{ id: "binary.sha256", sha256: digest(source) }]);
    expect(await createCollectionPackageLock(manifest)).toEqual(lock);
    expect(await verifyCollectionPackageLock(manifest, JSON.stringify(lock))).toMatchObject({ verified: true });
    expect(await getLockedCollectionPackageSources(manifest, JSON.stringify(lock))).toEqual([{ id: "binary.sha256", source }]);
  });

  it.each([0, 3, 55, 56, 64, 65535, 65536, 65537, BINARY_LIMITS.memoryBytes - 128])(
    "executes %i bytes through the locked consumer, with independent SHA-256 and unchanged caller bytes", async size => {
      const buffer = Uint8Array.from({ length: size + 8 }, (_, i) => i % 251);
      const input = buffer.subarray(4, 4 + size), before = buffer.slice();
      const lock = JSON.stringify(await createCollectionPackageLock(manifest));
      const result = await executeLockedCollectionPackageProgram(manifest, lock, "binary.sha256", { input });
      expect(result).toEqual({ value: digest(input), trace: ["SHA256", "RETURN"], hashedBytes: size });
      expect(buffer).toEqual(before);
      expect(executeCollectionPackageProgram(manifest, "binary.sha256", { input }).value).toBe(result.value);
    },
    20_000,
  );

  it.each([
    { executionProfile: "WLS-BINARY/2" }, { executionProfile: "WLS-MAP/1" },
    { dependencies: { "@wls/binary-hashing": "^0.1.0" } },
    { dependencies: { "@wls/binary-hashing": "0.2.0" } },
    { dependencies: { "@wls/binary-hashing": "0.1.0", "wls.collections": "0.1.0" } },
    { dependencies: { "wls.collections": "0.1.0" } },
    { programs: ["string.contains"] }, { programs: ["binary.sha256", "binary.sha256"] },
    { programs: [] }, { programs: ["../binary.sha256"] }, { programs: ["toString"] },
  ])("rejects incompatible manifests without executing host hashing: %j", change => {
    const spy = vi.spyOn(host.BoundedSha256.prototype, "finish");
    expect(() => resolveCollectionPackage(JSON.stringify({ ...JSON.parse(manifest), ...change }))).toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects changed manifest/source and forged locks before executing anything", async () => {
    const lock = await createCollectionPackageLock(manifest);
    const spy = vi.spyOn(host.BoundedSha256.prototype, "finish");
    await expect(executeLockedCollectionPackageProgram(manifest + "\n", JSON.stringify(lock), "binary.sha256", { input: new Uint8Array() })).rejects.toThrow("integrity mismatch");
    for (const replacement of [
      { ...lock, programs: [{ id: "binary.sha256", sha256: "0".repeat(64) }] },
      { ...lock, dependencies: [{ ...BINARY_LIBRARY_RELEASE, version: "0.2.0" }] },
      { ...lock, package: { ...lock.package, executionProfile: "WLS-BINARY/2" } },
      { ...lock, programs: [{ id: "string.contains", sha256: lock.programs[0].sha256 }] },
    ]) {
      await expect(executeLockedCollectionPackageProgram(manifest, JSON.stringify(replacement), "binary.sha256", { input: new Uint8Array() })).rejects.toThrow("integrity mismatch");
    }
    const source = library.getBinaryProgramSource("binary.sha256");
    vi.spyOn(library, "getBinaryProgramSource").mockReturnValue(source + "// changed\n");
    await expect(executeLockedCollectionPackageProgram(manifest, JSON.stringify(lock), "binary.sha256", {})).rejects.toThrow("integrity mismatch");
    expect(spy).not.toHaveBeenCalled();
  });

  it("executes the verified source snapshot rather than reloading after asynchronous hashing", async () => {
    const lock = JSON.stringify(await createCollectionPackageLock(manifest));
    const original = library.getBinaryProgramSource("binary.sha256");
    const spy = vi.spyOn(library, "getBinaryProgramSource").mockReturnValue(original);
    const pending = executeLockedCollectionPackageProgram(manifest, lock, "binary.sha256", { input: new Uint8Array([97, 98, 99]) });
    spy.mockReturnValue('WLS-BINARY/1\nBYTES_LEN ["n","input"]\nRETURN ["n"]\n');
    expect((await pending).value).toBe(digest("abc"));
  });

  it("keeps declaration, byte-only and memory restrictions on the locked path", async () => {
    const lock = JSON.stringify(await createCollectionPackageLock(manifest));
    await expect(getLockedCollectionPackageProgramSource(manifest, lock, "string.contains")).rejects.toThrow("not declared");
    for (const input of ["abc", [97, 98, 99], new Uint8Array(BINARY_LIMITS.memoryBytes - 127)]) {
      await expect(executeLockedCollectionPackageProgram(manifest, lock, "binary.sha256", { input })).rejects.toThrow();
    }
  });
  it("rejects a replacement /2 source under the retained /1 release", () => {
    vi.spyOn(library, "getBinaryProgramSource").mockReturnValue('WLS-BINARY/2\nRETURN ["input"]\n');
    expect(() => resolveCollectionPackage(manifest)).toThrow("execution profile mismatch");
  });
});
