import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { matchesProbeBlock, probeBlockValue, probeCounterKey } from "./probe-privacy";

const rawRef = "https://FixtureUser:FixturePassword@external.invalid/private/FixturePath?token=FixtureQuery#FixtureFragment";
const rawUa = "FixtureBrowser/1 (credential=FixtureUaSecret; private=/FixtureDocument)";
const sqlQuery = (query: any) => new PgDialect().sqlToQuery(query);

describe("probe identity contracts", () => {
  it("retains the existing counter equivalence, not origin aggregation", () => {
    expect(probeCounterKey("referer", rawRef)).toMatch(/^[a-f0-9]{64}$/);
    expect(probeCounterKey("referer", rawRef)).toBe(probeCounterKey("referer", rawRef.toUpperCase()));
    expect(probeCounterKey("ua", rawUa)).not.toBe(probeCounterKey("ua", rawUa.toLowerCase()));
    expect(probeCounterKey("referer", rawRef)).not.toBe(probeCounterKey("ua", rawRef));
    for (const changed of [
      rawRef.replace("FixtureUser", "OtherUser"), rawRef.replace("FixturePath", "OtherPath"),
      rawRef.replace("FixtureQuery", "OtherQuery"), rawRef.replace("FixtureFragment", "OtherFragment"),
    ]) {
      expect(probeCounterKey("referer", changed)).not.toBe(probeCounterKey("referer", rawRef));
    }
  });
  it("explicitly preserves the legacy 500-unit prefix bucket without broadening full UA blocks", () => {
    const a = "X".repeat(500) + "FixtureTailA";
    const b = "X".repeat(500) + "FixtureTailB";
    expect(probeCounterKey("ua", a)).toBe(probeCounterKey("ua", b));
    expect(probeBlockValue("ua", a)).not.toBe(probeBlockValue("ua", b));
    expect(matchesProbeBlock("ua", a, new Set(), new Set([probeBlockValue("ua", a)]))).toBe(true);
    expect(matchesProbeBlock("ua", b, new Set(), new Set([probeBlockValue("ua", a)]))).toBe(false);
  });
  it("preserves exact malformed-referrer blocks and URL hostname/subdomain scope", () => {
    const token = probeBlockValue("referer", rawRef);
    const privateBlocks = new Set([token]);
    for (const raw of [rawRef, "https://external.invalid/Other?secret=Other", "https://www.external.invalid/", "https://sub.external.invalid/"]) {
      expect(matchesProbeBlock("referer", raw, new Set(), privateBlocks)).toBe(true);
    }
    for (const raw of ["https://external.invalid.attacker.invalid/", "https://notexternal.invalid/", "https://other.invalid/", token]) {
      expect(matchesProbeBlock("referer", raw, new Set(), privateBlocks)).toBe(false);
    }
    const malformed = "FixtureMalformed&private=FixtureSecret";
    expect(matchesProbeBlock("referer", malformed.toUpperCase(), new Set(), new Set([probeBlockValue("referer", malformed)]))).toBe(true);
    expect(matchesProbeBlock("referer", malformed + "other", new Set(), new Set([probeBlockValue("referer", malformed)]))).toBe(false);
  });
  it("keeps legacy block scope and separates stored token text from raw identity", () => {
    expect(matchesProbeBlock("referer", "https://sub.external.invalid/another", new Set([rawRef.toLowerCase()]))).toBe(true);
    expect(matchesProbeBlock("ua", rawUa, new Set([rawUa]))).toBe(true);
    expect(matchesProbeBlock("ua", rawUa.toLowerCase(), new Set([rawUa]))).toBe(false);
    const token = probeBlockValue("ua", rawUa);
    expect(matchesProbeBlock("ua", token, new Set(), new Set([token]))).toBe(false);
    // A historical literal token-looking header still has its literal meaning.
    expect(matchesProbeBlock("ua", token, new Set([token]))).toBe(true);
    expect(matchesProbeBlock("ua", rawUa, new Set([token]))).toBe(false);
  });
});

describe("synthetic probe headers, persistence and hydration boundaries", () => {
  let rows: any[];
  let execute: ReturnType<typeof vi.fn>;
  let alert: ReturnType<typeof vi.fn>;
  let values: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    rows = [];
    execute = vi.fn().mockResolvedValue({});
    alert = vi.fn().mockResolvedValue(undefined);
    values = vi.fn().mockResolvedValue(undefined);
    vi.stubEnv("PROBE_ALERT_THRESHOLD", "2");
    vi.doMock("./db", () => ({ db: {
      execute, select: () => ({ from: () => Promise.resolve(rows) }),
      insert: () => ({ values }),
    } }));
    vi.doMock("@shared/schema", () => ({ probeCounters: {}, trafficLogs: {}, dynamicBlocks: {} }));
    vi.doMock("./telegram-bot", () => ({ sendProbeAlert: alert }));
    vi.doMock("./honeypot", () => ({ isHoneypotPath: () => false }));
    vi.doMock("./geoip-enricher", () => ({ ipCountryCache: new Map(), ipHostingCache: new Map() }));
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network prohibited in probe fixtures"); }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function load() {
    const mod = await import("./traffic-logger");
    await mod.initProbeCounters();
    return mod;
  }
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  it.each(["referer", "ua"] as const)("keeps secret-bearing %s out of map keys, SQL parameters and lazy-alert arguments", async (field) => {
    const mod = await load();
    const raw = field === "referer" ? rawRef : rawUa;
    const map = field === "referer" ? mod._refererProbes : mod._uaProbes;
    const now = Date.now();
    for (let i = 0; i < 3; i++) mod._recordProbe(map, raw, field, now + i);
    await flush();
    expect([...map.keys()]).toEqual([probeCounterKey(field, raw)]);
    expect(alert).toHaveBeenCalledExactlyOnceWith(field, { blockValue: probeBlockValue(field, raw) }, 3);
    const inserts = execute.mock.calls.map(([q]) => sqlQuery(q)).filter(q => /INSERT INTO/.test(q.sql));
    expect(inserts).toHaveLength(3);
    for (const q of inserts) {
      expect(q.params.slice(0, 2)).toEqual([field + ":v1", probeCounterKey(field, raw)]);
      expect(q.sql).toContain("ON CONFLICT");
      expect(q.sql).toContain("GREATEST");
      expect(JSON.stringify(q)).not.toMatch(/Fixture|external\.invalid/);
    }
    expect(JSON.stringify(alert.mock.calls)).not.toMatch(/Fixture|external\.invalid/);
  });

  it("combines immutable legacy duplicates and new-only hits without timestamp dedup or cooldown loss on repeat hydration", async () => {
    const now = Date.now();
    rows = [
      { fieldType: "referer", key: rawRef.toLowerCase(), hits: [now - 1], lastAlerted: now - 4000 },
      { fieldType: "referer", key: rawRef.toLowerCase(), hits: [now - 1], lastAlerted: now - 1000 },
      { fieldType: "referer:v1", key: probeCounterKey("referer", rawRef), hits: [now], lastAlerted: now - 2000 },
    ];
    const mod = await load();
    await mod.initProbeCounters();
    expect(mod._refererProbes.get(rawRef)).toEqual({ hits: [now - 1, now - 1, now], lastAlerted: now - 1000 });
    mod._recordProbe(mod._refererProbes, rawRef, "referer", now + 1);
    await flush();
    expect(alert).not.toHaveBeenCalled();
    const queries = execute.mock.calls.map(([q]) => sqlQuery(q));
    expect(queries.some(q => /DELETE FROM|UPDATE probe_counters/.test(q.sql))).toBe(false);
    expect(queries.find(q => /CREATE UNIQUE INDEX/.test(q.sql))?.sql).toContain("'referer:v1', 'ua:v1'");
  });

  it("does not confuse a legacy literal digest with an already-versioned identity", async () => {
    const key = probeCounterKey("ua", rawUa);
    const now = Date.now();
    rows = [
      { fieldType: "ua", key, hits: [now], lastAlerted: 0 },
      { fieldType: "ua:v1", key, hits: [now, now], lastAlerted: now },
    ];
    const mod = await load();
    expect(mod._uaProbes.get(rawUa)?.hits).toHaveLength(2);
    expect(mod._uaProbes.get(key)?.hits).toHaveLength(1);
    expect(mod._uaProbes.size).toBe(2);
  });

  it("does not print legacy values, corrupt field types or database error messages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    rows = [{ fieldType: "FixtureTypeSecret", key: rawRef, hits: [], lastAlerted: 0 }];
    const mod = await load();
    execute.mockRejectedValue(new Error(rawRef));
    await mod.initProbeCounters();
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/Fixture|external\.invalid/);
  });

  it.each([
    "https://wnsp.io/private?secret=FixtureOwn", "https://www.wnsp.io/",
    "https://sub.wnsp.tech/private", "https://fixture.replit.dev/private",
  ])("suppresses legitimate own-origin probes: %s", async (referer) => {
    vi.stubEnv("REPLIT_DEV_DOMAIN", "fixture.replit.dev");
    const mod = await load();
    let finish = () => {};
    const res = { statusCode: 200, locals: {}, on: (_: string, fn: () => void) => { finish = fn; } };
    mod.trafficLoggerMiddleware({
      path: "/", method: "GET", headers: { referer, "user-agent": "Googlebot" }, socket: {},
    } as any, res as any, () => {});
    finish();
    await flush();
    expect(mod._refererProbes.size).toBe(0);
    expect(alert).not.toHaveBeenCalled();
  });

  it.each(["https://wnsp.io@external.invalid/Fixture", "https://wnsp.io.attacker.invalid/Fixture"])("does not mistake a hostile URL for own origin: %s", async (referer) => {
    const mod = await load();
    let finish = () => {};
    mod.trafficLoggerMiddleware({ path: "/", method: "GET", headers: { referer, "user-agent": "Googlebot" }, socket: {} } as any,
      { statusCode: 200, locals: {}, on: (_: string, fn: () => void) => { finish = fn; } } as any, () => {});
    finish();
    await flush();
    expect(mod._refererProbes.get(referer)?.hits).toHaveLength(1);
  });

  it.each([
    ["referer", "https://binance.com/FixturePrivate?secret=FixtureQuery"],
    ["referer", "https://sub.external.invalid/FixtureDifferentPath"],
    ["ua", rawUa],
  ] as const)("still hard-blocks %s before any probe alert: %s", async (field, raw) => {
    const mod = await load();
    mod._testSetDynamicBlockSnapshot({
      referers: new Set(), uas: new Set(),
      privateReferers: new Set([probeBlockValue("referer", rawRef)]),
      privateUas: new Set([probeBlockValue("ua", rawUa)]),
    });
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), on: vi.fn() };
    const next = vi.fn();
    mod.trafficLoggerMiddleware({ path: "/", method: "GET", headers: { [field === "referer" ? "referer" : "user-agent"]: raw }, socket: {} } as any,
      res as any, next);
    await flush();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
    expect(res.on).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("reloads versioned blocks from synthetic DB rows and does not interpret them as literal UA headers", async () => {
    const mod = await load();
    rows = [
      { field: "referer:v1", value: probeBlockValue("referer", rawRef) },
      { field: "ua:v1", value: probeBlockValue("ua", rawUa) },
    ];
    mod.invalidateDynamicBlockCache();
    await flush();
    for (const [field, raw] of [["referer", "https://sub.external.invalid/Other"], ["user-agent", rawUa]]) {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), on: vi.fn() };
      const next = vi.fn();
      mod.trafficLoggerMiddleware({ path: "/", method: "GET", headers: { [field]: raw }, socket: {} } as any, res as any, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    }
    const next = vi.fn();
    mod.trafficLoggerMiddleware({
      path: "/", method: "GET", headers: { "user-agent": probeBlockValue("ua", rawUa) }, socket: {},
    } as any, { on: vi.fn() } as any, next);
    expect(next).toHaveBeenCalledOnce();
    expect(alert).not.toHaveBeenCalled();
  });
});
