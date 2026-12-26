# Native combined call, Learning Lab and file checks

```sh
npm run test:browser-shared-session
npm run test:browser-shared-session -- firefox webkit
```

The default runs Chromium, Firefox and WebKit in that order. Explicit engine
names run in the requested order. Unknown/duplicate names fail before building.
Missing browsers, failed native assertions and worker-close timeouts fail the
command; they are never skipped or included in a full-matrix success.
After the ordinary flow, every requested engine also runs all five isolated
timeout sensitivity controls. There is no control-skipping success mode.

Install browser downloads using the installed Playwright driver:

```sh
node node_modules/playwright-core/cli.js install firefox webkit
```

## What is real, and what is synthetic

The isolated, in-memory Vite build mounts the production
`SharedSessionWorkspace`, `VideoStreaming` / `PrivateStreamCall`, Learning Lab,
P2P file exchange and file transport/integrity modules. It runs their actual
bounded native workers, native RTC media/data channels and browser downloads.
Identity and WebSocket signaling are local fixture stand-ins. The fixture also
parks selected Lab requests and paces reads of one source File as described
below; it never replaces native transport or integrity results. Both RTC
endpoints are in the same native page; this is not independent-device evidence.

Capture uses Chromium fake-device flags, Firefox's
`media.navigator.streams.fake` preference, and WebKit's native automation mock
devices. Camera/microphone permissions are granted for the synthetic context
(Firefox uses its fake-device permission preference). No getUserMedia,
MediaStream, RTC or video playback API is replaced with a success stub.
**Autoplay policy is not disabled.** The real component must start muted.
This does not test permission prompts, physical capture or audible sound.

Each engine must:

- Join a real private call and start native remote video playback.
- Keep the displayed remote track's native `inbound-rtp.framesDecoded` and video
  clock increasing during all three production timeouts and after each panel switch,
  real training, cancellation, actual asynchronous worker exception, successful
  training recovery, and the first four file transfers.
- Exercise nine real native Lab worker runs: edited-source timeout, successful edited-source retry,
  successful training, two consecutive training timeouts, cancelled pending work, worker error, completed retry and leaving
  media with pending work. The runner holds
  only Lab `postMessage` requests for the pending paths; real file workers retain
  their ordinary messages. Each Lab worker must report native closure before
  proceeding. No synthetic worker error event is dispatched.
- Immediately after the asynchronous error, restore native posts and complete
  Train and evaluate in a fresh worker in the same mounted Lab. A passive fixture
  observer records native messages/errors without synthesizing responses.
  Require the failed worker's error without a result, then a genuine successful
  retry with three different held-out rows, completed training/evaluation stages,
  matching displayed model/predictions, cleared error and idle controls.
  Keep the accepted file pending during recovery, prove ongoing displayed-track
  decoding afterward and verify its downloaded bytes before leaving the call.
- For timeout, a fixture-only handoff gate parks the actual Lab request in the
  production worker's native message handler. The worker sends no result. The
  unmodified production 10-second timer must show its exact deadline alert and
  close that worker before context teardown, without cancellation or an exception.
  A DOM observer records the timeout UI time against the original request time
  (at least 9.9 seconds, allowing 100 ms scheduling skew, and less than 20 seconds).
  Sample the displayed track repeatedly during the stall and verify decoding
  advances, then require further decoded frames after the timeout.
- Repeat held training immediately in the same mounted Lab, retaining the first
  alert until the second run starts. Install a fresh gate and DOM observer with
  empty timestamps; require a different native worker and observe the alert
  clear after the second request before accepting its new deadline alert.
  Each run must independently take at least 9.9 seconds from its own held post,
  produce no native result/error, and close its worker before gate disposal or
  context teardown. The first observer's saved timestamps must stay unchanged;
  neither the first alert nor its timestamp can satisfy the second verdict.
  Keep the same accepted file pending through both timeouts, then verify its
  downloaded bytes. The report includes both runs' timing and closure evidence.
- Before any training, edit the source and park that exact `kind: "source"`
  request in a separate native worker. Apply the same unchanged production
  deadline and decoded-track checks. Require the deadline alert specifically in
  the source section, no training result or source output, unchanged editor
  contents, enabled source/training buttons and no Cancel execution button.
  Require zero native messages/errors: neither an injected exception nor a
  training error can satisfy this source-error path. Observe native closure
  before continuing. Before starting that source job, explicitly accept a
  256 KiB offer, start the real sender, and require 64 KiB (25%) already delivered
  on its native data channel. A fixture-only gate on that File's sliced Blob
  reads holds later 64 KiB batches; hashing, RTC sends, receiver callbacks and
  receipt validation are unchanged. During the held source job, release two
  further reads and require transfer-specific native receiver counts of
  128/192 KiB plus the real component's 50%/75% progress, an open channel and no
  receipt/cancellation. Release the final read, require all 16 native binary
  messages and one completion message, then download and verify every byte
  **before** the source deadline, while its worker is still open and no source
  error is displayed. Return to the Lab, observe the normal source timeout,
  and require the completed transfer to remain verified. A pending accepted
  offer or delivery started after timeout cannot satisfy this path.
- Immediately after the source deadline, before training or switching panels,
  retry valid edited WLS in a fresh native worker with normal message delivery.
  Require exactly one successful response with output `["1351", "42"]` and
  exactly 11 cycles, matching displayed output/cycles, unchanged edited text,
  cleared source error, enabled source/training buttons and no cancel controls.
  Require native closure before context teardown, the same accepted file still
  pending, continuing displayed-track decoding and transfer-specific downloaded
  bytes before proceeding to training.
- Accept five distinct 256 KiB offers. Download the first during the source
  stall, a separate pending transfer after the successful source retry,
  the third after both training timeouts, the fourth after
  cancellation/error and completed recovery while the call remains connected, and the
  fifth after leaving media. Check each transfer-specific
  filename and every downloaded byte against a separately computed Node oracle,
  not a previous download or the fixture's source map.
- Leave file exchange open after media exit, then close owned sockets on unmount
  without closing an independent peer. Stop fixture tracks/peers and observe all
  native worker-close events **before** context teardown. Context closure cannot
  satisfy that assertion.

Hidden Gecko videos may stop painting despite ongoing native RTC decoding.
Therefore the fixture identifies the receiving peer by the **actual displayed
MediaStreamTrack** and reads its inbound decoder counter, rather than relying on
`currentTime`, a painted-frame counter, or a sum from arbitrary peers.

## Isolation and bounds

The build does not read `.env` or load the application server/configuration.
Native browser children receive a narrow, non-secret environment. No account,
database, payment provider or real participant is contacted.

RTC is forced to `iceServers: []` at construction, without candidate/SDP
rewriting. The asset server listens on loopback and serves only generated
fixture assets. Context routes reject unexpected HTTP/WebSocket requests.
Document **and worker responses** enforce `connect-src 'none'` because worker
sockets can bypass Playwright socket routing. Service workers are blocked.
Unexpected routed requests, server arrivals, page errors and fixture transport
failures all fail the run. Native RTC host connections are intentional;
Playwright routes/CSP do not govern ICE, hence the separate empty-server rule.

The production Lab worker has its own 10-second job deadline. Runner probes and
actions have 20-second bounds; launch has 30 seconds and each engine has a
180-second emergency safety deadline. Reaching that emergency deadline is a
failure, not graceful cleanup evidence. Each ordinary case requires nine Lab workers and
a bounded total including real file-integrity workers.

### Timeout verdict sensitivity

Five additional in-memory builds mutate only the production Lab job module,
with exactly-one-site assertions so a renamed or missing mutation site fails
closed. No production file is edited, browser clock accelerated, result
fabricated, timeout alert injected or ordinary verdict bypassed:

- **Short deadline:** change the job timer from ten seconds to two seconds.
  The same ordinary verdict must reject the early alert (less than 9.9 seconds).
- **Second short deadline:** keep the successful warm-up training job and first
  held training job at ten seconds, then shorten only the second held training
  job to two seconds. A build-local counter selects the third training job in
  the fresh context; source jobs do not advance it. Require the first held run
  to pass the complete ordinary verdict, including decoded-call progress and
  native closure before gate disposal. Only the existing `early-deadline`
  verdict on held run two counts as detection. A fresh request, observer,
  alert clearance and timeout timestamp are required; stale first-run evidence,
  a first-run failure or an unrelated setup assertion cannot satisfy it.
  The report records the accepted first timing/closure and rejected second
  run's number/timestamps. Native early-timeout closure is also required before
  explicit fixture cleanup.
- **Removed deadline:** omit scheduling the job timer. The ordinary verdict must
  reject the missing alert at its unchanged 20-second observation bound.
- **Missing termination:** retain the real ten-second timer and alert, but omit
  `terminate()` only for that timeout error. The ordinary verdict must reject
  the missing worker-close event at its unchanged 20-second closure bound.
- **Second-run-only missing termination:** count only training deadline errors,
  leaving successful jobs and the first held training timeout's termination
  unchanged. Require that first run to pass its full production deadline and
  native worker-close verdict before gate disposal and before starting the next
  run in the same mounted Lab. Omit termination only on the second training
  deadline. The existing second-run verdict must reject `worker-open` at the
  unchanged closure bound, not accept the first run's closure or alert. Before
  disposal, require the first observer's timing to remain unchanged, no second
  worker result/error, and a successful native evaluation in that still-open
  second worker. A first-run rejection cannot satisfy this control.

Each fresh context first joins the real synthetic call, accepts a file, completes
one genuine Lab training run, and parks the next actual native Lab request just
as in the ordinary flow. Decoder sampling and muted autoplay checks still run.
Both second-run-only controls additionally complete the first held timeout, then
install a fresh gate/observer and park a different native worker for run two
in the same mounted Lab.
Only the specific expected timeout-verdict rejection counts as fault detection;
setup errors, failed call playback, unexpected assertions, page errors or the
180-second emergency watchdog fail the command instead. A fault that passes the
ordinary verdict also fails the command.

Before control cleanup, require no held-worker result; for the absent-deadline
and termination faults, require the actual worker to remain reachable. Only
**after rejection** does the handoff gate explicitly terminate its held worker
and disconnect its DOM observer. Unmount and fixture cleanup must end all tracks,
close peers/sockets and produce all native worker-close events before context
teardown. These cleanup events never satisfy the earlier timeout verdict.
Every control retains the same loopback signaling, empty ICE-server list,
CSP/routing isolation, environment allowlist and unchanged autoplay policy.
The command prints separate rejection/cleanup evidence for each control, with
the rejected training-run number, pre-cleanup reachability and any completed
timeout's elapsed time and native closure. It prints its matrix pass only after
all ordinary runs and controls succeed.

This tests sensitivity of the combined-session integration check, **not**
fractional-learning numerical liveness or a production training workload that
naturally consumes the full deadline. Consecutive held training runs are
integration-observer coverage, not the edited-source retry flow.
The second-short control proves rejection of an early second training deadline
in this fixed synthetic sequence, not arbitrary job ordering, a late/missing
second deadline, natural long-running training, independent-device calling or
physical Safari behavior. Native workers, real clocks, loopback signaling,
empty ICE servers, normal autoplay and pre-context cleanup remain unchanged.

For visual inspection only:

```sh
node scripts/test-browser-shared-session.mjs --serve
```

This exposes the standalone fixture on port 5176; it does not run assertions or
certify a call merely because the waiting screen renders.

## Replit/Nix prerequisites

Use the compatible pinned host closure in `scripts/browser-host-libraries.nix`.
Pass its library path as `WLS_FIREFOX_LIBRARY_PATH` /
`WLS_WEBKIT_LIBRARY_PATH`, not a global override for the Nix Chromium executable.
The runner also accepts `WNSP_TEST_CHROMIUM_PATH`, `WNSP_TEST_FIREFOX_PATH` and
`WNSP_TEST_WEBKIT_PATH` for explicit executable selection.

Forward the software renderer's `LIBGL_ALWAYS_SOFTWARE`, `EGL_PLATFORM`,
`__EGL_VENDOR_LIBRARY_FILENAMES` and `LIBGL_DRIVERS_PATH` when required.
Forward GStreamer discovery as `GST_PLUGIN_SYSTEM_PATH_1_0` and
`GST_PLUGIN_SCANNER_1_0` from the closure's plugin/scanner outputs.
GStreamer needs **core**, base, **good**, bad, libav and libnice plugins. Shared
library resolution alone does not provide media elements such as autoaudiosink.
Check evaluated Nix paths actually exist; realise missing outputs with the
pinned package set before running. Browser downloads belong in the ignored
cache, not Git. Some downloaded MiniBrowser launchers reset `LD_LIBRARY_PATH`;
any closure-preserving host launcher adjustment belongs only in that cache.

Playwright's Linux host check can incorrectly report missing libraries because
it consults `ldconfig`. Only after independently checking the actual native ELF
dependencies and optional library loading should the **test process** use
`PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`. The runner does not set it
automatically. Actual engine execution and every assertion remain mandatory.

## Evidence limits

The extended ordinary flow and all five controls were verified with
Chromium, Firefox and WebKit. Each ordinary flow
measured two consecutive training deadlines independently at approximately ten
seconds each and verified five distinct downloads (including the active
transfer's full download during the held source job and a pending transfer
after successful source retry). Each observed fourteen
native workers close before context teardown and recorded zero forbidden routed
requests/server arrivals. Each engine produced all five explicit
`ordinaryTimeoutRejected` reports and its requested-matrix pass.
The second-short control accepted its first held training deadline at
approximately ten seconds, then rejected held run two as `early-deadline` at
approximately two seconds, with native closure before explicit fixture cleanup.
The second-termination control rejected `worker-open` on training run two in every engine,
after its first full timeout (approximately ten seconds) closed natively, and
confirmed the second worker remained reachable before explicit cleanup.
Future verification of the combined runner must require all five reports and
the final matrix pass, including first-run closure and second-run reachability.
Context teardown never counts as production worker closure.
Availability or success in one requested engine never covers another.
The version in output is explicitly **automation-reported**; in particular,
WebKit's `browser.version()` is not independent native executable identification.

Linux WebKit is **not Safari.app**, iOS, iPadOS or physical-device certification.
These results do not establish participant-confirmed live audio, different-network
connectivity, TURN behavior, camera selection or permission-denial behavior.
Keep those claims separate from this same-host synthetic combined-flow evidence.
