#!/usr/bin/env bash
# Run every Vitest project against disposable PostgreSQL, never application data.
set -euo pipefail

if [[ "${NODE_ENV:-}" == production || "${WNSP_PUBLISH_BUILD:-}" == 1 ]]; then
  echo "Full database tests are forbidden in production or publishing." >&2
  exit 1
fi

# Apply the same narrow environment to PostgreSQL and tests. A test database
# must not inherit provider credentials through its server process either.
host_environment=()
for key in PATH HOME TMPDIR LANG LC_ALL XDG_CACHE_HOME NIX_PATH NIX_CONFIG \
  SSL_CERT_FILE NIX_SSL_CERT_FILE PLAYWRIGHT_BROWSERS_PATH \
  WNSP_TEST_REPORT_DIR; do
  if [[ -v "$key" ]]; then host_environment+=("$key=${!key}"); fi
done
# Set by scripts/test-no-skips.sh: the optional-test switches and the browser
# host libraries. None of these is a credential.
if [[ -v WNSP_TEST_REPORT_DIR ]]; then
  for key in $(compgen -e); do
    case "$key" in
      WNSP_*_TEST|WLS_BUILD_BROWSER|WLS_APPROVAL_HOSTILE_PROBES|WNSP_TEST_BROWSER_LIBRARY_PATH|\
      WLS_WEBKIT_LIBRARY_PATH|LIBGL_*|EGL_PLATFORM|__EGL_VENDOR_LIBRARY_FILENAMES|GIO_EXTRA_MODULES|\
      GST_PLUGIN_*|PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS)
        host_environment+=("$key=${!key}") ;;
    esac
  done
fi
# Writes a machine-readable result for each run when a report folder is given.
report() {
  if [[ -v WNSP_TEST_REPORT_DIR ]]; then
    printf '%s\n' --reporter=default --reporter=json "--outputFile.json=$WNSP_TEST_REPORT_DIR/$1-$$.json"
  fi
}
host_command() { env -i "${host_environment[@]}" "$@"; }

# Only the unfiltered full run is split. Keep direct CLI arguments (including
# project and file filters) behaving as before. These required projects run
# in fresh processes before the main suite accumulates test or database load.
run_without_database() {
  host_command NODE_ENV=test WNSP_PUBLISH_BUILD=1 \
    DATABASE_URL="postgresql://source_audit:source_audit@127.0.0.1:1/forbidden" \
    node_modules/.bin/node node_modules/vitest/vitest.mjs run --project "$1" $(report "$1")
}
remaining_projects=()
if [[ "$#" -eq 0 ]]; then
  echo "Running required source audits before database and general test suites"
  run_without_database source-audits
  echo "Running required deadline-sensitive subprocess checks"
  run_without_database process-controls
  # Multiple negated Vitest project filters are ORed, not intersected.
  remaining_projects=(--project server --project client --project database)
fi

directory=$(mktemp -d /tmp/wnsp-test-all.XXXXXX)
attempted_start=0
cleanup() {
  result=$?
  trap - EXIT
  if [[ "$attempted_start" == 1 ]]; then
    if ! host_command pg_ctl -D "$directory/data" -m immediate -w stop; then
      status=0
      host_command pg_ctl -D "$directory/data" status >/dev/null 2>&1 || status=$?
      if [[ "$status" != 3 ]]; then
        echo "Cannot confirm test PostgreSQL stopped; retaining $directory" >&2
        exit 1
      fi
    fi
  fi
  rm -rf -- "$directory"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

host_command initdb -D "$directory/data" -A trust --no-locale --encoding=UTF8 -U fixture
attempted_start=1
host_command pg_ctl -D "$directory/data" -l "$directory/postgres.log" \
  -o "-k $directory -h '' -p 55432 -F" -w start

# run_tests <report name> <environment assignment> [vitest arguments...]
run_tests() {
  local name="$1" extra="$2"; shift 2
  env -i "${host_environment[@]}" NODE_ENV=test "$extra" \
    DATABASE_URL="postgresql://fixture@localhost/postgres?host=$directory&port=55432" \
    PGHOST="$directory" PGPORT=55432 PGUSER=fixture PGDATABASE=postgres \
    node_modules/.bin/node node_modules/vitest/vitest.mjs run "$@" $(report "$name")
}

# The no-skip audit's full run: everything else first, then the browser test
# files one at a time so they do not compete with each other or the rest.
if [[ "$#" -eq 0 && -v WNSP_TEST_REPORT_DIR ]]; then
  status=0
  run_tests main WNSP_BROWSER_FILES_SEPARATE=1 "${remaining_projects[@]}" || status=1
  run_tests browser WNSP_BROWSER_FILES_SEPARATE=0 --project server --no-file-parallelism .browser.test || status=1
  exit "$status"
fi
run_tests main WNSP_BROWSER_FILES_SEPARATE=0 "${remaining_projects[@]}" "$@"
