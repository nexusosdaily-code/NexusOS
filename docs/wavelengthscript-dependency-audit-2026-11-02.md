# WavelengthScript dependency audit — 2 November 2026

## Scope and conclusion

Review covers retained repository-local dependency versions **0.1.0–0.40.0**:
115 canonical operations in the separate List and Map execution profiles,
including 106 Map/Set operations in 0.40.0. It also covers source locking,
package resolution, public host exports, offline CLI distribution, runnable
learning examples, and automated vulnerability findings in the surrounding
repository.

No exploitable vulnerability has been confirmed in the reviewed dependency
implementation or the five scanner findings described below. This is an
internal engineering assessment, not a guarantee that vulnerabilities do not
exist and not independent security certification.

WavelengthScript algorithm implementations are actual `.wls` programs.
Their interpreters, compiler and host adapters still use TypeScript/JavaScript.
These local dependency versions are not npm registry releases; an npm
advisory scan alone cannot validate their algorithms.

## Automated security scans and manual triage

| Scanner | Reported result |
| --- | --- |
| Dependency advisory audit | 0 critical, high, moderate, low or informational findings |
| Static analysis | 4 medium findings |
| Privacy/dataflow analysis | 1 low finding |

All three scans completed. Reported severities above are retained, not
silently reclassified or suppressed in the scanner.

### Three medium flags: SHA-1 used for Git object identity

Locations:

- `scripts/check-disclosure-export.mjs`
- `scripts/check-export-imports.mjs`
- `scripts/fixtures/export-imports-isolation-runner.mjs`

These hash Git's `blob <length>\0<content>` representation to match the
40-character object identifiers returned by the repository's Git API.
The fixture builds the same protocol objects for verification tests.
SHA-256 is not a drop-in replacement for this repository's Git object IDs.
These are not password hashes, signatures, author authentication or secret
key derivation. WavelengthScript source locks separately use SHA-256.

**Disposition:** no exploitable issue established in the reviewed uses.
Preserve protocol compatibility and do not describe Git object-ID matching
as an independent authenticity guarantee. No scanner suppression or hash
substitution was added.

### One medium flag: founder login cookie

Location: `server/founder-access.ts`, cookie issuance in
`founderBtcLoginHandler`.

The flagged value comes from `storage.createSession`, not from a supplied
cookie or request body session identifier. The reviewed storage path creates
a fresh server-side random nonce with an HMAC for founder BTC sessions.
The handler verifies the existing BTC proof and checks active admin status
before issuing its HttpOnly cookie; production cookies are Secure.

**Disposition:** no attacker-chosen session identifier was found on this
path. Founder access methods and credential handling were not changed.
This narrow session-fixation assessment is not a full authentication audit.

### One low flag: “Budget sent to Standard Output”

Location: the standalone synthetic demonstration in `wnsp_v7/protocol.py`.

The printed quantity is an energy value in joules from the fixed `1e-5`
demonstration input. It is not an individual's financial budget, account
data or private user-provided amount.

**Disposition:** no personal-data disclosure established in the reviewed
statement. Other application privacy guarantees are outside this finding.

## Quality and functional review

The reviewed controls distinguish exact compatibility versions, execution
profiles and SHA-256 source commitments. None is a substitute for author
authentication or a trusted interpreter.

- Retained release surfaces are fixed. Later operations are not silently
  granted to an earlier exact-version consumer.
- Package resolution permits declared catalogue IDs only. It does not
  download packages, install hooks or expand interpreter capabilities.
- Locked execution captures every declared source before asynchronous
  hashing and executes that captured snapshot.
- Canonical required-argument validation precedes empty/no-op shortcuts.
  Map keys remain data rather than JavaScript object properties.
- Collection snapshots preserve exact string comparisons, order, empty
  values and prototype-like keys without mutating caller inputs.
- Instruction, cycle, register, entry, string and logical live-register
  memory limits remain unchanged.
- Native profiles are rejected by inappropriate legacy compilers rather
  than being translated into logging-only placeholder execution.
- The offline CLI uses bounded strict UTF-8 file reads. Its isolation
  tripwire is a test control, not an operating-system sandbox.

### Additional audit regression coverage

`server/wls-complete-consumer-audit.test.ts` adds **131 checks**:

- An actual 0.40.0 consumer declares all 106 Map/Set operations together.
  The expected surface is reconstructed from the retained 0.30.0 consumer
  and an explicit literal list of the 20 later additions, rather than
  merely trusting the current catalogue.
- All 106 operations execute ordinarily and from a source-locked complete
  declaration, against independently authored retained fixture outputs.
  Native instruction traces agree and caller inputs remain unchanged.
- The complete lock fits its existing text limit; its release identity
  remains the exact three-field interchange contract.
- Corrupting first, middle or last source commitments prevents execution
  even of an unrelated declared operation.
- Cross-profile programs, duplicate or unknown IDs, downgraded requirements
  and manifest-byte substitutions are rejected.
- All 20 newest operations execute through their public Map/Set host
  exports, rather than only through an internal implementation import.

The earlier aggregate test's obsolete “thirty retained releases” label was
corrected to forty. No runtime algorithms, released source bytes, limits,
lock fingerprints or authentication behavior were changed. No assertion
was removed, no skip added and no timeout raised.

## Native-browser worker extension — 1 November 2026

The earlier Node/CLI and browser-environment component results are **not**
substitutes for this evidence. The native fixture now runs the **entire 106-API
0.40.0 Map/Set consumer** through real Vite-emitted, same-origin module workers,
using `scripts/test-browser-collection-renaming.mjs`. The existing
`scripts/test-browser-collections.mjs` UI coverage remains separate.

### Independent expectations and execution paths

- `scripts/collection-complete-cases.mjs` reconstructs the expected surface from
  the retained 0.30.0 consumer and the same literal 20 later additions used by
  `server/wls-complete-consumer-audit.test.ts`, not the current catalogue alone.
  The Node oracle-construction regression additionally compares full membership
  with the actual 0.40.0 surface.
- All **254** retained Map/Set smoke cases for these APIs run with their authored
  expected values/errors, including ordering, empty values, no-op branches,
  prototype-like keys, exact Unicode comparisons and Set payload normalization.
- Every API has a separate literal maximum/empty expectation: **106 maximum**
  and **106 empty** cases. Maximum cases use 20-entry collections and
  256-UTF-16-code-unit keys/payloads; the two nullary constructors receive an
  unused maximum collection register to exercise input validation without
  inventing required arguments.
- **1,436 malformed/overflow cases** cover missing/wrong-type required
  registers on empty inputs, malformed pairs, duplicate keys,
  null containers, 21-entry inputs, 257-unit stored keys/payloads and query
  operands, invalid integers where applicable, and 21st-entry output overflow
  for insertion/combination operations. Empty/no-op returns do not bypass
  required argument validation. Each API then runs one original successful
  fixture again in the same worker: **106 recovery cases**.
- Each of the **2,008 cases per engine** runs through both public
  `executeCollectionPackageProgram` and
  `executeLockedCollectionPackageProgram`: **4,016 executions per engine**.
  Both consumers declare all 106 APIs at exact dependency version 0.40.0.
  Workers verify the complete expected lock calculated independently with
  Node SHA-256 over the manifest and canonical disk sources. They do not
  generate a replacement lock on failure. Returned source bytes must match
  the independently read `.wls` file for every API.
- Assertions require exact independent values or explicit errors, ordinary/
  locked outcome and full instruction-trace equality, worker-side frozen inputs,
  unchanged before/after inputs, fresh frozen results, positive bounded cycles
  and final RETURN on success. Malformed cases return no successful value/trace.
  Corrupting source commitment 0, 53 or 105 must reject in a real worker even
  when a different API is selected.

### Preserved isolation and resource controls

No VM or transport limit was raised: 20 entries, 256 units/key or value,
8,192 source units, 128 instructions, 1,024 cycles, 32 registers and 65,536
logical live-register memory bytes. The existing 10-second page-to-worker
deadline and nested-worker/process-owned watchdog controls are unchanged.
Every API execution loads an emitted worker asset; no page-VM fallback exists.
All created ordinary workers terminate and leave zero outstanding deadlines.

The same enforced document/worker policy forbids dynamic evaluation and
connections. Page CSP is tested from an ordinary timer task, and worker CSP
from the native worker handler, **not debugger evaluation**. Exact in-memory
GET/HEAD asset interception, blocked service workers, socket guards,
zero-forbidden-attempt assertions, zero unexpected loopback arrivals and
browser-error checks remain active. Native fetch/socket/import sensitivity,
separate guard/CSP controls, nested asset-host/lifecycle controls and child-script
redirect controls still run. Explicit native worker-load failure must reject.
PASS output is emitted only after assertions and browser/context/server teardown.

### Reproduction and host boundary

```sh
# Requires all three supported engines; missing engines are failures.
npm run test:browser-complete-collections

# Each is explicitly a partial requested matrix, not an all-engine PASS.
npm run test:browser-complete-collections -- chromium
npm run test:browser-complete-collections -- firefox
npm run test:browser-complete-collections -- webkit

# Also keeps all existing renaming UI/native-worker pairs.
npm run test:browser-collection-renaming -- chromium
```

The locked `playwright-core` version is **1.64.1**, with local native Chromium
and matching Playwright Firefox build **1555** / WebKit build **2370**. Downloads
and host setup stay outside Git. No dependency release or application runtime
was changed.

On this Nix host, Firefox/WebKit require compatible, launcher-scoped library
paths. WebKit's downloaded wrapper must preserve that path. Libraries were
resolved from the pinned 25.05 package set's library outputs, not arbitrary
mixed store directories. WebKit ELF dependencies and native `dlopen` of
`libGLESv2.so.2` / `libx264.so` were checked independently before the native launch.
Only WebKit used `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`: Playwright's
optional-library check consults the system `ldconfig` cache rather than that
Nix library path. This is a documented host-check override, **not** a skipped
browser, mocked execution, disabled CSP, raised timeout or relaxed assertion.
Temporary host package declarations were removed; no application dependency or
production host configuration change is included.

The native command is available locally and is included in the normal renaming
runner. The pull-request workflow now also runs
`npm run test:browser-complete-collections` in the existing Ubuntu 24.04 native
safeguards job, separately from the collection UI command. Its preceding
`npm ci` and installed `playwright-core/cli.js install --with-deps chromium firefox webkit`
select the locked engines and their host libraries. No engine arguments or
host-validation overrides are supplied. Failures remain fatal, the job remains
bounded to 20 minutes, and the harness ownership, watchdogs, execution deadlines
and no-network assertions are unchanged.

Hosted verification is tracked in
[PR #41](https://github.com/nexusosdaily-code/NexusOS/pull/41) and
[Actions run 41355082709](https://github.com/nexusosdaily-code/NexusOS/actions/runs/41355082709).
The remote baseline lacked the browser harness and npm command, so the focused
PR includes their unchanged test-only prerequisites; application, VM, library
sources and locked dependencies are unchanged. All 16 proposed remote files
were read back and matched their expected Git blob hashes and modes.
The hosted safeguards job **failed**, rather than skipping or passing the new
command, on head `9a0b2773285e39e4fae5660c6639fc022045344a`
([job log](https://github.com/nexusosdaily-code/NexusOS/actions/runs/41355082709/job/124993309839)).
The matching browser/host installation succeeded. The complete command started
and passed the nested-host controls, then its existing Chromium `load-failure`
lifecycle control failed at `collection-renaming-isolation.mjs:484`:
`worker.waitForEvent: Timeout 3000ms exceeded while waiting for event "close"`.
This stopped execution **before the 106-API matrix**; neither Chromium API
coverage nor Firefox/WebKit execution is claimed for this hosted run. The
three-second deadline and fail-closed behavior are retained. Repairing the
lifecycle harness belongs to its separate work, after which this same PR gate
must run again. Local native results are not CI success, and this PR is not
ready to merge on the strength of the failed run.

The hosted **Types and isolated release build** job subsequently passed; the
overall run failed because the safeguards job failed. Workspace completion
validation also failed: `npm run test:all` reported one failure in
`scripts/collection-renaming-watchdog.test.ts`, test
`fails the enclosing verdict and kills real browser descendants/listeners when teardown hangs`,
because the native hang-readiness control encountered the same three-second
worker-close timeout. It reported 11,187 passed and 56 skipped tests.
`npm run check:preloads` and `npm run test:constitution` passed. The CI-wiring
work was blocked at that point on the separate lifecycle/watchdog repair; neither the
skipped tests nor the failed lifecycle evidence is counted as a pass.

### Authorised lifecycle repair and hosted worker verification

The founder subsequently authorised that next-step repair. The lifecycle
fixture still asserts synchronous termination calls and cleared deadlines at
transport rejection, but no longer treats pre-context Playwright worker
enumeration as a portable native teardown barrier. Chromium can retain the
terminated parent's protocol target until context shutdown. Native close
listeners are now armed before context shutdown, and all remaining worker
close notifications, context removal, a closed page and an empty worker list
must complete within the same **3,000 ms** deadline. This is native cleanup at
the context boundary, not independent proof of earlier worker death.

The process-owned watchdogs, intentional transport/teardown hangs, independent
browser-descendant and released-port checks, page/child execution deadlines,
missing-engine failures and CSP/no-network assertions are unchanged. Six
shutdown-unit checks, both real native watchdog hang checks, the workflow
guard and TypeScript passed locally.

The hosted safeguards job on repaired head
`6fe4e7f83c2e51069430ece9e9dedc1b1670cd4d` **passed**:
[Actions run 41356693084](https://github.com/nexusosdaily-code/NexusOS/actions/runs/41356693084),
[native safeguards job](https://github.com/nexusosdaily-code/NexusOS/actions/runs/41356693084/job/124998158943).
The log verifies every engine's four lifecycle controls and these final
post-teardown API results from the default all-engine command:

| Hosted engine | Version | APIs | Cases | Ordinary + source-locked executions | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Chromium | 156.0.8078.4 | 106 | 2,008 | 4,016 | PASS |
| Firefox | 157.0 | 106 | 2,008 | 4,016 | PASS |
| WebKit | 27.2 | 106 | 2,008 | 4,016 | PASS |

The final hosted log explicitly reports
`PASS complete requested 106-API worker matrix: chromium, firefox, webkit`.
Total: **12,048 native consumer executions**, with no worker-step errors.
The hosted **Types and isolated release build** job also passed on this head;
both required jobs and the overall repaired Actions run succeeded.
The default local invocation also passed Chromium 152.0.7977.64, then failed
explicitly because the Firefox executable was absent; WebKit was not reached.
That local invocation is **not** counted as an all-engine pass. Hosted evidence
is fixture-owned native workers, not production workers or physical devices.

The subsequent workspace-wide validation passed the repaired watchdog tests
but exposed a separate, newly synced PostgreSQL fixture dependency mismatch:
the extracted real route body referenced `UnsupportedExecutionError` without
the fixture supplying it. The fixture now injects the real imported error
class, matching the route and its existing unit fixture; no financial handler,
SQL, assertions or live database was changed. All eight isolated PostgreSQL
route tests passed after that test-only correction. This workspace fixture
sync is separate from the green hosted worker head above.
The next full Vitest run passed **11,308 tests** (56 skipped, not counted as
passes). The remaining routing check needed the standard `routes:not-a-handler`
annotation on that error-class import; it is a utility, not an Express handler.
The rest of the static validation chain, including TypeScript and startup
correction checks, passed after that comment-only correction.

### Actual native verification

Final local runs on **2026-11-01 UTC**, each requiring successful teardown:

| Native engine | Exact reported version | APIs | Cases | Ordinary + locked executions | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Chromium | 152.0.7977.64 | 106 | 2,008 | 4,016 | PASS |
| Firefox | 157.0 (Playwright build 1555) | 106 | 2,008 | 4,016 | PASS |
| WebKit | 27.2 (Playwright build 2370) | 106 | 2,008 | 4,016 | PASS |

These are three explicit per-engine invocations of the same command, not a
claim that one default all-engine invocation was run. Total native consumer
executions: **12,048**. All per-engine maximum, empty, malformed/overflow,
recovery, lock-rejection, CSP and zero-forwarded-traffic assertions passed.
Sensitivity contexts deliberately contact only their disposable loopback
sentinels; those expected arrivals are not ordinary API-run traffic.

The normal Chromium renaming runner also passed its existing **670** exact-source
UI/native-worker pairs, plus the then-current 1,902-case complete-consumer matrix.
The final additional 106 same-worker recovery cases and stricter outcome parity
were verified in the 2,008-case dedicated runs above; the 670 UI pairs were not
counted a second time.

The final verification encountered failures before its successful results:
WebKit could not launch after temporary host declarations were removed until
the launcher path included the actual library outputs. Concurrent browser/
watchdog runs also failed the existing Chromium three-second native worker-close
check. Those runs exited nonzero and are **not** counted as passes. Chromium
and WebKit were then run serially, with the same assertions and deadlines.
No lifecycle/order/fault-detection implementation was changed to obtain a pass.

Additional focused checks:

- **107** new oracle-construction tests and the **131** complete-consumer audit
  tests passed together (238 tests). The new tests validate fixture construction
  and complete surface membership; they are not counted as native execution.
- The existing **four** interrupted-client/host-cleanup tests passed. Both
  existing forced-watchdog tests passed on the serial rerun (2/2), including
  actual descendant/listener cleanup. Across these four files, every one of
  the **244** distinct tests has a passing result; the earlier concurrent
  aggregate failure is retained above, not described as a passing aggregate.
- `npm run check:types` passed. A separate strict TypeScript check of
  `tests/browser/collection-renaming/complete-consumer.ts` and its shared
  imports also passed.
- No fresh full-project build, entire WavelengthScript suite or scanner run
  is claimed for this extension. The earlier audit counts below are historical.

The public application UI was not modified. A local fixture screenshot confirmed
the real Map workspace still renders; it is not execution, CSP or physical-device
evidence. Application publication, accounts, database access and funds were
not used.

## Earlier audit verification

- Complete WavelengthScript regression: **4,111 tests in 80 files passed**,
  with no skipped tests in this run. This includes the 131 new full-consumer
  and public-export checks, all retained release consumers, source-lock
  rejection, standalone distribution, CLI isolation and learning examples.
  The run used `WNSP_PUBLISH_BUILD=1` and an unreachable fixture database URL;
  it did not rely on a working application database.
- TypeScript: `npm run check:types` passed.
- Contextual security regression: 170 tests in three files passed
  (`server/founder-access.test.ts`, `scripts/check-disclosure-export.test.ts`,
  `scripts/check-export-imports.test.ts`).
- Combined fresh regression evidence: **4,281 passing tests in 83 files**.
  The 131 added checks are included in that count, not added a second time.
- The existing public dependency guide was visually checked at 402 × 874.
  No webpage or production runtime code was changed by this audit.
- The previous production build result is not presented as a newly rerun
  full-project build. This turn changes tests and audit documentation only.

## Limits and remaining assurance

- Advisory results are a time-specific scanner result, not proof that all
  upstream or native-code vulnerabilities are known.
- Source locks rely on trusted expected locks and trusted host code. They
  do not authenticate a publisher or prevent replacement of both source
  and expected commitments.
- Logical VM memory accounting is not a promise about total JavaScript
  heap usage. The host remains responsible for process isolation and
  resource policy.
- Browser-environment component tests alone are not worker evidence. The native
  extension above verifies first-level fixture-owned dedicated module workers,
  not a production worker deployment, nested execution of every API, service/
  shared workers, Safari.app or physical iOS/Android devices.
- Maximum/empty/malformed cases are bounded engineering regression evidence,
  not exhaustive input enumeration, all possible branch combinations, a total
  JavaScript heap guarantee or independent security certification.
- This audit does not certify Python/database suites, fund flows, the
  complete authentication system or operator-inaccessible private storage.
  It performs no wallet action, dependency download, merge or publication.
