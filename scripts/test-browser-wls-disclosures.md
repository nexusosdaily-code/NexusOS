# Public WLS evidence readability

Start the existing application workflow, then run:

```sh
node scripts/test-browser-wls-disclosures.mjs
# Require specific engines; any unavailable requested engine fails:
node scripts/test-browser-wls-disclosures.mjs chromium firefox webkit
```

`REPLIT_DEV_DOMAIN` must identify the running development preview. Do not point
this runner at production or supply authentication state.

The default attempts Chromium, Firefox and WebKit. Chromium is required;
optional engines that cannot launch are explicitly **unverified** in the report,
with a `PASS_AVAILABLE_ENGINES` verdict rather than a full-matrix `PASS`.
An engine that launches but fails a page/layout assertion fails the run.
Unknown or duplicate engine names are rejected.

Each engine checks both `/research-transparency` and `/wavelength-lang` at
1280px, 390px and 320px, with 100% and 200% text: 12 cases per engine.
Text-only enlargement doubles computed font sizes and numeric line heights
without enlarging container dimensions. It is not DPR, native browser zoom,
an operating-system accessibility setting, or a change to root rem sizing.
Native browser/OS zoom and physical assistive technology remain separate checks.

Checks retain the existing disclosure content, crawler metadata and exact link
targets. They additionally inspect text fragments against viewport edges and
clipping ancestors, require real sequential Tab access and visible-focus state
for all evidence links, and use trial clicks to check hit testing without
navigating away. A deliberately clipped paragraph must be detected in every case.
This does not verify the linked destination's content or remote availability.

Every scenario starts a fresh, signed-out browser context. Mutation requests are
blocked and fail the run, service workers are disabled, authorization headers are
forbidden, and the real protected `/api/auth/me` endpoint must return 401 before
and after reading the pages. No API responses, user identities, login methods,
application authentication settings, or account records are replaced.

`generated-artifacts/wls-disclosures/results.json` records the latest run,
including failures/unavailable engines; screenshots have engine, page, width
and text scale in their names. These generated files are ignored by Git and
deployment. A focused run replaces the JSON report; use the explicit full-engine
command for a single combined matrix report.

On Nix, keep compatible host libraries engine-specific using
`WLS_FIREFOX_LIBRARY_PATH` and `WLS_WEBKIT_LIBRARY_PATH`. The runner also preserves
narrow font/cache/software-renderer settings in browser children, not application
credentials. WebKit HTTPS navigation additionally needs compatible GLib TLS
modules, discoverable through `GIO_EXTRA_MODULES`; browser launch alone does not
prove TLS readiness. See the host guidance in `test-browser-locked-packages.md` and
`test-browser-fractional-learning.md`; validate that referenced paths still exist.
Host configuration and browser downloads must remain separate from app dependencies.
