import { createLockedStreamingPackageExecution, verifyCollectionPackageLock,
  executeLockedCollectionPackageProgram } from "../../shared/wls-package-lock";

// Independently pinned fixture, never regenerated as a verification fallback.
const manifest = `{
  "profile": "WLS-PACKAGE/1",
  "name": "example.streaming-consumer",
  "version": "0.1.0",
  "executionProfile": "WLS-BINARY-STREAM/1",
  "dependencies": {
    "@wls/streaming-hashing": "0.1.0"
  },
  "programs": ["stream.sha256"]
}
`;
const lock = {
  profile: "WLS-LOCK/1",
  manifestSha256: "3f0b9dec30ed32aae282bc657cc8d53906b84214514602e85136e9c151c964ce",
  package: { name: "example.streaming-consumer", version: "0.1.0", executionProfile: "WLS-BINARY-STREAM/1" },
  dependencies: [{ name: "@wls/streaming-hashing", version: "0.1.0", executionProfile: "WLS-BINARY-STREAM/1" }],
  programs: [{ id: "stream.sha256", sha256: "3c23dd2577286d76b05aa78ec7ac6144ac15945f7e04a62b35edd699c224a6d0" }],
};
const locked = JSON.stringify(lock);
const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
function assert(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function rejects(action: () => unknown) {
  try { await action(); } catch { return; }
  throw Error("Expected streaming-package rejection");
}
const open = (size: number, signal?: AbortSignal) => createLockedStreamingPackageExecution(
  manifest, locked, "stream.sha256", { input: size }, { signal },
);
function disposed(job: Awaited<ReturnType<typeof open>>) {
  assert(job.status.ownedBytes === 0 && !job.status.activeHash, "Streaming cleanup");
}
export async function auditLockedStreamingPackage() {
  assert((await verifyCollectionPackageLock(manifest, locked)).verified, "Pinned streaming verification");
  const vectors = [];
  for (const size of [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577]) {
    const input = Uint8Array.from({ length: size }, (_, i) => i % 251);
    const job = await open(size);
    try {
      for (let offset = 0; offset < size; offset += 65536) await job.write("input", input.subarray(offset, offset + 65536));
      job.end("input");
      const result = job.finish();
      assert(JSON.stringify(result.trace.map(item => item.op)) === '["SHA256_STREAM","RETURN"]', "Real streaming trace");
      assert(input.every((byte, i) => byte === i % 251), "Caller input preserved");
      assert(job.status.state === "completed", "Completed streaming job");
      disposed(job);
      vectors.push({ size, digest: result.value, hashedBytes: result.hashedBytes,
        declaredBytes: result.declaredBytes, chunks: job.status.chunks, peakOwnedBytes: job.status.peakOwnedBytes });
    } finally { job.cancel(); }
  }
  let rejections = 0;
  const reject = async (action: () => unknown) => { await rejects(action); rejections++; };
  await reject(() => verifyCollectionPackageLock(manifest + " ", locked));
  await reject(() => verifyCollectionPackageLock(manifest, JSON.stringify({
    ...lock, programs: [{ id: "stream.sha256", sha256: "0".repeat(64) }],
  })));
  await reject(() => verifyCollectionPackageLock(manifest, JSON.stringify({
    ...lock, dependencies: [{ ...lock.dependencies[0], version: "0.2.0" }],
  })));
  await reject(() => createLockedStreamingPackageExecution(manifest, locked, "binary.sha256", { input: 0 }));
  await reject(() => createLockedStreamingPackageExecution(manifest, locked, "stream.sha256", { wrong: 0 }));
  await reject(() => createLockedStreamingPackageExecution(manifest, locked, "stream.sha256", { input: 268435457 }));
  await reject(() => executeLockedCollectionPackageProgram(manifest, locked, "stream.sha256", {}));
  await reject(() => verifyCollectionPackageLock(manifest.replace('"@wls/streaming-hashing": "0.1.0"',
    '"@wls/streaming-hashing": "0.2.0"'), locked));
  const incomplete = await open(1);
  try { await reject(() => incomplete.end("input")); disposed(incomplete); } finally { incomplete.cancel(); }
  const oversized = await open(65537);
  try { await reject(() => oversized.write("input", new Uint8Array(65537))); disposed(oversized); } finally { oversized.cancel(); }
  let cancellations = 0;
  const pre = new AbortController(); pre.abort(new Error("pre-aborted"));
  await rejects(() => open(3, pre.signal)); cancellations++;
  const pendingController = new AbortController();
  const pendingJob = await open(3, pendingController.signal);
  const independent = await open(3);
  const timer = setTimeout(() => pendingController.abort(new Error("timer cancellation")), 0);
  let recoverySha256: string;
  try {
    await rejects(() => pendingJob.write("input", new Uint8Array([97, 98, 99])));
    disposed(pendingJob); cancellations++;
    await independent.write("input", new Uint8Array([97, 98, 99]));
    independent.end("input"); recoverySha256 = independent.finish().value;
    assert(recoverySha256 === abc, "Independent locked-job recovery"); disposed(independent);
  } finally { clearTimeout(timer); pendingJob.cancel(); independent.cancel(); }
  const controller = new AbortController(), afterChunk = await open(4, controller.signal);
  try {
    await afterChunk.write("input", new Uint8Array([97, 98, 99]));
    controller.abort(new Error("after first chunk"));
    await rejects(() => afterChunk.write("input", new Uint8Array([100])));
    disposed(afterChunk); cancellations++;
  } finally { afterChunk.cancel(); }
  const counts = { input: 3 };
  const pending = createLockedStreamingPackageExecution(manifest, locked, "stream.sha256", counts);
  counts.input = 0;
  const snapshot = await pending;
  let snapshotSha256: string;
  try {
    const bytes = new Uint8Array([97, 98, 99]);
    const write = snapshot.write("input", bytes); bytes.fill(0); await write;
    snapshot.end("input"); snapshotSha256 = snapshot.finish().value;
    assert(snapshotSha256 === abc, "Declaration and pending-chunk snapshots"); disposed(snapshot);
  } finally { snapshot.cancel(); }
  return { status: "PASS", profile: "WLS-BINARY-STREAM/1", verified: true, vectors,
    rejections, cancellations, recoverySha256, snapshotSha256 };
}
