import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { firefox, webkit } from "playwright-core";
import { build } from "vite";

const fromRepo = path => fileURLToPath(new URL(`../${path}`, import.meta.url));
const viewport = { width: 320, height: 700 };
const comparisonPath = "/api/wls/channel-lab/a-first";
const engines = { firefox, webkit };
const selected = process.argv.slice(2);
const names = selected.length ? selected : Object.keys(engines);
for (const name of names) assert.ok(Object.hasOwn(engines, name), `Unknown browser: ${name}`);

const { output } = await build({
  configFile: false,
  root: fromRepo("tests/browser/channel-lab"),
  plugins: [react(), tailwind()],
  css: { postcss: { plugins: [] } },
  resolve: { alias: { "@": fromRepo("client/src"), "@shared": fromRepo("shared") } },
  build: { write: false },
  logLevel: "warn",
});
const assets = new Map(output.map(file => [
  file.fileName === "index.html" ? "/" : `/${file.fileName}`,
  file.type === "asset" ? file.source : file.code,
]));
let comparisonFixture = null;
// Serve only the compiled component and an explicitly armed synthetic response;
// no source files, application server or real API is available.
const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === comparisonPath && comparisonFixture) {
    comparisonFixture.receive(response);
    return;
  }
  if (request.method !== "GET" || !assets.has(request.url)) return response.writeHead(404).end();
  response.setHeader("Content-Type", request.url === "/" ? "text/html; charset=utf-8" :
    request.url.endsWith(".css") ? "text/css" : "text/javascript");
  response.end(assets.get(request.url));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  for (const name of names) {
    try {
      await checkKeyboard(name);
    } catch (error) {
      process.exitCode = 1;
      console.error(`${name} Channel Lab failed:`, error);
    }
  }
} finally {
  await new Promise(resolve => server.close(resolve));
}

async function checkKeyboard(name) {
  // Keep application secrets out of engine processes. The optional library
  // settings are for the test host's downloaded browsers, not the app runtime.
  const env = Object.fromEntries([
    "PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "XDG_DATA_DIRS", "FONTCONFIG_FILE",
    "FONTCONFIG_PATH", "LD_LIBRARY_PATH", "LIBGL_ALWAYS_SOFTWARE", "EGL_PLATFORM",
    "__EGL_VENDOR_LIBRARY_FILENAMES", "LIBGL_DRIVERS_PATH", "GIO_EXTRA_MODULES",
  ].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const browser = await engines[name].launch({ env, headless: true });
  try {
    const context = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers: "block" });
    const forbidden = [];
    const comparisons = [];
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (comparisonFixture && url.href === `${origin}${comparisonPath}` && request.method() === "GET") {
        comparisons.push(`${request.method()} ${url.href}`);
        return route.continue();
      }
      if (url.origin === origin && assets.has(`${url.pathname}${url.search}`) && request.method() === "GET") {
        return route.continue();
      }
      forbidden.push(`${request.method()} ${url.href}`);
      return route.abort();
    });
    await context.routeWebSocket("**/*", socket => {
      forbidden.push(`WebSocket ${socket.url()}`);
      return socket.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const response = await page.goto(origin);
    assert.equal(response?.status(), 200);
    const button = label => page.getByRole("button", { name: label, exact: true });
    const field = label => page.getByRole("textbox", { name: label, exact: true });
    const status = page.getByRole("status", { name: "Current VM step" });
    const open = button("Open simulator");
    const scenario = page.getByRole("combobox", { name: "Scenario", exact: true });
    const edit = button("Edit this scenario");
    const openSaved = button("Open saved scenario");
    const back = button("Back to built-in scenarios");
    const exportScenario = button("Export scenario");
    const importScenario = button("Import scenario");
    const run = button("Run custom scenario");
    const compare = button("Compare browser & server");
    const preferred = field("Preferred coordinate");
    const preferredOccupation = field("Preferred starting occupation");
    const fallback = field("Fallback coordinate");
    const fallbackOccupation = field("Fallback starting occupation");
    const a = field("Program A WLS source");
    const b = field("Program B WLS source");
    const alert = page.getByRole("alert");
    const active = locator => locator.evaluate(el => el === document.activeElement);

    async function focused(locator, label) {
      assert.ok(await active(locator), `${label}: expected keyboard focus`);
      assert.ok(await locator.evaluate(el => el.matches(":focus-visible")), `${label}: focus should be visible`);
    }
    async function tab(locator, backwards = false) {
      await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
      await focused(locator, `Tab to ${locator}`);
    }
    async function findByTab(locator, backwards = false) {
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
        if (await active(locator)) return;
      }
      assert.fail(`Could not reach ${await locator.innerText()} by keyboard`);
    }
    async function replace(locator, text) {
      assert.ok(await active(locator), "Only edit the already focused field");
      await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+a`);
      await page.keyboard.type(text);
      assert.equal(await locator.inputValue(), text);
    }
    async function noOverflow(label) {
      const dimensions = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
      assert.deepEqual(dimensions, [viewport.width, viewport.width], label);
    }
    async function refresh(label, choice = "no warning") {
      const previousDocument = await page.evaluate(() => performance.timeOrigin);
      const refreshButton = button("Refresh test page");
      const dialogs = [];
      function onDialog(dialog) {
        dialogs.push({ type: dialog.type(), handled: choice === "stay" ? dialog.dismiss() : dialog.accept() });
      }
      // Wait for the native result, not a synthetic beforeunload event.
      // A real key activation is needed before engines will show the prompt.
      const outcome = choice === "stay"
        ? page.waitForEvent("dialog")
        : page.waitForEvent("framenavigated", frame => frame === page.mainFrame());
      page.on("dialog", onDialog);
      try {
        await Promise.all([outcome, refreshButton.press("Enter")]);
        await Promise.all(dialogs.map(dialog => dialog.handled));
        if (choice === "stay") {
          assert.equal(await page.evaluate(() => performance.timeOrigin), previousDocument, label);
        } else {
          await open.waitFor();
          const [currentDocument, navigationType] = await page.evaluate(() => [
            performance.timeOrigin, performance.getEntriesByType("navigation")[0].type,
          ]);
          assert.notEqual(currentDocument, previousDocument, label);
          assert.equal(navigationType, "reload", label);
        }
        assert.deepEqual(dialogs.map(dialog => dialog.type), choice === "no warning" ? [] : ["beforeunload"], label);
      } finally {
        page.off("dialog", onDialog);
      }
    }

    await open.waitFor();
    await tab(open);
    await page.keyboard.press("Enter");
    await tab(scenario);
    await tab(edit);
    await page.keyboard.press("Space");
    await focused(preferred, "Opening editor");
    assert.equal(await compare.count(), 0, "Custom mode must not show the built-in comparison");
    await noOverflow("The open editor fits the narrow layout");

    for (const [locator, label] of [
      [preferred, "Preferred coordinate"], [preferredOccupation, "Preferred starting occupation"],
      [fallback, "Fallback coordinate"], [fallbackOccupation, "Fallback starting occupation"],
      [a, "Program A WLS source"], [b, "Program B WLS source"],
    ]) {
      // The exact role query verifies the accessible name. Check that it comes
      // with a native label association, rather than only an aria-label.
      assert.equal(await locator.evaluate(el => el.labels.length), 1, `${label}: native label`);
    }
    const starterA = await a.inputValue();
    const starterB = await b.inputValue();
    await tab(preferredOccupation);
    await tab(fallback);
    await tab(fallbackOccupation);
    await replace(fallbackOccupation, "2");
    await tab(a);
    await replace(a, [
      "WLS-CORE/1", "channel pick := preferred_coordinate", "state := observe(pick)",
      "resonate when state.occupation == 0 {", "emit pick", "}", 'collapse "A keyboard run"',
    ].join("\n"));
    await tab(b);
    const broken = "WLS-CORE/1\ncollapse $";
    await replace(b, broken);
    await tab(run);
    await page.keyboard.press("Enter");
    await alert.waitFor();
    assert.equal(await alert.innerText(),
      'Could not run the custom scenario. Program B — Line 2: unsupported WLS token "$"');
    assert.equal(await status.count(), 0, "Invalid source must not display a completed or stale trace");
    assert.equal(await b.inputValue(), broken, "The invalid draft stays available to correct");
    await page.keyboard.press("End");
    await page.waitForFunction(() => {
      const box = document.querySelector('#channel-lab [role="alert"]')?.getBoundingClientRect();
      return box && box.top >= 0 && box.bottom <= innerHeight;
    });
    assert.ok(await alert.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const boxes = [...range.getClientRects()];
      return parseFloat(getComputedStyle(el).fontSize) >= 14 && boxes.length >= 2 &&
        boxes.every(box => box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight);
    }), "The full diagnostic wraps and is readable in the narrow viewport");
    await noOverflow("The invalid-source diagnostic fits the narrow layout");

    await tab(b, true);
    await replace(b, 'WLS-CORE/1\ncollapse "B corrected"');
    await tab(run);
    await page.keyboard.press("Space");
    await status.getByText("Simulation complete", { exact: true }).waitFor();
    assert.equal(await alert.count(), 0, "The successful correction clears the diagnostic");
    assert.ok(await page.getByText('Program A: returned "A keyboard run"', { exact: true }).isVisible());
    assert.ok(await page.getByText('Program B: returned "B corrected"', { exact: true }).isVisible());
    await tab(button("Previous step"));
    await page.keyboard.press("Enter");
    assert.match(await status.innerText(), /TRACE · 5 \/ 6\s+Program A · line 7 · RETURN/);
    await tab(button("Run to end"));
    await tab(button("Reset trace"));
    await page.keyboard.press("Enter");
    assert.match(await status.innerText(), /TRACE · 0 \/ 6\s+Ready to run/);
    assert.ok(await page.getByText("Occupied (2)", { exact: true }).isVisible());
    // Reset disables the focused button. Start the separate stepping check
    // at a known control instead of relying on the engine's focus recovery.
    await run.focus();
    await tab(button("Step"));
    for (let i = 0; i < 3; i++) await page.keyboard.press("Space");
    assert.match(await status.innerText(), /TRACE · 3 \/ 6\s+Program A · line 4 · JFALSE/);
    assert.match(await status.innerText(), /Condition passed; enter the branch/);
    const currentLine = page.getByRole("list", { name: "Program A source lines" }).locator('[aria-current="step"] code');
    assert.equal(await currentLine.innerText(), "resonate when state.occupation == 0 {");
    await tab(button("Previous step"));
    await page.keyboard.press("Space");
    assert.match(await status.innerText(), /TRACE · 2 \/ 6\s+Program A · line 3 · SET/);
    assert.match(await status.innerText(), /Observe returned a reference to Ψ\(24,7,H\)/);
    await tab(button("Run to end"));
    await page.keyboard.press("Enter");
    await status.getByText("Simulation complete", { exact: true }).waitFor();
    await noOverflow("The completed custom trace fits the narrow layout");
    assert.deepEqual(forbidden, [], "Custom editing, execution and stepping must not attempt network requests");

    await findByTab(back, true);
    await page.keyboard.press("Enter");
    const warning = page.getByRole("alertdialog", { name: "Unsaved scenario edits" });
    const keepEditing = warning.getByRole("button", { name: "Keep editing" });
    const discardEdits = warning.getByRole("button", { name: "Discard edits" });
    await focused(keepEditing, "Warning defaults to keeping the draft");
    await noOverflow("The unsaved edits warning fits the narrow layout");
    await page.keyboard.press("Escape");
    await back.and(page.locator(":focus")).waitFor();
    await focused(back, "Canceling the warning");
    assert.equal(await b.inputValue(), 'WLS-CORE/1\ncollapse "B corrected"');
    await status.getByText("Simulation complete", { exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await focused(keepEditing, "Reopened warning");
    await tab(discardEdits);
    await page.keyboard.press("Enter");
    await edit.and(page.locator(":focus")).waitFor();
    await focused(edit, "Leaving editor");
    assert.equal(await a.count(), 0);
    assert.ok(await compare.isVisible(), "The built-in comparison returns after leaving the editor");
    await page.keyboard.press("Enter");
    await focused(preferred, "Reopening editor");
    assert.equal(await a.inputValue(), starterA);
    assert.equal(await b.inputValue(), starterB);
    assert.equal(await fallbackOccupation.inputValue(), "0");
    await tab(importScenario, true);
    await tab(exportScenario, true);
    await tab(back, true);
    await page.keyboard.press("Space");
    await focused(edit, "Leaving the reopened editor");
    assert.deepEqual(forbidden, [], "Mode changes must not start a comparison either");

    // Export a non-default order and change all six editable values so no
    // restored field can pass by retaining the starter value after reload.
    const saved = {
      format: "WLS-CHANNEL-SCENARIO/1",
      scenario: "b-first",
      channels: {
        preferred: { coordinate: "Ψ(31,4,V)", occupation: "3" },
        fallback: { coordinate: "Ψ(62,8,H)", occupation: "7" },
      },
      sources: {
        A: 'WLS-CORE/1\nchannel pick := preferred_coordinate\ncollapse "Saved A λ"\n',
        B: 'WLS-CORE/1\nchannel pick := fallback_coordinate\ncollapse "Saved B Ψ"\n',
      },
    };
    const savedFields = [
      [preferred, saved.channels.preferred.coordinate],
      [preferredOccupation, saved.channels.preferred.occupation],
      [fallback, saved.channels.fallback.coordinate],
      [fallbackOccupation, saved.channels.fallback.occupation],
      [a, saved.sources.A],
      [b, saved.sources.B],
    ];
    await scenario.selectOption(saved.scenario);
    await edit.press("Enter");
    await focused(preferred, "Opening editor to save");
    for (const [locator, value] of savedFields) await locator.fill(value);
    await findByTab(exportScenario, true);
    await focused(exportScenario, "Export scenario");

    const downloadDir = await mkdtemp(join(tmpdir(), "wls-channel-lab-"));
    try {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.keyboard.press("Enter"),
      ]);
      assert.equal(download.suggestedFilename(), "wls-channel-scenario.json");
      const file = join(downloadDir, download.suggestedFilename());
      await download.saveAs(file);
      assert.deepEqual(JSON.parse(await readFile(file, "utf8")), saved, "The native download contains the exact draft");

      await refresh("A successfully exported draft reloads without a warning");
      await open.waitFor();
      await tab(open);
      await page.keyboard.press("Enter");
      await tab(scenario);
      assert.equal(await scenario.inputValue(), "a-first");
      await tab(edit);
      await page.keyboard.press("Enter");
      await focused(preferred, "Opening editor after reload");
      for (const [locator, value] of savedFields) {
        assert.notEqual(await locator.inputValue(), value, `${locator} must not retain the saved edit before import`);
      }

      await tab(importScenario, true);
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.keyboard.press("Enter"),
      ]);
      assert.equal(await chooser.element().getAttribute("aria-label"), "Scenario file");
      await chooser.setFiles(file);
      await page.getByRole("status").filter({
        hasText: "Scenario imported. Review it, then run it when ready.",
      }).waitFor();
      for (const [locator, value] of savedFields) {
        assert.equal(await locator.inputValue(), value, `${locator} must restore the exact value from the file`);
      }
      assert.ok(await page.getByText(/Program B runs first, then Program A/).isVisible(), "The saved order is restored");
      assert.equal(await status.count(), 0, "Import does not run the scenario");
      assert.equal(await alert.count(), 0, "The saved scenario opens without errors");
      assert.deepEqual(forbidden, [], "Saving, reloading and reopening the draft must not attempt network requests");
    } finally {
      await rm(downloadDir, { recursive: true, force: true });
    }
    console.log(`${name}: native download and keyboard-opened file picker restored both sources, all channel settings, and program order offline`);

    await findByTab(back, true);
    await page.keyboard.press("Enter");
    await focused(edit, "Leaving the imported scenario");

    await tab(openSaved);
    async function chooseScenario(text) {
      const chooser = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      await (await chooser).setFiles({
        name: "scenario.json", mimeType: "application/json", buffer: Buffer.from(text),
      });
    }
    const preset = await status.innerText();
    await chooseScenario("{");
    await alert.getByText(/The selected file is not valid JSON/).waitFor();
    assert.equal(await status.innerText(), preset, "A rejected file must leave the built-in trace in place");
    assert.ok(await compare.isVisible());
    await focused(openSaved, "Rejected file");
    await noOverflow("The file error fits the narrow layout");
    const savedA = 'WLS-CORE/1\ncollapse "saved A · Ψ"';
    const savedB = 'WLS-CORE/1\ncollapse "saved B · Ψ"';
    await chooseScenario(JSON.stringify({
      format: "WLS-CHANNEL-SCENARIO/1",
      scenario: "b-first",
      channels: {
        preferred: { coordinate: "Ψ(28,8,V)", occupation: "3" },
        fallback: { coordinate: "Ψ(19,4,H)", occupation: "7" },
      },
      sources: { A: savedA, B: savedB },
    }));
    await page.getByText(/Scenario imported/).waitFor();
    await focused(preferred, "Opening a saved scenario");
    assert.equal(await preferred.inputValue(), "Ψ(28,8,V)");
    assert.equal(await fallbackOccupation.inputValue(), "7");
    assert.equal(await a.inputValue(), savedA);
    assert.equal(await b.inputValue(), savedB);
    assert.ok(await page.getByText(/Program B runs first, then Program A/).isVisible());
    assert.equal(await compare.count(), 0);
    assert.equal(await status.count(), 0, "Opening a saved scenario must not run it");
    await findByTab(run);
    await page.keyboard.press("Enter");
    await status.getByText("Simulation complete", { exact: true }).waitFor();
    assert.ok(await page.getByText('Program B: returned "saved B · Ψ"', { exact: true }).isVisible());
    await findByTab(back, true);
    await page.keyboard.press("Enter");
    await focused(openSaved, "Leaving a saved scenario");
    assert.deepEqual(forbidden, [], "Opening, rejecting and running a saved file must not attempt a request");

    async function openPresetEditor() {
      await open.press("Enter");
      await edit.press("Enter");
      await preferred.waitFor();
    }

    await edit.press("Enter");
    await refresh("An unchanged draft reloads without a warning");
    await openPresetEditor();
    const unsavedSource = 'WLS-CORE/1\ncollapse "Not exported · Ψ"';
    async function editAndRunDraft() {
      await preferredOccupation.fill("5");
      await b.fill(unsavedSource);
      await run.press("Enter");
      await status.getByText("Simulation complete", { exact: true }).waitFor();
    }
    await preferredOccupation.fill("5");
    await b.fill(unsavedSource);
    await preferredOccupation.fill("0");
    await b.fill(starterB);
    await refresh("Reverting to the opened contents removes the warning");
    await openPresetEditor();
    await editAndRunDraft();
    await refresh("Confirming the native warning reloads the page", "leave");
    await openPresetEditor();
    assert.equal(await preferredOccupation.inputValue(), "0", "Reload does not restore unexported settings");
    assert.equal(await b.inputValue(), starterB, "Reload does not restore unexported source");
    assert.equal(await status.count(), 0, "Reload does not restore the custom trace");

    // Check canceling last: automated Firefox can stall another scripted
    // reload in a document that has already had a reload prompt dismissed.
    await editAndRunDraft();
    await refresh("Refreshing an edited draft shows a native warning that can be canceled", "stay");
    assert.equal(await preferredOccupation.inputValue(), "5");
    assert.equal(await b.inputValue(), unsavedSource);
    await status.getByText("Simulation complete", { exact: true }).waitFor();
    assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] },
      "The draft and trace are not written to cookies, local storage or IndexedDB");
    assert.equal(await page.evaluate(() => sessionStorage.length), 0, "The draft and trace stay out of session storage");
    await preferredOccupation.fill("0");
    await b.fill(starterB);
    await back.press("Enter");
    await focused(edit, "Leaving the reverted draft after canceling refresh");
    assert.deepEqual(forbidden, [], "None of the refresh checks may attempt non-fixture requests");
    console.log(`${name}: native refresh warns only for unexported changes; cancel keeps the draft and continuing discards it`);

    const comparisonStatus = page.getByRole("status", { name: "Browser and server comparison" });
    const idleComparison = "Run the same built-in scenario on the server and compare the entire trace.";
    const mismatchComparison = "Mismatch: the server returned a different trace.";
    // This narrow exception serves synthetic JSON over real loopback HTTP.
    // Native fetch, AbortController, body reads and React scheduling stay intact.
    // A completed control proves this body would change the comparison verdict.
    comparisonFixture = {
      receive(response) {
        response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end('{"fixture":"late comparison"}');
      },
    };
    await findByTab(compare);
    await page.keyboard.press("Enter");
    await comparisonStatus.getByText(mismatchComparison, { exact: true }).waitFor();
    comparisonFixture = null;
    assert.equal(comparisons.length, 1, "The completed synthetic comparison reached loopback HTTP");

    for (const releaseInEditor of [true, false]) {
      // Clear the positive control without changing the selected scenario.
      // Compare disables itself while running; engines differ in sequential
      // focus recovery. Anchor this independent entry check at Scenario.
      await scenario.focus();
      await tab(edit);
      await page.keyboard.press("Enter");
      await focused(preferred, "Opening editor to reset comparison");
      await findByTab(back, true);
      await page.keyboard.press("Enter");
      await focused(edit, "Returning before the held comparison");
      assert.equal(await comparisonStatus.innerText(), idleComparison);
      const builtInTrace = await status.innerText();
      let received;
      const incoming = new Promise(resolve => { received = resolve; });
      comparisonFixture = {
        receive(response) {
          const closed = new Promise(resolve => response.once("close", resolve));
          response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          // Leave valid JSON incomplete, holding the native response.json().
          response.write('{"fixture":');
          received({ response, closed });
        },
      };
      const headers = page.waitForResponse(`${origin}${comparisonPath}`);
      await findByTab(compare);
      await page.keyboard.press("Enter");
      await headers;
      const held = await incoming;
      assert.equal(await comparisonStatus.innerText(), "Running the server comparison…");
      assert.ok(await compare.isDisabled(), "The comparison is genuinely in flight");
      const count = comparisons.length;
      const failed = page.waitForEvent("requestfailed", {
        predicate: request => request.url() === `${origin}${comparisonPath}`,
      });
      await scenario.focus();
      await tab(edit);
      await page.keyboard.press("Space");
      await focused(preferred, "Opening editor cancels the held comparison");
      const cancelled = await failed;
      assert.match(cancelled.failure()?.errorText ?? "", /abort|cancel/i,
        "The browser reports native request cancellation, not merely a hidden status");
      await Promise.race([
        held.closed,
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error("Cancelled comparison stayed open on the server")), 5000);
          timer.unref();
          held.closed.then(() => clearTimeout(timer));
        }),
      ]);
      const draft = await Promise.all([preferred, preferredOccupation, fallback, fallbackOccupation, a, b]
        .map(locator => locator.inputValue()));
      assert.equal(await comparisonStatus.count(), 0);
      assert.equal(await status.count(), 0, "Opening the editor must not run a custom trace");

      async function returnToBuiltIns() {
        await findByTab(back, true);
        await page.keyboard.press("Enter");
        await focused(edit, "Returning after native cancellation");
        assert.equal(await comparisonStatus.innerText(), idleComparison);
        assert.ok(await compare.isEnabled());
        assert.equal(await scenario.inputValue(), "a-first");
        assert.equal(await status.innerText(), builtInTrace);
      }
      if (!releaseInEditor) await returnToBuiltIns();
      // Attempt the old server completion after cancellation, in both views.
      // A closed socket cannot deliver it; do not replace fetch to pretend it can.
      held.response.end('"late comparison"}');
      assert.ok(held.response.writableEnded, "The fixture attempted the late JSON completion");
      comparisonFixture = null;
      // Give native promise reactions and React a rendering turn before checking.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (releaseInEditor) {
        assert.deepEqual(await Promise.all([preferred, preferredOccupation, fallback, fallbackOccupation, a, b]
          .map(locator => locator.inputValue())), draft, "Late completion must not change any draft field");
        await focused(preferred, "Late completion must not move editor focus");
        assert.equal(await status.count(), 0, "Late completion must not introduce a custom trace");
        assert.equal(await comparisonStatus.count(), 0);
        assert.equal(await compare.count(), 0);
        assert.equal(await alert.count(), 0);
        await returnToBuiltIns();
      }
      assert.equal(await comparisonStatus.innerText(), idleComparison, "No stale result can reappear in built-in mode");
      assert.equal(await status.innerText(), builtInTrace);
      assert.equal(comparisons.length, count, "Editing and returning must not issue another comparison");
      assert.deepEqual(forbidden, [], "The only requests were explicitly armed loopback comparisons");
    }
    assert.equal(comparisons.length, 3, "One completed control and two cancelled requests reached the fixture");
    console.log(`${name}: keyboard editor entry cancelled native HTTP comparisons; late completions in both modes left drafts, focus and built-in results unchanged`);

    // Positive control: the same guard must observe the real built-in action.
    // It is still blocked by the fixture and never reaches an application API.
    await findByTab(compare);
    await page.keyboard.press("Enter");
    await page.getByText(/Server comparison unavailable/).waitFor();
    assert.deepEqual(forbidden, [`GET ${origin}${comparisonPath}`]);
    assert.deepEqual(pageErrors, [], "No uncaught browser errors");
    console.log(`${name}: ${viewport.width}×${viewport.height} keyboard editing, trace stepping, direct file opening, and network guard control passed`);
  } finally {
    comparisonFixture = null;
    await browser.close();
  }
}
