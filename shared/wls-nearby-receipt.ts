import { z } from "zod";
import { OFFLINE_PROFILE, OFFLINE_SOURCE, offlineHash, offlineId } from "./wls-offline";
import { WLS_FILE_MAX_BYTES } from "./wls-file-execution";

const deviceTime = z.number().int().min(0).max(8_640_000_000_000_000);
export const offlineReceiptSchema = z.strictObject({
  id: offlineId, receiptId: offlineId, profile: z.literal(OFFLINE_PROFILE),
  source: z.literal(OFFLINE_SOURCE), name: z.string().min(1).max(128),
  size: z.number().int().min(1).max(WLS_FILE_MAX_BYTES), digest: offlineHash, programHash: offlineHash,
  cycles: z.number().int().min(1).max(2048),
  senderId: z.string().min(1).max(128), recipientId: z.string().min(1).max(128), serverAcceptedAt: z.iso.datetime(),
  deviceReported: z.strictObject({ approved: deviceTime, accepted: deviceTime, verified: deviceTime, acknowledged: deviceTime }),
});
export type OfflineReceipt = z.infer<typeof offlineReceiptSchema>;

export const nearbyReceiptSchema = z.strictObject({
  offline: offlineReceiptSchema,
  block: z.strictObject({
    id: offlineId, number: z.number().int().min(0).max(2147483647), receiptId: offlineId,
    hash: offlineHash, previousHash: offlineHash, commitment: offlineHash,
    integrity: z.enum(["linkage_checked", "unavailable"]),
  }).nullable(),
  canInclude: z.boolean(),
}).refine(({ offline, block, canInclude }) =>
  offline.senderId !== offline.recipientId && (!block || (!canInclude && block.receiptId === offline.receiptId)));
export type NearbyReceipt = z.infer<typeof nearbyReceiptSchema>;
