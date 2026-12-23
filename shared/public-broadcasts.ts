/**
 * Pure shared contract, validation, and visibility rules for
 * Public Front-Page Broadcasts submitted from P2P File Exchange.
 *
 * Security & privacy boundaries:
 * - Strictly opt-in: private P2P transfers and private Wave Vault files are never
 *   referenced or exposed here.
 * - Admin moderation gate: only rows with `status === "approved"` AND
 *   `expiresAt > now` are publicly visible or publicly streamable.
 * - Isolated App Storage namespace ("public-broadcasts"), capped at 25 MiB.
 */

export const PUBLIC_BROADCAST_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "removed",
] as const;

export type PublicBroadcastStatus = (typeof PUBLIC_BROADCAST_STATUSES)[number];

export const PUBLIC_BROADCAST_TTL_HOURS = [24, 72, 168] as const;
export type PublicBroadcastTtlHours = (typeof PUBLIC_BROADCAST_TTL_HOURS)[number];

export const PUBLIC_BROADCAST_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB
export const PUBLIC_BROADCAST_TITLE_MIN = 3;
export const PUBLIC_BROADCAST_TITLE_MAX = 120;
export const PUBLIC_BROADCAST_MESSAGE_MIN = 1;
export const PUBLIC_BROADCAST_MESSAGE_MAX = 600;
export const PUBLIC_BROADCAST_LINK_MAX = 300;
export const PUBLIC_BROADCAST_REVIEW_NOTE_MAX = 300;
export const PUBLIC_BROADCAST_MAX_PENDING_PER_USER = 3;
export const PUBLIC_BROADCAST_MAX_PUBLIC_LIMIT = 24;

export const PUBLIC_BROADCAST_ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export const PUBLIC_BROADCAST_ALLOWED_EXTENSIONS = new Set([
  ".mp4",
  ".webm",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
]);

export interface PublicBroadcastRecord {
  id: string;
  senderId: string;
  senderName: string;
  title: string;
  message: string;
  linkUrl: string | null;
  filename: string | null;
  mimeType: string | null;
  fileSize: number | null;
  ttlHours: number;
  status: PublicBroadcastStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface PublicBroadcastItem {
  id: string;
  senderName: string;
  title: string;
  message: string;
  linkUrl: string | null;
  filename: string | null;
  mimeType: string | null;
  fileSize: number | null;
  hasMedia: boolean;
  mediaKind: "video" | "image" | null;
  ttlHours: number;
  expiresAt: string;
  createdAt: string;
}

export interface PublicBroadcastValidationResult {
  ok: true;
  title: string;
  message: string;
  linkUrl: string | null;
  ttlHours: PublicBroadcastTtlHours;
}

export interface PublicBroadcastValidationError {
  ok: false;
  error: string;
}

/** Validate optional promotional link — strictly http:// or https:// only. */
export function sanitizePublicBroadcastLink(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "Link URL must be text." };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > PUBLIC_BROADCAST_LINK_MAX) {
    return { ok: false, error: `Link URL must be ${PUBLIC_BROADCAST_LINK_MAX} characters or fewer.` };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Link URL must start with https:// or http://." };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: "Link URL cannot contain embedded credentials." };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: "Link URL is not a valid web address." };
  }
}

export function parsePublicBroadcastTtlHours(raw: unknown): PublicBroadcastTtlHours | null {
  const num = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (num === 24 || num === 72 || num === 168) return num;
  return null;
}

export function validatePublicBroadcastSubmission(input: {
  title: unknown;
  message: unknown;
  linkUrl?: unknown;
  ttlHours: unknown;
  confirmedRights: unknown;
}): PublicBroadcastValidationResult | PublicBroadcastValidationError {
  const confirmed = input.confirmedRights === true || input.confirmedRights === "true" || input.confirmedRights === "1";
  if (!confirmed) {
    return { ok: false, error: "You must confirm that you have the rights to share this broadcast publicly." };
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < PUBLIC_BROADCAST_TITLE_MIN || title.length > PUBLIC_BROADCAST_TITLE_MAX) {
    return {
      ok: false,
      error: `Title must be between ${PUBLIC_BROADCAST_TITLE_MIN} and ${PUBLIC_BROADCAST_TITLE_MAX} characters.`,
    };
  }

  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message.length < PUBLIC_BROADCAST_MESSAGE_MIN || message.length > PUBLIC_BROADCAST_MESSAGE_MAX) {
    return {
      ok: false,
      error: `Message must be between ${PUBLIC_BROADCAST_MESSAGE_MIN} and ${PUBLIC_BROADCAST_MESSAGE_MAX} characters.`,
    };
  }

  const ttlHours = parsePublicBroadcastTtlHours(input.ttlHours);
  if (!ttlHours) {
    return { ok: false, error: "Expiry must be 24 hours, 72 hours, or 7 days (168 hours)." };
  }

  const link = sanitizePublicBroadcastLink(input.linkUrl);
  if (!link.ok) return { ok: false, error: link.error };

  return { ok: true, title, message, linkUrl: link.value, ttlHours };
}

export function isAllowedBroadcastMedia(mimeType: string | undefined, filename: string | undefined): boolean {
  const mime = (mimeType || "").toLowerCase().trim();
  if (!PUBLIC_BROADCAST_ALLOWED_MIME_TYPES.has(mime)) return false;
  if (!filename) return true;
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = filename.slice(dot).toLowerCase();
  return PUBLIC_BROADCAST_ALLOWED_EXTENSIONS.has(ext);
}

export function mediaKindFromMime(mimeType: string | null | undefined): "video" | "image" | null {
  if (!mimeType) return null;
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("image/")) return "image";
  return null;
}

/** Fail-closed check: only approved and unexpired rows are publicly visible. */
export function isBroadcastPubliclyVisible(
  row: { status: string; expiresAt: Date | string },
  nowMs: number = Date.now(),
): boolean {
  if (row.status !== "approved") return false;
  const exp = row.expiresAt instanceof Date ? row.expiresAt.getTime() : Date.parse(row.expiresAt);
  return Number.isFinite(exp) && exp > nowMs;
}

/** Fail-closed media access check: public if approved & unexpired, else sender or admin only. */
export function canReadBroadcastMedia(
  row: { status: string; expiresAt: Date | string; senderId: string },
  caller: { id?: string | null; role?: string | null } | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (isBroadcastPubliclyVisible(row, nowMs)) return true;
  if (!caller || !caller.id) return false;
  if (caller.role === "admin") return true;
  return caller.id === row.senderId;
}

export function computeBroadcastExpiry(ttlHours: PublicBroadcastTtlHours, fromMs: number = Date.now()): Date {
  return new Date(fromMs + ttlHours * 60 * 60 * 1000);
}

export function formatBroadcastTtlLabel(ttlHours: number): string {
  if (ttlHours === 24) return "24 hours";
  if (ttlHours === 72) return "3 days";
  if (ttlHours === 168) return "7 days";
  return `${ttlHours}h`;
}

export function sanitizeHeaderFilename(name: string | null | undefined): string {
  const cleaned = (name || "broadcast-media").replace(/[^\w.\- ]+/g, "_").slice(0, 120).trim();
  return cleaned || "broadcast-media";
}

export const PROMO_PANE_SETTING_KEY = "front_page_promo_pane_visible";

export function parsePromoPaneVisibility(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") return true;
  return raw.trim().toLowerCase() !== "false";
}

export function nextPromoSlideIndex(current: number, total: number, delta: number): number {
  if (!Number.isFinite(total) || total <= 1) return 0;
  const safeCurrent = Number.isFinite(current) ? Math.trunc(current) : 0;
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return ((safeCurrent + safeDelta) % total + total) % total;
}
