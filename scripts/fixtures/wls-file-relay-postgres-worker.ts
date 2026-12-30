import pg from "pg";
import { runRelayDecision, type RelayFixtureCommand } from "./wls-file-relay-postgres";

async function main() {
  const [host, port, application_name, json, replyMode] = process.argv.slice(2);
  // The driver is given a private Unix socket, not an application DSN.
  if (!host?.startsWith("/") || !port || !application_name || !json) throw new Error("Fixture socket and command required");
  if (replyMode !== undefined && replyMode !== "crash-after-commit") throw new Error("Unknown fixture reply mode");
  // nosemgrep: javascript.pg.node-pg-hardcoded-secret.node-pg-hardcoded-secret
  const pool = new pg.Pool({ host, port: Number(port), application_name, user: "fixture",
    database: "postgres", password: "", max: 1, connectionTimeoutMillis: 5_000 });
  try {
    const decision = await runRelayDecision(pool, JSON.parse(json) as RelayFixtureCommand);
    if (replyMode === "crash-after-commit") {
      // The transaction has committed, but the caller must not receive the decision.
      process.kill(process.pid, "SIGKILL");
      return;
    }
    process.stdout.write(JSON.stringify(decision));
  } finally {
    await pool.end();
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
