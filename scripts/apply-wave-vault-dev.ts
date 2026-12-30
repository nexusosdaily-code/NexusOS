import { readFile } from "node:fs/promises";
import pg from "pg";
if (process.env.NODE_ENV === "production")
  throw new Error("Wave Vault setup is development-only; production requires the approved schema flow");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query(await readFile("migrations/20261205_wave_vault_grant_key_wrap.sql", "utf8"));
  await pool.query(await readFile("migrations/20261206_wave_vault_pq_bundles.sql", "utf8"));
  await pool.query(await readFile("migrations/20261208_wave_vault_locked_details.sql", "utf8"));
  await pool.query(await readFile("migrations/20261209_wave_vault_easy_sharing.sql", "utf8"));
  await pool.query(await readFile("migrations/20261210_wave_vault_pq_bundle_v2.sql", "utf8"));
  await pool.query(await readFile("migrations/20261211_wave_vault_encryption_version.sql", "utf8"));
  await pool.query(await readFile("migrations/20261212_wave_vault_upgrade.sql", "utf8"));
  await pool.query(await readFile("migrations/20261229_lane_check_fields.sql", "utf8"));
  console.log("Development Wave Vault schema columns and PQ bundle table verified");
} finally { await pool.end(); }
