import type { Express } from "express";
import type { Pool } from "pg";
import { PUBLIC_RESERVE_ADDRESS } from "@shared/internal-finance";
import type { PublicTreasuryStatement, PublicTreasuryJournalKind } from "@shared/public-treasury";

/**
 * Public, sign-in-free treasury statement. Founder decision (1 December 2026):
 * fees go to the public reserve wallet, not the founder-held "Orbital Treasury"
 * wallet. The statement reports the reserve's actual balances and the older
 * treasury journal, which is a record list, not a wallet balance.
 *
 * Wallet addresses only: no usernames, depositors, memos or source record IDs.
 */
const KIND: Record<string, PublicTreasuryJournalKind> = {
  WNUSD_MINT: "wnusd_mint_fee",
  WSATS_MINT: "wsats_mint_fee",
  EARLY_EXIT_PENALTY: "staking_penalty",
  VERIFIED_STAKING_PENALTY: "staking_penalty",
  STORE: "spectral_ordinal",
  RETRIEVE: "spectral_ordinal",
  DELETE: "spectral_ordinal",
  TRANSMIT: "spectral_ordinal",
};

export async function readPublicTreasury(pool: Pool): Promise<PublicTreasuryStatement> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const reserve = (await c.query(`SELECT w.balance::text AS nxt, w.locked_balance::text AS locked,
        COALESCE(l.sats_balance, 0)::text AS sats
      FROM wallets w LEFT JOIN lightning_wallets l ON l.user_id = w.user_id WHERE w.address = $1`, [PUBLIC_RESERVE_ADDRESS])).rows;
    const journal = (await c.query(`SELECT operation_type, ordinal_nxt_units::text AS units,
        source_band, source_wavelength_nm::text AS nm, deposited_at
      FROM orbital_treasury ORDER BY deposited_at DESC, id LIMIT 200`)).rows;
    const totals = (await c.query(`SELECT COUNT(*)::text AS n, COALESCE(SUM(ordinal_nxt_units), 0)::text AS units
      FROM orbital_treasury`)).rows[0];
    await c.query("COMMIT");
    if (reserve.length !== 1) throw new Error("Public reserve wallet not found");
    return {
      observedAt: new Date().toISOString(),
      reserve: { address: PUBLIC_RESERVE_ADDRESS, nxt: reserve[0].nxt, lockedNxt: reserve[0].locked, internalSats: reserve[0].sats },
      journal: {
        entryCount: Number(totals.n),
        totalUnits: totals.units,
        entries: journal.map(r => ({
          kind: KIND[r.operation_type] ?? "other",
          units: r.units,
          band: typeof r.source_band === "string" ? r.source_band : "",
          wavelengthNm: r.nm,
          recordedAt: new Date(r.deposited_at).toISOString(),
        })),
      },
    };
  } catch (error) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { c.release(); }
}

export function registerPublicTreasury(app: Express, pool: () => Promise<Pool>) {
  app.get("/api/public-treasury", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(await readPublicTreasury(await pool())); }
    catch { res.status(503).json({ error: "The treasury statement is unavailable right now. No balance is asserted." }); }
  });
}
