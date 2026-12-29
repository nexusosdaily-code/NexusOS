# Isolated explorer engine checks

```sh
npm run test:browser-explorer
npm run test:browser-explorer -- firefox webkit
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/test-browser-explorer.test.ts
```

The default requires Chromium, Firefox and WebKit, in that order. Explicit names
select only those engines, in the supplied order. Unknown names, duplicate names,
missing executables, missing host libraries and failed assertions exit nonzero.
Every requested engine is attempted; an earlier failure cannot silently skip the
rest or produce a complete-matrix PASS. The CLI regression tests use an empty
disposable browser cache, no credentials and bounded process-group cleanup.

The runner builds the actual explorer and public-contract pages, actual Wouter,
React Query and application CSS into memory. Only the fixture auth provider and
synthetic read-only local HTTP responses replace application dependencies. It
does not start the application server, use real accounts, touch financial
databases or call providers. No application authentication bypass is installed.
The fixture can be viewed separately with `--serve` on port 5175; that mode is
not a test run and cannot be combined with engine names.

Each engine checks:

- Deep links, search (including invalid and private-address searches), selected
  block/receipt/execution/contract details, previous/next neighbors and block zero.
- Version labels, pagination, browser back/forward and reload.
- Missing, malformed, invalid, unavailable, reconciliation-required and empty
  evidence without retaining misleading successful evidence.
- Exact integer units beyond JavaScript's safe-number range, tiny WNUSD issuance,
  exact owned-ID lookup and the latest-50 reset.
- A successful private owner read followed by an **actually held** expected-owner
  conflict: cached results must disappear while the HTTP response is pending,
  before its 409 rejection. The same check covers private contract state.
- Frontend owner changes, including another held read after a prior success,
  late old-owner replies, sign-out with a read pending, signed-out history
  navigation and reload without private requests or restored private evidence.
- Public detail, private receipt and private contract layouts at 320/390/1280
  CSS pixels, and the clipboard-unavailable notice at 320 pixels.

## Native clipboard boundaries

Chromium grants native clipboard permissions and compares exact API read-back
bytes. Firefox and WebKit perform a native user-gesture write and keyboard paste
into a clearly labelled fixture-only input, comparing the full identifier, not
just nonempty output. No Clipboard API, permissions or browser input method is
stubbed. If a native write is refused, the test instead requires the application's
explicit manual-copy notice and records **unavailable**, not clipboard success.
A supported write followed by wrong paste bytes fails the check.

An independent context exercises native API unavailability on a non-secure
synthetic `.test` origin. All its requests are intercepted and transported only
to the existing runner-owned loopback HTTP server; no DNS resolution or socket
to that hostname is allowed. The context must report `isSecureContext === false`
and no Clipboard API, and the actual copy button must show the manual-copy
notice. This is unavailable-API evidence, **not** a claim that Firefox or WebKit
supports Chromium's clipboard permission grants or permission policy.

HTTP guards permit only the fixture origin; sockets are blocked, unexpected
server routes/methods fail, service workers are blocked and page errors fail.
The original restrictive CSP and five-second action/assertion deadlines remain.

## Host setup and results

Use the locked Playwright browser installer when engines are absent:
`node node_modules/playwright-core/cli.js install firefox webkit`.
Browser downloads and generated evidence belong in ignored caches/output, not Git.
On Nix, use the package-management guidance and the existing pinned
`scripts/browser-host-libraries.nix` closure. Preserve `NIX_CONFIG`/`NIX_PATH` for
host evaluation and check that outputs exist. See also
`.agents/memory/native-browser-host-libraries.md`.

Pass compatible library/TLS/software-renderer variables only to downloaded
Firefox/WebKit children. The runner deliberately excludes these overrides from
the Nix-packaged Chromium child, and never forwards application secrets or
the host evaluator's Nix configuration to any browser. A host catalogue-check
exception is justified only after independent dependency checks and an actual
successful engine run; it is not a missing-engine fallback.

`generated-artifacts/explorer/results.json` records ordered requested engines,
per-engine verdicts, Playwright-reported versions, clipboard outcomes and failures.
An aggregate PASS is printed only when every requested engine passes. WebKit's
reported version is a driver label, not independently measured Safari.app.
These are native **Linux engine** tests at CSS viewport sizes, not physical
Safari/iPhone, operating-system clipboard UI or hardware-device verification.

### Verified results for this change

The complete default matrix passed with no forbidden requests or page errors.
Every engine completed the same 81 synthetic GET requests.

| Engine | Playwright-reported version | Native clipboard result | Full flow |
| --- | --- | --- | --- |
| Chromium | 155.0.8059.79 | Exact API write/read | Passed |
| Firefox | 157.0 | Exact user-gesture write / keyboard paste | Passed |
| Linux WebKit | 27.2 (driver label) | Exact user-gesture write / keyboard paste | Passed |

All three also passed the separate native-unavailable/manual-copy notice check.
The focused component suite passed 14 tests; the CLI rejection suite passed
nine tests, including both missing engines and preservation of request order.
The 390px fixture rendering was also visually inspected. No real-account,
financial-database, provider, published-app or physical-device test was run.
