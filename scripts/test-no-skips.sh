#!/usr/bin/env bash
# The full audit with every optional test switched on. It fails when any test
# fails, and when any test never ran. Uses disposable PostgreSQL only.
# Founder decision, 30 December 2026: the Linux WebKit ("Linux Safari") messenger
# tests (calls, livestreams, Wave Vault) are not part of this audit. Real Safari is
# checked by hand before republishing.
set -uo pipefail
cd "$(dirname "$0")/.."
export WNSP_TEST_REPORT_DIR="$(mktemp -d /tmp/wnsp-no-skips.XXXXXX)"
export WNSP_LIVE_VIDEO_BROWSER_TEST=1 WNSP_P2P_BROWSER_TEST=1 WNSP_P2P_BROWSER_MAX_TEST=1
export WNSP_SOCIAL_BROADCAST_BROWSER_TEST=1 WNSP_BROWSER_SESSION_TEST=1 WNSP_BINARY_STREAM_MAX_TEST=1
export WNSP_PROBE_POSTGRES_TEST=1 WNSP_TRAFFIC_UA_POSTGRES_TEST=1
export WLS_BUILD_BROWSER=all WLS_APPROVAL_HOSTILE_PROBES=1
export WNSP_NO_LINUX_WEBKIT_TEST=1
unset WNSP_LIVE_VIDEO_WEBKIT_TEST
stamp() { node_modules/.bin/node node_modules/tsx/dist/cli.mjs script/audit-stamp.ts "$1" "$WNSP_TEST_REPORT_DIR/fingerprint"; }
[[ "${1:-}" == browsers ]] || stamp snapshot || exit 1
status=0
# "browsers" runs only the browser test files, one at a time.
if [[ "${1:-}" == browsers ]]; then
  sh scripts/with-browser-libs.sh bash scripts/test-all-isolated.sh \
    --project server --no-file-parallelism .browser.test || status=1
  echo "Reports: $WNSP_TEST_REPORT_DIR"
  exit $status
fi
sh scripts/with-browser-libs.sh npm run test:all || status=1
node scripts/check-no-skips.mjs "$WNSP_TEST_REPORT_DIR" || status=1
# Publishing is allowed only for the code of a fully passed audit.
[[ $status == 0 ]] && { stamp write || status=1; }
echo "Reports: $WNSP_TEST_REPORT_DIR"
exit $status
