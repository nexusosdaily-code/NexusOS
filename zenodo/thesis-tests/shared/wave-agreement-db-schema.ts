import { doublePrecision, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";

/**
 * Wave Agreements (see migrations/20261208_wave_agreements.sql for CHECK
 * constraints and the append-only trigger on versions). Participant-only;
 * non-financial: no wallet, balance or fee columns.
 */
export const waveAgreements = pgTable("wave_agreements", {
  id: uuid("id").primaryKey(),
  title: text("title").notNull(),
  creatorId: varchar("creator_id").notNull(),
  status: text("status").notNull().default("drafting"),
  currentVersion: integer("current_version").notNull(),
  finalVersion: integer("final_version"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finalisedAt: timestamp("finalised_at", { withTimezone: true }),
});

export const waveAgreementParticipants = pgTable("wave_agreement_participants", {
  agreementId: uuid("agreement_id").notNull().references(() => waveAgreements.id),
  userId: varchar("user_id").notNull(),
  username: text("username").notNull(),
  waveAddress: text("wave_address").notNull(),
  role: text("role").notNull(),
  position: integer("position").notNull(),
  lastSeenVersion: integer("last_seen_version").notNull().default(0),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  pk: primaryKey({ columns: [t.agreementId, t.userId] }),
  seat: unique("wave_agreement_participants_agreement_id_position_key").on(t.agreementId, t.position),
  byUser: index("wave_agreement_participant_user_idx").on(t.userId, t.agreementId),
}));

export const waveAgreementVersions = pgTable("wave_agreement_versions", {
  agreementId: uuid("agreement_id").notNull().references(() => waveAgreements.id),
  version: integer("version").notNull(),
  authorId: varchar("author_id").notNull(),
  kind: text("kind").notNull(),
  note: text("note").notNull().default(""),
  content: text("content").notNull(),
  contentHash: text("content_hash").notNull(),
  characters: integer("characters").notNull(),
  anchorNm: doublePrecision("anchor_nm").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ pk: primaryKey({ columns: [t.agreementId, t.version] }) }));

export const waveAgreementComments = pgTable("wave_agreement_comments", {
  id: uuid("id").primaryKey(),
  agreementId: uuid("agreement_id").notNull().references(() => waveAgreements.id),
  version: integer("version").notNull(),
  authorId: varchar("author_id").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ ordered: index("wave_agreement_comments_idx").on(t.agreementId, t.createdAt, t.id) }));

export const waveAgreementSignatures = pgTable("wave_agreement_signatures", {
  agreementId: uuid("agreement_id").notNull(),
  version: integer("version").notNull(),
  userId: varchar("user_id").notNull(),
  requestId: uuid("request_id").notNull().unique("wave_agreement_signatures_request_id_key"),
  receiptId: uuid("receipt_id").unique("wave_agreement_signatures_receipt_id_key"),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  clearedAt: timestamp("cleared_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ pk: primaryKey({ columns: [t.agreementId, t.version, t.userId] }) }));

export const waveAgreementChainLinks = pgTable("wave_agreement_chain_links", {
  userId: varchar("user_id").notNull(),
  position: integer("position").notNull(),
  agreementId: uuid("agreement_id").notNull().references(() => waveAgreements.id),
  version: integer("version").notNull(),
  contentHash: text("content_hash").notNull(),
  signerKeyId: text("signer_key_id").notNull(),
  anchorNm: doublePrecision("anchor_nm").notNull(),
  previousAnchorNm: doublePrecision("previous_anchor_nm"),
  previousLinkHash: text("previous_link_hash").notNull(),
  linkHash: text("link_hash").notNull().unique("wave_agreement_chain_links_link_hash_key"),
  linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  pk: primaryKey({ columns: [t.userId, t.position] }),
  once: unique("wave_agreement_chain_links_user_id_agreement_id_key").on(t.userId, t.agreementId),
}));
