import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFile, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portableCanonical } from "../shared/wls-portable-proof";
import { CHAIN_RECEIPT_LABEL, receiptBlockLink, verifyChainReceiptEvidence, type ChainReceiptEvidence } from "../shared/wls-chain-receipt";
import { signReceiptProof } from "../server/chain-receipts";
import { localPortableIssuer } from "../server/wls-portable-issuer";
import { openVerifierBrowser, verifierEngines, type VerifierEngine } from "./wls-verifier-browser-engine";

// End-to-end check of verifier step 04 for wls-receipt proofs signed by the local Preview pilot key.
// Synthetic receipts only: no app server, database, provider or external network.
// Also proves saved proof + block-link pairs still check from the offline cache after the host is stopped.
// Run: npm run test:browser-wls-verifier-receipts -- [chromium|webkit|all]
const selected = process.argv[2];
if (selected && !["chromium", "webkit", "all"].includes(selected)) throw new Error("Use chromium, webkit, or all.");
const issuer = localPortableIssuer();
if (!issuer) throw new Error("Run with NODE_ENV=development and a valid local pilot key in generated-artifacts/wls-portable-pilot.");

const mount = "/wls-verifier/";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const digest = (v: unknown) => sha(portableCanonical(v));
function block(receiptId: string, commitment: string, blockNumber: number) {
  const unsigned = { version: 1 as const, blockNumber, receiptId, commitment, previousHash: "c".repeat(64) };
  return { ...unsigned, hash: digest(unsigned) };
}
function external(blockNumber: number): ChainReceiptEvidence {
  const receiptId = randomUUID(), nonce = sha(randomUUID());
  const record = { version: 1 as const, profile: "prospective_bitcoin_entitlement" as const, receiptId,
    operation: "funding_verified" as const, address: "NXT-PAYER-0001", asset: "BTC" as const,
    network: "bitcoin-mainnet" as const, amountSats: "25000", feeSats: "0", priorReceiptId: null };
  return { version: 1, kind: "external_funding", record, nonce, block: block(receiptId, digest({ nonce, receipt: record }), blockNumber) };
}
function lightning(blockNumber: number): ChainReceiptEvidence {
  const receiptId = randomUUID(), privateCommitment = sha(randomUUID());
  const record = { version: 1 as const, profile: "verified_lightning_public_v1" as const, receiptId,
    operation: "lightning_payment" as const, address: "NXT-PAYER-0002", asset: "BTC" as const,
    network: "bitcoin-mainnet" as const, amountSats: "1200", feeSats: "3", settlement: "provider_settled" as const,
    fundingReservationReceiptId: null, privateCommitment };
  return { version: 1, kind: "verified_lightning", record, nonce: null, block: block(receiptId, privateCommitment, blockNumber) };
}
const link = (e: ChainReceiptEvidence) => Buffer.from(portableCanonical(receiptBlockLink(e)));

// Build the current verifier source with the Preview pilot pin into a disposable directory.
const outDir = mkdtempSync(join(tmpdir(), "wls-verifier-receipt-"));
const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"].filter(key => process.env[key])
  .map(key => [key, process.env[key]!]));
execFileSync("pnpm", ["--filter", "@workspace/wls-verifier", "run", "build:preview", "--outDir", outDir],
  { env: { ...env, BASE_PATH: mount, PORT: "19551", WLS_VERIFIER_PREVIEW_BUILD: "1" }, timeout: 60_000, stdio: "inherit" });
const bundle = readdirSync(join(outDir, "assets")).filter(name => name.endsWith(".js"))
  .map(name => readFileSync(join(outDir, "assets", name), "utf8")).join("\n");
assert.ok(bundle.includes(issuer.keyId), "The Preview build must pin the local pilot key");

async function check(engine: VerifierEngine) {
  const server = createServer((req, res) => {
    const pathname = new URL(req.url!, "http://localhost").pathname;
    if (!pathname.startsWith(mount)) { res.writeHead(404).end(); return; }
    const asset = pathname.slice(mount.length) || "index.html";
    if (!/^(?:index\.html|offline-sw\.js|favicon\.svg|assets\/[a-zA-Z0-9._-]+\.(?:js|css))$/.test(asset)) {
      res.writeHead(404).end(); return;
    }
    const type = asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" :
      asset.endsWith(".svg") ? "image/svg+xml" : "text/html";
    readFile(join(outDir, asset), (error, file) =>
      error ? res.writeHead(404).end() : res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(file));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}${mount}`;
  let browser;
  try {
    browser = await openVerifierBrowser(engine);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(url);
    await page.getByTestId("status-trust").getByText("Preview only", { exact: true }).waitFor();
    // Any request after the page shell has loaded counts, including worker and service-worker traffic.
    const network: string[] = [];
    context.on("request", r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
    const status = (item: string, value: string) => page.getByTestId(`status-${item}`).getByText(value, { exact: true }).waitFor();
    const section = page.getByTestId("section-receipt-block-link");
    const result = page.getByTestId("result-receipt-block-link");
    const linkError = page.getByTestId("error-receipt-block-link");

    const cases = [external(51), lightning(52)];
    // Saved once while online, then reused unchanged after the host is stopped.
    const saved = await Promise.all(cases.map(async e => {
      await verifyChainReceiptEvidence(e);
      return { e, proof: Buffer.from(signReceiptProof(issuer!, e)), link: link(e) };
    }));
    async function verifyProof({ e, proof }: (typeof saved)[number]) {
      await page.getByTestId("input-proof").setInputFiles({ name: `wls-receipt-${e.record.receiptId}.wlsproof`, mimeType: "application/json", buffer: proof });
      await page.getByTestId("button-verify").click();
      await status("authenticity", "verified");
      await status("integrity", "verified");
      await status("inclusion", "not claimed");
      await page.getByTestId("text-issuer").getByText("Preview pilot issuer", { exact: true }).waitFor();
      assert.equal(await page.getByTestId("receipt-receipt-id").textContent(), e.record.receiptId);
      await page.getByTestId("details-proof").getByText(CHAIN_RECEIPT_LABEL[e.kind], { exact: true }).waitFor();
      await section.getByText("04 / Check NexusOS receipt block link", { exact: true }).waitFor();
      assert.equal(await page.getByTestId("section-finance-block-link").count(), 0);
      assert.equal(await page.getByTestId("button-replay").count(), 0, "Receipts cannot be replayed");
    }
    const button = page.getByTestId("button-check-receipt-block-link");
    async function expectMatch({ e, link: buffer }: (typeof saved)[number]) {
      await page.getByTestId("input-receipt-block-link").setInputFiles({ name: `wls-receipt-block-link-${e.record.receiptId}.json`, mimeType: "application/json", buffer });
      await button.click();
      await result.waitFor();
      assert.equal(await linkError.count(), 0);
      const text = (await result.textContent())!;
      assert.ok(text.includes(`Match · Explorer block #${e.block.blockNumber}`), `Expected match for block #${e.block.blockNumber}: ${text}`);
      assert.ok(text.includes(CHAIN_RECEIPT_LABEL[e.kind]));
      assert.ok(text.includes(e.block.hash) && text.includes(e.block.commitment));
      assert.ok(text.includes(e.record.address) && text.includes(`${e.record.amountSats} sats · fee ${e.record.feeSats} sats`));
      if (e.kind === "external_funding") {
        assert.ok(text.includes("The block-link opening recomputes this block’s commitment from the signed receipt."));
        assert.ok(!text.includes("issuer’s signed assertion"));
      } else {
        assert.ok(text.includes("This block commits to private provider evidence that is not published."));
        assert.ok(text.includes("the link is the issuer’s signed assertion, not an independent opening."));
        assert.ok(!text.includes("recomputes this block’s commitment"));
      }
      assert.ok(text.includes("This is not proof of custody, settlement finality or consensus."));
    }
    // The same saved link with only its block number changed; the recorded hash no longer matches.
    async function expectMovedRejected({ e }: (typeof saved)[number]) {
      const moved = receiptBlockLink(e);
      moved.block = { ...moved.block, blockNumber: moved.block.blockNumber + 1 };
      await page.getByTestId("input-receipt-block-link").setInputFiles({ name: "moved.wlsblock", mimeType: "application/json", buffer: Buffer.from(portableCanonical(moved)) });
      await button.click();
      await linkError.getByText("The block hash does not match its recorded contents.", { exact: true }).waitFor();
      assert.equal(await result.count(), 0, "A block link moved to another block number must not be shown as a match");
    }

    for (const item of saved) {
      const { e } = item;
      await verifyProof(item);
      assert.equal(await button.isDisabled(), true, "No check before a block-link file is chosen");

      // A link for a different receipt of the same kind must not match.
      const other = e.kind === "external_funding" ? external(e.block.blockNumber) : lightning(e.block.blockNumber);
      await page.getByTestId("input-receipt-block-link").setInputFiles({ name: "other.wlsblock", mimeType: "application/json", buffer: link(other) });
      await button.click();
      await linkError.filter({ hasText: /different receipt/ }).waitFor();
      assert.equal(await result.count(), 0, "A link for another receipt must not be shown as a match");

      await expectMatch(item);
    }
    assert.deepEqual(network, [], "Receipt verification and block-link checks made network requests");

    // Prepare the offline cache, go offline and stop the host; the saved files must still check.
    await page.getByTestId("button-offline").click();
    await status("offline", "ready offline");
    assert.deepEqual(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(
      r => ({ scope: r.scope, script: r.active?.scriptURL }))), [{ scope: url, script: new URL("offline-sw.js", url).href }]);
    await context.setOffline(true);
    server.close();
    server.closeAllConnections();
    await page.reload();
    await status("offline", "ready offline");
    await page.getByTestId("status-trust").getByText("Preview only", { exact: true }).waitFor();
    const before = network.length;
    for (const item of saved) {
      await verifyProof(item);
      await expectMovedRejected(item);
      await expectMatch(item);
      await expectMovedRejected(item);
    }
    assert.equal(network.length, before, "Offline receipt and block-link checks must use only local files");
    console.log(JSON.stringify({ engine, version: browser.version(), viewport: "390x844", issuer: "pilot",
      external: "Match · Explorer block #51 with opened linkage", lightning: "Match · Explorer block #52 with issuer-signed linkage",
      rejected: "block link for a different receipt", network: "zero requests during proof and block-link checks",
      offline: "host stopped and context offline; cached verifier reloaded; saved external and Lightning pairs matched; moved block number rejected by block hash" }));
  } finally {
    await browser?.close();
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}

try {
  for (const engine of verifierEngines) {
    if (!selected || selected === "all" || selected === engine) await check(engine);
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
