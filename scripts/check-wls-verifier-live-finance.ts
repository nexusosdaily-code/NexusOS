/**
 * End-to-end check that a verifier release built with a live issuer pin accepts a financial
 * transfer proof signed by that key (and matches its block link while offline), and still
 * refuses any other proof type signed by the same key.
 *
 * Never use the real live key here. Build a disposable variant release whose live pin file
 * holds the public half of a throwaway test seed, then pass the same seed:
 *   WLS_TEST_LIVE_SEED=<64+ char token> tsx scripts/check-wls-verifier-live-finance.ts <unpacked-variant>
 */
import assert from "node:assert/strict";
import { createHash, createPrivateKey, randomUUID, sign } from "node:crypto";
import { readFile, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { financeCanonical, FINANCE_DOMAIN, type FinanceEvidence } from "../shared/internal-finance";
import { portableCanonical, portableSigningBytes, type UnsignedPortableProof } from "../shared/wls-portable-proof";
import { FINANCE_LINK_SCHEMA } from "../shared/wls-finance-link";
import { deriveLiveIssuerKey, portableKeyId } from "../artifacts/api-server/server/wls-portable-issuer";
import { openVerifierBrowser } from "./wls-verifier-browser-engine";

const [candidate] = process.argv.slice(2);
const seed = process.env.WLS_TEST_LIVE_SEED;
if (!candidate || !seed) throw new Error("Usage: WLS_TEST_LIVE_SEED=<seed> tsx scripts/check-wls-verifier-live-finance.ts <unpacked>");
const { key, spki } = deriveLiveIssuerKey(seed);
const keyId = portableKeyId(spki);
const manifest = JSON.parse(readFileSync(join(candidate, "release.json"), "utf8"));
assert.deepEqual(Object.keys(manifest.liveIssuerPins), [keyId], "The variant release must pin only the test key.");
if (JSON.parse(readFileSync("shared/wls-live-issuer-pins.json", "utf8")).issuers[keyId])
  throw new Error("Refusing to sign with a key that is pinned for the real release.");

const seal = (proof: UnsignedPortableProof) => portableCanonical({ ...proof,
  signature: sign("sha256", portableSigningBytes(proof), { key: createPrivateKey(key.export({ format: "pem", type: "pkcs8" })), dsaEncoding: "ieee-p1363" }).toString("hex") });
const digest = (v: unknown) => createHash("sha256").update(financeCanonical(v)).digest("hex");
const issuedAt = new Date(Date.now() - 60_000).toISOString();

const receiptId = randomUUID();
const e: FinanceEvidence = {
  version: 1, kind: "internal_finance", nonce: "a".repeat(64),
  record: { version: 1, domain: FINANCE_DOMAIN, receiptId, operation: "transfer",
    recordedAt: issuedAt, from: "NXT-SYNTHETIC-A", to: "NXT-SYNTHETIC-B",
    amountUnits: "50000000000", asset: "NXT", feeUnits: "0",
    effects: [{ address: "NXT-SYNTHETIC-A", asset: "NXT", deltaUnits: "-50000000000" },
      { address: "NXT-SYNTHETIC-B", asset: "NXT", deltaUnits: "50000000000" }],
    authorisation: { kind: "authenticated_wallet_owner", requestDigest: "b".repeat(64) },
    terms: { internalSatsPerNxt: "1000", externalSettlement: false } },
  block: { version: 1, blockNumber: 7, receiptId, commitment: "", previousHash: "c".repeat(64), hash: "" },
} as FinanceEvidence;
e.block.commitment = digest({ nonce: e.nonce, receipt: e.record });
{ const { hash: _, ...unsigned } = e.block; e.block.hash = digest(unsigned); }
const record = JSON.parse(JSON.stringify(e.record));
const financeProof = seal({ version: 1, kind: "finance", keyId, issuedAt,
  claim: { receiptId, recordVersion: e.version, recordDigest: createHash("sha256").update(portableCanonical(record)).digest("hex") },
  payload: { record } } as UnsignedPortableProof);
const blockLink = portableCanonical({ schema: FINANCE_LINK_SCHEMA, opening: e.nonce, block: e.block });
// The same key on a build proof must still be refused.
const build = JSON.parse(readFileSync("artifacts/wls-verifier/src/samples/build.wlsproof", "utf8"));
delete build.signature;
const buildProof = seal({ ...build, keyId, issuedAt });

const server = createServer((req, res) => {
  const asset = new URL(req.url!, "http://localhost").pathname.slice(1) || "index.html";
  if (!/^(?:index\.html|offline-sw\.js|favicon\.svg|assets\/[a-zA-Z0-9._-]+\.(?:js|css))$/.test(asset)) { res.writeHead(404).end(); return; }
  const type = asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : asset.endsWith(".svg") ? "image/svg+xml" : "text/html";
  readFile(join(candidate, "site", asset), (error, file) => error ? res.writeHead(404).end() : res.writeHead(200, { "Content-Type": type }).end(file));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await openVerifierBrowser("chromium");
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
  await page.getByText("the NexusOS live issuer for contract signatures and financial transfer proofs only").waitFor();
  const network: string[] = [];
  page.on("request", r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
  await context.setOffline(true);
  const choose = (name: string, text: string) => page.getByTestId("input-proof").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });

  await choose("wls-finance-synthetic.wlsproof", financeProof);
  await page.getByTestId("button-verify").click();
  await page.getByTestId("status-authenticity").getByText("verified", { exact: true }).waitFor();
  await page.getByText("NexusOS live issuer (not independently operated)").waitFor();
  assert.equal(await page.getByTestId("finance-receipt-id").textContent(), receiptId);
  await page.getByTestId("input-finance-block-link").setInputFiles({ name: "wls-finance-block-link.json", mimeType: "application/json", buffer: Buffer.from(blockLink) });
  assert.equal(await page.getByTestId("input-finance-block-link-selected").textContent(), "Selected: wls-finance-block-link.json",
    "The chosen block-link file name must stay visible after selection");
  await page.getByTestId("button-check-finance-block-link").click();
  const match = page.getByTestId("result-finance-block-link");
  await match.getByText("Explorer block #7").waitFor();
  if (process.env.WLS_CHECK_SCREENSHOT) await page.getByTestId("section-finance-block-link").screenshot({ path: process.env.WLS_CHECK_SCREENSHOT });
  assert.ok((await match.textContent())!.includes(e.block.hash));
  console.log("Finance proof signed by the pinned live key: verified, block link Match (offline).");

  await choose("wls-build-live.wlsproof", buildProof);
  await page.getByTestId("button-verify").click();
  await page.getByTestId("text-error").filter({ hasText: "The issuer is not trusted for this proof type." }).waitFor();
  console.log("Build proof signed by the same key: refused.");
  assert.deepEqual(network, [], "No network requests during verification.");
} finally {
  await browser.close();
  server.close();
}
