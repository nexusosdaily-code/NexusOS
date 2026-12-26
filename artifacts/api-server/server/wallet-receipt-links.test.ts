import { describe, expect, it } from "vitest";
import {
  parseBlockNumber,
  parseInternalFinanceMemo,
  resolveWalletReceiptLinks,
  type ReadOnlySqlExecutor,
} from "./wallet-receipt-links";

function renderSqlText(query: any): string {
  if (typeof query === "string") return query;
  if (!query || !Array.isArray(query.queryChunks)) return String(query);
  return query.queryChunks
    .map((chunk: any) => {
      if (chunk && Array.isArray(chunk.value)) return chunk.value.join("");
      if (chunk && Array.isArray(chunk.queryChunks)) return renderSqlText(chunk);
      return "$PARAM";
    })
    .join("");
}

describe("parseBlockNumber", () => {
  it("parses valid non-negative integer block numbers", () => {
    expect(parseBlockNumber(0)).toBe(0);
    expect(parseBlockNumber(42)).toBe(42);
    expect(parseBlockNumber("0")).toBe(0);
    expect(parseBlockNumber("128")).toBe(128);
    expect(parseBlockNumber(" 999 ")).toBe(999);
  });

  it("rejects invalid, negative, fractional, or out-of-range values", () => {
    expect(parseBlockNumber(null)).toBeNull();
    expect(parseBlockNumber(undefined)).toBeNull();
    expect(parseBlockNumber("")).toBeNull();
    expect(parseBlockNumber(-1)).toBeNull();
    expect(parseBlockNumber(1.5)).toBeNull();
    expect(parseBlockNumber("01")).toBeNull();
    expect(parseBlockNumber("abc")).toBeNull();
    expect(parseBlockNumber(2_147_483_648)).toBeNull();
  });
});

describe("parseInternalFinanceMemo", () => {
  it("extracts monetaryOwner and requestId from internal finance memos", () => {
    expect(
      parseInternalFinanceMemo("Internal financial request user-1/req-abc-123"),
    ).toEqual({
      monetaryOwner: "user-1",
      requestId: "req-abc-123",
    });
  });

  it("returns null for non-matching or legacy memos", () => {
    expect(parseInternalFinanceMemo(null)).toBeNull();
    expect(parseInternalFinanceMemo("")).toBeNull();
    expect(parseInternalFinanceMemo("Legacy swap sats to NXT")).toBeNull();
    expect(parseInternalFinanceMemo("Internal financial request missing-slash")).toBeNull();
  });
});

describe("resolveWalletReceiptLinks", () => {
  it("makes zero database queries for legacy pre-workflow rows and never fabricates receipts", async () => {
    const executed: string[] = [];
    const db: ReadOnlySqlExecutor = {
      execute: async (q) => {
        executed.push(renderSqlText(q));
        return { rows: [] };
      },
    };

    const result = await resolveWalletReceiptLinks(db, "user-1", {
      lightningRows: [
        { id: 1, type: "deposit", memo: "Legacy deposit" },
        { id: 2, type: "withdrawal", memo: "Legacy sweep" },
        { id: 3, type: "swap_to_nxt", memo: "Legacy swap" },
      ],
      nxtRows: [
        { id: "tx-1", type: "transfer", metadata: { memo: "Legacy transfer" } },
        { id: "tx-2", type: "staking_reward", metadata: null },
      ],
    });

    expect(executed).toHaveLength(0);
    expect(result.lightning.get(1)).toEqual({ receiptId: null, blockNumber: null });
    expect(result.lightning.get(2)).toEqual({ receiptId: null, blockNumber: null });
    expect(result.lightning.get(3)).toEqual({ receiptId: null, blockNumber: null });
    expect(result.nxt.get("tx-1")).toEqual({ receiptId: null, blockNumber: null });
    expect(result.nxt.get("tx-2")).toEqual({ receiptId: null, blockNumber: null });
  });

  it("resolves internal-workflow, staking, and verified Lightning rows read-only without mutating DB", async () => {
    const executed: string[] = [];
    const db: ReadOnlySqlExecutor = {
      execute: async (q) => {
        const sqlText = renderSqlText(q);
        executed.push(sqlText);
        if (sqlText.includes("internal_finance_posted_v1")) {
          return {
            rows: [
              {
                owner_id: "user-1",
                request_id: "req-1",
                receipt_id: "11111111-1111-4111-8111-111111111111",
                block_number: "101",
              },
              {
                owner_id: "sender-2",
                request_id: "req-2",
                receipt_id: "22222222-2222-4222-8222-222222222222",
                block_number: "102",
              },
            ],
          };
        }
        if (sqlText.includes("monetary_public_adapter_v2")) {
          return {
            rows: [
              {
                id: "33333333-3333-4333-8333-333333333333",
                resource_id: "stake-src-1",
                action: "monetary_public_adapter_v2",
                block_number: "103",
              },
              {
                id: "stake-src-1",
                resource_id: "stake-src-1",
                action: "monetary_staking_receipt_v2",
                block_number: "102",
              },
              {
                id: "stake-src-private-only",
                resource_id: "stake-src-private-only",
                action: "monetary_staking_receipt_v2",
                block_number: "104",
              },
            ],
          };
        }
        if (sqlText.includes("verified_lightning_intent_v1")) {
          return {
            rows: [
              {
                tx_id: "40",
                receipt_id: "44444444-4444-4444-8444-444444444444",
                block_number: "105",
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const result = await resolveWalletReceiptLinks(db, "user-1", {
      lightningRows: [
        { id: 10, type: "internal_transfer_v1", memo: "Internal financial request user-1/req-1" },
        { id: 11, type: "internal_transfer_v1", memo: "Internal financial request sender-2/req-2" },
        { id: 12, type: "internal_swap_v1", memo: "Internal financial request user-1/missing-req" },
        { id: 20, type: "verified_stake", memo: "stake-src-1" },
        { id: 21, type: "verified_claim", memo: "stake-src-private-only" },
        { id: 40, type: "withdrawal", memo: "Verified Lightning: settled" },
        { id: 41, type: "withdrawal", memo: "Verified Lightning: reserved; provider settlement not yet established" },
        { id: 50, type: "deposit", memo: "Legacy deposit" },
      ],
      nxtRows: [
        { id: "nxt-1", type: "internal_swap_v1", metadata: { monetaryOwner: "user-1", requestId: "req-1" } },
        { id: "nxt-2", type: "staking_reward_release", metadata: { stakingReceiptId: "stake-src-1" } },
        { id: "nxt-3", type: "transfer", metadata: { memo: "Legacy transfer" } },
      ],
    });

    // Strictly read-only SELECT queries only
    expect(executed).toHaveLength(3);
    for (const q of executed) {
      expect(q.trim().toUpperCase().startsWith("SELECT")).toBe(true);
      expect(/\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(q)).toBe(false);
    }

    // Internal finance rows (both own and counterparty-initiated)
    expect(result.lightning.get(10)).toEqual({
      receiptId: "11111111-1111-4111-8111-111111111111",
      blockNumber: 101,
    });
    expect(result.lightning.get(11)).toEqual({
      receiptId: "22222222-2222-4222-8222-222222222222",
      blockNumber: 102,
    });
    // Missing inclusion row -> never fabricated
    expect(result.lightning.get(12)).toEqual({ receiptId: null, blockNumber: null });

    // Verified staking prefers public adapter block, falls back to private staking block
    expect(result.lightning.get(20)).toEqual({
      receiptId: "33333333-3333-4333-8333-333333333333",
      blockNumber: 103,
    });
    expect(result.lightning.get(21)).toEqual({
      receiptId: "stake-src-private-only",
      blockNumber: 104,
    });

    // Verified Lightning: settled resolves, pending/unsettled returns nulls
    expect(result.lightning.get(40)).toEqual({
      receiptId: "44444444-4444-4444-8444-444444444444",
      blockNumber: 105,
    });
    expect(result.lightning.get(41)).toEqual({ receiptId: null, blockNumber: null });

    // Legacy row untouched
    expect(result.lightning.get(50)).toEqual({ receiptId: null, blockNumber: null });

    // NXT rows
    expect(result.nxt.get("nxt-1")).toEqual({
      receiptId: "11111111-1111-4111-8111-111111111111",
      blockNumber: 101,
    });
    expect(result.nxt.get("nxt-2")).toEqual({
      receiptId: "33333333-3333-4333-8333-333333333333",
      blockNumber: 103,
    });
    expect(result.nxt.get("nxt-3")).toEqual({ receiptId: null, blockNumber: null });
  });
});
