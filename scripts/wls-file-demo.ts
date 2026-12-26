import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { startDemo } from "../tests/demo/wls-file/server";
import { storeChecks } from "../tests/demo/wls-file/checks";
import { browserChecks } from "../tests/demo/wls-file/browser-checks";

const args = process.argv.slice(2);
assert(args.every(a => ["--visual", "--store-only"].includes(a)) && new Set(args).size === args.length, "Unknown or duplicate fixture argument");
const socket = process.env.WLS_DEMO_SOCKET;
assert(socket && /^\/tmp\/wls-file-demo\.[A-Za-z0-9]+$/.test(socket), "Only the dedicated disposable socket is permitted");
const visual = args.includes("--visual");
if (!visual) {
  const interfaces = (await readFile("/proc/net/dev", "utf8")).split("\n").filter(x => x.includes(":")).map(x => x.split(":")[0].trim());
  assert(interfaces.includes("lo") && interfaces.every(x => ["lo", "sit0"].includes(x)),
    "Native evidence requires a fresh loopback-only network namespace");
  const route = await readFile("/proc/net/route", "utf8");
  assert(route.trim().split("\n").slice(1).every(line => line.startsWith("lo")), "Unexpected non-loopback route");
}
// nosemgrep: javascript.pg.node-pg-hardcoded-secret.node-pg-hardcoded-secret
const pool = new pg.Pool({ host: socket, port: 55432, user: "fixture", database: "postgres", password: "", max: 4 });
const mode = visual ? "visual" : args.includes("--store-only") ? "store" : "native";
const report: { mode: string; status: string; store: string[]; browser?: unknown; error?: string } = { mode, status: "running", store: [] };
let fixture: Awaited<ReturnType<typeof startDemo>> | undefined;
try {
  if (!visual) report.store = await storeChecks(pool);
  if (!args.includes("--store-only")) {
    const output = await build({
      configFile: false, envFile: false, root: path.resolve("tests/demo/wls-file"),
      plugins: [react()], css: { postcss: { plugins: [] } },
      resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
      build: { write: false, minify: false }, logLevel: "warn",
    });
    assert(!Array.isArray(output) && "output" in output);
    const assets = new Map<string, string | Uint8Array>(output.output.map(a => ["/" + a.fileName, a.type === "asset" ? a.source : a.code]));
    assets.set("/network-probe.js", `self.onmessage=async({data})=>{let fetchResult,wsResult;try{const r=await fetch(data.fetch);fetchResult=r.ok?"allowed":"http-rejected"}catch{fetchResult="rejected"};wsResult=await new Promise(resolve=>{try{const ws=new WebSocket(data.ws);ws.onopen=()=>{ws.close();resolve("allowed")};ws.onerror=()=>resolve("rejected")}catch{resolve("rejected")}});self.postMessage({fetchResult,wsResult})};`);
    fixture = await startDemo(pool, assets, visual ? 8000 : 0, visual);
    console.log(`Synthetic demo: ${fixture.base}. Disposable accounts/storage; not part of ordinary application startup.`);
    if (visual) {
      console.log("Visual mode only; loopback POST origin required. For native transfer evidence run without --visual.");
      await new Promise<void>(resolve => { process.once("SIGTERM", resolve); process.once("SIGINT", resolve); });
    } else report.browser = await browserChecks(fixture, pool);
  }
  report.status = "passed";
} catch (error) {
  report.status = "failed"; report.error = error instanceof Error ? error.stack : String(error); throw error;
} finally {
  await fixture?.close(); await pool.end();
  await mkdir("generated-artifacts/wls-file-demo", { recursive: true });
  // A successful read-only visual run must never overwrite failed native evidence.
  await writeFile(`generated-artifacts/wls-file-demo/results-${mode}.json`, JSON.stringify(report, null, 2) + "\n");
}
