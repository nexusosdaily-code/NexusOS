# WLS portable verifier — Preview pilot and audit

## What to test

Open **WLS Verifier** in a regular browser tab (workspace Preview path `/wls-verifier/`). Preview is for the pilot, not an independent source of the verifier. For the offline test, choose **Prepare offline** and wait for **Ready offline** before switching off networking. Open the same URL, open a `.wlsproof` file from device storage, and choose **Verify proof**. Only choose **Run and compare** if you want to execute a verified build. No NexusOS sign-in or connection to NexusOS is needed for any of these steps. Private browsing, embedded previews and browser cache eviction may prevent offline reopening; the readiness label confirms that the current browser has the shell now, not permanent retention.

In NexusOS Preview, after launching a supported **WLS-PY/1** program, its launch panel offers an explicitly authorised download of the exact compiled program. For an opted-in file acknowledgement recorded after the pilot began, open the event’s public block in Explorer and choose **Download public acknowledgement proof**. Copy the proof by a channel you choose before going offline. A private build proof is not encrypted; the compiled program can reveal private code or literals. Do not share it without checking. Synthetic build and file samples are available in the verifier without a sign-in; they are not field evidence.

## Portable proof v1

- **Encoding.** A `.wlsproof` is UTF-8 canonical JSON without a BOM, whitespace, duplicate or unknown fields, or a trailing newline. V1 uses ECMAScript JSON string escaping, lexicographically sorted object keys and unchanged array order; it uses only schema-defined integer numbers. The signed byte sequence is the canonical encoding of `["NEXUS-WLS-PORTABLE-PROOF", 1, kind, keyId, issuedAt, claim]`. The issuer uses ECDSA P-256 with SHA-256; `signature` encodes the 64-byte `r || s` pair as lower-case hex. A key ID is SHA-256 over the ASCII lower-case hex of the DER SPKI. A proof cannot add a key to the verifier’s trust set.
- **Build claim.** Binds `WLS-PY/1`, `inputs: []`, the recorded timestamp, cycles and SHA-256 of the exact compiled program and recorded result. The separately carried compiled program must match its signed digest. Replay does not translate Python again. It interprets the exact verified instructions with the same effect-free VM and compares both cycles and SHA-256 of the same JSON result. No public block inclusion is claimed by a build proof. No attachments, file metadata, account or receipt identifier are included in a build export.
- **File claim.** Binds a target hash and the authenticated checkpoint hash and number in `NEXUS_WLS_FILE_V1:`. Recompute each public block hash from its canonical domain, version, number, public receipt ID, previous hash and blinded commitment. Check increasing block numbers, unique receipts and each preceding hash, then compare the final hash and number with the signed checkpoint. Numbers can have gaps because the wider Explorer allocates numbers to other record types. NexusOS checked the full in-domain linkage and saved acknowledgement before issuing a suffix. The verifier checks the suffix through the signed checkpoint, not every omitted block before the target. No original file, raw file digest, source code, or participant identity is included. This does not prove device attestation, participant signatures, file reading, independent consensus, settlement, or a live checkpoint.
- **Trust and time.** Ordinary builds trust only the bundled synthetic pin (and a disposable Preview pin if explicitly configured). Neither a proof nor its transport can add an issuer. An isolated rehearsal supports complete, expiring trust checkpoints authenticated by an independent 2-of-3 signature quorum. Retirement preserves signatures issued strictly before the cutoff; compromise revocation rejects all signatures from that key. The proof's own future-date tolerance (five minutes) and historical staleness label (over seven days) are separate from checkpoint expiry. Offline checks use the device clock and cannot discover revocations, newer checkpoints or a competing history. See the [trust update and recovery runbook](wls-verifier-trust-runbook.md).
- **Execution and privacy.** Files are not uploaded or retained in app storage. The service worker caches only the static app and synthetic fixtures contained in its bundle, not files opened by users. The CSP denies connections from the page and its Blob worker. The interpreter admits only bounded instructions, runs off the UI thread, limits cycles, call depth, stack, strings and output, and gets terminated if it fails to return within three seconds. It exposes no arbitrary filesystem, network or host operations. Preview accepts proof files up to 768 KiB, compiled programs up to 256 KiB, and file suffixes up to 1,000 blocks. The redacted audit download contains only the type, issuer class, check statuses and replay result; it contains no times, contents, identifiers or hashes. It is an unsigned local report, not an additional proof.

## Test evidence

| Environment | Evidence |
| --- | --- |
| Node 22.23.4, isolated PostgreSQL 16.10 | Private export rejected the wrong actor, mismatched session header, foreign origin, false consent, different compiled bytes and pre-pilot receipts. The signed proof replayed to the original stored result without changing the receipt. The file endpoint exported two genuinely linked disposable acknowledgement records, without private metadata, and refused earlier or unknown records. Both suites: 19 passed, 3 separate editor browser tests not selected. |
| Chromium 155.0.8059.79 and Linux WebKit 27.2, 390×844, disposable loopback host | Both engines accepted synthetic proofs and refused a changed program. No proof-operation traffic; native CSP blocked connection probes in the document and its Blob worker. Offline reload succeeded with the host shut down; both proof types verified, the build replay matched, and a deliberately non-responsive worker was terminated. Audit downloads contained only the promised status fields. |
| Samsung Galaxy Chrome → iPad Safari (24 November 2026, participant evidence) | The iPad shows the exported Preview build proof with authenticity and integrity verified, then `MATCH` after replay. The founder confirmed Wi-Fi and mobile data were off. A separately downloaded altered test copy was rejected at the issuer-signature check while offline. These screenshots do not establish a disconnected cold reopen, a final same-block match and mismatch on the iPad, or a separately distributed verifier. |

Conformance tests also cover changed inputs, result, signature, proof/runtime version and domain; unsigned trust material, unknown and revoked issuers; staleness and future issuance; mismatched or missing file links; oversize, duplicate-key and malformed files; and malformed VM instructions or exhausted bounded recursion. A server–browser parity vector produces `42 Ψ -3` in 15 cycles with result SHA-256 `9747436bdd24081b7434abfffb136bba77dfeef231c43a42b2e0cca91dac2b97`. This demonstrates replay for the implemented profile and tested vectors, not whole-Python equivalence or a separately written VM.

### Signing-key change rehearsal

Five saved proofs (old build and file before cutoff, old build at cutoff, new
build and file) were reused byte-for-byte. Native Chromium 155.0.8059.79 and
Linux WebKit 27.2 agreed:

| Copy | Old proofs before cutoff | Old proof exactly at cutoff | Replacement proofs |
| --- | --- | --- | --- |
| Old shell, disconnected | Verified | Verified: old policy has no retirement yet | Unknown issuer |
| After importing rotation offline | Verified | Rejected: outside issuance window | Verified; build replay matched |
| After importing compromise revocation offline | Revoked | Revoked | Verified |
| Fresh browser profile with revocation in its release baseline | Revoked | Revoked | Verified |

The old copy failed closed after simulated checkpoint expiry and recovered
by importing the signed rotation without resetting its clock or storage. The revoked
state survived offline reload and could not be rolled back to the signed
rotation file. Revocation also cleared an already-verified result in another
open tab. The fresh profile rejected again when offered an older signed file.
The loopback host observed no proof-operation or trust-import traffic. These
are browser-engine results with synthetic authority, not physical-device or
production-distribution evidence.

## Findings and release gates

| Severity | Finding | Status |
| --- | --- | --- |
| Critical | No critical failure observed in the bounded pilot checks. This is not a third-party finding or certification. | Independent review has not taken place. |
| High | A verifier and its pinned keys can be replaced by whoever controls its delivery origin. The Preview origin also serves NexusOS workspace pages. | The shared-origin production build emits a notice only. A separate synthetic-only candidate is ready for review. An independent host, authenticated release and recovery, and custodian approval are still required. No live keys are provisioned. See [independent delivery and release checks](wls-verifier-independent-release.md). |
| High | A fully offline copy cannot learn of key compromise or newer checkpoints on its own. | Mitigated in rehearsal by independently signed, bounded-lifetime checkpoints and manual offline import; old copies remain unaware until update or expiry. Production requires a separately reviewed custody and delivery process. |
| Medium | Linux WebKit and Chromium do not establish broad physical mobile compatibility. | The participant demonstrated an exported build proof verifying and replaying offline on the iPad. A cold reopen after closing the browser, reverse-device coverage, reconnection and cross-reference with the live Explorer, and full compatibility remain unverified on these devices. |
| Medium | Exporting the compiled program can disclose embedded literals even though sources and attachments are not included. | Mitigated for the pilot by explicit owner consent and a warning. Transport confidentiality remains the user’s responsibility. |

## Reproduce

Committed public samples and pins: `artifacts/wls-verifier/src/samples/`. Run the focused tests with `node_modules/.bin/vitest run --project server scripts/wls-portable-proof.test.ts`. Build the Preview browser bundle with `PORT=19549 BASE_PATH=/wls-verifier/ pnpm --filter @workspace/wls-verifier run build:preview` and run `node_modules/.bin/tsx scripts/check-wls-verifier-browser.ts chromium`. For WebKit, use `webkit` as the argument and the workspace’s existing Playwright browser and host libraries. The PostgreSQL suite uses temporary, socket-only databases and never requires a live database.

For the trust protocol, run `node_modules/.bin/vitest run --project server scripts/wls-verifier-trust.test.ts`. Reproduce the offline install matrix with `node_modules/.bin/tsx scripts/check-wls-verifier-trust-browser.ts` (optional `chromium` or `webkit`). Set `PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright"` on this workspace if using its cached browser downloads. The script makes two isolated rehearsal builds and keeps disposable private keys in memory only.

To provision a fresh **disposable** private key after a new workspace checkout, run `node_modules/.bin/tsx scripts/wls-portable-fixtures.ts --pilot`, then restart the managed WLS Verifier Preview. The generator keeps the key and its public pin in ignored `generated-artifacts/`; only the public pin is baked into the pilot Preview client. The server issues proofs only in development. The independent release candidate contains only the committed synthetic pin. A lost or replaced Preview key changes the Preview trust set; do not re-sign existing records to work around a cutoff. No production signing key is provisioned or needed for this audit.
