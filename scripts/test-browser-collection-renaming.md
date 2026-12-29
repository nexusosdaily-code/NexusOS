# Collision-safe renaming in native browser workers

## Complete 0.40.0 Map/Set worker coverage

The normal runner now also checks all **106 APIs**, using the same emitted
module worker, document/worker CSP, exact in-memory asset guards, network/import
sensitivity controls, process-owned lifecycle/watchdog controls and cleanup.
The existing renaming UI/worker pairs are still required in a normal run.

```sh
# Full 106-API worker matrix, without repeating the renaming UI cases:
npm run test:browser-complete-collections
# Explicit partial matrix; not an all-engine PASS:
npm run test:browser-complete-collections -- firefox
```

The dedicated command defaults to Chromium, Firefox and WebKit, and fails if
any requested engine is missing. It does not disable the original isolation,
lifecycle, load-failure or teardown checks. Partial/fault modes cannot be mixed.

`collection-complete-cases.mjs` reconstructs the expected surface from the
retained 0.30.0 consumer plus 20 literal later additions, independently of the
current catalogue. All 254 retained successful/error smoke cases for those APIs
use their authored expectations. A separate literal boundary table covers every
API with 20-entry collections and 256-code-unit keys/payloads (unused maximum
registers for the two nullary constructors), plus empty inputs and malformed
required arguments **before empty/no-op returns**. Tests include malformed
containers/pairs, duplicate keys, 21-entry input and output overflow, oversized
stored/query strings, absent/wrongly typed required registers, and invalid
integer operands where applicable. A final valid smoke input recovers in the
same worker after each API's malformed cases.

Each API runs in its own actually loaded, emitted same-origin worker. Within
that worker, every case executes through both public ordinary and source-locked
consumer entry points declaring the complete exact 0.40.0 surface. The expected
lock is calculated independently in Node with SHA-256 over manifest/disk source
bytes; it is verified by native worker WebCrypto, never regenerated on failure.
The runner requires exact values or explicit errors, ordinary/locked outcome
and full instruction-trace equality, worker-side deep-frozen immutable inputs,
fresh frozen results, canonical source bytes, RETURN and the unchanged VM
limits. Corrupting commitment 0, 53 or 105 must also reject in a native worker.
Every created worker must terminate with no remaining deadline.

This is **2,008 cases / 4,016 executions per engine**: 254 retained cases,
106 maximum, 106 empty, 1,436 malformed/overflow and 106 recovery cases.
Nullary constructors cannot have missing-required-argument cases; maximum
input validation there is tested with a supplied unused collection register.
The Node oracle-construction test is not counted as native evidence.

See `docs/wavelengthscript-dependency-audit-2026-11-02.md` for exact native
versions, host setup and limitations. This is fixture-owned first-level worker
evidence, not production-worker, physical-device or independent certification.

```sh
# Browser prerequisites must match the installed playwright-core version:
node node_modules/playwright-core/cli.js install chromium firefox webkit
npm run test:browser-collection-renaming
# Full explicitly requested matrix (all engines must be installed):
npm run test:browser-collection-renaming -- chromium firefox webkit

# Explicit partial matrices (never an all-engine pass by themselves):
npm run test:browser-collection-renaming -- chromium
npm run test:browser-collection-renaming -- firefox webkit

# Only the native worker startup/timeout/structured-clone negative controls:
npm run test:browser-collection-renaming -- --lifecycle-controls-only chromium firefox webkit

# Only the separate native child-script redirect controls:
npm run test:browser-collection-renaming -- --redirect-controls-only chromium

# Disposable fault subprocesses intentionally exit 1 (never isolation success):
npm run test:browser-collection-renaming -- --nested-lifecycle-fault=load-failure chromium
npm run test:browser-collection-renaming -- --nested-lifecycle-fault=no-reply chromium
npm run test:browser-collection-renaming -- --nested-lifecycle-fault=page-clone-failure chromium
npm run test:browser-collection-renaming -- --nested-lifecycle-fault=child-clone-failure chromium

# Optional isolated visual fixture, loopback port 5174:
npm run test:browser-collection-renaming -- --serve
```

The default requires Chromium, Firefox **and** WebKit. Unknown names, duplicate
names, unavailable engines, assertion failures, worker load errors and timeouts
exit nonzero. An engine PASS is emitted only after its assertions and context/
browser teardown; the requested-matrix PASS is emitted only after every selected
engine succeeds. An intentional aborted worker load must reject, not fall back
to main-thread execution.

## Nested-worker lifecycle failures are not isolation evidence

Before any network controls or ordinary cases, each requested engine runs four
faults in separate subprocesses, with fresh native parent/child workers, browser
contexts and loopback hosts. A same-origin child script returns an actual HTTP
404 for the load-failure case (through both the route guard and native asset
host). In the no-reply case the real emitted child acknowledges startup but
deliberately never answers the request. No fetch/socket function is replaced.
The parent's 8-second timeout must reject before the page's independent
10-second safety timeout; the latter is not accepted as child-timeout evidence.

The two copy-failure controls pass an actual function to native `postMessage`,
without replacing Worker, postMessage or structuredClone. The page creates its
uncopyable input locally; the child-boundary input is created inside the parent
only after a real child acknowledges startup. Both must reject with native
`DataCloneError`, clear their deadlines and terminate synchronously in the send
catch, not wait for a message, error event or safety deadline. Cleanup is
idempotent. The page-boundary case may cancel the parent asset request before
it starts and must never create a child. Every created worker and deadline is
accounted for before rejection, then native context/worker and loopback
teardown are checked. Chromium can retain a terminated parent's protocol target
until context shutdown. Close listeners are therefore armed on every remaining
observed worker **before** closing the context. All native close notifications,
context removal, a closed page and an empty worker list must be observed within
the unchanged **three-second** teardown deadline. This proves cleanup at the
context boundary, not independent native worker death before context closure;
it does not replace the synchronous send-catch cleanup assertion. No network
probe ran in these controls.

The page promise must explicitly reject with the matching child load error,
child timeout or copy error. A resolved object, including `{outcome: "rejected"}`, fails.
The controls require termination of every created worker, disappearance of the
native parent, exact parent/child script-load order where both start, no uncaught page errors,
no unexpected host traffic and no sentinel arrivals. Context, socket-tracked
asset host, sentinel, browser and outer fixture host teardown must finish.
Even after verifying the expected rejection the fault subprocess deliberately
throws and must exit **1**, without a `CONTROL` or `PASS` success line.
Missing engines, setup failures, wrong rejections, process kills and incomplete
cleanup cannot satisfy the enclosing control. A bounded process-group deadline
also kills browser descendants if the disposable run hangs.

`LIFECYCLE CHECK` / `LIFECYCLE MATRIX` messages only confirm fail-closed
lifecycle behavior. They are not native CSP connection-policy rejection,
network-attempt evidence, or an ordinary zero-attempt isolation verdict.
`--lifecycle-controls-only` runs just these subprocess checks; it does not
claim the UI/VM or network-isolation matrix passed. The normal command still
runs those separate checks, unchanged, after the lifecycle controls.

## Forced-watchdog negative controls (Linux)

```sh
npx vitest run scripts/collection-renaming-watchdog.test.ts
```

These two bounded disposable tests use real Chromium and `/proc` observation;
an unavailable browser is a failure, not a skip. They do not run the app, use
accounts, or contact external services. One case leaves the page/parent
transport pending after the native child acknowledges startup. The other
reaches the expected native child-timeout rejection, then deliberately stalls
before context, browser or host cleanup. Only an explicit IPC fault subprocess
can request these hangs or the shortened 1.5-second watchdog. That deadline
starts after hang readiness, not during the build or browser startup; ordinary
lifecycle checks retain their 60-second deadline.

An independent enclosing process must fail with an explicit watchdog-expiry
diagnostic, never accept expiry as native child-timeout evidence, and emit no
`CONTROL`, `PASS`, lifecycle-check success, matrix success or completed-cleanup
marker. The observer records the actual process tree (including browsers in
separate process groups), confirms browser descendants and all three loopback
listeners are live before expiry, then requires no running observed descendants
or runner-group processes. Each port must refuse connections **and** permit
rebinding after expiry. Dead/zombie entries awaiting OS reaping are not running
processes. A separate 35-second emergency deadline fails the test and performs
independent descendant-group cleanup; its intervention is never success.

Verified on 2026-11-01: both forced-watchdog controls passed on local Chromium.
Temporarily removing the watchdog's kill made the transport control fail at
its emergency deadline; restoring the kill restored the passing result.
The existing process-group kill is retained: browser transport closure also
terminates the separate browser groups in these tested hangs. This does not
claim that a browser which ignores transport closure is covered, or establish
Firefox, WebKit, non-Linux, production-worker or physical-device evidence.

## What actually runs

The disposable Vite build imports the real
`client/src/components/collection-workspace.tsx`, including its real release
example catalogue, source loader, compiler, execution handlers and VM. It does
not mount the application shell or change authentication. The six 0.16.0 smoke
examples must be exposed by the real native selector and have their exact
inputs and expected results.

The production workspace is **synchronous**, not worker-backed. This test does
not introduce a production worker implementation. The fixture additionally sends
the exact selected source and inputs to a real same-origin bundled module worker
that imports `shared/wls-map-vm.ts`. Neither operation is reimplemented in the
fixture. Both the real UI and worker results must match independent expected
data. The editor source is compared byte-for-byte against separately read files:

- `shared/wls-library/map/renameKeyIfAbsent.wls`
- `shared/wls-library/set/replaceIfAbsent.wls`

Structured cloning discards frozen descriptors, so the native worker deeply
freezes its received inputs **before** executing the real VM. It reports
before/after input bytes, deep input/result freezing, result non-aliasing, trace
length within the actual VM cycle budget and a final `RETURN`. The UI source and
input editor bytes must also remain unchanged. Freezing evidence is collected
inside the worker, not inferred from the cloned result on the main thread.

## Cases and protections

Each engine executes 670 UI/worker pairs:

- all six actual release smoke cases;
- middle/first/last successful renames, insertion order and original map payloads;
- occupied destinations, missing source (empty and populated inputs, with free
  and occupied destinations), and identical source/destination;
- canonical empty Set payloads on success **and** unchanged-membership paths;
- empty strings, prototype-like keys, emoji, and distinct composed/decomposed
  Unicode keys;
- 20-entry inputs with 256-character keys, payloads and replacement operands;
  first/last replacement, collisions, identity and absence at that limit;
- missing, null, boolean, numeric, array, object and 257-character source/
  destination operands, on both empty and occupied-destination paths;
- rejection of 21 entries and successful edit-based recovery after failure.
- 36 malformed-container variants per operation: duplicate keys (including
  empty keys), empty/short/long or non-array pairs, non-string stored keys and
  payloads, 257-character stored keys/payloads, missing/extra container
  properties, non-array `entries`, null/array/scalar and missing containers;
- each malformed variant on rename, collision, identical-name and missing-source
  paths (144 rejections per operation), with an independent exact error string,
  no worker result/trace, unchanged deeply frozen inputs and unchanged editor
  bytes; valid entries precede malformed pairs to catch premature no-op returns;
- a successful edit-only recovery immediately after every malformed-container
  rejection, without changing the selected operation or canonical source.

Compile alone must not execute. Input edits clear stale output/errors. Worker
and UI error messages must agree, and failures must leave no result, compiled
program or visited trace.

The enforced fixture CSP has `script-src 'self'`, `script-src-attr 'none'`,
`worker-src 'self'`, `connect-src 'none'`, and no inline scripts or dynamic
evaluation. Only React's existing inline **styles** are allowed. Ordinary page
tasks and native worker execution must report `EvalError` for `new Function`;
debugger evaluation is not used as CSP evidence. The document response must
carry the exact policy and every native worker asset must be observed through
the in-memory asset guard.

The build ignores application configuration and environment files. Only exact
same-origin built assets with GET/HEAD and no query are fulfilled in memory;
everything else is aborted and fails the zero-attempt assertion. WebSockets are
closed where Playwright can intercept them; worker WebSockets require enforced
CSP (see the controls below). Service workers are blocked, and uncaught page
errors fail the run.
An independent loopback HTTP/upgrade sentinel must receive zero traffic.
No API server, production accounts, database, wallets, funds, external services
or physical devices participate. Browser installation is setup, not test traffic.

## Disposable worker network controls

Before each engine's ordinary cases, fourteen native controls run in **separate
fresh contexts**, each with its own separate ephemeral loopback HTTP/WebSocket
sentinel. None use application or Internet endpoints. Sensitivity traffic is
never mixed into ordinary zero-arrival counters. The seven controls below run
once in the first-level dedicated worker and once in a separate same-origin
dedicated worker created by that worker:

| Control | Native worker action | Required evidence |
| --- | --- | --- |
| Sentinel sensitivity | fetch, WebSocket (separate contexts) | Successful native response/message and exactly one matching HTTP/upgrade arrival |
| Runner guard alone | fetch | Native TypeError rejection, exact guard hit, no connect-src violation, zero arrivals |
| CSP alone | fetch, WebSocket (separate contexts) | Native rejection plus enforced worker connect-src violation, no guard hit, zero arrivals |
| Combined real runner policy | fetch, WebSocket (separate contexts) | Native rejection, enforced connect-src violation, zero arrivals |

The probes invoke unmodified native APIs from the actual worker's message
handler. They report the URL at the actual invocation, native outcome, executing
worker URL and worker CSP violation events. Nested controls additionally require
both worker assets to load in parent/child order, exact same-origin parent/child
URLs, and dynamic-evaluation rejection in both workers. The child result travels
through the parent, not a main-thread substitute. The same page-to-worker transport, timeout and load-error handling
are used for ordinary executions and controls; timeout, missing event evidence,
unexpected errors and worker setup failures cannot count as rejection. Native
socket open is tracked and forbidden under CSP. Gecko's native
`NS_ERROR_CONTENT_BLOCKED` constructor exception and other engines'
`SecurityError`/native error events are accepted only with the required CSP
violation evidence.

Every rejected injected fault must also fail the **unchanged shared ordinary
zero-attempt verdict**, including worker intent alone when CSP prevents routing
observation. Ordinary worker results must carry empty attempt evidence, and
ordinary guards and loopback counters must still be empty. Expected failures
are asserted inside controls; they do not weaken ordinary checks.

The exact asset guards are shared, not copied. For guard-only fetch, only
`connect-src` is relaxed to the specific sentinel origins. For CSP-only and
sensitivity controls, only the exact one sentinel URL is permitted through the
transport boundary. Sensitivity relaxes both layers for that URL; CSP-only keeps
the exact ordinary enforced policy. All other destinations remain denied.
Chromium gets a context-local loopback network permission in these disposable
controls because in-memory routed pages otherwise have unknown address space;
this is neither a CSP relaxation nor an application permission change.

Chromium can fetch a nested worker script outside Playwright's routing hook.
Each nested control therefore has a disposable same-origin loopback asset host
which serves **only** the exact emitted child script on GET/HEAD, with the same
enforced CSP as the document and parent worker. The shared in-memory guard still
handles loads it can intercept. Both paths record the child load in the same
ordered evidence. Any other HTTP path/method or WebSocket upgrade at this asset
host is rejected and fails the control. This host is separate from the network
fault sentinel, and neither relaxation of child CSP nor arbitrary forwarding is
permitted. Ordinary execution keeps its original all-in-memory guards.

Before launching the requested engines, the runner exercises that same host
directly with four loopback-only controls, each on a fresh ephemeral server:
a wrong child path, a query string on the exact child path, POST to the exact
child path, and a WebSocket upgrade to the exact child path. A fifth control
starts all four requests concurrently against one fresh host, waits for every
probe to settle before checking results or closing the host, and compares sorted
arrival lists so duplicate/missing records fail without assuming arrival order.
Direct Node HTTP requests bypass browser CSP/routing so those layers cannot hide
host arrivals.
HTTP faults must return 403 with no child bytes; the upgrade must close without
a handshake (a timeout is a failure). Every fault must be recorded exactly once,
must not count as a child load, and must fail the same zero-unexpected-arrival
assertion used by ordinary nested controls. Each fresh host first proves exact
GET/HEAD success, byte-exact GET content, empty HEAD content and the unchanged
CSP response header. The existing native nested-worker controls separately
prove actual child execution with enforced CSP; a response header alone is not
that evidence. No allowlist or application endpoint is added.

Verified on 2026-11-01: all four direct host controls, the complete Chromium
matrix (670 ordinary UI/native-worker pairs plus existing network/import
controls), and `npm run check:types` passed. Disposable in-memory mutations
allowing wrong paths, query strings, POST or upgrades, and mutations omitting
HTTP/upgrade arrival records, each made the new controls fail. Firefox and
WebKit invocations passed the host controls but could not launch because their
browser binaries were absent; they are not verified by this run. These direct
host checks do not establish module-dependency or redirect protection;
redirects have separate native controls below.

The concurrent control also passed with reversed arrival-record order.
Disposable in-memory mutations that lose or duplicate records only when
multiple faults share a host passed the four individual controls but failed
the concurrent control. Stalled concurrent HTTP probes failed as timeouts,
not rejection evidence. All disposable listeners closed after successful
controls and these injected failures.

Persistent interrupted-client cleanup coverage runs without browser binaries:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/collection-renaming-cleanup.test.ts
```

Each scenario runs in a disposable Node child process using synthetic loopback
traffic only. Incomplete HTTP and upgrade clients disconnect before header
completion; additional clients remain connected while the real nested asset
host closes. Separate probe controls abort three concurrent requests or let
their real three-second deadlines expire: stalled response headers, an
unfinished 403 body, and an upgrade without a handshake. All three requests
must settle as failures, and the ordinary host verdict must reject those
failures rather than accept them as rejection evidence. The synthetic peer
consumes upgrade EOF without sending a handshake.

Tests require socket closure and released listening ports, then natural process
exit. Abort scenarios have a 2.5-second outer bound (shorter than the probe
deadline, to catch forgotten deadline timers); the timeout scenario has an
eight-second bound. An outer kill, signal, nonzero exit, stderr, missing cleanup
marker or unfinished connection fails the test. The existing exact-path,
method, alias, upgrade and concurrent allowlist controls run in another child
as positive controls with byte-exact assets and unchanged CSP. This is cleanup
coverage, not new browser CSP or production-network evidence.

## Separate native child-script redirect controls

Each engine's normal run also checks a 302 redirect from the exact emitted
child-script URL to a same-origin wrong path, and a 307 redirect to the child
path with a forbidden query string. `--redirect-controls-only` runs just these
four controls and prints a separate redirect-matrix summary, never a complete
renaming PASS. It cannot be combined with lifecycle-only or fault modes.

Each redirect gets a fresh context and ephemeral host. Only the exact initial
child URL passes through the page guard to that host; the browser follows the
actual HTTP Location response. The destination's request is counted by the
server independently of page routing or worker messages. No timeout, absent
arrival or startup failure counts as redirect protection.

First, a sensitivity-only branch serves the real emitted child bytes at that
one exact destination. Both a matching GET arrival and a native child reply
with the final execution URL and marker are mandatory. Then a fresh protected
host uses the unchanged ordinary exact-path/method check: the destination must
arrive exactly once, be recorded as unexpected, and fail child loading without
returning an execution URL or marker. Both the initial redirect request and the
ordered parent/child loads are checked. The real parent relays the native
child load error; parent/page deadlines still reject rather than return a
network verdict. Parent/child termination and cleared deadlines are checked;
each success is printed only after native context/page closure is complete.
Sockets are closed after each control. Pre-closure Playwright worker enumeration
is not used as the teardown barrier for these redirected scripts.

Document, parent and child use the **unchanged enforced CSP** in every mode;
successful sensitivity requires eval rejection in both worker levels. There
is no script-policy relaxation or production allowlist change. These are
host/redirect controls, not independent CSP-blocking evidence. Both sensitivity
and protected destination arrivals must fail the unchanged ordinary
zero-arrival verdict, even with empty route and network-intent counters.
Protected arrivals additionally fail the ordinary nested-host verdict.

Verified locally on 2026-11-01 in Chromium 152.0.7977.64: all four controls
passed, each with exactly one independently observed destination arrival.
Disposable in-memory mutations dropping that counter, serving the forbidden
destination, or dropping its unexpected-arrival record all failed the controls
and closed their contexts. The complete Chromium run also passed its 670
ordinary UI/native-worker pairs, direct host controls, lifecycle failures,
network and import controls; type checking and whitespace checks passed.
The visual fixture rendered successfully. Firefox and WebKit were explicitly requested but
their browser binaries were absent; they remain unverified for redirects.
These checks cover only these two single-hop, same-origin destinations, not
cross-origin redirects, redirect chains or module-dependency redirects.

**Evidence limit:** Playwright's `routeWebSocket` does not intercept these
native worker sockets, including nested-worker sockets. There is deliberately no passing guard-only worker
WebSocket claim. CSP-alone controls independently verify their protection;
combined controls verify the complete real runner configuration, not independent
enforcement by both layers. These controls are not production network tests.

## Separate native worker module-import controls

Each explicitly requested engine also runs eight **separate** import controls:
the four modes below in the parent worker and again in its native child worker.
Run Chromium, Firefox and WebKit explicitly (using the engine-specific host
setup below where needed); an unavailable engine fails rather than skips.
These controls invoke native `import(url)` from the real worker message handler,
not fetch, a substituted API, a blob worker or debugger-origin evaluation.
The nested cases use the same parent-to-child transport and exact-child-only
asset host as the nested fetch/socket cases. They assert ordered parent/child
script loads, the child's execution URL, the parent's URL and blocked eval,
and zero unexpected asset-host arrivals. The exported marker, import intent
and script-policy violations must come from the child, not the parent. Direct
GET/HEAD child-path rejection is not module-dependency evidence.
The only target is a new ephemeral `127.0.0.1` sentinel serving a CORS-enabled
JavaScript module. Successful sensitivity requires both exactly one matching
HTTP arrival and the sentinel module's exported marker.

| Import control | Disposable change | Required evidence |
| --- | --- | --- |
| Sentinel sensitivity | Add only sentinel origin to script-src; allow only exact module URL through guard | Native module exports, one arrival, no guard hit or script violation |
| Runner guard alone | Same script-src relaxation; unchanged real guard | Native TypeError rejection, exact guard hit, no script violation, zero arrivals |
| CSP alone | Exact ordinary policy; allow only exact module URL through guard | Native TypeError rejection, enforced script-src/script-src-elem violation for target, no guard hit, zero arrivals |
| Combined real runner policy | No relaxation of policy or guards | Native TypeError rejection, enforced script-policy violation for target, zero arrivals |

`connect-src 'none'` stays unchanged in **every** import control: fetch/socket
evidence cannot establish import protection. Each control gets its own context
and sentinel. Imports report separate `importAttempts`; ordinary workers must
report that field as an empty array. Each rejected injected import must fail
the shared ordinary verdict, including with import intent alone and empty
route/fetch/socket evidence. Worker startup failures, missing exports, missing
policy events, timeouts and unexpected exceptions are failures, not evidence
of successful blocking. Eval policy events are not import-blocking evidence.
Chromium's loopback permission remains confined to disposable control contexts.

These checks cover a native dynamic module dependency invoked by each worker
depth. They do not establish protection for static/transitive module graphs,
same-origin unallowlisted dependencies or module redirects. The ordinary CSP,
asset allowlists and route guards are unchanged; only disposable sensitivity
and individual-layer controls receive the exact sentinel exception described
above. Every nested import mode closes its context, child asset host and module
sentinel independently, including on failure.

Verified on 2026-11-01 with separate Chromium **152.0.7977.64**, Firefox
**157.0** and WebKit **27.2** invocations: all eight import controls per engine
(24 total), including all 12 child-dependency controls, passed. Each sensitivity
import produced exactly one module arrival and the exported marker. Guard-only,
CSP-only and combined child imports rejected natively with zero arrivals;
guard-only required its exact guard hit, and enforced CSP modes required the
child's target-matched script-policy violation. The independent import-intent
check rejected every injected protected import under the ordinary verdict.
`npm run check:types` also passed. Browser prerequisite downloads were setup
only; control traffic remained loopback-only. All three complete regression
invocations passed as well: 670 ordinary UI/native-worker pairs per engine
(2,010 total), existing fetch/socket controls, direct host controls, lifecycle
failure controls and final teardown/zero-forwarded-traffic assertions.

Verified on 2026-11-01 with explicit separate Chromium **152.0.7977.64**,
Firefox **157.0**, and WebKit **27.2** invocations: all 12 import controls,
all 21 existing fetch/socket controls, and 670 ordinary UI/native-worker pairs
per engine (2,010 total) passed. Protected imports had zero sentinel arrivals;
sensitivity imports each had exactly one. `npm run check:types` also passed.
Browser prerequisite downloads were setup only; test traffic was loopback-only,
with no Internet or application endpoints. Linux WebKit is not Safari.app or
physical-device evidence.

## Verified engines and Nix setup

Verified on this workspace: Chromium **152.0.7977.64**, Firefox **157.0** and
WebKit **27.2**, 670 pairs per engine (2,010 total), on 2026-11-01.
Each engine was run separately with its documented host setup.
The focused existing VM/workspace/CLI regression tests also passed (118 tests
across six files).

The worker network controls were verified on 2026-11-01 in all three engines:
fourteen separate controls per engine (42 total), including seven explicit
nested-worker controls per engine. Both native fetch and WebSocket sensitivity
controls produced exactly one matching arrival at each depth. Every protected
control required native rejection and zero arrivals; CSP-only and combined
controls also required enforced child `connect-src` evidence. Each blocked
injection failed the ordinary zero-attempt verdict, including intent alone.
These controls passed alongside 670 UI/worker pairs per engine (2,010 total).
`npm run check:types` also passed.

For Nix, follow the engine-specific host setup in
[`test-browser-locked-packages.md`](test-browser-locked-packages.md#nix-host-reproduction-notes).
Use separate invocations with the compatible GTK/C++/ALSA path for Firefox and
the compatible WPE path for WebKit. Do not apply a combined global library path
to Chromium. The ignored downloaded WebKit launcher must preserve inherited
library paths. Its native headless executable needs its bundled `lib` and
`sys/lib` directories as well as the host closure when inspecting with `ldd`.
The documented WebKit-only generic-host-check override is not built into this
runner; a real successful native execution remains mandatory.

These results prove Linux browser-engine behavior in disposable local fixtures.
They do not establish a production UI worker path, native Safari.app behavior,
physical-device behavior, independent WebSocket enforcement by the runner route guard, or
live financial/network-service verification.
