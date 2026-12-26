#!/bin/bash
set -euo pipefail

if [ "${NODE_ENV:-development}" = "production" ]; then
  echo "Post-merge setup is development-only" >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm run typecheck:libs

if [ -f requirements.txt ]; then
  pip install -r requirements.txt --quiet
fi

pnpm exec tsx scripts/bootstrap-community-election-dev.ts
pnpm exec tsx scripts/apply-community-election-dev-guards.ts
pnpm exec tsx scripts/apply-wallet-wave-dev.ts
pnpm exec tsx scripts/bootstrap-private-trust-dev.ts
pnpm exec tsx scripts/bootstrap-founder-wallet-hold-dev.ts
pnpm exec tsx scripts/bootstrap-wls-build-dev.ts
pnpm exec tsx scripts/bootstrap-manual-social-dev.ts
pnpm exec tsx scripts/bootstrap-external-funding-dev.ts
pnpm exec tsx scripts/apply-wave-vault-dev.ts
pnpm exec tsx scripts/bootstrap-coordinator-jobs-dev.ts

# Do not run a blanket db:push against this legacy database automatically.
# Rename/uniqueness prompts can ask to truncate populated wallet tables, and
# some resolver failures even exit zero. Future schema changes must add their
# reviewed, idempotent development migration here and update shared/schema.ts.
echo "Scoped development migrations complete; full database reconciliation requires explicit review"
