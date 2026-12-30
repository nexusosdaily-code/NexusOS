# Local-only native collection browser regression

For the separate 0.16.0 collision-safe renaming UI/native-worker matrix, see
[`test-browser-collection-renaming.md`](test-browser-collection-renaming.md).
That runner also executes the complete 0.40.0 surface in native module workers;
`npm run test:browser-complete-collections` selects its dedicated all-106-API
mode with the existing isolation/lifecycle controls. The UI suite below is not
used as a substitute for that worker evidence.

```sh
# Install the versions matching the existing playwright-core dependency:
node node_modules/playwright-core/cli.js install chromium firefox webkit
npm run test:browser-collections

# Explicit, partial matrices for troubleshooting (not an all-engine pass):
npm run test:browser-collections -- chromium
npm run test:browser-collections -- firefox webkit
```

The default requires **all three** engines. Missing engines/host libraries,
unknown engine names and assertion failures exit nonzero, never silently skip.
Chromium uses `/repl/tools/bin/chromium` when present, otherwise the matching
Playwright download. Each PASS line identifies the actual engine version and
viewport. Screenshots go to ignored `generated-artifacts/collections/`.

No application workflow, login, credentials, database, funds, or external services
are needed. The runner builds the real `LearnPage` (including its real profile
selector and `CollectionWorkspace`) into memory with fixture-local Vite config.
It does not mount `App` or replace authentication. The stylesheet scans both
real component files; the fixture does not fix or override their layout.

## Native scenarios

Each selected engine runs independently at **320×844 and 390×844**:

At each width it also runs two separate **desktop** grouped-example scenarios:

- **200% root font** (16px → 32px): real rem-based text, padding and gaps
  scale together. Fixed-pixel workspace labels/results intentionally stay 12px.
  The fixture verifies the root size and doubled real profile-header padding.
- **200% text-only sizing**: the fixture snapshots computed fonts and line
  heights before applying per-element doubled values, including fixed-pixel
  labels, expectations, errors and returned JSON (12px → 24px).
  The root stays 16px and real profile-header padding stays unchanged.
  It refreshes these overrides after React mounts new result/error nodes.
  No workspace widths, overflow or wrapping rules are overridden.

Both enlarged scenarios run every conditional and ordered Map/Set fixture,
including invalid operands, recovery and the separate offline Set suite.
Native keyboard navigation must reach the grouped selector and then each
editor/Compile/Execute control. Expectations, errors and returned JSON must fit
their containers, use wrapped JSON, and have individually reachable rendered
text lines with no horizontal page overflow or expanded layout viewport.
The fixture-owned clipboard donor is width-constrained so its native `cols`
width does not create unrelated overflow when the font grows.

These reduced CSS viewports model **desktop zoom-equivalent reflow**, with
synthetic root/text-only sizing, not automated native browser zoom, native
text-only zoom, Safari.app or physical-device evidence. Device pixel ratio is
not used to simulate zoom. Default-size mobile/touch checks below are preserved.

Default-size scenarios:

- Tab reaches the real profile selector and collection example selector. Native
  Home/ArrowDown/Enter/Escape gestures choose the collection profile and all four
  examples. Compile produces instructions without executing; Execute returns the
  exact add/remove/count/at results.
- A visible fixture-only donor textarea seeds the **native clipboard** through
  the keyboard Copy shortcut. The keyboard Paste shortcut replaces each real
  editor with valid source/JSON padded to exactly **8192/16384 UTF-16 code units**.
  The accepted value is checked in full. Pasting one code unit over each limit
  must truncate to the exact limit; a further insertion into a full editor must
  be rejected. Counters and cleared stale output are checked, and the accepted
  maximum-length source and JSON still execute successfully.
- There is **no clipboard API stub, synthetic paste event, editor value setter,
  or injected change handler**. Only the donor is seeded with Playwright fill.
  Tests require a working native headless clipboard; a host clipboard failure is
  not reported as application success.
- Compiled headers/rows and repeated visited instructions remain readable at
  narrow widths. Unvisited tail instructions exist only in the compiled table.
  Computed font size, actual horizontal scrolling to the final columns, and
  document width against the requested CSS viewport detect clipping or a
  silently expanded mobile layout viewport.
- Invalid JSON, forbidden source instruction and an infinite loop fail closed.
  Edits clear the error and stale compiled/output/trace state; valid programs
  recover. Switching away from the profile and back resets source, inputs,
  example, errors, compiled instructions, output and visits after both failed
  and successful execution.
- The Map selector preserves its original ten native options and all original
  Set fixture options, followed by the conditional Map and ordered Map/Set
  groups. Every option in the latter two groups is selected using native
  Home/ArrowDown/Enter/Escape gestures, including duplicate-program fixture
  cases near the end of the longer menu. Tab reaches source, inputs, the
  comparison checkbox, Compile and Execute in order; Enter runs the program.
- Expanded examples use the shipped 0.8/0.9 fixture JSON as the result oracle:
  displayed inputs, expected JSON (including empty payloads and insertion
  order), fixture provenance and execution results must agree. Expected failures
  show an actionable error, no stale returned value or compiled program, and
  clear on the next selection. The valid example after the final failure
  recovers without changing profiles.
- Expectations, errors, returned JSON and the closed selector are measured at
  both phone widths: readable computed fonts, visible horizontal bounds,
  wrapping JSON, no clipped expectation/error text and no document overflow or
  expanded layout viewport. These checks measure the real closed HTML select;
  they do not inspect the operating system's native popup rendering.
- Editor execution leaves the separate offline Set suite unrun. Keyboard
  activation of that suite then passes all original Set fixture cases without
  replacing the selected expanded example's source, inputs or expectation, or
  executing the current editor.
- On grouped `map.take` and `set.take` examples, Tab reaches the comparison
  checkbox and Space opts in without moving focus. Tab then reaches the newly
  revealed expected-JSON editor and Execute and compare button. Native keyboard
  text insertion and Enter produce match, mismatch, invalid-JSON and recovered
  match feedback, without changing the bundled fixture expectation. Shift+Tab
  returns to the editor; editing clears stale feedback. Invalid JSON leaves no
  returned value, compiled program or visited trace. At both widths the editor,
  button and each status are readable without clipping or page overflow.
  Selecting another grouped Map/Set example clears comparison state, removes
  its controls, and restores Tab through source, inputs, checkbox, Compile and
  Execute. Re-enabling comparison starts with an empty expected editor.
  Additional `*-comparison.png` screenshots retain the visible opt-in state.

All actions use real Linux browser engines. Chromium/WebKit use narrow
mobile/touch emulation. Playwright does not support Firefox `isMobile`, so that
case is a touch-enabled desktop engine at the same narrow viewport.
These results do **not** verify Safari.app, physical iOS/Android devices, native
mobile selection handles, on-screen keyboards, or IME composition.

## Map/Set 0.8.0 and 0.9.0 examples

At both widths in every requested engine, native keyboard selection loads all
21 exposed cases from `wls-map-set-v0-8-smoke.json` and
`wls-map-set-v0-9-smoke.json` for `map.getOrDefault`, `map.setIfAbsent`,
`map.replaceIfPresent`, `map.take`, `map.drop`, `set.take` and `set.drop`.
The runner compares each editor source byte-for-byte with the canonical
`shared/wls-library/{map,set}/*.wls` file read independently in Node, verifies
fixture inputs and displayed expectations, then compiles without executing and
executes through the real UI. Exact results cover conditional branches,
prototype-like keys, insertion order, Set payload canonicalization, negative and
oversize counts, and empty collections. Expected-error examples must clear
output, compilation and visits.

For each of the four take/drop operations, editing the JSON count to a boolean,
string, fraction, unsafe integer, null or missing field must fail. Editing back
to the original valid count must clear the error and recover the exact expected
result without replacing the source or changing profiles. Selection and edits
must not retain stale output, instructions or traces. These checks use the same
strict zero-request and browser-error assertions as the original scenarios.

## Isolation

The temporary HTTP server binds only to loopback on a random port. Context-wide
HTTP interception fulfills **only exact built asset paths**, same origin and
GET/HEAD, directly from memory. Everything else, including `/api`, external
origins and unexpected same-origin paths/methods, is recorded and aborted.
There is no request forwarding and no redirect following. WebSockets are
recorded and closed; service workers are blocked. Popups inherit the same
context interception. Every scenario requires zero forbidden attempts, zero
browser runtime errors and zero requests arriving at even the asset server.
No auth bypass or application endpoint is introduced.

For manual inspection only:

```sh
npm run test:browser-collections -- --serve
```

This serves the same in-memory frontend on port 5173. Select the native collection
profile normally. Manual mode is not the intercepted automated regression and
does not print PASS results.

## Linux/Nix host setup

### Pull-request CI

`.github/workflows/p2p-wave-vault.yml` runs the default, complete matrix in its
Ubuntu 24.04 safeguards job on every pull request and manual dispatch. After
`npm ci`, the job installs the locked `playwright-core` engines and system
libraries with:

```sh
node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit
```

It then runs `npm run test:browser-collections` without partial engine arguments
or host-validation overrides. Missing engines, missing libraries and failed
assertions fail the job. A viewport failure attempts a bounded screenshot before
closing the context, named `<engine>-<width>-<default|root|text>-failure.png`. Capture errors are
reported without replacing the original test failure. On failure, screenshots
under `generated-artifacts/collections/` are uploaded as
`collection-browser-screenshots` for seven days; an early setup failure before
a page launches may leave no screenshots. The existing
required safeguards check name is unchanged. This does not start the application
or use accounts, production data or funds.

### Local hosts

Use the existing browser host setup guidance in
[`test-browser-unicode-copy.md`](test-browser-unicode-copy.md#host-prerequisites).
Browser downloads stay in the ignored Playwright cache, not Git. On supported
Linux hosts provide Playwright's documented system dependencies. On Nix use
compatible library closures, not every library directory in the store.

In this workspace, Chromium 152.0.7977.64, Firefox 157.0 and WebKit 27.2 passed
both viewport scenarios. Firefox needed compatible GTK/C++/ALSA library search
paths and `MOZ_DISABLE_CONTENT_SANDBOX=1` for the restricted host. WebKit needed
compatible WPE/GStreamer, ICU 74 and JPEG 8 libraries, and its cached MiniBrowser
launcher needed to preserve inherited `LD_LIBRARY_PATH`. These are host-only
adjustments, not shipped application changes.

On this Nix host use **separate invocations with engine-specific library paths**.
Combining the WPE library closure into Firefox's environment can crash Firefox
even though each engine passes with its own compatible closure. The standard
Linux default command still requires the complete three-engine matrix; separate
focused runs must retain all three results to establish equivalent coverage.

WebKit's headless executable dependencies were checked with `ldd` before running
with `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`: the generic host catalogue
check also required unused GTK/headful libraries. This override is **not** set by
the runner. A successful real WebKit run is required; suppressing a dependency
check by itself provides no coverage.
