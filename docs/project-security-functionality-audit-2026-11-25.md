# NexusOS functionality and security audit

25 November 2026 — development workspace; not a production certification.

## Outcome

The project-wide automated pass identified and repaired an exported-file
containment defect, a malformed-Host process crash, route/filename handling
defects, a shared-library declaration build-order problem and broken opt-in
media-test boundaries/configuration. A failing
research disclosure assertion was updated to enforce the founder's corrected
distinction between demonstrated software tests and future engineering goals.
Existing functionality was not disabled to obtain passing results.

Live development rendering is **not cleared**: Preview still returned HTTP 502
when a screenshot was attempted. The separate memory investigation was ready
but not merged when this audit checked it. Neither that investigation's
completion nor a repaired live service is inferred from automated fixture tests.
After the frontend restart, the screenshot still failed. API workflow logs
contain a fatal approximately 4 GiB JavaScript heap exhaustion; restarting the
frontend does not repair or validate that API failure. The API was not restarted
as part of this audit.

No deployment, GitHub export, account or credential change, shared-database
migration, live financial transaction or physical Bluetooth operation was made.

## Confirmed defects and remedies

### Exported-file links could leave the build directory

The native app's standalone static server checked the lexical filename but
followed symlinks when reading it. A disposable exported symlink successfully
returned a synthetic file outside its export before the fix. This establishes
a defect when such a symlink exists, not exposure of any real private file.

The server now checks both lexical and real-path containment, rejects sibling
directory escapes, opens the resolved final target without following a
replacement symlink, and serves only regular files. Both platform manifests
use the same check and retain their fixed platform whitelist.

The remaining trust assumption is that HTTP clients cannot mutate the export
tree: this server has no write endpoint. It is not a sandbox against a local
administrator concurrently replacing ancestor directories.

### Malformed request headers could terminate the static process

Before the fix, an invalid Host header caused the request parser to throw and
disconnect the fixture process. Asset parsing now uses a fixed parsing origin;
landing-page host values are separately validated and escaped. Invalid values
receive a controlled error without terminating subsequent requests.

### Route and filename handling were inconsistent

A partial match to the configured route incorrectly served assets, valid
percent-encoded filenames were not decoded, and malformed names lacked a
controlled rejection path. These have been corrected; native root manifest
and asset routes remain usable. Only GET/HEAD are served. The server adds
nosniff, avoids caching dynamic landing pages/manifests, and streams file
responses rather than synchronously buffering each complete bundle.

These are standalone-server improvements, not a claimed fix for the separately
investigated Vite development-memory problem.

### Consumer type checks used stale library declarations

The source already contained the nearby-receipt schema/client exports, but
referenced compiled declarations were stale. Rebuilding the libraries removed
all five consumer type errors. Root type-check entrypoints and post-merge setup
now rebuild libraries first. Isolated command-order tests confirm that a failed
library build stops setup before any simulated migration.

The actual post-merge migration script was not executed against project data.

### The opt-in media harness was broken before its assertions ran

Enabling the normally skipped media tests revealed a source-extraction
boundary tied to an older adjacent filing registration. The test harness now
uses the dedicated private-call end marker and checks the exact three extracted
HTTP registrations before evaluating them. Default regressions reject missing,
reversed or broadened boundaries. The dedicated media configuration also now
uses the same application aliases as the general test runner.

This repairs test coverage, not a demonstrated live-media defect. Twenty-two
boundary/session-route checks passed before the native retry, and the updated
four-case boundary/config regression passed afterward. A failed setup is not
counted as 52 observed media failures or as successful media verification.

### The mobile streaming header blocked setup controls

Once the harness ran, real-stylesheet native Chromium checks reproduced a
header intercepting taps on small-screen broadcast setup controls. The header
now occupies its own non-shrinking layout space rather than overlaying the
form. The scrollable setup card also starts within its container rather than
centring overflowing content beyond the top.

A separate test wrongly searched for “Enable call sound” after its own helper
had already enabled it. Its 44-pixel target and viewport checks now happen
before the real click; native decoded media and unmuted playback checks remain.
All four affected 360/390-pixel private-call and end-broadcast cases passed on
the focused native rerun. Four client component/policy suites also passed
all 14 cases, followed by a fresh root type check.

## Verification

| Check | Result and limitation |
| --- | --- |
| Repository-wide source audits | 97 passed, including browser-session and monetary-route inventory safeguards. |
| Deadline-sensitive process controls | 205 passed in the separate required phase. |
| Main JavaScript/TypeScript/database pass | 13,397 passed, 77 skipped, one stale disclosure assertion failed. The failed test was corrected and passed in the focused rerun; the original full command's nonzero result is preserved, not relabelled as a green full run. |
| Final changed-area checks | 51 passed across static HTTP security, disclosure wording, root check ordering and post-merge ordering. This overlaps the main-suite total; do not add these as independent tests. |
| Extra opt-in database privacy checks | Four passed against their own socket-only PostgreSQL clusters, covering GeoIP UA preservation/reclassification and private probe persistence. These were skipped in the default pass. |
| Python suite | 399 passed; one third-party pytest deprecation warning remains, not a reported vulnerability. |
| Type checks | Root library rebuild and consumer check passed; standalone Verifier check passed. Native TypeScript and both platform JS exports passed in the immediately preceding unchanged-native-source verification. |
| Existing unchanged Verifier evidence | The preceding Chromium check verified saved proofs with the host stopped and rejected altered proof data. This relies on the verifier's pinned issuer trust; workspace shared-origin Preview is not independent distribution or consensus. |
| Required post-test source guards | Passed: setup references, imported/wired handlers, traffic eviction guards, system-band and channel literals. |
| Startup artifact guard | Passed on the existing server artifact. This does not establish that a fresh complete release was built or that production uses this artifact. |
| Development screenshot | Failed with the development HTTP error. Signed-in and live development UI are not verified by this pass. |

The full wrapper stopped at its first nonzero phase. Its remaining guards were
then run explicitly, exposing the declaration issue, and all subsequently
affected checks were rerun. A second unchanged eleven-minute full suite was
not used as a substitute for those targeted fixes.

## Scanner results and retained findings

- Dependency scanner: **zero reported advisories**.
- Independent OSV check of the isolated development Python interpreter and
  lockfile: **zero reported advisories**. This is not a statement about the
  published runtime or every platform-provided executable.
- Initial static scan: **two high and nine medium** findings.
- Post-fix static scan: **one high and nine medium** warnings remain visible.
  The scanner still flags the guarded file open. The real-path escape
  regressions pass; the finding is retained with the export-write trust
  boundary above. No rule, exclusion or suppression was added.
- Privacy scan: **five low** warnings, one application call and four synthetic
  test calls, for tip-intent session storage.

### Medium findings

The two founder cookie warnings point to request metadata passed alongside
session creation. Source checks show fresh server-generated, signed random
tokens, validated for user and provenance before setting the cookie; request
cookies are not adopted. Development password access remains development-only,
and is not accepted as BTC proof on protected actions.

The social OAuth redirect has a fixed same-origin path and a server-selected
outcome in its query. It is not a caller-provided redirect destination. Three
SHA-1 warnings are Git blob object identity checks and their synthetic fixture,
not password hashing or issuer authentication; replacing them with SHA-256
would break comparison against Git's SHA-1 object IDs.

Three apparent hard-coded database-secret warnings refer to explicit empty
passwords for synthetic, private Unix-socket PostgreSQL fixtures. These are
not project or production credentials. The fixture processes in this audit
received narrow environments without configured provider secrets.

### Low privacy findings

The tip flow deliberately retains the exact unresolved request, recipient,
amount and memo in account-scoped tab session storage so a lost confirmation
cannot silently become a second payment. Verified success clears that intent;
storage failure prevents sending. Deleting this record just to clear a warning
would remove a financial safety property. Session storage remains readable by
same-origin JavaScript; this is not an operator-inaccessible or XSS-proof store.
The legacy monetary pause remains in place; this audit did not enable tips or
other paused monetary routes.

## Functional coverage and boundaries

The default test projects exercise supported WLS compilation/runtime and
package boundaries; encoding and Unicode; authentication/session policy;
contract authority; governance; monetary safeguards; private filing and
recovery; file requests, QR/receipts and Explorer linkage; UI states; and
tooling/process ownership. Passing tests cover their stated synthetic cases,
not every route, device, provider, workload or possible attack.

The default skipped cases include separate opt-in browser tests, large
streaming/256 MiB checks, cross-browser build-launch checks and unavailable
browser executables. The four optional database checks were additionally
enabled and passed. Browser transfer/media follow-on results are recorded
below; skips are never counted as successful verification.

Further physical Galaxy/iPad acceptance is deferred until the memory fix is
integrated and development access is stable, as requested. Existing camera
scan and PC/iPad receipt/Explorer/Verifier screenshots remain valid evidence
for what they show; they do not prove native Bluetooth transport.

## Additional browser checks

The opt-in transfer suite passed its four normal native WebRTC cases. Its
separately gated maximum-size case was skipped, not counted as a success.

After repairing the media harness, the native Chromium suite passed 49 cases,
failed three and skipped five engine-specific cases. The three failures were
the mobile header overlap and the post-enable sound-button assertion described
above. After correction, all four CSS/mobile cases passed on the focused rerun
(including the previously passing fourth case). The other 49 results were not
rerun as an unchanged whole suite; the initial full command remains nonzero.
Do not add the four rerun cases to 49 as 53 distinct successful media tests.

These fixtures use real browser capture/RTC with isolated identities, local
servers and synthetic media, without production credentials or application
data. They are not physical Galaxy/iPad or Bluetooth evidence.
