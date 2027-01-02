# Share to Nostr button: test results, 2 January 2027 (Perth time)

Where these results came from: the test machine (project workspace), not the live website. The tests ran before publishing; the change was published later.

## Change
A founder-only "Share to Nostr" button on public livestreams while live, and on approved public promos. The wording is shown and can be edited; nothing posts until it is confirmed.

## Full audit, every run
1. Failed: 2 reports, 308 tests, 9 failed, 50 never ran. The failures inspected were time-outs.
2. Failed: 4 reports, 16,448 tests, 20 failed, 0 never ran. The failures inspected were time limits or hung child processes. Most failed files passed when run on their own; not every one was covered.
3. Passed: 4 reports, 20,433 tests, 0 failed, 0 never ran.

No code changed between the three runs. A busy test machine is the likely cause; this is not proven. The audit does not include the Linux WebKit messenger tests and does not test real Safari.

## Other checks
- New button tests and type check passed.
- `npm run build:publish` completed after run 3.
- Dependency scan: 0 critical, 0 high, 9 moderate, 4 low (library fixes follow separately). Static scan: no findings. Privacy scan: 43 findings; those marked critical are in one test file.
- Browser check on the development site with made-up stream and promo data; the publish request was answered by the test, so nothing was posted.

## Not verified
A real post from the button on the live website, the My Streams and P2P Admin placements in a browser, real Safari, and independent review.
