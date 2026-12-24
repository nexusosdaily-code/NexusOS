# Strict core import: authenticated receipt binding (prospective)

This specifies the **prospective** version 3 portable build proof format that
cryptographically binds a signed build receipt to its selected strict core
import contract (`WLS-CORE-STRICT-IMPORT/1` or `WLS-CORE-STRICT-IMPORT/2`),
building on [the strict core import schema](wls-strict-core-import-schema.md).

**Not enabled.** Neither this specification nor its candidate implementation in
`shared/wls-strict-import-proof.ts` is wired into any service, editor,
build-record launcher, live issuer, or the released WLS Verifier. All historical
readers (`shared/wls-portable-proof.ts`, `shared/wls-portable-replay.ts`,
`shared/wls-contract-signature.ts`, `artifacts/wls-verifier/src/*`), Stage 1
conformance bytes, issuer pins, and authority denials remain byte-identical.

## Separation from historical proofs and source preparation

1. **Historical build proof versions 1 and 2 do not sign an import contract.**
   Their signed claims contain `profile`, `inputs`, `programDigest`,
   `resultDigest`, `cycles`, `recordedAt` (and `receiptTag` in version 2).
   Neither version attests that a program passed `WLS-CORE-STRICT-IMPORT/1` or
   `WLS-CORE-STRICT-IMPORT/2`.
2. **Local compatibility labels are not authenticated claims.**
   `prepareStrictPortableCoreBuild` returns `importCompatibility` and
   `preparePortableCoreBuild` returns `sourceCompatibility`
   (`WLS-CORE-PORTABLE-SOURCE/1`). Both are local preparation metadata only.
   Adding unsigned metadata to a v1/v2 proof envelope, payload, or program JSON
   is rejected and must never be treated as an authenticated import contract.
3. **Distinct from portable source-preparation opt-in.**
   `WLS-CORE-PORTABLE-SOURCE/1` is a source-lowering option, not an import
   admission contract. Supplying `WLS-CORE-PORTABLE-SOURCE/1` as
   `claim.importContract` in a version 3 proof rejects before issuer lookup.

## Version 3 proof envelope and signing bytes

A strict-bound build proof uses `version: 3` and `kind: "build"`. All other
proof kinds (`file`, `finance`, `receipt`, `contract`) reject `version: 3`.

Envelope keys (exact set, serialized via `portableCanonical`):
`claim,issuedAt,keyId,kind,payload,signature,version`

- `version`: `3`
- `kind`: `"build"`
- `keyId`: 64-character lowercase hex SHA-256 of the issuer SPKI DER hex
- `issuedAt`: exact canonical ISO-8601 UTC millisecond timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`)
- `signature`: 128-character lowercase hex ECDSA P-256 / SHA-256 (IEEE P1363) signature
- `payload`: `{ "program": string }` — non-empty UTF-8 string, at most `262,144` UTF-8 bytes
- Complete proof UTF-8 byte length: at most `786,432` bytes (`PORTABLE_PROOF_BYTES`)
- Canonical encoding: `portableCanonical(envelope) === text` (rejects whitespace,
  duplicate keys, reordered keys, and alternate escapes). `payload.program`
  retains the exact program wire encoding (`JSON.stringify({ profile, instructions })`)
  rather than proof canonicalization.

Claim keys (exact set, serialized via `portableCanonical`):
`cycles,importContract,inputs,profile,programDigest,receiptTag,recordedAt,resultDigest`

- `importContract`: exact literal `"WLS-CORE-STRICT-IMPORT/1"` or `"WLS-CORE-STRICT-IMPORT/2"`
- `profile`: exact literal `"WLS-CORE/1"` or `"WLS-CORE-LAUNCH/2"` (`WLS-PY/1`,
  `WLS-CORE-TEXT/1`, and unknown profiles reject)
- `inputs`: `[]`
- `cycles`: safe integer in `[1, 2048]`
- `programDigest`: 64-character lowercase hex SHA-256 of `payload.program`
- `resultDigest`: 64-character lowercase hex SHA-256 of `JSON.stringify(result)`
- `recordedAt`: exact canonical ISO-8601 UTC millisecond timestamp, `recordedAt <= issuedAt`
- `receiptTag`: 64-character lowercase hex receipt-specific blinding tag

### Domain-separated signing input

The issuer signs the UTF-8 encoding of:

```json
["NEXUS-WLS-PORTABLE-PROOF", 3, "build", keyId, issuedAt, claim]
```

serialized with `portableCanonical`. Because both `version` (`3`) and
`claim.importContract` are inside the signed tuple:

- A v1 or v2 signature cannot verify as v3.
- A v3 signature cannot verify as v1 or v2.
- Mutating `claim.importContract` between `/1` and `/2` invalidates the ECDSA signature.

## Verification and non-executing admission order

`verifyStrictImportProof(text, pins, now, policy?)` executes in strict order:

1. Validate `policy` if supplied (fail closed if `allowedContracts` is empty or
   contains any unrecognized contract string).
2. Enforce `<= 786,432` UTF-8 bytes and parse JSON.
3. Reject audit summaries (`schema === "wls-verifier-audit/1"`).
4. Reject historical versions `1` and `2` explicitly, reject any version other
   than `3`, and reject any `kind` other than `"build"`.
5. Validate exact envelope keys, claim keys, `importContract`, `profile`,
   `inputs`, `cycles`, `programDigest`, `resultDigest`, `receiptTag`,
   `recordedAt <= issuedAt`, payload shape and `<= 262,144` UTF-8 byte cap,
   and canonical proof encoding (`portableCanonical(envelope) === text`).
6. Resolve `keyId` against already-trusted `pins` (own-property lookup or
   resolver), reject missing/revoked pins and mismatched `sha256(pin.spki)`,
   verify the ECDSA P-256 / SHA-256 signature over `strictImportProofSigningBytes`,
   and enforce the pin time window (`notBefore <= issuedAt < retiredAt` and
   `issuedAt <= now + 300_000`).
7. If `policy` is supplied, require `policy.allowedContracts` to contain the
   signed `claim.importContract`.
8. Verify `sha256(payload.program) === claim.programDigest` and outer JSON
   `encoded.profile === claim.profile`.
9. Run strict admission for the **signed** `claim.importContract` only:
   - `WLS-CORE-STRICT-IMPORT/1` → `validateStrictPortableCoreBuild`
   - `WLS-CORE-STRICT-IMPORT/2` → `validateStrictPortableCoreBuildV2`
   Admission runs no computation. A program that fails at runtime (for example,
   division by zero) can still pass admission if its bytes satisfy the signed
   import contract; runtime failure is observed during replay.

## Unknown-version and downgrade rejection policy

No detection, fallback, silent upgrade, retry, or reinterpretation is allowed.

| Case | Required outcome |
| --- | --- |
| Proof `version` is `0`, `4`, `"3"`, `null`, or missing | Reject before issuer lookup (`unsupported` version) |
| Proof `version` is `1` or `2` presented to strict reader | Reject before issuer lookup (v1/v2 do not authenticate a strict import contract) |
| Proof `version` is `3` presented to historical `verifyPortableProof` / `verifyAnyPortableProof` | Reject before issuer lookup (`unsupported` version) |
| `claim.importContract` is `WLS-CORE-PORTABLE-SOURCE/1` | Reject before issuer lookup (source preparation is not an import contract) |
| `claim.importContract` is `""`, `/0`, `/3`, `legacy`, array, or missing | Reject before issuer lookup (`unsupported` contract) |
| `claim.profile` is `WLS-PY/1`, `WLS-CORE-TEXT/1`, or unknown | Reject before issuer lookup |
| Re-labelled v3 proof as v1/v2 (with or without stripping `importContract`) | Reject (schema/version mismatch or ECDSA signature failure) |
| Re-labelled v1/v2 proof as v3 with injected `importContract` | Reject (ECDSA signature failure) |
| Signed v3 `/2` proof mutated to `/1` (or `/1` mutated to `/2`) | Reject (ECDSA signature failure) |
| Signed v3 `/2` proof carrying a `/1`-only coerced array opcode/operator | Reject at strict `/2` admission (no fallback to `/1`) |
| Signed v3 `/1` proof carrying legacy-only dead unsafe integer or reordered keys | Reject at strict `/1` admission (no fallback to legacy) |
| Genuine signed v3 `/1` proof checked under `/2`-only `StrictImportPolicy` | Reject by policy after signature check (no fallback to `/1`) |
| Genuine signed v1/v2 proof checked under strict reader / strict policy | Reject (no fallback to historical reader) |
| Empty or unknown `StrictImportPolicy.allowedContracts` | Fail closed immediately |
| Unsigned `importContract` / `importCompatibility` field injected anywhere | Reject by exact-key and canonical checks |

## Strict-bound replay and block-link boundary

- **Replay (`executeStrictBoundBuild`)**: Re-validates `program` against the
  signed `(profile, importContract)` pair via `validateStrictBoundProgram` before
  constructing `WlsCoreExecution`. It never calls legacy `validatePortableCoreBuild`
  directly and never falls back from `/2` to `/1`. It retains the exact 2,048-cycle
  budget, pure built-ins (`print`, `Ψ`, `physics.wavelength`, `physics.energy`,
  `physics.band`), and complete host-capability denial.
- **Block links (`wls-build-block-link/1` vs prospective `wls-build-block-link/2`)**:
  `wls-build-block-link/1` (`shared/wls-build-link.ts`, Stage 1-pinned and unchanged)
  computes `buildLinkCommitmentInput` without `importContract`. Therefore,
  `StrictBuildProofView` continues to omit v1 `buildLinkClaim` and instead exposes
  a frozen `strictBuildLinkClaim` for the prospective `wls-build-block-link/2` schema.

## Prospective `wls-build-block-link/2` specification

**Not enabled.** Neither `wls-build-block-link/2` nor `checkStrictBuildBlockLink`
in `shared/wls-strict-import-proof.ts` is wired into build-record emission,
Explorer block-link export, or the released WLS Verifier. `shared/wls-build-link.ts`
(`wls-build-block-link/1`) remains byte-identical.

### Envelope and block shape

Envelope keys (exact set, serialized via `portableCanonical`, at most `2,048` UTF-8 bytes):
`block,opening,schema`

- `schema`: exact literal `"wls-build-block-link/2"`
- `opening`: 64-character lowercase hex opening value
- `block`: `LinkedBuildBlock` (`version: 2`, exact keys
  `commitment,hash,number,previousHash,proofCommitment,receiptId,version`), where
  `block.hash === sha256(buildBlockHashInput(block))`
- Canonical encoding: `portableCanonical(link) === text` (rejects whitespace,
  duplicate keys, reordered keys, alternate escapes, and unsigned extra fields
  such as an injected top-level `importContract`)

### Domain-separated commitment input

`strictBuildLinkCommitmentInput(claim, opening)` serializes:

```json
[
  "NEXUS_WLS_BUILD_LINK_V2",
  receiptTag,
  opening,
  profile,
  importContract,
  programDigest,
  resultDigest,
  cycles,
  recordedAt
]
```

with `block.proofCommitment === sha256(strictBuildLinkCommitmentInput(claim, opening))`.

Because both the domain tag (`"NEXUS_WLS_BUILD_LINK_V2"` vs `"NEXUS_WLS_BUILD_LINK_V1"`)
and `claim.importContract` are inside the commitment input:

| Case | Required outcome |
| --- | --- |
| `wls-build-block-link/1` file passed to `checkStrictBuildBlockLink` | Reject explicitly (v1 links do not bind `importContract`) |
| `wls-build-block-link/2` file passed to historical `checkBuildBlockLink` | Reject (unsupported schema in v1 reader) |
| Unknown schema (`wls-build-block-link/0`, `/3`, missing, non-string) | Reject before hash or commitment check |
| Relabelling a v1 link as `/2` (or a v2 link as `/1`) | Reject on domain-separated commitment mismatch |
| Substituting a `/1` link against a `/2` receipt (or `/2` against `/1`) with identical `receiptTag`, `opening`, `profile`, `programDigest`, `resultDigest`, `cycles`, `recordedAt` | Reject on commitment mismatch |
| Claim with `WLS-CORE-PORTABLE-SOURCE/1`, unknown contract, or unsupported profile (`WLS-PY/1`, `WLS-CORE-TEXT/1`) | Reject before parsing the link file |
| Genuine `/1` receipt + `/1` link checked under `/2`-only `StrictImportPolicy` | Reject by policy |
| Tampered `opening`, `block.hash`, `block.proofCommitment`, `block.version === 1`, injected unsigned metadata, non-canonical JSON, or `> 2,048` bytes | Reject |

## Prospective verifier-reader integration gate

Nothing in `artifacts/wls-verifier/src/`, `shared/wls-build-link.ts`, or
`artifacts/api-server/server/wls-build-records.ts` is changed by this task.
Before any future strict-import rollout enables version 3 proofs or
`wls-build-block-link/2` in NexusOS and the WLS Verifier, the following
explicit, founder-approved release changes are required together:

1. `artifacts/wls-verifier/src/verification.worker.ts`: dispatch `version === 3 && kind === "build"`
   to `verifyStrictImportProof` while keeping `verifyAnyPortableProof` unchanged
   for v1, v2, and contract proofs.
2. `artifacts/wls-verifier/src/verifier-client.ts`: keep `LIVE_ISSUER_KINDS`
   restricted to founder-approved kinds (`contract`, `finance`) unless separately
   approved; freeze the verified `StrictBuildProofView`, forward `importContract`
   to `replay.worker.ts`, and dispatch v3 block-link checks to `checkStrictBuildBlockLink`
   while preserving `checkBuildBlockLink` (`wls-build-block-link/1`) for historical v2 views.
3. `artifacts/wls-verifier/src/replay.worker.ts`: when `importContract` is
   present on a verified v3 view, invoke `executeStrictBoundBuild(program, profile, importContract)`
   instead of `executePortableBuild`; preserve `executePortableBuild` for v1/v2.
4. Build-record & Explorer link emission: emit `wls-build-block-link/2` commitments
   only for strict-import receipts while keeping `wls-build-block-link/1` unchanged
   for historical v1/v2 build records.
5. UI disclosure: display the signed `importContract` separately from `profile`
   and never label a v1/v2 proof or `wls-build-block-link/1` file as strict-import verified.
6. Reproducible verifier release rebuild and independent release approval,
   because `artifacts/wls-verifier/src/*`, `shared/wls-build-link.ts`, and
   `shared/wls-portable-*.ts` are release-boundary inputs.

## Independently authored proof and block-link fixtures

`scripts/fixtures/wls-strict-import-proof.ts` hand-authors all program wire
bytes, synthetic disposable P-256 public pin data, canonical signed proof
envelopes, and `wls-build-block-link/1` / `wls-build-block-link/2` block-link
files without importing any production compiler, encoder, validator, or VM.
`scripts/wls-strict-import-proof.test.ts` exercises those fixtures plus dynamic
tampering, downgrade, cross-contract block-link substitution, cross-schema
relabelling, unknown-version, policy, replay-binding, authority-denial,
and historical-preservation checks.

Run:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/wls-strict-import-proof.test.ts scripts/wls-strict-import-contract.test.ts scripts/wls-strict-core-import.test.ts scripts/wls-portable-proof.test.ts scripts/wls-portable-replay.test.ts scripts/wls-stage1-conformance.test.ts scripts/wls-stage1-proof-boundaries.test.ts
npm run check:wls-stage1
npm run check:development-record
pnpm run typecheck
```
