import type { Pool } from "pg";
import { WlsFileError } from "./wls-file-records";

/** Use the same preferred public registration as the recipient directory. */
export async function ownWlsInviteAddress(client: Pick<Pool, "query">, userId: string) {
  const { rows } = await client.query(`
    SELECT r.wnsp_uri AS address FROM wnsp_registry r
    JOIN users u ON u.id=r.registered_by
    WHERE u.id=$1 AND u.is_active=true AND r.is_public=true
      AND EXISTS (SELECT 1 FROM wallets w WHERE w.user_id=u.id)
      AND ((r.resource_type='user' AND (r.resource_id=u.id OR r.resource_id IS NULL))
        OR (r.resource_type='wallet' AND EXISTS (
          SELECT 1 FROM wallets w WHERE w.id=r.resource_id AND w.user_id=u.id)))
      AND r.wnsp_uri ~ '^wnsp://Ψ\\([0-9]+,[0-9]+,[HV]\\)(/[^[:space:]?#]*)?$'
    ORDER BY r.is_canonical DESC, r.created_at, r.id LIMIT 1
  `, [userId]);
  const address: unknown = rows[0]?.address;
  if (typeof address !== "string" || address.length > 600)
    throw new WlsFileError("An active registered wave address is required", 400);
  const registered = await resolveWlsFileRecipient(client, address);
  if (registered.userId !== userId) throw new WlsFileError("Registered wave address unavailable", 400);
  return address;
}

/** Preserve the exact registered URI bound by WLS, not the owner's wallet address.
 * Unlike general wallet resolution, this must never fall back to a shared Ψ channel.
 */
export async function resolveWlsFileRecipient(client: Pick<Pool, "query">, address: string) {
  if (!/^wnsp:\/\/Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$/.test(address))
    throw new WlsFileError("Choose an exact registered recipient wave address", 400);
  const { rows } = await client.query(`
    SELECT DISTINCT u.id AS user_id
    FROM wnsp_registry r JOIN users u ON u.id=r.registered_by
    WHERE r.wnsp_uri=$1 AND u.is_active=true
      AND EXISTS (SELECT 1 FROM wallets w WHERE w.user_id=u.id)
      AND ((r.resource_type='user' AND (r.resource_id=u.id OR r.resource_id IS NULL))
        OR (r.resource_type='wallet' AND EXISTS (
          SELECT 1 FROM wallets w WHERE w.id=r.resource_id AND w.user_id=u.id)))
  `, [address]);
  if (rows.length !== 1)
    throw new WlsFileError("Recipient wave address is unregistered, inactive or ambiguous", 400);
  return { userId: rows[0].user_id as string, address };
}
