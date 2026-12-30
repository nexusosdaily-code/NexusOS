import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { trafficLogPath, trafficLogReferer } from "./traffic-log-privacy";
import { TRAFFIC_UA_ENGINE_ABSENT, trafficLogUserAgent } from "./traffic-user-agent";

const trafficFixture = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
}));
vi.mock("./db", () => ({
  db: {
    insert: () => ({
      values: async (row: Record<string, unknown>) => { trafficFixture.rows.push(row); },
    }),
    execute: async () => [],
    select: () => ({ from: async () => [] }),
  },
}));
vi.mock("@shared/schema", () => ({
  trafficLogs: "trafficLogs", probeCounters: "probeCounters",
}));
vi.mock("./geoip-enricher", () => ({
  ipCountryCache: new Map(), ipHostingCache: new Map(),
}));
vi.mock("./honeypot", () => ({ isHoneypotPath: () => false }));
vi.mock("./telegram-bot", () => ({ sendProbeAlert: vi.fn() }));

describe("routine traffic record privacy", () => {
  it.each([
    "/api/wave-vault/private-file-id/content?token=private-token",
    "/api/p2p/live/private-room-id",
    "/api/streams/private-room-id?recipient=private-wave",
    "/API/Wave-Vault/private-filename.mp4",
    "/%61pi/%77ave-vault/private-file-id",
    "//api//wave-vault/private-file-id",
    "/api\\wave-vault\\private-file-id",
    "/api/wave-vault/%E0%A4%A/private-file-id",
    "/api",
  ])("does not retain private API path data from %s", path => {
    expect(trafficLogPath(path)).toBe("/api/*");
  });

  it.each(["/", "/streaming", "/live-guide", "/wp-login.php", "/.git/config"])(
    "preserves the public page or probe label %s", path => {
      expect(trafficLogPath(path)).toBe(path);
    },
  );

  it("drops query/fragment data from public-page labels", () => {
    expect(trafficLogPath("/streaming?invite=private-value#private-key")).toBe("/streaming");
    expect(trafficLogPath("/streaming%3Finvite=private-value")).toBe("/streaming");
    expect(trafficLogPath("/streaming%23private-key")).toBe("/streaming");
  });

  it.each([
    "https://wnsp.io/api/wave-vault/private-file-id?token=private-token#key",
    "https://user:password@wnsp.io/streaming?room=private-room",
    "https://wnsp.io/workspace/private-owner/private-file",
  ])("keeps only the referrer origin from %s", value => {
    expect(trafficLogReferer(value)).toBe("https://wnsp.io");
  });

  it.each(["", "not-a-url/private-data", "javascript:private-data", "data:text/plain,private-data", "wnsp://private-owner/file"])(
    "does not persist an unparseable or non-web referrer %s", value => {
      expect(trafficLogReferer(value)).toBeNull();
    },
  );

  it("preserves external origin/port without its path or credentials", () => {
    expect(trafficLogReferer("https://user:pass@example.test:8443/private?key=value"))
      .toBe("https://example.test:8443");
  });

  it("bounds retained labels", () => {
    expect(trafficLogPath("/" + "a".repeat(1000))).toHaveLength(500);
  });

  it("uses minimised fields in every traffic insert without replacing blocking inputs", () => {
    const source = readFileSync(new URL("./traffic-logger.ts", import.meta.url), "utf8");
    expect(source.match(/db\.insert\(trafficLogs\)\.values\(\{/g)).toHaveLength(4);
    expect(source.match(/path:\s+storedPath,/g)).toHaveLength(4);
    expect(source.match(/referer:\s+storedReferer,/g)).toHaveLength(4);
    expect(source.match(/userAgent:\s+storedUserAgent,/g)).toHaveLength(4);
    expect(source).toContain("isBlockedReferrer(referer)");
    expect(source).toContain("isForbiddenRequestPath(");
    expect(source).toContain('recordProbe(refererProbes, referer, "referer", now)');
  });
});

describe("actual traffic middleware persistence", () => {
  beforeEach(() => { trafficFixture.rows.length = 0; });

  it.each([
    { ua: "HeadlessChrome/123 credential=FixtureSecret", dc: false, honeypot: false, name: "Headless-Chrome" },
    { ua: "x".repeat(501) + " Puppeteer credential=FixtureSecret", dc: false, honeypot: false, name: "Automation-Puppeteer" },
    { ua: "FixtureScript credential=FixtureSecret", dc: true, honeypot: false, name: "Cloud-Datacenter-NonBrowser" },
    { ua: "FixtureScript credential=FixtureSecret", dc: false, honeypot: true, name: "HONEYPOT:Unknown" },
    { ua: "x".repeat(501) + " Chrome/123 credential=FixtureSecret", dc: true, honeypot: false, name: null },
  ])("preserves bot decisions before minimising fixture %#", async ({ ua, dc, honeypot, name }) => {
    const { trafficLoggerMiddleware, _testSetDynamicBlockSnapshot } = await import("./traffic-logger");
    const { ipHostingCache } = await import("./geoip-enricher");
    _testSetDynamicBlockSnapshot({ referers: new Set(), uas: new Set() });
    ipHostingCache.set("192.0.2.10", dc);
    let finish: (() => void) | undefined;
    trafficLoggerMiddleware({
      path: "/", originalUrl: "/", method: "GET",
      headers: { "user-agent": ua }, socket: { remoteAddress: "192.0.2.10" },
    } as any, {
      statusCode: 200, locals: { honeypotHit: honeypot },
      on: (_event: string, callback: () => void) => { finish = callback; },
    } as any, vi.fn());
    finish!();
    await vi.waitFor(() => expect(trafficFixture.rows).toHaveLength(1));
    expect(trafficFixture.rows[0]).toMatchObject({
      userAgent: trafficLogUserAgent(ua), isBot: name !== null,
      botName: name, isDatacenterIp: dc,
    });
    expect(JSON.stringify(trafficFixture.rows)).not.toContain("FixtureSecret");
    ipHostingCache.clear();
  });

  const cases = ["ordinary", "referrer-block", "path-block", "ua-block"].flatMap(branch =>
    [
      "Private-Test-UA",
      "credential=FixtureSecret private-document.txt https://example.test/private?key=FixtureSecret",
      "x".repeat(501) + " Chrome/123 credential=FixtureSecret",
      "😀".repeat(251) + " Firefox/123 private-document.txt",
      "ua:v1:engine-present:Gecko/ credential=FixtureSecret",
      "",
      "   ",
    ].map(ua => ({ branch, ua })),
  );
  it.each(cases)(
    "minimises private fields in the $branch branch (synthetic UA %#)",
    async ({ branch, ua }) => {
      const { trafficLoggerMiddleware, _testSetDynamicBlockSnapshot } =
        await import("./traffic-logger");
      const origin = branch === "referrer-block" ? "https://blocked.example.test" : "https://wnsp.io";
      const referer = origin + "/private-owner/private-file?key=private-query#private-fragment";
      _testSetDynamicBlockSnapshot({
        referers: new Set(branch === "referrer-block" ? [referer.toLowerCase()] : []),
        uas: new Set(branch === "ua-block" ? [ua] : []),
      });
      // Blank UA is classified as a bot, not dynamically blockable.
      const blocked = branch !== "ordinary" && !(branch === "ua-block" && !ua);
      const path = "/api/wave-vault/private-file-id" + (branch === "path-block" ? ".php" : "/content");
      let finish: (() => void) | undefined;
      const req = {
        path, originalUrl: path + "?invite=private-invite", method: "GET",
        headers: {
          "user-agent": ua,
          referer,
        },
        socket: { remoteAddress: "192.0.2.10" },
      };
      const res = {
        statusCode: 200, locals: {},
        on: (_name: string, callback: () => void) => { finish = callback; },
        status(code: number) { this.statusCode = code; return this; },
        json: vi.fn(),
      };
      const next = vi.fn();
      trafficLoggerMiddleware(req as any, res as any, next);
      if (!blocked) {
        expect(next).toHaveBeenCalledOnce();
        finish!();
      } else {
        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(403);
      }
      await vi.waitFor(() => expect(trafficFixture.rows).toHaveLength(1));
      const row = trafficFixture.rows[0];
      expect(row.path).toBe("/api/*");
      expect(row.referer).toBe(origin);
      expect(row.statusCode).toBe(blocked ? 403 : 200);
      expect(row.ip).toBe("192.0.2.10");
      expect(row.userAgent).toBe(trafficLogUserAgent(ua));
      expect(JSON.stringify(row)).not.toMatch(/private-file|private-owner|private-query|private-invite|private-fragment|FixtureSecret|private-document|Private-Test-UA/);
      if (blocked) {
        expect(row.isBot).toBe(true);
        expect(row.botName).toBe({
          "referrer-block": "BLOCKED-REFERRER:Dynamic-Block-referer",
          "path-block": "PHP-SCANNER",
          "ua-block": "BLOCKED-UA:Dynamic-Block",
        }[branch]);
      } else if (!ua.trim()) {
        expect(row.isBot).toBe(true);
        expect(row.botName).toBe("Blank-User-Agent");
        expect(row.userAgent).toBe(TRAFFIC_UA_ENGINE_ABSENT);
      }
      _testSetDynamicBlockSnapshot({ referers: new Set(), uas: new Set() });
    },
  );
});
