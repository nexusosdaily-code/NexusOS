import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import type { BuildAssetBinding } from "./wls-build-contract";

export const wlsBuildReceipts = pgTable("wls_build_receipts", {
  id: uuid("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  requestId: uuid("request_id").notNull(),
  sourceDigest: text("source_digest").notNull(),
  profile: text("profile").notNull(),
  programDigest: text("program_digest").notNull(),
  resultDigest: text("result_digest").notNull(),
  cycles: integer("cycles").notNull(),
  nonce: text("nonce").notNull(),
  publicId: uuid("public_id").unique("wls_build_receipts_public_id_key"),
  publicBlockId: varchar("public_block_id", { length: 36 }).unique("wls_build_receipts_public_block_id_key"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  assetManifest: jsonb("asset_manifest").$type<BuildAssetBinding[]>(),
}, table => ({
  action: unique("wls_build_receipts_owner_id_request_id_key").on(table.ownerId, table.requestId),
  recent: index("wls_build_owner_recent_idx").on(table.ownerId, table.recordedAt.desc(), table.id),
}));

export const wlsBuildAssets = pgTable("wls_build_assets", {
  id: uuid("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  requestId: uuid("request_id").notNull(),
  size: integer("size").notNull(),
  digest: text("digest").notNull(),
  state: text("state").notNull().default("pending"),
  objectId: uuid("object_id"),
  generation: text("generation"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => ({
  owner: index("wls_build_assets_owner_idx").on(table.ownerId, table.requestId),
  expiry: index("wls_build_assets_expiry_idx").on(table.expiresAt, table.id),
}));
