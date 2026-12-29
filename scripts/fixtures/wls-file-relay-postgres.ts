import type { Pool } from "pg";
import {
  OfflineWlsFileRelayPolicy, type WlsFileRelayCheckpoint, type WlsFileRelayPilot,
} from "../../server/wls-file-relay-policy";
import { readWlsFileRelayRequest } from "../../server/wls-file-records";

// Fixture only: no app migration, database configuration, provider or HTTP adapter.
export const RELAY_FIXTURE_STATEMENT_TIMEOUT_MS = 10_000;

// At most 32 attempts fit in this single, deliberately serialized pilot ledger.
export const relayLedgerDdl = `
  CREATE TABLE fixture_relay_pilot (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    terms jsonb NOT NULL,
    checkpoint jsonb NOT NULL
  )`;

type StoredTerms = Omit<WlsFileRelayPilot, "budgetMicros" | "fixedCostMicros" | "attemptCostMicros" | "egressMicrosPerGB"> & {
  budgetMicros: string;
  fixedCostMicros: string;
  attemptCostMicros: string;
  egressMicrosPerGB: string;
};
const encodeTerms = (p: WlsFileRelayPilot): StoredTerms => ({
  ...p, budgetMicros: String(p.budgetMicros), fixedCostMicros: String(p.fixedCostMicros),
  attemptCostMicros: String(p.attemptCostMicros), egressMicrosPerGB: String(p.egressMicrosPerGB),
});
const decodeTerms = (p: StoredTerms): WlsFileRelayPilot => ({
  ...p, budgetMicros: BigInt(p.budgetMicros), fixedCostMicros: BigInt(p.fixedCostMicros),
  attemptCostMicros: BigInt(p.attemptCostMicros), egressMicrosPerGB: BigInt(p.egressMicrosPerGB),
});

/** Explicit fixture provisioning only. No worker can bootstrap or replace the pilot. */
export async function provisionRelayPilot(pool: Pool, terms: WlsFileRelayPilot) {
  const policy = new OfflineWlsFileRelayPolicy(terms);
  await pool.query("INSERT INTO fixture_relay_pilot (terms,checkpoint) VALUES ($1,$2)",
    [encodeTerms(terms), policy.checkpoint()]);
}

type Request = { actor: string; operationId: string; now: number }; // Synthetic clock for fixture tests only.
export type RelayFixtureCommand = { kind: "stop" } | ({ kind: "plan" } & Request)
  | ({ kind: "egress"; bytes: number } & Request);
export type RelayFixtureDecision = ReturnType<OfflineWlsFileRelayPolicy["planCredential"]>
  | ReturnType<OfflineWlsFileRelayPolicy["admitEgress"]>;

export async function runRelayDecision(pool: Pool, command: RelayFixtureCommand): Promise<RelayFixtureDecision> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await c.query(`SET LOCAL statement_timeout=${RELAY_FIXTURE_STATEMENT_TIMEOUT_MS}`);
    // Lock before reading any decision inputs. Every worker and stop command
    // shares this row; READ COMMITTED sees the latest committed ledger after waiting.
    const { rows: [ledger] } = await c.query<{ terms: StoredTerms; checkpoint: WlsFileRelayCheckpoint }>(
      "SELECT terms,checkpoint FROM fixture_relay_pilot WHERE singleton FOR UPDATE");
    if (!ledger) {
      await c.query("COMMIT");
      return { ok: false, reason: "pilot_unavailable" };
    }
    const policy = new OfflineWlsFileRelayPolicy(decodeTerms(ledger.terms), ledger.checkpoint);
    let result: RelayFixtureDecision;
    if (command.kind === "stop") {
      policy.stop();
      result = { ok: true };
    } else {
      // This is the actual WLS file-record query, not a worker-provided snapshot.
      // Row locks prevent a concurrent cancellation/deactivation before commit.
      const request = await readWlsFileRelayRequest(c, command.actor, command.operationId, "lock");
      result = command.kind === "plan"
        ? policy.planCredential(command.actor, request, command.now)
        : policy.admitEgress(command.actor, request, command.now, command.bytes);
    }
    await c.query("UPDATE fixture_relay_pilot SET checkpoint=$1 WHERE singleton", [policy.checkpoint()]);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}
