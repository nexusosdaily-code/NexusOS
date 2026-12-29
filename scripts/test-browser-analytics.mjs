import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium, firefox, webkit } from "playwright-core";

const VIEWPORT_WIDTH = 390;
const VIEWPORT_HEIGHT = 844;

const engines = { chromium, firefox, webkit };
const args = process.argv.slice(2);
const requested = args.length ? args : ["chromium"];
for (const name of requested) {
  assert.ok(Object.hasOwn(engines, name), `Unknown browser engine: ${name}`);
}
assert.equal(new Set(requested).size, requested.length, "Duplicate engines are not a matrix");

const root = path.resolve("tests/browser/analytics");
const built = await build({
  configFile: false,
  envFile: false,
  root,
  plugins: [react(), tailwindcss()],
  css: { postcss: { plugins: [] } },
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ],
  },
  build: { write: false, minify: false },
  logLevel: "warn",
});

const assets = new Map(
  built.output.map((a) => [`/${a.fileName}`, a.type === "asset" ? a.source : a.code]),
);

const observedAt = "2026-12-16T10:00:00.000Z";
const nowIso = new Date().toISOString();
const staleIso = new Date(Date.now() - 600_000).toISOString();

const fixtureOverview = {
  blockCount: 142,
  highestBlockNumber: 141,
  numberingGaps: 0,
  monetaryBlockCount: 19,
  publicExecutionCount: 8,
  observedAt,
};

const fixtureBlocksPage = {
  items: [
    {
      id: "blk-141",
      blockNumber: 141,
      recordedAt: "2026-12-16T09:58:00.000Z",
      kind: "monetary",
      version: 1,
      hash: "a".repeat(64),
      previousHash: "b".repeat(64),
      receiptId: "00000000-0000-4000-8000-000000000141",
      commitment: "c".repeat(64),
      transactionCount: 1,
      integrity: "public_linkage_checked",
    },
    {
      id: "blk-140",
      blockNumber: 140,
      recordedAt: "2026-12-16T09:50:00.000Z",
      kind: "wls_file",
      version: 1,
      hash: "d".repeat(64),
      previousHash: "e".repeat(64),
      receiptId: "00000000-0000-4000-8000-000000000140",
      commitment: "f".repeat(64),
      transactionCount: 1,
      integrity: "public_linkage_checked",
    },
    {
      id: "blk-139",
      blockNumber: 139,
      recordedAt: "2026-12-16T09:40:00.000Z",
      kind: "legacy",
      version: null,
      hash: null,
      previousHash: null,
      receiptId: null,
      commitment: null,
      transactionCount: null,
      integrity: "legacy_unverified",
    },
  ],
  total: 142,
  limit: 25,
  offset: 0,
  observedAt,
};

const fixtureNodes = {
  nodes: [
    { id: "n1", emissionBand: "BLUE", status: "active", lastBeaconAt: nowIso },
    { id: "n2", emissionBand: "BLUE", status: "active", lastBeaconAt: nowIso },
    { id: "n3", emissionBand: "GREEN", status: "active", lastBeaconAt: staleIso },
    { id: "n4", emissionBand: "RED", status: "inactive", lastBeaconAt: staleIso },
  ],
  total: 4,
  active: 2,
};

let signedIn = true;
const requests = [];
const forbidden = [];
const results = [];

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://fixture.invalid");
  requests.push({ method: req.method, path: url.pathname, query: url.search });
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'",
  );

  if (req.method !== "GET") {
    forbidden.push(`${req.method} ${req.url}`);
    res.writeHead(500).end();
    return;
  }
  if (url.pathname === "/favicon.ico") {
    res.writeHead(204).end();
    return;
  }
  if (url.pathname === "/workspace/analytics" || url.pathname === "/auth" || url.pathname === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end(assets.get("/index.html"));
    return;
  }
  if (assets.has(url.pathname)) {
    res.setHeader(
      "Content-Type",
      url.pathname.endsWith(".css") ? "text/css" : "application/javascript",
    );
    res.end(assets.get(url.pathname));
    return;
  }

  res.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/auth/me") {
    if (!signedIn) {
      res.writeHead(401).end(JSON.stringify({ error: "Not authenticated" }));
      return;
    }
    res.end(
      JSON.stringify({
        user: {
          id: "synthetic-analytics-user",
          username: "synthetic_viewer",
          role: "user",
        },
      }),
    );
    return;
  }
  if (url.pathname === "/api/explorer/overview") {
    res.end(JSON.stringify(fixtureOverview));
    return;
  }
  if (url.pathname === "/api/explorer/blocks") {
    res.end(JSON.stringify(fixtureBlocksPage));
    return;
  }
  if (url.pathname === "/api/network/nodes") {
    res.end(JSON.stringify(fixtureNodes));
    return;
  }

  forbidden.push(req.url);
  res.writeHead(500).end(JSON.stringify({ error: "Unexpected fixture request" }));
});

server.on("upgrade", (req, socket) => {
  forbidden.push(`socket:${req.url}`);
  socket.destroy();
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  assert.equal(
    metrics.innerWidth,
    VIEWPORT_WIDTH,
    `${label}: expected viewport width ${VIEWPORT_WIDTH}, got ${metrics.innerWidth}`,
  );
  assert.ok(
    metrics.docScrollWidth <= VIEWPORT_WIDTH,
    `${label}: documentElement.scrollWidth (${metrics.docScrollWidth}) exceeded ${VIEWPORT_WIDTH}px`,
  );
  assert.ok(
    metrics.bodyScrollWidth <= VIEWPORT_WIDTH,
    `${label}: body.scrollWidth (${metrics.bodyScrollWidth}) exceeded ${VIEWPORT_WIDTH}px`,
  );
}

async function assertStyledLayout(page, label) {
  const layout = await page.evaluate(() => {
    const tabs = document.querySelector('[data-testid="tabs-analytics"]');
    const kpiCard = document.querySelector('[data-testid="card-confirmed-blocks"]');
    const kpiGrid = kpiCard?.parentElement;
    const tabRects = ["tab-spectrum", "tab-blocks", "tab-physics"].map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      const r = el?.getBoundingClientRect();
      return { id, left: r?.left ?? 0, right: r?.right ?? 0, width: r?.width ?? 0, height: r?.height ?? 0 };
    });
    return {
      tabsDisplay: tabs ? getComputedStyle(tabs).display : null,
      tabsColumns: tabs ? getComputedStyle(tabs).gridTemplateColumns.split(" ").filter(Boolean).length : 0,
      tabsRight: tabs ? tabs.getBoundingClientRect().right : 0,
      kpiDisplay: kpiGrid ? getComputedStyle(kpiGrid).display : null,
      kpiColumns: kpiGrid ? getComputedStyle(kpiGrid).gridTemplateColumns.split(" ").filter(Boolean).length : 0,
      tabRects,
    };
  });
  assert.equal(layout.tabsDisplay, "grid", `${label}: TabsList must be styled as CSS grid`);
  assert.equal(layout.tabsColumns, 3, `${label}: TabsList must render 3 columns`);
  assert.ok(layout.tabsRight <= VIEWPORT_WIDTH + 1, `${label}: TabsList must fit within ${VIEWPORT_WIDTH}px`);
  assert.equal(layout.kpiDisplay, "grid", `${label}: KPI cards must be styled as CSS grid`);
  assert.equal(layout.kpiColumns, 2, `${label}: KPI grid must render 2 columns at 390px`);
  for (let i = 0; i < layout.tabRects.length - 1; i++) {
    assert.ok(
      layout.tabRects[i].right <= layout.tabRects[i + 1].left + 1,
      `${label}: tab ${layout.tabRects[i].id} overlaps ${layout.tabRects[i + 1].id}`,
    );
  }
}

async function assertNoClippedElements(page, selectors, label) {
  const issues = await page.evaluate(
    ({ selectors, maxRight }) => {
      const problems = [];
      for (const selector of selectors) {
        const els = Array.from(document.querySelectorAll(selector));
        if (els.length === 0) {
          problems.push({ selector, issue: "element not found" });
          continue;
        }
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) {
            problems.push({ selector, text: el.textContent?.trim(), issue: "zero-sized element" });
            continue;
          }
          if (rect.left < -1 || rect.right > maxRight + 1) {
            problems.push({
              selector,
              text: el.textContent?.trim(),
              issue: `extends outside viewport (${rect.left.toFixed(1)}..${rect.right.toFixed(1)} vs ${maxRight})`,
            });
          }
          const targets = [el, ...Array.from(el.querySelectorAll("span, div, button, p, h1, h2, h3"))];
          for (const node of targets) {
            const style = getComputedStyle(node);
            const hasDirectText = Array.from(node.childNodes).some(
              (c) => c.nodeType === Node.TEXT_NODE && c.textContent && c.textContent.trim().length > 0,
            );
            if (!hasDirectText) continue;
            if (node.scrollWidth > node.clientWidth + 1) {
              problems.push({
                selector,
                text: node.textContent?.trim(),
                issue: `text clipped horizontally (scrollWidth=${node.scrollWidth} > clientWidth=${node.clientWidth}, overflow=${style.overflowX}, whiteSpace=${style.whiteSpace})`,
              });
            }
            const box = node.getBoundingClientRect();
            const boxes = [box];
            for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
              const aStyle = getComputedStyle(ancestor);
              if (/(hidden|clip|auto|scroll)/.test(`${aStyle.overflowX} ${aStyle.overflowY}`)) {
                boxes.push(ancestor.getBoundingClientRect());
              }
            }
            for (const child of node.childNodes) {
              if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(child);
              for (const r of Array.from(range.getClientRects())) {
                if (r.width === 0 || r.height === 0) continue;
                for (const b of boxes) {
                  if (r.left < b.left - 1 || r.right > b.right + 1) {
                    problems.push({
                      selector,
                      text: child.textContent.trim(),
                      issue: `text glyph range (${r.left.toFixed(1)}..${r.right.toFixed(1)}) clipped by box (${b.left.toFixed(1)}..${b.right.toFixed(1)})`,
                    });
                    break;
                  }
                }
              }
            }
          }
        }
      }
      return problems;
    },
    { selectors, maxRight: VIEWPORT_WIDTH },
  );
  assert.deepEqual(issues, [], `${label}: clipped or overflowing elements detected`);
}

async function checkEngine(name) {
  let browser;
  const result = { engine: name, status: "running", tabs: [] };
  results.push(result);
  requests.length = 0;
  forbidden.length = 0;
  const errors = [];

  try {
    const env = Object.fromEntries(
      [
        "PATH",
        "HOME",
        "TMPDIR",
        "DISPLAY",
        "XDG_CACHE_HOME",
        "FONTCONFIG_FILE",
        "FONTCONFIG_PATH",
        "XDG_DATA_DIRS",
        ...(name === "chromium"
          ? []
          : [
              "LD_LIBRARY_PATH",
              "LIBGL_ALWAYS_SOFTWARE",
              "EGL_PLATFORM",
              "__EGL_VENDOR_LIBRARY_FILENAMES",
              "LIBGL_DRIVERS_PATH",
              "GIO_EXTRA_MODULES",
              "GST_PLUGIN_SYSTEM_PATH_1_0",
              "GST_PLUGIN_SCANNER_1_0",
            ]),
      ]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );

    browser = await engines[name].launch({
      headless: true,
      env,
      ...(name === "chromium"
        ? {
            ...(existsSync("/repl/tools/bin/chromium")
              ? { executablePath: "/repl/tools/bin/chromium" }
              : {}),
            args: ["--no-sandbox", "--disable-dev-shm-usage"],
          }
        : {}),
    });
    result.version = browser.version();

    const context = await browser.newContext({
      viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      forbidden.push(route.request().url());
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      forbidden.push(socket.url());
      socket.close();
    });

    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));

    // 1. Confirm /workspace/analytics redirects to /auth when signed out
    signedIn = false;
    await page.goto(`${base}/workspace/analytics`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Fixture sign-in destination" }).waitFor();

    // 2. Load /workspace/analytics when signed in at 390px width
    signedIn = true;
    await page.goto(`${base}/workspace/analytics`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("text-title").waitFor();

    // Wait for live/fixture telemetry figures to render
    await page.getByTestId("card-confirmed-blocks").getByText("142", { exact: true }).waitFor();
    await page.getByTestId("card-confirmed-blocks").getByText("Height #141", { exact: true }).waitFor();
    await page.getByTestId("card-public-receipts").getByText("19", { exact: true }).waitFor();
    await page.getByTestId("card-active-nodes").getByText("2", { exact: true }).waitFor();
    await page.getByTestId("card-active-nodes").getByText("of 4 registered", { exact: true }).waitFor();
    await page.getByTestId("card-public-executions").getByText("8", { exact: true }).waitFor();

    // Confirm Spectrum Bands tab renders band distribution bar and band stats cleanly
    await page.getByTestId("spectrum-bar").waitFor();
    await page.getByTestId("band-stats-blue").getByText("50%", { exact: true }).waitFor();
    await page.getByTestId("band-stats-blue").getByText("2 nodes", { exact: true }).waitFor();
    await page.getByTestId("band-stats-blue").getByText("2 active", { exact: true }).waitFor();

    await assertStyledLayout(page, `${name} Spectrum Bands tab`);
    await assertNoHorizontalOverflow(page, `${name} Spectrum Bands tab`);
    await assertNoClippedElements(
      page,
      [
        '[data-testid="card-confirmed-blocks"]',
        '[data-testid="card-public-receipts"]',
        '[data-testid="card-active-nodes"]',
        '[data-testid="card-public-executions"]',
        '[data-testid="tab-spectrum"]',
        '[data-testid="tab-blocks"]',
        '[data-testid="tab-physics"]',
        '[data-testid="spectrum-bar"]',
        '[data-testid="band-stats-blue"]',
        '[data-testid="band-stats-green"]',
        '[data-testid="band-stats-red"]',
      ],
      `${name} Spectrum Bands tab`,
    );
    await mkdir("generated-artifacts/analytics", { recursive: true });
    await page.screenshot({ path: `generated-artifacts/analytics/${name}-390-spectrum.png`, fullPage: true });
    result.tabs.push("spectrum");

    // 3. Switch to Recent Blocks tab and assert layout + content
    await page.getByTestId("tab-blocks").click();
    await page.getByTestId("recent-block-141").waitFor();
    await page.getByTestId("recent-block-141").getByText("Monetary Receipt", { exact: true }).waitFor();
    await page.getByTestId("recent-block-141").getByText("Public linkage checked", { exact: true }).waitFor();
    await page.getByTestId("recent-block-139").getByText("Legacy unverified", { exact: true }).waitFor();

    await assertStyledLayout(page, `${name} Recent Blocks tab`);
    await assertNoHorizontalOverflow(page, `${name} Recent Blocks tab`);
    await assertNoClippedElements(
      page,
      [
        '[data-testid="tab-spectrum"]',
        '[data-testid="tab-blocks"]',
        '[data-testid="tab-physics"]',
        '[data-testid="recent-block-141"]',
        '[data-testid="recent-block-140"]',
        '[data-testid="recent-block-139"]',
      ],
      `${name} Recent Blocks tab`,
    );
    await page.screenshot({ path: `generated-artifacts/analytics/${name}-390-blocks.png`, fullPage: true });
    result.tabs.push("blocks");

    // 4. Switch to Physics Ref tab and assert layout + content
    await page.getByTestId("tab-physics").click();
    await page.getByTestId("card-lambda-physics").waitFor();
    await page.getByTestId("card-conservation").getByText("EQUAL", { exact: true }).waitFor();

    await assertStyledLayout(page, `${name} Physics Ref tab`);
    await assertNoHorizontalOverflow(page, `${name} Physics Ref tab`);
    await assertNoClippedElements(
      page,
      [
        '[data-testid="tab-spectrum"]',
        '[data-testid="tab-blocks"]',
        '[data-testid="tab-physics"]',
        '[data-testid="card-lambda-physics"]',
        '[data-testid="card-conservation"]',
      ],
      `${name} Physics Ref tab`,
    );
    await page.screenshot({ path: `generated-artifacts/analytics/${name}-390-physics.png`, fullPage: true });
    result.tabs.push("physics");

    assert.deepEqual(forbidden, [], `${name}: no unexpected or external requests`);
    assert.deepEqual(errors, [], `${name}: no page runtime errors`);
    assert.ok(
      requests.every((r) => r.method === "GET"),
      `${name}: read-only GET requests only`,
    );

    result.status = "passed";
    await context.close();
    await browser.close();
    browser = undefined;
    console.log(
      `PASS ${name} (${result.version}): signed-in /workspace/analytics at 390px verified across Spectrum Bands, Recent Blocks, and Physics Ref tabs with zero overflow and zero clipped labels.`,
    );
  } catch (error) {
    result.status = "failed";
    result.error = error.stack;
    throw error;
  } finally {
    await browser?.close();
  }
}

try {
  const failures = [];
  for (const name of requested) {
    try {
      await checkEngine(name);
    } catch (error) {
      failures.push(error);
      console.error(`FAIL ${name}: ${error.message}`);
    }
  }
  if (failures.length) {
    throw new AggregateError(failures, "Spectral Analytics 390px browser checks failed");
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await mkdir("generated-artifacts/analytics", { recursive: true });
  await writeFile(
    "generated-artifacts/analytics/results.json",
    `${JSON.stringify({ requested, viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT }, results }, null, 2)}\n`,
  );
}
