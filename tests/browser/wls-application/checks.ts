import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { firefox, type BrowserContext, type Page } from "playwright-core";
import type { Pool } from "pg";
import { rtcBaseline } from "../../demo/wls-file/rtc-baseline";

async function decodeReceiveQr(page: Page) {
  if (await page.getByRole("button", { name: "Show QR code" }).isVisible())
    await page.getByRole("button", { name: "Show QR code" }).click();
  const canvas = page.getByRole("img", { name: "Receive invitation QR code" });
  await canvas.waitFor();
  const selector = 'canvas[aria-label="Receive invitation QR code"]';
  await page.waitForFunction((query) => {
    const target = document.querySelector<HTMLCanvasElement>(query);
    const ctx = target?.getContext("2d");
    if (!target || !ctx) return false;
    const pixels = ctx.getImageData(0, 0, target.width, target.height).data;
    return pixels[3] === 255 && pixels.some((value, index) => index % 4 === 0 && value === 0 && pixels[index + 3] === 255);
  }, selector);
  return canvas.evaluate(target => (window as unknown as {
    __fixtureDecodeReceiveQr: (canvas: HTMLCanvasElement) => Promise<string>;
  }).__fixtureDecodeReceiveQr(target as HTMLCanvasElement));
}

export async function applicationBrowserChecks(fixture: {
  base: string; ids: { alice: string; bob: string; other: string }; wave: string; reverseWave: string;
  fault: (value: "none" | "receipt" | "inclusion") => void; pool: Pool;
  omitRecipientOperation: (id?: string) => void;
  disruptSignal: (id: string) => { offer: number; answer: number };
}) {
  const checks: string[] = [], forbidden: string[] = [], pageErrors: string[] = [], workers: string[] = [];
  const contexts: BrowserContext[] = [], pages: Page[] = [];
  const pass = (message: string) => { checks.push(message); console.log("PASS application", message); };
  const gtk = "/nix/store/08a6hlz448wb02rkp9g87mzyn6a0cp72-gtk+3-3.24.37";
  const libs = execFileSync("ldd", [gtk + "/lib/libgtk-3.so.0"], { encoding: "utf8" }).split("\n")
    .map(line => line.match(/=> (\/nix\/\S+)/)?.[1]).filter((x): x is string => !!x && !x.includes("-glibc-")).map(x => path.dirname(x));
  const browser = await firefox.launch({ headless: true, env: {
    ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME", "NIX_PATH", "NIX_CONFIG", "PLAYWRIGHT_BROWSERS_PATH"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]!])),
    LD_LIBRARY_PATH: [...new Set([...libs, gtk + "/lib", "/nix/store/ibq9vbl17jk05jd50sjzllz84yhmzxr6-alsa-lib-1.2.8/lib",
      "/nix/store/bmi5znnqk4kg2grkrhk6py0irc8phf6l-gcc-14.2.1.20250322-lib/lib"])].join(":"),
    MOZ_DISABLE_CONTENT_SANDBOX: "1",
  }, firefoxUserPrefs: { "network.manage-offline-status": false, "media.navigator.streams.fake": true,
    "media.navigator.permission.disabled": true, "media.navigator.permission.fake": true,
    "media.peerconnection.ice.loopback": true, "media.peerconnection.ice.force_interface": "lo",
    "media.peerconnection.ice.default_address_only": false, "media.peerconnection.ice.no_host": false,
    "media.peerconnection.ice.obfuscate_host_addresses": false } });
  async function session(actor: keyof typeof fixture.ids, mobile = false) {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 980 } });
    contexts.push(context);
    await context.addInitScript(`globalThis.__fixtureMediaReady=navigator.mediaDevices.getUserMedia({audio:true}).then(stream=>{globalThis.__fixtureAudio=stream;});`);
    await context.addInitScript(`Object.defineProperty(navigator, "share", { configurable:true, value: async payload => { globalThis.__fixtureShare=payload; } });`);
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.base) { forbidden.push(url.origin); return route.abort(); }
      return route.continue();
    });
    const page = await context.newPage(); pages.push(page);
    page.setDefaultTimeout(15_000);
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("worker", worker => workers.push(worker.url()));
    await page.goto(fixture.base); await page.evaluate("globalThis.__fixtureMediaReady");
    await page.getByTestId("identity-" + actor).click(); await page.getByTestId("wls-recipient").waitFor();
    return { page, context };
  }
  async function request(page: Page, action: string, actor: string, body?: unknown, expected = actor) {
    const response = await page.request.fetch(fixture.base + "/api/wls/files/" + action, {
      method: body === undefined ? "GET" : "POST", headers: { Origin: fixture.base, "X-WLS-Owner": expected, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { data: body }),
    });
    return { status: response.status(), data: await response.json() };
  }
  const waitState = (page: Page, id: string, state: string) =>
    page.locator(`[data-testid="wls-operation-${id}"][data-state="${state}"]`).waitFor({ timeout: 25000 });
  async function openAs(page: Page, url: string, actor: keyof typeof fixture.ids) {
    await page.goto(url);
    await page.evaluate("globalThis.__fixtureMediaReady");
    await page.getByTestId("identity-" + actor).click();
    await page.getByTestId("wls-recipient").waitFor();
  }
  const bytes = Buffer.from(Array.from({ length: 64 * 1024 }, (_, index) => index % 251));
  await mkdir("generated-artifacts/wls-application", { recursive: true });
  await writeFile("generated-artifacts/wls-application/synthetic.bin", bytes);
  async function offer(page: Page, viaInvite = false, filePath = "generated-artifacts/wls-application/synthetic.bin") {
    if (!viaInvite) {
      await page.getByRole("button", { name: "Browse directory" }).click();
      await page.getByRole("listitem").filter({ hasText: "synthetic-recipient" }).getByRole("button", { name: "Select" }).click();
      assert.equal(await page.getByTestId("wls-recipient").inputValue(), fixture.wave);
    }
    await page.getByTestId("wls-compile").click();
    await page.getByTestId("wls-bytecode").waitFor();
    await page.getByTestId("wls-file").setInputFiles(filePath);
    await page.getByTestId("wls-permission").check();
    await page.waitForFunction(() => !(document.querySelector('[data-testid="wls-run"]') as HTMLButtonElement)?.disabled);
    const response = page.waitForResponse(r => r.url().endsWith("/api/wls/files/admit") && r.request().method() === "POST");
    await page.getByTestId("wls-run").click(); const admitted = await response;
    assert.equal(admitted.status(), 200); const operation = await admitted.json();
    assert(operation.cycles > 0); assert.equal(operation.profile, "WLS-CORE/1");
    if (viaInvite) assert.equal(typeof admitted.request().postDataJSON().invite, "string");
    return operation;
  }
  try {
    const bob = await session("bob", true), originalReceiverUrl = bob.page.url();
    const alice = await session("alice"), other = await session("other");
    const baseline = await rtcBaseline(alice.page); assert(baseline.candidates > 0);
    assert.equal(baseline.received, "native-loopback-bytes"); pass("native ICE/DTLS baseline and independent real application workspace sessions");
    assert.equal((await request(other.page, "operations", fixture.ids.other, undefined, fixture.ids.alice)).status, 409);
    const issuing = bob.page.waitForResponse(response => response.url().endsWith("/api/wls/files/invites/issue"));
    await bob.page.getByRole("button", { name: "Create receive link" }).click();
    const inviteResponse = await issuing;
    assert.equal(inviteResponse.status(), 200);
    const { token } = await inviteResponse.json();
    await bob.page.getByRole("button", { name: "Share invitation link" }).click();
    const receiveUrl = await bob.page.evaluate<string>("globalThis.__fixtureShare.url");
    assert.equal(receiveUrl, `${fixture.base}/workspace/wls-files#wls-invite-v1=${token}`);
    const decodedReceiveUrl = await decodeReceiveQr(bob.page);
    assert.equal(decodedReceiveUrl, receiveUrl);
    assert.equal(await alice.page.getByTestId("wls-recipient").inputValue(), "");
    await openAs(alice.page, decodedReceiveUrl, "alice");
    assert.equal(new URL(alice.page.url()).hash, "");
    await alice.page.getByRole("button", { name: "Use this recipient" }).click();
    assert.equal(await alice.page.getByTestId("wls-recipient").inputValue(), fixture.wave);
    assert.equal(await alice.page.getByTestId("wls-permission").isChecked(), false);
    assert.equal(await bob.page.locator('[data-testid^="wls-operation-"]').count(), 0);
    pass("QR image decodes to the exact shared receive link; opening it sets no consent and sends nothing");
    for (const fault of ["receipt", "inclusion"] as const) {
      const operation = await offer(alice.page, fault === "receipt");
      if (fault === "inclusion") {
        await alice.page.getByTestId("wls-request-status").getByRole("button", { name: "Share invitation link" }).click();
        const sendUrl = await alice.page.evaluate<string>("globalThis.__fixtureShare.url");
        assert.equal(sendUrl, `${fixture.base}/workspace/wls-files#wls-request-v1=${operation.id}`);
        const incoming = (actor: string, page: Page) => request(page, "incoming/" + operation.id, actor);
        assert.equal((await incoming(fixture.ids.alice, alice.page)).status, 404);
        assert.equal((await incoming(fixture.ids.other, other.page)).status, 404);
        await openAs(other.page, sendUrl, "other");
        await other.page.getByText("This invitation couldn’t be opened.", { exact: false }).waitFor();
        assert.equal(await other.page.getByTestId("wls-operation-" + operation.id).count(), 0);
        // Force the focused read rather than letting the bounded activity list
        // supply this exact record. The rest of the real API stays in use.
        fixture.omitRecipientOperation(operation.id);
        await openAs(bob.page, sendUrl, "bob");
        await bob.page.getByRole("region", { name: "Incoming invitation" }).getByTestId("wls-operation-" + operation.id).waitFor();
        const focused = await incoming(fixture.ids.bob, bob.page);
        assert.equal(focused.status, 200);
        assert.equal(focused.data.state, "requested");
        assert.equal((await fixture.pool.query("SELECT count(*)::int AS n FROM wls_file_signals WHERE operation_id=$1", [operation.id])).rows[0].n, 0);
        fixture.omitRecipientOperation();
        pass("directory-built outgoing link opens one private request without accepting it; wrong accounts see nothing");
      }
      const disrupted = fault === "receipt" ? fixture.disruptSignal(operation.id) : undefined;
      if (!disrupted) await bob.page.getByTestId("wls-accept-" + operation.id).click();
      else {
        await Promise.all([
          alice.page.waitForResponse(r => r.url().endsWith("/signal/" + operation.id) && r.status() === 503, { timeout: 6000 }),
          alice.page.waitForResponse(r => r.url().endsWith("/signal/" + operation.id) &&
            r.request().postDataJSON()?.type === "offer" && r.status() === 200, { timeout: 6000 }),
          bob.page.waitForResponse(r => r.url().endsWith("/signal/" + operation.id) &&
            r.request().postDataJSON()?.type === "answer" && disrupted.answer === 2 && r.status() === 200, { timeout: 9000 }),
          bob.page.getByTestId("wls-accept-" + operation.id).click(),
        ]);
        assert.equal(disrupted.offer, 2);
        assert.equal(disrupted.answer, 2);
        const stored = await fixture.pool.query(`SELECT body->>'type' AS kind, count(*)::int AS copies
          FROM wls_file_signals WHERE operation_id=$1 AND body ? 'type' GROUP BY 1 ORDER BY 1`, [operation.id]);
        assert.deepEqual(stored.rows, [{ kind: "answer", copies: 1 }, { kind: "offer", copies: 1 }]);
        pass("WLS retried a lost offer and answer confirmation without duplicating stored signaling");
      }
      await waitState(bob.page, operation.id, "verified");
      if (fault === "receipt") assert.equal(bob.page.url(), originalReceiverUrl);
      const download = bob.page.waitForEvent("download");
      await bob.page.getByTestId("wls-download-" + operation.id).click();
      const received = await download;
      const saved = "generated-artifacts/wls-application/" + fault + "-received.bin";
      await received.saveAs(saved); assert.deepEqual(await readFile(saved), bytes);
      const privateRow = (await request(bob.page, "operations", fixture.ids.bob)).data.find((x: { id: string }) => x.id === operation.id);
      assert.equal((await request(alice.page, "ack/" + operation.id, fixture.ids.alice, { token: privateRow.ackToken })).status, 409);
      assert.equal((await request(other.page, "recover/" + operation.id, fixture.ids.other, {})).status, 404);
      await bob.page.getByTestId("wls-ack-" + operation.id).click(); await waitState(alice.page, operation.id, "acknowledged");
      const count = async () => Number((await fixture.pool.query("SELECT count(*)::int AS n FROM wls_file_signals WHERE operation_id=$1", [operation.id])).rows[0].n);
      const signals = await count(); fixture.fault(fault);
      await Promise.all([
        alice.page.waitForResponse(r => r.url().includes("/recover/") && r.status() === 503),
        alice.page.getByTestId("wls-recover-" + operation.id).click(),
      ]);
      await alice.page.getByTestId("wls-error").waitFor();
      const retained = (await fixture.pool.query("SELECT body FROM wls_file_operations WHERE id=$1", [operation.id])).rows[0].body;
      assert.equal(retained.state, fault === "receipt" ? "acknowledged" : "receipted");
      await alice.page.reload(); await alice.page.evaluate("globalThis.__fixtureMediaReady");
      await alice.page.getByTestId("identity-alice").click();
      await alice.page.getByTestId("wls-recover-" + operation.id).click(); await waitState(alice.page, operation.id, "included");
      assert.equal(await count(), signals);
      const included = (await request(alice.page, "operations", fixture.ids.alice)).data.find((x: { id: string }) => x.id === operation.id);
      assert.equal(included.block.integrity, "linkage_checked");
      const explorerResponse = await alice.page.request.get(fixture.base + "/api/explorer/blocks/" + included.block.id);
      assert.equal(explorerResponse.status(), 200);
      const explorer = (await explorerResponse.json()).block;
      assert.equal(explorer.kind, "wls_file"); assert.equal(explorer.integrity, "public_linkage_checked");
      assert.equal(explorer.receiptId, included.receiptId);
      const publicRecords = await request(alice.page, "blocks", fixture.ids.alice);
      const projection = JSON.stringify(publicRecords.data);
      for (const secret of [fixture.ids.alice, fixture.ids.bob, fixture.wave, "synthetic.bin", operation.digest, token])
        assert(!projection.includes(secret));
      await alice.page.getByTestId("wls-refresh").click(); await waitState(alice.page, operation.id, "included");
      pass(`64 KiB actual application transfer, exact bytes, explicit acknowledgement and ${fault} failure recovery without resend`);
      if (fault === "inclusion") {
        const url = `${fixture.base}/workspace/wls-files#wls-receipt-v1=${explorer.receiptId}`;
        const unavailable = await request(other.page, "receipts/" + explorer.receiptId, fixture.ids.other);
        assert.deepEqual(unavailable, { status: 404, data: { error: "WLS file receipt unavailable" } });
        const signedOut = await fetch(`${fixture.base}/api/wls/files/receipts/${explorer.receiptId}`);
        assert.equal(signedOut.status, 401);
        // The exact receipt still opens when the general list omits it.
        fixture.omitRecipientOperation(operation.id);
        for (const page of [alice.page, bob.page, other.page]) await page.evaluate(target => location.assign(target), url);
        for (const { page } of [alice, bob]) {
          const evidence = page.getByRole("region", { name: "WLS file receipt evidence" });
          const exact = evidence.getByTestId("wls-operation-" + operation.id);
          await exact.getByText(explorer.receiptId, { exact: true }).waitFor();
          assert.equal(await exact.locator("details").evaluate((element: HTMLDetailsElement) => element.open), true);
          assert.equal(await evidence.getByText("It does not store the file.", { exact: false }).isVisible(), true);
          assert.equal(await page.getByTestId("wls-operation-" + operation.id).count(), 1);
        }
        const denied = other.page.getByRole("region", { name: "WLS file receipt evidence" });
        await denied.getByText("Only the sender or recipient can open it.", { exact: false }).waitFor();
        assert.equal(await denied.getByTestId("wls-operation-" + operation.id).count(), 0);
        fixture.omitRecipientOperation();
        pass("exact private receipt opens for both participants, not other accounts, without relying on recent activity");
      }
    }
    // Same pair, opposite roles, then back again. Use the actual URL behind
    // each receive QR. Decoding its pixels here does not exercise a physical camera.
    const priorInvite = await request(alice.page, "invites/resolve", fixture.ids.alice, { token });
    assert.equal(priorInvite.status, 404, "The first used QR must not start another transfer");
    const freshReceiveTransfer = async (sender: "alice" | "bob", localBytes: Buffer) => {
      const receiver = sender === "alice" ? "bob" : "alice";
      const senderPage = sender === "alice" ? alice.page : bob.page;
      const receiverPage = receiver === "alice" ? alice.page : bob.page;
      const recipientAddress = receiver === "alice" ? fixture.reverseWave : fixture.wave;
      const issuance = receiverPage.waitForResponse(response => response.url().endsWith("/api/wls/files/invites/issue"), { timeout: 6000 });
      await receiverPage.getByRole("button", { name: /^(Create|Replace) receive link$/ }).click();
      const issued = await issuance;
      assert.equal(issued.status(), 200);
      await receiverPage.getByRole("region", { name: "WLS file invitations" })
        .getByRole("button", { name: "Share invitation link" }).click();
      const link = await receiverPage.evaluate<string>("globalThis.__fixtureShare.url");
      assert.equal(link, `${fixture.base}/workspace/wls-files#wls-invite-v1=${(await issued.json()).token}`);
      const decoded = await decodeReceiveQr(receiverPage);
      assert.equal(decoded, link);
      assert.equal(new URL(senderPage.url()).pathname, "/workspace/wls-files");
      const documentStart = await senderPage.evaluate(() => performance.timeOrigin);
      await senderPage.evaluate(url => window.location.assign(url), decoded);
      await senderPage.getByRole("button", { name: "Use this recipient" }).click({ timeout: 6000 });
      assert.equal(await senderPage.evaluate(() => performance.timeOrigin), documentStart);
      assert.equal(new URL(senderPage.url()).hash, "");
      assert.equal(await senderPage.getByTestId("wls-recipient").inputValue(), recipientAddress);
      const sourcePath = `generated-artifacts/wls-application/${sender}-qr-transfer.bin`;
      await writeFile(sourcePath, localBytes);
      const operation = await offer(senderPage, true, sourcePath);
      assert.equal(operation.senderId, fixture.ids[sender]);
      assert.equal(operation.recipientId, fixture.ids[receiver]);
      await receiverPage.getByTestId("wls-accept-" + operation.id).click();
      await waitState(receiverPage, operation.id, "verified");
      const [download] = await Promise.all([
        receiverPage.waitForEvent("download"),
        receiverPage.getByTestId("wls-download-" + operation.id).click(),
      ]);
      assert.deepEqual(await readFile(await download.path()), localBytes);
      await receiverPage.getByTestId("wls-ack-" + operation.id).click();
      await waitState(senderPage, operation.id, "acknowledged");
      return operation.id;
    };
    const reversed = await freshReceiveTransfer("bob", Buffer.from("fresh QR: reverse direction"));
    const back = await freshReceiveTransfer("alice", Buffer.from("fresh QR: original direction again"));
    assert.notEqual(reversed, back);
    pass("same pair reversed and returned to the original direction using fresh QR links, exact bytes and separate acknowledgements");
    const cancelled = await offer(alice.page);
    await waitState(bob.page, cancelled.id, "requested");
    await alice.page.getByTestId("wls-cancel-" + cancelled.id).click();
    await waitState(bob.page, cancelled.id, "cancelled");
    assert.equal(Number((await fixture.pool.query("SELECT count(*)::int AS n FROM wls_file_signals WHERE operation_id=$1", [cancelled.id])).rows[0].n), 0);
    assert.equal((await request(bob.page, "accept/" + cancelled.id, fixture.ids.bob, {})).status, 409);
    const interrupted = await offer(alice.page);
    await bob.page.getByTestId("wls-accept-" + interrupted.id).click();
    await waitState(bob.page, interrupted.id, "verified");
    await bob.page.getByTestId("wls-ack-" + interrupted.id).waitFor();
    await bob.page.reload(); await bob.page.evaluate("globalThis.__fixtureMediaReady");
    await bob.page.getByTestId("identity-bob").click();
    await waitState(bob.page, interrupted.id, "verified");
    assert.equal(await bob.page.getByTestId("wls-ack-" + interrupted.id).count(), 0);
    assert.equal(await bob.page.getByTestId("wls-download-" + interrupted.id).count(), 0);
    assert.equal((await request(bob.page, "recover/" + interrupted.id, fixture.ids.bob, {})).status, 409);
    await bob.page.getByTestId("wls-cancel-" + interrupted.id).click();
    await waitState(alice.page, interrupted.id, "cancelled");
    for (const { id } of [cancelled, interrupted]) {
      const row = (await fixture.pool.query("SELECT body FROM wls_file_operations WHERE id=$1", [id])).rows[0].body;
      assert.equal(row.acknowledgedAt, null);
      assert.equal(row.receiptId, null);
      assert.equal(row.block, null);
    }
    pass("requested transfer cancellation and pre-acknowledgement receiver reload produced no false success or record");
    assert(workers.some(url => url.includes("p2p-integrity.worker")), "Native emitted integrity worker required");
    await alice.page.screenshot({ path: "generated-artifacts/wls-application/desktop.png", fullPage: true });
    await bob.page.screenshot({ path: "generated-artifacts/wls-application/mobile.png", fullPage: true });
    for (const page of [alice.page, bob.page]) {
      const overflow = await page.evaluate(() => [...document.querySelectorAll("*")].filter(element =>
        element.getBoundingClientRect().right > innerWidth + 1).slice(0, 20).map(element => ({
          tag: element.tagName, className: element.className, width: element.getBoundingClientRect().width,
        })));
      const dimensions = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth, x: scrollX, body: document.body.getBoundingClientRect().toJSON() }));
      assert(dimensions.scroll <= dimensions.width, "Horizontal overflow " + JSON.stringify({ dimensions, overflow }));
    }
    await alice.page.getByTestId("identity-other").click(); await alice.page.getByTestId("wls-recipient").waitFor();
    assert.equal(await alice.page.locator('[data-testid^="wls-operation-"]').count(), 0);
    assert.equal((await request(alice.page, "operations", fixture.ids.other, undefined, fixture.ids.alice)).status, 409);
    assert.deepEqual(forbidden, []); assert.deepEqual(pageErrors, []);
    pass("native worker, mobile/desktop layout, owner switching and zero external HTTP destinations");
    return { status: "passed", checks, forbidden, pageErrors, workers,
      limits: ["Firefox native fixture with fake audio only for loopback permission; no audio transport or physical device",
        "Application routes and service with disposable authentication, accounts and PostgreSQL; no live funds or production records",
        "Internal record linkage is not external settlement or independent consensus"] };
  } catch (error) {
    await writeFile("generated-artifacts/wls-application/failure.json", JSON.stringify({ checks, forbidden, pageErrors, workers,
      pages: await Promise.all(pages.filter(page => !page.isClosed()).map(page =>
        page.locator("body").innerText({ timeout: 2000 }).catch(() => "(page unavailable)"))) }, null, 2));
    throw error;
  } finally { await Promise.all(contexts.map(context => context.close())); await browser.close(); }
}
