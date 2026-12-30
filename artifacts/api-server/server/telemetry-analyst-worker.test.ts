import { describe, expect, it } from "vitest";
import {
  TELEMETRY_ANALYST_AGENT,
  categorizePath,
  categorizeReferer,
  categorizeTrafficBucket,
  evaluateHealthVerdict,
  telemetrySlotKey,
} from "../../../shared/telemetry-statistics";
import {
  RouterTelemetryAccumulator,
  buildWindowSummaryFromRows,
  runTelemetryCategorization,
} from "./telemetry-analyst-worker";
import { assertReferenceOnly } from "./coordinator-jobs";

describe("Website Router -> Worker Telemetry Categorization", () => {
  it("categorizes paths, referrers, and traffic buckets deterministically", () => {
    expect(categorizePath("/")).toBe("landing");
    expect(categorizePath("/ce-se-pipeline")).toBe("core_wls_physics");
    expect(categorizePath("/compression-explorer")).toBe("core_wls_physics");
    expect(categorizePath("/api/*")).toBe("api");
    expect(categorizePath("/otp-login")).toBe("auth_probe");
    expect(categorizePath("/assets/vendor-react.js")).toBe("static_asset");

    expect(categorizeReferer("https://t.co")).toBe("x_twitter");
    expect(categorizeReferer("http://m.facebook.com")).toBe("facebook");
    expect(categorizeReferer("https://spectralmirror.io")).toBe("sister_domains");
    expect(categorizeReferer("https://wnsp.io")).toBe("own_origin");
    expect(categorizeReferer("")).toBe("direct");

    expect(
      categorizeTrafficBucket({ isBot: false, statusCode: 200, country: "US", path: "/" }),
    ).toBe("human_organic");
    expect(
      categorizeTrafficBucket({ isBot: false, statusCode: 200, country: "AU", path: "/" }),
    ).toBe("internal_au");
    expect(
      categorizeTrafficBucket({ isBot: true, botName: "PHP-SCANNER", statusCode: 403, path: "/wp-login.php" }),
    ).toBe("scanner_probe");
    expect(
      categorizeTrafficBucket({ isBot: false, isDatacenter: true, statusCode: 200, path: "/" }),
    ).toBe("datacenter_nonbot");
  });

  it("propagates sanitized signals through the bounded router accumulator without retaining IPs or identities", () => {
    const acc = new RouterTelemetryAccumulator();
    acc.record({
      storedPath: "/compression-explorer",
      storedReferer: "https://t.co",
      statusCode: 200,
      country: "US",
      isBot: false,
      botName: null,
      isDatacenter: false,
    });
    acc.record({
      storedPath: "/wp-admin.php",
      storedReferer: null,
      statusCode: 403,
      country: "CN",
      isBot: true,
      botName: "PHP-SCANNER",
      isDatacenter: false,
    });

    const snap = acc.snapshot(true);
    expect(snap.totalPropagated).toBe(2);
    expect(snap.byTrafficCategory.human_organic).toBe(1);
    expect(snap.byTrafficCategory.scanner_probe).toBe(1);
    expect(snap.byReferralChannel.x_twitter).toBe(1);
    expect(snap.status.s2xx).toBe(1);
    expect(snap.status.blocked403).toBe(1);
    expect(acc.snapshot(false).totalPropagated).toBe(0);
  });

  it("builds legible 24h/7d reports with trend deltas and fixed-code health verdicts", async () => {
    const fakeDb = {
      query: async (sqlText: string) => {
        if (sqlText.includes("48 hours")) {
          return {
            rows: [{ referer: "https://t.co", hits: 10 }],
            rowCount: 1,
          };
        }
        return {
          rows: [
            { path: "/", referer: "https://t.co", status_code: 200, country: "US", is_bot: false, bot_name: null, is_datacenter_ip: false, hits: 25 },
            { path: "/wp-login.php", referer: null, status_code: 403, country: "RU", is_bot: true, bot_name: "PHP-SCANNER", is_datacenter_ip: false, hits: 5 },
          ],
          rowCount: 2,
        };
      },
    };

    const report = await runTelemetryCategorization(fakeDb, { slotKey: "20261219T0015", jobId: "job-1" });
    expect(report.healthVerdict).toBe("HEALTHY");
    expect(report.cadenceMinutes).toBe(15);
    expect(report.workerMeta.agentId).toBe(TELEMETRY_ANALYST_AGENT.agentId);
    expect(report.last24h.humanOrganicHits).toBe(25);
    expect(report.last24h.scannerProbeHits).toBe(5);
    const xChannel = report.last24h.referralChannels.find((c) => c.key === "x_twitter");
    expect(xChannel?.hits).toBe(25);
    expect(xChannel?.delta24h).toBe(15);

    expect(evaluateHealthVerdict({ totalHits: 100, s5xx: 2, scannerProbeHits: 5 }).verdict).toBe("DEGRADED_5XX");
    expect(evaluateHealthVerdict({ totalHits: 1000, s5xx: 0, scannerProbeHits: 600 }).verdict).toBe("ELEVATED_SCANNERS");
  });

  it("produces Coordinator-compliant reference-only slot job refs", () => {
    const slot = telemetrySlotKey(new Date("2026-12-19T01:22:00.000Z"));
    expect(slot).toBe("20261219T0115");
    const refs = assertReferenceOnly({ slot, window: "24h_7d", routerEvents: 42 });
    expect(refs.slot).toBe("20261219T0115");
  });

  it("keeps human referral counts unpolluted by bot traffic", () => {
    const summary = buildWindowSummaryFromRows("24h", [
      { path: "/", referer: "https://t.co", status_code: 200, country: "US", is_bot: false, bot_name: null, is_datacenter_ip: false, hits: 7 },
      { path: "/", referer: "https://t.co", status_code: 200, country: "US", is_bot: true, bot_name: "Googlebot", is_datacenter_ip: true, hits: 99 },
    ]);
    const xChannel = summary.referralChannels.find((c) => c.key === "x_twitter");
    expect(xChannel?.hits).toBe(7);
  });
});
