import { describe, it, expect } from "vitest";
import { explorerPage, publicBlock } from "./explorer";
import { monetaryDigest, reviewMonetarySegment } from "./monetary-verification";

const id = "00000000-0000-4000-8000-000000000001";
function fixture() {
  const unsigned = { version: 1, blockNumber: 5, receiptId: id, commitment: "a".repeat(64), previousHash: "0".repeat(64) };
  return { id, block_number: 5, monetary: true, mined_at: new Date("2026-11-18T00:00:00Z"),
    content: "NEXUS_MONETARY_V1:" + JSON.stringify({ ...unsigned, hash: monetaryDigest(unsigned) }),
    tx_count: 1, nxt_reward: "0.00000000", transactions: [id], nonce: "PRIVATE", amount: "PRIVATE" };
}
describe("explorer read contracts", () => {
  it("has bounded positive pagination", () => {
    expect(explorerPage({})).toEqual({ limit: 25, offset: 0 });
    expect(explorerPage({ limit: "100", offset: "100000" })).toEqual({ limit: 100, offset: 100000 });
  });
  it.each(["-1", "0", "101", "1x", "1.2", "Infinity", ["25"], {}, "00025"])("rejects page limit %j", limit => {
    expect(() => explorerPage({ limit })).toThrow();
  });
  it.each(["-1", "100001", "10 OR 1=1", ["1"]])("rejects unsafe offset %j", offset => {
    expect(() => explorerPage({ offset })).toThrow();
  });
  it("projects blinded envelope evidence without private data or monetary clearance", () => {
    const row = fixture();
    const data = publicBlock(row, reviewMonetarySegment([row]));
    expect(data).toMatchObject({ blockNumber: 5, version:1, transactionCount: 1, integrity: "public_linkage_checked", receiptId: id });
    expect(JSON.stringify(data)).not.toContain("PRIVATE");
    expect(data).not.toHaveProperty("content");
    expect(data).not.toHaveProperty("nonce");
    expect(data).not.toHaveProperty("settlement");
  });
  it("never promotes a legacy label or unchecked envelope", () => {
    const row = fixture();
    expect(publicBlock(row).integrity).toBe("reconciliation_required");
    expect(publicBlock({ ...row, monetary: false, content: "PRIVATE legacy content" })).toMatchObject({
      integrity: "legacy_unverified", hash: null, receiptId: null, transactionCount: null,
    });
  });
  it.each([null, "", "NEXUS_MONETARY_V1:null", "NEXUS_MONETARY_V1:{", "NEXUS_MONETARY_V1:[]"])("redacts malformed body %j", content => {
    expect(publicBlock({ ...fixture(), content })).toMatchObject({ hash: null, receiptId: null, integrity: "reconciliation_required" });
  });
});
