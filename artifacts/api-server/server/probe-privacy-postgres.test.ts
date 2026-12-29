/**
 * Opt-in disposable PostgreSQL verification. Never uses DATABASE_URL, project
 * data, a TCP listener or app startup. All services other than this temporary
 * socket-only PostgreSQL are mocked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { pgTable, text, jsonb, bigint } from "drizzle-orm/pg-core";
import { probeCounterKey } from "./probe-privacy";

const enabled = process.env.WNSP_PROBE_POSTGRES_TEST === "1";
describe.skipIf(!enabled)("disposable socket-only PostgreSQL probe privacy", () => {
  let dir: string;
  let pool: pg.Pool;
  let mod: typeof import("./traffic-logger");
  const writes: Promise<unknown>[] = [];
  const raw = "FixtureBrowser/credential=FixtureSecret/private/FixtureDocument";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "probe-privacy-pg-"));
    execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "-U", "fixture", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
      "-o", `-k ${dir} -h '' -p 55432 -F`, "-w", "start"], { stdio: "pipe" });
    pool = new pg.Pool({ host: dir, port: 55432, user: "fixture", database: "postgres", max: 10 });
    const table = pgTable("probe_counters", {
      fieldType: text("field_type"), key: text("key"), hits: jsonb("hits"),
      lastAlerted: bigint("last_alerted", { mode: "number" }),
    });
    const db = drizzle(pool);
    const execute = db.execute.bind(db);
    vi.resetModules();
    vi.doMock("./db", () => ({ db: {
      select: db.select.bind(db),
      execute: (q: any) => {
        const promise = Promise.resolve(execute(q));
        writes.push(promise);
        return promise;
      },
    } }));
    vi.doMock("@shared/schema", () => ({ probeCounters: table, trafficLogs: {} }));
    vi.doMock("./telegram-bot", () => ({ sendProbeAlert: vi.fn().mockResolvedValue(undefined) }));
    vi.doMock("./honeypot", () => ({ isHoneypotPath: () => false }));
    vi.doMock("./geoip-enricher", () => ({ ipCountryCache: new Map(), ipHostingCache: new Map() }));
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network prohibited in probe fixtures"); }));
    mod = await import("./traffic-logger");
    await mod._testOnly.ready;
  }, 30_000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (dir) {
      try { execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" }); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
    vi.unstubAllGlobals();
  });

  async function flushWrites() {
    await new Promise<void>(resolve => setImmediate(resolve));
    await Promise.all(writes);
  }

  it("preserves every simultaneous hit and the maximum cooldown with no raw new rows", async () => {
    const now = Date.now();
    for (let i = 0; i < 40; i++) {
      // Force distinct cooldown snapshots through competing atomic statements.
      mod._uaProbes.set(raw, { hits: [], lastAlerted: now - i });
      mod._recordProbe(mod._uaProbes, raw, "ua", now);
    }
    await flushWrites();
    const result = await pool.query("SELECT field_type, key, hits, last_alerted FROM probe_counters");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].field_type).toBe("ua:v1");
    expect(result.rows[0].key).toBe(probeCounterKey("ua", raw));
    expect(result.rows[0].hits).toEqual(Array(40).fill(now));
    expect(Number(result.rows[0].last_alerted)).toBe(now);
    expect(JSON.stringify(result.rows)).not.toContain("Fixture");
  });

  it("restores legacy duplicate hits plus new hits repeatedly without rewriting or duplicating history", async () => {
    const now = Date.now();
    await pool.query(
      "INSERT INTO probe_counters (field_type, key, hits, last_alerted) VALUES ('ua', $1, $2::jsonb, $3), ('ua', $1, $2::jsonb, $3)",
      [raw, JSON.stringify([now - 100]), now - 10],
    );
    const legacyBefore = (await pool.query("SELECT * FROM probe_counters WHERE field_type='ua' ORDER BY id")).rows;
    mod._uaProbes.clear();
    await mod.initProbeCounters();
    expect(mod._uaProbes.get(raw)?.hits).toHaveLength(42);
    const cooldown = mod._uaProbes.get(raw)!.lastAlerted;
    mod._recordProbe(mod._uaProbes, raw, "ua", now + 1);
    await flushWrites();
    mod._uaProbes.clear();
    await mod.initProbeCounters();
    expect(mod._uaProbes.get(raw)?.hits).toHaveLength(43);
    expect(mod._uaProbes.get(raw)?.lastAlerted).toBe(cooldown);
    await mod.initProbeCounters();
    expect(mod._uaProbes.get(raw)?.hits).toHaveLength(43);
    expect((await pool.query("SELECT * FROM probe_counters WHERE field_type='ua' ORDER BY id")).rows).toEqual(legacyBefore);
  });

  it("appends and evicts the exact boundary atomically, retaining a fresh hit and cooldown", async () => {
    const key = "FixtureBoundaryUA";
    const now = Date.now();
    await pool.query(
      "INSERT INTO probe_counters (field_type, key, hits, last_alerted) VALUES ('ua:v1', $1, $2::jsonb, $3)",
      [probeCounterKey("ua", key), JSON.stringify([now - mod._WINDOW_MS, now - 1]), now],
    );
    await mod.initProbeCounters();
    mod._recordProbe(mod._uaProbes, key, "ua", now);
    await flushWrites();
    const result = await pool.query("SELECT hits, last_alerted FROM probe_counters WHERE field_type='ua:v1' AND key=$1", [probeCounterKey("ua", key)]);
    expect(result.rows[0].hits).toEqual([now - 1, now]);
    expect(Number(result.rows[0].last_alerted)).toBe(now);
  });
});
