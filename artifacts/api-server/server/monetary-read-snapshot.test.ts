import { describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { readMonetarySegment, withMonetaryReadSnapshot } from "./monetary-verification";

describe("snapshot-only monetary reads", () => {
  it("shares lazy reads but not mutable rows, owners, parameters or later snapshots", async () => {
    const execute = vi.fn(() => ({ then(resolve: any) {
      runs++;
      return Promise.resolve(resolve({ rows: [{ value: { n: runs } }] }));
    } }));
    let runs = 0, expired: any;
    await withMonetaryReadSnapshot({ execute } as any, async reader => {
      expired = reader;
      const [a, b] = await Promise.all([reader.execute(sql`SELECT ${"owner"}`), reader.execute(sql`SELECT ${"owner"}`)]);
      a.rows[0].value.n = 999;
      expect(b.rows[0].value.n).toBe(1);
      expect((await reader.execute(sql`SELECT ${"owner"}`)).rows[0].value.n).toBe(1);
      await reader.execute(sql`SELECT ${"other-owner"}`);
      await expect(reader.execute(sql`UPDATE audit_logs SET status='success'`)).rejects.toThrow("unlocked reads");
      await expect(reader.execute(sql`SELECT * FROM audit_logs FOR UPDATE`)).rejects.toThrow("unlocked reads");
    });
    await expect(expired.execute(sql`SELECT 1`)).rejects.toThrow("expired");
    await withMonetaryReadSnapshot({ execute } as any, reader => reader.execute(sql`SELECT ${"owner"}`));
    expect(runs).toBe(3);
    expect(execute).toHaveBeenCalledTimes(3);
  });
  it("retains a failed segment as a refusal, not a successful or truncated review", async () => {
    const execute = vi.fn(async () => ({ rows: Array(10001).fill({}) }));
    await withMonetaryReadSnapshot({ execute }, async reader => {
      for (let i = 0; i < 2; i++) await expect(readMonetarySegment(reader)).rejects.toThrow("paginated verifier upgrade");
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("does not reuse block reads on write executors or across snapshots", async () => {
    const execute = vi.fn(async () => ({ rows: [] }));
    await readMonetarySegment({ execute });
    await readMonetarySegment({ execute });
    await withMonetaryReadSnapshot({ execute }, async reader => {
      await readMonetarySegment(reader);
      await readMonetarySegment(reader);
    });
    await withMonetaryReadSnapshot({ execute }, reader => readMonetarySegment(reader));
    expect(execute).toHaveBeenCalledTimes(4);
  });
});
