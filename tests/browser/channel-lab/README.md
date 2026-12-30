# WLS Channel Simulator keyboard and saved-scenario checks

Install the Firefox and WebKit builds matching the project's Playwright
version, with their native host dependencies, then run:

```sh
node node_modules/playwright-core/cli.js install firefox webkit
npm run test:browser-channel-lab
```

Both browsers are required by default. Pass `-- firefox` or `-- webkit` to
debug only one engine. On Nix hosts use the compatible browser-only library
closure in `scripts/browser-host-libraries.nix`; see the host prerequisites in
`scripts/test-browser-unicode-copy.md`. No application workflow is needed.

The loopback fixture bundles the real simulator, WLS runtime, and application
styles, without any account, app API, or backend access. At 320×700 CSS pixels
the test uses native keyboard input for navigation, editing, validation,
forward/backward trace steps, reset, and completion. It checks native form
labels, focus on entry and return, source highlighting, and narrow reflow.
It also saves a draft with two edited sources, four edited channel fields,
and a non-default program order through a native browser download. After
reloading without a warning, it verifies the draft is gone, opens the browser
file picker by keyboard, selects the same file from disk through Playwright,
and checks that all saved values return without running the scenario.

Reloads start with a keyboard activation of a fixture-only button that calls
the browser's `location.reload()`. The tests verify that an unchanged or
reverted draft reloads without prompting, that canceling the native prompt
keeps edits and the trace, and that continuing (in a fresh document) reloads
without restoring them. The fixture also checks that the draft and trace do
not write cookies, local or session storage, or IndexedDB.
Browsers control whether and how to show this prompt; it is not autosave and
cannot protect against every browser shutdown.

It also opens the file picker from the built-in view with the keyboard,
rejects an invalid file in place, and opens a corrected file without running it.
Network interception rejects non-fixture traffic and requires no attempts in
custom mode or while saving and opening files. An explicit built-in comparison
is intercepted as a control to prove an unintended request would have been counted.

The cancellation regression temporarily allows only the exact built-in comparison
GET to the isolated loopback server. A synthetic completed response first proves
that its JSON produces a visible mismatch. Two further responses send headers and
partial JSON, holding the browser's native body read. Opening the editor by
keyboard must cancel the request (both a browser request failure and server-side
connection closure are required). The server then attempts to finish the old
JSON, once while editing and once after returning to built-in scenarios. Draft
fields, focus and trace remain unchanged, and the built-in comparison stays idle
and usable with no automatic retry. This tests real transport cancellation, not
delivery through an already-aborted socket or an abort-ignoring fetch replacement.
All other API and cross-origin requests remain blocked.

This is Firefox and WebKit engine coverage, not a run in Safari.app or on a
physical iPhone.
