> **Physical-test update — 29 October 2026:** Subsequent physical private-call
> tests passed with live video and audio, confirmed by the participants, on
> Samsung/iPhone in both reported directions,
> iPhone/iPad over an iPad hotspot, and iPad Wi-Fi to iPhone mobile data.
> See [Passed physical live video-and-audio call tests](live-private-call-field-tests.md)
> for evidence, network setups and limitations. Statements below about physical
> tests not yet being verified describe the earlier implementation-test stage;
> they are not the current overall field-test status. Earlier failed connection
> attempts are historical, not an established current recurring fault. The
> participants confirmed audio; the agent's visual review was a separate method,
> not a reason to classify the passed audio tests as incomplete.

## Mobile broadcast ending controls — 2026-10-29

The broadcaster now has a labelled End broadcast header action (Cancel broadcast
before capture starts), plus a labelled footer end action. Viewers see Leave.
The header wraps on small screens rather than relying on an unlabeled close
icon or lower controls that can be obscured by floating website widgets.
Signaling send is guarded so a closing socket cannot prevent local capture
cleanup; the page still makes the authenticated HTTP end/leave request. Failed
HTTP confirmation produces a warning rather than silent success.

Six isolated native Chromium cases passed: owner end at 390×844 and 360×640,
viewer leave/rejoin, and existing owner end/disconnect/unmount cleanup cases.
The two mobile end cases compile the actual app stylesheet and source utilities,
check an on-screen touch target at least 44px tall, verify room status ended,
reject rejoin and observe stopped remote frames. The other media cases retain
their minimal fixture styling. TypeScript checks passed. This is not a new
physical iPhone/Samsung test. The normal anonymous preview shows authentication,
not the signed-in controls.

# Isolated live-video browser verification

## Reproduce

Run `npm run test:browser-live-video` with the existing dependencies and
`/repl/tools/bin/chromium` available. The dedicated Vitest configuration runs
the browser checks; ordinary test runs leave this opt-in suite skipped.
There is no need to run the application, sign in, install credentials, connect
to PostgreSQL, or enable payments.

The suite creates a temporary loopback HTTP/WebSocket server on an ephemeral
port, bundles the actual streaming page and `VideoStreaming` component, and
launches **two independent headless Chromium processes**. Extra isolated
contexts represent outsiders. Synthetic HTTP-only cookies, synthetic session
rows and in-memory stream/guest records exist only inside the test process.
There is **no authentication bypass or test route in the application**.
Unknown HTTP/API requests and cross-origin page requests fail the test.
The balance endpoint returns a synthetic zero; no wallet operation is used.

The server fixture executes the actual signaling and streaming HTTP route
blocks extracted from `server/routes.ts`, with the production
`SessionSockets`, `browserSocketToken`, `canViewStream` and
`watchPrivateStream` implementations. Extraction fails explicitly if its
route boundaries disappear. Only storage, HTTP identity and audit persistence
are substituted; creation request validation uses the actual shared schema and
validation middleware, with rate limiting allowed in the fixture. Real
PostgreSQL guest persistence/ACL coverage remains in
the separate commerce integration suite; this is not another database test.
Public discovery here tests the page/HTTP contract over synthetic storage,
not the SQL filtering implementation.

### Native WebKit: private-call sound recovery

Run `npm run test:browser-live-video:webkit` with the matching Playwright WebKit
installed (`node_modules/.bin/node node_modules/playwright-core/cli.js install webkit`).
For Replit's native media dependencies, see the
[WebKit host setup](../scripts/test-browser-shared-session.md#replitnix-prerequisites).
This is a separate, required-if-selected run: an unavailable engine fails it.
On process-limited hosts, run it separately from the Chromium media suite.

The two Linux WPE WebKit cases use the real broadcast, invitation, join,
sound, resume, and leave controls. Two browser processes and a separate audience
context use synthetic camera/microphone inputs, native peer connections with no
external ICE servers, and the browser's normal autoplay policy. Both call
participants must receive remote audio RTP and decode video. The viewing
participant's broadcast keeps playing while locally muted; the separate
audience player stays unmuted. After a native pause, **Resume call playback**
must advance the same call receiver. **Leave private call** must restore either
the original enabled sound or the original muted preference without another
playback gesture or a new broadcast connection.

Both cases passed in headless Linux WPE WebKit. This verifies native media
delivery and player state, not audible speaker or headset output, Safari.app,
or physical iPhone/iPad behavior. The
[physical call results](live-private-call-field-tests.md) are separate evidence.

## Observed passing checks

### Private two-way calls

Open a private broadcast as its owner, start it, and have an invited account
select **Watch live**. The owner can select **Invite [username] to private
call** from the private-call section. Both participants must select **Join with
camera and microphone**; neither loading the page nor receiving an invitation
starts recipient capture. Declining keeps the guest watching without capture.
Public broadcasts do not offer this feature.

The call owns a separate peer connection. Its SDP/ICE goes only to the exact
two consenting sockets, not other viewers or other tabs of those accounts.
Only one call can occupy a private room at once. Unanswered invitations expire
after two minutes. The host reuses its existing camera through independent
cloned tracks where possible, avoiding a second host capture request. Call
mute/camera-off and call termination do not mute or stop the broadcast source.
Screen-only hosts request camera and microphone explicitly when joining.

The broadcast continues independently. Guest return tracks are not added to
the broadcast stream, audience connections or recorder. This is a digital
media boundary, **not acoustic isolation**: headphones are recommended because
an open broadcast microphone can pick up call sound from speakers.

Call video starts muted under normal browser autoplay restrictions. Each
participant can select **Enable call sound**, **Mute microphone**, **Turn camera
off**, and **Switch call camera**. An unavailable rear camera produces an
error, not a claimed successful switch. End the call before switching the
broadcast camera; this prevents an independent broadcast switch from
interrupting the call's shared camera source.

**Leave private call** and **End private call** terminate the call on both ends
but leave the broadcast live. **End broadcast** also terminates the call.
Guest ACL removal, session/account revocation, socket loss and component
unmount stop the corresponding call and its owned tracks. An HTTP broadcast
end from another owner tab also ends the private call. A pending native capture
result arriving after decline is stopped, never attached to a new call.

The browser suite verifies decoded incoming video, presented frames and decoded
audio samples in both independent Chromium processes, then gesture-enabled
playback. It also verifies watch-only/decline, native permission denial followed
by an explicit retry, independent host mute state, audience isolation,
termination paths, and 360/390px layouts using the actual compiled stylesheet.
Camera-switch success uses a native canvas stream at the capture boundary and
requires red replacement frames at the other end, unchanged microphone identity,
and no new peer connection; it is not a physical rear-camera test.
The server socket suite additionally attempts forged signaling, stale call IDs
and same-account tab participation. Both fixtures retain the actual first-party
Permissions-Policy. No funded application workers or financial endpoints run.

**This does not verify two-way calling on physical phones.** Prior physical
one-way broadcast results do not establish two-way calling, front/rear switching,
audible call quality, Safari/Android interoperability or all carrier networks.
The new call path still has no TURN relay fallback. Native Chromium capture and
RTP tests are not a claim of physical device or universal network compatibility.

### Broadcast regression checks

- Public and private channels created through the actual HTTP creation handler
  begin pending and cannot be joined or discovered. The owner URL flow captures
  media first, then successfully calls `/start` before signaling or showing LIVE.
  Discovery/join reflect the updated state and the second browser receives real
  frames. A failed server start stops capture, leaves no peer/socket/timer,
  keeps the channel pending, displays an error, and permits a successful retry.
- An owner opening their stream URL gets broadcast controls; an invited
  viewer does not get the owner settings/start controls. Nonowners cannot
  start/end the stream by HTTP or claim the broadcaster WebSocket role.
- Public streams appear in discovery and deliver real RTC media to an
  authenticated user with no invitation. Private streams do not appear;
  outsiders receive HTTP 403 for metadata/join and a closed signaling socket,
  without an RTC peer.
- Chromium fake camera/microphone devices produce real MediaStream tracks,
  SDP/ICE negotiation and RTP transport between the two browser processes.
  A native `getDisplayMedia` capture of the fixture tab also crosses that
  transport. This is not a mocked RTCPeerConnection or fabricated SDP.
- Playback is established only after the recipient's native inbound RTP stats
  show at least eight decoded video frames and its video element has presented
  at least five more frames.
- Removing an invitation with immediate notification, revoking the recipient's
  session, removing the invitation without notification (five-second ACL
  sweep), and an ACL-read failure all close the recipient peer and the owner's
  corresponding peer. The video attachment is cleared, the viewer heartbeat
  is removed, and the viewer registration is cleaned up.
- After closure and a short queued-callback settling interval, video frame
  presentation remains unchanged over a real 1.2-second observation window.
  Rejoin fails after grant/session revocation. The owner's capture remains
  live for other viewers until the owner explicitly ends it.
- Viewer leave uses `/leave`, not the owner-only `/end`, and closes that
  recipient's media without stopping the owner's capture.
- Owner end, abrupt signaling disconnect, component unmount and screen-capture
  end close both peers and stop further presented frames. Native camera/screen
  tracks end, native recorders become inactive, and duration/heartbeat intervals
  are cleared. Audio/video controls change native track enablement.
- Native camera permission denial displays a useful error without creating
  a socket, peer or duration interval. Screen denial is enforced using a browser
  `Permissions-Policy: display-capture=()` response and also leaves no resources.
- A real camera result deliberately delayed until after component unmount is
  stopped immediately upon resolution, without opening signaling or timers.

For the screen-stop check, the test stops the native captured track and
dispatches the browser-style `ended` event: `track.stop()` alone deliberately
does not dispatch it. This verifies application handling, not a click on the
browser's operating-system screen-sharing toolbar.

For native camera-denial checks, Chromium is launched without the fake-media
UI auto-approval flag. The isolated browser context clears its permissions and
grants an empty list for the fixture origin. Fake UI auto-approval would
otherwise override denial, and a CDP override without the isolated context ID
can incorrectly target the default context. Screen denial uses the
fixture-only display-capture Permissions-Policy rather than replacing
getDisplayMedia.

## Limits

- **Real-device Safari/iOS remains unverified.** Headless Linux Chromium
  and fake devices are not Safari, a real mobile camera/microphone, or a mobile
  screen-sharing permission test.
- **TURN is absent.** Production uses STUN only. Local successful host-candidate
  negotiation does not establish reachability across restrictive NATs, corporate
  firewalls, cellular networks, or background/suspended mobile sessions.
- **Emergency delivery is not guaranteed.** These checks do not establish
  delivery to every wallet, offline/background notifications, universal
  availability, or proof that a person watched a broadcast.
- Revocation verifies the supported client closes established RTC media. It
  cannot erase already received/recorded media or force a modified hostile
  recipient to delete it. A failed cross-process ACL check is detected on the
  periodic sweep, not instantaneously.

## Safari-to-Android investigation — 2026-10-28

**The physical Safari failure is unresolved.** The reported iPad/iPhone Safari
sender captured locally, while Samsung Chrome showed connection failure with
zero decoded frames and zero received KB. The user subsequently confirmed
visible video and audible voice/TV from iPhone Chrome to Samsung Chrome on the
same Wi-Fi. The app names alone do not establish different browser engines.
Neither observation identifies an ICE, SDP, codec or relay root cause.

No physical Apple/Samsung device or remote hardware session was available in
this development environment. No Safari hardware retest was performed.
Public guide/SEO compatibility claims must not be upgraded on the basis of
the following Chromium-only checks.

### Reproduced software defect and correction

Previously, one rejected `addIceCandidate` call aborted the queued-candidate
flush before the receiver created its answer. A rejection after SDP also put
the receiver into a failed playback state even when other candidates worked.
The new native-browser regression failed against the previous implementation.
Individual candidate rejections are now counted and displayed while remaining
candidates and SDP negotiation continue. SDP errors themselves still fail
negotiation; this does not manufacture a working route when none exists.

The regression sends a deliberately invalid remote candidate before each
offer/answer over the actual isolated signaling routes. Both native peers
record one rejection, video is decoded and presented, audio RTP arrives after
enabling sound, and subsequent invitation revocation stops further frames.
Separate component tests cover both queued and post-offer rejection and access
closure while `setRemoteDescription` is pending. These synthetic failures are
**not evidence that the original Safari devices rejected a candidate**.

A second native-browser check restricts the sender's codec preferences to
H.264 using the native transceiver API, without rewriting SDP. The independent
receiver decodes/presents frames, reports H.264, and the sender reports stable
SDP and connected DTLS. This establishes H.264 support in this Chromium fixture
only, not Safari-to-Android compatibility or a fix for the physical incident.
The original normal-autoplay, waiting-receiver and revocation checks also pass.

### Evidence needed from the next physical test

Use different existing approved accounts for sender and receiver. Opening a
stream as its owner currently selects broadcaster controls, not viewer mode.
The signaling peer directory also selects a latest connection per account;
two devices sharing the owner's address are not an independent receiver test.
Invite the receiver account to the private stream. Do not treat this account
role limitation as evidence about Safari's media engine or as the established
cause of the earlier Samsung failure.

Keep the app foregrounded on both devices. Record OS/browser versions, device
models, camera source, and whether the network is the same Wi-Fi. After
starting Safari capture and joining from Samsung, capture the diagnostic text
on **both ends** after approximately 20 seconds. The text contains SDP progress,
ICE connection/gathering states, local/accepted/rejected candidate counts,
selected-pair success, DTLS, negotiated codec names and sent/decoded video
frames/KB; it deliberately excludes addresses, raw SDP and account identifiers.
Do not share auth cookies, tokens or unredacted SDP/network dumps.

- A sender still awaiting an answer versus a receiver failing while applying
  the offer points to different SDP/signaling stages; inspect both ends.
- Stable SDP with ICE stuck checking/failed and no selected pair indicates
  transport reachability is not established. It does **not** prove TURN is the
  cause or authorise buying a relay.
- A selected pair with DTLS failing is distinct from ICE failure.
- Connected DTLS with sent frames but no decoded frames requires examination
  of negotiated media/decoding; decoded frames without presented video requires
  playback investigation. Merely reporting a codec is not decoded-frame proof.
- If this attempt works, confirm visible motion and audible speech on the
  physical receiver before recording a new compatibility result.

No relay was provisioned, no codec was forced in application code, and no
server session/invitation authorisation rule was relaxed.

## Related regression checks

### Explicit receiver recovery and later physical report — 29 October 2026

The founder reported Samsung Chrome → iPhone Chrome live-broadcast success and
a subsequent iPhone Chrome → Samsung Chrome failure. The failed receiver's
screen showed stable answered SDP, 16 accepted remote candidates, no selected
ICE pair, DTLS new and zero received video frames/bytes. This establishes an
unconnected transport, not a codec diagnosis or proof that a relay alone fixes
it. Earlier successful physical tests are not withdrawn. The private-call
screens show invitation/device-access stages, not proof both people joined.

Added a viewer-only **Retry broadcast connection** action, distinct from
**Play video**. It closes the old receiver transport, clears pending ICE and
media state, resets muted playback, and opens the normal authenticated socket
to obtain a fresh offer. It is not an automatic retry loop after revocation.
Stale socket closures cannot end the replacement; the current socket's closure
still terminates media. Pending private invitations close, active private calls
must be left first, and the host broadcast is not ended. Both participants must
explicitly join a private call; device listing does not join it.

A native-browser regression initially exposed a late `playing` event masking
a failed transport. Playback now cannot mark a disconnected/closed peer live.
The test uses explicit transport-failure injection, then two independent
Chromium processes: the new peer decodes fresh frames without viewer capture,
the host remains live, and a later reconnect is denied after invitation access
is removed. This is recovery-path verification, not a physical phone retest
or a simulation of the reported networks.

Verification: 32 focused client tests, this one native-browser regression and
TypeScript passed. No relay, provider credentials, camera auto-activation or
weakened access checks were introduced. This does not complete the separate
operator-inaccessible privacy work.

- `npm run check:types`
- `npm run test:client -- client/src/components/video-stream-revocation.test.tsx client/src/components/video-stream-negotiation.test.tsx client/src/lib/live-media-diagnostics.test.ts client/src/components/p2p-market-safety.test.tsx`
- `node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server server/session-sockets.routes.test.ts`
- `node_modules/.bin/node node_modules/vitest/vitest.mjs run --config vitest.p2p-security.config.ts`
