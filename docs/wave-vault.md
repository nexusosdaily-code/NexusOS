# Private wave-channel filing

Wave Vault (`/wave-vault`) is a private filing feature for accounts with a registered `wnsp://Ψ(…)/…` wave-channel URI. It is **not** P2P delivery, legal-trust evidence collection, a blockchain object store, or a payment service. It does not lift the separate P2P money gate.

## How it works

- PostgreSQL indexes each original file by the account's registered wave URI plus a unique file identifier. Names, nested virtual folder paths, sizes, SHA-256 checksums, upload states, and grants are metadata. The actual complete byte sequence lives in Replit App Storage under an opaque server-generated object key, not in Git, the browser's public directory, or the SQL metadata row. The storage key contains no submitted filename.
- Knowing a coordinate or URI **does not** authorize access. The server resolves the signed-in account on every request; owners may explicitly grant read access to an exact registered wave address. A grant is bound to that account ID at grant time, not automatically reassigned if an address later changes hands. Recipients cannot change, delete, or forward the owner's grant. The server never returns an App Storage path, signed public URL, or direct object URL.
- The owner may rename/move within virtual folders, revoke grants, and delete a file. Revocation blocks new reads immediately in the database. Same-process active transfers are stopped on local revocation and session changes; other running instances recheck sessions and grants every five seconds and fail closed when the check fails. Already downloaded copies cannot be erased. A cross-instance read can deliver more bytes before its next recheck.
- Downloads stream from the stored generation as `application/octet-stream` attachments with `no-store`, `nosniff` and a restrictive CSP, even for HTML/SVG; the complete byte count and SHA-256 are verified and the final chunk is withheld until integrity passes. This verifies storage integrity, not a sender's identity or the truth of the file's contents. App Storage provides server-side encryption at rest, **not end-to-end encryption**; the application and provider can access file bytes.
- Any file content type is accepted. Limits are 256 MiB per file, 1 GiB and 200 nondeleted files per account, 200 incoming shares per recipient, and 50 recipients per file. Uploads have a ten-minute transfer window and two concurrent transfers per account (16 per server). These are resource bounds, not content restrictions.
- Creation reserves quota before upload. A pending reservation without an upload expires after one hour. The upload records a checksum only after exact bytes are stored; a failed upload is not marked ready. If storage cleanup fails, the file stays inaccessible as `deleting` and its quota remains held until an owner retry succeeds. The server never silently discards a verified file to free space.

## Locked file names

Files locked on the device (on-device encryption) also lock their real name and folder before upload. The server stores only the neutral name "Locked file", an empty folder, and a locked details record (`WAVE_VAULT_LOCKED_DETAILS/1`) that it cannot read.

- The record holds the name and folder encrypted with a random details key (AES-256-GCM). The details key is locked to the owner's encryption key in an owner-signed `WLS_PQ_ENVELOPE/1` record; the server checks that signature and the size (32 KiB) but never the contents.
- When the owner shares a locked file, the device wraps the details key for the same recipient encryption key as the file key. The server refuses a file key without the matching name key, a name key for a different recipient key, or a name key belonging to another file.
- The owner and recipients see the real name and folder after their device opens the record: in lists, search, the Private access dialog, the rename dialog, and the saved download file name. Anyone else, including a device without the right key, sees "Locked file" and a note that the name and folder are locked.
- Renaming or moving re-locks the new name with the **same** details key, so existing recipients keep reading it. The server refuses a plain-text rename of a locked file and a new details key.
- Older locked files and all unlocked files keep their stored names and are not rewritten. A locked name cannot be added to an older file later.
- Social Broadcast drafts use a server-visible folder, so they never use locked names.
- Still visible to the server: size, times, owner, who a file is shared with, and the encrypted-file media type. The record is not bound to one file ID, so the server could swap records between the same owner's locked files (it still cannot read them).
- The two additive columns (`wave_vault_files.locked_details`, `wave_vault_grants.details_key_wrap`) are applied by `migrations/20261208_wave_vault_locked_details.sql` through `scripts/apply-wave-vault-dev.ts`.

## Easy private sharing setup

Private sharing needs almost no setup. Founder decisions (9 Dec 2026): publish people's **public** key automatically; adding a second device is a separate, later task.

- **Automatic key.** The first time a signed-in person opens Wave Vault, the page creates their encryption key on the device, but only when the server reports they have **never** published a key (`pqPublishHistory.everPublished === false`), this browser holds no key and no recovery-file record, and setup was not already tried in this visit. A missing history field turns automatic setup off. An existing key is never replaced. If browser storage won't keep the key (for example in private browsing), the page says so and publishes nothing. Locked uploads are on by default once a key exists.
- **Automatic publish, once.** After automatic setup, the page publishes only the public part (`WLS_PQ_DEVICE_BUNDLE/1`) with `automatic: true`. The server accepts that only when `wave_vault_pq_publish_history` has no row for the person and nothing is published, and it inserts the row atomically, so automatic publishing happens at most once. Unpublishing records `unpublished_at`; automatic publishing is then always refused, and only "Publish my key" publishes again. Keys someone created or restored themselves are never auto-published: the page keeps a non-secret browser note (`nexusos_vault_auto_key_v1`: account ID, key address, notice dismissed) and auto-publishes only the key it created. A short notice explains what was published and offers "Unpublish my key".
- **Recovery file in Wave Vault.** "Save my recovery file" (checklist step 2) asks for a password (8+ characters, typed twice) and downloads the same passphrase-encrypted `.wlskey.json` backup that Device Signer makes and restores. It is made on the device; there is no server copy and no operator recovery. A reminder shows until a recovery file of the current key was saved on this browser. Device Signer remains for restore and advanced options.
- **Waiting shares.** When the recipient has no published key, sharing a locked file creates a "Waiting for their key" grant (`wave_vault_grants.waiting_for_key = true`) with **no** key wrap; plain files cannot wait. The recipient sees "Waiting for the owner to finish sharing". Each time the owner opens Wave Vault, the index lists their waiting shares with any published recipient key. The owner's device verifies that key's signature, checks its address and key ID match the listing, wraps the file key (and locked name key), and calls `POST /api/wave-vault/:id/grants/:userId/complete`. The server accepts it only from the file owner, for a ready file, for a grant that is still waiting with no wrap, and only when the wrap targets the recipient's **currently published** device address and key ID; otherwise it refuses (404/409/400) and the share stays waiting. The server never wraps or unlocks anything.
- **Limits.** The migration records history for everyone who had a published key when it ran. Someone who published and then unpublished *before* this change has no history row, so on a browser with no key and no recovery-file record they would get a new automatic key and one automatic publish. Existing "can't open yet" shares are not migrated; owners can share again.
- Schema: `migrations/20261209_wave_vault_easy_sharing.sql` (additive column, partial index, history table and backfill), applied in development with `scripts/apply-wave-vault-dev.ts`.

## What each party can see (locked files)

Wave Vault shows this table under **What each party can see**, linked from the "Locked files are locked on your device" notice. The rows are kept in `client/src/lib/vault-visibility.ts`; `client/src/pages/wave-vault-visibility.test.tsx` checks that the page and this document match it and that key claims match current behaviour. Change all three together.

| What | Sender (file owner) | Recipient | Our server and operator | Mirrors | Network observers |
| --- | --- | --- | --- | --- | --- |
| File contents | **Can see.** Opens on a device that holds their encryption key. | **Partly.** Only if the file was shared to their encryption key. | **Can’t see.** Stores only the locked (encrypted) bytes. | **Can’t see.** Wave Vault files are not copied to mirrors. | **Can’t see.** Locked before upload and sent over HTTPS. |
| File name and folder | **Can see.** Opened on their device with their encryption key. | **Partly.** Only if shared to their key; otherwise they see “Locked file”. | **Partly.** New locked files: no, it stores “Locked file” and no folder. Older locked files keep their readable name and folder. | **Can’t see.** Not copied to mirrors. | **Can’t see.** Sent locked, over HTTPS. |
| Real file type | **Can see.** Stored inside the locked file. | **Partly.** Only if shared to their key. | **Can’t see.** Sees only that it is a locked file, and whether it was split into chunks. | **Can’t see.** Not copied to mirrors. | **Can’t see.** Sent over HTTPS. |
| Size | **Can see.** Shown in the file list. | **Can see.** Shown in their Shared with me list. | **Can see.** Stores the locked size. It grows with the real size, so it shows roughly how big the file is. | **Can’t see.** Not copied to mirrors. | **Partly.** Can estimate it from how much data is transferred. |
| Owner | **Can see.** Their own account. | **Can see.** Sees the owner’s wave address. | **Can see.** Every file is stored against its owner’s account. | **Can’t see.** Not copied to mirrors. | **Can’t see.** Sent over HTTPS. |
| Who it’s shared with | **Can see.** Sees each recipient’s wave address and the key it was shared to. | **Partly.** Only that it was shared with them, not the other recipients. | **Can see.** Stores every share. | **Can’t see.** Not copied to mirrors. | **Can’t see.** Sent over HTTPS. |
| Times | **Can see.** Upload date. | **Can see.** Upload date. | **Can see.** Upload, change and share times. | **Can’t see.** Not copied to mirrors. | **Partly.** When your device connects to our site. |
| Published public keys | **Can see.** Their own published key. | **Can see.** Their own, and the key of anyone whose exact wave address they enter. | **Can see.** Stores published keys and which key each locked file is locked to. Any signed-in account can look one up by exact wave address. | **Can’t see.** Not copied to mirrors. | **Can’t see.** Sent over HTTPS. |
| Private keys | **Partly.** Only their own, on their device and in their backup file. | **Partly.** Only their own, on their device and in their backup file. | **Can’t see.** Never sent to us. See the limit about website code below. | **Can’t see.** Never sent to mirrors. | **Can’t see.** Never sent over the network. |
| Visit and IP security records | **Can’t see.** Not shown to users. | **Can’t see.** Not shown to users. | **Can see.** Recorded for every visit: IP address, browser type, page and time. | **Partly.** Only if you visit a mirror; its operator keeps its own records. | **Partly.** Your IP address and that you connected to our site. |

Limits:

- **The website code is delivered by us.** Locking runs in code our server sends to your browser on each visit. Whoever controls the server could send changed code that reads your files or keys. There is no independent check of that code yet.
- **Revoking can’t remove downloaded copies.** Removing someone’s access stops new downloads. Copies they already downloaded or opened stay with them.
- **Security records exist for every visit.** Our server records the IP address, browser type, page and time of every visit, including visits to Wave Vault.
- **This table is for locked files only.** Files uploaded without “Lock on this device” are stored as they are. Our server and storage provider can read them; they are protected only by account access.

This is a disclosure of current behaviour, not a claim that the operator cannot access private files. Trusted delivery of the website code and independent review remain open items in the [privacy implementation checklist](privacy-implementation-checklist.md).

### Community post (draft for the founder)

> **What Wave Vault's locking does and doesn't hide.** When you upload with "Lock on this device", your browser encrypts the file, its real type, and (for new files) its name and folder before anything is sent. Our server stores only the locked bytes and shows "Locked file". Only the sender and people it is shared with, using their own encryption key, can open it.
>
> What we still see: the file's approximate size, who owns it, who it is shared with, upload and share times, published public keys, and visit records (IP address, browser type, page and time) for every visit.
>
> Limits: the website code that does the locking is delivered by us, and there is no independent check of it yet. Removing someone's access can't delete a copy they already downloaded. Files uploaded without locking are readable by our server. The full table is in Wave Vault under "What each party can see".

## Storage and release checks

The private App Storage directory (`PRIVATE_OBJECT_DIR`) must be configured by the workspace's managed storage setup, with **bucket public-access prevention enforced**. Replit documents its managed buckets as private with public-access prevention, but its application identity can be denied bucket-administration metadata. A 403 on that administrative query is not treated as permission to disable privacy checks: for a configured, canonical `replit-objstore-<uuid>` bucket only, the adapter writes 32 non-sensitive random probe bytes without overwriting anything, verifies an authenticated generation-bound read and SHA-256, requires an unauthenticated HEAD request to be denied (401/403), and removes that exact probe generation before declaring storage ready. This checks actual object access under Replit's platform privacy guarantee; it is not an independent inspection of bucket IAM. An accessible probe, failed request, corrupt read or failed cleanup keeps user uploads/downloads disabled. A pending cleanup is retried before another probe is created.

Storage verification fails closed: the UI shows an unavailable warning and the API refuses uploads and downloads rather than using a local filesystem, an unverified public bucket, or plaintext metadata as a substitute. If that directory has not been provisioned, the feature is not ready for file uploads yet. Do not copy the separate private-trust evidence key, wallet keys, or object prefixes into this filing system; existing trust evidence uploads remain disabled.

Schema is defined with the other Drizzle tables; the new tables were applied to the development database. Follow the project's managed publish migration process for production, not application-startup schema changes or manual production edits.

Development checks: `npm run check:types`, `npm run build`, `node_modules/.bin/node node_modules/vitest/vitest.mjs run --config vitest.wave-vault-security.config.ts`, and the existing full test suite. The dedicated suite uses an isolated temporary PostgreSQL cluster and in-memory App Storage stand-in; it never accesses actual funded wallets, production data or storage. Browser fixtures bundle the real file-manager UI with synthetic fixture-only identities; application authentication is unchanged. They verify raw file download, permissions and account switching. These are not successful signed-in production or Safari-device tests. The generic legacy object-document path explicitly refuses Wave Vault objects so it cannot bypass the file-level SQL grants.

### Cross-engine incoming-share regression

`server/wave-vault.postgres.integration.test.ts` runs the independent sender/receiver
lifecycle separately in Chromium, Firefox and WebKit. Each receiver opens an empty
Shared index **before** the independent sender uploads and grants access. The
normal foreground polling must reveal the file without a receiver reload,
account switch, manual refresh or simulated resume event. The test verifies exact
downloaded bytes (including non-text bytes), then changes the receiver's synthetic
identity to an outsider to check both cached UI isolation and fresh API denial.
It restores the recipient identity before revocation, dispatches a persisted
`pageshow` event and checks the refreshed empty index, removed row and fresh
download denial. The sender still retains access.

Run only the isolated integration fixture (no normal application startup required):

```sh
WNSP_PUBLISH_BUILD=1 DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  --config vitest.wave-vault-security.config.ts --reporter=verbose
```

Install matching optional browser binaries outside tracked source with
`node node_modules/playwright-core/cli.js install firefox webkit` and provide their
Linux host libraries. Chromium uses `/repl/tools/bin/chromium` when present,
otherwise Playwright's matching Chromium. Each missing executable or explicitly
missing host library prints `UNAVAILABLE <engine>` and is reported as **skipped,
not passed**. Other launch errors and all lifecycle assertion failures fail the
suite; an available engine is never substituted for a missing one.

In the 2026-10-28 workspace check, Chromium completed the lifecycle; Firefox
could not launch because `libgtk-3.so.0` was missing and WebKit could not launch
because `libatk-1.0.so.0` was missing. Neither engine's lifecycle was verified in
that environment. TypeScript checks passed.

The persisted `pageshow` event tests the application's restoration handler; it
does **not** establish actual BFCache eligibility, OS freeze/resume or Safari
download behavior. Even a passing **Linux WebKit** run is not Safari.app or a
**physical iPhone** test. Real iPhone evidence remains a separate requirement
described below.

## Selecting recipients without copying addresses

### Receiving a newly shared file

Incoming grants are visible under **Shared with me**, not **My files**. The
tabs show file counts, and My files offers an **Open Shared with me** prompt
when incoming files exist. Opening the shared view clears any previous search
filter and refreshes the index.

The receiver index refreshes every ten seconds while the page is in the
foreground, and refreshes on browser focus, reconnect and restored-page
events. This overrides the app's indefinitely fresh cache defaults and bypasses
the HTTP cache. iOS may suspend background pages: this is not background push
delivery, and network failures may delay updates. Explicit Refresh remains
available. Revocation is enforced on the server even before a stale list
updates.

An isolated two-session Chromium check starts the receiver on an empty shared
list before the sender uploads and grants access. It verifies discovery without
reload/account switching, exact downloaded bytes, and removal plus fresh-download
denial after revocation/page restoration. Hook tests exercise focus, reconnect,
restoration, polling and signed-out denial. This reproduces and fixes a stale-list
failure, but does not independently confirm the owner's physical iPhone issue
is resolved.

In a file's **Access** dialog, choose **Browse directory**, search by username
or wave address, and select the intended person. Selection fills the exact
address field only; **Grant access** is still required. The same picker appears
in P2P's **Send a file** tab. P2P's **Receive** tab continues to use the signed-in
account's own address; selecting a recipient does not change your identity or
automatically send a file.

The authenticated directory lists only active accounts with wallets and public,
self-owned registered wave URIs. Private registrations, calculated spectral
coordinates, and someone else's registration are not offered. Results are
limited to 30; refine the search when more matches exist. Direct exact-address
entry remains available for recipients who do not publish a directory entry.
Neither directory membership nor selection grants file access.

The owner reports Samsung file use working, and difficulty finding/sharing
files on iPhone. The new directory pathway addresses address entry; it is not
yet evidence of a successful real-iPhone sharing test. Retest by selecting the
recipient, explicitly granting access, opening **Shared with me** on their
account, downloading a non-sensitive fixture and then revoking new access.

Real-device report on 2026-10-28: the owner confirmed the test works on iPad.
Their screenshot shows the signed-in Wave Vault file-access dialog, directory
control and an existing recipient grant for a video file. Record this as
owner-reported iPad sharing success with visible grant evidence, not an
independently observed recipient download, byte-integrity or revocation test.
The iPadOS/browser versions were not supplied. This does not establish that
the separate iPhone issue is resolved.

## iPhone Safari verification status — 2026-10-28

**Updated real-device result:** the user subsequently confirmed completed
sharing and receipt in both directions: iPhone → Samsung and Samsung → iPhone.
The supplied screenshots show an incoming MP4 entry under **Shared with me**
on iPhone and a sender-side access grant. The missing-receiver-file problem
is therefore resolved for the user-tested flows. Browser/OS versions, downloaded
byte integrity and device-side revocation were not separately established.
This is Wave Vault private stored-file sharing, not proof of direct WebRTC
transport. The earlier verification limitations below describe the agent's
test access, not a failure of this subsequently confirmed device test.

Access improvement requested during verification: the signed-in hub now offers
a labelled **Wave Vault** quick action and a **Data & Storage → Wave Vault**
navigation entry, both targeting `/wave-vault`. Focused component tests verify
both click paths. TypeScript passes and the signed-out app loads at a phone-sized
viewport; that screenshot does not verify the authenticated hub or iPhone Safari.
These navigation changes are not evidence that the private sharing checks below
have passed.

Build-readiness recheck on 2026-10-28: `npm run build` completed, including
4,457 passing server/client tests (19 skipped), client/server bundles, bundle
size checks and critical preloads. Its first attempt stopped on a five-second
timeout in the unrelated traffic-logger probe test; the complete retry passed
without changing code or disabling checks. The focused hub navigation tests
passed (2 tests), and the isolated Wave Vault PostgreSQL/Chromium suite passed
(17 tests). The generated production hub bundle contains both `Wave Vault` and
`/wave-vault`, and the Wave Vault page bundle exists. This establishes build
readiness for device testing, not published storage configuration, real-account
access, or Safari compatibility.

Live asset comparison on 2026-10-28, after the navigation was still absent in a
phone screenshot: an unauthenticated, no-cache request to
`https://wnsp.io/hub` returned HTTP 200 and referenced
`/assets/hub-BkjG5Xye.js`. Fetching that asset returned HTTP 200; it contained
neither `Wave Vault` nor `/wave-vault`. The local production hub bundle,
`hub-BBkNnKl7.js`, contained both. The live site therefore was still serving a
hub build without these navigation changes; a stale open phone tab alone does
not explain the missing entry. No production changes or authenticated requests
were made in this comparison.

**Blocked; compatibility has not been established.** The verification workspace
reports Linux. No controllable physical iPhone Safari session, authenticated
real-device service connection, or approved owner/recipient/outsider account
sessions were available to this verification attempt. An integration search for
BrowserStack, Sauce Labs and real-device browsers returned only an unconnected
generic cloud-browser service, not an available iPhone Safari session.

Device model, iOS version, Safari version and real-device session evidence:
**unavailable**. No signed-in device tests were run, no fixtures were uploaded,
and no user files, grants or funds were changed. No cleanup was necessary.
Existing isolated Chromium/PostgreSQL tests and prior App Storage checks are
separate evidence, not results from this attempt. Neither a Safari user-agent
string nor a Linux WebKit run would resolve this blocker.

Resume only with a controllable real iPhone Safari session and explicitly
approved test accounts authenticated through the existing sign-in flow. Do not
copy private keys, cookies or session credentials into this document or chat.
Record the tested app revision, device model, iOS/Safari versions, timestamp,
and a non-secret evidence reference for each result.

| Required device check | Status | Evidence required when access is available |
| --- | --- | --- |
| Upload small non-sensitive document and media fixtures | Not run — access blocked | Original filename, size, SHA-256, successful ready state and device UI evidence |
| Download original bytes, including Unicode filenames | Not run — access blocked | Saved filename, exact byte count and SHA-256 equality for each download; verify actual saved bytes, not only API metadata |
| Share to an approved recipient's registered wave address | Not run — access blocked | Owner grants access; recipient sees and downloads the fixture with matching bytes |
| Deny an approved outsider and a signed-out visitor | Not run — access blocked | Denied direct content requests and absence from the outsider's index; no leaked bytes |
| Revoke recipient access | Not run — access blocked | Fresh recipient read denied after revocation; distinguish previously downloaded copies |
| Switch accounts using existing authentication | Not run — access blocked | No previous-account file lists, dialogs or new downloads remain accessible, including back navigation/reload |
| Delete fixtures and confirm cleanup | Not run — access blocked | Owner deletion succeeds, fresh reads fail, grants are removed and test-only metadata/object cleanup is confirmed |

Use a unique test-only fixture prefix and record only objects created by this
run. Never modify pre-existing user files. If any upload or deletion is
interrupted, record the outstanding test-only item and confirm cleanup before
reporting success.
