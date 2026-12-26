# WLS hashing audit — 3 November 2026

## Verdict and scope

The hashing foundation in the current workspace passed the functional and
release-build checks below. This is **not approval of the separate callable WLS
streaming or locked-binary-package additions**: neither candidate was present in
the audited workspace. Those additions need a fresh integration audit.

Audited code includes retained `WLS-BINARY/1`, bounded `WLS-BINARY/2` sync/async
execution, the established SHA-256 host adapter, the experimental hashing worker,
the conformance tests, and related P2P/Vault integrity regressions.

No application code, dependency versions, test expectations, security findings
or execution limits were changed to obtain a pass. No merge or publishing action
was initiated during this audit.

## Verification

| Check | Result |
|---|---|
| Focused hashing, binary, browser-boundary, P2P and Vault regressions | 182 tests passed across eight files |
| TypeScript | Passed |
| Native WLS binary fixture | Chromium, Firefox and WebKit passed |
| Native hashing-worker fixture | All three engines passed; 19 worker jobs each, zero workers remaining before context closure |
| `npm run build` | Passed |
| Release-build regression suite | 285 files / 11,976 tests passed; four existing conditional files / 51 tests skipped |
| Client/server compilation | Passed |
| Entry/vendor bundle budgets | Passed |
| Wave Vault route/navigation artifact | Passed |
| Critical module preloads | Passed |
| Startup-safety artifact | Passed |
| Public homepage screenshot | Rendered; this is not signed-in UI verification |

The release build uses its database-free server/client suite. It does not mean
that every separate project workflow, Python suite, database integration or
physical-device test was rerun. Existing conditional skips are not passes.

### Functional evidence

- Published SHA-256 empty, `abc`, multi-block and million-`a` vectors, plus
  independent Node SHA-256 comparisons.
- Padding/chunk boundaries, arbitrary bytes, nonzero-offset views and irregular
  chunk partitions.
- No implicit Unicode normalization or text conversion; integrity operates on
  exact supplied bytes.
- Changed byte order/content changes the digest; recomputing a digest does not
  authenticate the sender.
- Incomplete/oversized updates fail closed; failed/finished state cannot be
  reused; later independent jobs recover.
- Resource caps, malformed source/inputs, shared-memory rejection, binary input
  ownership and retained-profile isolation are exercised by focused regressions.
- Async binary cancellation, worker cancellation, faults, deadline and lifecycle
  checks passed in their respective fixtures.
- Existing P2P wire-chunk/checksum and Vault integrity checks passed.

These results do not establish constant-time behaviour, physical memory erasure,
operator-inaccessible privacy, physical mobile compatibility, or an end-to-end
network speed improvement.

## Security scanners and review

### Dependency scanner

Reported zero critical, high, moderate, low or informational vulnerabilities.
This is a scanner result for the dependency set it examined, not proof that all
software is vulnerability-free.

### Static analysis

Completed with **four medium findings**, no high/critical findings. They remain
visible; no suppression was added.

1. `scripts/check-disclosure-export.mjs`: SHA-1 used to reproduce a Git blob
   object ID.
2. `scripts/check-export-imports.mjs`: same Git blob-ID calculation.
3. `scripts/fixtures/export-imports-isolation-runner.mjs`: synthetic Git blob
   IDs used by the export test fixture.

   **Assessment:** These reproduce Git's `blob <length>\0<bytes>` identity format
   for comparison with Git API IDs. Replacing only the digest with SHA-256 would
   break the format, not improve application cryptography. SHA-1 is not being
   introduced for participant authentication, private-file integrity or wallet
   protection. Git identity alone is not an authenticity guarantee.

4. `server/founder-access.ts`: scanner flags a request-handler-to-cookie flow as
   possible session fixation.

   **Assessment:** The reviewed storage implementation creates a fresh
   server-generated token, and the handler checks returned user identity and
   the signed founder-session token before setting the cookie. Request tokens
   are not adopted as the new session ID; request IP/user-agent values are
   metadata. This review did not substantiate fixation on that path. This is
   targeted code review, not a general authentication security certification.

### Privacy/dataflow scanner

Reported no findings. This does not declare the broader privacy programme
complete.

## Remaining release boundary

The host can hash file chunks incrementally, but the audited WLS profiles still
operate on bounded owned byte values. A host streaming helper must not be
described as a callable WLS streaming package.

When the candidate streaming and locked-package implementations are available,
check their actual source/manifest contracts and rerun the relevant integration,
browser and release gates. In particular, verify maximum-size memory bounds,
independent concurrent cancellation, bounded active hash states, rejection of
invalid/reused handles and timeout cleanup. Existing proposed checks for those
areas are not completed evidence.

## Commands

```sh
WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  server/wls-hashing-conformance.test.ts server/wls-binary-hashing.test.ts \
  server/wls-binary.test.ts server/bounded-file-hashing.test.ts \
  server/browser-vm-security.test.ts server/hash-vault-stream-audit.test.ts \
  server/p2p-batched-reads.test.ts server/p2p-file-integrity.test.ts --maxWorkers=1
npm run check:types
node_modules/.bin/node --import tsx scripts/test-browser-wls-binary.ts
node_modules/.bin/node --import tsx scripts/audit-hash-browser.ts
npm run build
```

Native fixture results are saved under ignored
`generated-artifacts/wls-binary/` and `generated-artifacts/hashing/`.
