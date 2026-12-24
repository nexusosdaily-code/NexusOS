# Isolated development memory and watcher probe

Run with the pinned Node:

```sh
node_modules/.bin/node --import tsx scripts/probe-development-memory.ts
```

Optional numeric arguments remain navigation count, idle seconds and final
stable idle seconds. For a short smoke run of both the original page-loading
comparison and the new watcher controls, use `4 0 0`. To run only the watcher
controls:

```sh
node_modules/.bin/node --import tsx scripts/probe-development-memory.ts --workspace-bursts-only
```

## Workspace-change checks

The watcher checks use real Vite, its native watcher and Chromium with a
disposable **miniature** workspace, not the full application. They read the
literal ignore policy from `artifacts/api-server/server/vite.ts` without
importing that server or its storage. A policy shape or coverage change fails
explicitly instead of testing a stale copy.

Each fresh child runs five bursts, each rewriting a synthetic `tool.ts` and
`tsconfig.json` three times in all seven tool/evidence trees. That is 210 file
writes per child. Files live only in an owned temporary workspace beneath
`.cache/development-memory`; no real installation, tracked application source,
root tsconfig or real evidence directory is edited. Fixtures are removed when
the child closes. Reports and the Vite-only page comparison caches live beneath
ignored `generated-artifacts/development-memory`.

An independent recursive native filesystem observer must see every tree change
in every burst. With the preview ignore policy enabled, assertions require:

- No new Vite watcher events, server HMR messages, browser HMR messages, document
  requests, completed page reloads or module transforms during the bursts.
- No retained module-count growth.
- Post-GC heap growth of at most 32 MiB and RSS growth of at most 96 MiB relative
  to the warmed baseline; absolute ceilings are 256 MiB heap and 512 MiB RSS.
- A real source-module edit must visibly update the browser by native HMR before
  **and** after the bursts. Missing responses and JavaScript exceptions fail.

The unignored negative control must receive repeated tsconfig-triggered
full-reload messages in the browser, complete at least one reload per burst and
retransform modules. Vite still applies its built-in ignores, including `.git`;
the control does not claim otherwise. This makes a disconnected browser or
nonfunctional watcher unable to pass as successful filtering.

The JSON reports include elapsed time, independent native and Vite watcher
event counts, transform counts, server and browser HMR message counts, document
request/navigation/reload counts, retained modules, watched directories and
process memory. They contain no page contents or heap snapshots.

## Scope and safety

Child environments and browser environments use narrow, credential-free
allowlists. The new fixture has no API, database or external application calls;
browser requests are restricted to its loopback origin. No production or
receipt data is involved. The original comparison also never imports the API
server and continues to load actual public application pages with API calls
rejected locally.

The limits above apply to the miniature watcher fixture, not a production
memory budget or a long-duration leak guarantee. The original quiet/page-load
comparison retains its separate actual-app module-retention assertions.
