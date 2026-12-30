import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import pg from "pg";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { WlsFileRecords } from "../server/wls-file-records";
import { registerWlsFileRoutes } from "../server/wls-file-routes";
import { resolveWlsFileRecipient } from "../server/wls-file-recipient";
import { registerExplorerRoutes } from "../server/explorer";
import { installMonetaryPoolBoundary } from "../server/monetary-policy";
import { validateLocalSignal } from "../tests/demo/wls-file/server";
import { applicationBrowserChecks } from "../tests/browser/wls-application/checks";

const socket = process.env.WLS_APP_SOCKET;
assert(socket && /^\/tmp\/wls-application\.[A-Za-z0-9]+$/.test(socket), "Dedicated disposable socket required");
const interfaces = (await readFile("/proc/net/dev", "utf8")).split("\n").filter(x => x.includes(":")).map(x => x.split(":")[0].trim());
assert(interfaces.includes("lo") && interfaces.every(x => ["lo", "sit0"].includes(x)), "Only isolated loopback permitted");
assert((await readFile("/proc/net/route", "utf8")).trim().split("\n").slice(1).every(line => line.startsWith("lo")), "External route denied");
// nosemgrep: javascript.pg.node-pg-hardcoded-secret.node-pg-hardcoded-secret
const pool = new pg.Pool({ host: socket, port: 55432, user: "fixture", password: "", database: "postgres", max: 6 });
const ids = { alice: randomUUID(), bob: randomUUID(), other: randomUUID() };
const wave = "wnsp://Ψ(1,2,H)/synthetic-recipient";
const reverseWave = "wnsp://Ψ(3,4,V)/synthetic-reverse";
const sessions = new Map<string, string>();
let fault: "none" | "receipt" | "inclusion" = "none";
let signalFault: { id: string; offer: number; answer: number } | undefined;
const records = new WlsFileRecords({ connect: async () => {
  const c = await pool.connect();
  return new Proxy(c, { get(target, key) {
    if (key !== "query") { const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value; }
    return (sql: string, values?: unknown[]) => {
      if ((fault === "inclusion" && sql.startsWith("INSERT INTO blockchain_blocks")) ||
          (fault === "receipt" && sql.startsWith("UPDATE wls_file_operations") &&
            (values?.[1] as { state?: string })?.state === "receipted")) {
        fault = "none"; throw new Error("Disposable storage failure");
      }
      return c.query(sql, values);
    };
  } });
} });
let omittedRecipientOperation: string | undefined;
const listOperations = records.list.bind(records);
records.list = async actor => (await listOperations(actor))
  .filter(row => actor !== ids.bob || row.id !== omittedRecipientOperation);
const app = express(), server = createServer(app);
let report: unknown = { status: "failed", message: "Verification did not complete" };
let base = "";
try {
  await pool.query(`CREATE TABLE users(id varchar PRIMARY KEY,is_active boolean NOT NULL);
    CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE NOT NULL,content text NOT NULL,
      wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,
      lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric,miner_address text,
      tx_count integer,transactions jsonb,mined_at timestamptz DEFAULT now());
    CREATE TABLE wallets(id varchar PRIMARY KEY,user_id varchar);
    CREATE TABLE wnsp_registry(id varchar PRIMARY KEY,wnsp_uri text,registered_by varchar,resource_type text,
      resource_id varchar,is_public boolean,is_canonical boolean,created_at timestamptz DEFAULT now());`);
  await pool.query(await readFile("migrations/20261118_wls_file_operations.sql", "utf8"));
  await pool.query(await readFile("migrations/20261121_wls_file_invites.sql", "utf8"));
  for (const id of Object.values(ids)) await pool.query("INSERT INTO users VALUES($1,true)", [id]);
  await pool.query("INSERT INTO wallets VALUES('fixture-wallet',$1)", [ids.bob]);
  await pool.query("INSERT INTO wnsp_registry VALUES('fixture-registry',$1,$2,'user',$2,true,true,clock_timestamp())", [wave, ids.bob]);
  await pool.query("INSERT INTO wallets VALUES('fixture-reverse-wallet',$1)", [ids.alice]);
  await pool.query("INSERT INTO wnsp_registry VALUES('fixture-reverse-registry',$1,$2,'user',$2,true,true,clock_timestamp())",
    [reverseWave, ids.alice]);
  installMonetaryPoolBoundary(pool);
  const output = await build({ configFile: false, envFile: false, root: path.resolve("tests/browser/wls-application"),
    plugins: [react(), tailwindcss()], css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    build: { write: false, minify: false }, logLevel: "warn" });
  assert(!Array.isArray(output) && "output" in output);
  const assets = new Map<string, string | Uint8Array>(output.output.map(asset => ["/" + asset.fileName, asset.type === "asset" ? asset.source : asset.code]));
  app.use(express.json({ limit: "80kb" }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'");
    next();
  });
  // Authentication fixture is confined to this executable and never imported
  // by application startup. Production routes retain their real authenticate.
  app.post("/fixture/session", (req, res) => {
    if (req.headers.origin !== base || !Object.hasOwn(ids, req.body.actor)) { res.status(403).end(); return; }
    const token = randomBytes(32).toString("hex"), id = ids[req.body.actor as keyof typeof ids];
    sessions.set(token, id); res.setHeader("Set-Cookie", `wls_fixture=${token}; HttpOnly; SameSite=Strict; Path=/`);
    res.json({ id });
  });
  app.use("/api/wls/files/signal/:id", (req, res, next) => {
    if (req.method === "POST") {
      try { validateLocalSignal(req.body); } catch { res.status(403).json({ error: "Loopback signaling required" }); return; }
      if (signalFault?.id === req.params.id) {
        if (req.body.type === "offer" && ++signalFault.offer === 1) {
          res.status(503).json({ error: "Disposable offer failure before storage" }); return;
        }
        if (req.body.type === "answer" && ++signalFault.answer === 1) {
          const json = res.json.bind(res);
          res.json = body => {
            if (body?.ok !== true) return json(body);
            // The route has committed successfully. Truncate a started
            // response instead of allowing a transparent HTTP retry.
            res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "100" });
            res.flushHeaders(); res.write('{"ok":');
            setTimeout(() => res.destroy(), 10);
            return res;
          };
        }
      }
    }
    next();
  });
  registerWlsFileRoutes(app, records, (req, res, next) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)wls_fixture=([a-f0-9]{64})(?:;|$)/)?.[1];
    const id = token && sessions.get(token);
    if (!id) { res.status(401).end(); return; }
    req.user = { id } as Express.User; next();
  }, address => resolveWlsFileRecipient(pool, address));
  registerExplorerRoutes(app, async () => pool, (_req, res) => { res.status(401).end(); });
  app.get("/api/directory/recipients", (req, res) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)wls_fixture=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!token || !sessions.has(token)) { res.status(401).end(); return; }
    res.json({ recipients: [{ username: "synthetic-recipient", waveAddress: wave }], hasMore: false });
  });
  app.use((req, res) => {
    const shell = ["/", "/workspace/wls-files"].includes(req.path);
    const asset = assets.get(shell ? "/index.html" : req.path);
    if (req.method !== "GET" || !asset) { res.status(404).end(); return; }
    res.type(shell ? "html" : req.path.endsWith(".css") ? "css" : "js").send(Buffer.from(asset));
  });
  server.on("upgrade", (_req, peer) => peer.destroy());
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  report = await applicationBrowserChecks({ base, ids, wave, reverseWave, fault: value => { fault = value; }, pool,
    omitRecipientOperation: id => { omittedRecipientOperation = id; },
    disruptSignal: id => { const counters = { id, offer: 0, answer: 0 }; signalFault = counters; return counters; } });
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
  await mkdir("generated-artifacts/wls-application", { recursive: true });
  await writeFile("generated-artifacts/wls-application/native-results.json", JSON.stringify(report, null, 2) + "\n");
}
