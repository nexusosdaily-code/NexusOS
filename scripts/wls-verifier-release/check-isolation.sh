#!/usr/bin/env bash
set -euo pipefail

if (( $# < 1 || $# > 2 )) || [[ ${2:-} != "" && $2 != "--offline" ]]; then
  echo "Usage: bash scripts/wls-verifier-release/check-isolation.sh <git-revision> [--offline]" >&2
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
release=scripts/wls-verifier-release
app=artifacts/wls-verifier
website=artifacts/nexusos/src/pages/wls-files.tsx
revision=$(git rev-parse --verify --end-of-options "$1^{commit}")
mkdir "$tmp/review"
git archive "$revision" "$app" "$release" shared "$website" | tar -xf - -C "$tmp/review"
cd "$tmp/review"
git init -q
git config user.name "Verifier isolation fixture"
git config user.email "verifier-fixture@example.org"
git add .
git commit -qm "Reviewed sources and NexusOS page"
extra=("${@:2}")
node "$release/build.mjs" HEAD "$tmp/baseline.tar" "${extra[@]}"

printf '\nexport const releaseIsolationFixture = "bg-[#112233]";\n' >> "$website"
mkdir -p artifacts/nexusos/public
printf '// NexusOS site-only service worker change\n' > artifacts/nexusos/public/offline-sw.js
printf '{"site-only-pin":"not-a-verifier-pin"}\n' > artifacts/nexusos/public/verifier-pins.json
git add artifacts/nexusos
git commit -qm "Change NexusOS page, static worker and pin-like file"
mkdir -p generated-artifacts/wls-portable-pilot
printf '%s\n' 'not JSON: the release must not open this Preview file' > generated-artifacts/wls-portable-pilot/public.json
WLS_VERIFIER_PREVIEW_BUILD=1 BASE_PATH=/wls-verifier/ NODE_ENV=test \
  node "$release/build.mjs" HEAD "$tmp/website-edited.tar" "${extra[@]}"
cmp "$tmp/baseline.tar" "$tmp/website-edited.tar"

# Sensitivity control: change a real (synthetic) pin field, not a NexusOS lookalike.
node --input-type=module - "$app/src/samples/pins.json" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2];
const pins = JSON.parse(readFileSync(file));
Object.values(pins)[0].retiredAt = "2099-01-01T00:00:00.000Z";
writeFileSync(file, JSON.stringify(pins));
JS
git add "$app/src/samples/pins.json"
git commit -qm "Change a real verifier pin"
node "$release/build.mjs" HEAD "$tmp/pin-edited.tar" "${extra[@]}"
for variant in baseline pin-edited; do
  mkdir "$tmp/$variant"
  tar -xf "$tmp/$variant.tar" -C "$tmp/$variant"
  node "$release/check.mjs" "$tmp/$variant"
done
node --input-type=module - "$tmp" <<'JS'
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const load = variant => JSON.parse(readFileSync(`${process.argv[2]}/${variant}/release.json`));
const before = load("baseline");
const after = load("pin-edited");
const scripts = manifest => Object.entries(manifest.files).filter(([path]) => path.startsWith("assets/") && path.endsWith(".js"));
assert.notDeepEqual(before.issuerPins, after.issuerPins);
assert.notDeepEqual(scripts(before), scripts(after));
assert.notEqual(before.files["offline-sw.js"], after.files["offline-sw.js"]);
JS
printf '\n// altered worker\n' >> "$tmp/baseline/site/offline-sw.js"
if node "$release/check.mjs" "$tmp/baseline" > "$tmp/tamper.log" 2>&1; then
  echo "A changed service worker passed package verification." >&2
  exit 1
fi
echo "NexusOS-only changes left the entire archive identical. A real pin edit changed the JS and worker; worker tampering failed verification."
