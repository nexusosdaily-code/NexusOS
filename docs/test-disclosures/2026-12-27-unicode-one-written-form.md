# One exact written form for ce-utf8-coordinate-v1 (2026-12-27)

**Where these results came from: a test machine.** They are not live website tests. The change is **not yet published** on wnsp.io.

## Change

The JSON form accepted extra fields, spacing and reordering, so different files could decode to the same text. The decoder now refuses extra payload fields, and written JSON is accepted only exactly as the encoder writes it. Encoding output is unchanged. This is not a security fix: the decoded text was never altered.

## Results

- Development workspace: `npx vitest run unicode wls-source-characters wls-spectral-gap conversion-route`: 20 files, 437 passed, 0 failed, 0 skipped. Type check passed.
- Workspace development-record check: **failed** because the changed source files no longer match the recorded fingerprints. The refresh is waiting for the founder's approval.
- Dependency and static scans: no findings. Privacy scan: 35 critical findings, all in test files, and 8 low; none in the changed files.
- Fresh copy of this repository with the change: type check passed, `npm run build` passed. 9,731 tests passed, **0 failed, 37 skipped**; 242 test files passed, **3 skipped**.

The skips mean this is not a no-skip audit.
