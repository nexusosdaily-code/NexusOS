# Pull-request safeguards

`.github/workflows/p2p-wave-vault.yml` runs on pull requests and manual dispatch,
with read-only repository permissions, no persisted checkout credential and no
application/provider secrets. Superseded runs are cancelled. The build job is
limited to 30 minutes; the fixture job to 20 minutes.

## Package installs (24 December 2026)

The project is a pnpm workspace. Both jobs now install with
`corepack enable && pnpm install --frozen-lockfile`. References below to
`npm ci` and the lockfile translation step describe the earlier setup.

## Security regression coverage

The required **Types and isolated release build** job runs the synthetic
physics-output privacy regression with isolated Python and a fatal 30-second
timeout. It inspects source with the standard-library AST parser; it does not
import or execute the physics demonstration.

The same job's existing build runs the database-free server Vitest project,
including minimatch resource limits, disclosure-export integrity, founder
session isolation and glob-discovery regressions. A security CI regression
checks actual Vitest file discovery for all four suites, verifies that the
build still invokes that project, and protects the Python step from being
removed or made optional. The full JavaScript suite is not run twice.

These checks use synthetic fixtures, not real wallet credentials or live
participant data. They do not replace physical-device calling tests or
complete the separate private-data security review.

## Updating action pins

Action code runs before or outside `npm ci`, so the npm lockfile does not protect
it. Every `uses:` reference is a full, immutable upstream commit SHA; the adjacent
version comment is for readability, not resolution. Keep updates intentional:

1. Choose a stable release from the official `actions/checkout`,
   `actions/setup-node` or `actions/upload-artifact` repository, not a fork,
   marketplace snippet or moving major tag. Read its release notes and compare
   changes from the currently pinned commit, including `action.yml`, bundled
   code, runtime requirements and permission changes.
2. Independently resolve its exact release tag through Git and the GitHub API.
   For example (substitute the repository and version being considered):

   ```sh
   git ls-remote https://github.com/actions/checkout.git \
     refs/tags/v4.4.0 'refs/tags/v4.4.0^{}'
   curl --fail --silent --show-error \
     https://api.github.com/repos/actions/checkout/commits/v4.4.0
   curl --fail --silent --show-error \
     https://api.github.com/repos/actions/checkout/releases/tags/v4.4.0
   ```

   Require the API's full commit `sha` to match Git's commit (use the peeled
   `^{}` entry for annotated tags), a published non-draft/non-prerelease release
   in the official repository, and a valid verified commit signature
   (`commit.verification.verified: true`, `reason: valid`). Stop and investigate
   mismatches or unverified provenance; do not copy a SHA from an update bot alone.
3. Update every occurrence of that action's SHA and version comment together in
   a reviewable PR. Include the upstream release/commit links and verification
   evidence. Preserve `contents: read`, `persist-credentials: false`, PR-only or
   manual execution, the forbidden database URL, and the absence of secrets,
   write permissions, publication, payment release and OIDC.
4. Run the workflow regression tests:
   `node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/github-safeguards.test.ts`.
   Require the hosted build and safeguard jobs to pass before merging. Local
   checks cannot execute GitHub-hosted actions.

The initial pins were checked through official Git tag resolution and GitHub's
commit/release APIs. All three commits had valid verified signatures and
published stable releases:

| Official release | Immutable commit |
| --- | --- |
| [checkout v4.4.0](https://github.com/actions/checkout/releases/tag/v4.4.0) | [`11d5960a326750d5838078e36cf38b85af677262`](https://github.com/actions/checkout/commit/11d5960a326750d5838078e36cf38b85af677262) |
| [setup-node v4.4.0](https://github.com/actions/setup-node/releases/tag/v4.4.0) | [`49933ea5288caeca8642d1e84afbd3f7d6820020`](https://github.com/actions/setup-node/commit/49933ea5288caeca8642d1e84afbd3f7d6820020) |
| [upload-artifact v4.6.2](https://github.com/actions/upload-artifact/releases/tag/v4.6.2) | [`ea165f8d65b6e75b540449e92b4886f43607fa02`](https://github.com/actions/upload-artifact/commit/ea165f8d65b6e75b540449e92b4886f43607fa02) |

## Coverage and isolation

- Before `npm ci`, `scripts/prepare-public-ci-lock.mjs` translates only the known
  Replit proxy URL prefixes to `https://registry.npmjs.org/` in the runner's copy
  of the lockfile. Every package version, integrity hash and dependency edge is
  preserved; unknown registries fail explicitly. Nothing is written back to the
  repository. This avoids runner-inaccessible `.local`/`.internal` downloads.
  `npm ci` then installs those exact locked packages using Node 22.23.4.
- `npm run check:types` checks TypeScript once.
- `npm run build` already runs database-free server/client tests with two
  workers, then builds both bundles and checks the bundle budget, Wave Vault
  production navigation, critical preloads and startup artifact. CI does not
  duplicate this with `test:all`, `test:client` or a second release build.
- The dedicated P2P and Wave Vault configs run serially, outside the build.
  PostgreSQL 16 supplies `initdb` and `pg_ctl` on PATH. Each fixture creates and
  removes its own Unix-socket-only temporary cluster as the unprivileged runner;
  no database service URL is supplied.
- Playwright's locked version installs Chromium, Firefox, WebKit and Linux
  libraries. `WNSP_TEST_CHROMIUM_PATH` selects its Chromium for the test fixtures;
  local runs keep their existing `/repl/tools/bin/chromium` default.
- The opt-in live-video suite runs separately using its temporary loopback
  server, synthetic media and independent browsers. It never starts the app.

All jobs set `WNSP_PUBLISH_BUILD=1` and an unreachable loopback `DATABASE_URL`.
The build also enforces these at its test subprocess boundary. App Storage is
replaced by the existing memory fixture; wallets, providers and identities are
synthetic/mocked. Do not add repository/environment secrets, publishing,
`db:push`, real accounts, funded wallets or payment-release commands.

The fixture job prints verbose test statuses, saves JSON reports for seven days
and writes separate passed/failed/skipped totals to the Actions summary even
after failures. Missing reports fail the summary rather than imply success.
The complete dependency-worker step additionally writes
`generated-artifacts/ci/dependency-workers.json`, retained for seven days in
`isolated-safeguard-results` even on failure. Its separate hosted summary shows
the actual checked-out Git head (the tested merge commit on pull requests),
ordered requested engines, validated API/case/execution counts, failed or
not-reached engines, browser closure, fixture-host closure and process exit.
Progress counts cover fully validated APIs only; an interrupted API is not
counted. Completed API checks alone do not pass an engine: subsequent isolation,
fault and teardown assertions must also finish. Missing/malformed reports,
unfinished exits, head mismatches and partial matrices fail the summary.
Console PASS strings are not evidence. No harness control or deadline is relaxed.
Unavailable optional engines remain explicit skips, not passing coverage;
browser installation failures fail the job. See
[live-video limits](live-video-browser-verification.md): Linux fixture success
does not establish physical Safari/iOS/Android compatibility or TURN reachability.

## GitHub activation

The connected GitHub credential was checked read-only through `GET /user`.
Initially it lacked the `workflow` OAuth scope, so no upload was attempted.
After the maintainer reconnected GitHub, the same read-only check confirmed
`workflow` alongside repository access. Re-check workflow-file permissions
before future syncs; ordinary source write permission is not sufficient.
Changes go to a review branch and pull request, never directly to `main`.
The maintainer controls merging and required-check settings.

Local verification includes a clean `npm ci --registry=https://registry.npmjs.org`
in a separate ignored directory using the translated lockfile (802 packages
installed), plus regression checks that conversion preserves every other
package field. This is not a substitute for a hosted GitHub Actions run.
