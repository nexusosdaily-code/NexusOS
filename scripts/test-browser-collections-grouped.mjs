import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const fixture = async name => JSON.parse(await readFile(
  new URL(`./fixtures/${name}`, import.meta.url), "utf8",
));
const conditionalFile = "wls-map-set-v0-8-smoke.json";
const orderedFile = "wls-map-set-v0-9-smoke.json";
const [conditional, ordered, sets] = await Promise.all([
  fixture(conditionalFile), fixture(orderedFile), fixture("wls-set-v0-5-smoke.json"),
]);
const groups = [
  {
    label: "Conditional Maps · local wls.collections 0.8.0", file: conditionalFile,
    cases: conditional.cases.filter(test => [
      "map.getOrDefault", "map.setIfAbsent", "map.replaceIfPresent",
    ].includes(test.program)),
  },
  {
    label: "Ordered Map and Set selection · local wls.collections 0.9.0", file: orderedFile,
    cases: ordered.cases.filter(test => [
      "map.take", "map.drop", "set.take", "set.drop",
    ].includes(test.program)),
  },
];
const laterGroups = await Promise.all(Array.from({ length: 31 }, async (_, index) => {
  const minor = index + 10;
  const file = `wls-map-set-v0-${minor}-smoke.json`;
  return {
    label: `Native Map and Set examples · local wls.collections 0.${minor}.0`,
    cases: (await fixture(file)).cases,
  };
}));

export async function checkGroupedExamples(page, width, selectWithKeyboard, checkLayout, sizing = "default") {
  const applySizing = async () => {
    if (sizing === "default") return;
    const measured = await page.evaluate(mode => window.sizeCollectionText(mode), sizing);
    assert.equal(measured.root, sizing === "root" ? 32 : 16, `${sizing}: actual root font`);
    if (sizing === "text") {
      assert.deepEqual(measured.fonts, measured.expectedFonts, "Every font doubles, including fixed-pixel text");
      assert.deepEqual(measured.lineHeights, measured.expectedLineHeights, "Text line boxes double too");
      assert.deepEqual(measured.spacing, measured.expectedSpacing, "Text-only sizing preserves rem padding");
    } else {
      assert.deepEqual(measured.spacing.map(parseFloat), measured.expectedSpacing.map(value => parseFloat(value) * 2),
        "Root sizing doubles real rem padding");
    }
    for (const locator of [
      page.getByRole("combobox", { name: "Load map example" }),
      page.getByTestId("native-expected"), page.getByTestId("collection-output"),
      page.getByRole("alert"),
    ]) {
      if (await locator.count()) assert.equal(await locator.evaluate(el =>
        parseFloat(getComputedStyle(el).fontSize)), sizing === "text" ? 24 : 12,
      `${sizing}: fixed-pixel selector, expectation, output and error sizes`);
    }
  };
  const selector = page.getByRole("combobox", { name: "Load map example" });
  const source = page.getByTestId("collection-source");
  const inputs = page.getByTestId("collection-inputs");
  const output = page.getByTestId("collection-output");
  const expectation = page.getByRole("region", { name: "Native fixture expected result", exact: true });
  const alert = page.getByRole("alert");
  const suite = page.getByRole("region", { name: "Bundled Set suite · offline", exact: true });
  const options = await selector.locator("option").evaluateAll(elements => elements.map((el, index) => ({
    index, key: el.value, label: el.textContent, group: el.parentElement.label,
  })));

  assert.deepEqual(await selector.locator("optgroup").evaluateAll(elements => elements.map(el => el.label)), [
    "Native Map examples", "String Set library · wls.collections 0.5.0",
    ...groups.map(group => group.label),
    ...laterGroups.map(group => group.label),
  ], "Keep every released example group in version order");
  for (const group of laterGroups) {
    assert.deepEqual(options.filter(option => option.group === group.label).map(option => option.label),
      group.cases.map(test => `${test.program} · ${test.name}`),
      `${group.label}: every canonical fixture remains selectable in order`);
  }
  assert.deepEqual(options.filter(option => option.group === "Native Map examples").map(option => option.key),
    ["set", "overwrite", "get", "missing", "has", "delete", "size", "keyAt", "copy", "empty"],
    "Existing native Map options are preserved in order");
  assert.deepEqual(options.filter(option => option.group.startsWith("String Set library")).map(option => option.label),
    sets.cases.filter(test => test.program.startsWith("set.")).map(test => `${test.program} · ${test.name}`),
    "Existing Set options are preserved in order");

  for (const group of groups) {
    assert.deepEqual(options.filter(option => option.group === group.label).map(option => option.label),
      group.cases.map(test => `${test.program} · ${test.name}`), "Every expanded fixture option is reachable");
    for (const test of group.cases) {
      const context = `${width}px ${sizing} ${test.program} · ${test.name}`;
      const option = options.find(option => option.group === group.label &&
        option.label === `${test.program} · ${test.name}`);
      await selectWithKeyboard(selector, option.key, option.index);
      assert.equal(await selector.evaluate(el => el === document.activeElement), true, `${context}: selector retains focus`);
      assert.deepEqual(JSON.parse(await inputs.inputValue()), test.inputs, `${context}: canonical fixture inputs`);
      assert.ok((await source.inputValue()).startsWith("WLS-MAP/1\n"), context);
      assert.equal(await output.textContent(), "—", `${context}: selection clears stale output`);
      assert.equal(await alert.count(), 0, `${context}: selection clears stale error`);
      assert.ok((await page.getByRole("region", { name: "Visited trace" }).textContent()).includes("No visits recorded"), context);
      assert.ok((await expectation.textContent()).includes(group.file), `${context}: fixture provenance`);
      assert.ok((await expectation.textContent()).includes("not verification of edited source or inputs"), context);
      const expected = page.getByTestId("native-expected");
      if (test.expect.error) {
        assert.equal(await expected.textContent(), "Execution error expected (invalid input).", context);
      } else {
        assert.deepEqual(JSON.parse(await expected.textContent()), test.expect.value, `${context}: displayed expectation`);
      }
      await applySizing();
      await checkReadable(expectation, width, context);
      await checkReadable(expected, width, context);
      await checkReadable(selector, width, context);

      // No focus(), click(), selectOption(), or DOM value assignment between
      // native selection and execution. Assert every Tab stop, not just output.
      for (const target of [
        source, inputs, page.getByRole("checkbox", { name: "Compare with my expected JSON" }),
        page.getByTestId("collection-compile"), page.getByTestId("collection-execute"),
      ]) {
        await page.keyboard.press("Tab");
        assert.equal(await target.evaluate(el => el === document.activeElement), true,
          `${context}: sequential keyboard focus reaches ${await target.getAttribute("aria-label") || await target.textContent()}`);
      }
      await page.keyboard.press("Enter");
      if (test.expect.error) {
        await alert.waitFor();
        await applySizing();
        assert.match(await alert.textContent(), /string|integer|map/i, `${context}: actionable validation error`);
        assert.equal(await output.textContent(), "—", `${context}: errors never return stale JSON`);
        assert.ok((await page.getByRole("region", { name: "Compiled instructions" }).textContent())
          .includes("No compiled program yet"), context);
        await checkReadable(alert, width, context);
      } else {
        await page.waitForFunction(() =>
          document.querySelector('[data-testid="collection-output"]').textContent !== "—");
        assert.deepEqual(JSON.parse(await output.textContent()), test.expect.value, `${context}: native execution result`);
        assert.equal(await alert.count(), 0, context);
        await applySizing();
        await checkLayout(page, width);
      }
      await checkReadable(output, width, context);
      assert.ok((await suite.textContent()).includes("Suite not run yet."),
        `${context}: editor Execute must not run the offline Set suite`);
    }
  }

  // A successful selection after the last invalid operand clears its alert.
  await selectWithKeyboard(selector, "map.take", options.find(option => option.key === "map.take").index);
  assert.equal(await alert.count(), 0, "A valid example recovers after invalid ordered selection");
  const before = [await source.inputValue(), await inputs.inputValue(), await expectedValue(page)];
  await suite.getByRole("button", { name: "Run bundled Set suite (offline)", exact: true }).focus();
  await page.keyboard.press("Enter");
  assert.ok((await suite.textContent()).includes(`${sets.cases.length} / ${sets.cases.length} passed · 0 failed`));
  assert.equal(await suite.getByTestId("set-suite-results").locator(":scope > li").count(), sets.cases.length);
  assert.deepEqual([await source.inputValue(), await inputs.inputValue(), await expectedValue(page)], before,
    "The separate offline Set suite does not replace the expanded example");
  assert.equal(await output.textContent(), "—", "The offline suite does not execute the current editor");
  await applySizing();
  await checkReadable(suite.getByRole("button"), width, "offline suite control");
}

async function expectedValue(page) {
  return page.getByTestId("native-expected").textContent();
}

export async function checkReadable(locator, width, context) {
  await locator.scrollIntoViewIfNeeded();
  const metrics = await locator.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      left: rect.left, right: rect.right, height: rect.height,
      font: parseFloat(style.fontSize), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
      innerWidth, pageWidth: document.documentElement.scrollWidth,
      whiteSpace: style.whiteSpace, tag: el.tagName,
      overflowing: [...document.body.querySelectorAll("*")].filter(node => {
        const box = node.getBoundingClientRect();
        return box.right > innerWidth + 1;
      }).slice(0, 10).map(node => ({
        tag: node.tagName, text: node.textContent.slice(0, 100), class: node.className,
      })),
    };
  });
  assert.equal(metrics.innerWidth, width, `${context}: viewport must not expand`);
  assert.ok(metrics.pageWidth <= width, `${context}: no page overflow ${JSON.stringify(metrics)}`);
  assert.ok(metrics.left >= 0 && metrics.right <= width + 1 && metrics.height > 0,
    `${context}: visible within narrow viewport ${JSON.stringify(metrics)}`);
  assert.ok(metrics.font >= 12, `${context}: readable text size`);
  // Native selects may have long popup labels; measure the closed control's
  // bounds, not its browser-owned popup. Expectations/errors must wrap in full.
  if (metrics.tag !== "SELECT") {
    assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `${context}: text must not be clipped`);
    // Incoming comparison checks also use this helper for the expected-JSON
    // textarea. Native form values have no DOM text nodes for Range to inspect.
    if (metrics.tag === "TEXTAREA") {
      assert.ok(await locator.inputValue(), `${context}: rendered form value exists`);
      return;
    }
    const fragments = await locator.evaluate(el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const failures = [];
      let count = 0;
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        const range = document.createRange();
        // Measure visible words. A space left hanging at a line wrap has a box
        // past the edge but nothing to see or reach.
        for (const word of walker.currentNode.textContent.matchAll(/\S+/g)) {
        range.setStart(walker.currentNode, word.index);
        range.setEnd(walker.currentNode, word.index + word[0].length);
        const lines = [...range.getClientRects()];
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].width || !lines[i].height) continue;
          count++;
          // A long result may legitimately exceed one screen. Require each
          // rendered line to be reachable, rather than the entire block.
          window.scrollBy(0, range.getClientRects()[i].top - innerHeight / 2);
          const rect = range.getClientRects()[i];
          if (rect.left < -1 || rect.right > innerWidth + 1 ||
              rect.top < -1 || rect.bottom > innerHeight + 1) {
            failures.push(walker.currentNode.textContent.slice(0, 100));
          }
          for (let parent = walker.currentNode.parentElement; parent; parent = parent.parentElement) {
            const css = getComputedStyle(parent);
            const box = parent.getBoundingClientRect();
            if ((css.overflowX !== "visible" && (rect.left < box.left - 1 || rect.right > box.right + 1)) ||
                (["hidden", "clip"].includes(css.overflowY) &&
                  (rect.top < box.top - 1 || rect.bottom > box.bottom + 1))) {
              failures.push(`Clipped by ${parent.tagName}: ${walker.currentNode.textContent.slice(0, 100)}`);
            }
          }
        }
        }
      }
      return { count, failures };
    });
    assert.ok(fragments.count > 0, `${context}: rendered text exists`);
    assert.deepEqual(fragments.failures, [], `${context}: each rendered text line is reachable`);
  } else {
    assert.equal(await locator.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    }), true, `${context}: closed selector vertically reachable`);
  }
  if (metrics.tag === "PRE") assert.equal(metrics.whiteSpace, "pre-wrap", `${context}: wrapped JSON`);
}
