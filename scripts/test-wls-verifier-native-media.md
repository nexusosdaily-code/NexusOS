# Native WebKit plugin sensitivity check

Run `npm run test:wls-verifier-native-media` on the Linux test host with the
downloaded Playwright WebKit cache and the pinned browser libraries available.
If the host's wrapper tools interfere with launch, use
`PATH=/usr/bin:/bin:$PATH npm run test:wls-verifier-native-media`.

This is separate from the path/type/access readiness gate in
`wls-verifier-browser-engine.ts`. It does not change that gate or interpret its
success as media evidence. It uses no app server, accounts, or application data.

The serial controls require:

1. Real WebKit automation camera/microphone tracks and native playback of a
   generated two-second mu-law WAV, with playback time advancing past 0.2 seconds.
2. Existing, searchable disposable plugin directories linked to the installed
   plugins, except the mu-law decoder and libav fallback. Capture must still
   work; the **same native audio check** must report
   `MEDIA_ERR_SRC_NOT_SUPPORTED` (4). Launch failure, page crash, timeout,
   permission/autoplay errors and other media error codes fail the run.
3. Another fresh positive browser process that captures and plays the WAV.

Each process uses its own GStreamer registry. Both versioned/unversioned system
discovery settings are explicit, and extra user plugin paths are cleared.
Installed plugins and shared registries are never altered by fault injection.
Only allowlisted host settings reach evaluators; the supervised media runner
and native browser have narrower environments without application credentials.

Host evaluation is limited to 30 seconds/64 KiB. Each serial runner has a
65-second deadline with identity-checked descendant supervision, including
detached native browsers. Cleanup escalates within the supervisor's bounded
five-second window; forced cleanup can never produce a passing verdict.
Native launch has a 20-second limit and audio observation a 12-second deadline.
The outer deadline also covers capture and shutdown hangs.

The check does not install libraries automatically. For an unavailable pinned
output, explicitly run the project's existing setup:

```sh
nix-build scripts/browser-host-libraries-setup.nix --no-out-link
```

Preserve pinned `NIX_PATH`/`NIX_CONFIG` only for host setup/evaluation. Do not
forward the app environment to browsers. Playwright's ldconfig-cache validation
is bypassed in favor of the pinned Nix closure, as in the verifier launcher;
only actual native results count.

Portable unit checks (not native media coverage):

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/wls-verifier-media-control.test.ts \
  scripts/wls-verifier-browser-engine.test.ts
```

Scope: Linux WebKit synthetic capture and native audio decoding only, not
Safari.app, hardware devices, RTC delivery, or an application browser matrix.
