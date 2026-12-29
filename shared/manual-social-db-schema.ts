import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

type UserTable = { id: any }; // The shared users table supplies the varchar primary key.
const time = (name: string) => timestamp(name, { withTimezone: true });
export function defineManualSocialTables(users: UserTable) {
  const manualSocialConnect = pgTable("manual_social_connect", {
    state: text("state").primaryKey(),
    ownerId: varchar("owner_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    provider: text("provider").notNull(),
    verifier: text("verifier").notNull(),
    version: uuid("version").notNull(),
    expiresAt: time("expires_at").notNull(),
  }, t => [uniqueIndex("manual_social_connect_owner_provider").on(t.ownerId,t.provider), index("manual_social_connect_expiry").on(t.expiresAt)]);
  const manualSocialAccounts = pgTable("manual_social_accounts", {
    id: uuid("id").primaryKey(), revision: uuid("revision").notNull(),
    ownerId: varchar("owner_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), externalId: text("external_id").notNull(),
    label: text("label").notNull(), credential: text("credential").notNull(),
    connectedAt: time("connected_at").notNull().defaultNow(),
  }, t => [uniqueIndex("manual_social_accounts_owner_peer").on(t.ownerId,t.provider,t.externalId)]);
  const manualSocialJobs = pgTable("manual_social_jobs", {
    id: uuid("id").primaryKey(), ownerId: varchar("owner_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").notNull(), accountRevision: uuid("account_revision").notNull(),
    externalId: text("external_id").notNull(), provider: text("provider").notNull(), accountLabel: text("account_label").notNull(),
    draftId: uuid("draft_id").notNull(), fileName: text("file_name").notNull(), digest: text("digest").notNull(),
    byteSize: integer("byte_size").notNull(),
    visibility: text("visibility").notNull(), state: text("state").notNull(), message: text("message").notNull(),
    version: uuid("version").notNull(), publishClaimed: boolean("publish_claimed").notNull().default(false),
    handle: text("handle"), mediaId: text("media_id"), resultUrl: text("result_url"),
    updatedAt: time("updated_at").notNull().defaultNow(),
  }, t => [uniqueIndex("manual_social_jobs_exact_media").on(t.ownerId,t.provider,t.externalId,t.digest),
    index("manual_social_jobs_owner_updated").on(t.ownerId,t.updatedAt)]);
  return { manualSocialConnect, manualSocialAccounts, manualSocialJobs };
}
