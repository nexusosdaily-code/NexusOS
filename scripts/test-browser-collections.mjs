import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium, firefox, webkit } from "playwright-core";
import { checkGroupedExamples } from "./test-browser-collections-grouped.mjs";
import { checkKeyboardComparison } from "./test-browser-collections-comparison.mjs";

const engines = { chromium, firefox, webkit };
const args = process.argv.slice(2);
const serve = args.includes("--serve");
assert.ok(!serve || args.length === 1, "--serve cannot be combined with engines");
const requested = serve ? [] : args.length ? args : Object.keys(engines);
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown browser engine: ${name}`);

// Independent file oracle: compare the editor's bundled source byte-for-byte
// with the canonical .wls files, not with another call to the UI's loader.
const releasePrograms = [
  "map.getOrDefault", "map.setIfAbsent", "map.replaceIfPresent",
  "map.take", "map.drop", "set.take", "set.drop",
];
const canonicalSources = new Map(await Promise.all(releasePrograms.map(async program => [
  program, await readFile(`shared/wls-library/${program.replace(".", "/")}.wls`, "utf8"),
])));
const releaseCases = [];
for (const fixture of ["wls-map-set-v0-8-smoke.json", "wls-map-set-v0-9-smoke.json"]) {
  const suite = JSON.parse(await readFile(`scripts/fixtures/${fixture}`, "utf8"));
  const seen = new Set();
  const programs = fixture.includes("v0-8") ? releasePrograms.slice(0, 3) : releasePrograms.slice(3);
  for (const example of suite.cases.filter(example => programs.includes(example.program))) {
    releaseCases.push({
      ...example, fixture,
      key: seen.has(example.program) ? `${example.program}:${example.name}` : example.program,
    });
    seen.add(example.program);
  }
}
assert.deepEqual(new Set(releaseCases.map(example => example.program)), new Set(releasePrograms));
assert.equal(releaseCases.length, 21, "Exercise every exposed 0.8/0.9 example");

// In-memory frontend build, independent of .env, application config and server.
const result = await build({
  configFile: false, root: path.resolve("tests/browser/collections"),
  plugins: [react(), tailwind()], css: { postcss: { plugins: [] } },
  resolve: { alias: {
    "@": path.resolve("client/src"), "@shared": path.resolve("shared"),
  } },
  build: { write: false, minify: false }, logLevel: "warn",
});
const assets = new Map(result.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset" ? asset.source : asset.code,
]));
const assetKey = pathname => pathname === "/" ? "/index.html" : pathname;
const contentType = key => key.endsWith(".html") ? "text/html" :
  key.endsWith(".css") ? "text/css" : "application/javascript";
const serverArrivals = [];
const server = createServer((request, response) => {
  // Normal tests fulfill assets in the interceptor; *nothing* should arrive.
  serverArrivals.push(request.url);
  const key = assetKey(new URL(request.url, "http://fixture.invalid").pathname);
  if (!assets.has(key)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": contentType(key) }).end(assets.get(key));
});
server.on("upgrade", (request, socket) => {
  serverArrivals.push(request.url);
  socket.destroy();
});
await new Promise(resolve => server.listen(serve ? 5173 : 0, serve ? "0.0.0.0" : "127.0.0.1", resolve));
const baseURL = `http://127.0.0.1:${server.address().port}`;
if (serve) {
  console.log(`Isolated collection fixture: ${baseURL}`);
} else {
  try {
    await mkdir("generated-artifacts/collections", { recursive: true });
    for (const name of requested) await checkEngine(name);
    assert.deepEqual(serverArrivals, [], "No network requests reached even the local asset server");
    console.log(`PASS complete requested matrix: ${requested.join(", ")} (320/390px: default mobile/touch, desktop 200% root font, desktop 200% text-only; not physical-device or native zoom evidence)`);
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
    throw new Error(`Cannot launch requested engine ${name}. Run node node_modules/playwright-core/cli.js install ${name} and provide its host libraries. Unavailable is NOT passed.`, { cause });
  });
  try {
    for (const { width, sizing } of [320, 390].flatMap(width =>
      ["default", "root", "text"].map(sizing => ({ width, sizing })))) {
      const context = await browser.newContext({
        viewport: { width, height: 844 }, hasTouch: sizing === "default",
        ...(name !== "firefox" ? { isMobile: sizing === "default" } : {}),
        serviceWorkers: "block",
      });
      const forbidden = [], errors = [];
      // Exact in-memory allowlist: no route.continue/fetch, redirects, API calls,
      // external assets or application server. Popups share the context guard.
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        const key = assetKey(url.pathname);
        if (url.origin !== baseURL || !assets.has(key) ||
            !["GET", "HEAD"].includes(route.request().method())) {
          forbidden.push(url.href);
          return route.abort();
        }
        return route.fulfill({ contentType: contentType(key), body: assets.get(key) });
      });
      await context.routeWebSocket("**/*", socket => {
        forbidden.push(socket.url());
        socket.close();
      });
      context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      try {
        await page.goto(baseURL);
        const profile = page.getByTestId("workspace-profile");
        await profile.waitFor({ state: "visible" });
        if (sizing !== "default") {
          await page.keyboard.press("Tab");
          assert.equal(await profile.evaluate(el => el === document.activeElement), true);
          await selectWithKeyboard(profile, "WLS-MAP/1", 2);
          await tabThroughWorkspaceLinks(page);
          assert.equal(await page.getByRole("combobox", { name: "Load map example" })
            .evaluate(el => el === document.activeElement), true, "Grouped selector reachable by keyboard");
          await checkGroupedExamples(page, width, selectWithKeyboard, checkLayout, sizing);
        } else {
        // Tab from document start rather than setting the select's value in JS.
        await page.keyboard.press("Tab");
        assert.equal(await profile.evaluate(el => el === document.activeElement), true);
        await selectWithKeyboard(profile, "WLS-COLLECTION/1", 1);
        const example = page.getByRole("combobox", { name: "Load collection example" });
        await tabThroughWorkspaceLinks(page);
        assert.equal(await example.evaluate(el => el === document.activeElement), true,
          await page.evaluate(() => document.activeElement.outerHTML));
        const source = page.getByTestId("collection-source");
        const inputs = page.getByTestId("collection-inputs");
        const output = page.getByTestId("collection-output");
        const compiled = page.getByRole("region", { name: "Compiled instructions" });
        const trace = page.getByRole("region", { name: "Visited trace" });
        const run = page.getByTestId("collection-run-all");
        const initialSource = await source.inputValue();
        const initialInputs = await inputs.inputValue();

        for (const [index, key, expected] of [
          [0, "add", ["ops@wavelength.dev", "design@wavelength.dev", "research@wavelength.dev"]],
          [1, "remove", ["ops@wavelength.dev", "research@wavelength.dev"]],
          [2, "count", 3], [3, "at", "design@wavelength.dev"],
        ]) {
          await selectWithKeyboard(example, key, index);
          assert.equal(await output.textContent(), "—", "Example selection clears output");
          assert.equal(await compiled.locator("tbody tr").count(), 1);
          await page.getByTestId("collection-compile").tap();
          assert.equal(await output.textContent(), "—", "Compile does not execute");
          assert.ok((await compiled.locator("tbody tr").count()) > 1);
          await page.getByTestId("collection-execute").tap();
          assert.deepEqual(JSON.parse(await output.textContent()), expected);
          assert.equal(await page.getByRole("alert").count(), 0);
          await checkLayout(page, width);
        }

        // Native clipboard donor -> keyboard Copy -> target keyboard Paste.
        // No navigator.clipboard replacement, DOM value setter or paste event.
        const donor = page.getByRole("textbox", { name: "Native clipboard donor" });
        async function paste(target, text) {
          await donor.fill(text);
          await donor.focus();
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("ControlOrMeta+C");
          await target.focus();
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("ControlOrMeta+V");
        }
        const program = 'WLS-COLLECTION/1\nCONST ["answer",42]\nRETURN ["answer"]';
        // Padding is valid syntax: accepting the exact limit must still run.
        for (const [target, limit, prefix] of [
          [source, 8192, program], [inputs, 16384, "{}"],
        ]) {
          assert.equal(await target.getAttribute("maxlength"), String(limit));
          for (const extra of [0, 1]) {
            await paste(target, prefix.padEnd(limit + extra, " "));
            await waitValue(target, prefix.padEnd(limit, " "));
            assert.equal(await output.textContent(), "—", "Paste clears stale output");
            await page.getByText(`${limit.toLocaleString("en-US")} / ${limit.toLocaleString("en-US")} characters`, { exact: false }).waitFor();
          }
          // With no selection and no remaining capacity, another native paste
          // must leave the accepted boundary value unchanged.
          await donor.fill("X");
          await donor.focus();
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("ControlOrMeta+C");
          await target.focus();
          await page.keyboard.press("ControlOrMeta+End");
          await page.keyboard.press("ControlOrMeta+V");
          await waitValue(target, prefix.padEnd(limit, " "));
        }
        await run.tap();
        assert.equal(JSON.parse(await output.textContent()), 42);

        // Keep repeated visits and a compiled-but-unvisited tail distinguishable.
        await source.fill(`WLS-COLLECTION/1
CONST ["index",0]
CONST ["limit",2]
:loop
INC ["index"]
LT ["more","index","limit"]
JTRUE ["more","loop"]
RETURN ["index"]
CONST ["unvisited","never"]
RETURN ["unvisited"]`);
        await inputs.fill("{}");
        await run.tap();
        assert.equal(JSON.parse(await output.textContent()), 2);
        assert.equal(await trace.getByText("L5", { exact: true }).count(), 2);
        assert.equal(await trace.getByText("INC ×2", { exact: true }).count(), 2);
        assert.equal(await trace.getByText("L9", { exact: true }).count(), 0);
        assert.equal(await trace.getByText("L10", { exact: true }).count(), 0);
        assert.ok((await compiled.textContent()).includes("unvisited"));
        await checkLayout(page, width);

        for (const [target, invalid, message, valid] of [
          [inputs, "{", "Inputs must be valid JSON.", "{}"],
          [source, 'WLS-COLLECTION/1\nIMPORT ["fs"]', "Unknown collection instruction", program],
          [source, 'WLS-COLLECTION/1\n:loop\nJUMP ["loop"]\nRETURN ["items"]', "cycle limit", program],
        ]) {
          await target.fill(invalid);
          assert.equal(await output.textContent(), "—");
          assert.ok((await trace.textContent()).includes("No visits recorded"));
          await run.tap();
          assert.ok((await page.getByRole("alert").textContent()).includes(message));
          assert.equal(await output.textContent(), "—");
          assert.ok((await compiled.textContent()).includes("No compiled program yet"));
          await target.fill(valid);
          assert.equal(await page.getByRole("alert").count(), 0, "Editing clears error");
          await run.tap();
          assert.equal(await page.getByRole("alert").count(), 0, "Valid edit recovers");
        }

        // Reset from error as well as from a successful result.
        await inputs.fill("null");
        await run.tap();
        await page.getByRole("alert").waitFor();
        await selectWithKeyboard(profile, "source-pipeline", 0);
        assert.equal(await source.count(), 0);
        await selectWithKeyboard(profile, "WLS-COLLECTION/1", 1);
        assert.equal(await example.inputValue(), "add");
        assert.equal(await source.inputValue(), initialSource);
        assert.equal(await inputs.inputValue(), initialInputs);
        assert.equal(await output.textContent(), "—");
        assert.equal(await page.getByRole("alert").count(), 0);
        await run.tap();
        await selectWithKeyboard(profile, "source-pipeline", 0);
        await selectWithKeyboard(profile, "WLS-COLLECTION/1", 1);
        assert.equal(await output.textContent(), "—");
        assert.ok((await trace.textContent()).includes("No visits recorded"));
        assert.ok((await compiled.textContent()).includes("No compiled program yet"));
        assert.equal(await source.inputValue(), initialSource);
        assert.equal(await inputs.inputValue(), initialInputs);
        await run.tap();
        await checkLayout(page, width);
        // Real map profile, same native keyboard/touch controls, isolated from
        // auth and app services. Switching the same workspace component must
        // remount editor/results, not carry a collection program into maps.
        await selectWithKeyboard(profile, "WLS-MAP/1", 2);
        const mapExample = page.getByRole("combobox", { name: "Load map example" });
        await tabThroughWorkspaceLinks(page);
        assert.equal(await mapExample.evaluate(el => el === document.activeElement), true);
        assert.equal(await output.textContent(), "—");
        assert.ok((await source.inputValue()).startsWith("WLS-MAP/1\n"));
        const originalMapSource = await source.inputValue();
        const originalMapInputs = await inputs.inputValue();
        for (const [index, key, expected] of [
          [0, "set", { entries: [["topic", "waves"], ["level", "beginner"], ["language", "WLS"]] }],
          [1, "overwrite", { entries: [["topic", "waves"], ["level", "intermediate"]] }],
          [2, "get", "waves"], [4, "has", false],
          [5, "delete", { entries: [["topic", "waves"]] }],
          [6, "size", 2], [7, "keyAt", "level"],
          [8, "copy", { entries: [["topic", "waves"], ["level", "beginner"]] }],
          [9, "empty", { entries: [] }],
        ]) {
          await selectWithKeyboard(mapExample, key, index);
          assert.equal(await output.textContent(), "—");
          assert.ok((await trace.textContent()).includes("No visits recorded"));
          await page.keyboard.press("Tab"); // source
          assert.equal(await source.evaluate(el => el === document.activeElement), true);
          await page.keyboard.press("Tab"); // inputs
          assert.equal(await inputs.evaluate(el => el === document.activeElement), true);
          await page.keyboard.press("Tab"); // optional learner comparison checkbox
          assert.equal(await page.getByRole("checkbox", { name: "Compare with my expected JSON" })
            .evaluate(el => el === document.activeElement), true);
          await page.keyboard.press("Tab"); // Compile
          assert.equal(await page.getByTestId("collection-compile").evaluate(el => el === document.activeElement), true);
          await page.keyboard.press("Enter");
          assert.equal(await output.textContent(), "—");
          assert.ok((await compiled.locator("tbody tr").count()) > 1);
          await page.keyboard.press("Tab"); // Execute
          await page.keyboard.press("Enter");
          assert.deepEqual(JSON.parse(await output.textContent()), expected);
          assert.equal(await page.getByRole("alert").count(), 0);
          await checkLayout(page, width);
        }
        await checkGroupedExamples(page, width, selectWithKeyboard, checkLayout);
        await checkKeyboardComparison(page, name, width, selectWithKeyboard, checkLayout);
        await selectWithKeyboard(mapExample, "missing", 3);
        await run.tap();
        assert.ok((await page.getByRole("alert").textContent()).includes("Map key is missing."));
        assert.equal(await output.textContent(), "—");
        assert.ok((await compiled.textContent()).includes("No compiled program yet"));
        await selectWithKeyboard(profile, "WLS-COLLECTION/1", 1);
        assert.equal(await page.getByRole("alert").count(), 0);
        assert.equal(await source.inputValue(), initialSource);
        assert.equal(await inputs.inputValue(), initialInputs);
        await run.tap();
        await selectWithKeyboard(profile, "WLS-MAP/1", 2);
        assert.equal(await output.textContent(), "—");
        assert.equal(await source.inputValue(), originalMapSource);
        assert.equal(await inputs.inputValue(), originalMapInputs);
        await run.tap();
        await selectWithKeyboard(profile, "source-pipeline", 0);
        await selectWithKeyboard(profile, "WLS-MAP/1", 2);
        assert.equal(await output.textContent(), "—");
        assert.ok((await trace.textContent()).includes("No visits recorded"));
        await run.tap();
        await checkReleaseExamples(page, mapExample, width);
        await checkLayout(page, width);
        }
        await page.screenshot({ path: `generated-artifacts/collections/${name}-${width}-${sizing}.png`, fullPage: true });
        assert.deepEqual(forbidden, [], "No API, external or unexpected requests, including blocked attempts");
        assert.deepEqual(errors, [], "No browser errors");
        assert.deepEqual(serverArrivals, [], "All assets fulfilled locally; no network forwarding");
        console.log(`PASS ${name} ${browser.version()} ${width}x844 ${sizing}: ${sizing === "default" ? `collection/Map profiles, seven 0.8/0.9 operations (${releaseCases.length} canonical fixtures), expected errors + invalid-count edit recovery, optional JSON comparison match/mismatch/invalid/reset, native clipboard limits, compiled/visited layout, touch/keyboard, profile reset` : "desktop zoom-equivalent reflow (not native zoom/physical device), computed 200% sizing"}; grouped Map/Set keyboard selection/execution, expectations/errors/returned JSON wrapping/recovery, separate offline suite; zero API/external calls`);
      } catch (error) {
        try {
          await page.screenshot({
            path: `generated-artifacts/collections/${name}-${width}-${sizing}-failure.png`,
            fullPage: true,
            timeout: 5_000,
          });
        } catch (screenshotError) {
          console.error(`Could not capture ${name} ${width}x844 ${sizing} failure screenshot:`, screenshotError);
        }
        throw error;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

async function checkReleaseExamples(page, exampleSelect, width) {
  const source = page.getByTestId("collection-source");
  const inputs = page.getByTestId("collection-inputs");
  const output = page.getByTestId("collection-output");
  const compiled = page.getByRole("region", { name: "Compiled instructions" });
  const trace = page.getByRole("region", { name: "Visited trace" });
  const error = page.getByTestId("collection-error");
  const run = page.getByTestId("collection-run-all");
  const options = await exampleSelect.locator("option").evaluateAll(options =>
    options.map(option => ({ value: option.value, label: option.textContent })));

  async function selectExample(example) {
    const index = options.findIndex(option =>
      option.value === example.key && option.label === `${example.program} · ${example.name}`);
    assert.ok(index >= 0, `Missing native example: ${example.key}`);
    await selectWithKeyboard(exampleSelect, example.key, index);
    assert.equal(await source.inputValue(), canonicalSources.get(example.program), `Canonical ${example.program} source`);
    assert.deepEqual(JSON.parse(await inputs.inputValue()), example.inputs, example.name);
    await assertCleared();
    const expectation = page.getByTestId("native-expected");
    assert.ok((await page.getByRole("region", { name: "Native fixture expected result" }).textContent()).includes(example.fixture));
    if (example.expect.error) {
      assert.equal(await expectation.textContent(), "Execution error expected (invalid input).");
    } else {
      assert.deepEqual(JSON.parse(await expectation.textContent()), example.expect.value);
    }
  }
  async function assertCleared() {
    assert.equal(await output.textContent(), "—", "No stale result");
    assert.equal(await error.count(), 0, "No stale error");
    assert.ok((await trace.textContent()).includes("No visits recorded"), "No stale trace");
    assert.ok((await compiled.textContent()).includes("No compiled program yet"), "No stale compilation");
  }
  async function assertFailure() {
    assert.ok((await error.textContent()).includes("Execution stopped"), "Visible execution failure");
    assert.equal(await output.textContent(), "—", "Failure cannot retain successful output");
    assert.ok((await trace.textContent()).includes("No visits recorded"));
    assert.ok((await compiled.textContent()).includes("No compiled program yet"));
  }
  async function assertSuccess(expected) {
    assert.equal(await error.count(), 0);
    assert.deepEqual(JSON.parse(await output.textContent()), expected);
    assert.ok((await compiled.locator("tbody tr").count()) > 1);
    assert.ok(!(await trace.textContent()).includes("No visits recorded"));
  }

  for (const example of releaseCases) {
    await selectExample(example);
    await page.getByTestId("collection-compile").tap();
    assert.equal(await output.textContent(), "—", "Compile must not execute");
    assert.ok((await compiled.locator("tbody tr").count()) > 1);
    assert.ok((await trace.textContent()).includes("No visits recorded"));
    await page.getByTestId("collection-execute").tap();
    if (example.expect.error) await assertFailure();
    else {
      await assertSuccess(example.expect.value);
      await checkLayout(page, width);
    }
  }

  // Exercise editing on every selection operation, not just choosing a fresh
  // example after an error. Restore the exact original fixture each time.
  for (const program of ["map.take", "map.drop", "set.take", "set.drop"]) {
    const example = releaseCases.find(example => example.program === program && !example.expect.error);
    await selectExample(example);
    await run.tap();
    await assertSuccess(example.expect.value);
    for (const count of [false, "1", 1.5, Number.MAX_SAFE_INTEGER + 1, null, undefined]) {
      const edited = { ...example.inputs, count };
      await inputs.fill(JSON.stringify(edited));
      await assertCleared();
      assert.equal(await source.inputValue(), canonicalSources.get(program), "Input edits preserve canonical source");
      await run.tap();
      await assertFailure();
      await inputs.fill(JSON.stringify(example.inputs));
      await assertCleared();
      await run.tap();
      await assertSuccess(example.expect.value);
    }
    await checkLayout(page, width);
  }
}

async function tabThroughWorkspaceLinks(page) {
  for (const href of ["/spectral-ide", "/wavelengthscript-dependencies.html"]) {
    await page.keyboard.press("Tab");
    const link = page.locator(`a[href="${href}"]`);
    assert.equal(await link.count(), 1, `One keyboard-reachable ${href} link`);
    assert.equal(await link.evaluate(el => el === document.activeElement), true,
      `Native Tab reaches ${href}`);
  }
  await page.keyboard.press("Tab");
}

async function selectWithKeyboard(select, expected, index) {
  await select.focus();
  await select.press("Home");
  for (let i = 0; i < index; i++) await select.press("ArrowDown");
  // Arrow keys change a closed native select; Enter may open its OS popup.
  // Escape dismisses that popup before the next independent Tab gesture.
  await select.press("Enter");
  await select.press("Escape");
  assert.equal(await select.inputValue(), expected, "Native keyboard selection");
}

async function waitValue(locator, expected) {
  await locator.page().waitForFunction(({ id, value }) =>
    document.querySelector(`[data-testid="${id}"]`)?.value === value,
  { id: await locator.getAttribute("data-testid"), value: expected });
  assert.equal(await locator.inputValue(), expected, "Exact native-pasted UTF-16 value");
}

async function checkLayout(page, width) {
  const metrics = await page.evaluate(() => {
    const region = title => document.querySelector(`section[aria-labelledby="${title}"]`);
    const compiled = region("compiled-title"), trace = region("trace-title");
    const table = compiled.querySelector("table");
    // Small screens make the table itself the horizontal scroller (index.css).
    const scroll = getComputedStyle(table).display === "block" ? table : table.parentElement;
    const traceScroll = trace.children[1];
    const header = [...table.querySelectorAll("th")].map(el => el.textContent);
    // A clipped fixed-width grid still counts as an unreadable trace. Require
    // the final nm cell to be reachable inside its own horizontal scroller.
    const lastCell = traceScroll.firstElementChild.lastElementChild;
    traceScroll.scrollLeft = traceScroll.scrollWidth;
    scroll.scrollLeft = scroll.scrollWidth;
    return {
      innerWidth, pageWidth: document.documentElement.scrollWidth, header,
      sourceWidth: document.querySelector('[data-testid="collection-source"]').getBoundingClientRect().width,
      font: parseFloat(getComputedStyle(table).fontSize),
      rows: table.querySelectorAll("tbody tr").length,
      tableScroll: getComputedStyle(scroll).overflowX,
      traceScroll: getComputedStyle(traceScroll).overflowX,
      traceEndReachable: lastCell.getBoundingClientRect().right <= traceScroll.getBoundingClientRect().right + 1,
      tableEndReachable: scroll.getBoundingClientRect().right <= innerWidth &&
        table.querySelector("th:last-child").getBoundingClientRect().right <= scroll.getBoundingClientRect().right + 1,
    };
  });
  assert.equal(metrics.innerWidth, width, "Mobile layout viewport must not expand");
  assert.ok(metrics.pageWidth <= width, JSON.stringify(metrics));
  assert.ok(metrics.sourceWidth > width * .8 && metrics.sourceWidth <= width);
  assert.deepEqual(metrics.header, ["op", "args", "line", "nm"]);
  assert.ok(metrics.font >= 11 && metrics.rows > 1, "Readable real compiled rows");
  assert.equal(metrics.tableScroll, "auto");
  assert.equal(metrics.traceScroll, "auto");
  assert.ok(metrics.tableEndReachable && metrics.traceEndReachable, JSON.stringify(metrics));
}
