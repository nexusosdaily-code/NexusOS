import assert from "node:assert/strict";
import { readFile, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { once } from "node:events";
import { portableCanonical } from "../shared/wls-portable-proof";
import { FILE_HANDOFF_SLOT, fileReferenceText, verifierHandoffPath, type ExplorerProofTarget } from "../shared/wls-verifier-handoff";
import { openVerifierBrowser, verifierEngines, type VerifierEngine } from "./wls-verifier-browser-engine";

const [selected, candidate] = process.argv.slice(2);
if (selected && !["chromium", "webkit", "all"].includes(selected)) throw new Error("Use chromium, webkit, or all.");
const htmlRoot = candidate ? join(candidate, "site") : "artifacts/wls-verifier/dist/preview";
const mount = candidate ? "/" : "/wls-verifier/";
const expectTestCopy = !candidate && process.env.WLS_VERIFIER_PREVIEW_BUILD === "1";
const fixture = (name: string) => readFileSync(`artifacts/wls-verifier/src/samples/${name}.wlsproof`);
const attempt = JSON.parse(fixture("build").toString());
attempt.payload.program += " ";
const altered = Buffer.from(portableCanonical(attempt));

async function check(engine: VerifierEngine) {
  let probeHits = 0;
  const server = createServer((req, res) => {
    const pathname = new URL(req.url!, "http://localhost").pathname;
    if (pathname === mount + "verifier-audit-probe") probeHits++;
    if (!pathname.startsWith(mount)) {res.writeHead(404).end(); return;}
    const asset = pathname.slice(mount.length) || "index.html";
    if (!/^(?:index\.html|offline-sw\.js|favicon\.svg|assets\/[a-zA-Z0-9._-]+\.(?:js|css))$/.test(asset)) {
      res.writeHead(404).end(); return;
    }
    const type = asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" :
      asset.endsWith(".svg") ? "image/svg+xml" : "text/html";
    readFile(join(htmlRoot,asset), (error, file) =>
      error ? res.writeHead(404).end() : res.writeHead(200, {"Content-Type":type,"Cache-Control":"no-store"}).end(file));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as {port:number}).port}${mount}`;
  // Distinct loopback host/origin with its own working service worker (release checks only).
  const website = candidate ? createServer((req, res) => {
    if (req.url === "/sw.js")
      res.writeHead(200, {"Content-Type":"text/javascript"}).end("self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));");
    else res.writeHead(200, {"Content-Type":"text/html"}).end("<h1>NexusOS isolation fixture</h1>");
  }) : undefined;
  let browser;
  try {
    if (website) {
      website.listen(0, "127.0.0.2");
      await once(website, "listening");
    }
    browser = await openVerifierBrowser(engine);
    const context = await browser.newContext({viewport:{width:390,height:844}, acceptDownloads:true, serviceWorkers:"allow"});
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(url);
    if (website) {
      const nexusPage = await context.newPage();
      await nexusPage.goto(`http://127.0.0.2:${(website.address() as {port:number}).port}/`);
      const active = await nexusPage.evaluate(async () => {
        await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        return (await navigator.serviceWorker.getRegistration())?.active?.scriptURL;
      });
      assert.equal(active, new URL("sw.js", nexusPage.url()).href);
      await nexusPage.reload();
      assert.equal(await nexusPage.evaluate(() => navigator.serviceWorker.controller?.scriptURL), active);
      assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null);
      const livePins = JSON.parse(readFileSync("shared/wls-live-issuer-pins.json", "utf8")).issuers;
      await page.getByText(Object.keys(livePins).length
        ? "Release candidate: trusts synthetic test proofs and the NexusOS live contract and financial proof issuer."
        : "Release candidate: trusts synthetic test proofs only.", {exact:true}).waitFor();
      await nexusPage.close();
    }
    await page.getByTestId("status-trust").getByText(candidate ? (Object.keys(JSON.parse(readFileSync("shared/wls-live-issuer-pins.json", "utf8")).issuers).length
      ? "Synthetic + live contracts, finance, and receipts" : "Synthetic only") : "Preview only", {exact: true}).waitFor();
    assert.equal(await page.getByTestId("button-import-trust").count(), 0);
    const copyButton = page.getByTestId("button-altered-test-copy");
    assert.equal(await copyButton.count(), 0, "No test copy before successful verification");
    const status = async (item:string, value:string) => page.getByTestId(`status-${item}`).getByText(value,{exact:true}).waitFor();
    const select = async (buffer:Buffer) =>
      page.getByTestId("input-proof").setInputFiles({name:"audit-synthetic.wlsproof",mimeType:"application/json",buffer});
    async function build() {
      await select(fixture("build"));
      assert.equal(await page.getByTestId("button-replay").isDisabled(), true);
      await page.getByTestId("button-verify").click();
      await status("authenticity","verified");
      await status("integrity","verified");
      await status("inclusion","not claimed");
      await status("replay","not run");
      await page.getByTestId("button-replay").click();
      await status("replay","match");
    }
    // Exercise the actual restrictive page policy from a normal browser task.
    const probe = await page.evaluate<string[]>(`new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Browser policy probe timed out")), 5000);
      setTimeout(() => { (async () => {
        const probeUrl = new URL("verifier-audit-probe",location.href).href;
        const main = await window.fetch(probeUrl).then(() => "allowed", () => "blocked");
        const workerReport = new Promise(done => {
          const src = "self.onmessage=async({data})=>{const status=await fetch(data).then(()=>'allowed',()=>'blocked');self.postMessage(status)}";
          const blob = URL.createObjectURL(new Blob([src],{type:"text/javascript"}));
          const worker = new Worker(blob);
          const finish = (status) => {worker.terminate();URL.revokeObjectURL(blob);done(status);};
          worker.onmessage = e => finish(e.data);
          worker.onerror = () => finish("worker-error");
          setTimeout(() => finish("timeout"),3000);
          worker.postMessage(probeUrl);
        });
        const result = [main,await workerReport];
        clearTimeout(deadline);
        resolve(result);
      })().catch(reject); },0);
    })`);
    assert.deepEqual(probe,["blocked","blocked"]);
    assert.equal(probeHits,0);

    const network: string[] = [];
    page.on("request", r => {if (/^https?:/.test(r.url())) network.push(r.url());});
    await build();
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-audit").click();
    const downloaded = await downloadPromise;
    const audit = JSON.parse(readFileSync((await downloaded.path())!, "utf8"));
    assert.deepEqual(Object.keys(audit).sort(),["authenticity","freshness","inclusion","integrity","issuer","kind","replay","schema"]);
    assert.equal(audit.replay,"match");
    const choose = (name:string,mimeType:string,buffer:Buffer) =>
      page.getByTestId("input-proof").setInputFiles({name,mimeType,buffer});
    const error = page.getByTestId("text-error");
    await choose("Screenshot.JPG","application/octet-stream",Buffer.from([0xff,0xd8,0xff,0xd9]));
    await error.filter({hasText:/image, not a signed proof/}).waitFor();
    assert.equal(await page.getByTestId("button-verify").isDisabled(),true);
    assert.equal(await page.getByTestId("button-replay").isDisabled(),true);
    await choose("wls-verifier-local-audit (1).json","application/json",Buffer.from(JSON.stringify(audit)));
    await error.filter({hasText:/audit summary, not a signed proof/}).waitFor();
    assert.equal(await page.getByTestId("button-verify").isDisabled(),true);
    await choose("renamed-download.json","application/json",Buffer.from(JSON.stringify(audit)));
    await page.getByTestId("button-verify").click();
    await error.filter({hasText:/audit summary, not a signed proof/}).waitFor();
    await choose("renamed-download.json","application/json",fixture("build"));
    await page.getByTestId("button-verify").click();
    await status("authenticity","verified");
    await status("replay","not run");
    await select(altered);
    await page.getByTestId("button-verify").click();
    await page.getByTestId("text-error").filter({hasText:/compiled program does not match/}).waitFor();
    assert.equal(await page.getByTestId("button-replay").isDisabled(), true);
    assert.equal(network.length,0,"Proof operations made network requests");

    let savedFilePair: { proof: Buffer; reference: Buffer; wrong: Buffer; number: number } | undefined;
    if (expectTestCopy) {
      const proof = fixture("file").toString();
      const {number, hash, receiptId} = JSON.parse(proof).payload.chain[0];
      const exact: ExplorerProofTarget = {kind:"file", number, hash, receiptId};
      const wrong: ExplorerProofTarget = {...exact, hash:"f".repeat(64)};
      const ticket = "00000000-0000-4000-8000-000000000010";
      const handoffPage = await context.newPage();
      const stage = async (target: ExplorerProofTarget, value: string) => {
        await handoffPage.goto(url);
        await handoffPage.evaluate(({key, ticket, value}) => sessionStorage.setItem(key,
          JSON.stringify({ticket, proof:value, at:Date.now()})), {key:FILE_HANDOFF_SLOT, ticket, value});
        await handoffPage.goto(new URL(verifierHandoffPath(target, ticket), url).href);
      };
      await stage(exact, proof);
      const match = handoffPage.getByTestId("file-explorer-match");
      await match.getByText(`Matches selected Explorer block #${number}`, {exact:true}).waitFor();
      assert.equal(await handoffPage.getByTestId("text-block-link-help").count(), 0, "File receipts must not show the build-link workflow");
      assert.equal(await handoffPage.getByTestId("button-replay").count(), 0);
      assert.equal(await handoffPage.getByTestId("file-block-hash").textContent(), hash);
      assert.equal(await handoffPage.evaluate(key => sessionStorage.getItem(key), FILE_HANDOFF_SLOT), null);
      assert.equal(new URL(handoffPage.url()).search, "", "The comparison can be reopened on the offline-cached URL");
      assert.equal(new URL(handoffPage.url()).hash, new URL(verifierHandoffPath(exact),url).hash,
        "Remove the single-use ticket without losing the selected block");
      await handoffPage.reload();
      assert.equal(await handoffPage.getByTestId("text-error").count(), 0, "A reload must not imply a failed handoff after the ticket was consumed");
      await stage(exact, proof);
      await match.waitFor();
      const pendingProofDownload = handoffPage.waitForEvent("download");
      await handoffPage.getByTestId("button-save-file-proof").click();
      const offlineProof = readFileSync((await (await pendingProofDownload).path())!);
      assert.equal(offlineProof.toString(), proof);
      const pendingReference = handoffPage.waitForEvent("download");
      await handoffPage.getByTestId("button-save-file-reference").click();
      const offlineReference = readFileSync((await (await pendingReference).path())!);
      assert.equal(offlineReference.toString(), fileReferenceText(exact));
      savedFilePair = { proof: offlineProof, reference: offlineReference, wrong: Buffer.from(fileReferenceText(wrong)), number };
      await stage(wrong, proof);
      await handoffPage.getByTestId("text-error").getByText(/different record than the selected Explorer block/).waitFor();
      assert.equal(await match.count(), 0, "A signed proof for a different block must not be shown as a match");
      const tampered = JSON.parse(proof);
      tampered.signature = (tampered.signature[0] === "0" ? "1" : "0") + tampered.signature.slice(1);
      await stage(exact, portableCanonical(tampered));
      await handoffPage.getByTestId("text-error").getByText(/issuer signature does not match/).waitFor();
      assert.equal(await match.count(), 0);
      await handoffPage.close();
    }

    await page.getByTestId("button-offline").click();
    await status("offline","ready offline");
    assert.deepEqual(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(
      r => ({scope:r.scope, script:r.active?.scriptURL}))), [{scope:url, script:new URL("offline-sw.js",url).href}]);
    await context.setOffline(true);
    server.close();
    server.closeAllConnections();
    await page.reload();
    await status("offline","ready offline");
    if (savedFilePair) {
      const before = network.length;
      const fileRef = page.getByTestId("input-file-reference");
      await fileRef.setInputFiles({ name: "saved.wlsblock", mimeType: "text/plain", buffer: savedFilePair.reference });
      await page.getByTestId("explorer-target").getByText(`Selected Explorer block #${savedFilePair.number}`, { exact: true }).waitFor();
      await select(savedFilePair.proof);
      await page.getByTestId("button-verify").click();
      await page.getByTestId("file-explorer-match").waitFor();
      await fileRef.setInputFiles({ name: "wrong.wlsblock", mimeType: "text/plain", buffer: savedFilePair.wrong });
      await page.getByTestId("button-verify").click();
      await error.getByText(/different record than the selected Explorer block/).waitFor();
      assert.equal(await page.getByTestId("file-explorer-match").count(), 0);
      await fileRef.setInputFiles({ name: "audit.wlsblock", mimeType: "text/plain", buffer: Buffer.from(JSON.stringify(audit)) });
      await page.getByRole("alert").getByText(/Choose the public WLS block reference/).waitFor();
      assert.equal(await page.getByTestId("button-verify").isDisabled(), true);
      await page.getByTestId("button-clear-file-reference").click();
      assert.equal(network.length, before, "Offline proof and public reference use only local files");
    }
    await build();
    assert.equal(await copyButton.count(), Number(expectTestCopy), "The test-copy tool must only appear in workspace Preview");
    if (expectTestCopy) {
      const pending = page.waitForEvent("download");
      await copyButton.click();
      const download = await pending;
      assert.equal(download.suggestedFilename(), "wls-altered-test-copy.wlsproof");
      const copy = readFileSync((await download.path())!);
      const expected = JSON.parse(fixture("build").toString());
      expected.claim.cycles++;
      assert.equal(copy.toString(), portableCanonical(expected), "Exactly one signed value changed; original signature and program preserved");
      await status("replay","match");
      await choose(download.suggestedFilename(),"application/json",copy);
      await page.getByTestId("button-verify").click();
      await error.getByText("The issuer signature does not match this proof.",{exact:true}).waitFor();
      await status("authenticity","not verified");
      assert.equal(await page.getByTestId("button-replay").isDisabled(),true);
      assert.equal(await page.getByTestId("button-audit").isDisabled(),true);
      assert.equal(await copyButton.count(),0);
      await build();
    }
    await select(fixture("file"));
    await page.getByTestId("button-verify").click();
    await status("inclusion","verified");
    assert.equal(await copyButton.count(),0);
    assert.equal(await page.getByTestId("button-replay").count(), 0);
    assert.equal(await page.getByTestId("button-audit").isEnabled(), true);
    // Suppress a reply from a real, isolated worker to exercise the app's host deadline.
    await page.evaluate(`(() => {
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        postMessage(data, options) {
          // Verification now has its own worker; freeze only replay's distinct protocol.
          if (data?.type === "verify" || data?.type === "pin") super.postMessage(data, options ?? []);
        }
        terminate() { document.documentElement.dataset.auditTerminated = "yes"; super.terminate(); }
      };
    })()`);
    await select(fixture("build"));
    await page.getByTestId("button-verify").click();
    await status("authenticity","verified");
    await page.locator("html").evaluate(element => { delete element.dataset.auditTerminated; });
    await page.getByTestId("button-replay").click();
    await status("replay","rejected");
    assert.equal(await page.locator("html").getAttribute("data-audit-terminated"),"yes");
    console.log(JSON.stringify({engine,version:browser.version(),viewport:"390x844",connectedNetwork:"blocked in page and worker; zero proof-operation requests",
      offline:"isolated cache served with host stopped; file and build verified; build replay matched",
      controls:"altered program rejected; file replay disabled; frozen worker terminated; audit omits identifiers, program and hashes"}));
  } finally {
    await browser?.close();
    if (website?.listening) website.close();
    website?.closeAllConnections();
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}

for (const engine of verifierEngines) {
  if (!selected || selected === "all" || selected === engine) await check(engine);
}
