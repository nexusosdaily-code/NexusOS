import { sql, type SQL } from "drizzle-orm";
import { videoUploads, videoUploadShares } from "@shared/schema";

/**
 * Who can see a Spectral Media Store upload.
 * Public uploads: anyone. Private uploads: the uploader and accounts on the
 * share list. "Private" is an access rule for other users, not encryption:
 * the server still stores the file.
 */
export const VIDEO_VISIBILITIES = ["public", "private"] as const;
export type VideoVisibility = typeof VIDEO_VISIBILITIES[number];
export const MAX_VIDEO_SHARES = 50;

export function parseVideoVisibility(value: unknown): VideoVisibility | null {
  if (value === undefined || value === null || value === "") return "public";
  return value === "public" || value === "private" ? value : null;
}

/** SQL condition for rows the caller may list, stream or read metadata for. */
export function readableVideos(userId?: string | null): SQL {
  if (!userId) return sql`${videoUploads.visibility} = 'public'`;
  return sql`(${videoUploads.visibility} = 'public'
    OR ${videoUploads.uploaderId} = ${userId}
    OR EXISTS (SELECT 1 FROM ${videoUploadShares}
      WHERE ${videoUploadShares.videoId} = ${videoUploads.id}
        AND ${videoUploadShares.recipientUserId} = ${userId}))`;
}

/**
 * Person-to-person sending happens browser to browser, so the server cannot
 * stop someone forwarding bytes they can already watch. This rule decides
 * where we offer the Send button: anyone for public uploads, only the uploader
 * for private ones.
 */
export function canOfferP2PSend(video: { visibility: string; uploaderId: string }, userId?: string | null) {
  if (!userId) return false;
  return video.visibility === "public" || video.uploaderId === userId;
}
