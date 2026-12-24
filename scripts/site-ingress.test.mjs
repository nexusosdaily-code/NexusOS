import { test } from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { request } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

async function start(t, role, port = 0) {
  const child = fork(new URL("./fixtures/site-ingress.mjs", import.meta.url), [role, String(port)], {
    execArgv: ["--import", "tsx"], stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { PATH: process.env.PATH, NODE_ENV: "development" },
  });
  const messages = [];
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.on("message", message => messages.push(message));
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  });
  await until(() => messages.some(message => message.ready), () => stderr);
  return { child, messages, ...messages.find(message => message.ready).ready };
}
async function until(predicate, detail = () => "") {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await delay(25);
  }
  assert.fail(`Fixture did not reach expected state: ${detail()}`);
}
function get(target, path = "/", method = "GET", body = "", headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: target.host, port: target.port, path, method, agent: false,
      headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
    }, res => {
      let text = "";
      res.on("data", chunk => { text += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture request timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

test("backend death is reported while ingress survives, and restart restores guarded forwarding", { timeout: 20000 }, async t => {
  const backend = await start(t, "backend");
  const ingress = await start(t, "ingress", backend.port);
  assert.equal((await get(ingress, "/spectral-ide")).status, 200);
  await until(() => ingress.messages.some(m => m.report?.includes("connection available")));
  const exited = once(backend.child, "exit");
  backend.child.kill("SIGKILL");
  await exited;
  // Detection is proactive: no browser request is needed to notice the death.
  await until(() => ingress.messages.some(m => m.report?.includes("Backend unavailable")));
  assert.equal(ingress.child.exitCode, null);
  const down = await get(ingress, "/spectral-ide?secret=do-not-reflect");
  assert.equal(down.status, 503);
  assert.match(down.text, /Restart the API Server workflow/);
  assert.match(down.text, /not automatically retried/);
  assert.equal(down.headers["cache-control"], "no-store");
  assert.match(down.headers["content-type"], /^text\/html/);
  assert.match(down.headers["content-security-policy"], /default-src 'none'/);
  assert.match(down.headers["content-security-policy"], /form-action 'none'/);
  for (const href of ["/", "/ce-se-pipeline", "/wls-verifier/"]) {
    assert(down.text.includes(`href="${href}"`), `missing recovery link ${href}`);
  }
  assert.doesNotMatch(down.text, /<script|<form|http-equiv=["']?refresh/i,
    "recovery must require explicit navigation and never auto-reload or submit");
  assert.doesNotMatch(down.text, /secret|do-not-reflect|heap|pid|ECONNREFUSED|8080|127\.0\.0\.1/i);
  assert.equal((await get(ingress, "/save", "POST", "must-not-replay")).status, 503);
  const restart = await start(t, "backend", backend.port);
  await until(() => ingress.messages.filter(m => m.report?.includes("connection available")).length === 2);
  assert.equal(restart.messages.filter(m => m.request).length, 0, "probes and restart must not issue HTTP requests or replay POSTs");
  assert.equal((await get(ingress, "/spectral-ide")).status, 200);
  for (const path of ["/.env", "/%252eenv", "/server/index.ts", "/scripts/private.ts",
    "/artifacts/api-server/server/index.ts", "/@fs/etc/passwd", "/%zz",
    "/src/../.env", "/node_modules/.vite/preview/deps/_metadata.json"]) {
    assert.equal((await get(ingress, path)).status, 404, path);
  }
  const source = "/src/main.tsx?v=one&raw";
  assert.equal(JSON.parse((await get(ingress, source)).text).url, source);
  assert.equal((await get(ingress, "/api/private")).status, 401);
  assert.equal((await get(ingress, "/api/auth/login", "POST", "synthetic", {
    origin: "https://attacker.invalid", cookie: "auth_token=synthetic",
  })).status, 403);
  assert(restart.messages.filter(m => m.request).every(m => !["127.0.0.1", "::1"].includes(m.request.remote)));
  assert(!restart.messages.some(m => m.request?.url === "/save"));
});

test("an interrupted POST is forwarded exactly once, never replayed on recovery", { timeout: 15000 }, async t => {
  const backend = await start(t, "backend");
  const ingress = await start(t, "ingress", backend.port);
  const interrupted = await get(ingress, "/interrupt", "POST", "synthetic action");
  assert.equal(interrupted.status, 503, "explicit failure must not invite an empty-response transport retry");
  assert.match(interrupted.text, /check its result before submitting/);
  await until(() => backend.messages.some(m => m.interrupted));
  await delay(200);
  assert.equal(backend.messages.filter(m => m.request?.url === "/interrupt").length, 1);
  assert.equal((await get(ingress)).status, 200);
  assert.equal(backend.messages.filter(m => m.request?.url === "/interrupt").length, 1);
  await assert.rejects(get(ingress, "/partial"), /aborted|reset|closed/i);
});

test("only the development command opts in; production retains its original transport", async () => {
  const entry = await readFile(new URL("../artifacts/nexusos/site-ingress.mjs", import.meta.url), "utf8");
  const pkg = JSON.parse(await readFile(new URL("../artifacts/nexusos/package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.dev, "NODE_ENV=development node ./site-ingress.mjs");
  assert.equal(pkg.scripts.start, "node ./site-ingress.mjs");
  assert.match(entry, /process\.env\.NODE_ENV === "development"\s*\? createDevelopmentIngress/);
  assert.match(entry, /: createServer\(\{ allowHalfOpen: true \}/);
  assert.match(entry, /family === "IPv4" && !address\.internal/);
});
