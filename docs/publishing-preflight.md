# Website publishing preflight

The full `npm run build` remains the workspace and CI release check. It runs all
database-free server, client and process-control suites and builds and checks the
production artifacts.

Replit Publishing uses `npm run build:publish`. It builds and checks the same
production artifacts, but defers three long developer-tool fixture suites:
the offline package CLI isolation tests, streaming benchmark report lifecycle
tests, and library-generator fixture tests. It still checks that the actual
library and dependency guide are current, runs the application and financial
regression suites, and enforces the bundle, preload and startup safeguards.

Before publishing a new revision, run `npm run build` on that revision, or
verify both `npm run build:publish` and `npm run test:publish-preflight`. The
hosted build does not run or verify the separate workspace preflight. A failure
in either check blocks release; do not retry by removing tests.

These commands do not start the application. Test database connections point
at an unused local port. This build split does not change the production run
command, database schema, wallet logic, or database copy setting.
