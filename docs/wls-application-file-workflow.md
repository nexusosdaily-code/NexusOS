# Application WLS file workflow

Integration: 18 November 2026. Physical-device evidence review: 19 November 2026.

## What is connected

Open **Direct file exchange → WLS-authorised file requests and NexusOS
receipts**, or `/workspace/wls-files`. Both participants use their existing
signed-in accounts. The ordinary file-sharing interface remains separate.

This is the first application-integrated, non-financial workflow connecting:

1. Editable WLS source and explicitly inspected bytecode.
2. Real `WLS-CORE/1` VM execution, checked again by the server.
3. The versioned `files.request_transfer/1` capability, bound to one operation,
   canonical recipient, selected file size and SHA-256 digest.
4. Recipient acceptance and the existing native WebRTC/integrity-worker transport.
5. Local byte verification, a saved participant verification assertion, and a
   **separate explicit recipient acknowledgement**.
6. A durable private receipt, followed by separately recoverable inclusion in
   the NexusOS application-managed blockchain table.
7. A blinded public commitment and linked details in the existing Nexus Explorer.

Compilation does not initiate a transfer. A VM halt is not delivery.
A transport acknowledgement is not the explicit durable acknowledgement.

### Nearby sharing handoff (development only)

Further Bluetooth development, Android legacy expansion and native BLE testing
are stopped unless explicitly restarted by the founder. Existing implementation,
historical evidence and working online sharing/offline verification are preserved
within existing access and release boundaries. The following handoff is retained
reference, not authority to resume installation, enrolment or physical tests.

The same workspace can show nearby receipts saved by the existing native
Bluetooth pilot. `/p2p-terminal` retains the historical Galaxy/iPad setup
requirements. The browser
does not initiate Bluetooth, accept files on behalf of a recipient or fall
back to an upload. The existing online WLS file request is unchanged.

On the native app, verification, explicit acknowledgement, waiting evidence,
and rejected evidence are separate. The encrypted queue holds evidence, not
the file. Reconnecting and retrying either returns the original private
receipt or reports a rejection without undoing a local byte check. A saved
receipt can be opened by either participant in **WLS Files → Nearby sharing
and private receipts** or through the native receipt’s exact link. A receipt
link identifies the record but grants no access.

No block is written by reconciliation. For newly eligible nearby receipts,
the participant approves the exact blinded inclusion separately. Explorer
opens WLS Verifier for that same public record. Save the separate signed
`.wlsproof` and `.wlsblock` reference, then open both in the prepared Verifier
to compare without contacting NexusOS. The reference is not a proof; a result
does not check live history, revocation or independent consensus. See the
[pilot runbook](wls-offline-pilot.md#run-the-physical-checks) for the blocked
physical handoff and the separate automated evidence.

## Participant physical-device milestone — 19 November 2026

The participants supplied screenshots, device photographs and confirmations
from their development sessions. This is participant-provided evidence, not an
independent browser recording or remote-device attestation.

| Check | Evidence and result |
|---|---|
| PC → iPad | A 52.7 KiB document progressed from requested to verified; the iPad browser showed download complete. |
| iPad → PC | The return document was locally verified, downloaded, opened in Word and explicitly acknowledged. |
| Durable recording | The reverse operation progressed to Included and displayed a receipt and blinded commitment. |
| Explorer inspection | Development block 16 displayed WLS file receipt · non-financial, with Public linkage checked. |
| Fresh evidence read | After Refresh evidence, the same block remained visible with the integrity label and without the stale-observation warning. |

This establishes a participant-demonstrated happy path through **WLS source →
bytecode → VM authorisation → recipient acceptance → file verification →
explicit acknowledgement → durable receipt → NexusOS inclusion → Explorer** for
the iPad-to-PC direction. It does not establish inclusion of the separate
PC-to-iPad operation. Explorer refresh is a fresh server read, not evidence of
recovery from an application/server restart or an interrupted physical transfer.

The initial physical test exposed a resolver mismatch: the directory provided a
registered wave URI while generic wallet resolution returned an internal wallet
address. The WLS path now resolves the exact self-owned registration to its active
owner while retaining the original URI bound by the VM. It rejects unregistered
same-channel paths, forged registrations and inactive recipients. Existing wallet
resolution for other features was not changed.

The workspace now exposes the existing searchable recipient directory. Selecting
another recipient clears the selected file and permission. A focused set of
36 tests passed across the resolver/route/database, VM, block-permission and
recipient-interface checks, with TypeScript also passing. Those focused checks
are not a fresh complete production-build or full-suite result for later source
changes.

### Remaining physical-test and interface limits

- A sender's local progress label can remain at 99% after the recipient has
  verified or acknowledged the file. This is an unresolved display issue; do
  not use that percentage alone to decide delivery or ledger inclusion.
- Both-direction acknowledgement/inclusion, physical interruption/recovery,
  server-restart durability, broader device/network coverage and production
  validation were not demonstrated by these screenshots.
- The [gated roadmap](wls-nearby-sharing-roadmap.md) records later online QR
  test evidence separately from this PC/iPad milestone. Neither milestone
  establishes Bluetooth-only delivery or offline receipt reconciliation.
- Raw screenshots, private filenames, participant identities, wave addresses,
  file digests and account-specific receipt identifiers are not reproduced in
  this public disclosure. Existing public projections remain blinded.

## Participant receipt recovery — 25 November 2026

Development photos show one WLS Files operation on both participant views.
The iPad recipient had verified and downloaded the file, and the original
request showed **Acknowledged** with **Recover record** available. In the
subsequent iPad photo, the same operation shows **Included**. This is
participant evidence that an acknowledged request advanced to inclusion
through the existing receipt recovery path. It is not a new file request.

The later workspace view shows block 26 in its public linkage panel. The
anonymous Explorer read from the development preview available to this
workspace reported 23 blocks and did not return block 26, so the exact
public block match was not independently confirmed. The photos do not
establish the sender's device, a browser reload or service restart, an
interrupted transfer, or a duplicate-free retry after a forced fault.

## What each state means

| State | Meaning |
|---|---|
| requested | Authenticated host accepted the exact authorised VM request. |
| accepted | The addressed recipient accepted; signalling may proceed. |
| verified | The recipient client checked bytes and saved its assertion. |
| acknowledged | The recipient separately acknowledged the verified operation. |
| receipted | The private receipt was durably saved; inclusion may still need retry. |
| included | A matching non-financial block record was saved. Inspect its integrity label separately. |
| cancelled | A participant cancelled before explicit acknowledgement. |

Recovery retries only receipt/inclusion persistence. It does not retransmit the
file or automatically repeat a financial action. Exact repeated requests reuse
the original operation; changing its bound contents is rejected.

## Integrity, privacy and financial boundaries

The public `NEXUS_WLS_FILE_V1` envelope contains version, global block number,
receipt identifier, blinded commitment, preceding **WLS-file-domain** hash and
current hash. Hash inputs use recursively key-sorted JSON (UTF-16 key ordering,
original array order) and SHA-256. A private random nonce blinds the receipt
commitment. Appending shares the existing global block-allocation lock, but not
the monetary receipt format or monetary authority.

Public verification also requires a matching saved private receipt and
commitment. An arbitrary envelope with a plausible hash is not sufficient.
The public API omits filenames, raw file hashes, source, participant identities
and private nonces. Operation details require both an authenticated participant
and the expected account header. Public identifiers, counts and timing remain
visible; this is not operator-inaccessible encryption.

The financial SQL guard grants **one exact, parameter-bound, zero-reward file
record INSERT**. It does not grant wallet, staking, contract-state or other
financial writes. This workflow cannot mint, transfer, stake or repair balances.
No historical confirmation is manufactured.

This is application-managed evidence, not independent distributed consensus,
Bitcoin confirmation, proof of reserves or remote device attestation. Server
records bind the participant's assertion; the server does not receive the file
body or independently witness a physical receiver's disk.

## Current bounded scope

- Nonempty files up to **64 KiB**, with private filenames up to 128 characters.
- One request per operation; at most 20 pending requests per sender and four
  simultaneous native connections per workspace.
- At most 64 signalling messages per operation and 120 mutation requests per
  account per minute; the in-memory limiter fails closed at its capacity.
- Private activity and public lists show the latest 50 records, not an exhaustive
  account statement. Public WLS linkage verification fails closed above 1,000
  records; a reviewed scalable verifier is needed before exceeding that limit.
- STUN is used by the ordinary native transport; TURN availability and connection
  success across arbitrary networks are not guaranteed.
- Downloads live in browser memory. Reloading cannot recreate a received file,
  but acknowledged receipt/inclusion work remains recoverable.
- This does **not** route calls, livestreams, marketplace actions or every
  application function through WLS. It is a migration stage toward the founder's
  whole-project WLS goal, not a completed rewrite or new photonic hardware.

## Reproducible verification

`bash scripts/test-browser-wls-application.sh` uses the actual workspace
component, compiler, VM, file transport, integrity worker, production route
handlers, financial SQL guard and explorer projection with disposable accounts
and PostgreSQL. Native Firefox runs in a loopback-only network namespace;
fixture fake audio grants loopback ICE enumeration but is never transmitted.

On 25 November 2026, the native checks passed for two distinct, byte-exact
64 KiB files in opposite directions, each reaching an already-open receiver.
The receiver explicitly accepted and acknowledged each request. Separate
receipt and inclusion storage failures were recovered after browser reload.
Retrying from both sessions kept the original receipt and Explorer block,
without sending new signals. The two directions had distinct receipts and
matching non-financial Explorer records.

Cancelling a requested transfer prevented acceptance and produced no receipt
or block. Reloading the recipient after verification but before acknowledgement
discarded the locally held file; the saved verification did not become an
acknowledgement, receipt or inclusion. This exercises browser-session loss
after verification, not a mid-transfer network or radio interruption.
Account switching, public projection and desktop/mobile layout were also
checked. These are isolated synthetic-account checks, not physical-device or
real-account evidence.

Focused database and policy tests also reject changed retry IDs, nonparticipants,
premature or forged acknowledgements, inactive accounts, malformed read
responses, fabricated envelopes, private receipt tampering and unrelated
financial writes. The disposable PostgreSQL integration test also forced an
inclusion transaction failure, restarted the actual database process, then
recovered the same saved receipt into one block with no signalling or wallet
balance change. This does not attest to a restart of the deployed application.
Full build/test results are recorded separately for the specific source
revision being checked.

The additive development schema is represented in Drizzle and
`migrations/20261118_wls_file_operations.sql`. No startup or build-time production
DDL, authentication bypass or financial backfill was added.
