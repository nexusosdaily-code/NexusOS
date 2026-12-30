import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";

/**
 * Person-facing prompts produced by Coordinator agents (see
 * migrations/20261208_agent_prompts.sql). References only: an agreement id,
 * a version and a fixed prompt code; one merged row per person per agreement.
 */
export const AGENT_PROMPT_CODES = ["review_new_version", "sign_pending", "signatures_cleared"] as const;
export type AgentPromptCode = typeof AGENT_PROMPT_CODES[number];

export const agentPrompts = pgTable("agent_prompts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  subjectKind: text("subject_kind").notNull(),
  subjectRef: uuid("subject_ref").notNull(),
  promptCode: text("prompt_code").notNull(),
  version: integer("version").notNull(),
  reminders: integer("reminders").notNull().default(0),
  mergedEvents: integer("merged_events").notNull().default(1),
  lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
  dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique("agent_prompts_user_id_subject_kind_subject_ref_key").on(t.userId, t.subjectKind, t.subjectRef),
  index("agent_prompts_open_idx").on(t.userId, t.updatedAt.desc()).where(sql`resolved_at IS NULL AND dismissed_at IS NULL`),
  check("agent_prompts_subject_kind_check", sql`${t.subjectKind} IN ('wave_agreement')`),
  check("agent_prompts_prompt_code_check", sql`${t.promptCode} IN ('review_new_version', 'sign_pending', 'signatures_cleared')`),
  check("agent_prompts_version_check", sql`${t.version} >= 1`),
  check("agent_prompts_reminders_check", sql`${t.reminders} BETWEEN 0 AND 2`),
  check("agent_prompts_merged_events_check", sql`${t.mergedEvents} >= 1`),
]);
