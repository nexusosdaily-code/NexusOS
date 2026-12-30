/** Synthetic-only browser boundary shared by reload and process-restart tests. */
import assert from "node:assert/strict";
import type { Browser, BrowserContext, Page } from "playwright-core";

const documentURL = "http://127.0.0.1:18789/synthetic-revocation";
const scriptURL = "http://127.0.0.1:18789/fixture.js";

export async function mountRevocationFixture(
  context: BrowserContext, bundle: string, role: "sender" | "recipient",
) {
  const evidence = { unexpectedRequests: 0, sockets: 0, console: 0, errors: 0, downloads: 0 };
  const errorKinds: string[] = [], loads = new Map<Page, Set<string>>();
  // Literal JS avoids capturing tsx's outer __name helper in serialized guards.
  await context.addInitScript({ content: `(() => {
    const counters = { requests: 0, sockets: 0 };
    Object.defineProperty(window, "__revocationIO", { value: counters });
    window.fetch = (() => {
      counters.requests++; return Promise.reject(new Error("Synthetic network blocked"));
    });
    XMLHttpRequest.prototype.open = (() => {
      counters.requests++; throw new Error("Synthetic network blocked");
    });
    navigator.sendBeacon = () => { counters.requests++; return false; };
    if (navigator.serviceWorker) navigator.serviceWorker.register = (() => {
      counters.requests++; return Promise.reject(new Error("Synthetic worker blocked"));
    });
    for (const name of ["WebSocket", "EventSource", "WebTransport", "Worker", "SharedWorker", "RTCPeerConnection"]) {
      if (name in window) Object.defineProperty(window, name, {
        configurable: true, value: class { constructor() {
          counters.sockets++; throw new Error("Synthetic socket blocked");
        } },
      });
    }
  })();` });
  await context.route("**/*", async route => {
    const request = route.request(), url = request.url();
    const consumed = loads.get(request.frame().page());
    const type = url === documentURL ? "document" : url === scriptURL ? "script" : null;
    if (request.method() !== "GET" || request.postData() !== null ||
        !type || !consumed || consumed.has(url) || request.resourceType() !== type) {
      evidence.unexpectedRequests++; await route.abort(); return;
    }
    consumed.add(url);
    await route.fulfill({ status: 200, contentType: type === "document" ? "text/html" : "text/javascript",
      headers: { "Cache-Control": "no-store" },
      body: type === "document"
        ? '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Synthetic revocation</title><script src="/fixture.js"></script>'
        : bundle });
  });
  await context.routeWebSocket("**/*", socket => { evidence.sockets++; socket.close(); });
  const observe = (page: import("playwright-core").Page) => {
    page.on("console", () => { evidence.console++; });
    page.on("pageerror", error => {
      evidence.errors++;
      if (errorKinds.length < 8) errorKinds.push(
        error.message.includes("Synthetic browser revocation refused") ? "fixture-refusal"
          : error.message.includes("extractable") ? "key-export"
            : ["TypeError", "ReferenceError", "AbortError", "DataError", "InvalidStateError"].includes(error.name)
              ? error.name : "other");
    });
    page.on("download", () => { evidence.downloads++; });
  };
  // A persistent browser context can contain its original blank tab already.
  const existing = context.pages();
  assert.ok(existing.length <= 1 && existing.every(page => page.url() === "about:blank"));
  for (const page of existing) observe(page);
  context.on("page", observe);
  assert.equal(context.serviceWorkers().length, 0);
  const page = existing[0] ?? await context.newPage();
  function attach(page: Page): RevocationFixture {
    async function load(mode: "initialize" | "restore") {
      const consumed = new Set<string>();
      loads.set(page, consumed);
      if (page.url() === documentURL) await page.reload(); else await page.goto(documentURL);
      await page.waitForFunction(() => typeof (window as any).RevocationBrowser?.createParticipant === "function");
      assert.equal(consumed.size, 2);
      const result = await page.evaluate(async ({ role, mode }) => {
        (window as any).participant = await (window as any).RevocationBrowser.createParticipant(role, mode);
        return { keyPin: (window as any).participant.keyPin };
      }, { role, mode });
      await context.setOffline(true);
      return result as { keyPin: string };
    }
    return { context, page, evidence, errorKinds, load,
      async restoreTab() {
        const tab = attach(await context.newPage());
        await tab.load("restore");
        return tab;
      },
    };
  }
  return attach(page);
}
export interface RevocationFixture {
  context: BrowserContext;
  page: Page;
  evidence: { unexpectedRequests: number; sockets: number; console: number; errors: number; downloads: number };
  errorKinds: string[];
  load(mode: "initialize" | "restore"): Promise<{ keyPin: string }>;
  restoreTab(): Promise<RevocationFixture>;
}

export async function createRevocationParticipant(browser: Browser, bundle: string, role: "sender" | "recipient") {
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
  try {
    const fixture = await mountRevocationFixture(context, bundle, role);
    const initial = await fixture.load("initialize");
    return { ...fixture, pin: initial.keyPin };
  } catch { await context.close(); throw new Error("Synthetic participant bootstrap failed"); }
}
export const call = (p: RevocationFixture, method: string, ...args: any[]) =>
  p.page.evaluate(async ({ method, args }) => (window as any).participant[method](...args), { method, args });
export async function denied(p: RevocationFixture, method: string, ...args: any[]) {
  const rejected = await p.page.evaluate(async ({ method, args }) => {
    try { await (window as any).participant[method](...args); return false; }
    catch (error) { return error instanceof Error && error.message === "Synthetic browser revocation refused"; }
  }, { method, args });
  assert.equal(rejected, true, "Expected fixed refusal");
}
export async function quiet(p: RevocationFixture) {
  assert.ok(Object.values(p.evidence).every(count => count === 0), "Unexpected browser side effect");
  assert.equal(p.context.serviceWorkers().length, 0);
  for (const page of p.context.pages()) {
    assert.deepEqual(await page.evaluate(() => (window as any).__revocationIO), { requests: 0, sockets: 0 });
  }
}

/** Last page round-trip before SIGKILL: return only synthetic output and I/O counts. */
export async function callBeforeTermination(p: RevocationFixture, method: "receive" | "accept", ...args: any[]) {
  const result = await p.page.evaluate(async ({ method, args }) => {
    const value = await (window as any).participant[method](...args);
    return { value, status: (window as any).participant.status(), io: (window as any).__revocationIO };
  }, { method, args });
  assert.ok(Object.values(p.evidence).every(count => count === 0));
  assert.deepEqual(result.io, { requests: 0, sockets: 0 });
  assert.equal(p.context.serviceWorkers().length, 0);
  return result;
}

/** Start without returning an automation promise/payload that a killed page can reject. */
export async function reachCrashBoundary(
  p: RevocationFixture, boundary: "before-commit" | "transaction-open" | "after-commit" | "receipt-signed",
  method: "request" | "challenge" | "notice" | "receive" | "accept", ...args: any[]
) {
  await call(p, "armCrashBoundaryForTest", boundary);
  await p.page.evaluate(({ method, args }) => {
    (window as any).__crashOperation = "pending";
    void (window as any).participant[method](...args).then(
      () => { (window as any).__crashOperation = "returned"; },
      () => { (window as any).__crashOperation = "refused"; });
  }, { method, args });
  await p.page.waitForFunction(point =>
    (window as any).participant.crashBoundaryForTest() === point, boundary);
  assert.equal(await p.page.evaluate(() => (window as any).__crashOperation), "pending",
    "A parked operation must not be described as acknowledged");
  await quiet(p);
}
