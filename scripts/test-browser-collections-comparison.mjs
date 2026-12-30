import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkReadable } from "./test-browser-collections-grouped.mjs";

const ordered = JSON.parse(await readFile(
  new URL("./fixtures/wls-map-set-v0-9-smoke.json", import.meta.url), "utf8",
));

export async function checkKeyboardComparison(page, engine, width, selectWithKeyboard, checkLayout) {
  const selector = page.getByRole("combobox", { name: "Load map example" });
  const source = page.getByTestId("collection-source");
  const inputs = page.getByTestId("collection-inputs");
  const output = page.getByTestId("collection-output");
  const toggle = page.getByRole("checkbox", { name: "Compare with my expected JSON" });
  const editor = page.getByRole("textbox", { name: "My expected JSON", exact: true });
  const compare = page.getByRole("button", { name: "Execute and compare", exact: true });
  const region = page.getByRole("region", { name: "Learner JSON comparison", exact: true });
  const status = region.getByRole("status");
  const compile = page.getByTestId("collection-compile");
  const execute = page.getByTestId("collection-execute");
  const options = await selector.locator("option").evaluateAll(elements =>
    elements.map((el, index) => ({ key: el.value, index })));

  async function tabTo(target, backwards = false) {
    await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
    assert.equal(await target.evaluate(el => el === document.activeElement), true,
      `${width}px: native ${backwards ? "Shift+Tab" : "Tab"} reaches ${await target.getAttribute("aria-label") || await target.textContent()}`);
  }

  async function assertReset() {
    assert.equal(await toggle.isChecked(), false, "New example opts out of comparison");
    assert.equal(await editor.count(), 0, "Expected editor is removed");
    assert.equal(await compare.count(), 0, "Comparison button is removed");
    assert.equal(await status.count(), 0, "Stale feedback is removed");
    assert.equal(await output.textContent(), "—", "New example clears returned JSON");
    assert.ok((await page.getByRole("region", { name: "Visited trace" }).textContent()).includes("No visits recorded"));
    assert.ok((await page.getByRole("region", { name: "Compiled instructions" }).textContent()).includes("No compiled program yet"));
  }

  // Each scenario starts at the real grouped native selector. After selection,
  // only Tab/Shift+Tab, Space, Enter and native keyboard text insertion are used:
  // no focus(), fill(), click(), DOM assignment or synthetic change events.
  for (const [program, nextProgram] of [["map.take", "set.take"], ["set.take", "map.take"]]) {
    const test = ordered.cases.find(test => test.program === program && !test.expect.error);
    assert.ok(test, `${program}: canonical successful fixture exists`);
    const option = options.find(option => option.key === program);
    await selectWithKeyboard(selector, option.key, option.index);
    await assertReset();
    const fixtureExpected = page.getByTestId("native-expected");
    const originalExpectation = await fixtureExpected.textContent();
    assert.deepEqual(JSON.parse(originalExpectation), test.expect.value);
    for (const target of [source, inputs, toggle]) await tabTo(target);
    await page.keyboard.press("Space");
    assert.equal(await toggle.isChecked(), true, "Space opts into learner comparison");
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true, "Opt-in retains checkbox focus");
    await tabTo(editor);
    assert.equal(await editor.inputValue(), "", "New opt-in does not retain previous expected JSON");
    assert.equal(await editor.getAttribute("maxlength"), "16384");
    assert.match(await region.textContent(), /not source authentication or a verified package lock/);

    for (const [expected, outcome, message] of [
      [JSON.stringify(test.expect.value, null, 2), "match", /^Equal:/],
      ["null", "mismatch", /^Mismatch:/],
      ["{", "invalid", /Invalid expected JSON:.*Program not executed\./s],
      [JSON.stringify(test.expect.value), "match", /^Equal:/],
    ]) {
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.insertText(expected);
      assert.equal(await editor.inputValue(), expected, "Keyboard edits expected JSON");
      assert.equal(await status.count(), 0, "Editing clears previous comparison feedback");
      await tabTo(compare);
      await page.keyboard.press("Enter");
      await status.waitFor();
      assert.equal(await status.getAttribute("data-outcome"), outcome, `${program}: ${outcome}`);
      assert.match(await status.textContent(), message);
      assert.equal(await page.getByRole("alert").count(), 0, "Comparison feedback is not an execution error");
      assert.equal(await fixtureExpected.textContent(), originalExpectation, "Learner comparison never replaces the fixture oracle");
      if (outcome === "invalid") {
        assert.equal(await output.textContent(), "—", "Invalid JSON never executes or leaves stale output");
        assert.ok((await page.getByRole("region", { name: "Visited trace" }).textContent()).includes("No visits recorded"));
        assert.ok((await page.getByRole("region", { name: "Compiled instructions" }).textContent()).includes("No compiled program yet"));
      } else {
        assert.deepEqual(JSON.parse(await output.textContent()), test.expect.value);
        await checkLayout(page, width);
      }
      for (const target of [region, editor, compare, status, output]) {
        await checkReadable(target, width, `${program}: ${outcome} comparison`);
      }
      // No focus jumps after execution; reverse Tab returns to the editor.
      assert.equal(await compare.evaluate(el => el === document.activeElement), true);
      if (outcome === "mismatch") {
        await region.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `generated-artifacts/collections/${engine}-${width}-${program}-comparison.png`,
          fullPage: true,
        });
      }
      await tabTo(editor, true);
    }
    // The opt-in button precedes, rather than replaces, ordinary execution.
    for (const target of [compare, compile, execute]) await tabTo(target);
    const next = options.find(option => option.key === nextProgram);
    await selectWithKeyboard(selector, next.key, next.index);
    await assertReset();
    // Every ordinary stop is restored; neither removed comparison control
    // remains in the sequential focus path.
    for (const target of [source, inputs, toggle, compile, execute]) await tabTo(target);
    await page.keyboard.press("Enter");
    const nextTest = ordered.cases.find(test => test.program === nextProgram && !test.expect.error);
    assert.deepEqual(JSON.parse(await output.textContent()), nextTest.expect.value);
    assert.equal(await status.count(), 0, "Ordinary Execute does not compare");
    await checkLayout(page, width);
  }
}
