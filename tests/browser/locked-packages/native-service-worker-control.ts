import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { Browser } from "playwright-core";
import { LOCKED_PACKAGE_CSP, WORKER_ALLOWED_CSP } from "./policy";
import { probeServiceWorker } from "./service-workers";

export type NativeControl = "positive" | "sensitivity" | "context-only" | "csp-only"
  | "sentinel-http" | "sentinel-websocket";

// The same zero-arrival verdict is used by ordinary and intentional-leak runs.
export function assertZeroSentinelArrivals(arrivals: readonly string[], control: NativeControl) {
  assert.deepEqual(arrivals, [], `${control}: zero independent sentinel arrivals`);
}

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server) {
  if (server.listening) {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

// Every call owns fresh native state, a local synthetic asset server and a
// separate zero-arrival sentinel. Native SW script fetches may bypass routing,
// so both HTTP servers independently account for requests and upgrades.
export async function runNativeServiceWorkerControl(browser: Browser, control: NativeControl) {
  const transport: "http" | "websocket" | undefined = control === "sentinel-http" ? "http"
    : control === "sentinel-websocket" ? "websocket" : undefined;
  const worker = await readFile(new URL(transport ? "./sentinel-service-worker.js" : "./service-worker.js",
    import.meta.url), "utf8");
  let csp = control === "csp-only" ? LOCKED_PACKAGE_CSP : WORKER_ALLOWED_CSP;
  const arrivals: string[] = [], forbidden: string[] = [], sentinelArrivals: string[] = [];
  const pageSentinelAttempts: string[] = [];
  const assets = createServer((req, res) => {
    arrivals.push(`${req.method} ${req.url}`);
    if (req.method !== "GET" || !["/control.html", "/service-worker.js"].includes(req.url!)) {
      forbidden.push(req.url!);
      res.writeHead(403).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": req.url === "/control.html" ? "text/html" : "application/javascript",
      "Cache-Control": "no-store",
      "Content-Security-Policy": csp,
    }).end(req.url === "/control.html" ? "<!doctype html><title>Disposable worker control</title>" : worker);
  });
  assets.on("upgrade", (req, socket) => { forbidden.push(req.url!); socket.destroy(); });
  const sentinel = createServer((req, res) => {
    sentinelArrivals.push(`${req.method} ${req.url}`);
    res.writeHead(403).end();
  });
  sentinel.on("upgrade", (req, socket) => { sentinelArrivals.push(`UPGRADE ${req.url}`); socket.destroy(); });
  let context: Awaited<ReturnType<Browser["newContext"]>> | undefined;
  const failures: unknown[] = [];
  try {
    const origin = await listen(assets);
    const sentinelOrigin = await listen(sentinel);
    const sentinelUrl = `${transport === "websocket" ? sentinelOrigin.replace("http:", "ws:") : sentinelOrigin}/sentinel`;
    if (transport) {
      // Test-only, exact loopback endpoint; the real package CSP is untouched.
      csp = WORKER_ALLOWED_CSP.replace("connect-src 'none'", `connect-src ${sentinelUrl}`);
    }
    context = await browser.newContext({ serviceWorkers: control === "context-only" ? "block" : "allow" });
    const errors: string[] = [];
    context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
    const page = await context.newPage();
    // Sentinel controls intentionally exercise page interception, which cannot
    // see native service-worker traffic. Other controls retain context routing.
    const routing = transport ? page : context;
    await routing.route("**/*", route => {
      const request = route.request();
      if ([`${origin}/control.html`, `${origin}/service-worker.js`].includes(request.url()) &&
        request.method() === "GET") return route.continue();
      forbidden.push(request.url());
      if (request.url().startsWith(`${sentinelOrigin}/`)) pageSentinelAttempts.push(request.url());
      return route.abort();
    });
    await routing.routeWebSocket("**/*", socket => {
      forbidden.push(socket.url());
      if (socket.url() === sentinelUrl) pageSentinelAttempts.push(socket.url());
      socket.close();
    });
    const response = await page.goto(`${origin}/control.html`);
    assert.equal(response?.status(), 200);
    assert.equal(response?.headers()["content-security-policy"], csp);
    let evidence: Awaited<ReturnType<typeof probeServiceWorker>> | undefined;
    if (control === "sensitivity") {
      // The same blocked verdict must reject a genuinely allowed registration.
      await assert.rejects(page.evaluate(probeServiceWorker, "block" as const),
        /Service worker escaped the real package-check policy/);
    } else {
      evidence = await page.evaluate(probeServiceWorker, transport ? { mode: "allow" as const,
        sentinel: { transport, url: sentinelUrl } } : control === "positive" ? "allow" as const
        : control === "csp-only" ? { mode: "block" as const, expectCspBlock: true as const } : "block" as const);
      assert.equal(evidence.registrations, 0);
      assert.equal(evidence.controlled, false);
      assert.equal(evidence.mode, control === "positive" || transport ? "allow" : "block");
      if (control === "positive" || transport) assert.equal(evidence.outcome, "executed-and-unregistered");
      if (control === "csp-only") {
        assert.ok("cspWorkerSrcBlocked" in evidence);
        assert.equal(evidence.cspWorkerSrcBlocked, true);
      }
    }
    await context.close();
    context = undefined;
    assert.deepEqual(errors, [], `${control}: no uncaught browser faults`);
    assert.deepEqual(forbidden, [], `${control}: no forbidden requests`);
    assert.deepEqual(pageSentinelAttempts, [], `${control}: native worker request bypassed page routing`);
    if (transport && evidence && "sentinelSupported" in evidence && evidence.sentinelSupported) {
      assert.deepEqual(sentinelArrivals, [transport === "http" ? "GET /sentinel" : "UPGRADE /sentinel"],
        `${control}: exactly one independently recorded native arrival`);
      // Assert the actual common verdict, not a copied boolean or a generic
      // rejection that could mistake broken native prerequisites for success.
      assert.throws(() => assertZeroSentinelArrivals(sentinelArrivals, control),
        { code: "ERR_ASSERTION", message: new RegExp(`${control}: zero independent sentinel arrivals`) });
    } else {
      if (transport) {
        assert.equal(transport, "websocket", "HTTP sentinel support is mandatory");
        assert.equal(evidence && "sentinelSupported" in evidence && evidence.sentinelSupported, false);
      }
      assertZeroSentinelArrivals(sentinelArrivals, control);
    }
    assert.deepEqual(arrivals, control === "positive" || control === "sensitivity" || transport
      ? ["GET /control.html", "GET /service-worker.js"] : ["GET /control.html"],
    `${control}: exact native asset fetches; blocked worker must not be fetched`);
    return evidence;
  } catch (error) {
    failures.push(error);
  } finally {
    // Preserve the probe/normal-close failure first, then every cleanup error.
    // Wait for both servers: an early rejection must not hide the other result
    // or let the caller finish while another resource is still closing.
    try { await context?.close(); }
    catch (error) { failures.push(error); }
    const closed = await Promise.allSettled([close(assets), close(sentinel)]);
    for (const result of closed) {
      if (result.status === "rejected") failures.push(result.reason);
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, `${control}: worker control and cleanup failures`, { cause: failures[0] });
    }
  }
}
