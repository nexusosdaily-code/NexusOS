# Locked collection and map package browser portability

## Run the isolated fixture

Use the browser builds matching the installed `playwright-core`:

```sh
node node_modules/playwright-core/cli.js install firefox webkit
npm run test:browser-locked-packages -- firefox
npm run test:browser-locked-packages -- webkit
```

On supported Linux hosts, provision Playwright's documented host dependencies
(or use `install --with-deps firefox webkit`). On Nix, use compatible library
closures as described below, not apt. Browser downloads belong in the ignored
Playwright cache, never Git.

The default invocation selects **Chromium only**. Explicit engine arguments
are necessary for these portability checks. A requested engine that cannot
launch exits nonzero with “unavailable ... Not a pass”; it is not skipped or
counted as passing. Run engines separately when diagnosing host availability
so a failed first launch does not hide the second engine's status.

## Pull-request CI

`.github/workflows/p2p-wave-vault.yml` runs the explicit Firefox and WebKit
commands above as separate steps in the existing `ubuntu-24.04` safeguards
job, after installing the matching Playwright engines with `--with-deps`.
Both steps run unless the job is cancelled, so a Firefox failure does not
hide WebKit's result. Missing engines or host libraries fail the job; there
is no skip, continue-on-error or host-validation override.

The same job also requires separate Chromium, Firefox and WebKit
`npm run test:browser-locked-service-workers -- <engine>` steps using those
installed engines. Each verifies native positive execution, unregister,
weakened-policy detection and the real package-runner block. All three run
unless cancelled, even after an earlier failure; failures remain fatal.

Each command requires the unchanged seven check groups, browser/Node SHA-256
parity for both manifests and every collection/map source, zero page errors,
and zero forbidden attempts or requests reaching the loopback sentinel.
The existing complete collection-editing browser matrix remains in place.
These fixtures require no application workflow, accounts or live services.

## Reporting regression controls (no native browsers)

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/test-browser-locked-packages.test.ts
```

These tests compile the unchanged runner with disposable Vite/engine stand-ins
and execute it in isolated child processes with a minimal environment. They
cover missing Firefox/WebKit executables, host-library launch failures, invalid
arguments, browser assertion failures, invalid map digests and missing check
groups. Failures must exit nonzero without a PASS for the affected engine;
launch failures must retain “unavailable ... Not a pass”.

Positive controls check that the default reports only Chromium and that explicit
engine arguments control the reported coverage. A prior Chromium PASS cannot
turn a later unavailable engine into a successful run. No shared browser cache
is deleted or modified, no native browser or application is launched, and the
runner's loopback sentinel must close for the child to exit naturally. Synthetic
PASS output from these controls is **not Firefox, WebKit or Chromium portability
evidence** and does not replace the native checks below.

## Recorded native results — 2026-10-30

The unchanged `scripts/test-browser-locked-packages.ts` runner built
`tests/browser/locked-packages/main.ts` into memory and passed with each explicit
engine argument:

| Requested engine | Build / version evidence | Result |
| --- | --- | --- |
| Firefox | Playwright revision 1555; connected browser 157.0 | PASS, all seven check groups |
| WebKit | Playwright revision 2370; driver reports 27.2; bundled native executable reports `WPE WebKit 2.55.0 (unknown)` | PASS, all seven check groups |
| Safari.app / physical iOS | Not available on this Linux host | UNAVAILABLE, not a pass |
| Chromium | Not rerun in this verification | No new verdict; earlier Chromium coverage is separate |

WebKit's `browser.version()` label is not a measurement of the native WPE
executable. The native version above came from
`minibrowser-wpe/bin/MiniBrowser --version` with the same host-library path.
This verifies the Linux WebKit engine, not Apple's Safari application.

Both successful runs printed the existing seven PASS groups:

1. Native Web Crypto lock creation and verification.
2. Map release: all eight programs, Unicode/prototype keys, missing/duplicate
   errors, bounds and immutability.
3. All collection result reasons, Unicode inputs and sanitized report.
4. All-case schema and package-membership planning before execution.
5. Full-package integrity and exact manifest-byte enforcement.
6. One immutable verified snapshot across native hashing awaits and repeated cases.
7. Explicit fail-closed errors for missing crypto/subtle, then native recovery.

The map suite executes `map.empty`, `map.copy`, `map.size`, `map.has`, `map.get`,
`map.set`, `map.delete` and `map.keyAt`. Exact ordered entries check replacement
and deletion without reordering. Keys include `__proto__`, composed `é` and
distinct decomposed `e\u0301`, with `Ψ🙂` values. Missing lookup, duplicate keys
and insertion into a full 20-entry map must produce errors. Copied results,
entry arrays and pairs are frozen, and changing the input does not change the
snapshot. Loader changes during real native digest awaits must not substitute
unverified sources.

The runner independently compares native browser SHA-256 against Node SHA-256
for **both manifests, all seven collection sources and all eight map sources**.
Its summary line mentions only the collection manifest and seven sources; the
map comparisons are also mandatory assertions before that PASS line.

Each run also required:

- zero uncaught page errors;
- zero forbidden HTTP, API, socket or external attempts;
- zero requests arriving at the loopback sentinel (no forwarded requests).

Only exact same-origin built assets are fulfilled from memory. Service workers
are blocked, unknown requests are aborted, and WebSockets are closed. Neither
the application workflow nor application configuration/environment files are
loaded. No collection assertions or source files were changed for this run.

## Nix host reproduction notes

These are local host adjustments, not application dependencies or shipped
runtime changes. Downloads used `.cache/ms-playwright/` in the workspace.

For Firefox, derive a library path from `ldd` on the compatible GTK closure:

```sh
GTK=/nix/store/08a6hlz448wb02rkp9g87mzyn6a0cp72-gtk+3-3.24.37
FF_LIBS=$(ldd "$GTK/lib/libgtk-3.so.0" |
  awk '/=> \/nix/{print $3}' | xargs -r -n1 dirname |
  sort -u | grep -v glibc | paste -sd:)
FF_LIBS="$FF_LIBS:$GTK/lib"
FF_LIBS="$FF_LIBS:/nix/store/bmi5znnqk4kg2grkrhk6py0irc8phf6l-gcc-14.2.1.20250322-lib/lib"
FF_LIBS="$FF_LIBS:/nix/store/4vpj5g0cprbybn6k29rzf1108az9a1ii-alsa-lib-1.2.9/lib"
LD_LIBRARY_PATH="$FF_LIBS" MOZ_DISABLE_CONTENT_SANDBOX=1 \
  npm run test:browser-locked-packages -- firefox
```

Firefox passed without bypassing Playwright's host dependency validation.
`MOZ_DISABLE_CONTENT_SANDBOX=1` accommodates this restricted host; it is not
evidence about the browser's production sandbox.

For WebKit, the compatible base was the `ldd` library directories of
`/nix/store/x7iwcilldibn6wwbv5d9spii49is3xgh-webkitgtk-2.50.4+abi=4.1/lib/libwebkit2gtk-4.1.so.0`,
again excluding glibc directories, plus these specific library directories:

```text
/nix/store/58mqxzavsx1csy5fqy1bmma1lfmpafnr-icu4c-74.2/lib
/nix/store/gg6b2sjcsndm4da2apq3na2cbxi059yx-libjpeg-turbo-3.0.4/lib
/nix/store/87vgdlx68mp7wzijaiikmr9716gix033-libavif-1.3.0/lib
/nix/store/7hkcrh4a0mjqz7wn8k73lqbp6036dx7r-flite-2.2-lib/lib
/nix/store/a7si3l1ghc8f24p8xkbikl4hglz4f4a2-libevent-2.1.12/lib
/nix/store/8y5ai2bi4s96nqb3bwphxnrlgwscir3c-libxml2-2.13.8/lib
/nix/store/7wfb0gvrjbiss5sk5i95z9b3wv87wkhb-sqlite-3.48.0/lib
/nix/store/fqw7pr6grz8ydav1kpwdj3hy8y9avv50-gst-plugins-bad-1.26.11/lib
```

The ignored downloaded `minibrowser-wpe/MiniBrowser` shell launcher was adjusted
to preserve the inherited path after its own bundled paths:

```sh
export LD_LIBRARY_PATH="${MYDIR}/lib:${MYDIR}/sys/lib${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"
```

With that combined path, `ldd` on the native MiniBrowser reported no missing
libraries or symbol-version errors, and native `--version` exited successfully.
The real fixture then passed using the engine-specific environment:

```sh
LD_LIBRARY_PATH="$WK_LIBS" PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 \
  npm run test:browser-locked-packages -- webkit
```

`WK_LIBS` denotes the base closure and additions listed above. The host-catalogue
override is local to this invocation, not set by the runner. It avoids generic
GTK/headful requirements after checking the actual headless dependency closure;
the override alone is never passing evidence. No engine executable, VM,
cryptography or assertion was patched. Do not combine the WebKit and Firefox
library paths or add every Nix library directory indiscriminately. Store paths
are specific to this host; recheck compatibility on another host.

## Native service-worker isolation — 2026-10-31

### Native prerequisite failure controls — 2026-10-31

`npm run test:browser-locked-service-workers-failures -- chromium` passed both
disposable native controls using Chromium 152.0.7977.64. The real runner was
copied with lifecycle-only observers and a replacement local worker asset;
no browser, service-worker API, HTTP server or timer stand-ins were used.

- The no-reply worker reached native `activated` state and confirmed receiving
  `fixture-ping` through a separate client message, without replying on the
  probe's MessagePort. The unchanged ten-second probe rejected; total child
  runtime including native startup/cleanup was approximately 12 seconds.
- The install-failure worker executed its install handler, reported the
  synthetic rejection and left no registrations. The positive prerequisite
  failed within the same probe deadline (approximately 11 seconds total).
- Both children exited 1 naturally. Neither emitted any engine PASS,
  independent blocking result or combined real-runner claim. Native context
  close and browser disconnect events occurred. Both servers emitted close,
  were no longer listening and refused subsequent connections. Only the two
  permitted fixture GETs arrived; forbidden and sentinel arrivals were empty.
- Disposable directories were removed. The unchanged positive Chromium
  service-worker suite and real package runner also passed separately.
  TypeScript checking passed. Firefox/WebKit failure controls were not run:
  their native binaries were not installed in this workspace. No evidence is
  claimed for those engines, Safari or physical devices.

The command accepts explicit engine names and fails rather than skipping when
an engine is missing. These tests use synthetic local assets only, without
starting the application or accessing participant profiles/data.

### Native successful execution and isolation

```sh
npm run test:browser-locked-service-workers -- chromium
npm run test:browser-locked-service-workers -- firefox
npm run test:browser-locked-service-workers -- webkit
```

These are explicitly browser-enabled checks, separate from the stand-in
regression suite. They use `service-workers.ts` and `service-worker.js` under
`tests/browser/locked-packages`. The ordinary package fixture now attempts
native registration before running the existing seven package check groups.
The real runner and controls now share the exact CSP through fixture-only
`policy.ts`; its value, context blocking, route guards, sentinel assertions and
package checks in `scripts/test-browser-locked-packages.ts` remain unchanged.

For each requested engine the new command requires, in order:

1. A fresh disposable context with service workers allowed, served only exact
   loopback HTML and worker assets. The worker must register, activate, answer
   a `MessageChannel` ping from its executed native handler, and unregister.
   The server must receive exactly the two expected GET requests.
2. A separate fresh allowed context running the **same blocking probe**. Its
   successful registration must make the probe reject with the specific
   escaped-policy diagnostic. This is a native failure-sensitivity control,
   not stand-in evidence. Its only arrivals must again be the exact two GETs.
3. A fresh **context-only** control with `serviceWorkers: "block"`, while only
   `worker-src` is relaxed to `'self'`. The real worker asset remains available
   through the native HTTP server, not rejected by asset interception. The
   blocked verdict must find no returned registration, enumerated registrations
   or controller. Only the HTML may reach the asset server.
4. A fresh **CSP-only** control with `serviceWorkers: "allow"` and the exact real
   CSP, including `worker-src 'none'`. This must reject registration, observe an
   enforced native `securitypolicyviolation` for `worker-src` and the exact
   worker URL, and find zero registrations/controller. Again, only the HTML
   may reach the asset server. A generic registration failure is not sufficient.
5. The real package runner in a separate process, with its actual blocked
   context, restrictive CSP, in-memory assets and zero-arrival sentinel.
   Registration must not return a registration; enumerated registrations must
   remain empty and the page must have no service-worker controller.
   All seven package groups, hash comparisons and quiet-network assertions
   must still pass. Only then is the final per-engine service-worker PASS
   printed, after cleanup.

No worker installs a fetch handler, caches anything, accesses application
storage, or contacts any other origin. Every control has a separate fresh
context, exact-asset loopback server, and independent HTTP/WebSocket sentinel
that must receive zero requests. Both blocking controls leave the native
worker asset available to avoid attributing interception to the chosen layer.
Contexts and servers are closed after each control, and the browser closes
before the real package runner starts. Positive native execution gates all
blocking evidence; errors in either independent protection are reported
separately. Cleanup errors and missing prerequisites are non-passing.
No app workflow, accounts, participant profiles, database, provider or funds
are used.

| Native engine | Version | Result |
| --- | --- | --- |
| Chromium | 152.0.7977.64, `/repl/tools/bin/chromium` | PASS: execution/reply/unregister, weakened-policy rejection, context-only block, CSP-only block with native violation, real-runner block, all seven package groups |
| Firefox | 157.0, Playwright revision 1555 | PASS: same checks |
| Linux WebKit | driver 27.2, revision 2370; native `WPE WebKit 2.55.0 (unknown)` | PASS: same checks |
| Safari.app / physical devices | Not available on this Linux host | No evidence, not a pass |

All three context-only and combined real-runner blocked runs reported
`blocked-without-registration` and zero registrations/controller. Each CSP-only
run rejected with `SecurityError`, emitted an enforced native `worker-src`
violation and left zero registrations/controller. Playwright can resolve `register()` with `undefined`
when blocking rather than rejecting the promise; rejection is therefore not
the sole accepted signal. The independent successful native controls prevent
an unusable worker/API from being mistaken for blocking evidence. A ten-second
probe deadline, unsupported API or insecure origin fails rather than passing.

An additional invocation with an empty disposable `PLAYWRIGHT_BROWSERS_PATH`
requested Firefox and WebKit together. It exited 1, reported each engine's
missing executable as “unavailable ... Not a pass”, printed no PASS and
continued to report the second unavailable engine. No shared browser cache was
removed. The existing 654 runner reporting tests passed separately; their
synthetic results are not counted in the native table.

Host setup followed the Nix reproduction notes above. Downloads were kept in
ignored `.cache/ms-playwright/`. Firefox used its GTK closure and
`MOZ_DISABLE_CONTENT_SANDBOX=1`. WebKit used its separate compatible closure
and the documented ignored-launcher library-path adjustment. Before its local
host-catalogue override, `ldd` on the native executable with bundled libraries
plus that closure reported no missing libraries/version errors, and native
`--version` succeeded. The actual worker and package runs then passed. Neither
engine code nor browser API was patched; the override alone is not evidence.

These checks prove the **combined real runner policy**, **context blocking
alone** and **CSP worker-src blocking alone** prevent registration in fresh
native contexts, after a successful worker execution control for each engine.
They do not cover pre-existing persisted workers or independently test asset
interception as a worker protection. They do not make claims about Safari,
production browser sandboxing, live participants or deployed application
isolation.

## Scope

### Native sentinel sensitivity extension

`npm run test:browser-locked-service-workers -- chromium` additionally passed
on 2026-10-31 with Chromium 152.0.7977.64: after ordinary native worker
execution, fresh HTTP and WebSocket controls each produced exactly one
independently counted local sentinel arrival, no page-route interception, and
the expected rejection from the common zero-arrival assertion. The real
package runner then passed all seven groups under its unchanged CSP.
Firefox and WebKit are still required by their existing CI steps; this
extension has no new local result for those engines. Earlier results above
do not count as evidence for the new sentinel controls.

Only the disposable sentinel fixture permits `connect-src` to the exact
loopback sentinel URL. Its worker replies after the native request settles,
not after a fixed sleep. Unsupported native worker WebSockets are explicitly
reported without a WebSocket pass; unavailable engines, missing HTTP
arrivals, unexpected accounting or probe failures remain fatal.

This is local package/VM portability verification only. It does **not** verify
live P2P delivery, storage, authentication, privacy, production sandboxing,
Safari.app, physical devices or any published application. No accounts,
credentials, database, financial providers or funds were used by the fixture.
