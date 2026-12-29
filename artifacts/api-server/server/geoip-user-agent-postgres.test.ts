/**
 * Opt-in, disposable socket-only PostgreSQL. Never reads DATABASE_URL or app
 * data. GeoIP's actual UPDATE runs against synthetic rows; all HTTP is mocked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trafficLogUserAgent } from "./traffic-user-agent";
import type pg from "pg";

const fixture = vi.hoisted(() => ({
  pool: null as pg.Pool | null, finished: false,
}));
vi.mock("pg", () => ({
  Pool: class {
    query(...args: any[]) { return (fixture.pool!.query as any)(...args); }
    async end() { fixture.finished = true; }
  },
}));

describe.skipIf(process.env.WNSP_TRAFFIC_UA_POSTGRES_TEST !== "1" || process.env.WNSP_PUBLISH_BUILD === "1")("disposable GeoIP UA cutover", () => {
  let dir: string;
  const uas = [
    trafficLogUserAgent("Firefox/123 credential=FixtureSecret"),
    trafficLogUserAgent("FixtureScript credential=FixtureSecret"),
    "LegacyFixture Chrome/123 credential=FixtureSecret",
    "LegacyFixtureScript credential=FixtureSecret",
    null, "", "ua:v1:engine-present",
    trafficLogUserAgent("x".repeat(501) + " Safari/123"),
  ];
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "traffic-ua-pg-"));
    execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "-U", "fixture", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
      "-o", `-k ${dir} -h '' -p 55433 -F`, "-w", "start"], { stdio: "pipe" });
    const { default: realPg } = await vi.importActual<typeof import("pg")>("pg");
    fixture.pool = new realPg.Pool({ host: dir, port: 55433, user: "fixture", database: "postgres" });
    await fixture.pool.query(`CREATE TABLE traffic_logs (
      id serial PRIMARY KEY, ip text, country text, is_datacenter_ip boolean DEFAULT false,
      user_agent text, is_bot boolean DEFAULT false, bot_name text
    )`);
    for (const ua of uas) {
      await fixture.pool.query("INSERT INTO traffic_logs (ip, user_agent) VALUES ('192.0.2.10', $1)", [ua]);
    }
    await fixture.pool.query(`INSERT INTO traffic_logs (ip, user_agent, is_bot, bot_name)
      VALUES ('192.0.2.10', $1, true, 'PHP-SCANNER')`, [trafficLogUserAgent("FixtureScript")]);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => [{
        query: "192.0.2.10", status: "success", countryCode: "XX", hosting: true,
      }],
    }));
  }, 30_000);
  afterAll(async () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await fixture.pool?.end();
    if (dir) {
      try { execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" }); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });

  it("reclassifies only non-engine rows and preserves all legacy/new UA values and known bot names", async () => {
    const { startGeoIpEnricher } = await import("./geoip-enricher");
    startGeoIpEnricher();
    await vi.waitFor(() => expect(fixture.finished).toBe(true));
    const { rows } = await fixture.pool!.query("SELECT * FROM traffic_logs ORDER BY id");
    expect(rows.map(r => r.is_bot)).toEqual([false, true, false, true, true, true, true, false, true]);
    expect(rows.slice(0, uas.length).map(r => r.user_agent)).toEqual(uas);
    expect(rows.slice(0, uas.length).map(r => r.bot_name)).toEqual([
      null, "Cloud-Datacenter-NonBrowser", null, "Cloud-Datacenter-NonBrowser",
      "Cloud-Datacenter-NonBrowser", "Cloud-Datacenter-NonBrowser", "Cloud-Datacenter-NonBrowser", null,
    ]);
    expect(rows.at(-1).bot_name).toBe("PHP-SCANNER");
    expect(rows.every(r => r.is_datacenter_ip)).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
