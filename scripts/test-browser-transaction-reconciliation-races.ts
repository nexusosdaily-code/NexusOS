import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import ts from "typescript";
import { build, type Rollup } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Page } from "playwright-core";
import { preparedReconciliationExample } from "../shared/transaction-reconciliation-example";
import { verifyCaseJson } from "../shared/transaction-reconciliation";

declare global {
  interface Window {
    race: { held: boolean; heldIds: number[]; heldKind: string; completed: Record<string, number> };
  }
}

// Only observe handler settlement in the test build. No engine/function mocks,
// timers, result substitution or production test hooks. The finally observer
// means a negative assertion waits for the old handler, not an arbitrary sleep.
const mutation = process.argv.find(arg => arg.startsWith("--mutation="))?.split("=")[1];
const operations = new Set(["check", "prepare", "resolve", "exportCase"]);
// finally:<handler> removes only that handler's generation guard around its
// pending-state cleanup; every other comparison stays intact.
assert.ok(!mutation || ["check", "prepare", "resolve", "exportCase", "unmount",
  "check-late", "prepare-late", "resolve-late",
  ...[...operations].map(name => `finally:${name}`)].includes(mutation));
// The "-late" controls keep each handler's first post-read guard and its
// catch/finally guards (which also protect read failures), removing only the
// later success-path guards that protect publication after engine verification.
function removeLateGuards(inner: string) {
  const read = /g ?!== ?gen\.current/.exec(inner);
  assert.ok(read, "post-read guard exists");
  const at = read.index + read[0].length, end = inner.indexOf("} catch (r)", at);
  assert.ok(end > at, "handler catch exists");
  const rest = inner.slice(at, end);
  const late = rest.replace(/g ?!== ?gen\.current/g, "false").replace(/g ?=== ?gen\.current/g, "true");
  assert.notEqual(late, rest, "later publication guards exist");
  return inner.slice(0, at) + late + inner.slice(end);
}
const built = await build({
  configFile: false, envFile: false,
  root: path.resolve("tests/browser/transaction-reconciliation-races"),
  plugins: [{
    name: "observe-reconciliation-handler-settlement",
    enforce: "pre",
    transform(source, id) {
      if (!id.endsWith("/shared/TransactionReconciliation.tsx")) return;
      const parsed = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const edits: { start: number; end: number; text: string }[] = [];
      for (const node of parsed.statements) {
        // The handlers are nested in the exported React component.
        if (!ts.isFunctionDeclaration(node) || node.name?.text !== "TransactionReconciliation") continue;
        for (const handler of node.body!.statements) {
          if (!ts.isFunctionDeclaration(handler) || !handler.name || !operations.has(handler.name.text)) continue;
          const name = handler.name.text, body = handler.body!;
          let inner = source.slice(body.getStart() + 1, body.end - 1);
          if (mutation === name) {
            inner = inner.replaceAll("g !== gen.current", "false").replaceAll("g!==gen.current", "false")
              .replaceAll("g === gen.current", "true").replaceAll("g===gen.current", "true");
          }
          if (mutation === `${name}-late`) inner = removeLateGuards(inner);
          if (mutation === `finally:${name}`) {
            const guarded = /finally\s*\{\s*if\s*\(\s*g\s*===\s*gen\.current\s*\)\s*setPending\(""\);\s*\}/g;
            assert.equal(inner.match(guarded)?.length, 1, `${name} has one guarded pending cleanup`);
            inner = inner.replace(guarded, `finally { setPending(""); }`);
          }
          edits.push({ start: body.getStart() + 1, end: body.end - 1, text:
            `try {${inner}} finally { window.dispatchEvent(new CustomEvent("reconciliation-operation-completed", {detail:${JSON.stringify(name)}})); }` });
        }
      }
      assert.equal(edits.length, 4, "all four real handlers have settlement observers");
      for (const edit of edits.sort((a, b) => b.start - a.start)) {
        source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
      }
      if (mutation === "unmount") {
        assert.ok(source.includes("useEffect(() => () => { gen.current++; }, []);"));
        source = source.replace("useEffect(() => () => { gen.current++; }, []);", "useEffect(() => () => {}, []);");
      }
      return source;
    },
  }, react()],
  css: { postcss: { plugins: [] } }, resolve: { dedupe: ["react", "react-dom"] },
  build: { write: false, minify: false }, logLevel: "warn",
}) as Rollup.RollupOutput;
const assets = new Map(built.output.map(a => [`/${a.fileName}`, a.type === "asset" ? a.source : a.code]));
const forbidden: string[] = [], errors: string[] = [];
const server = createServer((req, res) => {
  const pathname = new URL(req.url!, "http://fixture.invalid").pathname;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'; worker-src 'none'");
  const asset = assets.get(pathname === "/" ? "/index.html" : pathname);
  if (req.method !== "GET" || asset === undefined) {
    forbidden.push(`${req.method} ${pathname}`); res.writeHead(403).end(); return;
  }
  res.setHeader("Content-Type", pathname === "/" ? "text/html; charset=utf-8" : pathname.endsWith(".css") ? "text/css" : "application/javascript");
  res.end(asset);
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const env = Object.fromEntries(["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "DISPLAY", "XDG_RUNTIME_DIR"]
  .flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
const browser = await chromium.launch({
  headless: true, env, ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const json = await preparedReconciliationExample(), bundle = JSON.parse(json);
const missing = structuredClone(bundle); missing.observedEvidence = null;
const mismatch = structuredClone(bundle); mismatch.observedEvidence.record.amountUnits = "101";
const receipt = JSON.stringify(bundle.proposal.evidence);
const correction = "10000000-0000-4000-8000-000000000001";
const file = (text: string, name = "public.wlscompare") => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });
let passed = 0;

async function count(page: Page, operation: string) {
  return page.evaluate<number>(`window.race.completed[${JSON.stringify(operation)}] || 0`);
}
async function settled(page: Page, operation: string, before: number) {
  await page.waitForFunction(({ operation, before }) => (window.race.completed[operation] || 0) > before, { operation, before });
  // Commit React updates queued by the completed handler before comparing UI.
  await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
}
async function arm(page: Page, kind: "file" | "digest" | "verify", name?: string) {
  return page.evaluate<number>(`window.race.arm(${JSON.stringify(kind)}, ${JSON.stringify(name) ?? "undefined"})`);
}
async function held(page: Page, id?: number) {
  if (id === undefined) await page.waitForFunction(() => window.race.held);
  else await page.waitForFunction(id => window.race.heldIds.includes(id), id);
}
// "read" holds the returned selected-file bytes (the earlier boundary);
// "verify" lets that read return and pass its guard, then holds the next
// real WebCrypto completion inside the unchanged engine's verification.
type Gate = "read" | "verify";
async function gate(page: Page, at: Gate, name: string) { await arm(page, at === "read" ? "file" : "verify", name); }
async function heldAt(page: Page, at: Gate, name: string) {
  await held(page);
  const stage = at === "read" ? "file" : `digest after ${name}`;
  assert.equal(await page.evaluate("window.race.heldKind"), stage, "held at the intended native boundary");
}
const label = (operation: string, at: Gate, action: string) => `${operation}${at === "verify" ? " after read" : ""}: ${action}`;
const controls = ["compare-evidence", "prepared-example", "prepare-receipts", "append-resolution", "export-comparison"];
// The newer operation is still held: its busy label stays, every action
// control stays disabled and the older completion leaves no error or notice.
async function stillBusy(page: Page, busy: [string, string] | null, message: string) {
  if (busy) assert.equal(await page.getByTestId(busy[0]).innerText(), busy[1], `${message}: busy label`);
  for (const id of controls) {
    if (await page.getByTestId(id).count()) assert.equal(await page.getByTestId(id).isDisabled(), true, `${message}: ${id} disabled`);
  }
  assert.equal(await page.getByTestId("text-reconciliation-error").count(), 0, `${message}: no stale error`);
  assert.equal(await page.getByTestId("text-reconciliation-notice").count(), 0, `${message}: no stale notice`);
}
async function check(page: Page, text: string, label: string) {
  await page.getByTestId("comparison-file").setInputFiles(file(text));
  const before = await count(page, "check");
  await page.getByTestId("compare-evidence").click();
  await settled(page, "check", before);
  assert.match(await page.getByTestId("comparison-status").innerText(), new RegExp(label));
}
async function snapshot(page: Page) {
  return {
    text: await page.getByTestId("reconciliation").innerText(),
    urls: await page.evaluate<number>("window.race.urls"),
    correction: await page.getByTestId("input-correction-receipt").count()
      ? await page.getByTestId("input-correction-receipt").inputValue() : null,
  };
}
async function exportJson(page: Page) {
  const download = page.waitForEvent("download");
  await page.getByTestId("export-comparison").click();
  const saved = await download;
  assert.equal(saved.suggestedFilename(), "reconciliation-case.wlscompare");
  const text = readFileSync((await saved.path())!, "utf8");
  await verifyCaseJson(text); // Independent replay of the actual native download.
  return JSON.parse(text);
}

try {
  async function scenario(label: string, run: (page: Page, downloads: string[]) => Promise<void>) {
    const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: "block" });
    const downloads: string[] = [];
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === base && (url.pathname === "/" || assets.has(url.pathname)) && route.request().method() === "GET") return route.continue();
      forbidden.push(route.request().url()); return route.abort();
    });
    await context.routeWebSocket("**/*", socket => { forbidden.push(socket.url()); socket.close(); });
    // Bundle/module loading is allowed; application I/O and storage are not.
    await context.addInitScript({ content: `(() => {
      window.forbiddenIO = [];
      const deny = kind => function () { window.forbiddenIO.push(kind); throw new Error("Forbidden fixture I/O: " + kind); };
      window.fetch = deny("fetch");
      window.XMLHttpRequest = deny("XHR");
      window.WebSocket = deny("WebSocket");
      window.EventSource = deny("EventSource");
      navigator.sendBeacon = deny("beacon");
      Storage.prototype.setItem = deny("storage write");
      IDBFactory.prototype.open = deny("IndexedDB");
      if (window.caches) caches.open = deny("CacheStorage");
    })();` });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(`${label}: ${error.message}`));
    page.on("download", download => downloads.push(download.suggestedFilename()));
    try {
      await page.goto(base);
      await page.getByTestId("reconciliation").waitFor();
      await context.setOffline(true);
      await run(page, downloads);
      assert.deepEqual(await page.evaluate("window.forbiddenIO"), [], `${label}: no attempted I/O`);
      assert.equal(await page.evaluate("window.race.held"), false, `${label}: gate released`);
      passed++;
      console.log(`PASS ${label}`);
    } finally { await context.close(); }
  }

  for (const [at, action] of [["read", "replace"], ["read", "unmount"], ["read", "invalid-old-read"],
    ["verify", "replace"], ["verify", "unmount"]] as const) {
    await scenario(label("check", at, action), async (page, downloads) => {
      const selected = action === "invalid-old-read"
        ? { name: "held.wlscompare", mimeType: "application/json", buffer: Buffer.from([0xc3, 0x28]) }
        : file(json, "held.wlscompare");
      await page.getByTestId("comparison-file").setInputFiles(selected);
      await gate(page, at, "held.wlscompare");
      const before = await count(page, "check");
      await page.getByTestId("compare-evidence").click(); await heldAt(page, at, "held.wlscompare");
      if (action === "unmount") {
        await page.getByTestId("toggle-panel").click();
        await page.getByTestId("toggle-panel").click();
      }
      await check(page, JSON.stringify(mismatch), "Mismatch");
      const newer = await snapshot(page);
      await page.evaluate("window.race.release()");
      await settled(page, "check", before + 1);
      assert.deepEqual(await snapshot(page), newer, "older check cannot replace newer report/error/pending state");
      assert.deepEqual(downloads, []);
    });
  }

  for (const at of ["read", "verify"] as const) for (const action of ["original", "observed", "unmount"] as const) {
    await scenario(label("prepare", at, action), async (page, downloads) => {
      await page.locator("summary").click();
      await page.getByTestId("original-receipt").setInputFiles(file(receipt, "original.wlsfinance"));
      await page.getByTestId("text-observation-subject").waitFor();
      await page.getByTestId("observed-receipt").setInputFiles(file(receipt, "observed.wlsfinance"));
      // The verify gate waits for the second (last) read before the guard.
      const name = at === "read" ? "original.wlsfinance" : "observed.wlsfinance";
      await gate(page, at, name);
      const before = await count(page, "prepare");
      await page.getByTestId("prepare-receipts").click(); await heldAt(page, at, name);
      if (action === "unmount") {
        await page.getByTestId("toggle-panel").click(); await page.getByTestId("toggle-panel").click();
        await check(page, JSON.stringify(mismatch), "Mismatch");
      } else {
        await page.getByTestId(`${action}-receipt`).setInputFiles([]);
        if (action === "original") {
          await page.getByTestId("original-receipt").setInputFiles(file(receipt, "new-original.wlsfinance"));
          await page.getByTestId("text-observation-subject").waitFor();
          await page.getByTestId("observed-receipt").setInputFiles([]);
        }
        await page.getByTestId("prepare-receipts").click();
        await settled(page, "prepare", before);
        assert.match(await page.getByTestId("comparison-status").innerText(), /Missing evidence/);
      }
      const newer = await snapshot(page);
      await page.evaluate("window.race.release()");
      await settled(page, "prepare", before + (action === "unmount" ? 0 : 1));
      assert.deepEqual(await snapshot(page), newer, "old preparation cannot revive old evidence");
      assert.deepEqual(downloads, []);
    });
  }

  for (const at of ["read", "verify"] as const) for (const action of ["support", "correction", "reason", "original", "unmount"] as const) {
    await scenario(label("append", at, action), async (page, downloads) => {
      await check(page, JSON.stringify(missing), "Missing evidence");
      await page.getByTestId("select-resolution-reason").selectOption("receipt-recovered");
      await page.getByTestId("support-file").setInputFiles(file(json, "held-support.wlscompare"));
      await gate(page, at, "held-support.wlscompare");
      const before = await count(page, "resolve");
      await page.getByTestId("append-resolution").click(); await heldAt(page, at, "held-support.wlscompare");
      if (action === "support") await page.getByTestId("support-file").setInputFiles(file(json, "new-support.wlscompare"));
      if (action === "correction") await page.getByTestId("input-correction-receipt").fill(correction);
      if (action === "reason") await page.getByTestId("select-resolution-reason").selectOption("acknowledged");
      if (action === "original") await check(page, JSON.stringify(mismatch), "Mismatch");
      if (action === "unmount") {
        await page.getByTestId("toggle-panel").click(); await page.getByTestId("toggle-panel").click();
        await check(page, JSON.stringify(mismatch), "Mismatch");
      }
      const newer = await snapshot(page);
      await page.evaluate("window.race.release()");
      await settled(page, "resolve", before);
      assert.deepEqual(await snapshot(page), newer, "old append cannot publish a resolution or notice");
      assert.deepEqual(downloads, []);
      const unchanged = await exportJson(page);
      assert.equal(unchanged.resolutions.length, 0, "stale resolution was not retained invisibly");
      if (["support", "correction", "reason"].includes(action)) {
        const next = await count(page, "resolve");
        await page.getByTestId("append-resolution").click();
        await settled(page, "resolve", next);
        const saved = await exportJson(page);
        assert.equal(saved.resolutions.length, 1, "new append works exactly once after cancellation");
        assert.equal(saved.resolutions[0].correctionReceipt, action === "correction" ? correction : null);
        assert.equal(saved.resolutions[0].reason, action === "reason" ? "acknowledged" : "receipt-recovered");
        assert.equal(saved.original.observedEvidence, null, "original evidence remains intact");
      }
    });
  }

  // Export has no selected-file read: hold its real WebCrypto digest instead.
  // All evidence still comes from selected files and the engine is unchanged.
  for (const action of ["original", "correction", "unmount"] as const) {
    await scenario(`export: ${action}`, async (page, downloads) => {
      await check(page, json, "Matched");
      await arm(page, "digest");
      const before = await count(page, "exportCase");
      await page.getByTestId("export-comparison").click(); await held(page);
      if (action === "correction") await page.getByTestId("input-correction-receipt").fill(correction);
      if (action === "original") await check(page, JSON.stringify(mismatch), "Mismatch");
      if (action === "unmount") {
        await page.getByTestId("toggle-panel").click(); await page.getByTestId("toggle-panel").click();
        await check(page, JSON.stringify(missing), "Missing evidence");
      }
      const newer = await snapshot(page);
      await page.evaluate("window.race.release()");
      await settled(page, "exportCase", before);
      assert.deepEqual(await snapshot(page), newer, "stale export cannot create an object URL or notice");
      assert.deepEqual(downloads, [], "stale export must not trigger a native download");
      const saved = await exportJson(page);
      assert.equal(saved.original.observedEvidence === null, action === "unmount");
      assert.equal(downloads.length, 1, "only the newly requested export downloads");
    });
  }
  assert.deepEqual(forbidden, [], "no API, provider or non-fixture requests");
  assert.deepEqual(errors, [], "no browser exceptions");
  // Both completions held at once. Release only the older one while the newer
  // remains held, so the newer pending state must survive the older finally.
  for (const operation of ["check", "prepare", "resolve", "exportCase"] as const) {
    await scenario(`overlap: ${operation} older released while newer held`, async (page, downloads) => {
      let before = 0, older = 0, newer = 0, busy: [string, string] | null = null;
      if (operation === "check") {
        // The older read is invalid UTF-8, so a stale error would also be visible.
        await page.getByTestId("comparison-file").setInputFiles({ name: "old.wlscompare", mimeType: "application/json", buffer: Buffer.from([0xc3, 0x28]) });
        older = await arm(page, "file", "old.wlscompare");
        before = await count(page, "check");
        await page.getByTestId("compare-evidence").click(); await held(page, older);
        await page.getByTestId("comparison-file").setInputFiles(file(JSON.stringify(mismatch), "new.wlscompare"));
        newer = await arm(page, "file", "new.wlscompare");
        await page.getByTestId("compare-evidence").click();
        busy = ["compare-evidence", "Checking…"];
      } else if (operation === "prepare") {
        await page.locator("summary").click();
        await page.getByTestId("original-receipt").setInputFiles(file(receipt, "original.wlsfinance"));
        await page.getByTestId("text-observation-subject").waitFor();
        await page.getByTestId("observed-receipt").setInputFiles(file(receipt, "observed.wlsfinance"));
        older = await arm(page, "file", "original.wlsfinance");
        before = await count(page, "prepare");
        await page.getByTestId("prepare-receipts").click(); await held(page, older);
        await page.getByTestId("observed-receipt").setInputFiles([]);
        newer = await arm(page, "file", "original.wlsfinance");
        await page.getByTestId("prepare-receipts").click();
      } else if (operation === "resolve") {
        await check(page, JSON.stringify(missing), "Missing evidence");
        await page.getByTestId("select-resolution-reason").selectOption("receipt-recovered");
        await page.getByTestId("support-file").setInputFiles(file(json, "old-support.wlscompare"));
        older = await arm(page, "file", "old-support.wlscompare");
        before = await count(page, "resolve");
        await page.getByTestId("append-resolution").click(); await held(page, older);
        await page.getByTestId("support-file").setInputFiles(file(json, "new-support.wlscompare"));
        newer = await arm(page, "file", "new-support.wlscompare");
        await page.getByTestId("append-resolution").click();
        busy = ["append-resolution", "Appending…"];
      } else {
        await check(page, json, "Matched");
        older = await arm(page, "digest");
        before = await count(page, "exportCase");
        await page.getByTestId("export-comparison").click(); await held(page, older);
        await page.getByTestId("input-correction-receipt").fill(correction);
        newer = await arm(page, "digest");
        await page.getByTestId("export-comparison").click();
        busy = ["export-comparison", "Exporting…"];
      }
      await held(page, newer);
      assert.deepEqual((await page.evaluate<number[]>("window.race.heldIds")).sort(), [older, newer].sort(), "both completions held simultaneously");
      await stillBusy(page, busy, "before older release");
      const urls = await page.evaluate<number>("window.race.urls");
      await page.evaluate(`window.race.release(${older})`);
      await settled(page, operation, before);
      assert.equal(await count(page, operation), before + 1, "only the older handler has settled");
      assert.deepEqual(await page.evaluate<number[]>("window.race.heldIds"), [newer], "newer completion still held");
      await stillBusy(page, busy, "after older release");
      assert.equal(await page.evaluate<number>("window.race.urls"), urls, "older completion created no object URL");
      assert.deepEqual(downloads, []);

      const download = operation === "exportCase" ? page.waitForEvent("download") : null;
      await page.evaluate(`window.race.release(${newer})`);
      await settled(page, operation, before + 1);
      for (const id of controls) {
        if (await page.getByTestId(id).count() && id !== "prepare-receipts" && id !== "compare-evidence") {
          assert.equal(await page.getByTestId(id).isDisabled(), false, `${id} enabled after newer completion`);
        }
      }
      if (busy) assert.notEqual(await page.getByTestId(busy[0]).innerText(), busy[1], "busy label cleared by its own completion");
      if (operation === "check") {
        assert.match(await page.getByTestId("comparison-status").innerText(), /Mismatch/);
        assert.equal(await page.getByTestId("text-reconciliation-error").count(), 0, "no stale read error");
      } else if (operation === "prepare") {
        assert.match(await page.getByTestId("comparison-status").innerText(), /Missing evidence/);
      } else if (operation === "resolve") {
        assert.match(await page.getByTestId("text-reconciliation-notice").innerText(), /Resolution appended/);
        const saved = await exportJson(page);
        assert.equal(saved.resolutions.length, 1, "only the newer append was recorded");
      } else {
        const saved = await download!;
        await verifyCaseJson(readFileSync((await saved.path())!, "utf8"));
        assert.deepEqual(downloads, ["reconciliation-case.wlscompare"], "only the newer export downloads");
        assert.match(await page.getByTestId("text-reconciliation-notice").innerText(), /exported/);
      }
    });
  }
  assert.equal(passed, 28);
  console.log("PASS 28 deterministic native Chromium races; real File reads and WebCrypto, offline, zero network/storage/financial effects.");
} finally {
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
