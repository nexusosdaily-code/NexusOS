import { sql } from "drizzle-orm";
import { pgTable, varchar, text, bigint, smallint, boolean, timestamp, uniqueIndex, index, check } from "drizzle-orm/pg-core";
export function defineWaveVaultTables(users: any) {
  const waveVaultFiles = pgTable("wave_vault_files", {
    id: varchar("id", {length:36}).primaryKey(),
    ownerId: varchar("owner_id", {length:36}).notNull().references(()=>users.id),
    ownerWave: text("owner_wave").notNull(),
    uri: text("uri").notNull().unique(),
    name: text("name").notNull(), folder: text("folder").notNull().default(""),
    mediaType: text("media_type").notNull().default("application/octet-stream"),
    size: bigint("size",{mode:"number"}).notNull(),
    sha256: varchar("sha256",{length:64}), generation: text("generation"),
    status: text("status").notNull().default("pending"),
    lockedDetails: text("locked_details"),
    /** Locked files: encryption version label read from the first stored bytes (1 or 2). */
    encryptionVersion: smallint("encryption_version"),
    /** Storage object holding the bytes when an upgrade replaced them; null means the file id. */
    blobId: varchar("blob_id", {length:36}),
    /** Lane check over the stored SHA-256, saved with it; null on older files. */
    laneTag: varchar("lane_tag", {length:32}),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at").notNull(),
  }, t=>[
    index("wave_vault_owner_idx").on(t.ownerId,t.status),
    check("wave_vault_size_valid",sql`${t.size}>=0 AND ${t.size}<=268435456`),
    check("wave_vault_status_valid",sql`${t.status} IN ('pending','uploading','ready','failed','deleting','deleted')`),
    check("wave_vault_encryption_version_valid",sql`${t.encryptionVersion} IS NULL OR ${t.encryptionVersion} IN (1,2)`),
    check("wave_vault_ready_integrity",sql`${t.status}<>'ready' OR (${t.sha256} IS NOT NULL AND ${t.generation} IS NOT NULL)`),
  ]);
  const waveVaultGrants = pgTable("wave_vault_grants", {
    fileId: varchar("file_id",{length:36}).notNull().references(()=>waveVaultFiles.id,{onDelete:"cascade"}),
    userId: varchar("user_id",{length:36}).notNull().references(()=>users.id),
    waveAddress: text("wave_address").notNull(),
    keyWrap: text("key_wrap"),
    detailsKeyWrap: text("details_key_wrap"),
    /** Locked file shared before the recipient published a key; the owner's device completes it. */
    waitingForKey: boolean("waiting_for_key").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },t=>[uniqueIndex("wave_vault_grant_unique").on(t.fileId,t.userId),index("wave_vault_grantee_idx").on(t.userId),
    index("wave_vault_grants_waiting_idx").on(t.fileId).where(sql`${t.waitingForKey}`)]);
  const waveVaultPqBundles = pgTable("wave_vault_pq_bundles", {
    userId: varchar("user_id", { length: 36 }).primaryKey().references(() => users.id, { onDelete: "cascade" }),
    bundleJson: text("bundle_json").notNull(),
    deviceAddress: varchar("device_address", { length: 80 }).notNull(),
    signerKeyId: varchar("signer_key_id", { length: 64 }).notNull(),
    kemKeyId: varchar("kem_key_id", { length: 64 }).notNull(),
    /** Optional WLS_PQ_DEVICE_BUNDLE/2 (X-Wing) for the same device key. */
    bundleV2Json: text("bundle_v2_json"),
    kemKeyIdV2: varchar("kem_key_id_v2", { length: 64 }),
    publishedAt: timestamp("published_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  });
  /** Only that a public key was ever published, and the last deliberate unpublish. No key material. */
  const waveVaultPqPublishHistory = pgTable("wave_vault_pq_publish_history", {
    userId: varchar("user_id", { length: 36 }).primaryKey().references(() => users.id, { onDelete: "cascade" }),
    firstPublishedAt: timestamp("first_published_at").notNull().defaultNow(),
    unpublishedAt: timestamp("unpublished_at"),
  });
  /** Owner-chosen version 2 upgrade: new bytes stored separately until the switch is confirmed. */
  const waveVaultReplacements = pgTable("wave_vault_replacements", {
    id: varchar("id",{length:36}).primaryKey(),
    fileId: varchar("file_id",{length:36}).notNull().references(()=>waveVaultFiles.id,{onDelete:"cascade"}),
    ownerId: varchar("owner_id",{length:36}).notNull().references(()=>users.id),
    mediaType: text("media_type").notNull(),
    size: bigint("size",{mode:"number"}).notNull(),
    sha256: varchar("sha256",{length:64}), generation: text("generation"),
    status: text("status").notNull().default("pending"),
    oldBlobId: varchar("old_blob_id",{length:36}), oldGeneration: text("old_generation"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at").notNull(),
  }, t=>[
    index("wave_vault_replacements_owner_idx").on(t.ownerId,t.status),
    index("wave_vault_replacements_file_idx").on(t.fileId),
    check("wave_vault_replacements_size_check",sql`${t.size}>=0 AND ${t.size}<=268435456`),
    check("wave_vault_replacements_status_check",sql`${t.status} IN ('pending','uploading','uploaded','retiring','abandoned','done')`),
  ]);
  return {waveVaultFiles,waveVaultGrants,waveVaultPqBundles,waveVaultPqPublishHistory,waveVaultReplacements};
}
