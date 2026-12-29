#!/usr/bin/env bash
# Separate executable, never called by application or publishing startup.
set -euo pipefail
if [[ "${NODE_ENV:-}" == production || "${WNSP_PUBLISH_BUILD:-}" == 1 ]]; then
  echo "Synthetic demo is forbidden in production/publishing" >&2; exit 1
fi
host=()
for key in PATH HOME TMPDIR LANG LC_ALL XDG_CACHE_HOME NIX_PATH NIX_CONFIG SSL_CERT_FILE NIX_SSL_CERT_FILE PLAYWRIGHT_BROWSERS_PATH; do
  if [[ -v "$key" ]]; then host+=("$key=${!key}"); fi
done
directory=$(mktemp -d /tmp/wls-file-demo.XXXXXX)
started=0
clean() {
  result=$?; trap - EXIT
  if [[ "$started" == 1 ]]; then
    env -i "${host[@]}" pg_ctl -D "$directory/data" -m immediate -w stop || {
      echo "Could not confirm fixture shutdown; retaining $directory" >&2; exit 1;
    }
  fi
  rm -rf -- "$directory"
  exit "$result"
}
trap clean EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
env -i "${host[@]}" initdb -D "$directory/data" -A trust --no-locale --encoding=UTF8 -U fixture >/dev/null
started=1
env -i "${host[@]}" pg_ctl -D "$directory/data" -l "$directory/postgres.log" -o "-k $directory -h '' -p 55432 -F" -w start
command=(node_modules/.bin/node --import tsx scripts/wls-file-demo.ts "$@")
if [[ "${1:-}" != "--visual" ]]; then
  # PostgreSQL remains an unprivileged, Unix-socket-only process. Native Node,
  # browser UDP, signalling and workers share a fresh loopback-only namespace.
  command=(unshare -Urn python3 scripts/wls-demo-loopback.py "${command[@]}")
fi
env -i "${host[@]}" NODE_ENV=test WLS_DEMO_SOCKET="$directory" "${command[@]}"
