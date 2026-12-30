import type { Pool } from "pg";

const registeredUri = /^wnsp:\/\/Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$/;

// One public, self-owned registration per active account with a wallet; the viewer is excluded
// (or, for `self`, only the viewer is considered).
const eligible = (filter: string, select: string, self = false) => `
    SELECT u.username, r.wnsp_uri AS wave_address${select}
    FROM users u
    JOIN LATERAL (
      SELECT registry.wnsp_uri FROM wnsp_registry registry
      WHERE registry.registered_by=u.id AND registry.is_public=true
        AND ((registry.resource_type='user'
          AND (registry.resource_id=u.id OR registry.resource_id IS NULL))
          OR (registry.resource_type='wallet' AND EXISTS (
            SELECT 1 FROM wallets owned
            WHERE owned.id=registry.resource_id AND owned.user_id=u.id)))
        AND registry.wnsp_uri ~ '^wnsp://Ψ\\([0-9]+,[0-9]+,[HV]\\)(/[^[:space:]?#]*)?$'
      ORDER BY registry.is_canonical DESC, registry.created_at, registry.id LIMIT 1
    ) r ON true
    WHERE u.is_active=true AND u.id${self ? "=" : "<>"}$1
      AND EXISTS (SELECT 1 FROM wallets w WHERE w.user_id=u.id)
      AND ${filter}`;

/** Directory labels are not delivery authority: only public, self-owned registrations qualify. */
export async function waveRecipientDirectory(
  pool: Pick<Pool, "query">, viewerId: string, search: unknown,
) {
  if (search !== undefined && (typeof search !== "string" || search.length > 80)) {
    throw new Error("Search must be text of at most 80 characters");
  }
  const query = (search ?? "") as string;
  const { rows } = await pool.query(eligible(`(strpos(lower(u.username), lower($2))>0
        OR strpos(lower(r.wnsp_uri), lower($2))>0)
    ORDER BY lower(u.username),u.id LIMIT 31`, ""), [viewerId, query.trim()]);
  const recipients = rows
    .filter(row => typeof row.username === "string" && registeredUri.test(row.wave_address))
    .map(row => ({ username: row.username as string, waveAddress: row.wave_address as string }));
  return { recipients: recipients.slice(0, 30), hasMore: recipients.length > 30 };
}

/**
 * Financial transfers only: resolves a tapped directory wave address to that
 * account's single NXT wallet address, under exactly the directory's rules.
 * Returns null when the address is not a currently listed recipient.
 */
export async function resolveWaveRecipientWallet(
  pool: Pick<Pool, "query">, viewerId: string, waveAddress: unknown,
) {
  if (typeof waveAddress !== "string" || waveAddress.length > 200 || !registeredUri.test(waveAddress)) return null;
  const { rows } = await pool.query(eligible(`r.wnsp_uri=$2 LIMIT 2`,
    `, (SELECT array_agg(w.address) FROM wallets w WHERE w.user_id=u.id) AS wallet_addresses`), [viewerId, waveAddress]);
  if (rows.length !== 1 || !Array.isArray(rows[0].wallet_addresses) || rows[0].wallet_addresses.length !== 1) return null;
  const address = rows[0].wallet_addresses[0];
  if (typeof address !== "string" || !/^NXT-[A-Z0-9-]{4,80}$/.test(address)) return null;
  return { username: rows[0].username as string, waveAddress, walletAddress: address };
}

/**
 * Non-financial participation (Wave Agreements): resolves a tapped directory
 * wave address to its account under exactly the directory's rules. Returns
 * null when the address is not a currently listed recipient for this viewer.
 */
export async function resolveRegisteredWaveParticipant(
  pool: Pick<Pool, "query">, viewerId: string, waveAddress: unknown,
) {
  if (typeof waveAddress !== "string" || waveAddress.length > 200 || !registeredUri.test(waveAddress)) return null;
  const { rows } = await pool.query(eligible(`r.wnsp_uri=$2 LIMIT 2`, `, u.id AS user_id`), [viewerId, waveAddress]);
  if (rows.length !== 1 || typeof rows[0].username !== "string") return null;
  return { userId: String(rows[0].user_id), username: rows[0].username as string, waveAddress };
}

/** The viewer's own listed wave address, under the same rules others see it by; null when unregistered. */
export async function ownRegisteredWaveAddress(pool: Pick<Pool, "query">, viewerId: string) {
  const { rows } = await pool.query(eligible(`true LIMIT 1`, "", true), [viewerId]);
  const row = rows[0];
  if (!row || typeof row.username !== "string" || !registeredUri.test(row.wave_address)) return null;
  return { username: row.username as string, waveAddress: row.wave_address as string };
}
