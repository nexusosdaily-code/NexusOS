import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  assertQuiet, checkRecoveryBrowser, checkRecoveryGuards,
} from "./private-file-recovery-browser-harness.mjs";

type Handler = (...args: any[]) => any;
type Options = {
  httpCount?: number;
  httpRejected?: boolean;
  socketCount?: number;
  socketClosed?: boolean;
  recovery?: boolean;
  pageEvent?: "console" | "pageerror" | "download";
};

// No Playwright/browser launch, listener, app/fixture import, accounts, storage,
// crypto or recovery material. Execute only the non-secret guard callbacks.
// All transport methods are in-memory spies, including forbidden forwarding.
function browserDouble(options: Options = {}) {
  const contexts: any[] = [];
  const evaluatedOffline: boolean[] = [];
  const continueHTTP = vi.fn();
  const fetchHTTP = vi.fn();
  const connectSocket = vi.fn();
  const recoveryBoundary = new Error("Stopped before recovery callback");
  const browser = {
    newContext: vi.fn(async () => {
      let routeHTTP: Handler;
      let routeSocket: Handler;
      let onPage: Handler;
      const listeners: Record<string, Handler> = {};
      const context = {
        offline: false,
        route: vi.fn(async (_pattern: string, handler: Handler) => { routeHTTP = handler; }),
        routeWebSocket: vi.fn(async (_pattern: string, handler: Handler) => { routeSocket = handler; }),
        on: vi.fn((_event: string, handler: Handler) => { onPage = handler; }),
        setOffline: vi.fn(async (offline: boolean) => { context.offline = offline; }),
        close: vi.fn(async () => {}),
        newPage: vi.fn(async () => { onPage(page); return page; }),
      };
      const dispatch = async (url: string, type: string, method = "GET", body: string | null = null) => {
        const abort = vi.fn();
        const fulfill = vi.fn();
        await routeHTTP({
          request: () => ({
            url: () => url, resourceType: () => type, method: () => method, postData: () => body,
          }),
          abort, fulfill, continue: continueHTTP, fetch: fetchHTTP,
        });
        return { abort, fulfill };
      };
      const page = {
        on: vi.fn((event: string, handler: Handler) => { listeners[event] = handler; }),
        goto: vi.fn(async (url: string) => {
          for (const [target, type] of [[url, "document"], [new URL("/candidate.js", url).href, "script"]]) {
            const result = await dispatch(target, type);
            expect(result.fulfill).toHaveBeenCalledOnce();
            expect(result.abort).not.toHaveBeenCalled();
          }
        }),
        waitForFunction: vi.fn(async () => {}),
        isClosed: () => context.close.mock.calls.length > 0,
        evaluate: vi.fn(async (callback: Handler) => {
          evaluatedOffline.push(context.offline);
          if (options.recovery) {
            // Let the creator return no retained material, then stop before the
            // recovery callback. Neither callback is executed or given secrets.
            if (contexts.length === 1) {
              // Invoke the actual registered listener, without creating,
              // retaining or printing an event payload.
              if (options.pageEvent) listeners[options.pageEvent]();
              return undefined;
            }
            throw recoveryBoundary;
          }
          const timers = new Map<number, Handler>();
          let nextTimer = 0;
          const result = runInNewContext(`(${callback.toString()})()`, {
            console: { log: () => listeners.console() },
            fetch: async (_url: string, init: { method: string; body: string }) => {
              let aborted = false;
              // Model Firefox: offline rejection happens before interception.
              if (context.offline) throw new Error("Offline");
              for (let i = 0; i < (options.httpCount ?? 1); i++) {
                const attempt = await dispatch(
                  "http://127.0.0.1:18787/forbidden-synthetic-egress", "fetch", init.method, init.body,
                );
                aborted = attempt.abort.mock.calls.length === 1;
              }
              // A zero-count rejection is intentionally possible: rejection alone
              // must never be accepted as evidence that interception worked.
              if (options.httpRejected ?? (aborted || options.httpCount === 0)) throw new Error("Blocked");
              return {};
            },
            WebSocket: class {
              onclose?: Handler;
              close() {}
              constructor() {
                queueMicrotask(() => {
                  for (let i = 0; i < (options.socketCount ?? 1); i++) {
                    routeSocket({
                      close: () => { if (options.socketClosed !== false) this.onclose?.(); },
                      connectToServer: connectSocket,
                    });
                  }
                  if (options.socketCount === 0 && options.socketClosed !== false) this.onclose?.();
                });
              }
            },
            setTimeout: (fn: Handler) => { timers.set(++nextTimer, fn); return nextTimer; },
            clearTimeout: (id: number) => { timers.delete(id); },
          });
          // Run the socket's queued route before its bounded timeout, without
          // waiting three seconds or introducing real transport/timer handles.
          await Promise.resolve();
          for (const timer of timers.values()) timer();
          return await result;
        }),
      };
      contexts.push(context);
      return context;
    }),
  };
  return { browser, contexts, evaluatedOffline, continueHTTP, fetchHTTP, connectSocket, recoveryBoundary };
}

describe("recovery harness quiet verdict (isolated, no recovery material)", () => {
  it("accepts only zero evidence", () => {
    expect(() => assertQuiet({ requests: 0, sockets: 0, console: 0, errors: 0 })).not.toThrow();
  });

  it.each([
    ["requests", "Unexpected browser request"],
    ["sockets", "Unexpected browser socket"],
    ["console", "Unexpected browser console output"],
    ["errors", "Unexpected browser exception"],
  ])("rejects %s independently of all other counters", (field, message) => {
    expect(() => assertQuiet({ requests: 0, sockets: 0, console: 0, errors: 0, [field]: 1 }))
      .toThrow(message);
  });

  it.each([
    ["console", "Unexpected browser console output"],
    ["pageerror", "Unexpected browser exception"],
    ["download", "Unexpected browser exception"],
  ] as const)("rejects an independently emitted %s through its registered page listener", async (pageEvent, message) => {
    const fixture = browserDouble({ recovery: true, pageEvent });

    // Bootstrap passes with zero evidence. Only this event occurs during the
    // inert creator evaluation, before the ordinary post-creation quiet verdict.
    await expect(checkRecoveryBrowser(fixture.browser, "")).rejects.toThrow(message);

    expect(fixture.contexts).toHaveLength(1);
    expect(fixture.evaluatedOffline).toEqual([true]);
    expect(fixture.contexts[0].setOffline.mock.calls).toEqual([[true]]);
    expect(fixture.contexts[0].close).toHaveBeenCalledOnce();
    expect(fixture.continueHTTP).not.toHaveBeenCalled();
    expect(fixture.fetchHTTP).not.toHaveBeenCalled();
    expect(fixture.connectSocket).not.toHaveBeenCalled();
  });
});

describe("recovery harness negative controls", () => {
  it("requires intercepted abort/closure and never forwards HTTP or connects a socket", async () => {
    const fixture = browserDouble();
    await checkRecoveryGuards(fixture.browser, "/* inert, non-secret bundle */");
    expect(fixture.continueHTTP).not.toHaveBeenCalled();
    expect(fixture.fetchHTTP).not.toHaveBeenCalled();
    expect(fixture.connectSocket).not.toHaveBeenCalled();
    expect(fixture.contexts).toHaveLength(1);
    expect(fixture.browser.newContext).toHaveBeenCalledWith({
      serviceWorkers: "block", acceptDownloads: false,
    });
    expect(fixture.contexts[0].setOffline.mock.calls).toEqual([[true], [false]]);
    expect(fixture.evaluatedOffline).toEqual([true, false, false]);
    expect(fixture.contexts[0].close).toHaveBeenCalledOnce();
  });

  it.each([
    { httpCount: 0, httpRejected: true },
    { httpCount: 2, httpRejected: true },
    { httpCount: 1, httpRejected: false },
  ])("rejects invalid HTTP control %j", async options => {
    const fixture = browserDouble(options);
    await expect(checkRecoveryGuards(fixture.browser, "")).rejects.toThrow("Network negative control failed");
    expect(fixture.contexts[0].close).toHaveBeenCalledOnce();
  });

  it.each([
    { socketCount: 0, socketClosed: true },
    { socketCount: 2, socketClosed: true },
    { socketCount: 1, socketClosed: false },
  ])("rejects invalid socket control %j", async options => {
    const fixture = browserDouble(options);
    await expect(checkRecoveryGuards(fixture.browser, "")).rejects.toThrow("Socket negative control failed");
    expect(fixture.contexts[0].close).toHaveBeenCalledOnce();
  });

  it("keeps both creation and recovery offline, without executing either callback", async () => {
    const fixture = browserDouble({ recovery: true });
    await expect(checkRecoveryBrowser(fixture.browser, "")).rejects.toBe(fixture.recoveryBoundary);
    expect(fixture.contexts).toHaveLength(2);
    expect(fixture.evaluatedOffline).toEqual([true, true]);
    for (const context of fixture.contexts) {
      expect(context.setOffline.mock.calls).toEqual([[true]]);
      expect(context.close).toHaveBeenCalledOnce();
    }
  });
});
