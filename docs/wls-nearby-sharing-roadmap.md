# WLS nearby sharing roadmap

**Current status — 27 November 2026: further Bluetooth development,
Android legacy expansion and native BLE testing are stopped unless the
founder explicitly restarts them.** This supersedes the earlier continuation
direction below. Existing code and historical evidence are preserved; working
online sharing and offline verification remain available within existing access
and release boundaries. Physical BLE delivery remains unverified.

The gates below are a retained historical design, not an active work queue.
For the current non-transport direction see the versioned
[WLS source and incremental trust roadmap](wls-source-trust-roadmap.md).

**Historical status: development pilot implemented; physical verification open.**
The [native Bluetooth pilot](wls-offline-pilot.md) is development-only
and disabled unless explicitly enabled on a disposable service.
Physical Galaxy/iPad delivery and native receipt reconciliation have not
been verified. The website’s `/p2p-terminal` guide points to the installed
app’s Device and Receipts tabs and to WLS Files. A participant can separately
include a newly synced receipt, open its exact Explorer block and save a proof
and reference for offline comparison. These handoffs were checked in disposable
automation, not on the physical pair. The guide does not enable the pilot or
authorise production tests, schema changes or publication. On 25 November
2026 the founder directed development to continue, lifting the development
pause. The [consolidated verification record](wls-offline-pilot.md#consolidated-development-verification)
separates rerun software checks from the remaining physical acceptance.
Neither online QR nor offline proof comparison establishes Bluetooth delivery.

## Gate A — finish the current PC/iPad baseline

The [current workflow record](wls-application-file-workflow.md#participant-physical-device-milestone--19-november-2026)
describes participant-provided evidence. The initial PC → iPad run reached
verification and download. Later founder-supplied screenshots showed the iPad
opening the received document and the PC matching its signed acknowledgement
to the exact Explorer record in WLS Verifier. iPad → PC evidence separately
showed explicit acknowledgement, a durable receipt, inclusion and a refreshed
Explorer read. These tests count and should not be repeated as if absent.
They are not proof of physical interruption or restart recovery.
The current activity UI prioritises saved operation states
over local transfer percentage; verify that on devices rather than assuming
the earlier 99% display issue is resolved there.

The founder also reported a later two-device Samsung Chrome run, with one
device on mobile data and the other on Wi‑Fi. An initial request was accepted
but did not connect. A fresh request reached verification, explicit
acknowledgement, receipt inclusion and an Explorer linkage check. That is
evidence for one cross-network run, not recovery of the original request,
proof of the WebRTC route, or a replacement for either PC/iPad direction.
Do not repeat the Samsung run as part of Gate A.

### Screenshot review and remaining checks

The 19 November development screenshots show two distinct operations. The
iPad's recipient view shows the PC → iPad request as verified with the download
complete. The PC's recipient view shows the return operation as acknowledged
and later included. Explorer shows the matching non-financial linkage for the
return operation after refresh. The screenshots confirm the recorded milestone;
they do not show a second receipt or an interrupted or restarted session.

| PC/iPad development check | Status |
| --- | --- |
| PC → iPad: complete the request through acknowledgement, a private receipt and matching non-financial Explorer linkage | **Partial.** Verification and download were demonstrated. Acknowledgement, receipt and Explorer linkage were not demonstrated for this direction. |
| iPad → PC: complete the request through acknowledgement, a private receipt and matching non-financial Explorer linkage | **Passed for the recorded run.** The downloaded file was opened, the recipient acknowledged it, and Explorer showed the same linked block after refresh. |
| Independently match the downloaded bytes in both directions, verify sender status, and confirm two distinct receipts with the right Explorer links | **Not tested as a paired check.** Prior local verification and download do not constitute an independent byte comparison or establish two distinct receipts. Reuse prior evidence where it can be matched privately to the exact operation. |
| Interrupt or cancel before acknowledgement without showing success or writing a receipt or block | **Not tested on physical devices.** |
| Recover after acknowledgement and reload without sending bytes again or creating duplicate receipts or blocks | **Partially demonstrated on a physical iPad.** The [25 November evidence](wls-application-file-workflow.md#participant-receipt-recovery--25-november-2026) shows the same acknowledged operation becoming included. Physical reload, forced-failure recovery and duplicate-free retries were not demonstrated. |

### How to close the baseline

1. With willing participants, use two independently signed-in sessions in
   development. Record device/OS/browser versions, source revision, date,
   network setup and transfer direction. Use distinct, non-sensitive files no
   larger than 64 KiB; retain expected size and digest privately.
2. In each direction, compile and inspect, select the exact canonical
   recipient and file, then explicitly authorise and run. Confirm the
   already-open receiver sees the request, separately accepts it, verifies and
   downloads the exact bytes, and explicitly acknowledges. Compare the
   downloaded bytes or an independently computed SHA-256. Confirm the sender
   sees the corresponding saved state, not a misleading transfer percentage.
3. Check the private receipt and matching included record for **each**
   direction. Refresh Explorer and verify non-financial linkage, with no
   filename, raw digest or participant identity in the public projection.
4. Exercise interruption and explicit cancellation before acknowledgement on
   separate transfers. Confirm there is no false success, receipt or
   inclusion. If file memory is gone, deliberately start a new transfer.
   Separately exercise receipt/inclusion
   retry after acknowledgement and reload: the original operation and receipt
   must survive, with no second transfer or duplicate record. Use only an
   approved disposable service for forced failures or service restart. A
   browser reload or Explorer refresh is not a server restart.

Record **passed**, **failed**, **not tested** or **not supported** for each
observation. Keep private evidence private; publish only redacted summaries
after review.

The [isolated baseline rerun](wls-application-file-workflow.md#reproducible-verification)
on 25 November passed in both directions, with separate receipts, cancellation
and a receiver reload before acknowledgement. The disposable database restart
check also passed. This is supporting evidence, not physical PC/iPad,
mid-transfer network interruption, or camera evidence. Count the separate
physical iPad receipt-recovery observation above, and run only the checks
still missing. Gate A is **partially demonstrated, not passed** and remains
open for release review: use willing participants with a PC and iPad in
independent signed-in development sessions, and an approved disposable service
for forced failures. This does not discard the separate online QR evidence.

## Gate B — add QR to the existing WLS file workspace

### Online invitation and user flow

The signed-in recipient displays, revokes or replaces a receive invitation
with a countdown. The signed-in sender can scan it in the workspace, paste the
link deliberately, or open it via an ordinary camera. The application
resolves the canonical registered wave address and server expiry before the
sender selects a file. Preserve manual recipient selection. Changing the
recipient **or invitation** clears the selected file, in-flight file hashing
and approval, even when the address looks the same; account changes clear all
invitation state, abort stale requests and stop camera tracks.

The existing path remains in force: **select file → compile and inspect
bytecode → explicitly authorise and run exact request → server checks VM
capability → recipient separately accepts → WebRTC and byte check → explicit
acknowledgement → private receipt → recoverable inclusion and blinded Explorer
record**. Scanning does not compile or execute code, send bytes, acknowledge,
or start a financial action. It is recipient discovery, not proximity proof,
transport encryption, Bluetooth, offline delivery or independent consensus.

### Lifecycle and admission contract

```text
                    resolve and review (no consumption)
                         ┌─────────────┐
issue or replace ──► active ───────────┘
                         ├─ server deadline reached ──► expired
                         ├─ revoke or replace ────────► revoked
                         └─ explicit WLS admission ───► consumed + operation
                                                          │
                                   same sender + exact retry returns original
```

- Use a cryptographically random 256-bit secret and store only its hash.
  Bind it to the issuing account and that account's exact canonical address.
  One active unused invitation per recipient; replacement revokes the old
  one in the same transaction. Expire at five minutes using server/DB time.
  Check expiry at the consumption decision after acquiring locks, not against
  the client countdown or a pre-lock transaction start time.
- Use the existing session, expected-owner header, active-account and
  same-origin protections. Resolve with a bounded authenticated request body
  and no admission side effects. Return just the canonical recipient and
  expiry needed for review. Limit resolve attempts, cap creation at ten per
  minute per account within the current WLS mutation budget, and bound
  storage/cleanup. Do not confuse the issuer binding with an exclusive sender
  binding before admission: a forwarded token may let another signed-in
  account request a transfer, but never accept one on the recipient's behalf.
- Extend the existing admission transaction: retain the operation and sender
  serialization, agree on a consistent lock order across invitation actions,
  and recheck canonical registration, active parties and token state under
  that boundary. Bind the invitation to the immutable request (sender,
  recipient, operation ID, file name/size/digest, source and program commitment).
  Consume and insert the operation together, or roll back both. Two senders
  cannot consume the same invitation. Cancel, revoke or timeout cannot free
  a consumed invitation for reuse.
- Preserve the existing duplicate-request behaviour: the same signed-in
  sender can recover an exact committed operation when the response is lost,
  even after the invite expires. Keep durable private evidence of the
  invitation binding on the operation so cleanup does not break that check.
  Do not accept a changed request, substitute token, or omit an invitation to
  match an invite-bound retry. An expired invitation cannot admit a new
  operation. Receipt recovery must not retransmit files.

### Threats and checks before the gate can pass

| Risk | Required design and evidence |
| --- | --- |
| Malicious scan or open redirect | Accept only the exact configured trusted origin, workspace path, and bounded versioned invitation payload. Reject foreign origins, arbitrary navigation, extra executable data and malformed input. Scan and paste share the same validation. |
| Secret escape | Generate the QR locally with a reviewed library; never send its payload to a remote QR service. Carry the secret solely in a URL fragment; remove it before telemetry or sign-in redirects can read it. Keep it only in memory, never query/path, storage, logs, crash reports, referrers or Explorer. Use private no-store responses and restrictive referrer handling. Explain that external camera apps or screenshots are outside app control. If sign-in cannot safely preserve the secret, rescan after sign-in. |
| Replay, replacement, or lost reply | Exercise expiry boundary, rotate/revoke races, concurrent senders, rolled-back admission, and exact retry after a deliberately lost response. Assert one original operation, no extra signals, bytes or receipts, and no exposure of consumed operation details to another account. |
| Stale approval or account session | Reject cross-origin, wrong-owner, inactive-party and mismatched-address requests. Exercise account switch, late resolution/hash completion, edited source/file and stale permission. Confirm camera stops after cancellation, account change and unmount. |
| Unclear or unavailable action | Give bounded errors for expired, revoked, malformed, consumed or unavailable invitations without leaking private records. Test camera denial, missing camera, cancelled scans, ordinary-camera link opening, paste, accessibility and no automatic fallback to another recipient. |
| Unchanged core boundaries | Prove 64 KiB and financial guards, explicit recipient acceptance/acknowledgement, byte verification, receipt recovery and private/public projection on the QR path and manual path. No invitation metadata in receipts or Explorer. |

Reuse the lazy `html5-qrcode` scanner pattern where suitable, not the wallet
QR generation service. Lazy-load the local encoder/decoder and check bundle
budgets. Extend the disposable PostgreSQL coverage and isolated native
browser harness with actual encode/decode, two independent sessions, emitted
integrity workers, byte-exact delivery and Explorer lookup. Keep the loopback
network guards. The isolated Firefox test decoded the actual QR image with
the application's decoder and matched it to the shared invitation without
starting a send. The same browser pair then exercised fresh QR invitations in
both directions and back to the initial direction, verifying the received bytes
and the separate acknowledgements. That test decoded images, not camera footage.

On 25 November, the focused invitation-link and disposable PostgreSQL suites
passed all 18 checks against the app source at `415ea775`. The checks cover
fragment removal, fresh links in an already-open tab, revocation and expiry,
one-use admission, exact retry and rollback if operation insertion fails.
These are not a new camera run or production validation.

The founder separately confirmed testing online QR scans on both an iPad and a
Samsung Galaxy. WLS Files screenshots show file verification and recipient
acknowledgement, but those screens alone do not show how the invitation was
opened. Credit the physical scan tests as user-confirmed. The participant also
reported online file exchange on Samsung mobile data and iPad Wi-Fi, plus a
separate QR run that succeeded from iPad to Galaxy and then failed on a role
reversal and again on a repeat of the first direction. Do not infer which
camera app was used, broad reliability, the selected WebRTC route, or
Bluetooth/offline delivery from this evidence. No repeat of the same phone and
tablet scan is required to credit the baseline.

## Gate C — choose native transports from device evidence

Inventory the actual PC, iPad and intended phones. For each
direction and candidate native BLE, platform nearby API or cross-platform SDK,
record OS/SDK, hardware, central/peripheral roles, permission and foreground
limits, connectivity requirements, pairing result and byte-transfer result.
Mark untested and unsupported combinations explicitly. A browser
Web Bluetooth demonstration is not a cross-platform transport decision.
The founder selected BLE-only sharing on the Samsung Galaxy/iPad pair. The
pilot keeps the Galaxy central and iPad peripheral in both file directions.
Support beyond this pair or materially different recovery and transport
policies require a separate decision. The pilot reuses NexusOS identities
and the existing WLS receipt model.

### Candidate assessment — 25 November 2026

| Device pair | Evidence in hand | Native transport assessment |
| --- | --- | --- |
| iPad ↔ Samsung Galaxy | Online QR scans on both devices and reported online WLS delivery. No confirmed native permissions, OS versions, or offline byte runs. | Both directions **not tested** over native Bluetooth. Try Android as BLE central and iPadOS as BLE peripheral in the foreground, then exchange test data both ways with those roles held fixed. |
| PC ↔ iPad | Earlier online WLS runs; no PC available in the latest session. Its OS and adapter capabilities are unknown. | Both directions **not tested** over native Bluetooth. Inventory the PC OS, Bluetooth adapter and supported roles before selecting any test. |
| PC ↔ Samsung Galaxy | No pair evidence for this assessment. | Both directions **not tested**. Do not infer support from iPad/Android or desktop browser behaviour. |

[Apple Core Bluetooth](https://developer.apple.com/documentation/corebluetooth)
and [Android BLE](https://developer.android.com/develop/connectivity/bluetooth/ble/ble-overview)
are candidates for a **Bluetooth-only** test. Check the iPad Bluetooth
permission and [Android Nearby devices permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions)
for the actual roles and OS versions. If the PC runs Windows, check the
[adapter's peripheral-role support](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth.bluetoothadapter.isperipheralrolesupported)
rather than assuming every Bluetooth adapter can act as a peripheral.
[Google Nearby Connections](https://developers.google.com/nearby/connections/overview)
can use Bluetooth, BLE and Wi-Fi without internet; treat it as a separate
mixed-radio candidate, not Bluetooth-only proof.
[Web Bluetooth](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API)
is not a cross-platform browser-to-browser file delivery plan.

**Recommended pilot, not a support claim:** Start with only the iPad and
Galaxy, in the foreground, and distinct harmless files up to 64 KiB. Log the
actual device and OS versions, permissions, roles and transport. With Wi-Fi
and mobile data disabled on both devices and only Bluetooth enabled, require
matching downloaded bytes in both directions. Also exercise denied permission
and disconnect without false success. Discovery or pairing alone is not a
pass. A separate implementation milestone is not evidence of delivery
on the physical pair, and this assessment does not approve a rollout.

Approve the supported pair and connectivity limits before a transport build.
Make a separate choice about offline authority: enrolled device identity,
protected keys, explicit consent on both devices, loss/revocation and recovery.
Reuse NexusOS identities and receipt contracts. A local verification result
must not appear as a server-validated or publicly included receipt.

## Gate D — prove nearby transfer on supported pairs

Use established authenticated channels bound to the intended peers and
invitation, with explicit consent on both sides and no silent transport
downgrade. Test up to 64 KiB first. Label Bluetooth-only delivery separately
from Bluetooth-assisted Wi-Fi delivery; pairing alone is not delivery.
Verify exact bytes, resource limits, cancellation, disconnect, reconnect
and duplicate suppression on each supported physical pair. Do not raise the
file bound without a separate review.

## Gate E — prove offline delivery and later reconciliation

Use previously enrolled device identities, approved key recovery, a
short-scoped offline authority and a separately versioned, bounded WLS
execution profile. Bind a fresh session challenge, both parties, operation
identity, profile, source/bytecode commitments and file digest to the
authenticated exchange. Do not reuse online QR expiry/single-use semantics as
proof of server time or revocation while disconnected. Device signatures
show key possession, not human action, independent attestation or proof
against a compromised peer.

Persist consent and receipt assertions in an encrypted, size-bounded local
outbox with explicit key/storage-loss handling. It need not persist the file.
Show **verified locally → pending submission → server validated → receipt
saved → inclusion confirmed** as distinct states. Submit idempotently after
reconnection without resending bytes. Revalidate authority, bindings,
consents and deduplication server-side; preserve device-asserted times
separately from server acceptance/inclusion times. Reject or hold conflicting,
revoked, expired or invalid evidence, without inventing an earlier online
confirmation. Local delivery can succeed even when server policy later
rejects its evidence.

Test with internet disabled, app restart, radio loss, clock changes, tampered
or replayed evidence, competing devices, permission/key revocation, full
storage and interrupted reconciliation. Gates C–E have a development
implementation and workspace tests. They are **not passed** until the
physical checks in the pilot runbook succeed. No offline payments, wallet
changes or live-fund tests are in scope.

## Gate F — review each release separately

For each independently releasable stage, record supported device/OS/browser
combinations, source revision, automated and physical evidence, skips and
blocked checks. Run focused checks, TypeScript, full release checks and
production artifact budgets with disposable test data. Review any additive
managed schema diff in Publish; never copy development data, write production
DDL, repair balances or backfill historical evidence. Disclose only what was
verified, without raw invite secrets or private participant evidence. GitHub
and website disclosure and publishing remain separate user decisions.
