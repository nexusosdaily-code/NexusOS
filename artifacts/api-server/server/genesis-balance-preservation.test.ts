import { getTableName } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), insert: vi.fn(), update: vi.fn(),
}));
vi.mock("./db", () => ({ db: fixture }));
vi.mock("pg", () => ({ default: { Pool: class {
  constructor() { throw new Error("No database connections allowed"); }
} } }));
vi.mock("./constitution_seal", () => ({ CONSTITUTION_PSI: "fixture" }));
vi.mock("./founder-access", () => ({
  FOUNDER_PASSWORD_DISABLED: "disabled-fixture",
  isAcceptedFounderSession: () => true,
}));

afterEach(() => vi.restoreAllMocks());
describe("existing genesis balances at startup", () => {
  it("preserves arbitrary NXT and sats across repeated startup without financial writes", async () => {
    const rows: Record<string, unknown[]> = {
      users: [{ id: "fixture-user", username: "Nexus" }],
      sessions: [],
      wallets: [{ balance: "123456.12345678", lockedBalance: "12.00000000" }],
      lightning_wallets: [{ satsBalance: 987654321, totalDeposited: 999999999, totalWithdrawn: 123 }],
      sats_stakes: [{ value: 14 }],
      wnsp_stakes: [{ value: 1 }],
    };
    fixture.select.mockImplementation(() => ({
      from(table: Parameters<typeof getTableName>[0]) {
        const result = rows[getTableName(table)];
        if (!result) throw new Error("Unexpected startup table");
        return { where: () => ({
          limit: async () => result,
          then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(result).then(resolve),
        }) };
      },
    }));
    const changes: Array<{ table: string; fields: unknown }> = [];
    fixture.update.mockImplementation(table => ({
      set: (fields: unknown) => {
        changes.push({ table: getTableName(table), fields });
        return { where: async () => [] };
      },
    }));
    fixture.insert.mockImplementation(() => { throw new Error("Existing financial records must not be seeded"); });
    vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = JSON.stringify(rows);
    const { seedGenesisUser } = await import("./genesis_user");
    for (let i = 0; i < 2; i++) {
      expect(await seedGenesisUser()).toEqual(rows.users[0]);
    }
    expect(errors).not.toHaveBeenCalled();
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(changes).toHaveLength(2);
    expect(changes.every(change => change.table === "users")).toBe(true);
    expect(JSON.stringify(rows)).toBe(before);
  });
});
