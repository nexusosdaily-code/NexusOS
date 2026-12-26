import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium, firefox, webkit } from "playwright-core";

const engines = { chromium, firefox, webkit };
const args = process.argv.slice(2);
const serve = args.includes("--serve");
assert.ok(!serve || args.length === 1, "--serve cannot be combined with engines");
const requested = serve ? [] : args.length ? args : ["chromium"];
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown engine: ${name}`);

// Root sizing changes rem spacing as well as rem text; it is not text-only
// enlargement. Reduced desktop CSS viewports model page-zoom reflow, not DPR.
const scenarios = [
  ...[320, 360, 402].flatMap(width => [1, 2].flatMap(scale => [
    { mode: "text", width, scale, mobile: true },
    { mode: "root", width, scale, mobile: true },
  ])),
  ...[2, 4].flatMap(zoom => [1, 2].map(scale => ({
    mode: `zoom-equivalent-${zoom * 100}-root`,
    width: 1280 / zoom, scale, mobile: false,
  }))),
  ...[320, 360, 402].map(width => ({
    mode: "text-spacing", width, scale: 1, mobile: true,
  })),
];

// Never load the application Vite config, .env, public directory or workers.
async function buildFixture(replacement) {
const result = await build({
  configFile: false, envFile: false, publicDir: false,
  root: path.resolve("tests/browser/live-device-disclosure"),
  plugins: [
    ...(replacement === undefined ? [] : [{
      name: "disposable-field-status-copy",
      transform(source, id) {
        if (id !== path.resolve("shared/live-device-field-tests.ts")) return;
        const original = 'label: "PASS · live video and audio"';
        assert.equal(source.split(original).length, 2, "Exactly one shared label mutation target");
        return source.replace(original, `label: ${JSON.stringify(replacement)}`);
      },
    }]),
    react(), tailwind(),
  ], css: { postcss: { plugins: [] } },
  resolve: { alias: { "@shared": path.resolve("shared") } },
  build: { write: false, minify: false }, logLevel: "warn",
});
return new Map(result.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset" ? asset.source : asset.code,
]));
}
const assets = await buildFixture();
const statusCopyMutations = serve ? [] : await Promise.all(["", "OK · live video and audio"].map(async replacement => ({
  replacement, assets: await buildFixture(replacement),
})));
const assetKey = pathname => pathname === "/" ? "/index.html" : pathname;
const contentType = key => key.endsWith(".html") ? "text/html" :
  key.endsWith(".css") ? "text/css" : "application/javascript";
const arrivals = [];
const server = createServer((request, response) => {
  arrivals.push(request.url);
  const key = assetKey(new URL(request.url, "http://fixture.invalid").pathname);
  if (!assets.has(key)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": contentType(key) }).end(assets.get(key));
});
server.on("upgrade", (request, socket) => { arrivals.push(request.url); socket.destroy(); });
await new Promise(resolve => server.listen(serve ? 5175 : 0, "127.0.0.1", resolve));
const baseURL = `http://127.0.0.1:${server.address().port}`;
if (serve) {
  console.log(`Local-only disclosure fixture: ${baseURL}`);
} else {
  try {
    await mkdir("generated-artifacts/live-device-disclosure", { recursive: true });
    for (const name of requested) await checkEngine(name);
    assert.deepEqual(arrivals, [], "No requests reached even the local asset server");
    console.log(`PASS complete disclosure matrix: ${requested.join(", ")}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkEngine(name) {
  const browser = await engines[name].launch({
    headless: true,
    ...(name === "chromium" ? {
      ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    } : {}),
  }).catch(cause => {
    throw new Error(`Requested engine ${name} unavailable; this is not a passing check. Install its matching Playwright browser and host libraries.`, { cause });
  });
  try {
    await checkIsolationFaults(browser, name);
    if (name === "chromium") await checkForcedColorMutations(browser);
    await checkStatusMutations(browser, name);
    // Reuse every real-layout/content check under Chromium's system palettes.
    // Other engines retain their ordinary matrix; no native OS claim is made.
    const engineScenarios = [
      ...scenarios,
      ...(name === "chromium" ? ["light", "dark"].flatMap(colorScheme =>
        scenarios.map(scenario => ({ ...scenario, colorScheme }))) : []),
    ];
    for (const { mode, width, scale, mobile, colorScheme } of engineScenarios) {
        const label = `${name}-${width}-${mode}-${scale * 100}${colorScheme ? `-forced-${colorScheme}` : ""}`;
        const context = await browser.newContext({
          viewport: { width, height: 740 }, hasTouch: mobile,
          ...(name !== "firefox" ? { isMobile: mobile } : {}),
          ...(colorScheme ? { forcedColors: "active", colorScheme } : {}),
          serviceWorkers: "block",
        });
        const forbidden = [], errors = [];
        await installIsolationGuards(context, forbidden);
        context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(10_000);
          await page.goto(baseURL);
          const section = page.getByTestId("passed-private-device-tests");
          await section.waitFor();
          assert.equal(await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
            Boolean(colorScheme), `${label}: actual forced-colors media state`);
          if (colorScheme) {
            assert.ok(await page.evaluate(scheme =>
              matchMedia(`(prefers-color-scheme: ${scheme})`).matches, colorScheme),
            `${label}: requested system palette active`);
          }
          const copy = await page.evaluate(() => window.fieldTestCopy);
          const text = section.locator("p, h2, h3, li > span");
          assert.equal(await text.count(), 21, `${label}: every text block tested`);
          assert.deepEqual(page.viewportSize(), { width, height: 740 },
            `${label}: requested CSS viewport configured`);
          assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)),
            16, `${label}: real baseline root size`);
          const baseline = await text.evaluateAll(nodes => nodes.map(node =>
            parseFloat(getComputedStyle(node).fontSize)));
          const lineHeights = await text.evaluateAll(nodes => nodes.map(node =>
            getComputedStyle(node).lineHeight));
          assert.equal(baseline[0], 10, "Real fixed-pixel label utility compiled");
          assert.equal(baseline[1], 24, "Real heading utility compiled");
          assert.equal(baseline[2], 14, "Real paragraph utility compiled");
          const spacing = () => section.evaluate(el => {
            const main = getComputedStyle(el.parentElement);
            const section = getComputedStyle(el);
            const grid = getComputedStyle(el.querySelector("ul"));
            const card = getComputedStyle(el.querySelector("li"));
            return [main.paddingLeft, section.paddingLeft, section.marginTop,
              grid.rowGap, grid.columnGap, card.paddingLeft].map(parseFloat);
          });
          const baselineSpacing = await spacing();
          assert.deepEqual(baselineSpacing, [16, width >= 640 ? 24 : 20, 28, 12, 12, 16],
            `${label}: real rem padding, margins and gaps compiled`);
          if (mode === "text-spacing") {
            await page.evaluate(() => {
              document.documentElement.setAttribute("data-text-spacing", "");
            });
            // Check computed user overrides, including nested <time> text, not
            // merely the presence of a fixture attribute or stylesheet rule.
            const metrics = await section.locator("*").evaluateAll(nodes => nodes.map(node => {
              const css = getComputedStyle(node), font = parseFloat(css.fontSize);
              return {
                lineHeight: parseFloat(css.lineHeight) / font,
                letterSpacing: parseFloat(css.letterSpacing) / font,
                wordSpacing: parseFloat(css.wordSpacing) / font,
              };
            }));
            for (const [i, metric] of metrics.entries()) {
              for (const [property, expected] of Object.entries({
                lineHeight: 1.5, letterSpacing: .12, wordSpacing: .16,
              })) {
                assert.ok(Math.abs(metric[property] - expected) < .001,
                  `${label}: descendant ${i} computed ${property} = ${expected}em`);
              }
            }
            const paragraphs = section.locator("p");
            assert.equal(await paragraphs.count(), 12, `${label}: all disclosure paragraphs`);
            for (const ratio of await paragraphs.evaluateAll(nodes => nodes.map(node => {
              const css = getComputedStyle(node);
              return parseFloat(css.marginBottom) / parseFloat(css.fontSize);
            }))) {
              assert.ok(Math.abs(ratio - 2) < .001, `${label}: computed 2em paragraph spacing`);
            }
          } else if (mode === "text") {
            await text.evaluateAll((nodes, { baseline, lineHeights, scale }) => nodes.forEach((node, i) => {
              node.style.fontSize = `${baseline[i] * scale}px`;
              // Scale line boxes too, but leave all layout spacing unchanged.
              if (lineHeights[i] !== "normal") node.style.lineHeight = `${parseFloat(lineHeights[i]) * scale}px`;
            }), { baseline, lineHeights, scale });
            assert.deepEqual(await text.evaluateAll(nodes => nodes.map(node =>
              getComputedStyle(node).lineHeight)), lineHeights.map(height =>
              height === "normal" ? height : `${parseFloat(height) * scale}px`),
            `${label}: line boxes enlarged with text`);
          } else {
            // No per-element overrides: exercise the real rem CSS, including
            // padding/gaps. Fixed-pixel labels intentionally remain 10px.
            await page.evaluate(scale => {
              document.documentElement.style.fontSize = `${16 * scale}px`;
            }, scale);
          }
          assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)),
            mode === "text" ? 16 : 16 * scale, `${label}: actual root size`);
          assert.deepEqual(await spacing(), baselineSpacing.map(size =>
            size * (mode === "text" ? 1 : scale)),
          `${label}: ${mode === "text" ? "unchanged" : "root-scaled"} layout spacing`);
          assert.deepEqual(await text.evaluateAll(nodes => nodes.map(node =>
            parseFloat(getComputedStyle(node).fontSize))), baseline.map(size =>
            size * (mode !== "text" && size === 10 ? 1 : scale)),
          `${label}: actual size of every text block`);
          const labels = section.locator(":scope > p:first-child, li > span");
          assert.equal(await labels.count(), 5, `${label}: heading label and every setup status`);
          assert.deepEqual(await labels.evaluateAll(nodes => nodes.map(node =>
            parseFloat(getComputedStyle(node).fontSize))),
          Array(5).fill(mode === "text" ? 10 * scale : 10),
          `${label}: fixed-pixel labels measured, not assumed to follow root sizing`);

          assert.equal(await section.locator("h2").textContent(), copy.title);
          assert.equal(await section.locator(":scope > p").nth(1).textContent(), copy.result.summary);
          const cards = section.locator("li");
          assert.equal(await cards.count(), 4);
          // Literal text is the status signal even when author background
          // colors disappear. Do not derive this expectation from shared copy.
          await assertLiteralPassLabels(cards, label);
          for (const [i, test] of copy.tests.entries()) {
            const card = cards.nth(i);
            assert.equal(await card.locator("span").textContent(), copy.result.label);
            assert.equal(await card.locator("h3").textContent(), test.setup);
            assert.equal(await card.locator("p").nth(0).textContent(), test.network);
            assert.equal(await card.locator("p").nth(1).textContent(), test.evidence);
          }
          assert.equal(await section.locator(":scope > p").nth(2).textContent(), copy.limitations);
          assert.equal(await section.locator(":scope > p").nth(3).textContent(),
            `${copy.history} ${copy.privacy} See the privacy notice below.`);

          if (colorScheme) {
            assertForcedColors(await readForcedColors(page, text), label);
          }

          // Scroll every block, including the last privacy line, into the native
          // viewport. Inspect every line fragment, not just element visibility.
          for (let i = 0; i < await text.count(); i++) {
            const block = text.nth(i);
            await block.scrollIntoViewIfNeeded();
            assert.ok(await block.isVisible(), `${label}: block ${i} visible`);
            const faults = await block.evaluate(el => {
              const faults = [], box = el.getBoundingClientRect();
              if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
                faults.push("element overflow");
              }
              const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
              while (walker.nextNode()) {
                if (!walker.currentNode.textContent.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(walker.currentNode);
                for (const r of range.getClientRects()) {
                  if (r.left < -1 || r.right > innerWidth + 1 ||
                      r.left < box.left - 1 || r.right > box.right + 1 ||
                      r.top < box.top - 1 || r.bottom > box.bottom + 1) faults.push("text outside block/viewport");
                  for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
                    const css = getComputedStyle(ancestor), b = ancestor.getBoundingClientRect();
                    if (css.display === "none" || css.visibility !== "visible" || Number(css.opacity) === 0 ||
                        css.webkitLineClamp !== "none" && Number(css.webkitLineClamp) > 0) faults.push("hidden/clamped text");
                    if (/(hidden|clip|auto|scroll)/.test(css.overflowX) &&
                        (r.left < b.left - 1 || r.right > b.right + 1)) faults.push("horizontal ancestor clipping");
                    if (/(hidden|clip|auto|scroll)/.test(css.overflowY) &&
                        (r.top < b.top - 1 || r.bottom > b.bottom + 1)) faults.push("vertical ancestor clipping");
                  }
                }
              }
              return faults;
            });
            assert.deepEqual(faults, [], `${label}: complete block ${i} without clipping`);
            // Enlarged paragraphs may be taller than one screen. Require each
            // individual rendered line to be reachable, not the entire paragraph
            // simultaneously (which would incorrectly reject normal scrolling).
            const unreachable = await block.evaluate(el => {
              const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
              let count = 0;
              while (walker.nextNode()) {
                if (!walker.currentNode.textContent.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(walker.currentNode);
                const lines = [...range.getClientRects()].map(r => ({
                  top: r.top + scrollY, bottom: r.bottom + scrollY,
                }));
                for (const line of lines) {
                  window.scrollTo({ top: (line.top + line.bottom - innerHeight) / 2, behavior: "instant" });
                  if (line.top - scrollY < -1 || line.bottom - scrollY > innerHeight + 1) count++;
                }
              }
              return count;
            });
            assert.equal(unreachable, 0, `${label}: every line of block ${i} reachable by scrolling`);
          }
          assert.ok(await page.evaluate(expected => innerWidth === expected &&
            document.documentElement.clientWidth === expected &&
            document.documentElement.scrollWidth <= expected && document.body.scrollWidth <= expected &&
            document.documentElement.scrollWidth <= innerWidth, width),
          `${label}: no overflow or mobile layout-viewport expansion`);
          await page.screenshot({ path: `generated-artifacts/live-device-disclosure/${label}.png`, fullPage: true });
          assertNoForbiddenRequests(forbidden);
          assert.deepEqual(errors, [], `${label}: no browser errors`);
          console.log(`PASS ${label}: 4 setups, full limitations/history/privacy, 21 unclipped text blocks; zero forbidden requests`);
        } finally {
          await context.close();
        }
    }
  } finally {
    await browser.close();
  }
}

async function readForcedColors(page, text) {
  const palette = await page.evaluate(() => {
    // Resolve the current browser's system palette, not hard-coded RGB values.
    const probe = document.createElement("span");
    probe.style.color = "CanvasText";
    probe.style.backgroundColor = "Canvas";
    document.body.append(probe);
    const css = getComputedStyle(probe);
    const colors = { foreground: css.color, background: css.backgroundColor };
    probe.remove();
    return colors;
  });
  const colors = await text.evaluateAll(nodes => nodes.map(node => {
    const css = getComputedStyle(node);
    let background;
    for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
      const color = getComputedStyle(ancestor).backgroundColor;
      // Alpha-zero colors can have nonzero RGB channels under forced colors.
      if (color !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(color)) {
        background = color;
        break;
      }
    }
    return {
      // Chromium's webkitTextFillColor can expose the pre-forcing author value;
      // color is the system-adjusted painted foreground in these scenarios.
      foreground: css.color,
      adjust: css.forcedColorAdjust, opacity: css.opacity, background,
    };
  }));
  return { palette, colors };
}

function assertForcedColors({ palette, colors }, label) {
  assert.notEqual(palette.foreground, palette.background,
    `${label}: system text contrasts with system canvas`);
  assert.equal(colors.length, 21, `${label}: all disclosure text blocks inspected`);
  for (const [i, color] of colors.entries()) {
    assert.equal(color.adjust, "auto", `${label}: block ${i} automatic forced-color adjustment`);
    assert.notEqual(color.foreground, color.background,
      `${label}: block ${i} distinguishable foreground/background`);
    assert.deepEqual(color, {
      foreground: palette.foreground,
      adjust: "auto", opacity: "1", background: palette.background,
    }, `${label}: block ${i} contrasting system colors without opt-outs`);
  }
}

async function checkForcedColorMutations(browser) {
  // Disposable CSS only: do not mutate source files or ordinary in-memory assets.
  // This tests Chromium emulation, not native OS high-contrast settings.
  for (const colorScheme of ["light", "dark"]) {
    for (const mutation of [
      {
        name: "adjust-none",
        css: "forced-color-adjust: none !important; color: CanvasText !important; background-color: Canvas !important;",
        reason: /block 0 automatic forced-color adjustment/,
      },
      {
        name: "indistinguishable-colors",
        css: "color: Canvas !important; background-color: Canvas !important;",
        reason: /block 0 distinguishable foreground\/background/,
      },
    ]) {
      const label = `chromium-forced-${colorScheme}-mutation-${mutation.name}`;
      const context = await browser.newContext({
        viewport: { width: 360, height: 740 },
        forcedColors: "active", colorScheme, serviceWorkers: "block",
      });
      const forbidden = [], errors = [];
      try {
        await installIsolationGuards(context, forbidden);
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(baseURL);
        const section = page.getByTestId("passed-private-device-tests");
        await section.waitFor();
        const text = section.locator("p, h2, h3, li > span");
        assert.ok(await page.evaluate(scheme =>
          matchMedia("(forced-colors: active)").matches &&
          matchMedia(`(prefers-color-scheme: ${scheme})`).matches, colorScheme),
        `${label}: actual forced-colors and palette media states`);
        const baseline = await readForcedColors(page, text);
        assertForcedColors(baseline, `${label} before`);
        const style = await page.addStyleTag({
          content: `[data-testid="passed-private-device-tests"] > p:first-child { ${mutation.css} }`,
        });
        const mutated = await readForcedColors(page, text);
        assert.deepEqual(mutated.palette, baseline.palette, `${label}: system palette unchanged`);
        assert.deepEqual(mutated.colors.slice(1), baseline.colors.slice(1),
          `${label}: other 20 blocks unchanged`);
        assert.deepEqual(mutated.colors[0], {
          foreground: mutation.name === "adjust-none" ? baseline.palette.foreground : baseline.palette.background,
          background: baseline.palette.background,
          adjust: mutation.name === "adjust-none" ? "none" : "auto", opacity: "1",
        }, `${label}: intended color fault actually applied without unrelated changes`);
        assert.throws(() => assertForcedColors(mutated, label), {
          code: "ERR_ASSERTION", message: mutation.reason,
        }, `${label}: ordinary forced-colors verdict rejects the specific regression`);
        await style.evaluate(node => node.remove());
        const restored = await readForcedColors(page, text);
        assertForcedColors(restored, `${label} restored`);
        assert.deepEqual(restored, baseline, `${label}: real styles restored exactly`);
        assertNoForbiddenRequests(forbidden);
        assert.deepEqual(errors, [], `${label}: no unrelated browser errors`);
        assert.deepEqual(arrivals, [], `${label}: zero HTTP/upgrade sentinel arrivals`);
        console.log(`PASS ${label}: baseline accepted, mutation rejected, real styles restored; zero forbidden requests/sentinel arrivals`);
      } finally {
        await context.close();
      }
    }
  }
}

async function assertLiteralPassLabels(cards, label) {
  assert.equal(await cards.getByText("PASS · live video and audio", { exact: true }).count(), 4,
    `${label}: four textual PASS labels, not color-only status`);
}

async function checkStatusMutations(browser, engineName) {
  const cases = [
    ...[0, 1, 2, 3].flatMap(index => [
      { name: `remove-card-${index + 1}`, index, replacement: "", assets },
      { name: `replace-card-${index + 1}`, index, replacement: "OK · live video and audio", assets },
    ]),
    ...statusCopyMutations.map(mutation => ({
      ...mutation, name: mutation.replacement ? "shared-replace" : "shared-remove",
    })),
  ];
  for (const fault of cases) {
    const label = `${engineName} status-${fault.name}`;
    const context = await browser.newContext({
      viewport: { width: 402, height: 740 }, serviceWorkers: "block",
    });
    const forbidden = [], errors = [];
    try {
      await installIsolationGuards(context, forbidden, fault.assets);
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(baseURL);
      const section = page.getByTestId("passed-private-device-tests");
      await section.waitFor();
      const cards = section.locator("li");
      assert.equal(await cards.count(), 4, `${label}: no missing cards`);
      const copy = await page.evaluate(() => window.fieldTestCopy);
      const backgrounds = () => section.locator(":scope, li, li > span").evaluateAll(nodes =>
        nodes.map(node => getComputedStyle(node).backgroundColor));
      const before = await backgrounds();
      // Real author colors remain present; no forced-colors or layout mutation.
      assert.equal(await section.evaluate(node => getComputedStyle(node).backgroundColor),
        "rgb(228, 239, 228)", `${label}: green result background retained`);
      assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node =>
        getComputedStyle(node).backgroundColor)), Array(4).fill("rgb(248, 247, 241)"),
      `${label}: all card backgrounds retained`);
      if (fault.index !== undefined) {
        await assertLiteralPassLabels(cards, `${label} before mutation`);
        await cards.nth(fault.index).locator(":scope > span").evaluate((node, replacement) => {
          node.textContent = replacement;
        }, fault.replacement);
      } else {
        assert.equal(copy.result.label, fault.replacement, `${label}: shared module really mutated`);
      }
      for (let i = 0; i < 4; i++) {
        const card = cards.nth(i);
        const expected = fault.index === undefined || i === fault.index
          ? fault.replacement : "PASS · live video and audio";
        assert.equal(await card.locator(":scope > span").textContent(), expected,
          `${label}: exact status on card ${i + 1}`);
        assert.equal(await card.locator("h3").textContent(), copy.tests[i].setup);
        assert.equal(await card.locator("p").nth(0).textContent(), copy.tests[i].network);
        assert.equal(await card.locator("p").nth(1).textContent(), copy.tests[i].evidence);
        if (fault.index === undefined) {
          // The ordinary copy-equality check passes: only an independent
          // literal expectation can detect this coordinated regression.
          assert.equal(await card.locator("span").textContent(), copy.result.label);
        }
      }
      assert.deepEqual(await backgrounds(), before, `${label}: mutation cannot alter colors`);
      const remaining = fault.index === undefined ? 0 : 3;
      assert.equal(await cards.getByText("PASS · live video and audio", { exact: true }).count(),
        remaining, `${label}: exact number of unaffected PASS cards`);
      await assert.rejects(() => assertLiteralPassLabels(cards, label), {
        code: "ERR_ASSERTION",
        actual: remaining,
        expected: 4,
        message: new RegExp(`${label}: four textual PASS labels, not color-only status`),
      }, `${label}: ordinary literal-status assertion must reject this mutation`);
      assertNoForbiddenRequests(forbidden);
      assert.deepEqual(arrivals, [], `${label}: no asset-server arrivals`);
      assert.deepEqual(errors, [], `${label}: no unrelated browser errors`);
      console.log(`PASS ${label}: literal assertion rejected ${remaining}/4 statuses; colors intact; zero forbidden requests`);
    } finally {
      await context.close();
    }
  }
}

// Ordinary component runs and deliberate faults must use the same guard/verdict.
async function installIsolationGuards(context, forbidden, allowedAssets = assets) {
  // Exact in-memory allowlist: never forward requests, including redirects.
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const key = assetKey(url.pathname);
    if (url.origin !== baseURL || !allowedAssets.has(key) ||
        !["GET", "HEAD"].includes(request.method())) {
      forbidden.push(url.href);
      return route.abort();
    }
    return route.fulfill({ contentType: contentType(key), body: allowedAssets.get(key) });
  });
  await context.routeWebSocket("**/*", socket => {
    forbidden.push(socket.url()); socket.close();
  });
}

function assertNoForbiddenRequests(forbidden) {
  assert.deepEqual(forbidden, [], "No API, socket or cross-origin attempts");
}

async function checkIsolationFaults(browser, engineName) {
  // A separate entry-only allowlist never expands the ordinary asset allowlist.
  // Fault contexts load no component, application shell or worker.
  const faultAssets = new Map([
    ["/isolation.html", "<!doctype html><title>Disposable isolation fault</title>"],
    ["/index.html", "<!doctype html><title>Disallowed POST target</title>"],
  ]);
  const trapArrivals = [];
  const trap = createServer((request, response) => {
    trapArrivals.push(`http:${request.url}`);
    response.writeHead(200, { "Access-Control-Allow-Origin": "*" }).end("ESCAPED");
  });
  trap.on("upgrade", (request, socket) => {
    trapArrivals.push(`websocket:${request.url}`);
    socket.destroy();
  });
  await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
  const trapURL = `http://127.0.0.1:${trap.address().port}`;
  try {
    for (const [kind, target, method] of [
      ["api", `${baseURL}/api/isolation-probe`, "GET"],
      ["cross-origin", `${trapURL}/isolation-probe`, "GET"],
      ["same-origin-socket", `${baseURL.replace("http:", "ws:")}/isolation-probe`],
      ["cross-origin-socket", `${trapURL.replace("http:", "ws:")}/isolation-probe`],
      ["asset-post", `${baseURL}/index.html`, "POST"],
    ]) {
      assert.equal(new URL(target).hostname, "127.0.0.1", "Fault targets must be loopback-only");
      const context = await browser.newContext({
        serviceWorkers: "block",
        // Otherwise Chromium's own loopback policy can mask a forwarding guard.
        // Never grant this permission to the ordinary disclosure contexts.
        ...(engineName === "chromium" ? { permissions: ["local-network-access"] } : {}),
      });
      try {
        const forbidden = [], errors = [];
        await installIsolationGuards(context, forbidden, faultAssets);
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(`${baseURL}/isolation.html`);
        const outcome = await page.evaluate(({ target, method }) => new Promise(resolve => {
          const timer = setTimeout(() => resolve("timeout"), 5000);
          const finish = outcome => { clearTimeout(timer); resolve(outcome); };
          if (method) {
            fetch(target, { method }).then(() => finish("resolved"), () => finish("rejected"));
          } else {
            const socket = new WebSocket(target);
            let opened = false;
            socket.onopen = () => { opened = true; socket.close(); };
            socket.onclose = () => finish(opened ? "opened" : "closed-before-open");
            socket.onerror = () => {}; // Wait for terminal closure, not just an error.
          }
        }), { target, method });
        assert.deepEqual(arrivals, [], `${kind}: no HTTP/upgrade reached the asset sentinel`);
        assert.deepEqual(trapArrivals, [], `${kind}: no HTTP/upgrade reached the second-origin sentinel`);
        assert.equal(outcome, method ? "rejected" : "closed-before-open",
          `${engineName} ${kind}: native request rejected or socket closed without opening`);
        assert.deepEqual(forbidden, [target], `${kind}: exact target recorded once`);
        assert.deepEqual(errors, [], `${kind}: no unrelated page errors`);
        assert.throws(() => assertNoForbiddenRequests(forbidden), {
          code: "ERR_ASSERTION", message: /No API, socket or cross-origin attempts/,
        }, `${kind}: ordinary zero-attempt verdict rejects the fault`);
        console.log(`PASS ${engineName} isolation-${kind}: blocked, recorded, rejected; zero sentinel arrivals`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await new Promise(resolve => trap.close(resolve));
  }
}
