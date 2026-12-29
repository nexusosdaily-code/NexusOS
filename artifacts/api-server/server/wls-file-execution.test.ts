import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { executeWlsFile, WLS_FILE_SOURCE } from "@shared/wls-file-execution";
import { validateExplorerBlock, validateExplorerReceiptBlock } from "../../nexusos/src/lib/explorer-read";

const selection = { id: randomUUID(), recipient: "wnsp://Ψ(1,2,H)/recipient", name: "sample.bin", size: 4, digest: "a".repeat(64) };
describe("application WLS file execution", () => {
  it("executes actual instructions and stages exactly one bound request", () => {
    const result = executeWlsFile(WLS_FILE_SOURCE, selection);
    expect(result.code.length).toBeGreaterThan(0);
    expect(result.cycles).toBeGreaterThan(0);
    expect(result.capability).toBe("files.request_transfer/1");
  });
  it.each(["emit 1", WLS_FILE_SOURCE + "\nsend()", WLS_FILE_SOURCE + "\nunknown()",
    'files.request_transfer(operation, "wrong", fileDigest, fileSize)', "EXEC arbitrary()"])("rejects invalid capability execution: %s", source => {
    expect(() => executeWlsFile(source, selection)).toThrow();
  });
  it("never treats a WLS file record as a monetary receipt", () => {
    const block = { id: randomUUID(), blockNumber: 1, recordedAt: new Date().toISOString(),
      kind: "wls_file", version: 1, hash: "a".repeat(64), previousHash: "0".repeat(64),
      receiptId: randomUUID(), commitment: "b".repeat(64), transactionCount: 1, integrity: "public_linkage_checked" };
    expect(validateExplorerBlock(block).kind).toBe("wls_file");
    expect(() => validateExplorerReceiptBlock(block)).toThrow();
    expect(() => validateExplorerBlock({ ...block, integrity: "legacy_unverified" })).toThrow();
  });
});
