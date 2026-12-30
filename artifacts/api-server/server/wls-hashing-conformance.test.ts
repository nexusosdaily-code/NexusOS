import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BoundedSha256, HASH_CHUNK_BYTES } from "@shared/wls-binary-hash-host";
import { executeLibraryProgram, executeLibraryProgramAsync } from "@shared/wls-execution";

// Published SHA-256 examples (FIPS 180-4 / RFC 6234), not generated expectations.
const vectors = [
  { name: "empty", text: "", expected: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
  { name: "abc", text: "abc", expected: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
  { name: "multi-block padding", text: "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    expected: "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1" },
  { name: "million a", text: "a".repeat(1_000_000),
    expected: "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0" },
];
const source = (version: 1 | 2) =>
  `WLS-BINARY/${version}\nSHA256 ["digest","input"]\nRETURN ["digest"]`;
const reference = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function incremental(bytes: Uint8Array, pattern: readonly number[]) {
  const hash = new BoundedSha256(bytes.byteLength);
  let offset = 0, index = 0;
  try {
    while (offset < bytes.byteLength) {
      const end = Math.min(offset + pattern[index++ % pattern.length], bytes.byteLength);
      hash.update(bytes.subarray(offset, end));
      offset = end;
    }
    return hash.finish();
  } finally { hash.destroy(); }
}

describe("independent retained-profile and incremental SHA-256 conformance", () => {
  it.each(vectors)("$name agrees with published vectors, Node and both WLS profiles", async vector => {
    const bytes = new TextEncoder().encode(vector.text);
    expect(reference(bytes)).toBe(vector.expected);
    for (const pattern of [[HASH_CHUNK_BYTES], [17, 63, 1025, 17001, 65535]]) {
      expect(incremental(bytes, pattern)).toBe(vector.expected);
    }
    for (const version of [1, 2] as const) {
      expect(executeLibraryProgram(source(version), { input: bytes }).value).toBe(vector.expected);
    }
    expect((await executeLibraryProgramAsync(source(2), { input: bytes })).value).toBe(vector.expected);
  });

  it.each([1, 55, 56, 63, 64, 65, 127, 128, 129, 65535, 65536, 65537, 200003])(
    "preserves %i arbitrary bytes independently of chunk partition and source offset", size => {
      const storage = new Uint8Array(size + 14).fill(0x80);
      const input = storage.subarray(7, size + 7);
      for (let i = 0; i < size; i++) input[i] = (i * 131 + (i >>> 8)) & 255;
      const before = storage.slice(), expected = reference(input);
      for (const pattern of [[HASH_CHUNK_BYTES], [1, 7, 64, 17001, 65535]]) {
        expect(incremental(input, pattern)).toBe(expected);
      }
      for (const version of [1, 2] as const) {
        expect(executeLibraryProgram(source(version), { input }).value).toBe(expected);
      }
      expect(storage).toEqual(before);
    },
  );

  it("does not turn binary integrity hashing into implicit text normalization", () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    const composed = encode("\u00e9"), decomposed = encode("e\u0301");
    const emoji = encode("A\u{1f30a}\0Z");
    expect(incremental(emoji, [2, 1])).toBe(reference(emoji));
    expect(reference(composed)).not.toBe(reference(decomposed));
    for (const version of [1, 2] as const) {
      expect(executeLibraryProgram(source(version), { input: composed }).value).toBe(reference(composed));
      expect(executeLibraryProgram(source(version), { input: decomposed }).value).toBe(reference(decomposed));
    }
  });

  it("detects changes in order or bytes but does not authenticate their sender", () => {
    const first = new Uint8Array([0, 1, 2, 3]), second = new Uint8Array([255, 128, 17, 0]);
    const correct = new Uint8Array([...first, ...second]);
    const reversed = new Uint8Array([...second, ...first]);
    const altered = correct.slice(); altered[3] ^= 1;
    const expected = reference(correct);
    expect(incremental(correct, [4])).toBe(expected);
    expect(incremental(reversed, [4])).not.toBe(expected);
    expect(incremental(altered, [4])).not.toBe(expected);
    // Recomputed data has its own valid hash: only a separately trusted digest
    // can make this an integrity check. This is not an authentication protocol.
    expect(incremental(altered, [4])).toBe(reference(altered));
  });

  it("rejects incomplete and excess streaming input, closes failed state and recovers", () => {
    for (const operation of ["truncated", "overflow"] as const) {
      const hash = new BoundedSha256(4);
      try {
        if (operation === "truncated") {
          hash.update(new Uint8Array([1, 2, 3]));
          expect(() => hash.finish()).toThrow();
        } else expect(() => hash.update(new Uint8Array(5))).toThrow();
        expect(() => hash.update(new Uint8Array(1))).toThrow();
        expect(() => hash.finish()).toThrow();
      } finally { hash.destroy(); }
    }
    expect(incremental(new Uint8Array(), [1])).toBe(vectors[0].expected);
  });
});
