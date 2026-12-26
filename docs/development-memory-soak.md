# Opt-in CE–SE development memory soak

This is an isolated Vite/Chromium regression, not a production load test.
It never imports the API server or storage, starts financial workers, uses
provider APIs, changes private-path denies, or raises the live heap cap.
Every disposable Vite child retains the existing 1 GiB heap ceiling.

## Run

After installing the locked dependencies and native Chromium:

```
npm run test:development-source-cache
npm run test:development-memory-soak:smoke
npm run test:development-memory-soak
# Optional whole-minute duration: minimum 120, maximum 360
npm run test:development-memory-soak -- --duration-minutes=120
```

The normal short regression is unchanged in scope. The soak entry point in
`probe-development-memory.ts` delegates to the single native source-cache
harness rather than duplicating it. Its existing `--workspace-bursts-only`
mode remains the independent exhaustive watcher-operation control.

The soak first runs the original growth-sensitive unbounded CSS control.
Then one fixed child stays alive for the requested duration (180 minutes
by default), with four unique CSS request URLs per minute, real editor-source
and stylesheet HMR, a browser reload and disposable tool create/rewrite/rename/
delete bursts each minute. Native filesystem events prove tool changes occurred;
Vite must ignore them. The browser observes source and stylesheet updates
before reloading. A separate fixed-cache child deliberately retains one MiB
of synthetic numeric arrays per burst for 20 bursts to prove slow-leak
sensitivity. A passing run must detect this leak, not call it a plateau.

Post-GC samples include elapsed time, heap, RSS, module count, transform bytes,
watcher counts and bounded event counters. After ignoring the first third of
samples, the report gives least-squares slopes per hour and the delta between
the first and last quarters of the remaining samples. Heap growth above
16 MiB/hour with a delta above 4 MiB, RSS above 96 MiB/hour with a delta above
64 MiB, or module growth above two fails the plateau test. The original
32 MiB heap / 128 MiB RSS / two-module growth limits also apply to the fixed
child's full sample history.

The smoke profile compresses the same native controls to 20 one-second ticks;
it proves harness behavior, **not** multi-hour memory stability.

## Scheduling and evidence

`.github/workflows/development-memory-soak.yml` allows manual dispatch.
Weekly scheduled runs are disabled unless the repository variable
`ENABLE_DEVELOPMENT_MEMORY_SOAK` is explicitly set to `true`. No credentials
or production environment are forwarded to the runner's children.

Reports live under `generated-artifacts/development-source-cache/soak/`.
Each JSON report is capped at 256 KiB; at most 360 measured ticks are allowed.
Only numeric/categorical evidence is saved: no source, credentials, cookies,
network bodies or heap snapshots. Disposable sources and optimizer caches are
removed on child exit (including supervised failure cleanup); the process supervisor enforces an overall
deadline, watches owned descendants across process groups, and fails if
emergency termination is required. Do not run another copy in the same checkout
while a soak is writing its reports; a checkout-local lock rejects overlapping
runs without overwriting active evidence.

A completed scheduled run is required before claiming a multi-hour plateau.
CI uploads only the small JSON files, retaining them for seven days.
