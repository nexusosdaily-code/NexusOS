import { readFile } from "node:fs/promises";
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT || process.env.WNSP_PUBLISH_BUILD === "1") {
  throw new Error("Manual social schema bootstrap is development-only");
}
const { pool } = await import("../server/db");
try {
  await pool.query(await readFile("migrations/20261122_manual_social.sql", "utf8"));
  console.log("Development manual social schema is ready");
} catch {
  console.error("Development manual social schema could not be confirmed");
  process.exitCode = 1;
} finally { await pool.end(); }
