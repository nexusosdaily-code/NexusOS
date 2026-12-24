# NexusOS Offline Sharing — development pilot

**Current status — 27 November 2026:** further Bluetooth development,
Android legacy expansion and native BLE testing are **stopped unless the
founder explicitly restarts them**. This supersedes the 25 November continuation
direction. Existing implementation and historical evidence are preserved.
Working online WLS Files sharing and offline proof verification remain available
within their existing access and release boundaries. No successful physical
Bluetooth delivery is claimed.

The runbook below is retained historical guidance, **not an instruction or
authorisation to install builds, activate a service or resume testing**.
Physical Galaxy/iPad acceptance is unverified; signed native binaries and
the required devices/build hosts were not supplied to this workspace.
Shared-service activation, publication, production migration, relay, fallback
and wallet actions are not enabled by completing the software checks.

## Consolidated development verification

The following checks were rerun against the merged implementation on
25 November 2026. These are development results, not a production release
or a substitute for native compilation and physical Bluetooth operation.

| Work | Verified here | Still requires device or host access |
| --- | --- | --- |
| QR and WLS Files baseline | Firefox decoded the actual QR image, transferred 64 KiB using the application in both directions and back, verified exact bytes, and recovered failed receipt/inclusion writes without retransmission. Separate accounts could open the private request and receipt; an unrelated account could not. | Physical interruption, restart and recovery checks not shown by earlier device evidence. Do not repeat already demonstrated ordinary transfers or user-confirmed camera scans. |
| Native offline transfer and private sync | Native TypeScript; protocol, encryption and queue tests; iOS and Android JavaScript/Hermes exports; disposable PostgreSQL checks of duplicate/concurrent reconciliation, lost confirmation, authority failures and private access. | Signed native binaries, real Galaxy/iPad Bluetooth transfer with other radios off, independent exported-byte comparisons and queue retention after an offline cold start. JavaScript exports do not compile the Swift/Kotlin radio modules. |
| Offline-sharing home | Setup and deep-link destinations, separate simulator route, native Receipts entry, WLS Files entry and Verifier entry passed focused UI tests. | Installed-app link handling on the Galaxy and iPad. The live development page could not be screenshot-verified during the separate server-memory investigation. |
| Receipt → Explorer → Verifier | Disposable database tests bound explicit inclusion to the same receipt and rejected a different receipt for identical file bytes. Chromium verified saved file/build proofs with the host stopped and rejected altered proof data. | The complete native-device-origin sequence through reconnection, explicit inclusion and another offline comparison on the physical pair. |

The PC/iPad field evidence already supplied by the founder counts: the
document was received and opened on the iPad, and the PC matched its signed
acknowledgement to the selected Explorer record. This does not establish that
the native offline app transported those bytes by Bluetooth.

Reproducible checks (all disposable; no production database):

```sh
pnpm --filter @workspace/nexusos-offline run typecheck
pnpm exec vitest run --project server scripts/wls-offline-client.test.ts scripts/wls-verifier-handoff.test.ts server/wls-file-execution.test.ts server/wls-file-block-policy.test.ts
pnpm exec vitest run --project database server/wls-file-records.postgres.integration.test.ts
pnpm exec vitest run --config vitest.client.config.ts client/src/__tests__/wls-offline-home.test.tsx client/src/components/wls-nearby-receipts.test.tsx client/src/components/wls-file-workspace.test.tsx
bash scripts/test-browser-wls-application.sh
WLS_VERIFIER_PREVIEW_BUILD=1 pnpm exec tsx scripts/check-wls-verifier-browser.ts chromium
EXPO_NO_DOTENV=1 CI=1 pnpm --dir artifacts/nexusos-offline exec expo export --platform ios --output-dir ../../generated-artifacts/wls-offline/ios-export
EXPO_NO_DOTENV=1 CI=1 pnpm --dir artifacts/nexusos-offline exec expo export --platform android --output-dir ../../generated-artifacts/wls-offline/android-export
```

<a id="prepare-the-pilot"></a>

## Historical preparation requirements — stopped

1. Use a dedicated HTTPS development NexusOS service and a **disposable
   PostgreSQL database**. Set up the existing NexusOS/WLS schema there and
   apply `migrations/20261122_wls_offline_pilot.sql` in a transaction to that
   database only. On that disposable service only, explicitly enable the
   routes with `WLS_OFFLINE_PILOT=1` in the development environment. They
   remain disabled on normal startup and in Replit deployments. The additive
   migration is not part of production startup or post-merge database setup.
   Create two disposable NexusOS
   accounts with working sign-in and different exact registered wave
   addresses using existing development account setup.
2. Install a custom Expo native development build of
   `artifacts/nexusos-offline` on each device. The Galaxy needs Android 12+
   and Android SDK/Gradle tooling, USB debugging or a trusted internal
   sideload. The iPad needs a Mac with Xcode and Apple Development signing,
   device provisioning and iPad Developer Mode. The iPad must support
   CoreBluetooth peripheral mode and the Secure Enclave. Keep signing
   credentials in local platform tooling, not in the app, repository or chat.
   Both device builds use `io.wnsp.nexusos.offline` and
   `EXPO_PUBLIC_DOMAIN` set at build time to the disposable NexusOS service
   hostname. A Metro-fed development session is useful during setup but
   cannot establish offline cold-start behaviour: use an **embedded JS
   bundle** in a signed internal test binary for the radio-off and relaunch
   runs. Do not submit it to a store or publish the app.
3. In **Device**, start enrolment on each device, open the browser approval
   page, sign in to the right test account through NexusOS, enter the
   app's pairing code, and finish in the native app. The companion never
   takes a wallet secret. Exchange the displayed device IDs and exact wave
   addresses in person; each participant must **Prepare peer** while online.
   Android requires Nearby devices (scan/connect, not location or
   advertising). iPadOS requests Bluetooth access when starting nearby mode.
   A preview browser and Expo Go cannot load the pilot radio module.

<a id="run-the-physical-checks"></a>

## Retained physical acceptance criteria — not scheduled

The **Galaxy is BLE central** and always scans/connects. The **iPad is BLE
peripheral** and always advertises the pilot service. Start the iPad first in
both directions, choosing its file role, then start the Galaxy in the
opposite file role. Use System Settings to turn off Wi-Fi and cellular data
on both; leave Bluetooth on. Keep the app in the foreground. Use distinct
non-sensitive local test files, including a 65,536-byte file.

1. In each direction, choose the file on the sender, check the authenticated
   peer and exact WLS operation, then separately approve, accept, and
   acknowledge. The recipient exports its verified bytes; independently
   compare the exported file with the original (`sha256sum` or
   `openssl dgst -sha256` against each copy). The app's own digest, a
   pairing result, or signing a test transcript is not an independent
   byte comparison.
2. While both devices are still offline, verify the encrypted queue after
   force-closing and reopening. Check that local verification and waiting
   evidence are separate. Interrupt during a separate send and cancel
   before acknowledgement; confirm no false success. Check disabled or
   denied Bluetooth, and physical range/disconnect behaviour. Restart an
   interrupted incomplete transfer explicitly, never by falling back to
   Wi-Fi or an upload.
3. Reconnect either side first. If needed use **Sign in to sync only**.
   Check **Private receipt saved**; reconnect the other side and open the
   same receipt from both accounts. Repeat with simultaneous reconnect.
   With an approved disposable service, lose a reply after commit and
   retry; verify no second transfer, no extra receipt and no public block.
   A third account must not be able to open the receipt. From the native
   receipt choose **Open this receipt in WLS Files**. Sign in to the
   participant’s NexusOS account. Compare the full operation and receipt IDs
   in the two views. The app’s queued and previously saved copies are not a
   current check of server state.
4. Separately test expired and revoked authorities, changed evidence,
   clock changes and full encrypted storage using disposable devices and
   service data. Confirm **Needs review** does not retract verified bytes.
   Clock values in the receipt are device assertions; server acceptance is
   separately recorded by PostgreSQL.
5. Prepare WLS Verifier while online on the verifying browser. On the
   disposable service, a configured Preview issuer and its corresponding
   Verifier pin are required for a signed proof. In WLS Files, explicitly
   approve **Include in Explorer**, then **Open exact block**. Check that
   reloading or repeating inclusion reopens the same block. In Explorer,
   open WLS Verifier on that record and save both the `.wlsproof`
   acknowledgement and `.wlsblock` public reference. Switch off connectivity
   again, reopen the prepared Verifier, select the saved reference and proof,
   and check the exact match. The Verifier checks the issuer signature, full
   block hash, number and receipt ID, not live history or revocation.

The website's `/p2p-terminal` guide can open the installed internal build on
its **Device** or **Receipts** tab. Neither link grants access or starts a
transfer. If the link cannot open the app, launch **NexusOS Offline Sharing**
from the device launcher and choose that tab. From WLS Files, open **Nearby
sharing and private receipts** to find recent receipts after sync.

| Observation | Workspace evidence | Physical result |
| --- | --- | --- |
| Galaxy version and Android permission prompt | Requires Android 12+, BLE central, Nearby devices | Not tested; model and OS version unreported |
| iPad version and Bluetooth permission prompt | CoreBluetooth peripheral; requires Secure Enclave; no background mode | Not tested; model and OS version unreported |
| Galaxy → iPad, radios off, independent byte check | 65,536-byte protocol check with an in-memory packet pipe | Not tested |
| iPad → Galaxy, radios off, independent byte check | 65,536-byte protocol check with an in-memory packet pipe | Not tested |
| Cancel, disconnect, queue relaunch, full storage | In-memory interruption, encrypted storage rehydration, tampering, lost key and capacity checks | Not tested with native storage or radio |
| Private receipt, lost reply, duplicate/concurrent submit, peer read, and no block | Disposable PostgreSQL and HTTP integration tests | Not tested from the pilot devices |
| Altered, conflicting, bad-clock, expired, revoked, and unauthorised input | Disposable PostgreSQL and HTTP integration tests | Not tested from the pilot devices |
| WLS Files → exact Explorer record → Verifier | Disposable PostgreSQL verified participant access, one explicit block, private evidence exclusion, and rejection of a different valid receipt for identical bytes. Chromium reopened the saved proof and block reference with the host stopped. | Blocked; not tested on the Galaxy/iPad pair |

The reversed BLE roles, iPhones, Galaxy devices below Android 12 and
non-pilot models are outside the supported test plan. The workspace cannot
record physical OS versions, hardware permissions or a native delivery
result: the devices and their build/signing hosts are not attached.

## Boundaries and failure handling

- `WLS-FILE-OFFLINE/1` runs one fixed WLS source through the existing
  `files.request_transfer/1` capability. It binds one operation, filename,
  size and digest. There is no arbitrary source, filesystem, network, or
  financial authority in the VM.
- Each protected P-256 signing key stays in Android Keystore or the iPad
  Secure Enclave. A peer's exact device authority is pinned while online.
  The two enrolled keys sign the role- and direction-bound, fresh ephemeral
  P-256 exchange. HKDF-SHA-256 and directional AES-GCM protect each BLE
  message. Frames remain within the minimum ATT payload budget; the sender
  waits for the recipient's application acknowledgement for each chunk.
- The 24-hour device enrolment is distinct from the shorter online
  companion grant linked to an existing NexusOS browser session. The
  disconnected app cannot know current revocation; the server rechecks
  both participants and the submitting session before accepting evidence.
  Renewing creates a new authority and does not extend the old evidence.
  Lost signing keys require explicit re-enrolment. Lost vault keys cannot
  decrypt older evidence, and the app does not replace it silently.
- The recipient independently checks the full received SHA-256 before
  acknowledging. It durably queues the evidence before returning the signed
  acknowledgement. The sender queues that same evidence after verifying
  it. If the last link drops between these writes, the recipient's copy
  can still sync; the sender can open the original private account receipt
  after it is saved. Missing local acknowledgement is not generated or
  recovered by retransferring the file. Until exported, verified bytes
  are in foreground app memory; the receipt queue never stores payloads.
- The server atomically binds the operation to exact signed evidence and
  one private receipt. Both participants can open it. Active exact retries
  recover the same receipt, but a replay after expiry/revocation is not
  a new successful reconciliation. A previously saved receipt is still
  available through an authorised account read. Receipt sync has no public
  writer. An explicit browser approval may include a prospective receipt
  whose exact signed evidence matches the saved binding. Receipts saved before
  this handoff remain private; there is no backfill. Device signatures are
  not independent proof of physical delivery.

Workspace checks:

```sh
pnpm --filter @workspace/nexusos-offline run typecheck
pnpm exec vitest run --project server scripts/wls-offline-client.test.ts
pnpm exec vitest run --project database server/wls-file-records.postgres.integration.test.ts
```
