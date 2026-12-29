#!/usr/bin/env bash
# Confirm site/ is byte-identical to the site/ inside the pinned release.tar.
set -euo pipefail
cd "$(dirname "$0")"
expected=$(tr -d '[:space:]' < RELEASE_SHA256)
[ "$(sha256sum release.tar | cut -d' ' -f1)" = "$expected" ] || { echo "release.tar does not match RELEASE_SHA256" >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
tar -xf release.tar -C "$work"
diff -r "$work/site" site && echo "site/ matches the pinned release $expected"
