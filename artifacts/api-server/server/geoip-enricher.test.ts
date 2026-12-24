import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_ENGINE_TOKENS, TRAFFIC_UA_ENGINE_ABSENT, TRAFFIC_UA_ENGINE_PRESENT } from "./traffic-user-agent";

const fixture = vi.hoisted(() => ({
  query: vi.fn(), end: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("pg", () => ({
  Pool: class {
    query = fixture.query;
    end = fixture.end;
  },
}));

describe("GeoIP User-Agent classification storage compatibility", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    fixture.query.mockReset();
    fixture.end.mockClear();
    const { ipCountryCache, ipHostingCache } = await import("./geoip-enricher");
    ipCountryCache.clear();
    ipHostingCache.clear();
    fixture.query.mockImplementation(async (query: string) =>
      query.startsWith("SELECT") ? { rows: [{ ip: "192.0.2.10" }] } : { rowCount: 1 },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ query: "192.0.2.10", countryCode: "XX", status: "success", hosting: true }],
    }));
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses the shared engine policy for new labels and legacy synthetic headers, never rewrites UA data", async () => {
    const { startGeoIpEnricher } = await import("./geoip-enricher");
    startGeoIpEnricher();
    await vi.waitFor(() => expect(fixture.end).toHaveBeenCalledOnce());
    const [query, params] = fixture.query.mock.calls.find(([q]) => q.includes("SET is_bot"))!;
    expect(query).toContain("AND is_bot = false");
    expect(query).toContain("(user_agent IS NULL OR user_agent !~* $2)");
    expect(params).toEqual(["192.0.2.10", BROWSER_ENGINE_TOKENS.source]);
    expect(query).toContain("COALESCE(bot_name, 'Cloud-Datacenter-NonBrowser')");
    expect(fixture.query.mock.calls.every(([q]) => !/SET[\s\S]*user_agent\s*=/.test(q))).toBe(true);

    // The same parameterised predicate applies to both generations. No raw
    // marker-prefix parsing that could exempt a forged no-engine header.
    const tokenRegex = new RegExp(params[1], "i");
    const rows = [
      { ua: TRAFFIC_UA_ENGINE_PRESENT, bot: false, expected: false },
      { ua: "ua:v1:engine-absent", bot: false, expected: true },
      { ua: null, bot: false, expected: true },
      { ua: "", bot: false, expected: true },
      { ua: "LegacyFixtureScript/1 credential=FixtureSecret", bot: false, expected: true },
      { ua: "LegacyFixtureBrowser Firefox/123", bot: false, expected: false },
      { ua: "ua:v1:engine-present", bot: false, expected: true },
      { ua: "ua:v1:engine-absent", bot: true, expected: false },
    ];
    for (const row of rows) {
      const original = { ...row };
      expect(!row.bot && (row.ua === null || !tokenRegex.test(row.ua))).toBe(row.expected);
      expect(row).toEqual(original);
    }
    const [url, request] = vi.mocked(fetch).mock.calls[0];
    expect(url).toContain("ip-api.com/batch");
    expect(request?.body).toBe('[{"query":"192.0.2.10"}]');
  });

  // An intentionally narrow in-memory Pool fixture, not a SQL engine. Check the
  // complete SQL contract before applying its predicate to synthetic rows.
  // Neither pg's real implementation nor the real fetch is ever used.
  function syntheticRows() {
    return [
      { user_agent: TRAFFIC_UA_ENGINE_PRESENT, is_bot: false, bot_name: null },
      { user_agent: TRAFFIC_UA_ENGINE_ABSENT, is_bot: false, bot_name: null },
      { user_agent: "LegacyFixture Firefox/123", is_bot: false, bot_name: null },
      { user_agent: "LegacyFixtureScript/1", is_bot: false, bot_name: null },
      { user_agent: null, is_bot: false, bot_name: null },
      { user_agent: "", is_bot: false, bot_name: null },
      { user_agent: "ua:v1:engine-present", is_bot: false, bot_name: null },
      { user_agent: TRAFFIC_UA_ENGINE_ABSENT, is_bot: true, bot_name: "Known-Fixture-Bot" },
      { user_agent: "LegacyFixtureScript/2", is_bot: true, bot_name: "Legacy-Fixture-Bot" },
      // A pre-existing name must also survive when is_bot was initially false.
      { user_agent: TRAFFIC_UA_ENGINE_ABSENT, is_bot: false, bot_name: "Existing-Fixture-Name" },
    ].map(row => ({ ...row, country: null as string | null, is_datacenter_ip: false }));
  }

  function installRows(rows: ReturnType<typeof syntheticRows>) {
    fixture.query.mockImplementation(async (sql: string, params: unknown[]) => {
      const query = sql.replace(/\s+/g, " ").trim();
      if (query.startsWith("SELECT")) {
        expect(query).toBe("SELECT DISTINCT ip FROM traffic_logs WHERE ip IS NOT NULL AND (country IS NULL OR country = '') LIMIT $1");
        expect(params).toEqual([100]);
        return { rows: [{ ip: "192.0.2.10" }] };
      }
      if (query.startsWith("UPDATE traffic_logs SET country")) {
        expect(query).toBe("UPDATE traffic_logs SET country = $1, is_datacenter_ip = $3 WHERE ip = $2 AND (country IS NULL OR country = '')");
        expect(params[1]).toBe("192.0.2.10");
        for (const row of rows) {
          if (row.country === null || row.country === "") {
            row.country = params[0] as string;
            row.is_datacenter_ip = params[2] as boolean;
          }
        }
        return { rowCount: rows.length };
      }
      expect(query).toBe("UPDATE traffic_logs SET is_bot = true, bot_name = COALESCE(bot_name, 'Cloud-Datacenter-NonBrowser') WHERE ip = $1 AND is_bot = false AND (user_agent IS NULL OR user_agent !~* $2)");
      expect(params).toEqual(["192.0.2.10", BROWSER_ENGINE_TOKENS.source]);
      const engine = new RegExp(params[1] as string, "i");
      let rowCount = 0;
      for (const row of rows) {
        if (!row.is_bot && (row.user_agent === null || !engine.test(row.user_agent))) {
          row.is_bot = true;
          row.bot_name ??= "Cloud-Datacenter-NonBrowser";
          rowCount++;
        }
      }
      return { rowCount };
    });
  }

  it.each([
    { label: "successful non-hosting", status: "success", hosting: false, proxy: false, code: "NZ", datacenter: false },
    { label: "successful proxy-only", status: "success", hosting: false, proxy: true, code: "NZ", datacenter: true },
    { label: "successful hosting", status: "success", hosting: true, proxy: false, code: "NZ", datacenter: true },
    { label: "failed per-IP with hosting and proxy flags", status: "fail", hosting: true, proxy: true, code: "XX", datacenter: false },
    { label: "failed per-IP without hosting flags", status: "fail", hosting: undefined, proxy: undefined, code: "XX", datacenter: false },
  ])("preserves UA data and makes the existing decisions for $label results", async ({ status, hosting, proxy, code, datacenter }) => {
    const { startGeoIpEnricher, ipCountryCache, ipHostingCache } = await import("./geoip-enricher");
    const rows = syntheticRows();
    const original = rows.map(row => ({ ...row }));
    installRows(rows);
    const json = vi.fn().mockResolvedValue([{
      query: "192.0.2.10", status, countryCode: "NZ", hosting, proxy,
    }]);
    vi.mocked(fetch).mockResolvedValue({ ok: true, json } as unknown as Response);

    startGeoIpEnricher();
    await vi.waitFor(() => expect(fixture.end).toHaveBeenCalledOnce());

    expect(fetch).toHaveBeenCalledOnce();
    expect(json).toHaveBeenCalledOnce();
    expect(ipCountryCache.get("192.0.2.10")).toBe(code);
    expect(ipHostingCache.get("192.0.2.10")).toBe(datacenter);
    expect(rows.map(row => row.country)).toEqual(rows.map(() => code));
    expect(rows.map(row => row.is_datacenter_ip)).toEqual(rows.map(() => datacenter));
    expect(rows.map(row => row.is_bot)).toEqual(datacenter
      ? [false, true, false, true, true, true, true, true, true, true]
      : original.map(row => row.is_bot));
    expect(rows.map(row => row.bot_name)).toEqual(datacenter
      ? [null, "Cloud-Datacenter-NonBrowser", null, "Cloud-Datacenter-NonBrowser",
        "Cloud-Datacenter-NonBrowser", "Cloud-Datacenter-NonBrowser", "Cloud-Datacenter-NonBrowser",
        "Known-Fixture-Bot", "Legacy-Fixture-Bot", "Existing-Fixture-Name"]
      : original.map(row => row.bot_name));
    expect(rows.map(row => row.user_agent)).toEqual(original.map(row => row.user_agent));
    expect(fixture.query.mock.calls.filter(([q]) => q.includes("SET is_bot"))).toHaveLength(datacenter ? 1 : 0);
    expect(fixture.query).toHaveBeenCalledTimes(datacenter ? 3 : 2);
    expect(fixture.query.mock.calls.every(([q]) => !/SET[\s\S]*user_agent\s*=/i.test(q))).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each([429, 500])("leaves rows and caches untouched on HTTP %i, even with a plausible body", async status => {
    const { startGeoIpEnricher, ipCountryCache, ipHostingCache } = await import("./geoip-enricher");
    const rows = syntheticRows();
    const original = rows.map(row => ({ ...row }));
    installRows(rows);
    ipCountryCache.set("192.0.2.10", "AU");
    ipHostingCache.set("192.0.2.10", false);
    ipCountryCache.set("192.0.2.20", "NZ");
    ipHostingCache.set("192.0.2.20", true);
    const countries = [...ipCountryCache];
    const hosting = [...ipHostingCache];
    const json = vi.fn().mockResolvedValue([{
      query: "192.0.2.10", status: "success", countryCode: "NZ", hosting: true, proxy: true,
    }]);
    vi.mocked(fetch).mockResolvedValue({ ok: false, status, json } as unknown as Response);

    startGeoIpEnricher();
    await vi.waitFor(() => expect(fixture.end).toHaveBeenCalledOnce());

    expect(fetch).toHaveBeenCalledOnce();
    expect(json).not.toHaveBeenCalled();
    expect(fixture.query).toHaveBeenCalledOnce();
    expect(fixture.query.mock.calls[0][0]).toMatch(/^SELECT/);
    expect(rows).toEqual(original);
    expect([...ipCountryCache]).toEqual(countries);
    expect([...ipHostingCache]).toEqual(hosting);
    expect(vi.getTimerCount()).toBe(1);
  });
});
