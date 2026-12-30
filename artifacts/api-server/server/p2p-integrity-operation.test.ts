import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FileAccumulator } from "../../nexusos/src/lib/p2p-file-transfer";
import { advertiseMerkle, supportsMerkle, IncrementalFileMerkle, merkleProof, validateMerkleReceipt } from "@shared/p2p-integrity";
import { buildExperimentalMerkle, verifyExperimentalChunk, MERKLE_CHUNK_BYTES, MERKLE_MAX_BYTES } from "@shared/experimental-file-merkle";
import { P2P_WLS_MANIFEST, P2P_WLS_LOCK } from "@shared/p2p-wls-release";
import { createLockedStreamingPackageExecution } from "@shared/wls-package-lock";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function oracle(bytes: Uint8Array) {
  let level = Array.from({ length: Math.max(1, Math.ceil(bytes.length / MERKLE_CHUNK_BYTES)) }, (_, i) =>
    createHash("sha256").update(Buffer.from([0])).update(bytes.subarray(i * MERKLE_CHUNK_BYTES, (i + 1) * MERKLE_CHUNK_BYTES)).digest());
  while (level.length > 1) {
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(createHash("sha256").update(Buffer.from([1]))
      .update(level[i]).update(level[i + 1] ?? level[i]).digest());
    level = next;
  }
  return level[0].toString("hex");
}
describe("operational compatible file integrity", () => {
  it.each([0, 1, 16383, 16384, 65535, 65536, 65537, 196609, MERKLE_MAX_BYTES])(
    "one-pass leaves and selective proofs match independent SHA-256 at %i bytes", size => {
      const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
      const job = new IncrementalFileMerkle(size);
      for (let i = 0; i < size; i += 16384) job.update(bytes.subarray(i, i + 16384));
      const receipt = job.finish();
      expect(receipt.root).toBe(oracle(bytes));
      expect(receipt.root).toBe(buildExperimentalMerkle(bytes).root);
      for (let i = 0; i < receipt.leaves.length; i++) {
        const chunk = bytes.subarray(i * MERKLE_CHUNK_BYTES, (i + 1) * MERKLE_CHUNK_BYTES);
        expect(verifyExperimentalChunk(chunk, i, size, merkleProof(receipt, size, i), receipt.root)).toBe(true);
        if (chunk.length) {
          const changed = chunk.slice(); changed[0] ^= 1;
          expect(verifyExperimentalChunk(changed, i, size, merkleProof(receipt, size, i), receipt.root)).toBe(false);
        }
      }
      expect(() => job.update(new Uint8Array())).toThrow("closed");
      expect(() => job.finish()).toThrow();
    });
  it("owns received bytes and validates negotiated leaves before releasing the Blob", async () => {
    const bytes = new Uint8Array(65537).fill(17);
    const merkle = new IncrementalFileMerkle(bytes.length); merkle.update(bytes.subarray(0, 65536)); merkle.update(bytes.subarray(65536));
    const receiver = new FileAccumulator({ name: "private", size: bytes.length, type: "" });
    receiver.enableMerkle();
    for (let i = 0; i < bytes.length; i += 16384) {
      const chunk = bytes.slice(i, i + 16384);
      receiver.append(chunk.buffer); chunk.fill(0);
    }
    const receipt = merkle.finish();
    const blob = receiver.finish(sha(bytes), receipt);
    expect(sha(new Uint8Array(await blob.arrayBuffer()))).toBe(sha(bytes));
    expect(receiver.receipt).toEqual(receipt);
    receiver.clear(); expect(receiver.receipt).toBeUndefined();
  });
  it("rejects missing, forged, oversized and unnegotiated roots without releasing data", () => {
    const receipt = buildExperimentalMerkle(new Uint8Array()).root;
    const base = { profile: "WNSP-MERKLE/1", root: receipt, leaves: [receipt] };
    expect(validateMerkleReceipt(base, 0).root).toBe(receipt);
    for (const value of [null, {}, { ...base, extra: true }, { ...base, root: "0".repeat(64) },
      { ...base, leaves: [] }, { ...base, leaves: ["bad"] }, { ...base, leaves: Array(129).fill(receipt) }]) {
      expect(() => validateMerkleReceipt(value, 0)).toThrow();
    }
    for (const value of [undefined, { ...base, root: "0".repeat(64) }]) {
      const receiver = new FileAccumulator({ name: "", size: 0, type: "" }); receiver.enableMerkle();
      expect(() => receiver.finish(sha(new Uint8Array()), value)).toThrow(); receiver.clear();
    }
    const legacy = new FileAccumulator({ name: "", size: 0, type: "" });
    expect(() => legacy.finish(sha(new Uint8Array()), base)).toThrow("Unnegotiated");
  });
  it("fails closed on invalid bounds, truncated input, or payload after finish", () => {
    const receiver = new FileAccumulator({ name: "", size: 1, type: "" });
    const spoofed = new ArrayBuffer(2); Object.defineProperty(spoofed, "byteLength", { value: 1 });
    expect(() => receiver.append(spoofed)).toThrow("chunk limit");
    receiver.clear();
    for (const size of [-1, 0.5, NaN, MERKLE_MAX_BYTES + 1]) expect(() => new IncrementalFileMerkle(size)).toThrow();
    const short = new IncrementalFileMerkle(1);
    expect(() => short.finish()).toThrow();
    expect(() => short.update(new Uint8Array([1]))).toThrow();
    const oversized = new IncrementalFileMerkle(1);
    expect(() => oversized.update(new Uint8Array(2))).toThrow();
    expect(() => oversized.finish()).toThrow();
    expect(() => merkleProof({ profile: "WNSP-MERKLE/1", root: "", leaves: [] }, 0, -1)).toThrow();
  });
  it("negotiates only an exact standalone SDP attribute and preserves old SDP fields", () => {
    const old = "v=0\r\na=fingerprint:sha-256 TEST\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
    const upgraded = advertiseMerkle(old)!;
    expect(supportsMerkle(old)).toBe(false);
    expect(supportsMerkle(upgraded)).toBe(true);
    expect(advertiseMerkle(upgraded)).toBe(upgraded);
    expect(upgraded).toContain("a=fingerprint:sha-256 TEST\r\n");
    expect(upgraded).toContain("m=application 9 UDP/DTLS/SCTP webrtc-datachannel");
    expect(supportsMerkle(upgraded.replace("merkle-sha256-v1", "merkle-sha256-v1-extra"))).toBe(false);
    expect(supportsMerkle(undefined)).toBe(false);
  });
  it("executes the application's independently pinned WLS release rather than regenerating its lock", async () => {
    expect(JSON.parse(P2P_WLS_LOCK).manifestSha256).toBe(sha(new TextEncoder().encode(P2P_WLS_MANIFEST)));
    const job = await createLockedStreamingPackageExecution(P2P_WLS_MANIFEST, P2P_WLS_LOCK, "stream.sha256", { input: 3 });
    await job.write("input", new TextEncoder().encode("abc")); await job.end("input");
    const result = job.finish();
    expect(result.value).toBe(sha(new TextEncoder().encode("abc")));
    expect(result.trace.map(op => op.op)).toEqual(["SHA256_STREAM", "RETURN"]);
    expect(job.status).toMatchObject({ ownedBytes: 0, activeHash: false, hashedBytes: 3 });
    await expect(createLockedStreamingPackageExecution(P2P_WLS_MANIFEST + " ", P2P_WLS_LOCK, "stream.sha256", { input: 3 })).rejects.toThrow();
  });
});
