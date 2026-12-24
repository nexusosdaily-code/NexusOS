# Isolated browser revocation checks

## Status and scope

On 2026-10-30, the standalone checks passed on **Linux Chromium
152.0.7977.64**, using native WebCrypto. They cover both separate-context page
reloads, full clean Chromium process restarts, and explicitly separate bounded
SIGKILL interruptions with temporary browser profiles.
The separate opt-in upgrade check also passed on Linux from **Chromium
140.0.7339.16 to 152.0.7977.64**, using two already-installed executables and
new owner-only synthetic profiles. Its measurements and limits are recorded
under “Native Chromium version-transition measurement” below.
Firefox and WebKit were **not verified in that initial restart/crash run**.
The configured executable paths were unavailable; this is not a claim that
their crypto APIs are unsupported.

Subsequent separate Linux version-transition checks on 2026-10-30 **passed**
for Firefox **155.0 → 157.0** and Playwright WPE WebKit **2.53.3 → 2.55.0**.
See [successful upgrade measurements](#successful-firefox-and-playwright-webkit-upgrade-measurements-2026-10-30)
for actual builds, host setup, failures and the bounded assertions measured.
These upgrade runs do not replace the broader restart/SIGKILL suite. Safari.app,
physical iOS/Android devices and cross-browser version transitions remain
**unverified**.

The opt-in runner now requires **three** executables (`--from`, `--via`, `--to`)
and checks **two consecutive ascending upgrades of the same synthetic profiles**.
Historical two-executable measurements below remain single-transition evidence,
not evidence of repeated upgrades. See
[repeated-upgrade measurements](#two-consecutive-native-upgrade-measurements-2026-10-30)
for the new runs.
The repeated-upgrade runs passed for Linux Chromium **140 → 141 → 152** and
Firefox **153 → 155 → 157**. The attempted WebKit chains failed explicitly:
no three distinct native-pipe-compatible native versions were established.
Chrome-for-Testing candidate restores also returned **UNSAFE**, not PASS.

Run the verified Chromium checks with:

```sh
node --import tsx scripts/test-browser-private-revocation.ts chromium
node --import tsx scripts/test-browser-private-revocation-restart.ts chromium
```

The original reload runner also accepts `firefox` and `webkit` when their executables are
available. Omitting arguments requires all three. Missing executables are
failures, not successful or silently skipped checks.
The restart runner now also accepts `firefox` and `webkit`; omitting arguments
requires all three engines. Each engine gets independent disposable profiles
and the complete same restart/crash assertions. Missing executables produce an
explicit engine-specific failure and a nonzero command exit, while other
requested engines still run. Invalid or duplicate engine arguments are refused.
There is no substitution of page reload or connection disconnect for process exit.

```sh
node --import tsx scripts/test-browser-private-revocation-restart.ts
node --import tsx scripts/test-browser-private-revocation-restart.ts firefox webkit
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/private-revocation-browser-process.test.ts
```

### Initial engine-specific restart/crash results (2026-10-30)

| Engine | Executable / environment | Result |
| --- | --- | --- |
| Chromium | `/repl/tools/bin/chromium`, Linux 152.0.7977.64 | PASS: 41 distinct verified browser processes, 19 native SIGKILL exits; full clean-restart/crash suite |
| Firefox | Playwright configured `firefox-1555/firefox/firefox` absent | FAIL: executable unavailable; no native restart/crash measurement |
| WebKit | Playwright configured `webkit-2370/pw_run.sh` absent | FAIL: executable unavailable; no native restart/crash measurement |

The all-engine command returned nonzero for those two explicit missing-executable
failures. The new native-pipe lifecycle has process-only tests for owned-child
clean exits and actual SIGKILL outcomes, plus ownership/profile/pipe refusal
controls. Those tests are **not** native Firefox/WebKit crypto or crash evidence.
The full Firefox/WebKit restart/crash matrix remains unverified; subsequent
successful version-transition measurements are documented separately below.
Playwright WebKit on Linux is not Safari.app, and neither it nor any desktop
result establishes physical-device coverage.

Files:
- `scripts/fixtures/private-revocation-browser.ts`: independent native-WebCrypto
  browser fixture using the encrypted-frame candidate's wire types.
- `scripts/test-browser-private-revocation.ts`: local automation and interoperability.
- `scripts/private-revocation-browser-harness.ts`: shared in-memory bootstrap,
  attempted-I/O guards, quiet checks and native fixture calls.
- `scripts/private-revocation-browser-process.ts`: engine dispatch, owned Chromium
  child lifecycle and localhost-only CDP rendezvous.
- `scripts/private-revocation-browser-native.ts`: Linux Firefox/WebKit persistent
  contexts, exact native-process ownership and exit verification.
- `scripts/private-revocation-browser-supervisor.cjs`: native control-pipe
  inheritance and process-only lifecycle records, never fixture/key serialization.
- `scripts/private-revocation-browser-process.test.ts`: process-only exit and
  ownership-refusal controls (not substitute browser coverage).
- `scripts/test-browser-private-revocation-restart.ts`: temporary-profile restart
  and post-restart revocation checks.
- `scripts/private-revocation-browser-crashes.ts`: explicit owned-child crash
  boundaries, issued-receipt and returned-acknowledgement assertions.
- `scripts/test-browser-private-revocation-upgrade.ts`: opt-in three-executable,
  two-consecutive-transition entry point.
- `scripts/private-revocation-browser-upgrade.ts`: measured-version preflight,
  same-disposable-profile migration and acknowledged-state requirements.
- `scripts/private-revocation-browser-version.ts`: bounded profileless version
  measurement from the verified native WebKit executable, never a driver label.

This does **not** port the whole Node implementation into the website. In
particular, its IndexedDB revision check is not the Node outbox's independently
retained rollback anchor. The separate local-array candidate is not exercised
as a browser implementation and its wire format is not interchangeable.

## What passed

- Two browser contexts at the same synthetic origin maintain separate IndexedDB,
  cookies, localStorage and sessionStorage. Canary labels are not keys or grants.
- Each participant generates its own native Ed25519 signing key and local
  AES-GCM key. Fixture private/AES keys are non-exportable; actual export attempts
  are refused. Public keys only are exported for synthetic pin comparison.
- Pairwise AES-GCM frames interoperate with the existing Node protocol.
- Native sender notice signatures pass the **actual Node revocation gate** and
  encrypted device-history commit, using a Node-issued fresh challenge.
- The **actual Node sender outbox** exchanges requests/notices with a native
  browser recipient, verifies its signed receipt and commits sender acceptance.
- Two native browser participants complete the exchange, including a deliberately
  lost receipt after an acceptance with a simulated cleanup failure.
- Both pages close their fixture handles and reload in their original isolated
  contexts. Encrypted pending/revoked state and structured-cloned non-exportable
  CryptoKeys survive that page reload.
- Reconnect uses a new attempt and fresh challenge. Old challenges/receipts,
  duplicate notices/requests/receipts and a forged receipt signature are refused.
- A later successful retry retains `cleanupHistoryUncertain`; zero newly reported
  cleanup failures does not establish that an earlier resource stopped.
- A deliberately aborted IndexedDB commit emits no receipt, leaves the sender
  unconfirmed, and closes the failing handle. Reload shows the last successfully
  saved state, not a falsely acknowledged revocation.
- Stored checkpoint bytes do not expose the fixture participant identifiers,
  pinned keys or cleanup fields checked by the harness.
- The browser process exits after the test.

## Full-process restart results

The combined restart/crash runner passed using **55 distinct Chromium processes**,
including **31 explicit SIGKILL exits**, not pages or reconnects to a surviving
browser. It checks Chromium's own reported
browser PID against the directly spawned child PID. Every normal stop requires
a clean OS exit with code zero and automation disconnect before the same profile
can reopen in a distinct process.

For Firefox/WebKit, Playwright's public persistent-context launcher runs an
owner-only generated Node supervisor. It directly spawns the configured engine
and inherits the native automation pipes unchanged. Before using the context,
Linux `/proc` must prove both ownership links (runner → supervisor → native
browser), a native Firefox/`MiniBrowser` executable within that engine's
installation, the exact disposable profile argument and the expected native
control-pipe argument. A WebKit shell launcher must have `exec`ed `MiniBrowser`;
killing a shell while its browser survives is refused. Non-Linux verification
is explicitly unsupported by this path, not silently weakened.

Before SIGKILL the PID's parent, executable, command line and process birth
identity are rechecked to refuse PID reuse. The supervisor records its actual
child's OS exit event, including code/signal. Clean stops require code zero and
no signal; crash stops require SIGKILL and no exit code. Both native browser and
supervisor PIDs must cease to exist, automation must disconnect, and pages must
close before profile reopen. Supervisor exit alone is insufficient. As with
Chromium, every reopen must yield a previously unseen native browser PID.
These are implemented verification requirements, not measurements of the two
missing engines.

Two participants have separate owner-only temporary profiles and the same
synthetic origin/database name. Their original native CryptoKeys are restored
from browser-managed IndexedDB; they are not exported, copied to Node, recreated,
reconfigured or recovered from participant backups. The harness retains only
synthetic link material and encrypted messages between processes.

Verified cases:

1. Restart both processes with a prepared notice and pending recipient challenge.
   Both encrypted checkpoints, revisions, original public pins and pending state
   match their saved values. The restored recipient key signs a receipt that the
   actual Node verifier accepts.
2. Deliberately lose that receipt, including its simulated cleanup failure.
   Restart both processes again. The recipient stays revoked; the sender stays
   unconfirmed. Neither restart fabricates a receipt or treats absence as success.
3. Retry with a fresh challenge. The restored authority key signs the new notice,
   stale/replayed inputs are refused, and the new receipt can confirm acceptance.
   The first cleanup outcome remains uncertain even though this receipt reports
   zero newly failed cleanups.
4. Restart the terminal accepted/revoked state again. Original keys and encrypted
   state persist, uncertainty remains, and a new request or duplicate receipt
   cannot reopen the terminal intent.
5. Abort a recipient IndexedDB transaction, verify that no receipt is returned,
   then fully stop/restart the process. The last successfully committed pending
   state is restored. A real subsequent commit produces a signed receipt accepted
   by the actual Node outbox; another restart preserves that revocation.
6. A fresh empty profile refuses restore and contains no replacement keys or
   revision records afterward. Restore failure does not silently enroll a device.
7. Fixture-origin localStorage canaries stay in their respective profiles.
   Export refusals and quiet-I/O checks still pass after restoration. A separate
   empty-profile control proves attempted fetch/socket/console activity is detected.

The temporary root and every profile have mode `0700`. The runner reads only
DevTools rendezvous metadata from the profile filesystem, not IndexedDB or key
files. Firefox/WebKit additionally use fresh mode-0700 lifecycle directories
beside the profiles, with mode-0600 PID/exit records and a mode-0700 launcher.
Lifecycle records contain only supervisor/native PIDs and exit status. These
directories are deleted after verified exits; unverified cleanup preserves the
temporary root and reports failure rather than deleting possibly active storage.
Profiles contain browser-managed **synthetic secret state while running**:
non-exportable WebCrypto keys do not make that filesystem operator-inaccessible.
These profiles must not be archived, uploaded, used as backups or treated as an
OS-protected key vault.

Cleanup waits for all owned children to exit before deleting the temporary root,
then verifies its absence. Forced kill is an explicit crash-test operation (or
failure cleanup) and can never count as a successful normal restart. Removal is
not a secure-erasure guarantee.

## Abrupt-process termination measurements

The same command runs the clean cases first and the crash cases separately.
`terminateForTest` sends SIGKILL only to its directly spawned Chromium child,
requires its exit event to report that signal, checks that its actual PID no
longer exists, and waits for automation disconnect. Reopening attaches to a new,
previously unseen PID verified through Chromium. Calling clean `stop` after
explicit termination is a negative control and must fail, not count as clean.

Measured on the Chromium/Linux version above:

| Interruption boundary | Observed restoration | Acknowledgement status |
| --- | --- | --- |
| Sender request before transaction creation | Exact prior checkpoint and revision | No request returned |
| Sender request after transaction completion, before readback/return | Pending attempt and incremented revision; retry interval enforced | No request returned |
| Recipient challenge before transaction creation | Exact prior checkpoint, pending challenge and seen-attempt history | No challenge returned |
| Recipient challenge with writes queued in an actively held transaction | Exact prior state; no partial nonce or seen-attempt update | No challenge returned |
| Recipient challenge after transaction completion, before readback/return | Exact new nonce and consumed attempt restored; replay refused | No challenge returned |
| Sender notice before transaction creation | Exact prior checkpoint; no prepared digest or counter increment | No notice returned |
| Sender notice with writes queued in an actively held transaction | Exact prior pending attempt; no partial preparation | No notice returned |
| Sender notice after transaction completion, before readback/return | Exact prepared digest and bound challenge restored; duplicate preparation refused | No notice returned |
| Recipient receive before transaction creation | Exact prior pending state | No receipt returned |
| Recipient receive with writes queued in an actively held transaction | Exact prior pending state; no partial revocation | No receipt returned |
| Recipient receive after transaction completion, before readback/signing | Revoked, cleanup failure recorded, sender still pending | No receipt returned |
| Recipient receipt signed locally, before encryption/return | Revoked, no fabricated sender acceptance; duplicate refused | Signed locally but never issued |
| Recipient immediately after an encrypted signed receipt returned | Original key, exact returned status, changed committed checkpoint, revocation and replay refusal retained | Issued receipt verifies through the actual Node verifier |
| Sender accept before transaction creation | Exact prior pending checkpoint; issued receipt can still be accepted | Sender operation never returned |
| Sender immediately after accept returned true | Accepted state and cleanup-history uncertainty retained | Already acknowledged |
| Independent sender accept after transaction completion, before readback/return | Accepted state; duplicate receipt/new request refused | Sender operation never returned; recipient receipt already issued |
| Both participants with committed pending challenge, then with prepared notice | Exact pending state restored; stale challenge/notice refused at `expiresAt` and `expiresAt + 1` | No receipt or sender acceptance issued |
| Fresh attempt/challenge after expired-state restoration | New attempt, nonce and digest; original delivery and replay history retained; receipt and sender acceptance survive immediate termination | Issued receipt verifies through Node; returned acceptance remains strict |

The active-transaction barrier queues repeated IndexedDB reads to prevent
auto-commit while the runner observes the boundary. Other barriers park before
transaction creation, after `oncomplete`, or after signing. They are explicit
test-only hooks, not timing sleeps or evidence of every possible interruption
point. Issued-receipt and returned-acceptance cases perform no further page
round-trip, storage probe or graceful-close call before SIGKILL. Their final
operation response includes only synthetic output, status and I/O counts.

Challenge interruptions start with an already-used earlier attempt and pending
challenge. Every restore still refuses that earlier request. Nonces from the
parked candidates and subsequent returned challenges must all differ; only a
committed challenge consumes its attempt. Notice interruptions compare the exact
proposed digest and challenge with restored protocol metadata, and increment the
prepared counter only after commit. A later returned notice's digest is also
checked independently against SHA-256 of its canonical bytes. Synthetic-only
inspection hooks expose proposed protocol metadata while parked, not keys,
delivery frames, signed receipts or successful operation returns. These probes
do not turn interrupted challenge/notice operations into acknowledgements.

Expiry cases use separate disposable participant profiles and explicit synthetic
operation times to model downtime across the validity boundary, without sleeping
or changing the host clock. They first restore a sender attempt with no prepared
digest and a matching recipient challenge; then restore a prepared sender notice
and its matching recipient challenge. Refusals exactly at expiry and one
millisecond later preserve status, encrypted checkpoint bytes, revision, clock,
pending challenge/digest and seen-attempt history. The committed-state inspection
decrypts a fresh IndexedDB read inside the browser, without exporting keys.
Recovery creates a genuinely new attempt and nonce with a new validity interval,
not a relabelled old frame. The expired notice cannot consume this fresh challenge.
The fresh issued receipt and returned sender acceptance are each followed
immediately by owned-child SIGKILL, then strict acknowledged-state restoration.

Every issued receipt is signature-checked. Loss of its acknowledged revocation,
or of a returned sender acceptance, fails with a fixed **UNSAFE** finding; restore
failure or changed keys on those acknowledged paths is also unsafe. Negative
controls deliberately give the comparison a contradictory acknowledged status
and require that unsafe classification. Assertions do not accept rollback merely
because an operation was interrupted. Unacknowledged operations are identified
separately: before commit they restore the prior state; after commit they restore
the new state, even if no output was delivered.

Lost-receipt retries use fresh attempts/challenges. Replay and forged-receipt
controls remain active. The first interrupted revocation records one simulated
cleanup failure; subsequent zero-new-failure receipts do not clear the sender's
`cleanupHistoryUncertain`. No real resource is involved.

Six additional disposable profiles independently delete or corrupt each stored
AES state key, signing-key pair and link key. After explicit termination, restore
must refuse. The damaged record remains missing or retains its corrupt marker,
and checkpoint/revision are unchanged: no replacement keys or automatic
enrollment. The existing empty-profile restore refusal also remains.

These are bounded browser-process crash observations, **not power-loss/fsync
guarantees**, independent rollback protection, whole-machine crash testing,
physical-device evidence, or operator-inaccessible privacy.

## Opt-in browser-version upgrade check

`scripts/test-browser-private-revocation-upgrade.ts` is a separate, opt-in
Linux command. It requires **three already installed, compatible versions of the
same engine**, not profile directories. It never installs a browser, copies a
profile or opens an existing user profile:

```sh
node --import tsx scripts/test-browser-private-revocation-upgrade.ts chromium \
  --from /absolute/path/to/older/chromium \
  --via /absolute/path/to/middle/chromium --to /absolute/path/to/newer/chromium
node --import tsx scripts/test-browser-private-revocation-upgrade.ts firefox \
  --from /absolute/path/to/older/firefox \
  --via /absolute/path/to/middle/firefox --to /absolute/path/to/newer/firefox
node --import tsx scripts/test-browser-private-revocation-upgrade.ts webkit \
  --from /absolute/path/to/older/pw_run.sh \
  --via /absolute/path/to/middle/pw_run.sh --to /absolute/path/to/newer/pw_run.sh
```

Paths above are examples, not bundled installations. Firefox/WebKit must be
compatible with the installed Playwright native-pipe protocol; an executable
existing on disk is not sufficient. Chromium must support the existing owned
CDP lifecycle. The runner probes all three executables in separate empty disposable
profiles and requires verified clean native exit for each. It compares measured
numeric browser versions and refuses equal versions (including different paths
to the same installation), reverse transitions and unrecognised versions.
Chromium/Firefox use the native protocol-reported version. Playwright WebKit's
`browser.version()` is a **driver constant**, so it cannot measure a native
upgrade. After verifying the native process identity, the lifecycle instead
executes that exact native WPE MiniBrowser binary with `--version`, no shell or
profile argument. Its bounded, output-limited child must exit successfully and
its PID must be absent. Only strict `WPE WebKit x.y.z (...)` output is accepted;
no manifest, user agent or driver-label fallback is allowed. Unverified version
child exit preserves profile-cleanup uncertainty. Every WebKit launch repeats
the measurement, including participant restores, and the runner requires the
same measured version as preflight.
Both `from < via` and `via < to` must hold before initializing participants.
Different archive revisions with the same measured native version are refused.
No-argument invocation, the former two-path syntax, or missing
executables fails explicitly with nonzero exit; unavailable `from`, `via` and `to`
versions are identified separately. Incompatible launches are failures, not
skips or substitution with the available version.

After preflight, the runner:

1. Creates independent sender/recipient mode-0700 profiles under a new
   mode-0700 temporary root. Under the older version only, it generates native
   non-exportable keys and configures synthetic revocation.
2. Issues a receipt with one simulated cleanup failure but deliberately does
   not give it to the sender. A fresh retry issues a signature-verified receipt
   with zero **new** failures, which the sender acknowledges. The saved sender
   remains `accepted` with `cleanupHistoryUncertain`; the recipient is revoked.
3. Saves public pins, encrypted checkpoint bytes and status/revisions only in
   harness memory as the original baseline. It requires clean native process
   exit, absent owned PIDs, disconnected automation and closed pages before
   reopening the **same disposable profiles in place**, first under `via`.
4. Uses restore-only mode (no reconfiguration, key enrollment or backup).
   Requires original public pins, exact acknowledged state/checkpoints,
   non-exportability, retained cleanup-history uncertainty, and refusal of
   old/duplicate requests, challenges, notices and receipts. Refusals must not
   change the terminal encrypted records. Restore/key/state/replay failures
   after either transition produce a fixed **UNSAFE** result with the failing
   boundary/stage and nonzero exit.
5. After clean `via` participant exits, absent owned PIDs, disconnected automation
   and closed pages, reopens those **same two profiles again**, now under `to`,
   and repeats every restore and replay assertion. Both boundaries compare
   directly to the **original** pins and acknowledged baseline, never a newly
   trusted intermediate baseline. There is no reinitialization between upgrades.
6. Requires quiet fixture I/O throughout and clean final-version exit. A complete
   pass requires nine distinct owned profile-bearing native PIDs: three empty
   preflight probes plus sender/recipient on each of three versions. WebKit also
   requires nine clean profileless native-version probes. Failure
   cleanup tries every owned process independently. It removes the temporary
   root only after verified exits, checks its absence, and reports failure while
   preserving possibly active profiles if process cleanup cannot be verified.

All restart isolation, synthetic-secret handling and no-secure-erasure caveats
in this document apply. There is no fixture server, application startup, real
account, wallet, cloud object, profile archive or key export. Profiles must
never be archived/uploaded or replaced with real browser profiles. No rollback
to the old browser is attempted after a newer version has touched the profile.
This is not a database downgrade-compatibility check or independent rollback
protection. Historical commands in the sections below used the former two-path
CLI at the time of measurement; they are records, not current runnable examples.
They must not be relabelled as repeated-upgrade passes.

**Initial measurement status (2026-10-30, superseded by the measurements below):**
the initial executable search found only Chromium 152.0.7977.64, so that run
established no native version-transition PASS. A subsequent system-store search
found an already-installed older Chromium. Later successful Chromium, Firefox
and WebKit measurements are recorded below. The separate same-version restart
results above do not establish upgrade durability. The upgrade runner's
unit controls cover argument/version refusal, missing executables,
acknowledged-state/pin/uncertainty comparisons and process-cleanup gating; those
are not migration measurements. Mock transition controls also cover restore-only
ordering, failed source exits, refused replays and preservation of the temporary
root after a restoration launch with unverified cleanup:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-revocation-browser-upgrade.test.ts \
  scripts/private-revocation-browser-upgrade-flow.test.ts \
  scripts/private-revocation-browser-process.test.ts
```

All 22 focused controls passed. A separate native negative control launched the
available Chromium through two distinct executable wrappers, verified both
clean exits and correctly returned nonzero for identical measured versions.
It did not initialize participants or perform a version transition.

### Earlier failed Firefox and Playwright WebKit upgrade attempts (2026-10-30)

**Historical result: both FAIL; these candidate pairs remain failed.** These
attempts used Linux and the project's installed `playwright-core` 1.64.1.
Neither attempt reached participant initialization or acknowledged revocation,
so none of the required original-pin, retained-uncertainty, terminal-checkpoint
or replay-refusal assertions were measured across a version transition.

Initially, both configured engine executables were absent. Separate invocations
using absent `from` and `to` paths returned exit **1** for each engine:

```text
firefox upgrade: FAIL (from and to version executable unavailable; no version-transition coverage)
webkit upgrade: FAIL (from and to version executable unavailable; no version-transition coverage)
```

To investigate beyond missing installations, published Ubuntu 24.04 x86-64
Playwright archives were downloaded into a fresh temporary
`/tmp/wnsp-upgrade-engines-*` directory, outside the repository. Older build
identifiers came from `playwright-core` 1.55.0's published `browsers.json`;
newer identifiers came from the installed 1.64.1 manifest. Manifest labels are
not substituted for versions measured through a compatible running browser.

| Engine | Older candidate | Newer candidate | Actual observation | Upgrade result |
| --- | --- | --- | --- | --- |
| Firefox | build 1490, manifest 141.0 | build 1555, manifest 157.0 | Both native executables independently reported `Mozilla Firefox 141.0` and `Mozilla Firefox 157.0` with `--version` after supplying host libraries. The older build rejected the installed driver's native-pipe protocol. Neither version was measured by the runner's connected-browser preflight. | **FAIL**, exit 1 at `from version compatibility probe` |
| Playwright WebKit | build 2203, manifest 26.0 | build 2370, manifest 27.2 | No actual running version measured. Unmodified launchers failed on missing `libglib-2.0.so.0` (2203) / `libgstreamer-1.0.so.0` (2370). A direct native-loader diagnostic with a targeted host library path still failed on missing `libgtk-4.so.1` for both. | **FAIL**, exit 1 at `from version compatibility probe` |

The Firefox native-pipe diagnostic reported:

```text
Found property "<root>.viewport.isMobile" - false which is not described in this scheme
```

This is an incompatible protocol, not evidence that Firefox lost revocation.
The WebKit loader failures likewise provide no evidence about storage migration.
Merely downloading two ascending manifest-labelled builds did not satisfy the
requirement for two native-pipe-compatible versions. No driver protocol,
ownership assertion, shutdown requirement or revocation assertion was weakened.

The separate runner commands were:

```sh
# ENGINES denotes only the fresh temporary engine-download directory above.
node_modules/.bin/node --import tsx scripts/test-browser-private-revocation-upgrade.ts firefox \
  --from "$ENGINES/firefox-1490/firefox/firefox" \
  --to "$ENGINES/firefox-1555/firefox/firefox"
node_modules/.bin/node --import tsx scripts/test-browser-private-revocation-upgrade.ts webkit \
  --from "$ENGINES/webkit-2203/pw_run.sh" \
  --to "$ENGINES/webkit-2370/pw_run.sh"
```

Firefox was retried with `LD_LIBRARY_PATH` limited to resolved library directories
from the installed Nix WebKitGTK MiniBrowser's `ldd` output, excluding `glibc`
directories, plus installed ALSA 1.2.14. An attempted path including Nix libc
failed with a stack-smashing diagnostic and was rejected. The diagnostic
`--version` checks did not use participant profiles. WebKit's bundled wrapper
overwrites the inherited library path; archives and launchers were not modified.
No system packages or project dependencies were changed.

Every runner launch used its own newly created, mode-0700 synthetic probe
profile. No real profile was opened, copied, archived or uploaded. Firefox's
failed-probe diagnostic showed a zero process exit; the runner reported no
unverified-cleanup warning. After the attempts, no runner-created
`wnsp-revocation-upgrade-*` root or downloaded-engine process remained. No
participant profile was reused, and no newer-version restore was attempted.
These failed launches do not establish the required clean-exit-before-reuse
contract for a successful transition.

Later runs used different candidates and the host setup below. These earlier
missing/incompatible-version results are not converted to passes.

### Native Chromium version-transition measurement (2026-10-30)

**PASS: Linux Chromium 140.0.7339.16 → 152.0.7977.64.** Both executables were
already installed; no browser download, package installation or runner change
was needed. The older version was found outside `PATH` in the Nix system store.
The versions below were reported by the actual launched browsers during the
runner's independent compatibility probes and checked again for each
participant launch, not inferred from executable names.

| Role | Absolute executable supplied | Measured native version |
| --- | --- | --- |
| Older (`--from`) | `/nix/store/d7y5039fgn5432kgkn0cv09hda4a7nxz-playwright-chromium-cjk-1.55.0-1187/chrome-linux/chrome` | 140.0.7339.16 |
| Newer (`--to`) | `/repl/tools/bin/chromium` | 152.0.7977.64 |

Command executed from the project root:

```sh
node --import tsx scripts/test-browser-private-revocation-upgrade.ts chromium \
  --from /nix/store/d7y5039fgn5432kgkn0cv09hda4a7nxz-playwright-chromium-cjk-1.55.0-1187/chrome-linux/chrome \
  --to /repl/tools/bin/chromium
```

The command exited **0** and reported:

```text
chromium 140.0.7339.16 -> 152.0.7977.64: PASS (6 distinct owned native processes; clean exit before reopen; original key pins/non-exportability, acknowledged state, replay refusals and cleanup-history uncertainty retained; quiet synthetic fixture; disposable profiles deleted; not Safari.app or physical-device coverage)
```

| Check | Native result |
| --- | --- |
| Compatibility and ascending versions | PASS: both empty-profile probes launched successfully; measured target version strictly exceeded source version. |
| Native process lifecycle | PASS: six distinct directly owned browser PIDs (two probes, two older participants, two newer participants). Every clean stop required OS exit code `0`, no signal, absent owned PID, disconnected automation and closed pages. Both older participant processes exited before their profiles reopened under the newer executable. |
| Acknowledged state | PASS: restore-only reopening preserved exact sender/recipient status, revisions and encrypted checkpoint bytes. Sender remained accepted; recipient remained revoked. No reconfiguration or replacement enrollment occurred. |
| Original keys | PASS: original public pins matched after migration; restored browser-managed native CryptoKeys remained non-exportable, including actual refused export attempts. No private-key export or profile copy was used. |
| Replay refusal | PASS: a new terminal sender request, both old receipts, both challenges reused for notice creation, both requests reused for recipient challenges and both notices reused for receive were refused. Status and encrypted checkpoints remained unchanged after all nine refusals. |
| Cleanup uncertainty | PASS: an initial signed receipt reported one simulated cleanup failure and was deliberately withheld from the sender. A fresh retry's signature-verified receipt reported zero new failures and was accepted. `cleanupHistoryUncertain` stayed true across the upgrade; zero new failures did not erase the earlier uncertainty. |
| Isolation and removal | PASS: only newly created mode-`0700` temporary root/profiles were used. The fixture remained quiet under its I/O guards. All owned processes exited and the temporary root was deleted, with its absence verified. No profiles were archived or retained. |

This is a genuine two-version transition of the same disposable profiles in
place, not a same-version control or page reload. The checks used only synthetic
participants, in-memory fixture delivery and loopback automation; no application
server, real profile, account, key backup, wallet or production service was used.
The fixture's simulated cleanup failure does not measure any real resource.

This result covers **only this Linux Chromium pair and this bounded fixture**.
It does not establish Firefox/WebKit/Safari.app migration, physical-device
coverage, power-loss durability, secure erasure, independent rollback protection,
operator-inaccessible keys or permission to activate real-user privacy features.
No downgrade was attempted after the newer browser touched the profiles.

Playwright WebKit is **not Safari.app**. A passing desktop Chromium pair
establishes neither Safari.app nor physical iOS/Android device coverage,
power-loss durability, operator-inaccessible keys or real resource cleanup.

### Successful Firefox and Playwright WebKit upgrade measurements (2026-10-30)

Both commands ran independently on Linux x86-64 using the project's
`playwright-core` **1.64.1** and Node **22.23.4**. Engine archives were downloaded
from `https://cdn.playwright.dev/dbazure/download/playwright/builds/ENGINE/BUILD/ENGINE-ubuntu-24.04.zip`
into a fresh `/tmp/wnsp-upgrade-engines-*` directory, outside Git. Build identifiers
were selected from published Playwright manifests; actual versions below were
measured independently of those manifest labels.

| Engine | From native build/version | To native build/version | Result |
| --- | --- | --- | --- |
| Firefox | build 1543 / **155.0**, native protocol | build 1555 / **157.0**, native protocol | **PASS**, exit 0, six distinct owned profile-bearing native processes |
| Playwright WPE WebKit | build 2336 / **2.53.3**, verified native `--version` | build 2370 / **2.55.0**, verified native `--version` | **PASS**, exit 0, six distinct owned profile-bearing native processes plus six clean profileless version probes |

Both full runs required, without weakening any assertion:

- Native-pipe compatibility for both builds and strictly ascending actual
  versions; two separate empty probe profiles, not participant profiles.
- Older-version sender/recipient initialization only; distinct original public
  key pins and native non-exportable keys.
- A lost receipt with a simulated cleanup failure, followed by a fresh,
  signature-verified receipt with zero new failures and sender acknowledgement.
  That retry did **not** clear `cleanupHistoryUncertain`.
- Verified clean native exits, absent owned browser/supervisor PIDs, disconnected
  automation and closed participant pages **before** newer-version profile reuse.
- Restore-only reopening of the same synthetic profiles; no key enrollment,
  reconfiguration, backup, export or replacement.
- Exact acknowledged sender/recipient status and encrypted checkpoint equality,
  original pins and non-exportability after restore.
- Refusal of fresh post-acceptance requests and old/duplicate requests,
  challenges, notices and receipts; unchanged terminal encrypted records after
  those refusals.
- Quiet synthetic fixture I/O, clean newer-version exits and verified removal
  of every runner-created temporary profile root.

#### Failed candidates and version-reporting correction

WebKit build **2311** failed the installed native-pipe protocol with
`Page.overrideSetting: Unknown setting: PushAPIEnabled`. It remains a **FAIL**;
no participant state was initialized.

Builds **2359 → 2370** both actually report WPE WebKit **2.55.0**. The corrected
runner independently launched and cleanly stopped both, then returned **FAIL**,
exit **1**, at `distinct ascending measured versions`, before initialization.
Different archive revisions do not establish a version upgrade.

An initial **2336 → 2370** attempt also failed at the ascending-version check
because Playwright's API returned its fixed **27.2** for both installations.
Inspection of the installed driver's WebKit `version()` implementation confirmed
that it returns a constant rather than querying the native engine. The corrected
runner uses the verified native executable as described above; it does not
substitute a manifest label or relax ordering. Build 2336 actually reports
**2.53.3**, while 2370 reports **2.55.0**. The later full passing run was a new
run with fresh synthetic profiles. None of these numbers describes Safari.app.

#### Linux host setup and exact runner commands

No project dependency, system package or original downloaded launcher was
changed. Firefox used host library directories resolved by `ldd` from the
installed Nix WebKitGTK 2.50.4 MiniBrowser, **excluding all `glibc` directories**,
plus installed ALSA **1.2.14**.

Headless WebKit uses **WPE**, not GTK. Its host library path used that same
resolved base, plus installed ICU **74.2**, Flite **2.2**, GStreamer and
base/bad plugins **1.26.11**, libxml2 **2.13.3**, SQLite **3.46.0** and
libevent **2.1.12**. Bundled WPE `lib` and `sys/lib` paths come first. Host
dependency checks and real native launches succeeded; no engine assertion was
skipped. GTK-only diagnostics from earlier failed attempts do not describe
this successful headless path.

The original WebKit shell chain both discards inherited `LD_LIBRARY_PATH` and
leaves a launcher shell above MiniBrowser. Each downloaded WebKit installation
therefore received an **additional disposable** mode-0700
`wnsp-native-wpe.sh` at its root, containing exactly:

```sh
#!/usr/bin/env bash
set -eu
ROOT="$(cd -- "$(dirname -- "$0")" && pwd -P)/minibrowser-wpe"
export WEBKIT_EXEC_PATH="$ROOT/bin"
export WEBKIT_INJECTED_BUNDLE_PATH="$ROOT/lib"
export WEBKIT_INSPECTOR_RESOURCES_PATH="$ROOT/share"
export LD_LIBRARY_PATH="$ROOT/lib:$ROOT/sys/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export WEBKIT_FORCE_COMPLEX_TEXT=1
exec "$ROOT/bin/MiniBrowser" "$@"
```

This wrapper preserves the host libraries and `exec`s the unchanged native WPE
binary. It does not fabricate a version, alter protocol flags or touch a
profile. The lifecycle still verifies `/proc` identity, exact supervisor-child
ownership, the installation directory, `--inspector-pipe` and exact profile
argument.

With `ENGINES` denoting only the new temporary download directory and
`FIREFOX_HOST_LIBS` / `WEBKIT_HOST_LIBS` denoting the selected host library paths
above, the successful commands were:

```sh
LD_LIBRARY_PATH="$FIREFOX_HOST_LIBS" \
  node_modules/.bin/node --import tsx scripts/test-browser-private-revocation-upgrade.ts firefox \
  --from "$ENGINES/firefox-1543/firefox/firefox" \
  --to "$ENGINES/firefox-1555/firefox/firefox"

LD_LIBRARY_PATH="$WEBKIT_HOST_LIBS" \
  node_modules/.bin/node --import tsx scripts/test-browser-private-revocation-upgrade.ts webkit \
  --from "$ENGINES/webkit-2336/wnsp-native-wpe.sh" \
  --to "$ENGINES/webkit-2370/wnsp-native-wpe.sh"
```

Measured main-executable SHA-256 values (not whole-release/build attestations):

| Native executable | SHA-256 |
| --- | --- |
| Firefox build 1543 | `062272ac4d851eade5b75db2dc7c14569d96cb3ca38f949337cdc1b74367e35b` |
| Firefox build 1555 | `1f637a7cfe8f1a3ec814a7da7e38c360a3e3c39553b8c7245ac5d6643fd495eb` |
| WPE MiniBrowser build 2336 | `beba1f80ba86e4e06d7b6df0041b1034614b5b94a3e7235103cdc8a78118cef7` |
| WPE MiniBrowser build 2370 | `cabd927f18f32bc22280fc5f730b84d035dd2bfb71cb53fad3ed1c3e2f3de5ef` |

All **37** focused refusal/lifecycle controls passed:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-revocation-browser-version.test.ts \
  scripts/private-revocation-browser-upgrade.test.ts \
  scripts/private-revocation-browser-upgrade-flow.test.ts \
  scripts/private-revocation-browser-process.test.ts
```

These include constant-driver-version versus native-version controls, native
version parsing, failed version-child exits, unverified PID absence, changed
versions on restore, failed source shutdown, changed pins/state and replay
acceptance. A focused strict TypeScript check of these entry points and their
imports also passed. Mock controls are not native transition evidence; the
independent commands above supply that evidence.

No real profiles, files, accounts, credentials, wallets or cloud objects were
opened or copied. All profiles were disposable mode-0700 synthetic profiles,
never archived/uploaded. No runner profile roots or downloaded-engine processes
remained after the runs; temporary engine downloads and launch wrappers were
removed afterward.

**Limits:** this is one bounded Linux Firefox transition and one bounded Linux
Playwright WPE WebKit transition, not the full crash matrix, Safari.app,
physical iOS/Android devices, power-loss/fsync durability, rollback protection,
secure erasure, actual remote-resource cleanup, independently trusted client
delivery or completion of the overall operator/AI-inaccessible privacy goal.

### Profileless native version process controls

Run the real-process negative controls with:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project process-controls \
  scripts/private-revocation-browser-version-process.test.ts
```

These require Linux `/proc` and a working `cc` C compiler. They compile the
non-secret `scripts/fixtures/private-revocation-version-process.c` into a private
temporary directory, not the repository. The executable is **not a browser**.
No real profiles, participant material, browser installation or application
service is used. Compilation failure fails the controls rather than counting
as coverage.

The full regression run schedules these controls and the XML-parser process
checks in a serial phase after general CLI tests. This prevents competing
subprocess workloads from consuming their wall-clock budgets; compilation,
native-process and parser deadlines remain unchanged.

The controls observe real `execFile` children without replacing their callbacks
or changing the production five-second deadline, SIGKILL or 4096-byte limits.
For successfully spawned children they require actual exit and close events, matching recorded/spawned PIDs and
independently verified PID absence. A clean-output positive control is paired
with stalled, nonzero-exit, malformed-output and oversized stdout/stderr cases.
Plausible WPE version text cannot rescue a failed probe. Oversized-output
fixtures ignore SIGPIPE so closing their pipes cannot substitute for the
required kill outcome.

Two further controls replace only Playwright's connection with a process
adapter: the production native launcher, supervisor, `/proc` ownership checks,
version subprocess and cleanup run against the disposable stand-in executable.
They inject a still-present or permission-denied **absence verdict** for the
version PID (not a simulated subprocess exit), require
`BrowserCleanupUnverified` to cross the native launch boundary, and confirm the
upgrade runner preserves its temporary root and stops before a second launch,
profile reuse or participant initialization. After restoring the real absence
check, the tests verify all owned PIDs are gone before removing preserved roots.

Unavailable-program controls use separate disposable copies: one is removed
before probing, and one has all executable permission bits removed. Real
`execFile` calls must produce `ENOENT` or `EACCES`, close promptly without a spawn
event or owned PID, and reject without accepting a version. Observation handles
the error event explicitly; no rejected `events.once` observation or unhandled
spawn error is used as evidence of refusal.

The same failures are injected immediately before `execFile`, after real native
ownership verification, to exercise native-launch cleanup and both the `from`
and `to` upgrade compatibility stages. Every already-owned stand-in browser and
supervisor must exit and have an absent PID; lifecycle metadata must be removed.
Native-launch refusal leaves the caller-owned, empty profile intact. Upgrade
refusal deletes the safely cleaned disposable root, reports only its fixed
failure stage, and never initializes participants, reopens profiles or reports
success. The stand-in's profile-bearing mode handles SIGTERM with a zero exit
solely to support the clean source stop before the `to` failure; it does not
model browser shutdown or storage durability.

These are **process controls, not browser migration evidence**. They do not
establish WebKit pipe compatibility, browser storage behavior, version-transition
success, Safari.app behavior or physical-device coverage. The independent
browser measurements above retain their separate scope.

### Two consecutive native upgrade measurements (2026-10-30)

The extended runner was exercised on Linux x86-64 with `playwright-core` 1.64.1
and Node 22.23.4. **There is no all-engine repeated-upgrade PASS.**

| Engine / candidate chain | Actual native versions | Result |
| --- | --- | --- |
| Chromium, installed 1187 → downloaded 1194 → installed system browser | **140.0.7339.16 → 141.0.7390.37 → 152.0.7977.64** | **PASS**, exit 0; nine distinct owned native processes |
| Firefox, downloaded 1538 → 1543 → 1555 | **153.0 → 155.0 → 157.0** | **PASS**, exit 0; nine distinct owned native processes |
| Playwright WPE WebKit, downloaded 2336 → 2370 → 2386 | **2.53.3 → 2.55.0 → 2.55.0** | **FAIL**, exit 1 at ascending-version preflight; the second boundary is not an upgrade |

For **each passing chain**, the same two newly generated, owner-only synthetic
profiles went through both upgrades in place. Only the first version initialized
keys and policy. Before either boundary, both participants' owned native
processes exited cleanly, their PIDs were absent, automation disconnected and
pages closed. Each reopen used a previously unseen native PID.

At **both** boundaries, restore-only opening preserved original public pins,
non-exportable keys (including actual refused exports), the original exact
acknowledged status/revisions and encrypted checkpoint bytes. The sender stayed
accepted, the recipient stayed revoked, and `cleanupHistoryUncertain` stayed
true despite the retry receipt reporting zero new failures. All nine terminal
request/challenge/notice/receipt refusals were repeated at each boundary, and
the resulting encrypted records still matched the original baseline. No
intermediate result became a replacement trust baseline. Final native exits,
quiet fixture I/O and deletion/absence of the temporary profile root were
required for PASS. These are bounded synthetic-fixture observations, not a
general guarantee about every browser release.

The successful commands were:

```sh
# ENGINES was $PWD/generated-artifacts/repeated-upgrade-engines, ignored by
# both Git and deployment packaging. It contained downloaded engines only,
# never copied or archived participant profiles.
ENGINES="$PWD/generated-artifacts/repeated-upgrade-engines"
env -u LD_LIBRARY_PATH node_modules/.bin/node --import tsx \
  scripts/test-browser-private-revocation-upgrade.ts chromium \
  --from /nix/store/d7y5039fgn5432kgkn0cv09hda4a7nxz-playwright-chromium-cjk-1.55.0-1187/chrome-linux/chrome \
  --via "$ENGINES/chromium-141/wnsp-native-chrome.sh" \
  --to /repl/tools/bin/chromium

LD_LIBRARY_PATH="$FIREFOX_HOST_LIBS" node_modules/.bin/node --import tsx \
  scripts/test-browser-private-revocation-upgrade.ts firefox \
  --from "$ENGINES/firefox-1538/firefox/firefox" \
  --via "$ENGINES/firefox-1543/firefox/firefox" \
  --to "$ENGINES/firefox-1555/firefox/firefox"
```

Chromium 1194 came from
`https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium/1194/chromium-linux.zip`.
Firefox and WebKit used the Ubuntu 24.04 archive URL pattern documented above;
the newer WebKit 2386 candidate came from the published
`playwright-core` 1.65.0-alpha-2026-10-30 manifest. Manifest versions and archive
revisions were never substituted for measured native versions.
`FIREFOX_HOST_LIBS` used the same resolved MiniBrowser dependency base and ALSA
1.2.14 described above.

Downloaded Chromium's additional mode-0700 launcher left the native binary
unchanged. It computed that same `ldd`-resolved host base (excluding glibc), set
`LD_LIBRARY_PATH` to installed **NSPR 4.35, NSS 3.90, CUPS 2.4.7, ALSA 1.2.14**
library directories followed by that base, and
`exec`ed `"$ROOT/chrome-linux/chrome" "$@"`, with `ROOT` its own installation
directory. The runner itself had no inherited `LD_LIBRARY_PATH`, so the two
Nix-packaged versions retained their own dependency closure. Chromium's native
browser-reported PID still had to equal the directly owned child PID.

#### Failed candidates remain failed

The WebKit command below independently launched and cleanly stopped **three**
compatible empty-profile native browsers and their three profileless version
children, then refused the non-ascending final pair before initializing any
participant:

```sh
LD_LIBRARY_PATH="$WEBKIT_HOST_LIBS" node_modules/.bin/node --import tsx \
  scripts/test-browser-private-revocation-upgrade.ts webkit \
  --from "$ENGINES/webkit-2336/wnsp-native-wpe.sh" \
  --via "$ENGINES/webkit-2370/wnsp-native-wpe.sh" \
  --to "$ENGINES/webkit-2386/wnsp-native-wpe.sh"
# exit 1:
# webkit upgrade: FAIL (distinct ascending measured versions; incompatible or failed version check; details suppressed)
```

`WEBKIT_HOST_LIBS` and the installation-local `exec` wrappers were exactly the
WPE setup documented above. Earlier chains **2328 → 2336 → 2370** and
**2336 → 2349 → 2370** also failed the ascending-version check: 2328, 2336 and
2349 all reported **2.53.3**, despite different archive revisions (2328 and
2336 even had identical main-executable hashes). **2317 → 2336 → 2370** failed
the `from version compatibility probe`. A separate profileless diagnostic
reported 2317 as 2.53.3, not a third distinct version. No assertion, native-pipe
protocol, driver version, ownership check or version comparison was weakened
to turn any of these results into a pass. **Repeated WebKit migration is
unverified**; its earlier single-transition PASS does not fill that gap.

Two additional Chromium-engine candidates used Google Chrome for Testing
archives from
`https://storage.googleapis.com/chrome-for-testing-public/VERSION/linux64/chrome-linux64.zip`,
with unchanged binaries and installation-local host-library `exec` wrappers:

- **140.0.7339.16 → 152.0.7977.64 → 156.0.8078.4** passed the three independent
  version probes and first migration, but returned **UNSAFE**, exit 1, on the
  acknowledged **sender restore at boundary 2**. A fresh rerun with finer fixed
  stage labels reproduced that result.
- **140.0.7339.16 → 149.0.7827.55 → 152.0.7977.64** returned **UNSAFE**, exit 1,
  within the acknowledged restore/replay stage at **boundary 1**.

These are **not passes**, and a failed restore is not proof that revoked access
was restored. The cause was not established; the coarse first candidate's
result must not be described as observed acceptance rollback or key replacement.
Both used fresh profiles, not a downgrade/retry of previously upgraded storage.
Earlier setup attempts failed at source/target compatibility probes: globally
inherited host libraries interfered with the Nix source; the downloaded target
initially lacked NSPR/NSS/CUPS; newer Nix NSPR/NSS dependencies pulled a `librt`
requiring a host-incompatible glibc ABI. Scope-local, coherent older dependencies
resolved startup only, **not** the subsequent acknowledged-restore failures.
Missing `from`, `via`, and `to` paths were also exercised and returned exit 1,
explicitly naming all three unavailable roles without launching a browser.

Additional unchanged main-executable hashes (not whole-release attestations):

| Native executable | SHA-256 |
| --- | --- |
| Chromium build 1194 | `85918a9937192b78da8edb51c38a7af4920ac6bd9ba19939ecb0bb724d5a1a95` |
| Firefox build 1538 | `26e4198abe0dfb93c339239297008b1319711575d8cbae8e2d5122d2017b29a1` |
| Chrome for Testing 149.0.7827.55 (UNSAFE candidate) | `2d18db9d8608b052b6a552ee00ec1e830f93692e928b65ecc67d693bd33fe801` |
| Chrome for Testing 156.0.8078.4 (UNSAFE candidate) | `377a9fc07b495c3b8d0ab8ec1fdfd153641759f9756fea34d8dfce4de82f5025` |
| WPE MiniBrowser build 2349 (equal-version refusal) | `6e5b76438ad1e65be1d350cd3be34e6a7163b6398ba28736b443d6c2311f5dda` |
| WPE MiniBrowser build 2386 (equal-version refusal) | `6e22086377abedc4d7dc18aa891a7a0533adf578f15e20888e2970c5910146b8` |

After synchronization with the separate process-only version controls,
all **five** files below passed **138** controls, including both
boundaries for all three mocked engines, unsafe
state/pin/uncertainty/checkpoint changes, replay acceptance or mutation, reused
PIDs, failed source exits/closed-page checks, restore-cleanup uncertainty, and
incompatible or equal/reversed final builds. A focused strict TypeScript check
including the process-only controls also passed. The incoming process-only
callers now supply the required distinct `via` executable, so their
cleanup-uncertainty checks reach native launch instead of failing argument
preflight. Removed/non-executable races cover all three probes, and a failed
final probe requires verified exits of both earlier probe processes.
These controls are not native migration evidence.

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server --project process-controls \
  scripts/private-revocation-browser-version.test.ts \
  scripts/private-revocation-browser-version-process.test.ts \
  scripts/private-revocation-browser-upgrade.test.ts \
  scripts/private-revocation-browser-upgrade-flow.test.ts \
  scripts/private-revocation-browser-process.test.ts
```

All runner-created profile roots were removed only after verified owned exits;
no downloaded-engine process or runner profile root remained. Downloaded
engines and launchers were removed after measurement; no browser dependency
or system package was installed or changed. No real profile was opened, copied,
archived or uploaded. No application, account, wallet, private file, physical
resource or real privacy feature was activated. None of this establishes
Safari.app or physical-device coverage, power-loss/fsync durability, secure
erasure, operator-inaccessible keys or real resource cleanup.

## Isolation and negative controls (all runners)

No application/fixture HTTP server, application startup, application imports,
real accounts or credentials, private files, wallets, calls, cloud objects or
production endpoints are used. The restart browser has a loopback-only DevTools
control endpoint (Chromium) or inherited native control pipes (Firefox/WebKit);
neither serves the synthetic fixture.
Only the fixture's type references point at protocol modules; esbuild erases
those imports. Actual Node interop uses disposable, in-memory adapters.

The synthetic document/script are fulfilled from memory through a strict
one-use bootstrap allowlist. No request is forwarded or fetched. After loading,
the context is offline; API/network constructors are blocked and socket routes
are closed. Service-worker registration is blocked and zero workers are required.
The reload contexts also use Playwright's service-worker/download blocking
options. The persistent contexts use only this fixed synthetic fixture; the
guards are not a sandbox for arbitrary hostile browser code.

The runner checks attempted requests and sockets, browser console output,
uncaught page exceptions and downloads. Deliberate fetch, socket and console
probes in a separate disposable control context must be detected. The real
exchange contexts must remain quiet; the control context is never counted as
evidence of a quiet exchange.

Depending on hook ordering, a socket attempt may be caught by the constructor
guard or Playwright's socket router. Their combined detection must account for
the deliberate attempt. Neither mechanism is treated as permission to connect.

There are no retained profiles, storage snapshots, HARs, traces, screenshots or
serialized private-key exports. The restart runner temporarily writes only
disposable browser-managed profiles as described above; the original runner
does not preserve profiles across processes. Failure output contains only fixed stages, counters
and coarse error categories, never automation exception text or arguments.

## Boundaries

- The automation harness temporarily holds synthetic link material and public
  pins. Sharing that material in test memory is not independent provisioning.
- The fixture process and origin's JavaScript can operate its own CryptoKeys.
  **Non-exportable is not operator-inaccessible.** A malicious delivered client
  can use keys without exporting them; this check does not resolve client trust.
- IndexedDB encryption and transaction completion do not prove power-loss/fsync
  durability, a hardware trust anchor or protection against whole-store rollback.
- The original runner verifies page reloads in isolated contexts. The restart
  runner verifies clean process restarts and the separately listed SIGKILL
  boundaries using temporary profiles. This does not establish survival of
  arbitrary crashes, power loss, filesystem rollback, participant backup,
  device recovery or OS-level key confidentiality.
- Browser receipt signing follows a completed fixture transaction; it is not an
  independent cryptographic proof of remote storage or actual media shutdown.
- Cleanup and private-use state are synthetic, not physical cameras/microphones.
- The browser fixture has bounded simplified single-intent state. Node queue
  retention/backoff/overflow tests remain separate; this is not full browser
  parity or real multi-recipient delivery.
- No real networking, physical-device media, production activation, trust
  enrollment, operator-inaccessible confidentiality or historical erasure is
  established. The existing privacy and WavelengthScript expansion gates remain.
