import { createCollectionPackageLock, verifyCollectionPackageLock, executeLockedCollectionPackageProgram } from "../../shared/wls-package-lock";
import { auditLockedStreamingPackage } from "./wls-locked-streaming-browser";

// Fixed independently reviewed manifest/lock; verification never regenerates a failed lock.
const manifest = `{
  "profile": "WLS-PACKAGE/1",
  "name": "example.binary-consumer",
  "version": "0.1.0",
  "executionProfile": "WLS-BINARY/1",
  "dependencies": {
    "@wls/binary-hashing": "0.1.0"
  },
  "programs": ["binary.sha256"]
}
`;
const lock = {
  profile: "WLS-LOCK/1",
  manifestSha256: "caad8987a08a3798555bc1daf15ab516ba4f5cae30fe8b7a04bbd4a6306908c4",
  package: { name: "example.binary-consumer", version: "0.1.0", executionProfile: "WLS-BINARY/1" },
  dependencies: [{ name: "@wls/binary-hashing", version: "0.1.0", executionProfile: "WLS-BINARY/1" }],
  programs: [{ id: "binary.sha256", sha256: "4707ac2dd4042c9a87c5c4f328d7b256168b545f1df855a102f9a91b32933088" }],
};
const locked = JSON.stringify(lock);
function assert(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function rejects(action: () => unknown) {
  try { await action(); } catch { return; }
  throw Error("Expected locked-package rejection");
}
async function probe() {
  assert(JSON.stringify(await createCollectionPackageLock(manifest)) === locked, "Pinned lock equality");
  const verification = await verifyCollectionPackageLock(manifest, locked);
  assert(verification.verified === true, "Actual lock verification");
  const vectors = [];
  for (const size of [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448]) {
    const backing = new Uint8Array(size + 7);
    const input = backing.subarray(3, size + 3);
    for (let i = 0; i < size; i++) input[i] = i % 251;
    const result = await executeLockedCollectionPackageProgram(manifest, locked, "binary.sha256", { input });
    assert(JSON.stringify(result.trace) === '["SHA256","RETURN"]', "Actual compiled binary source trace");
    assert(input.every((byte, i) => byte === i % 251), "Caller bytes preserved");
    vectors.push({ size, digest: result.value });
  }
  await rejects(() => verifyCollectionPackageLock(manifest + " ", locked));
  await rejects(() => verifyCollectionPackageLock(manifest, JSON.stringify({
    ...lock, programs: [{ id: "binary.sha256", sha256: "0".repeat(64) }],
  })));
  await rejects(() => createCollectionPackageLock(manifest.replace('"0.1.0"\n  }', '"0.2.0"\n  }')));
  await rejects(() => executeLockedCollectionPackageProgram(manifest, locked, "map.get", {}));
  await rejects(() => executeLockedCollectionPackageProgram(manifest, locked, "binary.sha256", { input: "abc" }));
  await rejects(() => executeLockedCollectionPackageProgram(manifest, locked, "binary.sha256", { input: new Uint8Array(1048577) }));
  const recovery = await executeLockedCollectionPackageProgram(manifest, locked, "binary.sha256", {
    input: new TextEncoder().encode("abc"),
  });
  assert(recovery.value === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "Recovery after rejected calls");
  const streaming = await auditLockedStreamingPackage();
  return { status: "PASS", profile: "WLS-BINARY/1", vectors, rejections: 6, verified: true, streaming };
}
Object.assign(window, { lockedBinaryResult: probe().catch(error => ({ status: "FAIL", error: String(error) })) });
