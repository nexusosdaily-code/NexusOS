# Thesis-test folder: older esbuild copy removed (2026-12-27)

**Test machine or live website: TEST MACHINE.** The live website is not affected.

GitHub alert GHSA-g7r4-m6w7-qqqr (low): a file-read weakness in the esbuild
development server on Windows. `zenodo/thesis-tests` held esbuild 0.27.7 under
`tsx`, beside its own 0.28.2. An `overrides` entry now makes the folder use
0.28.2 only.

Results in the workspace, from a fresh GitHub clone with this change,
Node 22.23.4: 8 test files, 330 tests passed; benchmark ran; `npm audit` found
0 vulnerabilities. The GitHub check "Thesis tests" reports the hosted result.
The Zenodo record is unchanged.
