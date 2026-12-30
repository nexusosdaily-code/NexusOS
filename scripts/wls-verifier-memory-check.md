# Local repeated-proof memory check

Run from the repository root:

```sh
node_modules/.bin/node --import tsx scripts/check-wls-verifier-verification-browser.ts all
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/wls-verifier-memory-diagnostics.test.ts scripts/wls-verifier-verification-job.test.ts
```

Use `chromium` or `webkit` instead of `all` for one engine. Each engine keeps
the same page open throughout the functional checks, warmup, 120 mixed cycles,
and final fresh proof/replay. Allow several minutes for both engines.

Run the separate assertion-failure cleanup control (no ordinary suite or soak):

```sh
node_modules/.bin/node scripts/test-wls-verifier-failure-cleanup.mjs all
```

Each engine runs four separate credential-free subprocesses, each with a
120-second bound: explicit termination, first-release failure, page teardown,
and context teardown.
After two real synthetic proof workers are retained and shown to be responsive,
the fixture deliberately throws an assertion. The explicit-termination control
releases each worker and awaits each native close while the page and context
remain open. The same original assertion object must escape with exit code 1;
the wrapper requires both the cleanup report and that expected failure. It also
observes owned subprocess identities through Linux `/proc`, requires no running
observed descendants after natural exit, and checks that the ephemeral loopback
listener has closed. Emergency kills fail the test and do not count as cleanup.
The two teardown sensitivity controls withhold every explicit native termination
release and close the disposable page or context instead. Cleanup must be
rejected by the open-page/context assertions regardless of whether either engine
has delivered teardown-generated worker-close notifications. The report records
the actual notification counts without treating them as termination evidence.
Neither control may print a positive pre-teardown
cleanup report; both must preserve the exact original assertion object and pass
the same independent process and listener checks. A teardown-generated worker
close therefore cannot be mistaken for explicit pre-teardown termination.
This command does not change application verification deadlines or run the ordinary application
suite, and does not overwrite the ordinary memory/approval reports.

The second control makes the first explicit release throw before native
termination. Cleanup must still invoke the second release in the page and
observe that worker's native close before teardown, with the first still open.
It requires separate reports of the release error and native-close barrier
failure, while preserving the exact original fixture assertion and exit code.
Only context teardown releases the deliberately unreleasable first worker;
that close never counts as explicit-cleanup evidence.

Before each ordinary run, a separate disposable context suppresses native
termination of exactly one real verification worker (including repeat calls).
Its termination-call counter still passes, but the same five-second native-close
barrier must reject it while the page and context remain open. The worker must
still execute a native evaluation after rejection. Only then does the shim
allow explicit termination and require the native close before context cleanup.
This expected fixture failure is printed separately from ordinary application
success; fixture success alone never counts as an application pass. The shim
does not modify the application worker/job or enter the ordinary-run context.

A second disposable context runs three sequential, successful synthetic proof
attempts. Only the middle worker has termination suppressed; the first and last
must close normally. The same five-second barrier must still reject the one
remaining live worker before page/context cleanup, and that worker must still
execute a native evaluation. Explicit termination must then close it before
context teardown. Its separate sensitivity report includes per-attempt closure
evidence, so partial closure or tracking only the latest worker cannot pass.
A third disposable context runs five sequential successful synthetic attempts,
suppressing native termination for workers two and four. Workers one, three and
five must close normally. The same five-second barrier must reject with both
selected workers still live and able to execute native evaluations. Explicitly
terminating only worker two must close it without closing worker four; the
barrier must then reject again after its full five seconds, with worker four
still natively responsive. Only then is worker four explicitly terminated and
the barrier required to pass, before page or context teardown. The separate
sensitivity report records each rejection's live attempts, native counts and
per-attempt closure state; it never counts as ordinary application success.

Two cancellation faults each run in their own disposable context. The first
holds the native pin request, before crypto starts. The second allows pin
approval and native crypto to finish, then holds the original trusted
`verified` event with its successful authenticity/integrity payload. Before
any termination is attempted, each control cancels through the real UI and
requires the unchanged five-second barrier to reject its one suppressed live
worker before page/context cleanup. Only after rejection does it deliver the
original event to the captured application callback; the UI must remain
cancelled with auditing disabled, and the worker must remain natively
responsive. Explicit native termination must then close it before teardown.
Their separate reports identify the held event phase. All fault controls
finish before the ordinary unchanged application suite runs.

Each cycle imports a 1,000-block valid proof, a large hostile proof (alternating
an altered signature and noncanonical bytes), and another large proof cancelled
either at the native pin request or after its real verified result arrives.
Cancellation gates hold the original trusted native event, never a fabricated
crypto result. Every attempt must receive termination and a native worker-close
notification **before** browser-context cleanup. Selecting a small fresh fixture
at checkpoints clears the intentionally current large file and result.

Chromium records page JS heap and DOM diagnostics through CDP. Two warmup cycles
precede a baseline and six idle, explicitly garbage-collected checkpoints.
Uncollected samples during completed/held results show sampled transient peaks
separately; neither these peaks nor reserved heap capacity count as retained
growth. The fixed failure budgets are 4 MiB for the median of the final three
checkpoints and the final checkpoint above baseline, 128 KiB per cycle for late
growth, no document growth, and at most 1,000 extra DOM nodes. A deliberately
retained native 16 MiB array must be measured and rejected, then released before
the baseline is established. Unit controls additionally reject late growth,
document/node retention, missing checkpoints and invalid measurements.

WebKit still requires native teardown, rejection/cancellation, heartbeat and
final fresh-proof success. This runner has no supported precise heap/collection
diagnostic for WebKit; its report explicitly records that limitation with a
null memory verdict. Missing Chromium metrics fail rather than silently skip.

Reports remain local in the ignored `generated-artifacts/` directory:
`wls-verification-memory-chromium.json` and `wls-verification-memory-webkit.json`.
They contain measurements, support/limitation information, workload sizes and
counts, worker counts, elapsed time, final-proof outcome and budgets. A report
is updated at checkpoints and on failures after diagnostics begin; no report
from a previous run is reused.

These are bounded desktop-engine observations, not proof of indefinite-session
stability, process RAM, actual worker peak RAM, normal browser GC timing or
physical-phone behavior. All assets use an ephemeral loopback-only server and
disposable synthetic issuers. There is no application telemetry, participant
data, upload, application/API connection, changed verification deadline,
changed approval ownership, deployment or publication.
