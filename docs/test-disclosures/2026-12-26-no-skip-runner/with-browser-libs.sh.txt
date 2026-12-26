#!/bin/sh
# Run a test command with the host libraries the downloaded Firefox and WebKit
# engines need. Test-only: it changes nothing in the app. Example:
#   sh scripts/with-browser-libs.sh npx vitest run --config vitest.publish.config.ts
# If libraries are missing, first run:
#   nix-build scripts/browser-host-libraries-setup.nix --no-out-link
cd "$(dirname "$0")/.." || exit 1
H=$(nix-instantiate --eval --strict --json scripts/browser-host-libraries.nix) || exit 1
get(){ echo "$H" | node -pe "JSON.parse(require('fs').readFileSync(0)).$1"; }
export WNSP_TEST_BROWSER_LIBRARY_PATH="$(get libraryPath)"
export WLS_WEBKIT_LIBRARY_PATH="$WNSP_TEST_BROWSER_LIBRARY_PATH"
export LIBGL_ALWAYS_SOFTWARE=1 EGL_PLATFORM=surfaceless
export __EGL_VENDOR_LIBRARY_FILENAMES="$(get eglVendor)" LIBGL_DRIVERS_PATH="$(get drivers)"
export GIO_EXTRA_MODULES="$(get tlsModules)" GST_PLUGIN_SYSTEM_PATH_1_0="$(get gstreamerPlugins)" GST_PLUGIN_SCANNER_1_0="$(get gstreamerScanner)"
export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
export PATH=/usr/bin:/bin:$PATH
exec "$@"
