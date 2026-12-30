import { readFile } from "node:fs/promises";
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT || process.env.WNSP_PUBLISH_BUILD === "1") {
  throw new Error("Bitcoin entitlement schema bootstrap is development-only");
}
const { pool } = await import("../server/db");
try {
  await pool.query(await readFile("migrations/20261127_external_bitcoin_entitlements.sql", "utf8"));
  console.log("Development prospective Bitcoin entitlement schema is ready; spending remains closed");
} catch {
  console.error("Development Bitcoin entitlement schema could not be confirmed");
  process.exitCode = 1;
} finally { await pool.end(); }
