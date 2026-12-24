import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Founder decision (3 December 2026): stored legacy blocks are never rewritten on boot.
it("seeds missing canonical blocks without overwriting stored ones", () => {
  const src = readFileSync("server/genesis.ts", "utf8");
  const insert = src.slice(src.indexOf("INSERT INTO blockchain_blocks"), src.indexOf("RETURNING (xmax = 0)"));
  expect(insert).toContain("ON CONFLICT (block_number) DO NOTHING");
  expect(insert).not.toMatch(/DO\s+UPDATE|\bSET\b/i);
  expect(src).not.toMatch(/UPDATE\s+blockchain_blocks/i);
});
