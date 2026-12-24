import { describe, expect, it } from "vitest";
import bcrypt from "bcrypt";
import { applyTestAccountPassword } from "./test-account-access";
import { REPLIT_AI_USER_ID } from "./genesis_user";

const SECRET = "a-long-private-test-secret";
function store(row: any) {
  const writes: string[] = [];
  return { writes, s: { find: async () => row, setHash: async (h: string) => { writes.push(h); return 1; } } };
}
const base = { id: REPLIT_AI_USER_ID, username: "test", role: "ai_agent", password_hash: null };

describe("test account sign-in credential", () => {
  it("does nothing without a secret or with a short one", async () => {
    const t = store(base);
    expect(await applyTestAccountPassword(undefined, t.s)).toBe("unset");
    expect(await applyTestAccountPassword("short", t.s)).toBe("too_short");
    expect(t.writes).toEqual([]);
  });
  it("stores only a bcrypt hash that verifies the secret", async () => {
    const t = store(base);
    expect(await applyTestAccountPassword(SECRET, t.s)).toBe("updated");
    expect(t.writes[0]).not.toContain(SECRET);
    expect(await bcrypt.compare(SECRET, t.writes[0])).toBe(true);
  });
  it("is idempotent when the stored hash already matches", async () => {
    const t = store({ ...base, password_hash: await bcrypt.hash(SECRET, 4) });
    expect(await applyTestAccountPassword(SECRET, t.s)).toBe("unchanged");
    expect(t.writes).toEqual([]);
  });
  it("never touches another account, including the founder", async () => {
    for (const row of [undefined, { ...base, username: "Nexus" }, { ...base, role: "admin" }, { ...base, id: "other" }]) {
      const t = store(row);
      expect(await applyTestAccountPassword(SECRET, t.s)).toBe("missing");
      expect(t.writes).toEqual([]);
    }
  });
});
