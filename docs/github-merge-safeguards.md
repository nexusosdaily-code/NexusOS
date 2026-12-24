# GitHub merge safeguards

Verified on 2026-10-28 against `nexusosdaily-code/NexusOS`.

## Required checks on `main`

Both published job names from `.github/workflows/p2p-wave-vault.yml` are
required by classic branch protection:

- `Types and isolated release build`
- `Disposable PostgreSQL and native browser safeguards`

Both are bound to the GitHub Actions app (ID `15368`), rather than accepting
the same context name from an arbitrary status publisher. Strict status
checks require the PR branch to be up to date with `main`.

Contributor changes require a pull request, with no additional approval
quota or code-owner review requirement introduced. Force pushes and branch
deletion are disabled. Administrator enforcement is deliberately off:
the repository owner retains administrative override and control of these
settings. This is not a claim that administrators cannot bypass safeguards.

## Inspection and verification

Before making changes, read-only API inspection confirmed:

- The connected credential included `workflow` in its actual OAuth scopes,
  and the authenticated account had repository administration permission.
  No alternate credential or authorization workaround was used.
- `main` had no classic branch protection, repository/inherited rulesets,
  or effective branch rules to preserve.
- The workflow was active and had executed on PR #22. Its check suite
  published exactly the two names above under the GitHub Actions app.

The protection settings were read back after saving. PR #22 changed from
`unstable` to `blocked` while remaining open and unmerged.

Evidence:
[workflow run](https://github.com/nexusosdaily-code/NexusOS/actions/runs/40664276663)
and [PR #22](https://github.com/nexusosdaily-code/NexusOS/pull/22).
That run passed the database/browser safeguards but failed the
`Run npm run build` step in the build job. Requiring the checks does not fix
that failure or establish that the build passed.

At inspection time the workflow file was present on the PR branch, not on
`main`. No workflow upload, dispatch, rerun, PR merge, or deployment was
performed as part of configuring protection.

## Maintaining the requirement

Run the read-only live drift check from an authenticated GitHub CLI session:

```sh
npm run check:github-merge-safeguards
# Optional inspection target:
npm run check:github-merge-safeguards -- --repo nexusosdaily-code/NexusOS --branch main
```

This reads the **local checkout's** workflow job names and makes one GET to
GitHub's classic branch-protection API. Comparing the proposed checkout with
live protection intentionally catches a rename before merge; it does not assume
that the workflow has already landed on `main`. The required contexts must
exactly match these jobs and each must be bound to GitHub Actions app `15368`.
It also checks strict status enforcement and that administrator override is
still enabled. It never writes protection settings, merges PRs, dispatches jobs
or connects to a database. Additional required checks from other workflows need
an explicit policy update rather than silently ignoring unknown contexts.

The CLI credential must have repository **Administration: read** access (or
equivalent classic-token repository access). Ordinary PR `GITHUB_TOKEN`
credentials, especially on forks, may not be allowed to read protection.
Do not grant write access, expose an administrator credential to PR code, or
switch to `pull_request_target` to run this utility. Run it from a trusted
maintainer session; it is deliberately not a new required PR job.

A mismatch, missing protection, HTTP 401/403/404, other API/network failure,
missing GitHub CLI, or invalid response exits nonzero. An unavailable protection
is **NOT VERIFIED**, never a pass. A 404 may mean absent protection or hidden
access; resolve that ambiguity with the repository owner. No settings are
automatically repaired. Matrix, dynamic and reusable-workflow job names fail
closed until their actual published names can be resolved explicitly.

Offline regression tests (also included in the regular server test suite):

```sh
npm run test:github-merge-safeguards
```

These use independent protection fixtures and mocked API responses, require no
GitHub credentials or database, and cover matching names, renames, removed
requirements, incorrect/unbound app IDs, administrator override and permission
failures. Offline passes alone do not prove live protection is accessible.

### Build failure diagnosis

The build log from the run above failed in
`server/prior-art-campaign.test.ts`, before client/server bundling. GitHub's
`PRIOR_ART.md` stopped at claim 35, but the announcement catalogue already
contained claims 1–39. The existing exact-title/order assertion correctly
rejected the incomplete register (35 entries versus 39); this was not a
TypeScript, dependency installation or database/browser fixture failure.

The focused repair restores the workspace's existing index rows and full
disclosures for claims 36–39 verbatim, without rewriting claims 1–35 or
introducing new scientific assertions. The unrelated third-party observation
appendix is excluded from the GitHub patch. An additional regression test
checks full-claim/index coverage, ordering, uniqueness and matching anchors.
The original catalogue equality test and all release gates remain enabled.
Restoring historical disclosures does not certify their scientific claims or
authorize campaign sends; the promotion hold remains unchanged.

Because the workflow is still on the open safeguards branch, the repair PR
targets that branch first. The owner must review and merge that repair there,
then require a fresh successful run on the updated original PR before merging
to `main`. A successful stacked-PR run alone is not evidence that the original
PR's unchanged head has passed. No automatic merge or deployment is part of
this repair.

### Verified repair evidence

The repair is [PR #23](https://github.com/nexusosdaily-code/NexusOS/pull/23),
targeting PR #22's branch. Its verified head is
`4fb2264c36752cadc5ab3eef6bdf9c38c66c679b`.
The workspace already contained disclosures 36–39 before this repair, so
their restoration does **not** appear in the workspace's local source diff.
The actual GitHub PR has **three** changed files, not just the two locally
modified files:

| GitHub PR file | Added | Removed |
|---|---:|---:|
| `PRIOR_ART.md` | 44 | 0 |
| `server/prior-art-campaign.test.ts` | 11 | 0 |
| `docs/github-merge-safeguards.md` | 82 | 0 |

The restored register was read back from that exact GitHub head. Its Git blob
SHA is `8b6bfaa2b06120396dff4dfd1181c58465c475dc`; it contains 39 index rows
and 39 full claim headings. The 44 added lines are the four missing index rows
and full disclosures 36–39, copied verbatim from the workspace, with the
unrelated observation appendix excluded. See the
[actual repair diff](https://github.com/nexusosdaily-code/NexusOS/pull/23/files).

Both required jobs completed successfully on that head in
[run 40666689883](https://github.com/nexusosdaily-code/NexusOS/actions/runs/40666689883):

- Types and isolated release build: typecheck, 4,595 tests passed, 24 existing
  opt-in skips, both bundles and all release artifact guards passed.
- Disposable PostgreSQL and native browser safeguards: 226 P2P, 23 Wave Vault
  and 21 live-video tests passed, with no safeguard skips.
- Both check runs were published by the required GitHub Actions app, ID 15368.

Local verification separately passed typechecking and the full isolated build
(4,596 passed, 24 opt-in skips), plus 14 focused regression/hold/workflow tests.
The protection settings were read back and compared structurally with the
pre-repair snapshot: unchanged, including the owner override. `main` remained
at `55e26b077b23b4b25d6822329f267ddaa29e620a`.

These are results for the repair PR, **not** a claim that the original,
unchanged PR #22 head has passed. PR #22 remains open and unmerged at
`68597fb1494028b6dca343fe8581d25e0335a010`. Applying the reviewed repair there
and getting fresh checks is an owner-controlled integration step; doing so
automatically would violate the no-merge instruction. Verification comments
were posted on both PRs without altering either source branch after its run.

Before renaming either job, inspect GitHub's published check runs and update
the required contexts in coordination with the workflow change. A stale
required name can leave PRs waiting indefinitely. Do not remove a requirement
merely to get a failing PR merged.

Use GitHub repository Settings → Branches to inspect or change the protection
for `main`. Preserve owner control unless the founder approves a change.
