import { readFile } from "node:fs/promises";
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT || process.env.WNSP_PUBLISH_BUILD === "1") {
  throw new Error("Coordinator job schema bootstrap is development-only");
}
const { pool } = await import("../server/db");
try {
  await pool.query(await readFile("migrations/20261208_coordinator_jobs.sql", "utf8"));
  await pool.query(await readFile("migrations/20261208_agent_prompts.sql", "utf8"));
  console.log("Development Coordinator job and agent prompt schema is ready");
} catch {
  console.error("Development Coordinator job schema could not be confirmed");
  process.exitCode = 1;
} finally { await pool.end(); }
