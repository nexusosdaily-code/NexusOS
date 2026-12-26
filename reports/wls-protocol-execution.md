# Protocol execution through WLS

Date: 17 November 2026

This is the implementation companion to
`wls-protocol-dependency-coverage.md`, which records the earlier audit baseline.
It describes a bounded compatibility profile, not unrestricted Python,
WLS self-hosting, a whole-project migration or physical photonic execution.

## What runs

The existing `/wavelength-lang` Python Transpiler selects the retained
`WLS-PY/1` profile when applicable, otherwise the explicitly identified
`WLS-PY/2` module profile. The Compiler validates structured instructions and
shows assembly/hex. “Open in VM” transfers the actual source to `/wnsp-vm`,
where it is validated and compiled again. Navigation does not execute it.

Choose an exported entry, supply a JSON array of positional arguments and
select Run All. Initialization without an entry loads definitions but does
not automatically call every function. Class-method entries use the default
constructor; use an explicit source wrapper for customized construction.
Results include nested values and dependency evidence. Editing source or
execution inputs clears stale results; replacing source cancels earlier work.
Single-step is explicitly unavailable for this profile.

The unchanged `wnsp_protocol_v7.py` examined here has 49,296 UTF-8 bytes and
SHA-256 `66840a290a2bc44adc13ae1d8948774684f81a566ff057ae82bf840264aba2a6`.
Its documentation, annotations, classes, dataclasses, Enum members, defaults,
keyword calls, comprehensions and required built-ins are accepted. Deliberately
edited source also changes results: execution is not selected by filename.

## Dependency reuse and numerical contract

- SHA-256 calls execute the canonical `binary.sha256` program from
  `@wls/binary-hashing` / `WLS-BINARY/1`, rather than a second protocol hash.
- The canonical constants source is captured in a browser-safe TypeScript
  string snapshot. Tests require byte equality with `wnsp_v7/constants.py`;
  runtime verification checks its commitment before interpreting those bytes.
  Development private-file restrictions are not weakened to serve Python files.
- Allowlisted imports expose only the required typing, dataclass, Enum, math,
  time, hashing and protocol-constant operations. There are no arbitrary
  filesystem, URL, package-installation or host-object imports.
- New typed collections represent the 202-entry WASCII table, the separate
  256-entry fallback and nested records without changing retained 20-element
  string collection contracts. Integer arithmetic uses bounded exact integers;
  floating values use finite binary64, with ties-to-even rounding.
- Clock access is an explicit supplied Unix timestamp in seconds, frozen for
  the invocation. Without permission, time-dependent work fails. The optional
  UI current-time control is an explicit user action, not a silent default.
- Evidence identifies dependency profile, version, source commitment, calls
  and work. Hash source commitments are integrity checks, not independent
  publisher authentication. Nested work categories can overlap and should not
  be summed as independent execution costs.

The parser, compiler and interpreter are implemented in TypeScript. They
interpret the identified WLS representation without CPython, Pyodide,
JavaScript eval or a remote Python service. This is not yet a protocol authored
entirely in native WLS. Existing fixed-point, numerical and collection releases
keep their own semantics and limits.

## Limits and exclusions

| Resource | WLS-PY/2 bound |
|---|---:|
| Source length | 65,536 JavaScript string code units |
| Compiled representation length | 1,048,576 string code units |
| Syntax/token and validated node budgets | 30,000 |
| Structural depth | 64 |
| Interpreter work budget | 500,000 |
| Collection entries | 4,096 |
| Text length | 65,536 |
| Accounted allocation | 8,388,608 |
| Output budget | 524,288 |
| Call depth | 48 |
| Integer magnitude | 4,096 bits |
| Browser worker deadline | 5 seconds |

Allocation is interpreter accounting, not a guaranteed JavaScript heap-byte
ceiling. A native worker keeps computation off the UI thread; the host
terminates it on completion, cancellation, error or deadline. Unit checks
exercise deadline and termination handling; these are not physical-device
worker-shutdown certification.

Unsupported syntax, imports, non-finite numbers, invalid instructions and
resource exhaustion fail explicitly. This profile does not promise arbitrary
Python packages, general Python semantic equivalence, or execution of every
WLS dialect. Protocol packet construction is not proof of P2P/network delivery.
Text processing preserves the tested source behaviour; coordinate encoding is
not translation between human languages or a claim of universal script support.

## Verification evidence

- Independent isolated CPython comparisons cover representative original
  exports, full character tables, nested records, controlled clocks, actual
  digests, numerical edges and source edits. Float comparisons use relative
  tolerances rather than accepting tiny incorrect values under a large
  absolute tolerance.
- The focused module, VM security, worker-host and navigation batch passed
  90 checks. The TypeScript no-emit check passed.
- Native Chromium, Firefox and WebKit executed the complete-source browser
  workflow, density, Unicode spectral vectors, explicit clock denial and
  message/hash construction, with same-tab and separate-tab navigation.
  Mobile-width layout was exercised, not physical iPad operation.
- Browser checks blocked HTTP mutations and asserted that none occurred.
  Development-proxy certificate checking was excluded in the test context;
  this is computation evidence, not TLS certification.
- Dependency, static-analysis and privacy scanners returned successfully.
  Dependency vulnerabilities: zero. Static analysis reported `incomplete: false`
  with five medium findings: three Git SHA-1 object-identity uses and two
  founder-session cookie data-flow warnings. Privacy scanning returned seven
  low findings involving existing tip-intent session storage and utility-script
  username logging. These are not a clean-project certification. Git object
  IDs intentionally use the Git API's hash format, not the WLS protocol digest;
  the cookie tokens are server-created while `req.secure` selects the cookie
  transport flag. No authentication changes or blanket suppressions were made.
  These scans are not a substitute for independent review.

Native browser records and screenshots are generated under the ignored
`generated-artifacts/wls-protocol/` directory. The browser runner is
`scripts/test-browser-wls-protocol-module.mjs`. Full release-build results are
recorded separately; passing focused checks alone does not clear a release.

## Release-check environment finding

This was a one-off sanitized test command, not removal of preview or production
host configuration. It did not establish why preview balances differ.

An earlier sanitized build command omitted the pinned Nix evaluator settings.
The browser-report negative-control test then failed before launching Chromium:
host-library evaluation attempted to create `/mnt/cacache/nix/store` and received
permission denied. Its empty completed-engine list was accurate, not evidence
that a successful Chromium result had been lost.

Restoring only the Nix evaluator path/configuration and certificate settings
made that exact test pass: Chromium completed, deliberately unavailable Firefox
failed, WebKit was not attempted, and the overall report stayed FAIL as required.
The assertions, browser-child isolation, application authentication and financial
controls were not weakened.

## Corrected full release build

The corrected `npm run build` completed successfully with exit code 0 on
17 November 2026. Its database-free test gate used an unreachable fixture
database, not an application database.

- 325 test files passed; four explicitly skipped.
- 12,726 tests passed, zero failed; 54 explicitly skipped.
- All 20 streaming-report lifecycle checks passed in the complete gate.
- Production Vite build, enforced bundle-size limits, Wave Vault navigation
  artifact checks and required modulepreloads passed.
- Server bundling completed and its startup artifact check confirmed no
  historical balance repairs or development startup migrations.
- A separate TypeScript no-emit check passed.

The skipped checks include opt-in physical/media/session/database suites and
are not counted as passes. The bundler still emits advisory large-chunk
warnings; its enforced size checks passed. No publishing action was performed.
This clears the observed build blocker, not every possible production,
security, physical-device or hardware risk.

## Completion and publication boundary

The browser implementation and corrected release-build work are completed
workspace records. Their completion does not mean a remote GitHub push or merge,
package release or website publication occurred. This disclosure update prepares
documentation for the existing reviewed export process only. The original
numbered disclosures and licensing provenance are not rewritten.

For a local candidate, run
`node scripts/check-wls-disclosure-export.mjs --tree <candidate-tree> --base-tree <baseline-tree>`.
This reads immutable Git objects, checks linked documents, historical claim
integrity and selected direct imports against the candidate manifest/lockfile.
It does not read back a remote tree or certify the full transitive runtime.
Before a real GitHub PR, apply the existing `beforeDisclosurePR` readback gate
and import selection to the actual proposed remote tree; local workspace
success cannot stand in for remote dependency files or omitted implementation.
