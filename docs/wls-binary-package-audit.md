# Locked WLS binary dependency audit

Audit date: 3 November 2026.

## Result and scope

No blocking defect was identified in the repository-local
`@wls/binary-hashing` 0.1.0 dependency and its `WLS-BINARY/1` source-lock path.
No runtime changes, dependency upgrades, publishing, financial operations or
privacy-protocol changes were needed for this audit.

This conclusion covers the bounded callable source release, not an
authenticated author-distribution system, a machine-code binary package,
physical-device performance or the security of the entire application.

## Functional and quality evidence

- `npm run check:wls-library`: passed. Canonical collection and binary sources
  match their separate generated artifacts.
- `npm run check:types`: passed.
- Seven focused test files: **1,256 tests passed**, with no skipped tests:
  `server/wls-binary-package.test.ts`,
  `server/wls-binary-package-distribution.test.ts`,
  `server/wls-binary-hashing.test.ts`, `server/wls-package-lock.test.ts`,
  `server/wls-release-audit.test.ts`,
  `server/wls-all-releases-behavior.test.ts`, and
  `scripts/generate-wls-library.test.ts`.
- The implementation's preceding full release build passed with **11,987
  passing tests and 51 existing skips**, followed by successful client/server
  bundling, bundle-size checks, module-preload checks, Wave Vault artifact
  checks and production-startup artifact checks. This audit changed no runtime
  code and did not rerun that full build.
- After syncing the incoming streaming-hash implementation, generated-source
  checking and type checking passed again. The seven focused suites plus
  `server/wls-binary-stream.test.ts` passed together: **1,300 tests across eight
  files, with no skips**. Both independent project-memory additions were kept
  during the sync; no runtime conflict resolution was required.

The focused audit verifies:

1. Real source compilation and locked consumer execution, compared with
   independent Node SHA-256, including empty, padding, chunk-boundary, offset
   and maximum-supported package inputs.
2. Rejection of changed manifests/source, forged commitments or identities,
   undeclared programs, unsupported dependency versions and profile
   substitution. Host hashing is not executed for failed integrity checks.
3. Execution of the captured, verified source rather than a later source
   lookup after asynchronous lock hashing.
4. Byte-only input restrictions, caller-buffer preservation and retained
   memory, register, instruction, aggregate hash-work and cancellation bounds.
5. Retained collection release behavior and source commitments, without
   expanding the collection catalogue to include binary programs.
6. Compiler-only generation with missing artifacts and absent binary
   runtime/host modules; stale, missing, invalid and foreign-profile sources
   fail rather than being silently repaired in check mode.
7. Relocated source execution and standalone ESM/CommonJS execution after
   copied sources, canonical assets and dependencies are deleted. Network
   entry points are blocked and counted, with a rejection sensitivity control.

## Security scanners and triage

| Scanner | Status | Critical | High | Medium/moderate | Low |
|---|---|---:|---:|---:|---:|
| Dependency audit | Completed | 0 | 0 | 0 | 0 |
| Static analysis | Completed, not incomplete | 0 | 0 | 4 | 0 |
| Privacy/dataflow scan | Completed | 0 | 0 | 0 | 0 |

The four static warnings remain scanner findings; none concerns the new binary
dependency:

- `scripts/check-disclosure-export.mjs`,
  `scripts/check-export-imports.mjs`, and
  `scripts/fixtures/export-imports-isolation-runner.mjs` use SHA-1 to reproduce
  Git blob object IDs, including Git's blob header. This is protocol identity,
  not password hashing or an author-authentication guarantee. Substituting
  SHA-256 would not match the API's SHA-1 object IDs. The WLS source-lock and
  binary digest paths use SHA-256.
- `server/founder-access.ts` was flagged for possible session fixation at the
  cookie setter. The handler uses a server-created session, verifies its
  signed provenance and user binding, and does not adopt request-provided
  session IDs. Existing regression tests explicitly exercise attacker-chosen
  IDs, fresh-token rotation, corrupt persistence and tampered provenance.

The existing founder-access and export/disclosure tests selected for triage
passed: **172 tests across three test files**. These results support the
contextual dispositions above; they do not suppress the scanner warnings or
prove the absence of every possible vulnerability.

## Boundaries and remaining coverage

Locks commit to exact manifest and WLS source bytes. They do not authenticate
authors or pin the TypeScript VM, SHA-256 host dependency, toolchain or generated
JavaScript bundle. Those still require separate trusted distribution.

The retained JSON collection CLI has no binary input representation; actual
binary execution uses typed bytes through the JS/TS API. Native-browser locked
consumer evidence and an explicit binary CLI format remain separately proposed
work, not claimed audit results here.

The public development landing page rendered during the preview check.
Signed-in UI was not verified. The preview logged an unauthenticated 401 and
development hot-reload WebSocket errors; these are not evidence about locked
binary execution, which was exercised directly by the tests.
