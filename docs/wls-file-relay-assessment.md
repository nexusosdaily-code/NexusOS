# WLS Files: restricted-network relay assessment

This is a disposable browser assessment, not a live fallback or a provider
selection. WLS Files currently creates its peer connection in
`client/src/lib/p2p-file-transfer.ts` with STUN, not TURN. The WLS-specific
workflow in `client/src/hooks/use-wls-file-workflow.ts` binds the transfer to
the selected file and recipient and saves verification separately from explicit
recipient acknowledgement. This assessment does not change either file, the
application workflow, or production settings.

## Result

**Native TURN over both TCP and TLS delivered WLS files when direct traffic
and UDP to the relay were blocked.** Chromium 155.0.8059.79, coturn 4.6.3
and disposable PostgreSQL 16.15 produced:

| Attempt | Observed route and result |
| --- | --- |
| Direct allowed, local STUN | The selected pair was direct (server-reflexive on both sides); 65,536 matching bytes arrived over DTLS. Verification and explicit acknowledgement were saved separately. |
| Direct blocked, local STUN | The offer, answer and candidates from both sides reached signaling. Neither peer connected or verified delivery during the eight-second observation after negotiation. No acknowledgement or receipt was saved. |
| Same direct block, UDP-only TURN | Both browsers selected UDP TURN and verified and separately acknowledged all 65,536 bytes. |
| Direct and relay UDP blocked, UDP-only TURN | The offer and answer reached signaling, and the firewall recorded dropped packets from both browsers. Neither gathered a relay candidate, verified delivery or acknowledged it in the eight-second observation. |
| Same direct and UDP block, TCP-only TURN | Both browsers selected TCP TURN. All 65,536 bytes matched, including an independent SHA-256 check. WLS verification and explicit recipient acknowledgement were saved separately. |
| Same direct and UDP block, TLS-only TURN | Both browsers selected TLS TURN. The same 65,536 bytes, SHA-256, saved verification and separate acknowledgement checks passed. |

This demonstrates TCP and TLS in the network tested here. It does not show
automatic fallback between transports, what caused a particular live failure,
or how the relay behaves on physical mobile browsers, other browser engines,
production networks, or under load.

## What the fixture tests

Run `bash scripts/run-wls-relay-audit.sh` as an unprivileged Linux user after
installing the project's locked dependencies. The fixture requires working
unprivileged Linux user/network namespaces; `ip`, `iptables`, `unshare`,
`nsenter`, GNU `timeout`; PostgreSQL `initdb` and `pg_ctl`; coturn
`turnserver` and `turnutils_stunclient`; OpenSSL and NSS `certutil`; and
native Chromium. It uses Playwright's Chromium
by default, or a local Chromium executable set with `WLS_TEST_CHROMIUM`.
It fails if prerequisites or a test are missing; it is not part of application
startup or publishing.

- Two independent Chromium processes use separate network namespaces. Each has
  a private link to the fixture router but no external route. A third
  namespace runs the local signaling HTTP endpoint and coturn. PostgreSQL is a
  separate temporary process reached only through a Unix socket; it is not
  the application's database.
- The comparison uses the same 65,536 synthetic bytes in fresh attempts.
  The first three compare routable direct/STUN, direct/STUN with inter-peer
  forwarding disabled, and UDP-only TURN with forwarding still disabled.
  The next three leave forwarding disabled and also drop UDP from each browser
  to coturn at the router. The UDP-only negative control requires drops from
  both browsers, then TCP-only and TLS-only TURN are tested under the same
  rules. These are kernel restrictions, not candidate filtering or fake peers.
- TLS uses a one-day certificate signed by a disposable CA trusted only in
  the fixture's Chromium home. Certificate verification remains enabled.
  Native stats distinguish the client-to-relay protocol from the UDP ICE
  candidates that carry peer DTLS at the relay.
- The browser uses the real WLS workflow, `P2PFileConnection`, and its native
  integrity worker. The local server uses the real WLS routes and record
  methods, with synthetic cookie identities in place of production sign-in.
  Chromium's secure-context exemption is limited to this fixture HTTP origin;
  the data channel uses WebRTC DTLS. No camera or microphone is used.
- SDP and ICE stay inside the fixture. Both negative controls must negotiate
  an offer and answer but never connect or verify in the observation window.
  The direct control must produce candidates from both participants; the
  blocked UDP-only relay control must produce none. Successful cases require
  a selected native ICE pair and connected DTLS at each peer, receiver
  data-channel byte counters, an exact comparison of the receiver's
  downloadable Blob with the source, and an independent SHA-256.
- An unrelated account cannot access the request or read or write signaling.
  The sender cannot accept or acknowledge in the recipient's place. Successful
  verification is read back without acknowledgement or a receipt; only a
  separate recipient action records acknowledgement. No real invite, session,
  file, or financial action is used. The fixture does not log raw candidate
  addresses, SDP, invitation tokens or acknowledgement tokens. Its disposable
  database temporarily stores the ordinary WLS signaling needed for the test.

### Established-allocation cutoff

All seven cutoff cases passed with Chromium 157.0.8103.38, coturn 4.6.3,
and disposable PostgreSQL 16.15.

Grant expiry and the byte cap run separately for UDP, TCP, and TLS. The
operator stop runs on UDP only. Each case uses the original native data
channels, first delivers and checks a synthetic 1 KiB payload in both
directions, and verifies connected DTLS and the selected client-to-relay
transport at both browsers. For UDP, it also verifies the gate forwarded
TURN ChannelData for both allocations.

A fixture-only gate sits between the browsers and coturn. Kernel rules keep
direct forwarding off, block bypass to coturn's listeners and relay ports, and
permit only the chosen gate and local HTTP signaling between the browsers and
the fixture server. TCP and TLS each use a separate byte-stream gate entry
point. TLS passes through unchanged: coturn serves the certificate and
Chromium verifies it using the disposable CA and the fixture IP address.

- **Grant expiry:** After the delivery baseline, the test advances only the
  offline grant clock to its deadline. Browser and coturn clocks are not
  changed. Expiry must stop egress with the byte budget still available.
- **Byte cap:** Native traffic drives the shared meter toward 1 MiB, combined
  across both participants. The gate checks each forwarding unit before
  writing it to the browser-facing socket. The first unit that would exceed
  the cap is denied in full; no subsequent unit is forwarded on either path.
  The final count can be less than 1 MiB rather than sending a partial unit.
- **Operator stop (UDP):** After proving delivery, the test calls `stop()` on the
  offline policy without changing the clock or closing either channel,
  allocation or coturn. The first gate denial must be `pilot_unavailable`
  while the grant remains unexpired and the rejected datagram still fits
  within the byte budget. Both original channels must remain open through
  the observation window.

Only coturn-to-browser egress is metered. The local boundaries are different:

| Client transport | What counts at the gate | Forwarding unit |
| --- | --- | --- |
| UDP | TURN datagram bytes, including encrypted peer traffic, protocol overhead and repeated datagrams, plus IPv4 and UDP headers (28 bytes). | One UDP datagram. |
| TCP | Every byte read from coturn's TCP stream, including TURN framing, control messages and encrypted peer DTLS. No IP/TCP headers, ACKs, or kernel TCP retransmissions. | One socket read chunk, not a TURN message or TCP segment. |
| TLS | Every opaque byte read from coturn's TLS-over-TCP stream, including the handshake, TLS records and their overhead. No IP/TCP headers, ACKs, or kernel TCP retransmissions. | One socket read chunk, not necessarily a complete TLS record. |

For each cutoff, both browsers then send fresh payloads on the original
channels. On UDP, the gate observes and denies new TURN ChannelData for both
allocations. On TCP and TLS, it verifies both original streams are still
connected and sees new ingress and rejected egress bytes for each; it does
not decode the stream or classify TLS traffic by content. Every case requires
no increase in forwarded bytes and no arrival of either fresh payload at
the receiving browser during the observation window. The test does not try to
create another allocation or rely on coturn rejecting expired credentials.
This shows only what the local gate enforces at its stated counting boundary,
not what stock coturn or a managed provider would enforce or bill.
Cutoff output includes only case names, coarse failure reasons and aggregate
counts. No provider is contacted, no paid traffic is generated, and no
fallback is enabled.

## What a relay can see

TURN forwards the browser's already encrypted SCTP-over-DTLS data channel
([RFC 8831](https://www.rfc-editor.org/rfc/rfc8831.html)). A TURN operator does
not need the file, file name, digest, WLS invitation, or acknowledgement token,
and cannot decrypt the file just by operating the relay. This assumes the actual
participants' browsers negotiate and authenticate each other through trusted WLS
signaling; it is not a guarantee against a compromised browser or signaling
service. Encrypting the client-to-relay hop with TURN over TLS is separate from
the peer-to-peer DTLS protection.

The operator can still see information needed for routing, such as client and
peer endpoint IP addresses and ports, relay allocation or account identifiers,
session times, and traffic volume/patterns. It may be able to correlate the
connections. “Encrypted file” does not mean “anonymous transfer.” Check any
provider's retention, regions, access and deletion policy before approval.
Application signaling may itself contain candidate addresses; don't copy them,
SDP, invite tokens, or credentials into diagnostic logs and analytics.

## Operating costs and approval

- **Managed TURN:** As a reference, not a selected provider, Cloudflare's
  [published pricing](https://developers.cloudflare.com/realtime/pricing/)
  lists the first 1,000 GB/month free (shared by its Realtime SFU and TURN),
  then US$0.05 per GB of egress. At 2,000 GB of metered egress in a month,
  that is about US$50 after the allowance. Budget using
  measured egress, including protocol overhead and retries, not successful file
  sizes alone. Its [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
  describes egress billing and the connection metadata it processes. No
  Cloudflare service or account was connected.
- **Self-hosted coturn:** No relay software subscription, but allow for
  compute, public IPs, outbound bandwidth, certificates, monitoring, security
  updates, abuse controls and operator time. For planning, use monthly hosting
  and operations costs plus the host's per-GB rate for actual chargeable egress.
  A second region, failover, or another paid network hop can increase both
  fixed and traffic costs. Local fixture usage does not measure any of these
  charges.

Any live pilot needs explicit approval of the provider or self-hosting plan,
metadata handling and retention, allowed participants, and spend limit. If
approved later, keep direct as the default and offer a clearly identified,
bounded relay retry when direct transport fails, not when acceptance or sender
file access is missing. Authorize short-lived, scoped credentials only for
active participants on an accepted request, cap usage, and keep local
verification and explicit recipient acknowledgement unchanged. Do not deploy
or enable any service based on this assessment alone.

## Offline pilot policy (proposal, not approval)

`server/wls-file-relay-policy.ts` is an executable reference for the limits
below. Its credential plans are **not credentials**: they contain no password,
TURN URLs, or signed tokens, and no application or provider network code
consumes them. Only the disposable lab gate uses this policy at the forwarding
boundary.
`server/wls-file-routes.ts` does not expose a relay endpoint. The client still
uses its existing direct/STUN path and acceptance does not trigger a retry.

| Control | Offline rule |
| --- | --- |
| Who qualifies | The authenticated WLS actor must be the sender or recipient of the specific request. Both accounts must still be active and on the pilot allowlist. The recipient must have accepted during the pilot, and the current state must be exactly `accepted`. Requested, cancelled, verified and later states cannot obtain or use a plan. An invitation, offer or answer is not authorization. |
| Expiry and scope | One attempt per operation with a separate plan for each participant. Both share the earlier of two minutes after first issuance, ten minutes after acceptance, or pilot end. At the deadline it is invalid. Retrying returns the same scope and deadline; there is no renewal. A pilot lasts at most one hour. |
| Capacity | Reserve both participants' slots together, even if only one has claimed their plan. At most one concurrent attempt per user (in either role), four globally, and 32 total over the pilot. Hold the slots until expiry rather than recycling an unexpired grant. |
| Metering | Admit at most 1 MiB of billable egress per attempt, combined across both participants. Count bytes at the billing boundary before forwarding, including traffic overhead, retransmits and failed delivery, not just verified file bytes. Check current eligibility, actor scope, and expiry at use. |
| Spend | No assumed free credits. Reserve fixed costs up front. Before returning either plan, reserve `maximum per-attempt charges + ceil(1 MiB × worst-case egress price / 1,000,000,000)` using integer USD microdollars. At US$0.05 per decimal GB, the egress part alone is 53 microdollars per attempt. Deny a new attempt if its reservation would exceed the configured pilot budget. Do not release a reservation on expiry, cancellation or lost replies, and do not reset the pilot budget automatically. |
| Stop and privacy | Operator stop, a lost meter, or an unknown price bound must stop both issuance and traffic. Do not log or send to analytics ICE candidates, SDP, invites, any credentials, participant/operation identifiers or raw payloads/errors. Limit pilot metrics to aggregate counts, coarse reasons, usage and budget totals. Existing private WLS signaling storage is not diagnostic logging and is not changed. |

The offline policy reads a minimal server-owned snapshot from the same
operations and account records that back the accepted WLS routes. It never
trusts a client-supplied state or account flag. Tests exercise the recipient's
actual acceptance and cancellation through those routes on disposable
PostgreSQL, plus expiry, capacity, budget, usage and synthetic log redaction
checks. No billable traffic or test credentials are used.

The [disposable PostgreSQL fixture](../server/wls-file-relay-postgres.integration.test.ts)
adds a durable reference for the same policy. It locks one pilot row before
reading the ledger, and locks the authoritative operation and both account rows
through the same transaction. A plan or egress admission is returned only after
commit. The fixture runs independent worker processes against a private Unix
socket and checks concurrent reservations, restarts, rejected commits, combined
egress and emergency-stop persistence through PostgreSQL crash recovery.
Run it with `bash scripts/test-all-isolated.sh --project database server/wls-file-relay-postgres.integration.test.ts`.
This is a model of admission and accounting, not evidence of provider-side
traffic cutoff or a deployment change. The ledger schema exists only in tests.

### Required before approving any live pilot

1. Approve the actual provider or self-hosting plan, participant allowlist,
   user notice, metadata retention and deletion, total spend and pilot window.
   Keep direct as default. Offer an explicit relay retry only after a confirmed
   direct transport failure with the sender's file still available. Do not
   infer a transport failure from acceptance or use relay to replace verification
   or the recipient's separate acknowledgement.
2. Require authentication, the WLS owner/session binding, same-origin checks,
   and `Cache-Control: no-store` on any future issuance endpoint. Bind each
   provider authorization to one operation and participant; a shared or
   unrestricted TURN password is not equivalent. The issuer and relay must
   enforce scope, cutoff of established allocations, and revocation when the
   request or a participant becomes ineligible. A credential expiry that only
   prevents *new* allocations is not enough.
3. Carry the fixture's durable, atomic admission and authoritative acceptance
   and account rechecks into any separately approved live design. Demonstrate
   that the relay can count
   billable bytes and stop traffic before the hard limit, even if a dashboard
   or invoice is delayed. Define and test an independent emergency stop and an
   enforceable project/provider spending ceiling that includes rounding, taxes,
   fixed fees, and all chargeable paths. If pre-forward enforcement, pricing
   or shared accounting cannot be established, leave the pilot off.
4. Verify edge, service, provider, error-reporting and browser diagnostics with
   synthetic data before allowing participants. Never put relay secrets, invite
   tokens, or ICE in URLs, analytics, or raw error reports. Verify provider
   metadata handling separately; the application log tests do not audit a
   provider.
