import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { WLS_FILE_BLOCK_INSERT, WLS_FILE_RECORD_PREFIX, wlsFileDigest } from "./wls-file-block-append";
import { assertMonetarySqlAllowed, nonFinancialFileBlockAppend, MonetaryVerificationRequired } from "./monetary-policy";

function values() {
  const record = { version: 1, number: 0, receiptId: randomUUID(), previousHash: "0".repeat(64), commitment: "a".repeat(64) };
  return [randomUUID(), 0, WLS_FILE_RECORD_PREFIX + JSON.stringify({ ...record,
    hash: wlsFileDigest({ domain: WLS_FILE_RECORD_PREFIX, ...record }) }), null, JSON.stringify([record.receiptId])];
}
it("does not permit any file block append outside its code-owned scope", () => {
  expect(() => assertMonetarySqlAllowed(WLS_FILE_BLOCK_INSERT, values())).toThrow(MonetaryVerificationRequired);
});
it("permits exactly one bound zero-value append without granting wallet, stake or other block writes", async () => {
  const params = values();
  await nonFinancialFileBlockAppend(WLS_FILE_BLOCK_INSERT, params, async () => {
    for (const sql of ["UPDATE wallets SET balance=100", "UPDATE sats_stakes SET status='claimed'",
      "DELETE FROM blockchain_blocks", WLS_FILE_BLOCK_INSERT.replace("0,NULL,1", "100,NULL,1")])
      expect(() => assertMonetarySqlAllowed(sql, params)).toThrow(MonetaryVerificationRequired);
    expect(() => assertMonetarySqlAllowed(WLS_FILE_BLOCK_INSERT, [...params.slice(0, 1), 99, ...params.slice(2)])).toThrow();
    expect(() => assertMonetarySqlAllowed(WLS_FILE_BLOCK_INSERT, params)).not.toThrow();
    expect(() => assertMonetarySqlAllowed(WLS_FILE_BLOCK_INSERT, params)).toThrow();
  });
});
it("rejects malformed payloads, changed SQL and mismatching receipt lists before opening a scope", async () => {
  const params = values();
  for (const changed of [[...params.slice(0, 4), "[]"], [params[0], params[1], "legacy", null, params[4]], [...params, 100]]) {
    await expect(nonFinancialFileBlockAppend(WLS_FILE_BLOCK_INSERT, changed, async () => undefined)).rejects.toThrow();
  }
  await expect(nonFinancialFileBlockAppend(WLS_FILE_BLOCK_INSERT + "; UPDATE wallets SET balance=9", params, async () => undefined)).rejects.toThrow();
});
it("expires permission and keeps detached or reused callbacks unprivileged", async () => {
  const params = values(); let late = () => {};
  await nonFinancialFileBlockAppend(WLS_FILE_BLOCK_INSERT, params, async () => {
    late = () => assertMonetarySqlAllowed(WLS_FILE_BLOCK_INSERT, params);
  });
  expect(late).toThrow(MonetaryVerificationRequired);
});
