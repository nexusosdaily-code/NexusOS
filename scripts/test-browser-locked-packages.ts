import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import { chromium, firefox, webkit } from "playwright-core";
import { getCollectionProgramSource } from "../shared/wls-library";
import { COLLECTION_V0_1_PROGRAM_IDS, MAP_PROGRAM_IDS } from "../shared/wls-library-catalogue";
import { LOCKED_PACKAGE_CSP } from "../tests/browser/locked-packages/policy";

function assertSourceMembership(programs: unknown, ids: readonly string[], kind: string) {
  const message = `Browser/Node ${kind} source catalogue membership`;
  assert.ok(Array.isArray(programs), message);
  // Compare the full lists, not sets: duplicate IDs must not hide missing
  // sources or pass as extra evidence. Evidence order is not significant.
  assert.deepEqual(programs.map(program => program?.id).sort(), [...ids].sort(), message);
}

const engines = { chromium, firefox, webkit };
const requested = process.argv.slice(2);
if (!requested.length) requested.push("chromium");
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown browser: ${name}`);
const replacements = new Map([
  [path.resolve("shared/wls-library.ts"), [
    "export function getCollectionProgramSource(program: string): string {",
    `\nconst replacement = globalThis.__lockedProbe.load(program);
     if (replacement !== undefined) return replacement;\n`,
  ]],
  [path.resolve("shared/wls-collection-vm.ts"), [
    "export function executeCollection(source: string, inputs: Readonly<Record<string, unknown>>) {",
    "\nglobalThis.__lockedProbe.executions.push(source);\n",
  ]],
  [path.resolve("shared/wls-map-vm.ts"), [
    "export function executeMap(source: string, inputs: Readonly<Record<string, unknown>>, cycleBudget: number = MAP_LIMITS.cycles) {",
    "\nglobalThis.__lockedProbe.executions.push(source);\n",
  ]],
]);
const instrumented = new Set<string>();
const bundle = await build({
  configFile: false, envFile: false, root: path.resolve("tests/browser/locked-packages"),
  css: { postcss: { plugins: [] } },
  plugins: [{
    name: "fixture-only-observers", enforce: "pre",
    transform(code, id) {
      const entry = replacements.get(id);
      if (!entry) return;
      const [signature, insertion] = entry;
      assert.equal(code.split(signature).length, 2, `Observer anchor changed in ${id}`);
      instrumented.add(id);
      return code.replace(signature, signature + insertion);
    },
  }],
  build: { write: false, minify: false, target: "es2022" }, logLevel: "warn",
});
assert.equal(instrumented.size, 3, "Source loader and both VM observers must be installed");
assert.ok(!Array.isArray(bundle) && "output" in bundle);
const assets = new Map(bundle.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset"
    ? (typeof asset.source === "string" ? asset.source : Buffer.from(asset.source))
    : asset.code,
]));
// No app, database, account, provider, environment file or application config.
// Every permitted asset is fulfilled in memory; any server arrival is a failure.
const arrivals: string[] = [];
const server = createServer((req, res) => { arrivals.push(req.url!); res.writeHead(403).end(); });
server.on("upgrade", (req, socket) => { arrivals.push(req.url!); socket.destroy(); });
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
try {
  for (const name of requested) {
    const browser = await engines[name as keyof typeof engines].launch({
      ...(name === "chromium" ? {
        ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      } : {}),
    }).catch(cause => {
      throw new Error(`Requested ${name} unavailable; install its Playwright browser and host libraries. Not a pass.`, { cause });
    });
    let successLines: string[] = [];
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const forbidden: string[] = [], errors: string[] = [];
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        const key = url.pathname === "/" ? "/index.html" : url.pathname;
        if (url.origin !== origin || !assets.has(key) ||
          !["GET", "HEAD"].includes(route.request().method()) || url.search) {
          forbidden.push(url.href);
          return route.abort();
        }
        return route.fulfill({
          contentType: key.endsWith(".html") ? "text/html" : "application/javascript",
          headers: { "Content-Security-Policy": LOCKED_PACKAGE_CSP },
          body: assets.get(key),
        });
      });
      await context.routeWebSocket("**/*", socket => { forbidden.push(socket.url()); socket.close(); });
      context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
      const page = await context.newPage();
      await page.goto(origin);
      await page.waitForFunction(() => Boolean((globalThis as any).lockedFixture));
      const evidence = await page.evaluate(() => (globalThis as any).lockedFixture.run());
      const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
      assertSourceMembership(evidence.locked.programs, COLLECTION_V0_1_PROGRAM_IDS, "collection");
      assertSourceMembership(evidence.mapLocked.programs, MAP_PROGRAM_IDS, "map");
      assert.equal(evidence.locked.manifestSha256, sha256(evidence.manifest), "Browser/Node manifest SHA-256 parity");
      for (const program of evidence.locked.programs) {
        assert.equal(program.sha256, sha256(getCollectionProgramSource(program.id)),
          `Browser/Node source SHA-256 parity: ${program.id}`);
      }
      assert.equal(evidence.mapLocked.manifestSha256, sha256(evidence.mapManifest), "Browser/Node map manifest SHA-256 parity");
      for (const program of evidence.mapLocked.programs) {
        assert.equal(program.sha256, sha256(getCollectionProgramSource(program.id)),
          `Browser/Node map source SHA-256 parity: ${program.id}`);
      }
      assert.equal(evidence.checks.length, 7);
      assert.deepEqual(errors, [], "No uncaught browser faults");
      assert.deepEqual(forbidden, [], "No API, socket or external attempts");
      assert.deepEqual(arrivals, [], "No requests forwarded, even to the loopback sentinel");
      successLines = [
        `PASS ${name} ${browser.version()}: Node SHA-256 parity for manifest and ${evidence.locked.programs.length} sources`,
        ...evidence.checks.map((check: string) => `  PASS ${check}`),
      ];
      await context.close();
    } finally { await browser.close(); }
    for (const line of successLines) console.log(line);
  }
} finally { await new Promise<void>(resolve => server.close(() => resolve())); }
