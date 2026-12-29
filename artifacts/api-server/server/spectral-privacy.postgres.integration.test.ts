import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as orm from "drizzle-orm";
import * as schema from "@shared/schema";
import ts from "typescript";
import multer from "multer";
import path from "node:path";
import * as privacy from "./spectral-record-privacy";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({ get db() { return state.db; } }));
// Fixed encoding answer, so this test exercises only storage and reader privacy.
const spectralFetch = vi.hoisted(() => async (path: string) => {
  if (path !== "/api/nexus/dev/encode") throw new Error("Unexpected spectral request");
  return Response.json({ psi_channel: "Ψ(1,2,H)", wavelength_mid_nm: 550, band: "USER",
    energy_joules: 0, lambda_mass_kg: 0, frequency_hz: 545000000000000 });
});
vi.mock("./spectral-service", () => ({ spectralFetch }));
import { ledgerEvent } from "./spectral-ledger";

const owner = "synthetic-owner", outsider = "synthetic-outsider";
const userWallets: Record<string, string> = {
  [owner]: "bc1qsyntheticownerwallet0000000000000000",
  [outsider]: "bc1qsyntheticoutsiderwallet0000000000000",
};
const secret = "SYNTHETIC_PRIVATE_PAYMENT_MEMO";
const source = readFileSync("server/routes.ts", "utf8");
function section(start: string, end: string) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  if (first < 0 || last <= first) throw new Error(`Missing actual route section ${start}`);
  return source.slice(first, last);
}
const routeSource =
  section('  app.post("/api/spectral-db/store",', "  // ── Store file") +
  section('  const TEXT_EXTENSIONS =', "  // ── Audit mine") +
  section('  app.post("/api/spectral-db/audit-backfill",', "  // ── Audit status") +
  section('  app.delete("/api/spectral-db/:id",', "  // GET Orbital Treasury") +
  section('  app.get("/api/spectral-db/text-search",', "  // ── Public encode-preview") +
  section('  app.get("/api/spectral-db/scan",', "  // ── Transmit ordinal") +
  section('  app.post("/api/passport/broadcast",', "  installLegacyWalletBoundaries");

let pool: pg.Pool, server: Server, dir: string, started = false, origin: string;
const nativeFetch = globalThis.fetch;
const requireBuiltin = createRequire(import.meta.url);
const effects: unknown[] = [];
const bridgePayloads: Record<string, unknown>[] = [];

beforeAll(async () => {
  // A socket-only disposable cluster: never load the application DB module,
  // read DATABASE_URL, use provider credentials, or start application workers.
  dir = mkdtempSync(join(tmpdir(), "spectral-privacy-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
    "-o", `-h '' -k ${dir} -p 55449 -c max_connections=12`, "-w", "start"], { stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: dir, port: 55449, database: "postgres", user: userInfo().username, password: "", max: 6 });
  state.db = drizzle(pool);
  await pool.query(`
    CREATE TABLE spectral_records (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL, content text NOT NULL,
      wavelength_nm numeric NOT NULL, psi_channel text NOT NULL, wdm integer NOT NULL, oam integer NOT NULL,
      polarisation text NOT NULL, band text NOT NULL, energy_joules numeric NOT NULL,
      lambda_mass_kg numeric NOT NULL, frequency_hz numeric NOT NULL, data jsonb, created_at timestamp DEFAULT now());
    CREATE TABLE blockchain_tx_pool (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(), from_address text NOT NULL, to_address text NOT NULL,
      amount_nxt numeric NOT NULL, memo text, wavelength_nm numeric, psi_channel text, energy_joules numeric,
      fee_paid numeric DEFAULT 0, status text DEFAULT 'pending', created_at timestamp DEFAULT now());
    CREATE TABLE users (
      id varchar(36) PRIMARY KEY, username text, spectral_nm numeric, spectral_wdm integer,
      spectral_oam integer, spectral_pol text, spectral_band text);
    INSERT INTO users VALUES ('synthetic-owner','public-fixture',550,1,2,'H','USER');`);

  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("External network forbidden"); }));
  const app = express(); app.use(express.json());
  // Simulated identity only; production authorization and real SQL remain intact.
  const optionalAuth = (req: any, res: any, next: any) => {
    const id = req.headers["x-fixture-user"];
    if ([owner, outsider].includes(id)) req.user = { id, username: id, walletAddress: userWallets[id] };
    res.setHeader("Cache-Control", "private, no-store"); next();
  };
  const authenticate = (req: any, res: any, next: any) =>
    optionalAuth(req, res, () => req.user ? next() : res.sendStatus(401));
  const mockRequire = (name: string) => {
    if (name === "./db") return { db: state.db };
    if (name === "@shared/schema" || name === "../shared/schema") return schema;
    if (name === "drizzle-orm") return orm;
    if (name === "crypto") return requireBuiltin(name);
    if (name === "./btc-bridge-service") {
      return {
        btcBridge: {
          triggerFromSpectralRecord: async (payload: Record<string, unknown>) => {
            bridgePayloads.push(payload);
          },
        },
      };
    }
    throw new Error(`Unexpected import forbidden: ${name}`);
  };
  const js = ts.transpileModule(routeSource, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  new Function("require", "app", "authenticate", "optionalAuth", "spectralFetch", "multer", "path",
    "depositOrdinalForInput", ...Object.keys(privacy), js)(
    mockRequire, app, authenticate, optionalAuth, spectralFetch, multer, path,
    async (input: { label: string }) => { effects.push({ label: input.label }); return null; }, ...Object.values(privacy));
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 30_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});
const request = (path: string, user?: string, body?: unknown) => nativeFetch(origin + path, {
  method: body ? "POST" : "GET", headers: { ...(user ? { "x-fixture-user": user } : {}),
    ...(body ? { "Content-Type": "application/json" } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

describe("synthetic actual-writer to public-reader separation", () => {
  it("traces a financial memo into the spectral table but keeps it out of Mirror and every spectral read", async () => {
    await ledgerEvent({ type: "lightning_p2p", label: secret, content: secret,
      fromAddress: "synthetic-wallet", metadata: { memo: secret, visibility: "public", source: "passport-broadcast",
        ownerId: outsider, senderHandle: secret, chatId: secret } });
    const stored = (await pool.query("SELECT * FROM spectral_records")).rows[0];
    expect(stored.content).toBe(secret);
    expect(stored.data).toMatchObject({ visibility: "internal", source: "financial-ledger" });
    // This is the exact old Mirror projection, not an inference from an endpoint.
    expect({ messageText: stored.label, senderHandle: stored.data.senderHandle }).toEqual({
      messageText: secret, senderHandle: secret,
    });
    for (const user of [undefined, owner, outsider]) {
      for (const path of ["/api/mirror/transmissions", "/api/mirror/public-stats",
        "/api/spectral-db/records", "/api/spectral-db/scan", "/api/spectral-db/text-search",
        "/api/spectral-db/search", `/api/spectral-db/channel/${encodeURIComponent("Ψ(1,2,H)")}`]) {
        const res = await request(path, user);
        expect(res.status, path).toBe(200);
        expect(await res.text(), path).not.toContain(secret);
      }
      expect((await request(`/api/spectral-db/record/${stored.id}`, user)).status).toBe(404);
    }
    const backfill = await request("/api/spectral-db/audit-backfill", outsider, {});
    expect(backfill.status).toBe(200);
    expect((await backfill.json()).queued).toBe(0);
  });

  it("keeps uploaded text and filename private across the file writer's audit update", async () => {
    const form = new FormData();
    form.set("file", new Blob([secret], { type: "text/plain" }), "SYNTHETIC_PRIVATE_FILENAME.txt");
    const response = await nativeFetch(origin + "/api/spectral-db/store-file", {
      method: "POST", headers: { "x-fixture-user": owner }, body: form,
    });
    expect(response.status).toBe(200);
    const { record } = await response.json();
    const row = (await pool.query("SELECT * FROM spectral_records WHERE id=$1", [record.id])).rows[0];
    expect(row.content).toBe(secret);
    expect(row.data).toMatchObject({ ownerId: owner, visibility: "private", auditStatus: "pending" });
    expect(row.data.auditTxId).toBeTruthy();
    expect((await request(`/api/spectral-db/record/${record.id}`, owner)).status).toBe(200);
    expect((await request(`/api/spectral-db/record/${record.id}`, outsider)).status).toBe(404);
    expect(await (await request("/api/mirror/transmissions")).text()).not.toContain("SYNTHETIC_PRIVATE");
    expect(JSON.stringify(effects)).not.toContain("SYNTHETIC_PRIVATE");
  });

  it("binds account-store metadata to its owner even when the caller forges public fields", async () => {
    const res = await request("/api/spectral-db/store", owner, { content: secret, label: secret,
      data: { ownerId: outsider, visibility: "public", source: "passport-broadcast" } });
    expect(res.status).toBe(200);
    const { record } = await res.json();
    const stored = (await pool.query("SELECT * FROM spectral_records WHERE id=$1", [record.id])).rows[0];
    expect(stored.data).toMatchObject({ ownerId: owner, visibility: "private", source: "account-store" });
    expect(JSON.stringify(effects)).not.toContain(secret);
    expect((await request(`/api/spectral-db/record/${record.id}`, owner)).status).toBe(200);
    const unauthorizedDelete = await nativeFetch(`${origin}/api/spectral-db/${record.id}`, {
      method: "DELETE", headers: { "x-fixture-user": outsider },
    });
    expect(unauthorizedDelete.status).toBe(404);
    expect((await request(`/api/spectral-db/record/${record.id}`, owner)).status).toBe(200);
    for (const user of [undefined, outsider]) {
      expect((await request(`/api/spectral-db/record/${record.id}`, user)).status).toBe(404);
      expect(await (await request("/api/spectral-db/records", user)).text()).not.toContain(secret);
    }
    // Simulate an already-soft-deleted record, not destructive production work.
    await pool.query(`UPDATE spectral_records SET data=data || '{"status":"deleted"}'::jsonb WHERE id=$1`, [record.id]);
    expect((await request(`/api/spectral-db/record/${record.id}`, owner)).status).toBe(404);
  });

  it("never forwards user walletAddress, triggeredBy, username, or userId into triggerFromSpectralRecord", async () => {
    const res = await request("/api/spectral-db/store", owner, {
      content: secret,
      label: secret,
      data: {
        walletAddress: userWallets[owner],
        triggeredBy: owner,
        username: owner,
        userId: owner,
      },
    });
    expect(res.status).toBe(200);
    const { record, auditTx } = await res.json();
    expect(auditTx.fromAddress).toBe(userWallets[owner]);

    let payload: Record<string, unknown> | undefined;
    await vi.waitFor(() => {
      payload = bridgePayloads.find((p) => p.id === record.id);
      expect(payload).toBeDefined();
    });

    expect(payload).not.toHaveProperty("walletAddress");
    expect(payload).not.toHaveProperty("triggeredBy");
    expect(payload).not.toHaveProperty("username");
    expect(payload).not.toHaveProperty("userId");
    expect(Object.keys(payload!).sort()).toEqual([
      "band",
      "contentHash",
      "id",
      "label",
      "psiChannel",
      "wavelengthNm",
    ]);
    expect(payload!.label).toBe("Private spectral record");
    const serialised = JSON.stringify(payload);
    expect(serialised).not.toContain(userWallets[owner]);
    expect(serialised).not.toContain(owner);
    expect(serialised).not.toContain(secret);
  });

  it("still publishes deliberate broadcasts, excludes legacy unclassified rows and scopes counts", async () => {
    const response = await request("/api/passport/broadcast", owner, { message: "DELIBERATE_PUBLIC_FIXTURE" });
    expect(response.status).toBe(200);
    const { record } = await response.json();
    await pool.query(`INSERT INTO spectral_records
      SELECT $1,label,$2,wavelength_nm,psi_channel,wdm,oam,polarisation,band,energy_joules,
        lambda_mass_kg,frequency_hz,NULL,created_at FROM spectral_records WHERE id=$3`,
      [randomUUID(), secret, record.id]);
    const mirror = await (await request("/api/mirror/transmissions")).json();
    expect(mirror.records.map((r: any) => r.id)).toEqual([record.id]);
    expect((await (await request("/api/mirror/public-stats")).json()).total).toBe(1);
    const detail = await (await request(`/api/spectral-db/record/${record.id}`)).json();
    expect(detail.record.content).toBe("DELIBERATE_PUBLIC_FIXTURE");
    expect((await (await request("/api/spectral-db/records")).json()).total).toBe(1);
    expect(await (await request("/api/spectral-db/scan")).text()).not.toContain(secret);
  });
});
