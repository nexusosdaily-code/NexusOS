#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d /tmp/nexus-python-tests-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
python_bin=$(command -v python)
python_version=$("$python_bin" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')
timeout 300s env -i \
  PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 \
  PYTHONPATH="$PWD/.pythonlibs/lib/python$python_version/site-packages:$PWD" \
  PYTHONDONTWRITEBYTECODE=1 NUMBA_CACHE_DIR="$scratch/numba" \
  DATABASE_URL="sqlite:///$scratch/unused-app.sqlite" \
  LEGACY_DATABASE_URL="sqlite:///$scratch/legacy.sqlite" \
  "$python_bin" -m pytest tests -q -p no:cacheprovider "$@"
