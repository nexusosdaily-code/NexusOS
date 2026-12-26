import { readFile } from "node:fs/promises";

if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT) {
  throw new Error("WLS build evidence bootstrap is development-only");
}
const { pool } = await import("../server/db");
try {
  const migrations = await Promise.all([
    "20261120_wls_build_receipts", "20261120_wls_build_assets", "20261121_wls_file_invites",
    "20261129_wls_contract_signatures", "20261208_wave_agreements",
  ].map(name => readFile(`migrations/${name}.sql`, "utf8")));
  await pool.query(migrations.join("\n"));
  console.log("Development WLS build receipt, file invitation, contract signature and wave agreement schema is ready");
} catch {
  console.error("Development WLS build receipt and file invitation schema could not be confirmed");
  process.exitCode = 1;
} finally { await pool.end(); }
