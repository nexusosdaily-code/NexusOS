# Local field-test disclosure browser check

Run `npm run test:browser-live-device-disclosure`. This requires Chromium
(`/repl/tools/bin/chromium` is used when available, otherwise Playwright's
installed Chromium). Missing engines fail; they are never counted as passing.
Optional engines: `npm run test:browser-live-device-disclosure -- firefox webkit`.
Install matching Playwright browsers and compatible host libraries beforehand;
the runner never installs packages or downloads browsers.

The check builds the real `LiveDeviceTestDisclosure` and application stylesheet
in memory, with explicit Tailwind source scanning. It does not load the app shell,
application Vite config, `.env`, workers, accounts, evidence stores or databases.
Only the approved public disclosure data is imported.

Each fresh context blocks service workers and WebSockets and fulfills only exact
allowlisted, same-origin built assets from memory. All other requests are aborted
and fail the zero-attempt assertion. Even the local asset server must receive
zero requests during tests. No route is forwarded or fetched.

Before the readability matrix, each selected engine runs disposable fault
contexts through those same guards and the same ordinary zero-attempt assertion.
A minimal in-memory HTML entry point mounts no component or application code.
Native fetch attempts target a same-origin API, a second loopback origin, and
a disallowed POST to an otherwise allowlisted asset. Native WebSocket attempts
target both origins. Each case must reject (or close before opening), record
the exact target once, and fail the ordinary zero-attempt verdict.

Both HTTP servers bind only to `127.0.0.1` on ephemeral ports; HTTP and upgrade
sentinels must see zero arrivals. This detects guards that record but forward
requests or connect sockets, even when a failed handshake still closes a socket.
Only Chromium's disposable fault contexts receive local-network permission so
the browser's own loopback policy cannot mask a forwarding regression. Ordinary
component contexts retain their stricter permissions and zero-attempt requirement.
No Internet targets, application workers, accounts or databases are involved.

Before the readability matrix, ten separate disposable status-mutation contexts per engine
exercise the **same literal PASS assertion** used by the ordinary checks:

- Clear or replace one card's status with `OK · live video and audio`, separately
  for each of the four card positions. The other three literal PASS labels must
  remain intact, along with every setup, network and evidence paragraph.
- Build two in-memory variants of the shared copy (empty label and `OK` label).
  The real component renders those values on all four cards, and copy-equality
  checks still pass. The independent literal-status assertion must still reject.

Every mutation must fail specifically with the literal-status assertion's
expected/actual counts (three or zero versus four), not an unrelated exception.
Real section/card background colors remain present and unchanged, so colors or
the other three cards cannot substitute for the missing written status. These
are text-content faults, not clipping or spacing mutations. Production files
are never written. All contexts retain the same in-memory asset guards, blocked
service workers/sockets, zero forbidden attempts and zero server arrivals.

The ordinary readability matrix runs 19 fresh contexts per requested engine:

- At 320, 360 and 402 CSS pixels, separate 100% and 200% **text-only**
  scenarios scale actual fonts and line heights without changing layout spacing.
- At the same widths, separate 100% and 200% **root-font** scenarios set
  the root to 16px and 32px. Real rem text, padding, margins and grid gaps scale
  together; the five fixed-pixel labels remain 10px, explicitly measured rather
  than claimed to enlarge. No per-element font or layout overrides are applied.
- Desktop **zoom-equivalent reflow** uses 640px (1280 / 200%) and 320px
  (1280 / 400%) CSS viewports, each at both 16px and 32px root sizes. The
  640px cases also exercise the real two-column breakpoint. This models reduced
  available CSS width; it does not automate browser chrome zoom, change device
  pixel ratio, or claim native text-zoom or OS accessibility coverage.
- At 320, 360 and 402 CSS pixels, independent **user text-spacing** scenarios
  apply 1.5 line height, 2em paragraph bottom spacing, .12em letter spacing and
  .16em word spacing through a fixture-only user stylesheet override. Fonts,
  root size, padding and grid gaps stay at their real baseline sizes. These are
  separate from both text-only enlargement and root-font scaling.

Chromium additionally repeats all 19 scenarios with `forcedColors: "active"`
in each of the light and dark color schemes (57 component contexts total).
The runner asserts the actual forced-colors and color-scheme media states.
It resolves `CanvasText` and `Canvas` in the browser and verifies that all
21 text blocks use the contrasting system foreground and effective background,
including full opacity and automatic forced-color adjustment.
Transparent backgrounds are resolved through ancestors regardless of their RGB
channels. Chromium exposes pre-forcing `-webkit-text-fill-color` in computed
styles, so that property is not treated as evidence of the painted system color.
No component styles are replaced to obtain these results.

Before the ordinary matrix, Chromium also runs four disposable color-mutation
contexts: two independent faults in each emulated light/dark palette. Each loads
the same real component and CSS through the unchanged exact in-memory allowlist.
The ordinary forced-colors verdict must pass before mutation, reject the specific
fault, and pass again after the injected style is removed:

- `forced-color-adjust: none` on one text block, retaining contrasting
  `CanvasText`/`Canvas` colors so a color mismatch cannot mask an opt-out.
- Identical `Canvas` foreground/background on one text block, retaining automatic
  adjustment so the opt-out assertion cannot mask indistinguishable colors.

Computed values must prove the intended fault actually took effect, the other
20 blocks and resolved system palette stayed unchanged, and removal restored the
baseline exactly. No source files or built assets are modified. Each context
retains API/socket blocking, zero forbidden attempts, zero HTTP/upgrade sentinel
arrivals, and no unrelated browser errors. These mutations test only the shared
color verdict, not clipping or Wave Vault navigation. They add four disposable
contexts to the 57 ordinary Chromium contexts; they do not establish native OS
high-contrast coverage.

Every scenario verifies:

- All four setups, four literal `PASS · live video and audio` text labels
  (status must not depend on background color), network and evidence description,
  plus the full summary, limitations, historical note and privacy text.
- Computed font sizes for all 21 text blocks, including fixed-pixel labels.
- Actual root size and computed padding, margins and row/column gaps, proving
  root enlargement is distinct from text-only enlargement.
- In text-spacing scenarios, computed line height, letter spacing and word
  spacing on every disclosure descendant (including nested date text), and
  computed 2em bottom spacing on all 12 paragraphs.
- Every text fragment fits its block and clipping ancestors; every line can be
  scrolled into view, including paragraphs taller than a screen.
- The configured and actual layout viewport equal the requested CSS width;
  page width fits that width, not a potentially auto-expanded mobile viewport.
- No browser errors or forbidden network attempts.

Screenshots are saved under ignored `generated-artifacts/live-device-disclosure/`.
For a manual local-only visual check, run the command with `--serve` (port 5175,
loopback only). That mode serves only the same in-memory asset allowlist but does
not run the browser assertions or install the automation's network interception.

Chromium mobile emulation is not evidence of physical Android/iOS operation.
Optional WebKit is not Safari.app. These checks concern disclosure readability,
not media delivery or independent certification of the reported field results.
Chromium forced-colors emulation is not a physical-device test or verification
of native OS high-contrast settings, palettes or assistive technology. This
disclosure-only fixture does not exercise Wave Vault navigation.
