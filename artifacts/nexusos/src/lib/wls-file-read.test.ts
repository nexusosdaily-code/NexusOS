import { it, expect } from "vitest";
import { readWlsFileBlocks, readWlsFileOperations } from "./wls-file-read";
import { WLS_FILE_SOURCE } from "@shared/wls-file-execution";

const id = "12345678-1234-4234-8234-123456789abc";
const row = { id, recipient: "wnsp://Ψ(1,2,H)/test", name: "file.bin", size: 4, digest: "a".repeat(64),
  senderId: "sender", recipientId: "receiver", source: WLS_FILE_SOURCE, programHash: "b".repeat(64),
  profile: "WLS-CORE/1", cycles: 12, state: "requested", acceptedAt: null, verifiedAt: null,
  acknowledgedAt: null, receiptId: null, block: null };
it("accepts only complete owner-bound file operations", () => {
  expect(readWlsFileOperations([row], "receiver")).toHaveLength(1);
  expect(() => readWlsFileOperations([row], "other")).toThrow();
  expect(() => readWlsFileOperations([row, row], "receiver")).toThrow();
  expect(() => readWlsFileOperations([{ ...row, state: "included" }], "receiver")).toThrow();
});
it("rejects missing and contradictory evidence instead of treating it as completion", () => {
  for (const changed of [{ cycles: undefined }, { acceptedAt: "invalid-date" }, { state: "acknowledged" },
    { state: "receipted" }, { receiptId: id }, { block: {} }, { profile: "unlimited" }, { secret: "unwanted" }])
    expect(() => readWlsFileOperations([{ ...row, ...changed }], "receiver")).toThrow();
});
it("never accepts a sender's receiver-only acknowledgement token", () => {
  const verified = { ...row, state: "verified", acceptedAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(), ackToken: "c".repeat(64) };
  expect(readWlsFileOperations([verified], "receiver")).toHaveLength(1);
  expect(() => readWlsFileOperations([verified], "sender")).toThrow();
});
it("validates the public projection without allowing added private source fields", () => {
  const block = { id, number: 0, receiptId: id, hash: "a".repeat(64), previousHash: "0".repeat(64),
    commitment: "b".repeat(64), integrity: "linkage_checked" };
  expect(readWlsFileBlocks([block])).toHaveLength(1);
  expect(() => readWlsFileBlocks([{ ...block, fileDigest: "private" }])).toThrow();
  expect(() => readWlsFileBlocks([{ ...block, integrity: "confirmed" }])).toThrow();
});
