// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Shared Telemetry Propagation, Evaluation & Categorization Contracts.
 *
 * Privacy boundary:
 * - Only coarse, sanitized categories and aggregate counts pass through this
 *   pipeline (zero raw IPs, zero user IDs, zero Ψ wave addresses, zero query
 *   strings, zero free-form user text).
 * - Health verdicts use a fixed allowlist of codes, never raw error messages.
 */

export const TELEMETRY_ANALYST_AGENT = {
  agentId: "telemetry_analyst",
  displayName: "Telemetry Analyst",
  band: "KERNEL",
  psiChannel: "Ψ(92,14,H)",
  channelNm: 667.5,
  cadenceMs: 15 * 60_000, // 15-minute slot-keyed cadence
} as const;

export const TELEMETRY_JOB_KIND = "telemetry_categorize" as const;

export type TrafficCategory =
  | "human_organic"
  | "internal_au"
  | "search_social_bot"
  | "scanner_probe"
  | "datacenter_nonbot";

export type PageCategory =
  | "landing"
  | "core_wls_physics"
  | "docs_guides"
  | "api"
  | "auth_probe"
  | "static_asset"
  | "other";

export type ReferralChannel =
  | "x_twitter"
  | "facebook"
  | "instagram"
  | "google_search"
  | "sister_domains"
  | "direct"
  | "own_origin"
  | "other";

export type TelemetryHealthVerdict =
  | "HEALTHY"
  | "ELEVATED_SCANNERS"
  | "DEGRADED_5XX";

export interface CategoryStat {
  readonly key: string;
  readonly label: string;
  readonly hits: number;
  readonly sharePct: number;
}

export interface ReferralStat extends CategoryStat {
  readonly prevHits24h?: number;
  readonly delta24h?: number;
}

export interface CountryStat {
  readonly country: string;
  readonly hits: number;
  readonly sharePct: number;
}

export interface StatusClassBreakdown {
  readonly s2xx: number;
  readonly s3xx: number;
  readonly s4xx: number;
  readonly s5xx: number;
  readonly blocked403: number;
  readonly notFound404: number;
}

export interface LiveRouterBufferSnapshot {
  readonly sinceIso: string;
  readonly totalPropagated: number;
  readonly byTrafficCategory: Record<TrafficCategory, number>;
  readonly byPageCategory: Record<PageCategory, number>;
  readonly byReferralChannel: Record<ReferralChannel, number>;
  readonly status: StatusClassBreakdown;
}

export interface TelemetryWindowSummary {
  readonly windowLabel: "24h" | "7d";
  readonly totalHits: number;
  readonly humanOrganicHits: number;
  readonly internalAuHits: number;
  readonly botHits: number;
  readonly scannerProbeHits: number;
  readonly datacenterHits: number;
  readonly status: StatusClassBreakdown;
  readonly trafficCategories: readonly CategoryStat[];
  readonly pageCategories: readonly PageCategoryStat[];
  readonly referralChannels: readonly ReferralStat[];
  readonly topCountries: readonly CountryStat[];
}

export interface PageCategoryStat {
  readonly key: PageCategory;
  readonly label: string;
  readonly hits: number;
  readonly sharePct: number;
}

export interface TelemetryStatisticsReport {
  readonly generatedAt: string;
  readonly slotKey: string;
  readonly cadenceMinutes: number;
  readonly healthVerdict: TelemetryHealthVerdict;
  readonly healthSummary: string;
  readonly liveRouterBuffer: LiveRouterBufferSnapshot;
  readonly last24h: TelemetryWindowSummary;
  readonly last7d: TelemetryWindowSummary;
  readonly workerMeta: {
    readonly agentId: string;
    readonly psiChannel: string;
    readonly lastJobId: string | null;
    readonly lastRunMs: number;
    readonly jobsCompleted: number;
  };
}

export const TRAFFIC_CATEGORY_LABELS: Record<TrafficCategory, string> = {
  human_organic: "Organic Human (Non-AU)",
  internal_au: "Internal / AU Residential",
  search_social_bot: "Search & Social Bots",
  scanner_probe: "Scanners & Blocked Probes",
  datacenter_nonbot: "Datacenter (Non-Bot)",
};

export const PAGE_CATEGORY_LABELS: Record<PageCategory, string> = {
  landing: "Landing (/)",
  core_wls_physics: "Core WLS & Physics Pages",
  docs_guides: "Docs, Guides & Specs",
  api: "API Endpoints (/api/*)",
  auth_probe: "Auth & Login Probes",
  static_asset: "Static JS/CSS/Assets",
  other: "Other Pages",
};

export const REFERRAL_CHANNEL_LABELS: Record<ReferralChannel, string> = {
  x_twitter: "X (t.co)",
  facebook: "Facebook",
  instagram: "Instagram",
  google_search: "Google Search",
  sister_domains: "Sister Domains",
  direct: "Direct / No Referrer",
  own_origin: "Internal (wnsp.io)",
  other: "Other External",
};

const CORE_WLS_PREFIXES = [
  "/ce-se-pipeline",
  "/wnsp-vm",
  "/wavelength-lang",
  "/ce-code-writer",
  "/compression-explorer",
  "/oscillating-quanta",
  "/hardware-lab",
  "/hardware-spec",
  "/universal-",
  "/unified-compression",
  "/matter-protocol",
  "/element-catalogue",
  "/standing-wave-trap",
  "/lossless-channel",
  "/resonance-cavity",
  "/polariton-exchange",
  "/the-",
  "/cosmic-lattice",
  "/spectral-",
  "/wave-vault",
  "/p2p",
];

const AUTH_PROBE_PREFIXES = [
  "/login",
  "/auth",
  "/sign-in",
  "/signin",
  "/otp-login",
  "/account/login",
  "/wp-",
  "/cgi-bin",
  "/.env",
  "/.git",
];

const SISTER_HOSTS = new Set([
  "spectralmirror.io",
  "lambdagate.io",
  "nexussdk.io",
  "wls-verify.live",
]);

/** Categorizes a sanitized request path into a fixed legible PageCategory. */
export function categorizePath(rawPath: string | null | undefined): PageCategory {
  const p = (rawPath ?? "").trim().toLowerCase();
  if (!p || p === "/") return "landing";
  if (p.startsWith("/api/") || p === "/api") return "api";
  if (
    p.startsWith("/assets/") ||
    p.endsWith(".js") ||
    p.endsWith(".css") ||
    p.endsWith(".png") ||
    p.endsWith(".svg") ||
    p.endsWith(".ico") ||
    p.endsWith(".woff2")
  ) {
    return "static_asset";
  }
  if (AUTH_PROBE_PREFIXES.some((prefix) => p.startsWith(prefix)) || p.endsWith(".php")) {
    return "auth_probe";
  }
  if (CORE_WLS_PREFIXES.some((prefix) => p.startsWith(prefix))) {
    return "core_wls_physics";
  }
  if (p.includes("guide") || p.includes("doc") || p.includes("paper") || p.includes("privacy") || p.includes("terms")) {
    return "docs_guides";
  }
  return "other";
}

/** Categorizes a sanitized referrer origin/URL into a fixed ReferralChannel. */
export function categorizeReferer(rawReferer: string | null | undefined): ReferralChannel {
  const r = (rawReferer ?? "").trim().toLowerCase();
  if (!r) return "direct";
  let host = "";
  try {
    host = new URL(r.startsWith("http") ? r : `https://${r}`).hostname.replace(/^www\./, "");
  } catch {
    host = r.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  }
  if (!host) return "direct";
  if (host === "wnsp.io" || host.endsWith(".wnsp.io") || host === "wnsp.tech" || host.endsWith(".wnsp.tech")) {
    return "own_origin";
  }
  if (host === "t.co" || host === "x.com" || host === "twitter.com" || host.endsWith(".twitter.com")) {
    return "x_twitter";
  }
  if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.me" || host === "l.facebook.com") {
    return "facebook";
  }
  if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    return "instagram";
  }
  if (host === "google.com" || host.endsWith(".google.com") || host.startsWith("google.")) {
    return "google_search";
  }
  if (SISTER_HOSTS.has(host)) {
    return "sister_domains";
  }
  return "other";
}

/** Categorizes one sanitized request signal into a TrafficCategory. */
export function categorizeTrafficBucket(input: {
  isBot: boolean;
  botName?: string | null;
  isDatacenter?: boolean;
  statusCode: number;
  country?: string | null;
  path?: string | null;
}): TrafficCategory {
  const botLabel = (input.botName ?? "").toUpperCase();
  const pageCat = categorizePath(input.path);
  const isBlockedOrScanner =
    input.statusCode === 403 ||
    botLabel.startsWith("PHP-SCANNER") ||
    botLabel.startsWith("BLOCKED-") ||
    botLabel.startsWith("HONEYPOT") ||
    (input.statusCode === 404 && pageCat === "auth_probe");

  if (isBlockedOrScanner) return "scanner_probe";
  if (input.isBot) return "search_social_bot";
  if (input.isDatacenter) return "datacenter_nonbot";
  if ((input.country ?? "").trim().toUpperCase() === "AU") return "internal_au";
  return "human_organic";
}

/** Evaluates coarse health verdict from 24h status counts (fixed allowlisted codes). */
export function evaluateHealthVerdict(input: {
  totalHits: number;
  s5xx: number;
  scannerProbeHits: number;
}): { verdict: TelemetryHealthVerdict; summary: string } {
  if (input.s5xx > 0) {
    return {
      verdict: "DEGRADED_5XX",
      summary: `Detected ${input.s5xx} server 5xx response${input.s5xx === 1 ? "" : "s"} in the last 24h; inspect API health.`,
    };
  }
  const scannerShare = input.totalHits > 0 ? input.scannerProbeHits / input.totalHits : 0;
  if (input.scannerProbeHits >= 500 && scannerShare >= 0.5) {
    return {
      verdict: "ELEVATED_SCANNERS",
      summary: `Zero 5xx errors; elevated automated scanner/probe traffic (${Math.round(scannerShare * 100)}% of 24h hits) is being blocked cleanly.`,
    };
  }
  return {
    verdict: "HEALTHY",
    summary: `Zero 5xx errors across ${input.totalHits.toLocaleString()} requests in the last 24h; traffic routing and blocks are operating normally.`,
  };
}

/** Builds a deterministic 15-minute UTC slot key, e.g. `20261219T0015`. */
export function telemetrySlotKey(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const mo = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const h = String(date.getUTCHours()).padStart(2, "0");
  const m = String(Math.floor(date.getUTCMinutes() / 15) * 15).padStart(2, "0");
  return `${y}${mo}${d}T${h}${m}`;
}

export function roundSharePct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}
