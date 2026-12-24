/**
 * Opt-in: node --import tsx scripts/test-browser-private-revocation-upgrade.ts
 *   chromium|firefox|webkit --from /absolute/older-executable
 *   --via /absolute/middle-executable --to /absolute/newer-executable
 * No automatic installation, profile argument, copying, application or real data.
 */
import { parseUpgradeArgs, runRevocationUpgrade } from "./private-revocation-browser-upgrade";

try {
  const options = parseUpgradeArgs(process.argv.slice(2));
  if (!await runRevocationUpgrade(options)) process.exitCode = 1;
} catch {
  console.error("upgrade: FAIL (supply chromium|firefox|webkit --from /absolute/older-executable " +
    "--via /absolute/middle-executable --to /absolute/newer-executable; all three versions required; " +
    "no repeated version-transition coverage; details suppressed)");
  process.exitCode = 1;
}
