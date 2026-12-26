# Reconciliation interleaving regression

Run `npm run test:browser-transaction-reconciliation-races`.
This is additional to `npm run test:browser-transaction-reconciliation`.

The isolated production-built React component and reconciliation engine run in
native Chromium. Each scenario selects real browser File objects via the file
input, executes native `arrayBuffer()`, and holds returned completions (one, or two in the overlap scenarios). Export
does not read a file, so its gate instead holds a native WebCrypto digest result.
A third, later gate lets the named selected-file read return (so the handler
passes its post-read guard) and then holds the next native WebCrypto digest
inside the unchanged engine's verification. No gate substitutes evidence,
hashes, reports, resolutions or downloads; single-gate scenarios assert the
boundary they held.

The sequence is explicit: reach the old operation's gate, change the choice,
finish any newer operation, release the old completion, and await the old
handler's `finally`. A test-build-only transform adds settlement notifications
around the four real handlers; it does not alter the normal component or its
engine. Two animation frames after settlement allow queued React rendering to
commit; no arbitrary sleep decides whether the old operation finished.

Covered interleavings:

- Check: newer selected bundle wins; unmount/remount; stale UTF-8 read error.
- After read (check, prepare, append): the same replacements of selected
  evidence, support file, correction reference, reason or original bundle,
  and unmount/remount, made while later engine verification is held. No stale
  report, resolution, notice, object URL or download may appear.
- Prepare: changed original or observed public receipt; unmount/remount.
- Append: changed support, correction reference, reason or original bundle;
  unmount/remount. Export and independently replay the surviving case to catch
  invisible stale resolutions. Verify a new append still works exactly once.
- Export: changed original bundle or correction reference; unmount/remount.
  Require no old object URL, download or notice; a new native download succeeds.
- Overlap (check, prepare, append, export): two native completions are held at
  once. The older operation reaches its gate, evidence changes, the newer
  operation reaches its own gate, and only the older one is released. Until the
  newer completion is released, its busy label (Checking…, Appending…,
  Exporting…) stays and every action control stays disabled, with no stale
  error, notice, object URL or download. Releasing the newer completion then
  clears the busy state and produces only the newer result.

All scenarios are offline after loading the fixture, with no host-supplied
observation callback or application shell. Only the in-memory loopback bundle
server is allowed; API/external requests, sockets, browser storage writes,
IndexedDB and CacheStorage are refused and counted. No account, provider,
database, financial execution or server storage is used.

## Sensitivity checks

The same runner has test-build-only guard-removal controls:

```
npm run test:browser-transaction-reconciliation-races -- --mutation=check
npm run test:browser-transaction-reconciliation-races -- --mutation=prepare
npm run test:browser-transaction-reconciliation-races -- --mutation=resolve
npm run test:browser-transaction-reconciliation-races -- --mutation=exportCase
npm run test:browser-transaction-reconciliation-races -- --mutation=unmount
npm run test:browser-transaction-reconciliation-races -- --mutation=finally:check
npm run test:browser-transaction-reconciliation-races -- --mutation=finally:prepare
npm run test:browser-transaction-reconciliation-races -- --mutation=finally:resolve
npm run test:browser-transaction-reconciliation-races -- --mutation=finally:exportCase
npm run test:browser-transaction-reconciliation-races -- --mutation=check-late
npm run test:browser-transaction-reconciliation-races -- --mutation=prepare-late
npm run test:browser-transaction-reconciliation-races -- --mutation=resolve-late
```

Each must exit nonzero on a stale-state/download assertion. The first four
remove generation comparisons only in that handler. The final control removes
only the unmount invalidation and is detected by the old export's object URL,
even though React discards state updates for the unmounted component.
The `finally:<handler>` controls remove only the generation guard around that
handler's pending-state cleanup. The 24 earlier scenarios pass with them; only
the matching overlap scenario fails, because the older `finally` clears the
newer operation's busy state while the newer completion is still held.
The three `-late` controls keep each handler's first post-read guard and its
error/pending guards, removing only the later success-path publication guards.
Each passes its handler's read-gate scenarios and is detected by the
corresponding after-read verification scenario.

These are Chromium scheduling/lifecycle regressions, not cross-engine,
physical-device, cold-start performance or live financial evidence.
