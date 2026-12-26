# Pre-PR disclosure export gate

Run this **before** opening a release PR, after assembling its final Git tree.
Do not substitute a green workspace test for verification of the exported tree.

## Local Git objects

```
npm run check:disclosure-export -- --tree <proposed-tree-or-commit>
node scripts/check-export-imports.mjs --tree <proposed-tree-or-commit> --base-tree <remote-base-tree-or-commit> --file scripts/exported.test.ts --file scripts/exported-check.mjs
```

The explicit argument is mandatory. It resolves once to an immutable tree and
reads both `PRIOR_ART.md` and `server/prior-art-campaign.ts` from Git objects,
not the working directory. A mismatch exits 1. Run focused regressions with:

```
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/check-disclosure-export.test.ts scripts/check-export-imports.test.ts scripts/export-file-resolution.test.ts server/prior-art-campaign.test.ts
```

## GitHub integration exporters

Use the connected GitHub integration's authenticated JSON request adapter with
`beforeDisclosurePR(treeSha, request, continuation, { baseTree, paths })` from
`scripts/check-disclosure-export.mjs`. Adapter paths are relative to
`/repos/nexusosdaily-code/NexusOS/`; reject all non-2xx responses.

`baseTree` must be the immutable SHA of the remote base tree used to assemble the
export, not the newer workspace tree. `paths` is a mandatory nonempty list of the
selected exported JS/TS files (including tests, helpers and reexports). Run this
gate before **creating or updating** a release PR. Repeat it after any edits to
the proposed tree or source selection. The continuation receives both disclosure
evidence and `evidence.imports` with the base/proposed tree identities, selected
paths, newly checked package imports and readback blob hashes.

The import check parses source as data and compares literal import specifiers
against the same selected files in the base tree; an absent base file is new.
It covers imports, reexports, type imports, import-equals, literal dynamic imports,
`require` and `require.resolve`. New computed imports fail closed for explicit
review; unchanged imports are not a general audit of historical dependencies.
Real Node built-ins and relative imports do not require package declarations.
Repository aliases come only from the proposed root `tsconfig.json` paths with
repository-local targets; inherited configs and other URL/import-map specifiers
are unsupported and fail closed. Aliases and relative imports are classified, not
resolved or executed by default; this is not a transitive dependency audit.

### Package-declaration rules

New bare imports (including scoped subpaths reduced to `@scope/package`) must
appear in proposed `package.json` dependencies or devDependencies, the matching
root section/spec in proposed npm v2/v3 `package-lock.json`, and a versioned root
`node_modules/<package>` lock entry. Dev-only test packages are allowed because
the required CI build installs development dependencies. Peer-only, optional-only
and transitive-only packages do not satisfy this check.

For each newly imported package, the resolved lock-entry version must be valid
semver and satisfy every declared dependencies/devDependencies range. Ordinary
semver syntax is supported: exact versions, caret/tilde, partials, wildcards,
comparators, hyphen ranges and unions. Standard prerelease exclusion applies
unless a comparator explicitly includes that major/minor/patch prerelease tuple;
build metadata does not affect compatibility.

npm aliases, workspace/file/link and git references are unsupported and fail
closed for explicit review, even if their lock entry has a semver version.
Linked lock entries, empty/invalid ranges, tags (such as `latest`), URLs and
other unsupported declarations also fail closed. Raw declaration/version values
are not printed because references can embed credentials. This is an offline
compatibility check, not npm resolution, source authentication, an installability
guarantee, or verification of registry contents, integrity or package subpath
exports unless the separate opt-in check below is requested. The checker uses
a directly declared semver library; it never looks up the imported package in
local `node_modules`.

### Optional direct local-file inclusion check

Add `--resolve-files` to the import CLI command, or pass
`{ baseTree, paths, resolveFiles: true }` to `beforeDisclosurePR` /
`checkGitHubExportImports`. For local API callers, pass `{ resolveFiles: true }`
as the fifth argument to `checkLocalExportImports(tree, base, paths, cwd, options)`.
The existing package-declaration check remains enabled and unchanged.

This opt-in checks **all literal relative and declared alias imports in the
selected files**, including unchanged specifiers: a target may have been removed
or an alias remapped without changing the import. Selection is explicit and
nonrecursive; this does not audit imports inside the targets or other files.
New computed imports still fail the package gate; unchanged computed imports
remain outside static resolution.

Resolution uses only the proposed immutable Git tree (case-sensitive), never
workspace files, the index, installed packages, or inherited configuration:

- Supported extensions, in priority order: `.ts`, `.tsx`, `.mts`, `.cts`, `.js`,
  `.jsx`, `.mjs`, `.cjs`, `.json`. An explicit extension checks that exact path
  only; there is no `.js` → `.ts` substitution.
- Extensionless paths try those suffixes first, then `index` with those suffixes
  in the same order. Extensionless regular files, directory `package.json`
  entrypoints, unknown extensions, and query/fragment suffixes are unsupported.
  A final path segment containing a dot is treated as an explicit extension.
- Paths must stay inside the repository and outside `node_modules`; backslashes,
  control characters, absolute paths, and alias captures containing `.` or `..`
  segments are rejected. Parent-relative imports within the repository work.
- Root proposed `tsconfig.json` supplies `baseUrl` and `paths` only. Exact alias
  matches win, otherwise the longest prefix before `*` wins (configuration order
  breaks ties). Its target array is tried in order. At most one wildcard per
  pattern/target is supported; targets with wildcards require a wildcard key.
  Broader aliases are not fallback candidates for a more specific missing alias.
- Targets must be regular Git blobs (`100644` or `100755`); symlinks and
  submodules cannot satisfy the check. Node built-ins and external package
  imports remain the dependency gate's responsibility.

Successful evidence adds `resolvedFiles` entries containing the selected source,
literal specifier, and included target path, bound to the returned tree SHA.
Remote checks reuse the complete SHA-pinned tree listing; they do not fetch
target blobs. Target content is not parsed or executed, and no application
modules, servers, databases, or package loaders are started. This is a narrowly
defined inclusion policy, **not** proof of runtime resolution or build success.
Missing/unsupported targets fail before the existing create/update continuation;
no new remote writes, dependency installs, or automatic fixes are introduced.

### Optional owner-approved package subpath check

The separate `scripts/check-export-subpaths.mjs` check runs only when the caller
supplies `subpathReview` to the import gate. The original declaration/range check
still runs first. No metadata is downloaded or inferred from installed modules.
The owner must review the metadata provenance and chosen conditions before
opting in; supplying `ownerApproved: true` records that declaration, **not**
authenticated owner identity or cryptographic proof of approval.

Supply a JSON object like this (metadata is illustrative, not a claim about a
real release):

```json
{
  "ownerApproved": true,
  "conditions": ["node", "import"],
  "packages": [
    {
      "name": "@example/package",
      "version": "1.0.0",
      "exports": {
        ".": {"import": "./index.js", "require": "./index.cjs"},
        "./public": "./public.js",
        "./private": null
      }
    }
  ]
}
```

Each newly checked bare import, including root imports, requires exactly named
package.json metadata whose version string equals the proposed root lock-entry
version. Include `exports` from that release; do not manufacture a passing map.
Duplicate package records, missing metadata and mismatched versions reject.
Unchanged imports and unselected files remain outside scope.

For the local CLI add `--subpath-review <review.json>` to the import-check command
above. The review file is the explicit external input; repository sources,
manifest and lockfile are still read only from the specified immutable trees.
The API equivalents are:

```js
await beforeDisclosurePR(treeSha, request, continuation, {
  baseTree, paths, subpathReview: ownerReviewedMetadata
});
await checkLocalExportImports(proposed, base, paths, cwd, {
  subpathReview: ownerReviewedMetadata
});
```

Both optional checks can be enabled together: add `--resolve-files` alongside
`--subpath-review`, or supply both `resolveFiles: true` and `subpathReview` in the
same API options object. Their separate scopes and evidence remain unchanged.

Exact root/subpath keys, plain `./` file targets, explicit null blocking, and
nested conditional objects are supported. Conditional keys are evaluated in
JSON insertion order; `default` is implicitly active. Inactive conditions are
skipped, a matching branch with no nested match can fall through, and null
blocks without fallback. The nonempty, unique condition list is the complete
caller-selected profile, not inferred from syntax, extension, tsconfig, platform
or Node version. `import` and `require` cannot both be active. For mixed import,
require and type-consumer environments, run the check separately for every
owner-required profile, and retain all results; one profile does not prove the
others. `types` and custom condition names must be explicitly supplied.

Unsupported cases fail with an explicit diagnostic rather than a pass:
wildcard/folder matching when no exact key exists, fallback arrays on a selected
branch, mixed subpath/condition maps, numeric conditional keys, excessive nesting,
non-plain targets, encoded/traversing subpaths, and packages without `exports`.
An exact key takes precedence over wildcard entries. Inactive branches and
unimported metadata are not a general package-map audit. Legacy `main`, `types`,
extension/directory probing, `typesVersions`, npm aliases, package self/imports
maps, transitive dependencies and bundler-specific resolution are not resolved.

Successful evidence includes conditions, selected target strings and a SHA-256
digest of the supplied review JSON object's serialization. This digest identifies
the input for handoff comparison; it does not authenticate its registry source,
verify a tarball/integrity, prove target files exist or establish complete npm
resolution/installability. Keep the supplied review input with the handoff and
rerun after changing it, the conditions, selection or proposed tree. The
disclosure gate remains mandatory for the PR continuation. This check grants no
merge, download, install or deployment authority; merging stays owner-controlled.

## Evidence and owner-controlled PR handoff

The local CLI reads repository inputs from immutable Git objects too; a repaired
workspace manifest or an existing local `node_modules` cannot make it pass.
Never copy the whole workspace manifest/lockfile to repair a focused export.
Selectively propose the needed declarations and corresponding lockfile entries
for owner review. No dependency installation, credential access, branch
protection writes, unrelated remote edits or automatic merging are performed.

The gate reads the exact final tree by SHA, rejects truncated tree listings,
requires regular file blobs, reads each blob by SHA and checks its Git hash and
byte length. It parses the catalogue as data with TypeScript, never imports
application code, sends campaigns, starts the server or connects to a database.
It checks ordered, unique, contiguous full claims, index numbers and anchors,
catalogue coverage and index titles, plus disclosure metadata and nonempty bodies.
Route, basis and other metadata paragraphs (including indented or wrapped
metadata), comments and section markers cannot stand in for a disclosure body.
Original full-claim titles sometimes differ from index summaries; those historical
titles are intentionally not rewritten or required to equal summaries.

Only in the successful continuation:

1. Create a commit whose tree equals `evidence.tree`, parented to the selected
   remote base commit, and a new review branch (never update main).
2. Read back the commit and new branch; require their tree/head to equal the
   validated tree/created commit immediately before creating the PR.
3. Open the PR and record its head, checked tree and blob hashes in the handoff.
   If the branch changes, revalidate. A pre-PR check is not a permanent guarantee
   for later branch updates; keep all existing required CI checks.

Fail closed on API errors or missing sources. Never weaken branch protection or
administrator override, merge, deploy or send announcements as part of this gate.
This is structural export consistency, not proof of scientific validity, nor a
byte-for-byte guarantee against arbitrary edits within otherwise complete prose.
