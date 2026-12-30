# Explicit WebKit host-library restoration

This integration check realises the existing pinned test-library expression
only after an explicit opt-in. It does not install application dependencies,
launch WebKit, access accounts, or test TLS, codecs, capture, playback or RTC.

## Run

From the workspace root, with the installed dependencies:

```sh
mkdir -p generated-artifacts
node_modules/.bin/node --import tsx scripts/check-browser-host-restoration.ts --realise-disposable
```

Omitting the flag refuses the operation before host evaluation or realisation.
Approval to run this check is not approval to install into the managed store.
The integration runner is deliberately not part of ordinary unit tests or
publishing. Run it serially without other Nix operations on this host.

## Isolation and prerequisites

The runner supports this workspace's exact pinned local-overlay store layout.
It fails rather than guessing if that configuration changes. Linux must allow
unprivileged user/mount namespaces, private mount propagation, and read-only
bind mounts. Python's standard library supplies mount calls and a consistent
SQLite backup; no new packages or container runtime are required.

Inside the private namespace, existing store entries are read-only bind mounts
in a scratch directory. Both writable store paths and the store's registration
state point to disposable copies. The pinned lower store stays configured
read-only. No installed path is removed, renamed, or modified to manufacture
a failure: a missing output must exist naturally, or the check refuses to pass.

Only the launcher's named host-setup variables are forwarded. Application
credentials are not inherited. `NIX_PATH`, `NIX_CONFIG`, certificate settings
and package expressions are retained unchanged. Because namespace root is only
the one mapped ordinary host user, the build uses `--option build-users-group ""`;
it does not edit the pinned configuration or require host root/nixbld users.

The setup command is `nix-build scripts/browser-host-libraries-setup.nix
--no-out-link` with that namespace-only build-user option. No synthetic
replacement derivation or mock evaluator supplies the positive result.

## Evidence and limits

The runner inventories every colon-separated library and plugin entry plus
the EGL vendor, driver, TLS module and scanner paths. It requires:

1. A naturally missing path and rejection by the real launcher's readiness gate.
2. Successful realisation of the unchanged setup expression.
3. Identical pinned settings afterward; every path has the expected type and
   read/search or scanner-execute permissions.
4. Acceptance by the same exported readiness gate used by browser launches.
5. Unchanged managed-host settings, path-readiness inventory and store entries.

Reports identify fields and entry numbers rather than dumping host settings.
Failure diagnostics stay in ignored `generated-artifacts/` files, not the
public report. After the namespace exits, disposable outputs are made
removable without following symlinks, then deleted.

The controlled run restored `gstreamerPlugins` entry 3:

| Field | Ready before | Ready after |
| --- | ---: | ---: |
| libraryPath | 61 / 61 | 61 / 61 |
| gstreamerPlugins | 5 / 6 | 6 / 6 |
| eglVendor | 1 / 1 | 1 / 1 |
| drivers | 1 / 1 | 1 / 1 |
| tlsModules | 1 / 1 | 1 / 1 |
| gstreamerScanner | 1 / 1 | 1 / 1 |
| **Total** | **70 / 71** | **71 / 71** |

The managed host retained its original missing path after the disposable run.
This is **path-restoration evidence only**. It supplies no new native browser,
TLS, media or physical-device evidence.

Checked expression SHA-256:

- Libraries: `520a5a08bad18a0cd2fde562abe16253bcfac4c61debcc138868bc30ccc7d9aa`
- Setup: `a99e33f81364d71ad2b37656e1b80ff4b84badcb7d6fe17c5a4cfb14a08a905b`
