import { describe, it, expect } from "vitest";
import {
  canReadBroadcastMedia,
  computeBroadcastExpiry,
  formatBroadcastTtlLabel,
  isAllowedBroadcastMedia,
  isBroadcastPubliclyVisible,
  mediaKindFromMime,
  nextPromoSlideIndex,
  parsePromoPaneVisibility,
  parsePublicBroadcastTtlHours,
  sanitizeHeaderFilename,
  sanitizePublicBroadcastLink,
  validatePublicBroadcastSubmission,
} from "@shared/public-broadcasts";

describe("shared/public-broadcasts validation & fail-closed access", () => {
  it("validates a well-formed submission with optional https link and TTL", () => {
    const res = validatePublicBroadcastSubmission({
      title: "NexusOS Community Showcase",
      message: "Join our WavelengthScript live demo this weekend.",
      linkUrl: "https://wnsp.io/campaign",
      ttlHours: 72,
      confirmedRights: true,
    });
    expect(res).toEqual({
      ok: true,
      title: "NexusOS Community Showcase",
      message: "Join our WavelengthScript live demo this weekend.",
      linkUrl: "https://wnsp.io/campaign",
      ttlHours: 72,
    });
  });

  it("rejects submissions without explicit ownership/rights confirmation", () => {
    const res = validatePublicBroadcastSubmission({
      title: "Valid Title",
      message: "Valid message",
      ttlHours: 24,
      confirmedRights: false,
    });
    expect(res.ok).toBe(false);
  });

  it("rejects unsafe link protocols and embedded credentials", () => {
    expect(sanitizePublicBroadcastLink("javascript:alert(1)").ok).toBe(false);
    expect(sanitizePublicBroadcastLink("data:text/html,<h1>x</h1>").ok).toBe(false);
    expect(sanitizePublicBroadcastLink("https://user:pass@example.com").ok).toBe(false);
    expect(sanitizePublicBroadcastLink("   ")).toEqual({ ok: true, value: null });
    expect(sanitizePublicBroadcastLink("https://wnsp.io")).toEqual({ ok: true, value: "https://wnsp.io/" });
  });

  it("enforces TTL allowlist (24h, 72h, 168h)", () => {
    expect(parsePublicBroadcastTtlHours(24)).toBe(24);
    expect(parsePublicBroadcastTtlHours("72")).toBe(72);
    expect(parsePublicBroadcastTtlHours(168)).toBe(168);
    expect(parsePublicBroadcastTtlHours(12)).toBeNull();
    expect(parsePublicBroadcastTtlHours(720)).toBeNull();
    expect(parsePublicBroadcastTtlHours("abc")).toBeNull();
    expect(formatBroadcastTtlLabel(24)).toBe("24 hours");
    expect(formatBroadcastTtlLabel(72)).toBe("3 days");
    expect(formatBroadcastTtlLabel(168)).toBe("7 days");
  });

  it("enforces strict MIME + extension allowlist for public broadcast media", () => {
    expect(isAllowedBroadcastMedia("video/mp4", "promo.mp4")).toBe(true);
    expect(isAllowedBroadcastMedia("video/webm", "clip.webm")).toBe(true);
    expect(isAllowedBroadcastMedia("image/png", "banner.png")).toBe(true);
    expect(isAllowedBroadcastMedia("image/jpeg", "flyer.jpg")).toBe(true);
    expect(isAllowedBroadcastMedia("image/webp", "card.webp")).toBe(true);
    expect(isAllowedBroadcastMedia("image/gif", "anim.gif")).toBe(true);

    // Unsafe / non-allowlisted types rejected
    expect(isAllowedBroadcastMedia("image/svg+xml", "xss.svg")).toBe(false);
    expect(isAllowedBroadcastMedia("text/html", "index.html")).toBe(false);
    expect(isAllowedBroadcastMedia("application/javascript", "a.js")).toBe(false);
    expect(isAllowedBroadcastMedia("video/mp4", "disguised.html")).toBe(false);
    expect(mediaKindFromMime("video/mp4")).toBe("video");
    expect(mediaKindFromMime("image/png")).toBe("image");
    expect(mediaKindFromMime("application/pdf")).toBeNull();
  });

  it("enforces fail-closed public visibility (only approved & unexpired)", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    const future = new Date(now + 60_000);
    const past = new Date(now - 1_000);

    expect(isBroadcastPubliclyVisible({ status: "approved", expiresAt: future }, now)).toBe(true);
    expect(isBroadcastPubliclyVisible({ status: "approved", expiresAt: past }, now)).toBe(false);
    expect(isBroadcastPubliclyVisible({ status: "pending", expiresAt: future }, now)).toBe(false);
    expect(isBroadcastPubliclyVisible({ status: "rejected", expiresAt: future }, now)).toBe(false);
    expect(isBroadcastPubliclyVisible({ status: "removed", expiresAt: future }, now)).toBe(false);
  });

  it("enforces fail-closed media streaming access (public only if approved & unexpired, else sender or role==='admin')", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    const future = new Date(now + 60_000);
    const past = new Date(now - 1_000);

    const pendingRow = { status: "pending", expiresAt: future, senderId: "user-1" };
    const expiredApprovedRow = { status: "approved", expiresAt: past, senderId: "user-1" };
    const liveApprovedRow = { status: "approved", expiresAt: future, senderId: "user-1" };

    // Anonymous caller
    expect(canReadBroadcastMedia(liveApprovedRow, null, now)).toBe(true);
    expect(canReadBroadcastMedia(pendingRow, null, now)).toBe(false);
    expect(canReadBroadcastMedia(expiredApprovedRow, null, now)).toBe(false);

    // Unrelated signed-in user
    expect(canReadBroadcastMedia(pendingRow, { id: "user-2", role: "user" }, now)).toBe(false);
    expect(canReadBroadcastMedia(expiredApprovedRow, { id: "user-2", role: "user" }, now)).toBe(false);

    // Sender can preview own pending/expired item
    expect(canReadBroadcastMedia(pendingRow, { id: "user-1", role: "user" }, now)).toBe(true);
    expect(canReadBroadcastMedia(expiredApprovedRow, { id: "user-1", role: "user" }, now)).toBe(true);

    // Strict role === "admin" can preview pending/expired items
    expect(canReadBroadcastMedia(pendingRow, { id: "admin-1", role: "admin" }, now)).toBe(true);
    expect(canReadBroadcastMedia(expiredApprovedRow, { id: "admin-1", role: "admin" }, now)).toBe(true);
  });

  it("computes expiry timestamps and sanitizes download header filenames safely", () => {
    const base = Date.parse("2026-12-20T00:00:00Z");
    expect(computeBroadcastExpiry(24, base).toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(computeBroadcastExpiry(72, base).toISOString()).toBe("2026-12-23T00:00:00.000Z");
    expect(computeBroadcastExpiry(168, base).toISOString()).toBe("2026-12-27T00:00:00.000Z");
    expect(sanitizeHeaderFilename('evil"\r\nfilename.mp4')).toBe("evil_filename.mp4");
    expect(sanitizeHeaderFilename("")).toBe("broadcast-media");
  });

  it("parses front-page promo pane visibility and wraps carousel slide indices safely", () => {
    expect(parsePromoPaneVisibility(undefined)).toBe(true);
    expect(parsePromoPaneVisibility(null)).toBe(true);
    expect(parsePromoPaneVisibility("true")).toBe(true);
    expect(parsePromoPaneVisibility("false")).toBe(false);
    expect(parsePromoPaneVisibility(" FALSE ")).toBe(false);

    expect(nextPromoSlideIndex(0, 1, 1)).toBe(0);
    expect(nextPromoSlideIndex(0, 3, 1)).toBe(1);
    expect(nextPromoSlideIndex(2, 3, 1)).toBe(0);
    expect(nextPromoSlideIndex(0, 3, -1)).toBe(2);
  });
});
