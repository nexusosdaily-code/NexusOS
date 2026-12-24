# Local native-browser recovery check

Run without starting any workflow:

```sh
npm run test:browser-private-file-recovery
# Explicitly accept missing-engine skips (not failures after an engine launches):
npm run test:browser-private-file-recovery -- --allow-missing
# Require one particular available engine:
npm run test:browser-private-file-recovery -- chromium
```

The default requests Chromium, Firefox and WebKit and exits nonzero for missing
executables, launch failures or failed checks. `--allow-missing` permits only
absent executables to skip; zero successful engines still exits nonzero.
An existing `/repl/tools/bin/chromium` is preferred for Chromium; other engines
use the installed `playwright-core` executable paths. No downloads or dependency
changes happen implicitly. Linux WebKit is not Safari.app or physical iOS.

## Isolation and material handling

Runner verdict regressions can be checked without native browsers or application
startup:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/test-browser-private-file-recovery.test.ts
```

These subprocess tests load the unchanged runner with disposable engine, bundler
and harness adapters. They check exit codes, missing-only skips, failure stages,
restart/cleanup accounting and exact output without diagnostic payloads. They
are **not native-browser or cryptographic evidence** and do not replace the
separately recorded Chromium, Firefox or WebKit results below.

The runner bundles **only** `scripts/fixtures/private-file-recovery.ts` through
esbuild in memory, with no application or Vite configuration imports. Playwright
fulfills exactly one HTML and one script request per context from memory under
a synthetic loopback origin. There is no fixture HTTP listener, request forwarding,
database, cloud storage, account, real file, application workflow or financial
worker. Service workers are blocked. Context routing rejects and counts every
other HTTP request and WebSocket attempt, then contexts go offline after loading.
The candidate executes native engine WebCrypto; cryptography is not mocked.
Only the separate non-secret guard context re-enables transport after bootstrap:
Firefox rejects offline fetches before route interception, so the HTTP negative
control otherwise cannot demonstrate that the route counted and aborted it.
The existing fail-closed HTTP and WebSocket routes remain installed throughout
that control; neither forwards requests or connects sockets. Creator and recovery
contexts stay offline during their evaluations.
The process-restart runner uses BrowserServer's local automation WebSocket to
control the engine and inspect its child-process exit. This automation transport
is separate from the page's intercepted HTTP/WebSocket traffic; it is not an
application service or a channel for sending recovery material to a remote party.

The creator returns its disposable backup, ciphertext, independent binding and
secret through the local Playwright channel to harness memory. The creator
context is then closed and its page is confirmed closed **before** a fresh
context is created. A second, independent run also closes the **entire creator
browser process**, waits for its child-process exit, and only then launches a
new browser process with a distinct PID and a fresh context. The runner uses
Playwright BrowserServer's process handle to verify exit, not merely a closed
automation connection. The original browser must be disconnected and the new
browser connected. Only the retained synthetic material crosses either boundary,
temporarily held in local harness memory; it is never dumped to disk. No storage
state, cookies or identity material is copied. Original-context storage/cookie
canaries are synthetic labels, not credentials or signing keys.

The recovered object's exact field set, name, folder, MIME and content are
compared to independently fixed synthetic expectations in both runs. Fourteen
rejection cases cover absent/empty backups, absent/empty/wrong/zero secrets,
absent/empty/truncated ciphertext, modified
backup/file ciphertext, substituted participant/file bindings and unsupported
version. Valid retained copies remain readable afterward: revocation is not
remote deletion. The existing Node tests cover the wider malformed-manifest,
size, format and asynchronous input-snapshot matrix.

Every console event, page exception, attempted extra request, socket and download
fails the ordinary check; only event counts are retained, never their payloads.
Separate non-secret negative controls independently demonstrate console, HTTP
and socket detection and rejection by the same quiet verdict. Only booleans,
counts, browser versions and fixed result labels are printed. Evaluation errors
are deliberately suppressed because automation diagnostics can contain material.
Do not add traces, HARs, screenshots, argument dumps or debugging logs.
Temporary byte arrays are overwritten best-effort; runtime/automation copies
cannot be reliably erased.

## What this does not establish

Recovery returns only file data. Empty new-context storage, exact result fields,
and unchanged synthetic denied gates confirm no identity or rights restoration
in this fixture. They do **not** exercise production enrolment, grants, revocation,
peer verification or update approval. No signing key is generated or backed up.
The harness sees the disposable secret; it represents local participant
retention, not independently controlled custody. The separate-context run uses
isolated profiles within one engine process. The additional process-restart run
destroys that process but still relies on the synthetic material retained by the
local harness. Neither run establishes secure or durable backup export/import,
physical-device custody, independent participant custody, secure storage, a host
or harness restart, or a usability study. There is no signing-custody or
production-recovery integration.

This remains the separate, offline recovery candidate. It does not change the
original no-recovery pilot or production recovery. It supplies neither independent
cryptographic review nor operator-inaccessible privacy, trusted-client delivery,
secure memory erasure, forward secrecy, metadata anonymity or rollback protection.

## Observed results — 2026-10-30

- Headless Linux Chromium **152.0.7977.64**: passed native creation, creator
  context destruction and full creator-process exit before fresh-process launch,
  exact metadata/content recovery and all 14 rejection checks in each run, no
  recovery console/network events and no identity/service-state restoration.
  Isolation negative controls passed. Process restart remains synthetic, using
  only temporary harness-memory material.
- The initial run explicitly **skipped** Firefox and WebKit because their matching
  executables were unavailable. The follow-up runs below supersede those skips
  for this synthetic fixture only.

Initial command: `npm run test:browser-private-file-recovery -- --allow-missing`.

### Matching Firefox and WebKit follow-up — 2026-10-30

| Engine reported by the running browser | Matching Playwright build | Result |
| --- | --- | --- |
| Headless Linux Firefox **157.0** | `playwright-core` **1.64.1**, Firefox revision **1555** | **PASS**, exit 0 |
| Headless Linux WebKit **27.2** | `playwright-core` **1.64.1**, WebKit revision **2370** | **PASS**, exit 0 |

Each engine passed native AES-GCM/SHA-256 creation and recovery, creator-context
closure before fresh-context creation, exact frozen result fields/metadata/content,
all **14** rejection cases in each of the separate-context and full-process
restart runs, valid retained-copy recovery afterward, empty fresh
storage/cookies, unchanged synthetic denied gates, and quiet recovery (zero
unexpected HTTP requests, WebSockets, console events, page errors or downloads).
Each also passed all **three** separate console/HTTP/WebSocket negative controls:
the deliberate violation was counted and rejected by the ordinary quiet verdict.
No engine was skipped in these explicit single-engine runs; neither used
`--allow-missing`.
The earlier separate-context-only runs passed 12 rejection cases. After syncing
the independently added restart checks and absent/empty-backup cases, the
combined runner was rerun in both engines. It additionally verified creator
child-process exit before launching a distinct fresh browser process, plus
fresh-process shutdown. Only disposable material in harness memory crossed the
process boundary; no durable backup or participant custody was introduced.
WebKit delivered automation disconnect after child-process exit, so shutdown
awaits both signals independently with a bounded disconnect wait rather than
assuming their order. Both assertions remain required before a fresh launch.

#### Isolated runtime used

The host reports **Ubuntu 24.04.4 LTS, x86-64**; Node was **22.23.4**.
The exact builds requested by the installed Playwright registry were downloaded
with its CLI to `/tmp/private-recovery-browsers`, outside the repository. No
project package/lockfile or system installation was changed. An empty disposable
HOME and `env -i` excluded account credentials and application environment
variables. Downloads contain browser/runtime binaries, not recovery material.
The harness still bundles only the fixture in memory and starts no fixture HTTP
listener or application service; BrowserServer supplies only local automation.

This host also contains Nix libraries. Compatible existing libraries were linked
under `/tmp/private-recovery-libraries`; WebKit's downloaded `minibrowser-{wpe,gtk}/sys/lib`
directories received runtime-only library links because its stock wrapper
overwrites `LD_LIBRARY_PATH`. No browser engine executable, fixture cryptography
or WebCrypto implementation was patched. WebKit needed matching system glibc
links in those temporary directories and the existing Mesa **25.0.7** software
EGL vendor configuration. Broadly mixing Nix libc generations did not work.

Firefox used the existing tool PATH and runtime library directory. WebKit used
Ubuntu's `/usr/bin:/bin` PATH, system-library precedence and software EGL.
For WebKit only, `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` bypassed the
`ldconfig`-catalogue preflight, which cannot discover the temporary Nix library
links. It did **not** skip browser launch, WebCrypto, recovery assertions or
negative controls; the real browser completed all checks. Diagnostic probes
were limited to launch/blank-page/non-secret guard contexts before recovery;
full recovery runs retained the runner's diagnostic suppression.

The successful commands, after preparing those temporary runtime links, were:

```sh
# Resolve this before clearing the environment; no application entry is loaded.
NODE="$PWD/node_modules/.bin/node"

env -i HOME=/tmp/private-recovery-home PATH="$PATH" \
  LD_LIBRARY_PATH=/tmp/private-recovery-libraries \
  PLAYWRIGHT_BROWSERS_PATH=/tmp/private-recovery-browsers \
  "$NODE" scripts/test-browser-private-file-recovery.mjs firefox

env -i HOME=/tmp/private-recovery-home PATH=/usr/bin:/bin \
  LD_LIBRARY_PATH=/usr/lib/x86_64-linux-gnu:/tmp/private-recovery-libraries \
  PLAYWRIGHT_BROWSERS_PATH=/tmp/private-recovery-browsers \
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 \
  LIBGL_ALWAYS_SOFTWARE=1 EGL_PLATFORM=surfaceless \
  __EGL_VENDOR_LIBRARY_FILENAMES=/nix/store/cpwib3zazj49fm0y04y53w4xkbqsgrgm-mesa-25.0.7/share/glvnd/egl_vendor.d/50_mesa.json \
  "$NODE" scripts/test-browser-private-file-recovery.mjs webkit
```

These paths describe this ephemeral verification environment, not a portable
setup script or a production runtime requirement. On another compatible host,
use the same installed Playwright CLI to obtain its matching builds and provide
that host's supported runtime dependencies; then run the explicit engine names
without accepting missing engines. Do not copy the Nix paths or force a different
libc into an unrelated process.

No application/workflow, account, cloud object, real file, financial worker or
signing key was used. No screenshots, traces, HARs, backups or recovery secrets
were written. Linux WebKit is **not Safari.app or physical iOS verification**.
The synthetic process-restart check does not establish physical-device recovery,
durable backup usability, host/harness restart or real participant recovery.
