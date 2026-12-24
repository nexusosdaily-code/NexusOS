/**
 * Founder-approved sign-in for the Replit AI R&D account (`test`).
 *
 * Founder direction (1 December 2026): the founder renounced his own holdings,
 * and the `test` account funds the live public reserve through the normal
 * Transfer workflow. That account had no known live password.
 *
 * When the private TEST_ACCOUNT_PASSWORD secret is set, startup stores its bcrypt
 * hash on the `test` account only. The value is never logged or returned. This
 * changes only that account's credential: no balances, roles, or founder
 * sign-in rules are touched, and protected actions still need their own proof.
 * Unset or too-short values change nothing.
 */
import bcrypt from "bcrypt";
import { REPLIT_AI_USER_ID } from "./genesis_user";

export const TEST_ACCOUNT_USERNAME = "test";
export const TEST_ACCOUNT_PASSWORD_MIN_LENGTH = 16;

type Row = { id: string; username: string; role: string; password_hash: string | null };
export interface TestAccountStore {
  find(): Promise<Row | undefined>;
  setHash(hash: string): Promise<number>;
}

export async function applyTestAccountPassword(
  secret: string | undefined,
  store: TestAccountStore,
): Promise<"unset" | "too_short" | "missing" | "unchanged" | "updated"> {
  if (!secret) return "unset";
  if (secret.length < TEST_ACCOUNT_PASSWORD_MIN_LENGTH) return "too_short";
  const row = await store.find();
  if (!row || row.id !== REPLIT_AI_USER_ID || row.username !== TEST_ACCOUNT_USERNAME || row.role !== "ai_agent") return "missing";
  if (row.password_hash && await bcrypt.compare(secret, row.password_hash).catch(() => false)) return "unchanged";
  const changed = await store.setHash(await bcrypt.hash(secret, 12));
  if (changed !== 1) throw new Error("Test account credential update did not match exactly one account");
  return "updated";
}

export async function syncTestAccountPassword(): Promise<void> {
  const { pool } = await import("./db");
  const result = await applyTestAccountPassword(process.env.TEST_ACCOUNT_PASSWORD, {
    find: async () => (await pool.query<Row>(
      `SELECT id, username, role, password_hash FROM users WHERE id=$1`, [REPLIT_AI_USER_ID])).rows[0],
    setHash: async (hash) => (await pool.query(
      `UPDATE users SET password_hash=$1, updated_at=NOW() WHERE id=$2 AND username=$3 AND role='ai_agent'`,
      [hash, REPLIT_AI_USER_ID, TEST_ACCOUNT_USERNAME])).rowCount ?? 0,
  });
  if (result === "too_short") console.warn(`[TEST ACCOUNT] TEST_ACCOUNT_PASSWORD ignored: needs at least ${TEST_ACCOUNT_PASSWORD_MIN_LENGTH} characters`);
  else if (result === "missing") console.warn("[TEST ACCOUNT] test account not found; no credential changed");
  else if (result === "updated") console.log("[TEST ACCOUNT] sign-in credential set from private secret");
}
