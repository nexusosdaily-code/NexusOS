# Initial asset loading — 29 October 2026

## Changes

The entry HTML already has a stylesheet link. A second `as=style` preload
without matching cross-origin settings fetched the same CSS a second time in
the isolated Chromium fixture. The extra hint is removed; Vite still emits
the real stylesheet link and manages route-only CSS. The CSS file itself is
unchanged (295.93 KB raw / 45.44 KB gzip). This avoids an unnecessary
download, **not** a reduction in the stylesheet's contents.

The global Radix bundle was split so large route-specific menus, select,
popover/navigation and slider/accordion controls are not all loaded because
the global toast uses shared primitives. Core primitives and React stay in
explicit shared chunks; icon grouping is unchanged. Required hub, auth,
wallet and lightning-wallet modulepreloads remain in place. This does not
change feature availability, authentication or wallet execution.

## Reproducible measurements

Run `npm run build`, then
`node_modules/.bin/tsx scripts/performance-cold-page.ts`. To reproduce just
the redundant CSS hint in the **same built bundle**, run
`node_modules/.bin/tsx scripts/performance-cold-page.ts --legacy-style-preload`.
The fixture serves production assets with synthetic anonymous APIs. It blocks
off-origin requests and mutations and asserts that the public mirror renders,
no unrelated large controls load, and the regular build requests its entry
stylesheet only once.

| Cold mirror fixture (three samples each) | Baseline build | Revised build | Revised build + old CSS hint |
| --- | ---: | ---: | ---: |
| Transferred resources | 333,731 B | 275,136 B | 320,877 B |
| Decoded JavaScript | 790,413 B | 749,419 B | 749,419 B |
| Entry CSS requests | 2 | 1 | 2 |

The old hint added **45,741 transferred bytes** to the revised bundle in
every isolated sample; the remaining ~12.9 KB difference from the baseline
is attributable to the changed chunk graph, which also reduces decoded JS
by ~41 KB. These are resources observed up to the fixture's heading/card
readiness point, not every asset that could be fetched later.

The fixture's synthetic mobile profile (4x main-thread throttling, 1.6 Mbit/s,
100 ms latency) showed *worse*, inconsistent readiness timings across the
before/after runs under shared-host contention. Therefore **no rendering-speed
improvement is claimed**. Neither profile measures physical devices,
production API/CDN latency or LCP.

## Verification

TypeScript passed. The full database-free build passed: 138 test files,
4,724 checks passed and 25 skipped. The first full build timed out one
unrelated filesystem-scanning browser-session test at its five-second limit;
that test passed 20/20 alone, then the unchanged full suite passed on retry.
Bundle-size guards, Wave Vault navigation, required preloads and server
startup checks passed. The built public mirror was visually checked at phone
width with only synthetic data. The fixture's expected anonymous auth 401 is
not an app failure.

No normal application startup, money/provider action, deployment or real
account request was used. Next investigation should target unused **CSS
content** only with route-by-route style coverage and protected/mobile
navigation checks; this change addresses duplicate loading rather than
removing broad utilities without evidence.
