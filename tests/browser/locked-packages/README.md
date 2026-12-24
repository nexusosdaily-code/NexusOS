# Locked collection packages in a real browser

Run `npm run test:browser-locked-packages` for Chromium. Explicit engine selection:

```
npm run test:browser-locked-packages -- chromium firefox webkit
```

Requested engines must be installed with their host libraries; missing engines
fail rather than being skipped. Chromium uses `/repl/tools/bin/chromium` when
available, otherwise Playwright's installed browser. This is synthetic desktop
browser evidence, not a claim about physical devices or every browser version.

The harness production-bundles the real shared TypeScript modules using a
standalone Vite configuration (no application startup, environment files,
database, credentials, accounts or financial services). It builds in memory,
fulfills only exact local bundle assets and rejects unexpected HTTP/WebSocket
requests. A loopback sentinel must receive zero requests. A restrictive CSP also
disables connections, workers and dynamic code.

Fixture-only transforms insert source-loader and execution observers into the
two real function bodies. Anchors fail explicitly if those functions change.
These observers are needed to prove *zero* execution on later planning errors
and to change the loader during real native SHA-256 awaits. No shared source,
application configuration or portable distribution exports are modified.
Hashing, schema validation, compilation, planning and execution are not mocked.
No crypto polyfill or Node crypto implementation is bundled into the browser.

Every native package run also attempts service-worker registration inside the
real runner's blocked context and CSP. It requires zero registrations and no
controller. For independent native execution and failure-sensitivity controls,
run `npm run test:browser-locked-service-workers -- chromium firefox webkit`.
This first requires a disposable allowed worker to execute and answer a
synthetic message. Fresh native controls then separately retain only context
blocking (`serviceWorkers: "block"` with `worker-src 'self'`) or CSP blocking
(`serviceWorkers: "allow"` with the real `worker-src 'none'` policy). The latter
must also emit an enforced native `worker-src` violation for the worker URL.
Both must show no registration/controller and no worker-script fetch. Each
control owns a local asset server and an independent zero-arrival sentinel.
The CSP comes from `policy.ts`, shared with the real runner to prevent drift;
the ordinary relaxed policy changes only `worker-src`. The allowed registration
sensitivity control must still fail the blocked verdict.

After the ordinary native positive execution, two additional fresh controls
load only `sentinel-service-worker.js`. Each relaxes `connect-src` solely for
one exact local sentinel URL (HTTP or WebSocket), on both fixture responses.
The synthetic worker makes exactly one request and waits for the native HTTP
response or WebSocket close before replying and unregistering. Page routing
must report no request while the independent server must record exactly one
`GET /sentinel` or `UPGRADE /sentinel`. The same zero-arrival assertion used by
ordinary controls must reject that ledger with its specific assertion error.
Only this **expected rejection** passes the sensitivity control; no arrival,
duplicate/wrong arrivals, a page interception, timeout or another error fails.
If the native service worker lacks `WebSocket`, the command reports
`UNSUPPORTED` and claims no WebSocket accounting pass; HTTP remains mandatory.
These controls never change `policy.ts` or the real package-runner CSP.

Finally, the command invokes the real
package runner separately for each engine with its combined protections intact.
Missing prerequisites fail explicitly, never skip or pass. Reproduction notes
and per-engine results are in `scripts/test-browser-locked-packages.md`.

Run `npm run test:browser-locked-service-workers-failures -- chromium` (or
explicitly request `firefox webkit`) for native prerequisite failure controls.
Disposable copies of the real service-worker runner use only local synthetic
assets: one worker activates and receives `fixture-ping` but never answers its
MessagePort, another rejects installation, and a third activates but answers
the reply port with an incorrect payload. No browser/API/server stand-ins
are used. Observers in the disposable copies record real lifecycle events;
the probe, ten-second deadline, assertions and reporting gates are unchanged.
All runs must exit 1 naturally, print the positive-prerequisite failure, and
emit neither independent blocking claims nor any engine PASS. The silent
worker must be natively activated and confirm ping receipt on a separate client
message channel; that observation cannot satisfy the probe's reply port.
The incorrect-reply worker must be natively activated, confirm handling the ping
on the separate client channel, and fail with `Invalid worker reply` before the
native deadline, rather than timing out or failing registration.
Context/browser close events, both server close events, exact allowed asset
requests, zero forbidden/sentinel arrivals and refused connections after close
are required. Missing engines fail, not skip. Temporary copies are removed,
and no app workflow, credentials or participant profiles/data are used.

Run `npm run test:browser-locked-service-workers-cleanup -- chromium` (or
explicitly request `firefox webkit`) for **injected cleanup-fault controls,
not native isolation evidence**. Disposable copies wrap real context, browser
and server closes to reject after actually closing their resources.
Cases cover the positive context, a later context after earlier successes,
browser cleanup after all native controls, and simultaneous context/asset-server
failures. Combined probe-plus-context, probe-plus-both-
servers and probe-plus-all-cleanup cases inject a distinct probe rejection
after the real native probe completes. They require the original diagnostic
first and every cleanup diagnostic, including both server failures. The helper
retains single failures unchanged and aggregates multiple failures in probe,
context, asset-server, sentinel-server order, waiting for every close result.
These combined faults test diagnostic preservation, not native isolation.
The real runner's probes, loops, assertions, finally blocks and
success gates remain unchanged; an observed tripwire rejects any attempt to
launch the package runner after a fault rather than supplying a fake result.
Each child must exit 1 naturally without a final engine PASS. Browser failure
must discard every queued PASS; context failures cannot print success for the
affected control or reach the combined-policy success. Observations require
the normal context close and its finally retry on rejection (or finally-only
context close after a probe failure), real close events,
both server-close attempts even when another close rejects, and independently
refused connections at every recorded local port. These are injected
post-close rejection tests, not claims about OS-level teardown failures.
Missing native prerequisites fail, not skip. Copies are deleted afterwards;
the application is never started and no participant data or secrets are used.

That cleanup command also runs a separate **synthetic multi-engine loop control**
first. It copies the actual runner, replacing only its engine, native-control
and package-child dependencies with disposable doubles. Requested order is
`firefox chromium` (deliberately not catalogue order). Only the first engine's
browser close rejects; the trace must show its cleanup before the second launch,
all second-engine controls and cleanup, and a package-child attempt only for the
second engine. The failed engine must emit no PASS, only the second engine may
earn a final PASS, and the overall child must still exit 1 naturally. This checks
loop continuation and reporting, **not native Firefox/Chromium portability,
service-worker isolation or OS resource release**. Run it without any native
browser prerequisites using
`node_modules/.bin/node node_modules/tsx/dist/cli.mjs scripts/test-browser-locked-service-workers-cleanup-loop.ts`.
Its disposable files are removed afterwards; no servers or browsers are started.

Assertions cover Node `createHash` parity for the exact manifest and every
catalogue source, all report reasons and Unicode input values, whole-suite
validation and package-membership planning before execution, tampering with an
unused declared program, exact manifest bytes, one hash per captured source,
repeated-case snapshot reuse, immutable snapshot helpers, explicit missing
`crypto`/`subtle` errors (including expected-error cases), and native recovery.
