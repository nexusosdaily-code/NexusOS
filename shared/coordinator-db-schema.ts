import { sql } from "drizzle-orm";
import { pgTable, text, uuid, integer, real, boolean, jsonb, timestamp, index, check } from "drizzle-orm/pg-core";

/**
 * Coordinator job system. Agents only conduct work (prepare, check, deliver,
 * notify, hand off); they never decide, approve, sign, move money, publish or
 * change rules. A step needing a person stops in `awaiting_person`.
 *
 * Job rows carry references only (`refs`, numeric `outcome`, fixed error
 * codes); never identities, wave addresses or private content.
 */
export const coordinatorAgents = pgTable("coordinator_agents", {
  agentId: text("agent_id").primaryKey(),
  displayName: text("display_name").notNull(),
  band: text("band").notNull(),
  // The agent's Ψ channel is its work address; only this agent claims jobs sent to it.
  psiChannel: text("psi_channel").notNull().unique(),
  channelNm: real("channel_nm").notNull(),
  cadenceMs: integer("cadence_ms"),
  active: boolean("active").notNull().default(true),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const COORDINATOR_JOB_STATUSES = ["waiting", "running", "finished", "failed", "awaiting_person", "cancelled"] as const;
export type CoordinatorJobStatus = typeof COORDINATOR_JOB_STATUSES[number];

export const coordinatorJobs = pgTable("coordinator_jobs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  jobKey: text("job_key").notNull().unique(),
  kind: text("kind").notNull(),
  targetChannel: text("target_channel").notNull().references(() => coordinatorAgents.psiChannel),
  status: text("status").notNull().default("waiting"),
  priority: integer("priority").notNull().default(5),
  refs: jsonb("refs").notNull().default(sql`'{}'::jsonb`),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }),
  runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(1),
  claimedBy: text("claimed_by"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  durationMs: integer("duration_ms"),
  outcome: jsonb("outcome"),
  errorCode: text("error_code"),
  personPrompt: text("person_prompt"),
  resumedAt: timestamp("resumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index("coordinator_jobs_claim_idx").on(t.targetChannel, t.status, t.priority, t.runAfter),
  index("coordinator_jobs_status_idx").on(t.status, t.updatedAt),
  check("coordinator_jobs_status_check", sql`${t.status} IN ('waiting','running','finished','failed','awaiting_person','cancelled')`),
  check("coordinator_jobs_priority_check", sql`${t.priority} BETWEEN 1 AND 10`),
  check("coordinator_jobs_attempts_check", sql`${t.maxAttempts} BETWEEN 1 AND 10 AND ${t.attempts} >= 0`),
]);
