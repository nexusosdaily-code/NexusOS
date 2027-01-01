# Nostr Relay button in the hub: test results, 1 January 2027

Where these results came from: the test machine (project workspace), not the live website. The tests ran before publishing; the change was published later the same day.

## Change
A "Nostr Relay" entry in the hub's menus, opening the existing /nostr page. No new page.

## Results
- `npm run test:no-skips`: 4 reports, 20,429 tests, 0 failed, 0 never ran. It does not include the Linux WebKit messenger tests, and it does not test real Safari.
- `npm run build:publish` completed.
- Type check: no errors.
- One Chromium check as founder on the development site: hub, Finance & Campaign, Nostr Relay opened /nostr and showed the relay control.
- Dependency scan: 0 critical, 0 high, 9 moderate, 4 low.
- Static scan: 1 medium (QR sign-in session), judged a false positive. Privacy scan: 43 findings; those marked critical are in one test file.

## Not verified
Real Safari, the button on the live website by our own check (the founder reported that it works), and independent review.
