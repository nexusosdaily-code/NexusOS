/**
 * WNSP Lattice Identity — Stage A
 *
 * Provides post-quantum document signing using CRYSTALS-Dilithium (ML-DSA-65),
 * standardised by NIST as FIPS 204.  Each NexusOS user gets a deterministic
 * ML-DSA-65 keypair anchored to their spectral wavelength and a server-side
 * secret, so signing requires knowledge of neither the server secret (held
 * server-side) nor anything the signer can guess from public data alone.
 *
 * Security properties
 * ───────────────────
 * • Quantum-resistant: ML-DSA-65 is believed hard for both classical AND
 *   quantum computers (no known Shor/Grover speedup on lattice problems).
 * • Server-side private key: the secret key is re-derived on demand and
 *   never persisted — it only exists in memory during signing.
 * • Deterministic: same (userId, wavelength, secret) always produces the
 *   same keypair, so the public key can be reproduced for verification
 *   without storing the private key.
 * • Domain-separated: the KDF input includes a version string
 *   ("wnsp-ml-dsa-v1") so any future scheme change cannot produce collisions.
 *
 * Key sizes (ML-DSA-65)
 * ──────────────────────
 * Public key  : 1,952 bytes  → 3,904 hex chars
 * Secret key  : 4,032 bytes  (re-derived; never stored)
 * Signature   : 3,309 bytes  → 6,618 hex chars
 * Security level: NIST Level 3 (~AES-192 equivalent)
 */

import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { pbkdf2Sync, createHash, createHmac } from "crypto";

const DEV_FALLBACK_SECRET = "wnsp-lattice-dev-only-MUST-set-SESSION_SECRET-in-production";
/**
 * The signing secret is derived, under its own label, from the SESSION_SECRET
 * held in Replit Secrets. The retired WNSP_LATTICE_SECRET variable is
 * deliberately no longer read.
 */
function derivedLatticeSecret(env: NodeJS.ProcessEnv): string | null {
  const root = env.SESSION_SECRET;
  if (typeof root !== "string" || root.trim().length < 32) return null;
  return createHmac("sha256", root).update("wnsp-lattice-signing-v2").digest("hex");
}

const LATTICE_SECRET = derivedLatticeSecret(process.env) ?? DEV_FALLBACK_SECRET;

if (LATTICE_SECRET === DEV_FALLBACK_SECRET) {
  console.warn(
    "[LatticeID] ⚠ SESSION_SECRET missing or too short — using insecure dev fallback. " +
    "Set it in Replit Secrets before signing real contracts."
  );
}

/**
 * Deterministically derive a ML-DSA-65 keypair for a given user.
 * The private key is derived from PBKDF2(userId::wavelength::version, serverSecret).
 * Returns { publicKey, secretKey } as Uint8Arrays.
 */
function deriveKeypair(
  userId: string,
  wavelengthNm: number,
  secret: string = LATTICE_SECRET
): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const seed = pbkdf2Sync(
    `${userId}::${wavelengthNm.toFixed(12)}::wnsp-ml-dsa-v1`,
    secret,
    100_000,
    32,
    "sha256"
  );
  return ml_dsa65.keygen(seed);
}

/**
 * Build the canonical message bytes that are signed for a given document.
 * All fields that uniquely identify the document + signer are included so
 * that neither the content nor the physics parameters can be swapped after signing.
 */
export function documentMessage(
  userId: string,
  lambdaSignature: string,
  originalName: string,
  energyHash: string
): Uint8Array {
  const digest = createHash("sha256")
    .update(
      `${userId}::${lambdaSignature}::${originalName}::${energyHash}::wnsp-ml-dsa-v1`
    )
    .digest("hex");
  return Buffer.from(digest, "utf8");
}

/**
 * Build the canonical message bytes for a governance proposal.
 * Binds proposer identity + proposal ID + key params so no field
 * can be swapped after the signature is stored.
 */
export function governanceMessage(
  userId: string,
  proposalId: number,
  title: string,
  parameterKey: string,
  proposedValue: string
): Uint8Array {
  const digest = createHash("sha256")
    .update(
      `${userId}::gov-proposal-sig::${proposalId}::${title}::${parameterKey}::${proposedValue}::wnsp-ml-dsa-v1`
    )
    .digest("hex");
  return Buffer.from(digest, "utf8");
}

/**
 * Sign a document on behalf of userId.
 * Returns hex-encoded publicKey and signature for storage.
 */
export function latticeSign(
  userId: string,
  wavelengthNm: number,
  message: Uint8Array
): { publicKey: string; signature: string; scheme: string } {
  const { publicKey, secretKey } = deriveKeypair(userId, wavelengthNm);
  const sig = ml_dsa65.sign(message, secretKey);
  return {
    publicKey: Buffer.from(publicKey).toString("hex"),
    signature: Buffer.from(sig).toString("hex"),
    scheme: "ML-DSA-65/FIPS-204",
  };
}

export class LatticeSecretUnavailable extends Error {
  constructor() { super("Contract signing is unavailable: the lattice signing secret is not configured. Nothing was signed."); }
}

/**
 * The configured signing secret for evidence that claims identity, or null.
 * Never returns the development fallback, so callers fail closed.
 */
export function configuredLatticeSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return derivedLatticeSecret(env);
}

/**
 * Fail-closed ML-DSA-65 signing with an explicit secret. Unlike latticeSign,
 * this never uses the development fallback and throws when no secret is set.
 * The public key is available before signing so it can be bound into the message.
 */
export function latticeSignerStrict(
  userId: string,
  wavelengthNm: number,
  secret: string | null
): { publicKey: string; scheme: "ML-DSA-65/FIPS-204"; sign: (message: Uint8Array) => string; dispose: () => void } {
  if (!secret || secret === DEV_FALLBACK_SECRET) throw new LatticeSecretUnavailable();
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0) throw new Error("A spectral wavelength is required to sign");
  const { publicKey, secretKey } = deriveKeypair(userId, wavelengthNm, secret);
  let disposed = false;
  return {
    publicKey: Buffer.from(publicKey).toString("hex"),
    scheme: "ML-DSA-65/FIPS-204",
    sign: (message) => {
      if (disposed) throw new Error("Lattice signer was disposed");
      return Buffer.from(ml_dsa65.sign(message, secretKey)).toString("hex");
    },
    dispose: () => { disposed = true; secretKey.fill(0); },
  };
}

/**
 * Verify a stored lattice signature.
 * Returns true only if the signature is valid under the stored public key.
 */
export function latticeVerify(
  pubKeyHex: string,
  sigHex: string,
  message: Uint8Array
): boolean {
  try {
    return ml_dsa65.verify(
      Buffer.from(sigHex, "hex"),
      message,
      Buffer.from(pubKeyHex, "hex")
    );
  } catch {
    return false;
  }
}

/**
 * Derive and return only the public key for a user (safe to share / store).
 */
export function getPublicKey(userId: string, wavelengthNm: number): string {
  const { publicKey } = deriveKeypair(userId, wavelengthNm);
  return Buffer.from(publicKey).toString("hex");
}

/**
 * Build canonical message bytes for a lambda message signature.
 * Binds sender + message ID + recipient so the sig cannot be replayed.
 */
export function lambdaMessage(
  senderId: string,
  messageId: string,
  recipientId: string,
  spectralHash: string | null
): Uint8Array {
  const digest = createHash("sha256")
    .update(
      `${senderId}::lambda-msg-sig::${messageId}::${recipientId}::${spectralHash ?? "none"}::wnsp-ml-dsa-v1`
    )
    .digest("hex");
  return Buffer.from(digest, "utf8");
}

/**
 * Key epoch — identifies which signing secret produced the stored
 * users.lattice_pub_key values without revealing the secret: it is a hash of
 * the public key derived for a fixed probe identity.
 */
export const LATTICE_EPOCH_KEY = "lattice_key_epoch";
export function latticeKeyEpoch(secret: string): string {
  const { publicKey } = deriveKeypair("wnsp-lattice-epoch-probe", 1, secret);
  return createHash("sha256").update(publicKey).digest("hex");
}

type RekeyClient = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };
export type RekeyResult = { status: "unconfigured" | "current" | "rekeyed"; checked: number; replaced: number };

/**
 * Founder decision (Nov 2026): when the configured signing secret changes,
 * replace every stored users.lattice_pub_key with the key derived from the
 * configured secret. Earlier keys came from the public development fallback,
 * and no stored signature depended on them. Contract records carry their own
 * key and are not touched. Resumable: the epoch marker is written only after
 * every user has been checked, so an interrupted run repeats on next start.
 */
export async function rekeyLatticePubKeys(
  pool: { connect: () => Promise<RekeyClient & { release: () => void }> },
  secret: string | null = configuredLatticeSecret(),
  derive: (userId: string, nm: number) => string = (id, nm) => Buffer.from(deriveKeypair(id, nm, secret!).publicKey).toString("hex"),
  batchSize = BACKFILL_BATCH_SIZE,
): Promise<RekeyResult> {
  if (!secret) return { status: "unconfigured", checked: 0, replaced: 0 };
  const epoch = latticeKeyEpoch(secret);
  const c = await pool.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS system_constants (
      key text PRIMARY KEY, value text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now())`);
    const lock = await c.query("SELECT pg_try_advisory_lock(hashtext('wnsp-lattice-rekey')) AS ok");
    if (!lock.rows[0]?.ok) return { status: "current", checked: 0, replaced: 0 };
    try {
      const marker = await c.query("SELECT value FROM system_constants WHERE key=$1", [LATTICE_EPOCH_KEY]);
      if (marker.rows[0]?.value === epoch) return { status: "current", checked: 0, replaced: 0 };
      let after = "", checked = 0, replaced = 0;
      for (;;) {
        const { rows } = await c.query(
          `SELECT id, spectral_nm, lattice_pub_key FROM users
           WHERE spectral_nm IS NOT NULL AND id > $1 ORDER BY id LIMIT $2`, [after, batchSize]);
        if (!rows.length) break;
        for (const row of rows) {
          after = row.id;
          checked++;
          const pub = derive(row.id, Number(row.spectral_nm));
          if (row.lattice_pub_key !== pub) {
            await c.query("UPDATE users SET lattice_pub_key=$2, updated_at=now() WHERE id=$1 AND spectral_nm=$3",
              [row.id, pub, row.spectral_nm]);
            replaced++;
          }
          await new Promise<void>(resolve => setImmediate(resolve));
        }
      }
      await c.query(`INSERT INTO system_constants (key, value) VALUES ($1,$2)
        ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [LATTICE_EPOCH_KEY, epoch]);
      return { status: "rekeyed", checked, replaced };
    } finally {
      await c.query("SELECT pg_advisory_unlock(hashtext('wnsp-lattice-rekey'))").catch(() => {});
    }
  } finally { c.release(); }
}

/**
 * Stage B — update every user that has a spectral channel but no lattice
 * public key yet.  Called once at startup; safe to re-run (idempotent).
 */
const BACKFILL_BATCH_SIZE = 200;

export async function backfillLatticePubKeys(): Promise<number> {
  const { db, pool } = await import("./db");
  try {
    const r = await rekeyLatticePubKeys(pool as any);
    if (r.status === "rekeyed")
      console.log(`[LatticeID] Signing key epoch updated — checked ${r.checked}, replaced ${r.replaced} stored public key(s)`);
  } catch (e: any) { console.error("[LatticeID] Re-key failed (will retry next start):", e?.message); }
  const { users } = await import("@shared/schema");
  const { isNull, isNotNull, and } = await import("drizzle-orm");

  // Only fetch users that have a spectral channel but no lattice pubkey yet.
  // Capped at BACKFILL_BATCH_SIZE rows per call to avoid memory pressure at
  // startup when there are many existing users.
  const rows = await db
    .select({ id: users.id, spectralNm: users.spectralNm })
    .from(users)
    .where(
      and(
        isNull(users.latticePubKey),
        isNotNull(users.spectralNm),
      )
    )
    .limit(BACKFILL_BATCH_SIZE);

  let updated = 0;
  for (const row of rows) {
    if (!row.spectralNm) continue;
    try {
      const pubKeyHex = getPublicKey(row.id, row.spectralNm);
      await db.update(users)
        .set({ latticePubKey: pubKeyHex })
        .where((await import("drizzle-orm")).eq(users.id, row.id));
      updated++;
      // Yield to the event loop between PBKDF2-heavy operations so we don't
      // stall request handling during startup batch processing.
      await new Promise<void>(resolve => setImmediate(resolve));
    } catch { /* skip individual failures — will be backfilled on next login */ }
  }
  return updated;
}
