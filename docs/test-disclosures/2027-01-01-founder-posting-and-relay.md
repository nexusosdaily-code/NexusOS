# Founder-only posting, relay and Nostr linking: test results, 1 January 2027

Where these results came from: the test machine (project workspace), not the live website, except where "live website" is written below. The tests ran before publishing; the code was published later the same day.

## Full audit
`npm run test:no-skips` passed on the published code: 4 reports, 20,429 tests, 0 failed, 0 never ran. It does not include the Linux WebKit messenger tests (calls, livestreams, Wave Vault), and it does not test real Safari. `npm run build:publish` completed on the test machine.

## What the change does
- Posting as NexusOS is limited to the founder account. Before this release, the posting routes did not require it. The limit is now in the published code.
- Linking a Nostr key requires a signed proof.
- A browser-run Nostr relay at wss://wnsp.io/ws/relay.
- Three more post themes, and the library upgrades below.

## Security scans
- The first dependency scan reported high-severity advisories for `ws` and `js-yaml`. Upgraded to ws 8.23.4 and js-yaml 4.3.3; the repeat scan reported 0 critical, 0 high, 9 moderate, 4 low. The audit was run again after the upgrade.
- Privacy dataflow scan: 35 findings marked critical, all test code storing generated test keys in a test browser; 8 low.
- Static scan: 1 medium (session fixation, QR sign-in), judged a false positive because a new server-created session is issued.
- The static and privacy scans and the type check ran before the library upgrade.

## Live website, after publishing
`/ws/relay` returned 200, the relay reported offline, and the signed-in device list returned 401 without a sign-in.

## Not verified
Real Safari, physical phones, refusal of a non-founder post probed on the live website, a third-party Nostr app against the relay, and independent security review.
