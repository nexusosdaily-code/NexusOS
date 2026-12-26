import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Independent gate oracle: exact order and sizes, not merely a PASS string/count.
export function verifyLockedStreamingEvidence(result) {
  assert.equal(result.status, "PASS");
  assert.equal(result.profile, "WLS-BINARY-STREAM/1");
  assert.equal(result.verified, true);
  assert.equal(result.rejections, 10);
  assert.equal(result.cancellations, 3);
  const abc = createHash("sha256").update("abc").digest("hex");
  assert.equal(result.recoverySha256, abc);
  assert.equal(result.snapshotSha256, abc);
  assert.deepEqual(result.vectors.map(vector => vector.size),
    [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577]);
  for (const { size, digest, hashedBytes, declaredBytes, chunks, peakOwnedBytes } of result.vectors) {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = i % 251;
    assert.equal(digest, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(hashedBytes, size);
    assert.equal(declaredBytes, size);
    assert.equal(chunks, Math.ceil(size / 65536));
    assert.equal(peakOwnedBytes, Math.min(size, 65536));
  }
}
export function verifyLockedBinaryReport(report) {
  assert.equal(report.status, "PASS", "Locked binary audit did not complete");
  assert.deepEqual(report.results.map(result => result.engine), ["chromium", "firefox", "webkit"]);
  for (const result of report.results) {
    assert.equal(result.status, "PASS");
    assert.equal(result.profile, "WLS-BINARY/1");
    assert.equal(result.verified, true);
    assert.equal(result.rejections, 6);
    verifyLockedStreamingEvidence(result.streaming);
    assert.deepEqual(result.vectors.map(vector => vector.size),
      [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448]);
    for (const { size, digest } of result.vectors) {
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i++) bytes[i] = i % 251;
      assert.equal(digest, createHash("sha256").update(bytes).digest("hex"));
    }
  }
}
