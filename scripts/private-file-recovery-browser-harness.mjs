/**
 * Local synthetic test only. No server, app imports, disk backups, traces or
 * screenshots. Playwright's local automation channel temporarily holds copies
 * of disposable recovery material; it is NOT independent participant custody.
 */
import assert from "node:assert/strict";

const origin = "http://127.0.0.1:18787";
const documentURL = `${origin}/synthetic-recovery`;
const scriptURL = `${origin}/candidate.js`;
const html = '<!doctype html><meta charset="utf-8"><title>Offline synthetic recovery</title>' +
  '<script src="/candidate.js"></script>';

// Count events rather than storing/logging their potentially sensitive payloads.
export function assertQuiet(evidence) {
  assert.ok(evidence.requests === 0, "Unexpected browser request");
  assert.ok(evidence.sockets === 0, "Unexpected browser socket");
  assert.ok(evidence.console === 0, "Unexpected browser console output");
  assert.ok(evidence.errors === 0, "Unexpected browser exception");
}

export async function participant(browser, bundle) {
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
  const evidence = { requests: 0, sockets: 0, console: 0, errors: 0 };
  const consumed = new Set();
  // All responses come from memory. There is no listening HTTP server and no
  // continue()/fetch(): even permitted bootstrap traffic never reaches a socket.
  await context.route("**/*", async route => {
    const request = route.request();
    const url = request.url();
    const expectedType = url === documentURL ? "document" : url === scriptURL ? "script" : null;
    if (request.method() !== "GET" || !expectedType || consumed.has(url) ||
        request.resourceType() !== expectedType || request.postData() !== null) {
      evidence.requests++;
      await route.abort();
      return;
    }
    consumed.add(url);
    await route.fulfill({
      status: 200,
      contentType: url === documentURL ? "text/html" : "text/javascript",
      headers: { "Cache-Control": "no-store" },
      body: url === documentURL ? html : bundle,
    });
  });
  await context.routeWebSocket("**/*", socket => {
    evidence.sockets++;
    socket.close();
  });
  context.on("page", page => {
    page.on("console", () => { evidence.console++; });
    page.on("pageerror", () => { evidence.errors++; });
    page.on("download", () => { evidence.errors++; });
  });
  try {
    const page = await context.newPage();
    await page.goto(documentURL);
    await page.waitForFunction(() => typeof window.RecoveryCandidate?.createSyntheticRecovery === "function");
    assert.ok(consumed.size === 2, "Incomplete local bootstrap");
    // Native WebCrypto remains intact; disable network after in-memory loading.
    await context.setOffline(true);
    assertQuiet(evidence);
    return { context, page, evidence };
  } catch {
    await context.close();
    throw new Error("Synthetic browser bootstrap failed");
  }
}

// restartBrowser must await the creator process's exit before launching a new
// process. Retained synthetic arrays below are the only recovery hand-off.
export async function checkRecoveryBrowser(browser, bundle, restartBrowser) {
  let retained;
  let original, fresh;
  try {
    original = await participant(browser, bundle);
    try {
      retained = await original.page.evaluate(async () => {
        if (!isSecureContext || !crypto.subtle) throw new Error("Native WebCrypto required");
        // Canary labels only, NOT keys, accounts, identities or actual service grants.
        localStorage.setItem("synthetic-signing-identity-canary", "not-a-signing-key");
        sessionStorage.setItem("synthetic-service-grant-canary", "revoked");
        document.cookie = "synthetic-device-canary=original; SameSite=Strict";
        const fixture = await window.RecoveryCandidate.createSyntheticRecovery("a".repeat(64));
        return {
          binding: fixture.binding,
          backup: Array.from(fixture.backup),
          file: Array.from(fixture.file),
          recoverySecret: Array.from(fixture.recoverySecret),
        };
      });
      assertQuiet(original.evidence);
    } finally {
      await original.context.close();
    }
    assert.ok(original.page.isClosed(), "Original participant context survived");
    assertQuiet(original.evidence);
    if (restartBrowser) {
      const creatorBrowser = browser;
      browser = await restartBrowser();
      assert.ok(!creatorBrowser.isConnected(), "Creator browser survived restart");
      assert.ok(browser !== creatorBrowser && browser.isConnected(), "Fresh browser required");
    }
    fresh = await participant(browser, bundle);
    const checks = await fresh.page.evaluate(async retained => {
      const api = window.RecoveryCandidate;
      const untouched = () => localStorage.length === 0 && sessionStorage.length === 0 &&
        document.cookie === "";
      const blankBefore = untouched();
      // These denied gates model local expectations, not a production rights test.
      const gates = Object.freeze({
        signingIdentity: null, enrolledDevice: false, serviceGrant: "revoked",
        peerVerified: false, recipientAuthorised: false, clientUpdateApproved: false,
      });
      const beforeGates = JSON.stringify(gates);
      const backup = new Uint8Array(retained.backup);
      const file = new Uint8Array(retained.file);
      const secret = new Uint8Array(retained.recoverySecret);
      const recover = (b = backup, f = file, s = secret, binding = retained.binding) =>
        api.recoverSyntheticFile(b, f, s, binding);
      const result = await recover();
      const expected = {
        name: "SYNTHETIC-recovery-note.txt", folder: "SYNTHETIC-private-folder",
        mediaType: "text/plain", content: "SYNTHETIC recovery only. Never use participant data.",
      };
      const exact = Object.keys(result).sort().join(",") === "content,folder,mediaType,name" &&
        Object.entries(expected).every(([field, value]) => result[field] === value) &&
        Object.isFrozen(result);
      const refused = async operation => {
        try { await operation(); return false; }
        catch (error) { return error instanceof Error && error.message === "Synthetic recovery refused"; }
      };
      const changed = bytes => {
        const packet = JSON.parse(new TextDecoder().decode(bytes));
        packet.ciphertext = (packet.ciphertext.startsWith("00") ? "01" : "00") + packet.ciphertext.slice(2);
        return new TextEncoder().encode(JSON.stringify(packet));
      };
      const wrongSecret = secret.slice();
      wrongSecret[0] ^= 1;
      const failures = [];
      // Explicit undefined calls avoid the convenience helper's default values.
      failures.push(await refused(() => api.recoverSyntheticFile(undefined, file, secret, retained.binding)));
      failures.push(await refused(() => recover(new Uint8Array())));
      failures.push(await refused(() => api.recoverSyntheticFile(backup, file, undefined, retained.binding)));
      failures.push(await refused(() => recover(backup, file, new Uint8Array())));
      failures.push(await refused(() => recover(backup, file, wrongSecret)));
      failures.push(await refused(() => recover(backup, file, new Uint8Array(32))));
      failures.push(await refused(() => api.recoverSyntheticFile(backup, undefined, secret, retained.binding)));
      failures.push(await refused(() => recover(backup, new Uint8Array())));
      failures.push(await refused(() => recover(backup, file.slice(0, -1))));
      failures.push(await refused(() => recover(changed(backup))));
      failures.push(await refused(() => recover(backup, changed(file))));
      failures.push(await refused(() => recover(backup, file, secret,
        { ...retained.binding, participantPin: "b".repeat(64) })));
      failures.push(await refused(() => recover(backup, file, secret,
        { ...retained.binding, fileId: "00000000-0000-4000-8000-000000000000" })));
      const packet = JSON.parse(new TextDecoder().decode(backup));
      packet.version = "unsupported";
      failures.push(await refused(() => recover(new TextEncoder().encode(JSON.stringify(packet)))));
      // Valid retained copies remain readable; revocation cannot erase old copies.
      const again = await recover();
      const repeated = JSON.stringify(again) === JSON.stringify(result);
      const noAuthority = beforeGates === JSON.stringify(gates) && untouched() &&
        !("signingIdentity" in result) && !("serviceGrant" in result);
      secret.fill(0); wrongSecret.fill(0); backup.fill(0); file.fill(0);
      return { blankBefore, exact, repeated, noAuthority, refused: failures.every(Boolean), cases: failures.length };
    }, retained);
    // Only booleans and counts can reach assertions or output, never material.
    for (const field of ["blankBefore", "exact", "repeated", "noAuthority", "refused"]) {
      assert.ok(checks[field] === true, `Synthetic recovery check failed: ${field}`);
    }
    assert.ok(checks.cases === 14, "Incomplete rejection checks");
    assertQuiet(fresh.evidence);
    assertQuiet(original.evidence);
    return { rejectionCases: checks.cases };
  } finally {
    if (retained) for (const field of ["backup", "file", "recoverySecret"]) retained[field].fill(0);
    // Best effort: JS/automation/runtime copies are not securely erasable.
    if (fresh) {
      await fresh.context.close();
      assertQuiet(fresh.evidence);
    }
  }
}

/** Negative controls prove the quiet verdict notices attempted output/egress. */
export async function checkRecoveryGuards(browser, bundle) {
  const fixture = await participant(browser, bundle);
  try {
    const rejectsVerdict = evidence => {
      let caught = false;
      try { assertQuiet(evidence); } catch { caught = true; }
      assert.ok(caught, "Isolation verdict ignored a deliberate violation");
    };
    await fixture.page.evaluate(() => { console.log("SYNTHETIC non-secret guard canary"); });
    assert.ok(fixture.evidence.console === 1, "Console negative control failed");
    rejectsVerdict({ requests: 0, sockets: 0, console: fixture.evidence.console, errors: 0 });
    // Firefox rejects offline fetches before route interception. Exercise the
    // fail-closed routes with transport enabled only in this non-secret context;
    // they still abort every extra HTTP request and never forward WebSockets.
    // Creation/recovery contexts remain offline throughout their evaluations.
    await fixture.context.setOffline(false);
    const rejected = await fixture.page.evaluate(async () => {
      try { await fetch("/forbidden-synthetic-egress", { method: "POST", body: "SYNTHETIC" }); return false; }
      catch { return true; }
    });
    assert.ok(rejected && fixture.evidence.requests === 1, "Network negative control failed");
    rejectsVerdict({ requests: fixture.evidence.requests, sockets: 0, console: 0, errors: 0 });
    const closed = await fixture.page.evaluate(() => new Promise(resolve => {
      const socket = new WebSocket("ws://127.0.0.1:18787/forbidden-synthetic-socket");
      const timeout = setTimeout(() => { socket.close(); resolve(false); }, 3000);
      socket.onclose = () => { clearTimeout(timeout); resolve(true); };
    }));
    assert.ok(closed && fixture.evidence.sockets === 1, "Socket negative control failed");
    rejectsVerdict({ requests: 0, sockets: fixture.evidence.sockets, console: 0, errors: 0 });
  } finally { await fixture.context.close(); }
}
