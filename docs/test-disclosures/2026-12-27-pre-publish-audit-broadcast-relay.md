# Pre-publish audit: live broadcast relay fallback (2026-12-27)

**Test machine or live website: TEST MACHINE** (Replit workspace), apart from a
read-only comparison of database structure. Workspace commit b61d6e04 plus the
refreshed development record files.

## Change audited
Public and private live broadcast video now receives short-lived Cloudflare
relay credentials (already used by private calls and P2P files). Direct paths
are tried first. The privacy notice and live guide say when Cloudflare is used.
The founder approved the change and the development record refresh.

## Results
- Full run with every optional test switched on: 5 reports, 20431 tests,
  0 failed, 0 never ran.
- `npm run build:publish`: passed. 19105 passed, 79 skipped in this build step,
  which leaves optional tests off; the full run above had none left unrun.
- `npm run check:development-record`: passed. The record still reports Stage 2
  BLOCKED.
- Dependency scan: no findings. Static analysis: no findings.
- Privacy data-flow scan: 35 "critical", all in one test file that uses made-up
  keys; 8 low.
- Development and live database structure: match.

## Not shown by this audit
- No test used the real Cloudflare relay for a broadcast. Whether this fixes the
  failed live test needs a repeat on the founder's devices after publishing.
- The intermittent Linux WebKit missed tap was not changed; passing does not
  show it is fixed.
- The changed source code is not yet on GitHub.
