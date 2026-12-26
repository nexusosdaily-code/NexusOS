#!/usr/bin/env bash
# Serve one reviewed WLS Verifier release archive with its packaged Caddyfile.
# Refuses to start unless release.tar matches the pinned SHA-256 in RELEASE_SHA256.
set -euo pipefail
cd "$(dirname "$0")"
here=$(pwd)
expected=$(tr -d '[:space:]' < RELEASE_SHA256)
actual=$(sha256sum release.tar | cut -d' ' -f1)
if [ "$actual" != "$expected" ]; then
  echo "release.tar SHA-256 $actual does not match pinned $expected; refusing to serve." >&2
  exit 1
fi
echo "release.tar matches pinned SHA-256 $expected"

# Unpack fresh beside the kit (deployment /tmp may be unavailable or isolated).
root="$here/.mirror-root"
rm -rf "$root"
mkdir -p "$root" "$here/.caddy-state"
tar -xf release.tar -C "$root" --no-same-owner
# Caddy keeps its own state outside the served directory.
export XDG_DATA_HOME="$here/.caddy-state" XDG_CONFIG_HOME="$here/.caddy-state"
export WLS_VERIFIER_HOST=":${PORT:-8080}"
export WLS_VERIFIER_SITE_ROOT="$root/site"
command -v caddy >/dev/null || { echo "caddy is not installed; check that .replit was uploaded." >&2; exit 1; }
[ -r "$root/site/index.html" ] || { echo "Unpacked site/index.html is not readable." >&2; exit 1; }
echo "Serving $WLS_VERIFIER_SITE_ROOT on $WLS_VERIFIER_HOST with $(caddy version)"
exec caddy run --config "$root/Caddyfile" --adapter caddyfile
