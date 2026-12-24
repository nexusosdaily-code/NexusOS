# Native bundle retry coverage

Run `npm run test:browser-spectral-bundle`.

Requires Playwright's Chromium or `/repl/tools/bin/chromium`. An unavailable
browser is a failure, not a skipped test. The command builds a standalone fixture
into memory, listens on an ephemeral loopback port, and closes its browser and
HTTP server on either success or failure. `--serve` is an optional manual preview
on loopback port 5175; stop it after inspection.

## Evidence

The fixture imports the real Spectral Bundle page, intent helper, API request
wrapper and React Query client. Only auth and toast presentation are fixture
adapters. It does not replace fetch, sessionStorage, crypto, or navigation.

Each scenario uses a fresh browser context and synthetic in-memory ledger:

1. Submit `10.125` NXT through the actual input/button.
2. Commit one synthetic debit, bundle, position and receipt, then truncate the
   real HTTP confirmation body. Require visible retry feedback and the retained
   intent. Dropping the socket before sending headers is insufficient because
   Chromium can transparently repeat that request.
3. Perform `page.reload()`, prove the document global was discarded while
   sessionStorage survived, and require an empty amount field and no automatic
   resubmission.
4. Re-enter equivalent `010.12500000` NXT. Compare the browser-received response
   to the entire original result, including request, bundle, position and receipt
   identifiers. Require one debit and one linked record set, one rendered bundle,
   success feedback, a cleared amount and retired pending identity.
5. In a separate scenario, after the reload, navigate to synthetic account B in
   the same tab. Submit the equivalent amount and require a new intent and
   distinct records without clearing A's pending identity. Navigate back to A
   and require recovery of A's original result, with one debit per account.

The mismatched-confirmation scenario replaces truncation with a fully delivered
HTTP 200 JSON response that differs from the committed result only in its
request ID. The browser must parse the whole response, show retry feedback,
retain the original intent across a native reload, and recover the exact
original receipt with no additional debit.

## Safety and limits

No application server, application shell, financial workers, database, configured
accounts, payment providers, or real funds are used. The HTTP server handles only
bundled fixture assets and three explicit synthetic API routes. All other server
requests fail and are asserted absent; socket upgrades are rejected. Browser
routing blocks other origins and sockets and asserts none reached the network.
CSP independently blocks the page's external price lookup before network I/O.
Browser children receive only a narrow host-environment allowlist, not application
secrets. Vite loads neither the application config nor environment files.

The ledger deliberately models idempotent commits. This verifies the browser's
request identity, persistence, account partitioning and consumption of recovered
results, **not** production database atomicity, custody or provider behavior.
The fixture omits application CSS and makes no layout claims. Coverage is
Chromium-only; it does not claim Firefox, Safari or physical-device verification.
