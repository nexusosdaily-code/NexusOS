# Addressed P2P file exchange

## What was wrong

The transmission workspace's previous binary “P2P” action posted a file to
`/api/spectral-workspace/video`. It had no recipient address, recipient
acceptance, or browser-to-browser delivery acknowledgement. Uploading to the
server and recording the uploader's receipt did not establish peer delivery.
The existing public VM-feed event emitter was not a file-transfer transport.

The compose action now opens a real **P2P Send / Receive** workspace rather
than marking that server upload as a completed peer transfer. The original
server media-upload API remains available to its other callers.

## Using it

1. Sign in and open `/workspace/transmission`.
2. Both sender and recipient keep this workspace open. The P2P component stays
   connected when switching its outer tabs.
3. Choose a file in Compose and select “Choose P2P Recipient / Broadcast”, or
   use the P2P file picker directly.
4. Enter the exact registered wave address for a direct offer, or deliberately
   choose broadcast to offer it to online listening accounts.
5. The recipient opens **Receive**, then accepts or declines the offer.
6. A completed incoming file has a download link. “Receiver confirmed
   completion” is shown to the sender only after receiver acknowledgement,
   not after upload, offer creation, or bytes buffered for sending.
7. Remove a completed download from memory when finished, or leave/reload the
   workspace. Incoming files are not silently saved or automatically opened.

All file formats are allowed, including MP4, audio, documents, archives and
unknown extensions. A MIME type or extension is not a safety guarantee.

## Broadcasts and mute

### Sharing from Social Broadcast

Sign in to `/social-broadcast`, choose an original file, and explicitly save it
as a private draft. Each account can keep up to ten drafts of up to 32 MiB each,
within the existing Wave Vault quotas. Saving or previewing does not place an
offer. Drafts use the existing protected App Storage path with an owner-only
catalogue folder, which cannot be turned into a Vault grant. The owner can
reopen or discard a draft; discarding cannot recall previously received copies.

Choose **Private P2P** for one registered wave address or **Public P2P** for
eligible online NexusOS peers. Confirm the exact saved file and audience. Keep
the page open: the sender checks the stored bytes and then uses WebRTC to send
them only after acceptance. Peers can open **Receive** at
`/workspace/transmission?p2p=receive`. Neither route makes a public file URL or
sends anything to external social accounts. **Go Live** opens separate camera
and screen room controls.

The Social Broadcast browser fixture uses isolated PostgreSQL, synthetic
accounts, a temporary in-memory object store and real local WebRTC channels.
Run it with:

```sh
WNSP_SOCIAL_BROADCAST_BROWSER_TEST=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project database \
server/wave-vault.postgres.integration.test.ts -t 'Social Broadcast|uploads drafts'
```

### Who receives a broadcast

File broadcasts are a distinct, deliberate P2P operation, not the existing
governance/commission announcement system. This change does not weaken those
systems' mandate, consent, election, legal or privacy checks.

Broadcasts are not restricted to emergencies. They offer a file once to one
listening tab per online account other than the sender. Registered aliases
resolve to an account rather than multiplying deliveries. Offline accounts
and closed browsers cannot receive the offer. This is not a persistent inbox.

**Broadcast reception** can be disabled independently for each account; the
preference is stored on the server and survives reloads. Saving a mute cancels
pending and active broadcast transfers for that recipient. Directly addressed
offers remain available and still require acceptance. There is no emergency
override of mute or acceptance. Already-delivered data cannot be recalled.

The `/streaming` link opens our separate existing LIVE camera-streaming
feature. Offering an MP4 file is not the same as broadcasting a live camera,
and this feature does not claim to alert every address to an active live room.
It is not a guaranteed disaster-warning service.

## Actual transport and safeguards

- `/ws/p2p-files` carries authenticated offers, SDP/ICE negotiation and status
  only. File bytes use reliable, ordered WebRTC data channels, encrypted by
  WebRTC's DTLS transport.
- Signaling uses the existing HttpOnly session cookie and same-origin browser
  checks, plus the shared session lifecycle guard. Session expiry, logout and
  revocation close signaling, cancel pending transfers and cause our client
  to close active peer connections.
- Registered-owner wave-address resolution is reused without moving funds.
  Ambiguous/unregistered destinations fail rather than guessing an owner.
- Only the two assigned sockets can negotiate a transfer; only its receiver
  can accept, decline or acknowledge receipt. Client-provided sender fields
  cannot replace authenticated identity.
- Receivers explicitly accept before negotiation. Packet sizes and the exact
  declared byte count are checked; incremental SHA-256 verification must pass
  before a download link is created.
- An acknowledgement is the recipient software's claim of completed receipt,
  not independent proof of human viewing or a durable ledger record.
- Malformed, binary, oversized and excessive signaling frames fail safely.
  Database/resolver exception details are not returned to participants.
- Preferences are authenticated, account-scoped, no-store API calls protected
  by the existing cookie mutation-origin checks.

## Separate sealed channels (content channels)

Specification: `docs/p2p-content-channels-v1-spec.md`. Vectors:
`docs/p2p-content-channels-v1-vectors.json`.

When both devices are up to date, each kind of content in a post-quantum
transfer is sealed in its own **content channel**, with its own key derived
from the session secret, session id, epoch and channel name. The channels are
`file` (file pieces), `notes` (notes and replies) and `control` (completion
summary and signed receipts). The transfer view shows "Separate sealed
channels: file, notes, control".

What they protect:

- A frame sealed for one channel cannot be opened or accepted in another. A
  note moved into the file stream, a file piece moved into the notes stream,
  or a receipt replayed as another receipt is rejected, and the transfer
  stops with a clear message.
- If either device's advertisement is removed in signaling, the receiving
  device detects the mismatch from signed, encrypted markers and stops the
  transfer. The downgrade is never silent. The receiving device also sends
  the sender a short signed stop notice, so the sender's transfer view says
  why it stopped. A notice that fails its signature or session checks is
  reported as a verification failure, never as a downgrade.

What they do not protect:

- They are not operator-inaccessible privacy. The signaling server and any
  relay still see network metadata: who connects to whom, when, and roughly
  how much data moves.
- The channel secret is fixed for the session. Forward secrecy still comes
  from the envelope ratchet underneath.
- They do not stop anyone who controls signaling from blocking a transfer.
- With a device on an older version, the transfer uses today's format. The
  view says "Separate sealed channels not used: the other device has an older
  version".

The relay fallback, SHA-256 and Merkle checks, signed receipts and epoch
rotation work exactly as before.

## Diagnosing signaling drops

Proxy HTTP metrics do not show what happens after the WebSocket upgrade. While
reproducing a drop, a signed-in admin can read the current instance's aggregate
counts with `GET /api/p2p/files/signaling-health` (no cache).

| Outcome | What the server observed |
| --- | --- |
| `ready_sent` | The server wrote the ready message; this is not a browser acknowledgement or a file receipt. |
| `handshake_rejected` | The existing browser origin/cookie checks did not supply a usable credential. This can include signed-out attempts. |
| `not_ready` | P2P setup failed after the initial session check, or the socket stopped before the server wrote ready. |
| `session_check_rejected` | The initial session check or a later recheck could not confirm a valid session. |
| `session_check_unavailable` | A session lookup failed or timed out; the socket still fails closed. |
| `session_ended` | An existing logout, revocation or expiry ended the session. |
| `signaling_limit` | An existing signaling or session-queue limit closed the connection. |
| `transport_disconnected` | An abnormal WebSocket close or error occurred after ready was sent, without a more specific server outcome. This does not identify what caused the interruption. |

Each socket contributes at most one ready count and one failure/end count.
Normal close/going away and orderly application shutdown are not counted as
failures. Counts are process-local, held only in two rotating five-minute
windows (at most ten minutes), cleared on shutdown/restart, and not logged,
stored in a database or sent to analytics. There are no per-event timestamps
or identifiers, and the counts contain no filenames, addresses, tokens, file
digests, close reasons, or payloads. They describe recent aggregate activity,
not any particular account or file. Failures before the upgrade reaches the
app are not visible in these counts. The browser distinguishes a connection
that never became ready from a later disconnection without sending telemetry.

## Practical limits

There is no file-type allowlist or purpose-specific restriction, but there
are necessary operational limits:

- 256 MiB per file and a combined 256 MiB of active/completed incoming files
  retained by the workspace. Remove finished downloads to free that budget.
- Up to four negotiated transfers per browser at once.
- At most 32 pending incoming offers per account and 128 pending outgoing
  transfers per sender; a capacity-limited broadcast explicitly reports that
  it was partial.
- Ten new offers per minute per signaling connection; bounded signaling work.
- Unaccepted offers expire after two minutes; accepted transfers after thirty
  minutes. A stalled peer connection has a sixty-second inactivity deadline.
- Progress/history are local to the open workspace. Files are not persisted
  by the server for offline retrieval, resume, or store-and-forward delivery.
- ICE uses STUN plus, when the server has Cloudflare Realtime TURN secrets, short-lived TURN credentials (12-hour lifetime, refreshed every 4 hours over the signed-in signaling socket). Browsers still prefer direct paths; the relay is used only when no direct path works (for example two devices behind the same home router that blocks local peer connections). Relayed traffic is the same end-to-end encrypted data channel; Cloudflare can observe participant IP addresses, timing and volume, not file or note contents. On 2026-12-09 a 3,000,000-byte version 2 transfer with an encrypted note completed in Chromium with relay-only ICE (selected candidate pair relay/UDP via Cloudflare). A relay does not guarantee every network will connect.
  Restrictive mobile/carrier/firewall networks may fail to connect. Such
  failures are reported rather than disguised as successful delivery.

## Verification

The completed change passed TypeScript and the full application build with
4,432 passing tests and three opt-in tests skipped. The opt-in P2P browser case
was then run explicitly and passed. Bundle-size, preload and server artifact
checks passed. The application restarted without startup errors; the unsigned
phone-sized route correctly required sign-in. Real signed-in account journeys
were not used; the component's signed-in interactions were verified only in
the isolated synthetic-identity browser fixture described below.

Isolated real local WebSocket tests cover recipient routing, spoofed sender
fields, third-party access, acceptance, mute, cancellation, offline/unknown
addresses, empty-address rejection, file-size bounds, arbitrary formats and
session revocation. Preference-handler tests verify account scope,
save/read/unmute and explicit failure reporting. Byte-assembly tests check
exact binary contents, empty files, truncation, corruption and oversize chunks.

The opt-in Chromium test bundles the actual component, hook and transfer
engine into an isolated fixture, with synthetic identities instead of real
accounts. It transfers an 8 MiB MP4-named binary sample between independent
browser contexts, downloads it and compares its exact SHA-256. It also tests
broadcast delivery, muted exclusion, decline and mute retention after reload;
the receiver uses a 390-pixel phone viewport. A separate case sends a live
encrypted note mid-transfer, then checks that both devices show "Separate
sealed channels: file, notes, control" and that the line stays inside its card
on a 360-pixel receiver styled with the real app stylesheet. The older-device
fallback wording is not exercised by this browser run. This is not a video-codec test,
Safari/physical-phone evidence, or proof of connectivity across real carrier
networks. No real credentials or funds are used.

Run that test with:

```sh
WNSP_P2P_BROWSER_TEST=1 WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  --project server server/p2p-files.browser.test.ts
```

### Founder physical-device test — 12 December 2026 (live wnsp.io)

Founder-reported, with screenshots from both ends:

- **Direction and networks:** Windows PC (Chrome, home Wi-Fi, signed in as `wnsp://Ψ(52,20,H)/test`) sent to an Android phone (Chrome, mobile data, signed in as `wnsp://Ψ(52,3,V)/nexus`).
- **File:** a 24.7 MiB MP4. Android Downloads lists it as 25.94 MB, which is the same size in decimal units. It played on the phone.
- **Session:** both ends showed "PQ E2E verified · X-Wing (ML-KEM-768 + X25519)", "Encryption v2" and "Separate sealed channels: file, notes, control". The PC finished at epoch 102 with 103 signed −k receipts.
- **Outcome:** the PC showed "Integrity verified: SHA-256" and "Receiver confirmed completion". The transfer took about 4–6 minutes (started before 12:00, downloaded by 12:04).
- **Encrypted notes:** both directions showed "Verified −k receipt" during the transfer. The PC sent notes at epochs 0, 16 and 25, and the phone replied at epoch 0. One PC note first showed "Queued for PQ session" and was delivered once the session opened.

Not established by these screenshots: whether the connection was direct or relayed through TURN, decoded-frame statistics, Safari/iPhone, and the reverse direction (phone to PC) for the file itself. The notes' text listed wls-verify.live checks; sending that text is not the same as performing those verifier checks.

**Second session, same night (both directions at once, 12:17–12:23):** the same two devices and networks exchanged two different clips at the same time. The PC sent `Homemade@jam.mp4` (27.6 MB) to the phone. The phone sent `Screen_Recording_…_Facebook.mp4` (26.2 MB) to the PC.

- **Both transfers:** each showed "PQ E2E verified · X-Wing", "Encryption v2" and separate sealed channels, and each finished with "Integrity verified: SHA-256" and "Receiver confirmed completion".
  - PC → phone: 117 signed −k receipts.
  - Phone → PC: 109 signed −k receipts.
- **Notes:** every sent note on both devices showed "Verified −k receipt".
- **Apparent missing note explained:** the founder thought one phone note had not arrived. The phone had sent its notes on its own transfer, and they were all receipted, so they appear on that transfer's card rather than on the PC's outgoing card. Notes belong to one transfer, which can confuse people when two transfers run at once. Playback of the phone-sent clip on the PC was not shown.

**Third session, same night (larger files, 12:3x–12:51):**

- **PC → phone, 59.5 MB** (`2023-01-03 17-53-09.mp4`), PC home Wi-Fi → phone mobile data: received on the phone with "PQ E2E verified · X-Wing", "Encryption v2", "Separate sealed channels: file, notes, control", epoch 241, 243 signed −k receipts and "Integrity verified: SHA-256". Notes went both ways during the transfer and each showed "Verified −k receipt". This covers the 50 MB+ mid-transfer note test in the PC → phone direction.
- **Phone → PC, 51.5 MB** (`Screen_Recording_20261117_071640_Facebook.mp4`): **failed** partway (phone at epoch 165, 168 signed receipts, roughly four-fifths through by size). The phone showed "Failed" and "Signaling disconnected. Start a new transfer after reconnecting." The PC showed "Cancelled", "Peer disconnected", and only the handshake line, with no download. The failure was reported clearly on both ends, and neither claimed success. Cause shown: the phone's signed-in connection to the signaling server dropped. By design, both the phone and the server then end any active transfer, even though the file bytes travel directly between the devices. What made the phone's connection drop (screen lock, background tab or mobile-network change) is not established.
- **Display issue found:** the "Transfer activity" list is a fixed-height scroll box (about 480 px), so on both phone and PC, notes and status lines are cut off and hard to follow.

**Fourth session, phone screen recording (01:47–01:58, 12 December 2026):** the founder supplied an 11 min 52 s Android screen recording (SHA-256 `7cf6d26b78a02cf246f40dc61414816fd9aa20e4b47c0aeb7b9faef50d4b1f6e`, 159 MB, kept outside Git). It shows the whole receive in one take: the offer for `2023-01-03 17-53-09.mp4` (59.5 MB) from `wnsp://Ψ(52,20,H)/test` arriving as "Decision needed", "Accept and receive", progress rising continuously from 4% to 100%, "Separate sealed channels: file, notes, control" throughout, and four notes exchanged mid-transfer: two received at epochs 80 and 120, and two sent at epoch 0, all "Verified −k receipt". It ends with epoch 240, 242 signed −k receipts, "Integrity verified: SHA-256" and "Download received file". This is continuous video evidence of the 50 MB+ mid-transfer-note test in the PC → phone direction. The founder confirmed the phone was on Wi-Fi for this run (matching the Wi-Fi icon in the status bar), so both devices were on home Wi-Fi, covering the same-Wi-Fi network check; whether the data channel ran direct or through the Cloudflare TURN relay is not established by the recording alone. The PC-side file supplied with it was a Filmora project (`.wfp`). It contains only thumbnails and a link to a video stored on the PC, not the PC footage itself.

**Fifth session, post-publish layout check on same home Wi-Fi (02:51–02:53, 12 December 2026):** after publishing the expanded Transfer activity list, matching screenshots from both Windows PC Chrome (02:51–02:52) and Android Chrome (02:53), with both devices on home Wi-Fi, show two complete transfers stacked in full with no inner scroll-box clipping:
- **PC → phone:** `ILKAN.mp4` (11.2 MB) from `wnsp://Ψ(52,20,H)/test` to `wnsp://Ψ(52,3,V)/nexus`, status Received on both ends, "PQ E2E verified · X-Wing (ML-KEM-768 + X25519) · epoch 50 · 50 signed −k receipts", "Encryption v2", "Separate sealed channels: file, notes, control", five notes (epochs 0, 11, 19, 34, 40) all "Verified −k receipt", "Integrity verified: SHA-256", "Receiver confirmed completion" on the PC and "Download received file" on the phone.
- **Phone → PC:** `Screen_Recording_20261212_015904_Chrome.mp4` (8.3 MB) from `wnsp://Ψ(52,3,V)/nexus` to `wnsp://Ψ(52,20,H)/test`, status Received on both ends, epoch 38, 38 signed −k receipts, "Encryption v2", "Separate sealed channels: file, notes, control", four notes (epochs 0, 18, 23, 32) all "Verified −k receipt", "Integrity verified: SHA-256", "Receiver confirmed completion" on the phone and "Download received file" on the PC.

Both cards, all nine notes and all footer controls display in full on both the desktop monitor and the phone screen without inner scroll clipping or overflow. Whether the same-Wi-Fi path ran direct or through the Cloudflare TURN relay is not established by the screenshots alone. A 4 min 42 s Windows PC screen recording of this same session (1920×968, 12.2 MB, SHA-256 `f7a7d8e641d0a032e9994fdfc70cad106c644709e6f30e5a078539f62b132d77`, kept outside Git) captures the whole run in one take: sending `ILKAN.mp4` while receiving `Screen_Recording_20261212_015904_Chrome.mp4`, both progress bars advancing concurrently with live mid-transfer notes and signed receipts, and downloading and playing the received 37-second MP4 in the PC media player.
