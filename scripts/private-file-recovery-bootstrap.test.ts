import { describe, expect, it, vi } from "vitest";
import { assertQuiet, participant } from "./private-file-recovery-browser-harness.mjs";

const documentURL = "http://127.0.0.1:18787/synthetic-recovery";
const scriptURL = "http://127.0.0.1:18787/candidate.js";
const bundle = "/* inert candidate; never evaluated */";
type Request = { url: string; type: string; method: string; body: string | null };
type RouteHandler = (route: ReturnType<typeof routeDouble>) => Promise<void>;
const documentRequest: Request = { url: documentURL, type: "document", method: "GET", body: null };
const scriptRequest: Request = { url: scriptURL, type: "script", method: "GET", body: null };

function routeDouble(request: Request) {
  return {
    request: () => ({
      url: () => request.url, resourceType: () => request.type,
      method: () => request.method, postData: () => request.body,
    }),
    abort: vi.fn(async () => {}),
    fulfill: vi.fn(async (_response: unknown) => {}),
    continue: vi.fn(() => { throw new Error("HTTP forwarding forbidden"); }),
    fetch: vi.fn(() => { throw new Error("HTTP fetch forbidden"); }),
  };
}

// Only the real participant bootstrap runs. No browser, application, candidate,
// recovery callbacks, accounts, storage, crypto, listeners or sockets are used.
function browserDouble(before: Request[] = [], bootstrap = [documentRequest, scriptRequest]) {
  let handler: RouteHandler;
  const routes: ReturnType<typeof routeDouble>[] = [];
  const dispatch = async (request: Request) => {
    const route = routeDouble(request);
    routes.push(route);
    await handler(route);
    return route;
  };
  const page = {
    on: vi.fn(),
    goto: vi.fn(async (_url: string) => {
      for (const request of [...before, ...bootstrap]) await dispatch(request);
    }),
    // Do not evaluate the readiness callback or execute any candidate code.
    waitForFunction: vi.fn(async () => {}),
    evaluate: vi.fn(() => { throw new Error("Recovery evaluation forbidden"); }),
  };
  const context = {
    route: vi.fn(async (_pattern: string, callback: RouteHandler) => { handler = callback; }),
    routeWebSocket: vi.fn(async () => {}),
    on: vi.fn(),
    newPage: vi.fn(async () => page),
    setOffline: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const browser = { newContext: vi.fn(async () => context) };
  return { browser, context, page, routes, dispatch };
}

function expectAborted(route: ReturnType<typeof routeDouble>) {
  expect(route.abort).toHaveBeenCalledExactlyOnceWith();
  expect(route.fulfill).not.toHaveBeenCalled();
  expect(route.continue).not.toHaveBeenCalled();
  expect(route.fetch).not.toHaveBeenCalled();
}

const invalid: { name: string; request: Request }[] = [
  ...[
    "/unexpected", "/synthetic-recovery/extra", "/candidate.js/extra",
    "/synthetic-recovery?extra=1", "/candidate.js?extra=1",
  ].map(path => ({ name: `unexpected path ${path}`, request: { ...documentRequest, url: new URL(path, documentURL).href } })),
  { name: "different origin", request: { ...documentRequest, url: "https://example.invalid/synthetic-recovery" } },
  ...[documentRequest, scriptRequest].flatMap(request => [
    ...["POST", "HEAD", "PUT", "DELETE", "OPTIONS", "get"].map(method => ({
      name: `${request.type} method ${method}`, request: { ...request, method },
    })),
    ...["", "non-secret body"].map(body => ({
      name: `${request.type} ${body === "" ? "empty" : "nonempty"} body`, request: { ...request, body },
    })),
    ...["fetch", "xhr", "image", "stylesheet", request.type === "document" ? "script" : "document"].map(type => ({
      name: `${request.type} resource type ${type}`, request: { ...request, type },
    })),
  ]),
];

describe("participant bootstrap allowlist (in-memory only; not restart or shutdown coverage)", () => {
  it("fulfills exactly one bodyless GET document and candidate script from memory", async () => {
    const fixture = browserDouble();
    const result = await participant(fixture.browser, bundle);
    expect(result.context).toBe(fixture.context);
    expect(result.page).toBe(fixture.page);
    expect(result.evidence).toEqual({ requests: 0, sockets: 0, console: 0, errors: 0 });
    expect(() => assertQuiet(result.evidence)).not.toThrow();
    expect(fixture.context.route).toHaveBeenCalledWith("**/*", expect.any(Function));
    expect(fixture.browser.newContext).toHaveBeenCalledExactlyOnceWith({
      serviceWorkers: "block", acceptDownloads: false,
    });
    expect(fixture.page.goto).toHaveBeenCalledExactlyOnceWith(documentURL);
    expect(fixture.context.setOffline).toHaveBeenCalledExactlyOnceWith(true);
    expect(fixture.page.evaluate).not.toHaveBeenCalled();
    expect(fixture.routes).toHaveLength(2);
    for (const [index, route] of fixture.routes.entries()) {
      expect(route.fulfill).toHaveBeenCalledExactlyOnceWith({
        status: 200,
        contentType: index === 0 ? "text/html" : "text/javascript",
        headers: { "Cache-Control": "no-store" },
        body: index === 0
          ? '<!doctype html><meta charset="utf-8"><title>Offline synthetic recovery</title><script src="/candidate.js"></script>'
          : bundle,
      });
      expect(route.abort).not.toHaveBeenCalled();
      expect(route.continue).not.toHaveBeenCalled();
      expect(route.fetch).not.toHaveBeenCalled();
    }
  });

  it.each(invalid)("aborts $name before either URL is consumed and fails bootstrap", async ({ request }) => {
    const fixture = browserDouble([request]);
    await expect(participant(fixture.browser, bundle)).rejects.toThrow("Synthetic browser bootstrap failed");
    expect(fixture.routes).toHaveLength(3);
    expectAborted(fixture.routes[0]);
    // Invalid attempts must not consume either legitimate bootstrap permission.
    for (const route of fixture.routes.slice(1)) {
      expect(route.fulfill).toHaveBeenCalledOnce();
      expect(route.abort).not.toHaveBeenCalled();
    }
    expect(fixture.page.evaluate).not.toHaveBeenCalled();
  });

  it("increments request evidence exactly once per denied request, including both reused URLs", async () => {
    const fixture = browserDouble();
    const { evidence } = await participant(fixture.browser, bundle);
    const denied = [documentRequest, scriptRequest, documentRequest, scriptRequest,
      ...invalid.map(({ request }) => request)];
    for (const [index, request] of denied.entries()) {
      expectAborted(await fixture.dispatch(request));
      expect(evidence).toEqual({ requests: index + 1, sockets: 0, console: 0, errors: 0 });
      expect(() => assertQuiet(evidence)).toThrow("Unexpected browser request");
    }
    expect(fixture.routes.filter(route => route.fulfill.mock.calls.length > 0)).toHaveLength(2);
    expect(fixture.page.evaluate).not.toHaveBeenCalled();
  });

  it.each([
    { name: "document", bootstrap: [documentRequest] },
    { name: "script", bootstrap: [scriptRequest] },
    { name: "both", bootstrap: [] },
  ])("refuses bootstrap when only $name permissions are consumed", async ({ bootstrap }) => {
    const fixture = browserDouble([], bootstrap);
    await expect(participant(fixture.browser, bundle)).rejects.toThrow("Synthetic browser bootstrap failed");
    expect(fixture.context.setOffline).not.toHaveBeenCalled();
    expect(fixture.page.evaluate).not.toHaveBeenCalled();
  });
});
