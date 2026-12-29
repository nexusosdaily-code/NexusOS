import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { firefox, type BrowserContext, type Page } from "playwright-core";
import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Pool } from "pg";
import { EXAMPLE } from "./contract";
import type { startDemo } from "./server";
import { rtcBaseline } from "./rtc-baseline";

export async function browserChecks(fixture: Awaited<ReturnType<typeof startDemo>>, pool: Pool) {
  const checks: string[] = [], forbidden: string[] = [], pageErrors: string[] = [], workers: string[] = [], logs: string[] = [];
  const passed = (name: string) => { checks.push(name); console.log("PASS native", name); };
  const gtk = "/nix/store/08a6hlz448wb02rkp9g87mzyn6a0cp72-gtk+3-3.24.37";
  const libraries = execFileSync("ldd", [gtk + "/lib/libgtk-3.so.0"], { encoding: "utf8" })
    .split("\n").map(line => line.match(/=> (\/nix\/\S+)/)?.[1]).filter((x): x is string => !!x && !x.includes("-glibc-")).map(x => path.dirname(x));
  const browser = await firefox.launch({ headless: true,
    env: { ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME", "NIX_PATH", "NIX_CONFIG", "PLAYWRIGHT_BROWSERS_PATH"].filter(k => process.env[k]).map(k => [k, process.env[k]!])),
      LD_LIBRARY_PATH: [...new Set([...libraries, gtk + "/lib", "/nix/store/ibq9vbl17jk05jd50sjzllz84yhmzxr6-alsa-lib-1.2.8/lib",
        "/nix/store/bmi5znnqk4kg2grkrhk6py0irc8phf6l-gcc-14.2.1.20250322-lib/lib"])].join(":"),
      MOZ_DISABLE_CONTENT_SANDBOX: "1" },
    // Native engine fixture preferences: real ICE/DTLS, no STUN/TURN or
    // external interface. No application CSP or VM limit is changed.
    firefoxUserPrefs: { "network.manage-offline-status": false,
      "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true,
      "media.navigator.permission.fake": true,
      "media.peerconnection.ice.loopback": true, "media.peerconnection.ice.force_interface": "lo",
      "media.peerconnection.ice.default_address_only": false, "media.peerconnection.ice.no_host": false,
      "media.peerconnection.ice.obfuscate_host_addresses": false } });
  const contexts: BrowserContext[] = [];
  const request = async (page: Page, route: string, body?: unknown, owner?: string) => {
    const response = await page.request.fetch(fixture.base + "/demo-api/" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: fixture.base, "X-Demo-Owner": owner ?? "", "Content-Type": "application/json" },
      ...(body === undefined ? {} : { data: body }),
    });
    assert.equal(response.headers()["cache-control"], "no-store");
    return { status: response.status(), data: await response.json() };
  };
  async function session(actor: string, mobile = false) {
    const context = await browser.newContext({ serviceWorkers: "block", viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 980 }, acceptDownloads: true });
    // Firefox forces default-route-only ICE without media permission/capture.
    // Playwright Firefox cannot grant microphone permission. A native FAKE
    // audio source (test prefs above; no hardware) permits local enumeration.
    // It is never attached to the file connection or sent to another endpoint.
    await context.addInitScript(`globalThis.__fixtureMediaReady =
      navigator.mediaDevices.getUserMedia({audio:true}).then(stream => {
        globalThis.__fixtureAudio = stream;
      });`);
    contexts.push(context);
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.base) { forbidden.push(url.origin); return route.abort(); }
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("worker", worker => workers.push(worker.url()));
    page.on("console", message => { if (message.type() === "error") logs.push(message.text()); });
    await page.goto(fixture.base);
    await page.evaluate("globalThis.__fixtureMediaReady");
    await page.getByTestId("session-" + actor).click();
    await page.waitForFunction(name => document.querySelector(".session-current")?.textContent?.includes(name), actor);
    return { context, page };
  }
  const waitState = async (page: Page, id: string, state: string) =>
    page.locator(`[data-testid="operation-${id}"][data-state="${state}"]`).waitFor({ timeout: 25000 });
  async function offer(page: Page, name: string) {
    await page.evaluate("globalThis.__fixtureMediaReady");
    // Account restoration replaces the native input deliberately. Wait for the
    // restored owner before selecting, rather than writing into its old node.
    await page.waitForFunction(() => document.querySelector(".session-current")?.textContent?.includes("alice"));
    await page.getByTestId("file").setInputFiles("generated-artifacts/wls-file-demo/" + name);
    await page.getByTestId("permission").check(); await page.getByTestId("compile").click();
    await page.getByTestId("run").waitFor({ state: "visible" });
    await page.waitForFunction(() => !(document.querySelector('[data-testid="run"]') as HTMLButtonElement)?.disabled);
    await page.getByTestId("run").click();
    await page.locator('[data-testid^="operation-"]').filter({ hasText: name }).waitFor();
    const list = await request(page, "operations", undefined, "alice");
    const op = list.data.find((x: { name: string }) => x.name === name);
    assert(op); assert(op.cycles > 0); return op;
  }
  const directory = "generated-artifacts/wls-file-demo";
  await mkdir(directory, { recursive: true });
  const payload = Buffer.from(Array.from({ length: 65536 }, (_, i) => i % 251));
  for (const name of ["receipt-loss.bin", "inclusion-loss.bin", "corrupt.bin", "after-corruption.bin", "incomplete.bin", "cancel.bin", "retry.bin"])
    await writeFile(`${directory}/${name}`, payload);
  let bobNavigations = 0;
  try {
    const bob = await session("bob", true); bob.page.on("framenavigated", frame => { if (frame === bob.page.mainFrame()) bobNavigations++; });
    const alice = await session("alice");
    const mallory = await session("mallory");
    const baseline = await rtcBaseline(alice.page);
    assert(baseline.candidates > 0);
    assert.equal(baseline.received, "native-loopback-bytes");
    passed("native ICE/DTLS baseline delivered actual bytes without application signaling");
    assert.equal((await request(alice.page, "operations", undefined, "bob")).status, 409);
    assert.equal((await request(mallory.page, "operations", undefined, "mallory")).data.length, 0);
    assert.equal((await request(alice.page, "admit", { source: "emit 1", selection: { id: crypto.randomUUID(), recipient: "bob", name: "x", size: 1, digest: "a".repeat(64) }, permission: true }, "alice")).status, 400);
    passed("independent synthetic sessions, exact-account headers and unsupported program rejection");
    for (const fault of ["receipt", "inclusion"]) {
      const name = fault + "-loss.bin";
      const op = await offer(alice.page, name);
      assert.equal(op.state, "admitted"); assert.equal(op.receiptId, null); assert.equal(op.acknowledgedAt, null);
      await bob.page.getByTestId("accept-" + op.id).click();
      await waitState(bob.page, op.id, "verified");
      const privateBob = (await request(bob.page, "operations", undefined, "bob")).data.find((x: { id: string }) => x.id === op.id);
      assert(privateBob.ackToken);
      assert.equal((await request(alice.page, "ack/" + op.id, { token: privateBob.ackToken }, "alice")).status, 409);
      assert.equal((await request(mallory.page, "ack/" + op.id, { token: privateBob.ackToken }, "mallory")).status, 404);
      assert.equal((await request(bob.page, "ack/" + op.id, { token: "spoof" }, "bob")).status, 409);
      const downloadPromise = bob.page.waitForEvent("download");
      await bob.page.getByTestId("operation-" + op.id).getByRole("link").click();
      const download = await downloadPromise, downloaded = await download.path();
      assert(downloaded); assert.deepEqual(await readFile(downloaded), payload);
      assert.equal((await request(alice.page, "recover/" + op.id, {}, "alice")).status, 409);
      await bob.page.getByTestId("acknowledge-" + op.id).click();
      await waitState(alice.page, op.id, "acknowledged");
      await alice.page.getByTestId("fault").selectOption(fault);
      await alice.page.getByTestId("recover-" + op.id).click();
      await alice.page.getByTestId("error").waitFor();
      const afterFailure = (await request(alice.page, "operations", undefined, "alice")).data.find((x: { id: string }) => x.id === op.id);
      assert.equal(afterFailure.state, fault === "receipt" ? "acknowledged" : "receipted");
      const signalsBefore = (await pool.query("SELECT count(*)::int AS n FROM demo_signals WHERE operation=$1", [op.id])).rows[0].n;
      // Fresh browser page reconstructs durable acknowledgement, without the selected File or connection.
      await alice.page.reload();
      await waitState(alice.page, op.id, afterFailure.state);
      await alice.page.getByTestId("recover-" + op.id).click();
      await waitState(alice.page, op.id, "included");
      await waitState(bob.page, op.id, "included");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM demo_signals WHERE operation=$1", [op.id])).rows[0].n, signalsBefore);
      const included = (await request(alice.page, "operations", undefined, "alice")).data.find((x: { id: string }) => x.id === op.id);
      assert.equal(included.block.integrity, "checked_test_inclusion");
      await alice.page.getByTestId("inclusion-" + op.id).click();
      await alice.page.getByTestId("block-" + included.block.id).getByText(included.block.commitment, { exact: true }).waitFor();
      const publicView = JSON.stringify((await request(mallory.page, "blocks")).data);
      for (const secret of [op.id, op.name, op.digest, included.receiptId, privateBob.ackToken, "alice", "bob", EXAMPLE])
        assert(!publicView.includes(secret), "Public projection leaked private evidence");
      assert.equal((await request(alice.page, "admit", { source: EXAMPLE, selection: { id: op.id, recipient: op.recipient,
        name: "changed", size: op.size, digest: op.digest }, permission: true }, "alice")).status, 409);
      passed(`64 KiB real WLS worker/WebRTC delivery, explicit ack, ${fault} save failure and fresh-page recovery without resend`);
    }
    assert(workers.some(url => /worker.*\.js/.test(url)), "No native integrity worker observed");
    const nativeSignals = (await pool.query("SELECT body FROM demo_signals")).rows;
    assert(nativeSignals.some(({ body }) => typeof body.candidate === "string" && body.candidate.includes("127.0.0.1")));
    assert.equal(bobNavigations, 0);
    passed("already-open phone-width receiver, native emitted worker asset and loopback ICE, exact downloaded bytes");
    await alice.context.addInitScript(`(() => {
      const send = RTCDataChannel.prototype.send;
      globalThis.__corruptedChunks = 0;
      RTCDataChannel.prototype.send = function (data) {
        if (!globalThis.__corruptedChunks && (data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
          const original = ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
          const bytes = new Uint8Array(original);
          bytes[0] ^= 1; data = bytes; globalThis.__corruptedChunks++;
        }
        return send.call(this, data);
      };
    })();`);
    await alice.page.reload();
    const corrupt = await offer(alice.page, "corrupt.bin"); await bob.page.getByTestId("accept-" + corrupt.id).click();
    await bob.page.getByTestId("operation-" + corrupt.id).getByText("Received file failed size or integrity validation").waitFor({ timeout: 25000 });
    assert.equal(await alice.page.evaluate("globalThis.__corruptedChunks"), 1);
    const corruptEvidence = (await request(bob.page, "operations", undefined, "bob")).data.find((x: { id: string }) => x.id === corrupt.id);
    assert.equal(corruptEvidence.verifiedAt, null); assert.equal(corruptEvidence.acknowledgedAt, null);
    await bob.page.getByTestId("cancel-" + corrupt.id).click();
    passed("native corruption cannot become verified delivery, acknowledgement or recoverable receipt");
    await alice.context.close();
    const restoredAlice = await session("alice");
    const restored = await offer(restoredAlice.page, "after-corruption.bin");
    await bob.page.getByTestId("accept-" + restored.id).click(); await waitState(bob.page, restored.id, "verified");
    await bob.page.getByTestId("acknowledge-" + restored.id).click(); await waitState(restoredAlice.page, restored.id, "acknowledged");
    await restoredAlice.page.getByTestId("recover-" + restored.id).click(); await waitState(restoredAlice.page, restored.id, "included");
    await restoredAlice.context.close();
    passed("a clean new operation succeeds after rejected native corruption");
    const interruptedAlice = await session("alice");
    await interruptedAlice.page.evaluate(`(() => {
      const send = RTCDataChannel.prototype.send;
      globalThis.__partialChunks = 0;
      RTCDataChannel.prototype.send = function(data) {
        if (typeof data !== "string") {
          if (globalThis.__partialChunks++) return;
          send.call(this, data);
          queueMicrotask(() => this.close());
          return;
        }
        return send.call(this, data);
      };
    })();`);
    const incomplete = await offer(interruptedAlice.page, "incomplete.bin");
    await bob.page.getByTestId("accept-" + incomplete.id).click();
    await bob.page.getByTestId("operation-" + incomplete.id).getByText(/Peer closed the transfer|Peer connection failed|Data channel failed/).waitFor({ timeout: 25000 });
    assert(Number(await interruptedAlice.page.evaluate("globalThis.__partialChunks")) >= 1);
    const partial = (await request(bob.page, "operations", undefined, "bob")).data.find((x: { id: string }) => x.id === incomplete.id);
    assert.equal(partial.verifiedAt, null); assert.equal(partial.acknowledgedAt, null); assert.equal(partial.receiptId, null);
    assert.equal((await request(bob.page, "recover/" + incomplete.id, {}, "bob")).status, 409);
    await bob.page.getByTestId("cancel-" + incomplete.id).click();
    await interruptedAlice.context.close();
    passed("native mid-file channel closure cannot fabricate integrity, acknowledgement or receipt");
    const retryAlice = await session("alice");
    const cancelled = await offer(retryAlice.page, "cancel.bin");
    await retryAlice.context.close(); // Real sender disconnect, offer remains only an offer.
    await bob.page.getByTestId("cancel-" + cancelled.id).click();
    assert.equal((await request(bob.page, "recover/" + cancelled.id, {}, "bob")).status, 409);
    const finalAlice = await session("alice");
    const retry = await offer(finalAlice.page, "retry.bin");
    await bob.page.getByTestId("accept-" + retry.id).click(); await waitState(bob.page, retry.id, "verified");
    await bob.page.getByTestId("acknowledge-" + retry.id).click(); await waitState(finalAlice.page, retry.id, "acknowledged");
    await finalAlice.page.getByTestId("recover-" + retry.id).click(); await waitState(finalAlice.page, retry.id, "included");
    passed("disconnect/cancellation preserves pending truth; clean new-operation retry delivers and includes once");
    await finalAlice.page.getByTestId("session-mallory").click();
    await finalAlice.page.waitForFunction(() => document.querySelector(".session-current")?.textContent?.includes("mallory"));
    assert.equal(await finalAlice.page.locator('[data-testid^="operation-"]').count(), 0);
    assert(!(await finalAlice.page.textContent("body"))?.includes(retry.name));
    assert.equal((await request(finalAlice.page, "recover/" + retry.id, {}, "alice")).status, 409);
    passed("account switch closes local transfers, hides participant evidence and rejects old-owner recovery");
    await bob.page.screenshot({ path: `${directory}/mobile.png`, fullPage: true });
    await finalAlice.page.screenshot({ path: `${directory}/desktop.png`, fullPage: true });
    assert(await bob.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile horizontal overflow");
    passed("mobile/desktop controls render without horizontal overflow; automated viewport only");
    // Native worker fetch and WebSocket, not debugger-only CSP evaluation.
    let arrivals = 0;
    const sentinel = createServer((_req, res) => { arrivals++; res.end("unexpected"); });
    sentinel.on("upgrade", (_req, socket) => { arrivals++; socket.destroy(); });
    await new Promise<void>(r => sentinel.listen(0, "127.0.0.1", r));
    try {
      const other = `http://127.0.0.1:${(sentinel.address() as { port: number }).port}`;
      const workerProbe = async (fetchUrl: string, ws: string) => bob.page.evaluate(({ fetchUrl, ws }) => new Promise(resolve => {
        const worker = new Worker("/network-probe.js");
        worker.onmessage = event => { resolve(event.data); worker.terminate(); };
        worker.postMessage({ fetch: fetchUrl, ws });
      }), { fetchUrl, ws });
      const blocked = await workerProbe(other, other.replace("http:", "ws:"));
      assert.deepEqual(blocked, { fetchResult: "rejected", wsResult: "rejected" }); assert.equal(arrivals, 0);
      const sensitive = await workerProbe(fixture.base + "/network-probe.js", fixture.base.replace("http:", "ws:") + "/probe");
      assert.deepEqual(sensitive, { fetchResult: "allowed", wsResult: "rejected" });
      passed("native worker CSP rejects cross-origin fetch/socket with working same-origin fetch control; OS namespace has no external interface");
    } finally { sentinel.closeAllConnections(); await new Promise<void>(r => sentinel.close(() => r())); }
    assert.deepEqual(forbidden, []); assert.deepEqual(pageErrors, []);
    return { checks, engine: "Firefox", version: browser.version(), workers: workers.length,
      namespace: "only lo; no provider credentials; socket-only disposable PostgreSQL", skipped: [],
      limits: ["Linux Firefox only; Chromium has no loopback candidate baseline in this namespace", "Test-only fake audio enables Firefox loopback enumeration; no hardware capture or audio transport",
        "No physical phone evidence for this WLS demo", "Receiver assertions are authenticated, not remote attestation", "Test inclusion is not external settlement or consensus"] };
  } catch (error) {
    const pages = [];
    for (const context of contexts) for (const page of context.pages()) {
      pages.push(await page.textContent("body").catch(() => "unavailable"));
    }
    await writeFile(`${directory}/failure.json`, JSON.stringify({ pages, logs, workers, pageErrors,
      signals: (await pool.query("SELECT * FROM demo_signals")).rows }, null, 2));
    throw error;
  } finally {
    await Promise.all(contexts.map(c => c.close())); await browser.close();
  }
}
