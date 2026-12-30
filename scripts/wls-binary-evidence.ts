import assert from "node:assert/strict";

/** Independent runner-side inventory: a count alone cannot prove size coverage. */
export function assertBinaryVectorInventory(vectors: unknown, streaming: boolean): void {
  assert.ok(Array.isArray(vectors), "Binary vectors must be an array");
  const expected = streaming
    ? [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 2097169, 8388673]
    : [0, 1, 55, 56, 63, 64, 65, 256, 65535, 65536, 65537, 1048576];
  assert.deepEqual(vectors.map(value => value?.size), expected,
    "Binary vector sizes must match the complete ordered inventory");
}
