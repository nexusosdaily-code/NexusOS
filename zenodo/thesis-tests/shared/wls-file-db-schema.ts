import { pgTable, uuid, varchar, jsonb, text, timestamp, bigserial, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { WlsFileOperation } from "./wls-file-execution";

export const wlsFileOperations = pgTable("wls_file_operations", {
  id: uuid("id").primaryKey(),
  senderId: varchar("sender_id").notNull(),
  recipientId: varchar("recipient_id").notNull(),
  body: jsonb("body").$type<WlsFileOperation>().notNull(),
  binding: text("binding").notNull(),
  ackSecret: text("ack_secret").notNull(),
  commitmentNonce: text("commitment_nonce").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  sender: index("wls_file_sender_created_idx").on(table.senderId, table.createdAt.desc(), table.id),
  recipient: index("wls_file_recipient_created_idx").on(table.recipientId, table.createdAt.desc(), table.id),
  receipt: index("wls_file_receipt_lookup_idx").on(sql`(${table.body}->>'receiptId')`),
}));
export const wlsFileSignals = pgTable("wls_file_signals", {
  sequence: bigserial("sequence", { mode: "number" }).primaryKey(),
  operationId: uuid("operation_id").notNull().references(() => wlsFileOperations.id),
  senderId: varchar("sender_id").notNull(),
  body: jsonb("body").notNull(),
}, table => ({
  cursor: index("wls_file_signal_cursor_idx").on(table.operationId, table.sequence),
}));
export const wlsFileInvites = pgTable("wls_file_invites", {
  recipientId: varchar("recipient_id").primaryKey(),
  waveAddress: text("wave_address").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
