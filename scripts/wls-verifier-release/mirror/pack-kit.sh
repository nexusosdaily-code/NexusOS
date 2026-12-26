#!/usr/bin/env bash
# Assemble a Replit static-deployment mirror kit from a reviewed release archive.
# Usage: bash scripts/wls-verifier-release/mirror/pack-kit.sh <release.tar> <new-kit.zip>
set -euo pipefail
tar_path=$(realpath "$1"); out=$(realpath -m "$2")
[ -e "$out" ] && { echo "Provide a new output path." >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
expected=$(tr -d '[:space:]' < "$here/RELEASE_SHA256")
[ "$(sha256sum "$tar_path" | cut -d' ' -f1)" = "$expected" ] || { echo "Archive does not match RELEASE_SHA256." >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir "$work/kit"
tar -xf "$tar_path" -C "$work/kit" site
cp "$tar_path" "$work/kit/release.tar"
cp "$here/RELEASE_SHA256" "$here/README.md" "$here/check-site.sh" "$here/start.sh" "$work/kit/"
cp "$here/replit-static.template.toml" "$work/kit/.replit"
cp "$here/replit-caddy.template.toml" "$work/kit/replit-caddy.toml"
bash "$work/kit/check-site.sh"
(cd "$work/kit" && zip -qr -X "$out" .)
echo "Wrote $out"
