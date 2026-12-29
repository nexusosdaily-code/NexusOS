/**
 * Adds the public half of the live contract-proof issuer key to the pin file that the
 * separately released WLS Verifier bundles. Reads the WLS_LIVE_ISSUER_SEED secret, never
 * prints or writes it, and never edits or removes an existing pin (history is append-only).
 *
 *   tsx scripts/wls-live-issuer-pin.ts          # add the configured key's pin
 *   tsx scripts/wls-live-issuer-pin.ts --check  # confirm the configured key is pinned
 */
import { readFileSync, writeFileSync } from "node:fs";
import { deriveLiveIssuerKey, LIVE_ISSUER_SECRET, portableKeyId, type LiveIssuerPins } from "../server/wls-portable-issuer";

const file = "shared/wls-live-issuer-pins.json";
const check = process.argv[2] === "--check";
if (process.argv.length > (check ? 3 : 2)) throw new Error("Usage: tsx scripts/wls-live-issuer-pin.ts [--check]");
const seed = process.env[LIVE_ISSUER_SECRET]?.trim();
if (!seed) throw new Error(`${LIVE_ISSUER_SECRET} is not available in this shell.`);
const { spki } = deriveLiveIssuerKey(seed);
const keyId = portableKeyId(spki);
const pins = JSON.parse(readFileSync(file, "utf8")) as LiveIssuerPins;
if (pins.version !== 1 || typeof pins.issuers !== "object") throw new Error(`${file} has an unexpected format.`);
const existing = pins.issuers[keyId];
if (existing) {
  if (existing.spki !== spki) throw new Error("Pinned SPKI does not match its key ID.");
  console.log(`Live issuer ${keyId} is pinned (notBefore ${existing.notBefore}${existing.revoked ? ", REVOKED" : ""}${existing.retiredAt ? `, retired ${existing.retiredAt}` : ""}).`);
} else if (check) {
  throw new Error(`The configured live issuer ${keyId} is not pinned. Contract proof export stays disabled.`);
} else {
  pins.issuers[keyId] = { spki, notBefore: new Date().toISOString() };
  pins.issuers = Object.fromEntries(Object.entries(pins.issuers).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, JSON.stringify(pins) + "\n");
  console.log(`Pinned live issuer ${keyId}. Rebuild and release the WLS Verifier before publishing.`);
}
