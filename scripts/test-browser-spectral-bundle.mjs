import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright-core";
import { originalAmount, changedAmount, amountsByInput } from "../tests/browser/spectral-bundle/amounts.mjs";
import { bundleEvidence } from "../tests/browser/adapter-evidence.mjs";

// No server/* imports, database, application startup, credentials or providers.
const serve = process.argv.slice(2).includes("--serve");
assert.deepEqual(process.argv.slice(2), serve ? ["--serve"] : []);
const root = path.resolve("tests/browser/spectral-bundle");
const built = await build({
  configFile: false, envFile: false, root, plugins: [react()],
  resolve: { alias: [
    { find: "@/hooks/use-auth", replacement: path.join(root, "auth.ts") },
    { find: "@/hooks/use-toast", replacement: path.join(root, "toast.ts") },
    { find: "@", replacement: path.resolve("client/src") },
    { find: "@shared", replacement: path.resolve("shared") },
  ] },
  build: { write: false, minify: false },
  logLevel: "warn",
});
const assets = new Map(built.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset" ? asset.source : asset.code,
]));
const forbidden = [], requests = [], deliveries = [], ledger = new Map();
const startingUnits = 100_000_000_000n;
const repeatedLossCount = 2;
const balances = new Map();
let remainingFaults = repeatedLossCount;
let confirmationFault = "truncated";
const mismatchedRequestId = "00000000-0000-4000-8000-000000000001";
function reset(faultCount, fault) {
  forbidden.length = requests.length = deliveries.length = 0;
  ledger.clear();
  balances.clear();
  remainingFaults = faultCount;
  confirmationFault = fault;
}
function json(response, data) {
  response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://fixture.invalid");
    if (url.pathname === "/favicon.ico" && request.method === "GET") {
      response.writeHead(204).end();
      return;
    }
    const account = /(?:^|; )fixture-account=(synthetic-[ab])(?:;|$)/.exec(request.headers.cookie ?? "")?.[1];
    if (url.pathname === "/" && request.method === "GET") {
      const selected = url.searchParams.get("account") ?? "synthetic-a";
      assert.ok(["synthetic-a", "synthetic-b"].includes(selected));
      response.setHeader("Set-Cookie", `fixture-account=${selected}; HttpOnly; SameSite=Strict; Path=/`);
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Content-Type", "text/html");
      // No network outside this fixture, even if an imported dependency changes.
      response.setHeader("Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'");
      response.end(assets.get("/index.html"));
      return;
    }
    if (url.pathname.startsWith("/assets/") && assets.has(url.pathname) && request.method === "GET") {
      response.setHeader("Content-Type", url.pathname.endsWith(".css") ? "text/css" : "application/javascript");
      response.end(assets.get(url.pathname));
      return;
    }
    assert.ok(account, "Synthetic account cookie required");
    if (url.pathname === "/api/wallet" && request.method === "GET") {
      json(response, { balance: String(Number(balances.get(account) ?? startingUnits) / 1e8) });
      return;
    }
    if (url.pathname === "/api/spectral-bundles" && request.method === "GET") {
      json(response, [...ledger.values()].filter(row => row.account === account).map(row => row.result.bundle));
      return;
    }
    if (url.pathname === "/api/spectral-bundles/create" && request.method === "POST") {
      let text = "";
      for await (const chunk of request) {
        text += chunk;
        assert.ok(text.length < 2048);
      }
      const body = JSON.parse(text);
      assert.deepEqual(Object.keys(body).sort(), ["confirmPublic", "idempotencyKey", "nxtAmount", "runesAmount", "satsAmount"]);
      assert.equal(body.confirmPublic,true);
      assert.match(body.idempotencyKey, /^[0-9a-f-]{36}$/);
      const amount = amountsByInput.get(body.nxtAmount);
      assert.ok(amount, "Only predefined synthetic amounts are supported");
      assert.equal(body.satsAmount, 0);
      assert.equal(body.runesAmount, 0);
      requests.push({ account, ...body });
      const key = `${account}:${body.idempotencyKey}`;
      let row = ledger.get(key);
      if (!row) {
        const index = ledger.size + 1;
        const bundle = {
          id: `synthetic-bundle-${index}`, nxtLocked: amount.locked, runesLocked: 0, satsLocked: 0,
          totalSatsEq: amount.satsEquivalent, totalUsdValue: amount.usdValue, wnusdMinted: amount.minted,
          colRatioPct: "150", btcUsdAtMint: "66000", psiChannel: "synthetic-channel",
          status: "active", createdAt: "2026-01-01T00:00:00.000Z",
        };
        const result = {
          ok: true, requestId: body.idempotencyKey, bundle, positionId: `synthetic-position-${index}`,
          receiptId: `synthetic-receipt-${index}`, wnusdMinted: amount.minted, psiChannel: "synthetic-channel",
        };
        result.publicEvidence=bundleEvidence(body.idempotencyKey,String(amount.units));
        result.verification={commitment:result.publicEvidence.record.sourceCommitment};
        row = { account, result, debit: amount.units, position: { id: result.positionId, bundleId: bundle.id },
          receipt: { id: result.receiptId, bundleId: bundle.id, positionId: result.positionId } };
        ledger.set(key, row);
        balances.set(account, (balances.get(account) ?? startingUnits) - amount.units);
      }
      assert.equal(row.debit, amount.units, "An intent cannot be reused for a different amount");
      let result = row.result;
      if (account === "synthetic-a" && remainingFaults > 0) {
        remainingFaults--;
        if (confirmationFault === "wrong request ID") {
          // Corrupt only the delivered identity, never the committed row.
          result = { ...row.result, requestId: mismatchedRequestId };
        } else {
          // Send headers and part of the confirmation so Chromium cannot
          // transparently retry the POST.
          const body = JSON.stringify(row.result);
          response.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" });
          response.flushHeaders();
          response.write(body.slice(0, -1), () => response.destroy());
          return;
        }
      }
      deliveries.push(structuredClone(result));
      json(response, result);
      return;
    }
    throw new Error(`Unexpected request: ${request.method} ${url.pathname}`);
  } catch (error) {
    forbidden.push(String(error));
    response.writeHead(500).end("Synthetic fixture rejected request");
  }
});
server.on("upgrade", (request, socket) => {
  forbidden.push(`websocket:${request.url}`);
  socket.destroy();
});
await new Promise(resolve => server.listen(serve ? 5175 : 0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function check(browser, scenario) {
  const switchAccounts = scenario === "account isolation";
  const openDuplicate = scenario === "duplicate tab";
  const recoverBothAmounts = scenario === "two pending amounts";
  const changeAmount = scenario === "amount isolation" || recoverBothAmounts;
  const purchaseAgain = scenario === "purchase again";
  const mismatched = scenario === "mismatched confirmation";
  const originalFaultCount = openDuplicate || changeAmount || mismatched ? 1 : repeatedLossCount;
  const faultCount = originalFaultCount + (recoverBothAmounts ? 1 : 0);
  reset(faultCount, mismatched ? "wrong request ID" : "truncated");
  const context = await browser.newContext({ serviceWorkers: "block" });
  const unexpected = [], errors = [];
  function observeTab(page) {
    page.on("pageerror", error => errors.push(error.message));
    const input = page.getByTestId("input-nxt-amount");
    const button = page.getByTestId("button-create-bundle");
    const feedback = page.getByTestId("feedback");
    async function submit(amount, title) {
      const notification = Number(await feedback.getAttribute("data-notification")) + 1;
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url() === `${base}/api/spectral-bundles/create` &&
          response.request().method() === "POST"),
        (async () => {
          await input.fill(amount);
          await page.getByTestId("checkbox-bundle-public").check();
          await button.click();
        })(),
      ]);
      await feedback.and(page.locator(`[data-notification="${notification}"]`))
        .filter({ hasText: title }).waitFor();
      assert.equal(response.status(), 200, "Confirmation started as a successful HTTP response");
      assert.equal(await button.isEnabled(), title === "Error:");
      return response;
    }
    const pending = () => page.evaluate(() => Object.entries(sessionStorage)
      .filter(([key]) => key.startsWith("spectral-bundle-intent:") && !key.endsWith(":public-v2")).sort());
    async function showsBundles(...ids) {
      for (const id of ids) await page.getByTestId(`button-unwrap-${id}`).waitFor();
      assert.equal(await page.locator('[data-testid^="button-unwrap-"]').count(), ids.length,
        "The account list shows exactly the expected bundles");
    }
    return { input, feedback, submit, pending, showsBundles };
  }
  try {
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      // The real page's price lookup is deliberately blocked by CSP, not sent.
      unexpected.push(url.href);
      return route.abort();
    });
    await context.routeWebSocket(/.*/, socket => {
      unexpected.push(`websocket:${socket.url()}`);
      socket.close();
    });
    const page = await context.newPage();
    const { input, feedback, submit, pending, showsBundles } = observeTab(page);
    function intentKey(amount) {
      const digest = createHash("sha256").update(JSON.stringify({
        userId: "synthetic-a", nxtUnits: amount.units.toString(),
      })).digest("hex");
      return `spectral-bundle-intent:${digest}`;
    }
    let original;
    let originalPending;
    function assertAccountALedger(changed) {
      const expectedRows = changed ? [original, changed] : [original];
      assert.deepEqual([...ledger.values()].filter(row => row.account === "synthetic-a"), expectedRows,
        "Each committed bundle, position and receipt must remain unchanged");
      assert.equal(balances.get("synthetic-a"),
        startingUnits - originalAmount.units - (changed ? changedAmount.units : 0n),
        "Exactly one synthetic debit per submitted amount for A");
    }
    await page.goto(`${base}/?account=synthetic-a`);
    const expectedDeliveries = [];
    for (let attempt = 1; attempt <= originalFaultCount; attempt++) {
      const amount = attempt === 1 ? originalAmount.input : originalAmount.equivalentInput;
      const response = await submit(amount, "Error:");
      assert.match(await feedback.textContent(), /retry the same NXT amount/i);
      assert.equal(requests.length, attempt, `Fault ${attempt}: exactly one request per click`);
      assert.equal(ledger.size, 1);
      if (attempt === 1) {
        original = structuredClone([...ledger.values()][0]);
        originalPending = [[intentKey(originalAmount), original.result.requestId]];
      }
      assert.deepEqual(requests.at(-1), {
        account: "synthetic-a", nxtAmount: amount, satsAmount: 0, runesAmount: 0,
        confirmPublic:true,
        idempotencyKey: original.result.requestId,
      });
      assertAccountALedger();
      if (mismatched) {
        assert.notEqual(mismatchedRequestId, original.result.requestId);
        const wrongConfirmation = { ...original.result, requestId: mismatchedRequestId };
        assert.equal(await response.finished(), null, "The browser received the full HTTP response");
        assert.deepEqual(await response.json(), wrongConfirmation,
          "The browser parsed a complete confirmation with only the request ID changed");
        expectedDeliveries.push(wrongConfirmation);
        assert.equal(await input.inputValue(), amount, "The wrong confirmation does not clear the amount");
      } else {
        await assert.rejects(() => response.json(), `Loss ${attempt}: browser could not read a complete confirmation`);
      }
      assert.deepEqual(deliveries, expectedDeliveries);
      assert.deepEqual(await pending(), originalPending, `Fault ${attempt}: same account and normalized amount intent`);

      if (!openDuplicate && !changeAmount) {
        await page.reload({ waitUntil: "load" });
        assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.type),
          "reload", "New native document, not a React remount");
        assert.equal(await feedback.getAttribute("data-notification"), "0");
        assert.equal(await input.inputValue(), "", "NXT must be re-entered after native reload");
        await showsBundles(original.result.bundle.id);
        assert.deepEqual(await pending(), originalPending);
        assert.equal(requests.length, attempt, "Reload must not auto-submit a debit");
        assertAccountALedger();
      }
    }
    assert.equal(remainingFaults, recoverBothAmounts ? 1 : 0);

    let duplicate;
    if (openDuplicate) {
      const [popup] = await Promise.all([
        page.waitForEvent("popup"),
        page.getByRole("link", { name: "Open recovery tab" }).click(),
      ]);
      duplicate = observeTab(popup);
      assert.equal(await popup.opener(), page, "Second tab was opened by the original tab");
      assert.equal(popup.url(), page.url(), "Recovery tab opened the same origin and account");
      assert.equal(await duplicate.input.inputValue(), "", "Only storage, not the form, is inherited");
      assert.deepEqual(await duplicate.pending(), originalPending, "Browser inherited the pending identity at open");
      assert.deepEqual(await pending(), originalPending, "Opening a second tab leaves the opener's identity intact");
      assert.equal(requests.length, faultCount, "Opening a tab must not auto-submit a debit");

      const response = await duplicate.submit(originalAmount.equivalentInput, "Bundle created:");
      assert.deepEqual(requests.at(-1), { ...requests[0], nxtAmount: originalAmount.equivalentInput });
      assert.equal(requests.length, faultCount + 1, "One explicit retry from the second tab");
      assert.deepEqual(await response.json(), original.result,
        "The second tab received the exact original intent, bundle, position and receipt");
      assertAccountALedger();
      assert.equal(await duplicate.input.inputValue(), "");
      assert.deepEqual(await duplicate.pending(), [], "Successful recovery clears the second tab's identity");
      assert.deepEqual(await pending(), originalPending, "Second-tab recovery must not clear the opener's identity");
    }

    let other, changed;
    if (switchAccounts) {
      await page.getByRole("link", { name: "Synthetic account B" }).click();
      await input.waitFor();
      const response = await submit(originalAmount.equivalentInput, "Bundle created:");
      assert.equal(requests.length, faultCount + 1);
      const request = requests.at(-1);
      assert.equal(request.account, "synthetic-b");
      assert.notEqual(request.idempotencyKey, original.result.requestId);
      other = structuredClone([...ledger.values()][1]);
      assert.deepEqual(await response.json(), other.result);
      assert.notEqual(other.result.bundle.id, original.result.bundle.id);
      assert.notEqual(other.result.positionId, original.result.positionId);
      assert.notEqual(other.result.receiptId, original.result.receiptId);
      assert.deepEqual(await pending(), originalPending, "B must not consume A's pending identity");
      await page.getByRole("link", { name: "Synthetic account A" }).click();
      await input.waitFor();
      assert.deepEqual(await pending(), originalPending);
    }
    if (changeAmount) {
      let response = await submit(changedAmount.input, recoverBothAmounts ? "Error:" : "Bundle created:");
      assert.equal(requests.length, 2, "Submitting the changed amount adds exactly one request");
      const request = requests[1];
      assert.deepEqual(request, { ...requests[0], nxtAmount: changedAmount.input, idempotencyKey: request.idempotencyKey });
      assert.notEqual(request.idempotencyKey, original.result.requestId, "A distinct normalized amount needs a new intent");
      changed = structuredClone(ledger.get(`synthetic-a:${request.idempotencyKey}`));
      assert.equal(changed.result.requestId, request.idempotencyKey);
      assert.equal(changed.debit, changedAmount.units);
      assert.equal(changed.result.bundle.nxtLocked, changedAmount.locked);
      assert.notEqual(changed.result.bundle.id, original.result.bundle.id);
      assert.notEqual(changed.result.positionId, original.result.positionId);
      assert.notEqual(changed.result.receiptId, original.result.receiptId);
      if (recoverBothAmounts) {
        await assert.rejects(() => response.json(), "Browser could not read the newer amount's first confirmation");
        assert.match(await feedback.textContent(), /retry the same NXT amount/i);
        assert.equal(remainingFaults, 0);
        assert.deepEqual(deliveries, [], "Both amounts committed without a complete confirmation");
        assertAccountALedger(changed);
        assert.deepEqual(await pending(), [
          ...originalPending, [intentKey(changedAmount), changed.result.requestId],
        ].sort(), "Both exact identities must be pending at the same time in the same tab");

        response = await submit(changedAmount.equivalentInput, "Bundle created:");
        assert.equal(requests.length, 3, "Recovering the newer amount adds exactly one request");
        assert.deepEqual(requests[2], { ...request, nxtAmount: changedAmount.equivalentInput },
          "The newer amount reuses its own intent");
      }
      assert.deepEqual(await response.json(), changed.result,
        "The newer amount receives its exact committed bundle, position and receipt");
      assert.deepEqual(deliveries, [changed.result], "Only the changed amount has a complete confirmation so far");
      assertAccountALedger(changed);
      await showsBundles(original.result.bundle.id, changed.result.bundle.id);
      assert.deepEqual(await pending(), originalPending, "Confirming a new amount must leave the original intent pending");
    }
    const retryAmount = openDuplicate || purchaseAgain ? originalAmount.input : originalAmount.equivalentInput;
    const response = await submit(retryAmount, "Bundle created:");
    assert.equal(await input.inputValue(), "");
    const retry = requests.at(-1);
    assert.equal(retry.account, "synthetic-a");
    assert.equal(retry.idempotencyKey, original.result.requestId);
    assert.equal(retry.nxtAmount, retryAmount);
    assert.equal(requests.length, faultCount + (switchAccounts || openDuplicate || changeAmount ? 2 : 1),
      "Only explicit submissions may create requests");
    if (other || changed) expectedDeliveries.push((other ?? changed).result);
    if (openDuplicate) expectedDeliveries.push(original.result);
    expectedDeliveries.push(original.result);
    assert.deepEqual(deliveries, expectedDeliveries);
    assert.deepEqual(await response.json(), original.result, "Browser received the exact original intent, bundle, position and receipt");
    assertAccountALedger(changed);
    assert.equal(ledger.size, switchAccounts || changeAmount ? 2 : 1);
    await showsBundles(original.result.bundle.id, ...(changed ? [changed.result.bundle.id] : []));
    if (switchAccounts) assert.equal(balances.get("synthetic-b"), startingUnits - originalAmount.units, "Exactly one synthetic debit for B");
    assert.deepEqual(await pending(), [], "Retire identity only after complete matching confirmation");
    if (duplicate) {
      await duplicate.showsBundles(original.result.bundle.id);
      assert.deepEqual(await duplicate.pending(), [], "The opener's recovery does not restore the second tab's identity");
    }
    if (purchaseAgain) {
      const requestCount = requests.length;
      const balanceBefore = balances.get("synthetic-a");
      const confirmation = await submit(originalAmount.equivalentInput, "Bundle created:");
      assert.equal(requests.length, requestCount + 1, "Buying again sends exactly one explicit request");
      const request = requests.at(-1);
      assert.deepEqual(request, {
        account: "synthetic-a", nxtAmount: originalAmount.equivalentInput,
        satsAmount: 0, runesAmount: 0, idempotencyKey: request.idempotencyKey, confirmPublic:true,
      });
      assert.notEqual(request.idempotencyKey, original.result.requestId,
        "An equivalent amount needs a fresh intent after the recovered intent was retired");
      const purchased = structuredClone(ledger.get(`synthetic-a:${request.idempotencyKey}`));
      assert.equal(purchased.result.requestId, request.idempotencyKey);
      assert.equal(purchased.debit, originalAmount.units);
      assert.equal(purchased.result.bundle.nxtLocked, originalAmount.locked);
      assert.notEqual(purchased.result.bundle.id, original.result.bundle.id, "Buying again creates a distinct bundle");
      assert.notEqual(purchased.result.positionId, original.result.positionId, "Buying again creates a distinct position");
      assert.notEqual(purchased.result.receiptId, original.result.receiptId, "Buying again creates a distinct receipt");
      assert.deepEqual(purchased.position, {
        id: purchased.result.positionId, bundleId: purchased.result.bundle.id,
      });
      assert.deepEqual(purchased.receipt, {
        id: purchased.result.receiptId, bundleId: purchased.result.bundle.id, positionId: purchased.result.positionId,
      });
      assert.deepEqual(await confirmation.json(), purchased.result, "The browser receives the new purchase, not a stale confirmation");
      assert.deepEqual(deliveries, [original.result, purchased.result]);
      assert.deepEqual([...ledger.values()], [original, purchased], "The first purchase remains unchanged and only one new row is committed");
      assert.equal(balances.get("synthetic-a"), balanceBefore - originalAmount.units,
        "Buying again adds exactly one synthetic debit");
      assert.equal(balances.get("synthetic-a"), startingUnits - 2n * originalAmount.units);
      await showsBundles(original.result.bundle.id, purchased.result.bundle.id);
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(await pending(), [], "The second complete confirmation retires its fresh intent too");
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(forbidden, []);
    console.log(`PASS: native ${scenario}; exact-once synthetic recovery after ${faultCount} ${confirmationFault} confirmation(s)`);
  } catch (error) {
    console.error({ requests, deliveries, forbidden, unexpected, errors });
    throw error;
  } finally {
    await context.close();
  }
}

if (serve) {
  console.log(`Synthetic bundle fixture: ${base}`);
} else {
  let browser;
  try {
    // Do not forward application credentials to browser child processes.
    const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LD_LIBRARY_PATH", "DISPLAY", "XDG_CACHE_HOME"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]]));
    browser = await chromium.launch({
      headless: true, env,
      ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    await check(browser, "reload");
    await check(browser, "account isolation");
    await check(browser, "duplicate tab");
    await check(browser, "amount isolation");
    await check(browser, "two pending amounts");
    await check(browser, "purchase again");
    await check(browser, "mismatched confirmation");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
