# Independently verifiable private clients — bounded design and demonstration

## Approval and current status — 2026-10-29

The founder selected **“Pinned releases with independent review”** after being
offered pinned releases, an independently controlled trust anchor, or deferral.
The question explicitly limited approval to a **synthetic demonstration**:
founder plus independent-reviewer approval for each update, explicit participant
installation, no automatic website fallback, and peer-key comparison through a
known separate channel. This is not approval to change actual distribution.

No independent reviewer/custodian has been appointed or independently vetted.
No actual signing keys, participant keys, release service, installer or trust
anchor have been provisioned. The distinct generated keys in the demonstration
simulate roles, not organisational independence or an independent audit.
Participant-held file encryption/recovery is a separate decision and is not
approved or implemented by this choice. Further language expansion stays paused.

**The current website is unchanged and is not operator-inaccessible.** The
operator still controls delivered JavaScript and signaling and can access
server-held plaintext. This prototype does not protect a current private call,
live broadcast, file transfer, vault object or financial record.

## Comparison

| Approach | What supplies trust | Update authority | Cost and limitations |
|---|---|---|---|
| Pinned, auditable client release (selected for demonstration) | Independently obtained verifier and initial public-key/manifest pins on a participant-controlled device; immutable artifact bytes | Founder **and** independent reviewer sign the same manifest; participant explicitly accepts the exact new pin and installs | Manual distribution and source/build review; stale clients need an expiry policy. A website hash or a hash checked by website-delivered code is not an independent verifier. |
| Independently controlled trust anchor | Separate custodian-controlled installer/update channel and separately verified root | Founder and independent review authorise releases; custodian enforces that policy outside the operator's origin | Easier updates in principle, but custodian control, compromise, replacement and recovery need approval and evidence. Merely using another hostname, operator-owned repository or CDN is not independence. |

HTTPS, CSP, signed commits, browser SRI and service-worker caching are useful
against some attacks but cannot alone stop an origin operator replacing HTML,
the checking code, the expected hash, service-worker updates or peer-key lookup.
Open source alone does not prove the bytes a participant executed.

## Proposed release and update policy

1. Before real use, the founder must appoint an independent reviewer who controls
   their signing key and build/review environment separately from the operator
   and AI. Different keys alone do not establish this. The founder and reviewer
   must review the verifier/bootstrap and independently deliver initial trust
   anchors to participants. No private signing key may live in the app server,
   app configuration, account recovery system or this synthetic fixture.
2. Package all executable client dependencies (JS, WASM, workers, templates and
   security-relevant configuration) in a closed immutable artifact. No remote
   executable assets, origin-provided hot updates, dynamic plugins or silently
   updated verifier are allowed. An independent launcher must verify **before**
   executing any artifact bytes. An ordinary visit to today's website does not
   meet this requirement. Backend responses must remain data, not executable
   configuration; backend compatibility and network egress require review.
3. The founder approves the intended change. The independent reviewer reviews
   source, pinned dependencies, build procedure, artifact and verifier, including
   source-to-artifact correspondence. A source commit in a manifest is only an
   assertion until reproducible-build/independent-build evidence supports it.
   Both sign the same versioned, domain-separated manifest containing release
   ID, monotonic sequence, source commit, artifact SHA-256 and validity interval.
4. Each participant independently obtains the approved manifest pin and chooses
   whether to install. The trusted local verifier checks the exact manifest pin,
   both fixed signing keys, exact artifact bytes, validity interval and local
   rollback floor. It never accepts trust anchors included in the downloaded
   package. Preserve the rollback floor across restarts. A newly signed release
   is **not** permission to auto-install it. No bypass for founder/admin accounts.
5. Every code/dependency/verifier update needs the same two approvals and explicit
   participant acceptance. Root/key rotation additionally needs independent
   verification of the replacement anchors; do not take new roots from signaling
   or account recovery. Loss of a signer blocks updates pending separately
   approved recovery. A participant may stop using a compromised release;
   emergency response does not permit unsigned or downgraded releases.
6. Refuse missing signatures, unknown pins, altered bytes, downgrade, not-yet-valid
   or expired manifests. Expiry is not silent permission to fetch a website
   replacement. Trusted clock, persistent local state, rollback-resistant
   installation and delivery of revocation information remain implementation
   prerequisites. Offline clients cannot promise instant revocation knowledge.

## Proposed independent peer verification

- Each participant device generates its identity key locally in a trusted pinned
  client. Device identity must be bound to the intended person independently:
  compare the complete SHA-256 public-key fingerprint in person or via an
  already authenticated, separately trusted contact channel. The existing
  website, wave address, account directory, server QR code or signaling response
  alone cannot perform this verification. Do not silently trust the first key.
- Bind each intended device, not just an account label. Unknown or changed keys
  block private delivery until independently reverified. Multi-device enrolment,
  lost-key recovery and device revocation need a separately approved policy;
  no operator/AI escrow or automatic account-reset substitution is introduced.
- Both peers verify the other direction. For each negotiation, each verifier
  creates a fresh local 256-bit random challenge. The peer signs a domain-separated
  binding of purpose (file/call/broadcast), session, intended verifier and peer,
  challenge, offer/answer role, complete SDP digest, DTLS certificate fingerprint
  and short expiry. The pinned client checks all fields against its own local
  expectations and the received SDP, using the independently pinned identity key.
  Neither server-selected identity labels nor an unsigned fingerprint is enough.
- Unknown keys, missing/invalid proofs, substitutions, stale challenges, wrong
  roles/sessions/purposes and altered SDP must fail closed **before**
  `setRemoteDescription` and private payload release. Private media capture
  must also wait for the required consent/trust gate. Renegotiation, new peers,
  device switches and new DTLS keys need fresh verification, not a cached
  “verified” badge. Consume challenges once; use fresh challenges after restart.
- This detects substitution under the stated trusted-client/pin assumptions.
  It cannot prevent denial of service, metadata observation, malicious
  recipients, endpoint compromise or a dishonest independently trusted reviewer.
  An operator who can replace the verifier or local pins defeats this model.

## Synthetic implementation and evidence

`scripts/private-client-trust.ts` is a development-only, offline Node verifier.
It has **no production imports or application wiring**. It does not fetch,
install, execute a client artifact, send files, access storage or open devices.
`scripts/demo-private-client-trust.ts` creates only in-memory synthetic keys,
fake client bytes and minimal fake SDP; it prints no keys or credentials.

Run without starting the application:

```sh
npm run demo:private-client-trust
npm run test:private-client-trust
```

The release check uses Ed25519 signatures over a fixed-order domain-separated
manifest. Tests demonstrate acceptance of exact dual-approved pinned bytes and
refusal of altered bytes, a rehashed founder-only replacement, forged/missing
approvals, duplicated signing anchors, unapproved newer versions, signed
rollback, changed source revision and expired/malformed manifests. A test also
demonstrates why replacing all locally trusted anchors defeats the verifier.

The peer gate verifies an independently supplied SPKI SHA-256 pin, Ed25519
signature, complete description hash, consistent SHA-256 DTLS fingerprints,
local session context, expiry and a single-use challenge. Tests demonstrate
refusal of operator-generated identity/key substitution, forged proof, changed
SDP/fingerprint, cross-session/direction/purpose replay and reused challenges.
Synthetic execution/delivery callbacks are not reached after failed checks.

Verification on 2026-10-29: the standalone demo passed; all **44** offline
trust-verification tests passed; strict TypeScript checking of the verifier,
demo and tests passed. All **29** existing private-call device controls, live
media diagnostics and P2P market-safety component tests passed. These existing
tests use synthetic environments; no new physical-device verification or
live-service test was performed. No application workflow was started because
the main entry starts funded services.

**Evidence limits:** these tests run in one local process and use a bounded
demo SDP profile, not browser DTLS attestation or a production SDP parser. They
do not establish independent physical custody, reproducible real client builds,
device-keystore isolation, a secure installer, peer identities, persistent
rollback state or enforcement by the current browser client. No real private
material was used. This is a demonstration of refusal logic under explicit
trust assumptions, not a completed confidential distribution system.

## Live integration boundaries (not changed)

| Existing path | Current behavior and future gate location |
|---|---|
| `client/src/lib/p2p-file-transfer.ts` | `P2PFileConnection.signal` accepts role-checked SDP; `start` creates a channel and `onopen` sends bytes. Future verification must precede remote-description acceptance and sending/receiving bytes. Current checksum is integrity, not independent identity. |
| `client/src/components/PrivateStreamCall.tsx` | Capture/join and offer/answer processing operate on invited sockets. Future independent identity/description checks must gate capture, remote SDP and tracks without weakening invitation, consent or lifecycle checks. |
| `client/src/components/VideoStreaming.tsx` | Viewer/broadcaster negotiation accepts SDP and ICE for existing rooms. Future private-mode verification must cover every recipient and renegotiation; a private-call proof must not authorise a broadcast. Public broadcasting remains a distinct scope. |
| `server/routes.ts` | `/ws/signaling`, `/ws/streaming` and `private-call-*` blocks authorise participants/lifecycle and relay SDP/ICE. Retain those checks/limits. They cannot supply independent identity or certify their own honesty. |

No changes were made to these live paths, distribution, workers, financial
restrictions or prior device evidence. Founder-confirmed one-way physical
broadcasting results remain valid within their documented device/network limits;
they are not evidence for this offline peer gate or physical two-way calls.

Before actual distribution changes: obtain explicit rollout approval, appoint
and verify the independent reviewer/custody, review/build a complete artifact
and bootstrap, independently provision pins, approve device enrolment/recovery,
and test genuine browser/device enforcement without credentials or live funds.
Then obtain independent cryptographic review before making any narrowly scoped
confidentiality claim. No production publication is authorised here.
