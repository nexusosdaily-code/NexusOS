import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";

/** Private, owner-only contract signature records. Contract text is never stored. */
export const wlsContractSignatures = pgTable("wls_contract_signatures", {
  id: uuid("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  requestId: uuid("request_id").notNull(),
  contentHash: text("content_hash").notNull(),
  contentBytes: integer("content_bytes").notNull(),
  signedRecord: jsonb("signed_record").notNull(),
  publicRecord: jsonb("public_record").notNull(),
  opening: text("opening").notNull(),
  publicBlockId: varchar("public_block_id", { length: 36 }).notNull().unique("wls_contract_signatures_public_block_id_key"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  action: unique("wls_contract_signatures_owner_id_request_id_key").on(table.ownerId, table.requestId),
  recent: index("wls_contract_owner_recent_idx").on(table.ownerId, table.recordedAt.desc(), table.id),
}));
