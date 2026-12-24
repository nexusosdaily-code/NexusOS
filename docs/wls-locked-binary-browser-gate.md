# Locked binary package release gate

Run from the repository root:

```sh
npm run test:browser-locked-binary
npm run test:browser-locked-binary-controls
```

Both are required steps in the existing **Disposable PostgreSQL and native
browser safeguards** CI job. These two scripts do not start PostgreSQL or the
application, import application startup, access accounts, or inherit credentials.
The main check bundles only the package fixture and its shared language modules.
The child environment is allowlisted; Nix configuration is retained solely for
host-library evaluation and is not passed to browsers.

The fixed manifest and reviewed source/manifest pins are in
`scripts/fixtures/wls-locked-binary-browser.ts`. Do not regenerate a failed lock
to make a release pass. The fixture executes `binary.sha256` through
`executeLockedCollectionPackageProgram`, not only a direct hash helper.
All eleven ordered input sizes (including offset views and 1,048,448 bytes),
six rejections, compiled instruction traces, unchanged caller input, and
known-answer recovery remain mandatory.

Chromium, Firefox and WebKit must each complete. The runner and the outer gate
independently compare digests against Node/OpenSSL SHA-256 and require the exact
engine/vector inventory. No engine argument or skip mode is supported. CI uses
Playwright's installed Chromium; Replit uses its native Chromium when present.
Downloaded engines on Nix use `scripts/browser-host-libraries.nix` with realised
path checks and isolated software-renderer controls. Only Playwright's
distribution-cache preflight is bypassed on Nix; actual native page execution,
lock verification, digest checks and isolation assertions are never bypassed.

The fixture permits only its two loopback page/script URLs, blocks service
workers, and denies connections/workers in CSP. This is isolated Linux browser
evidence, not physical Safari/iOS or mobile-device evidence.

## Failure evidence

`generated-artifacts/wls-locked-binary/browser.json` is overwritten with RUNNING
before every launch. Only successful process exit, all-engine completion and
independent report validation permit PASS. Missing engines, failed assertions,
timeouts, malformed/missing reports and cleanup errors fail the gate.

The native controls run the unchanged gate in disposable directories under
`generated-artifacts/`. One changes the actual fixed source hash to zeroes and
requires the native fixture to reject pinned equality. The other points browser
discovery at an empty cache and requires an actual engine-launch failure.
Both seed stale PASS reports and require them to become FAIL. Controls never
modify installed engines or the working fixture, and cannot count an arbitrary
timeout or unrelated startup error as successful rejection evidence.

`controls.json` records these expected failures as successful sensitivity checks;
it does not turn either failing browser run into a passing audit report.
CI uploads both reports even after failure. No push, merge, publication,
production database, payment startup, accounts or credentials are involved.

## Integration verification

The task fork initially predated the separately merged locked binary dependency.
Its direct gate run correctly failed with `Unsupported package execution
profile.` Initial verification in an ignored disposable copy with that
prerequisite passed Chromium, Firefox, WebKit and both native failure controls.
After syncing with the main project, the combined workspace also passed the
full Chromium/Firefox/WebKit gate and both native failure controls. The focused
gate and locked binary package unit suites passed 38 tests, and the repository
TypeScript check passed. No application workflow or payment startup was needed.

## Post-merge lifecycle and environment verification

The combined workspace at `a07a35f1` passed:

- **37 tests across four files**: lifecycle, environment isolation, gate/report
  validation and GitHub safeguards.
- The repository TypeScript check.
- `npm run test:browser-locked-binary`: actual Chromium, Firefox and WebKit,
  including all pinned-package vectors and rejection checks.
- `npm run test:browser-locked-binary-controls`: both native corrupt-lock and
  missing-engine controls. Each rejected run exited nonzero and replaced its
  seeded stale PASS with FAIL.

Lifecycle regressions execute the unchanged production parent and report verifier
with disposable native Node audit stand-ins. A valid passing control succeeds;
a hanging, SIGTERM-terminated or SIGKILL-terminated audit cannot retain a previous
PASS. The tests also require the tracked processes to be gone. These stand-ins
test process/report handling, not native browser execution; the separate native
commands above provide browser coverage.

Environment regressions use synthetic canaries and inspect the actual launch
options without reading application secrets. The host evaluator receives only
its allowlisted host settings. Browser launch environments exclude application
credentials, Nix evaluator configuration and caller-supplied injection variables.
The real browser gate also passes with this filtering in place.

This was focused verification of the newly merged safeguards, not another full
`test:all` or release-build run. It did not change application behaviour or enable
any payment, private-file or live-transfer capability.

## Subsequent full validation sequence

At `e64b561628b83ba9d3bc95dcc2ae01366f8d7824`, the configured `test:all`
workflow completed with 308 files / 12,468 passing tests and all 13 chained
guards. Five conditional files / 58 tests were skipped. The fresh release build
exited zero with 294 files / 12,131 passing tests, four conditional files /
53 tests skipped, and all compilation/budget/navigation/startup guards passing.

The locked-binary native gate and both native failure controls passed again.
The wider native checks also passed, including maximum-size streaming and
independent cancellation, all 106 ordinary/locked-worker APIs in three engines,
Wave Vault, 233 P2P/wallet fixture tests and 48 live-video fixture tests.
Collection keyboard/catalogue oracles and asynchronous media polling were
corrected during verification; their native reruns and TypeScript passed.
Application source was unchanged after the full regression/release run.

See `docs/wls-hashing-completion-review-20261103.md` for exact evidence boundaries,
conditional skips and the queued change excluded from this checked snapshot.
