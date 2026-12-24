// Process-only reporting controls. These are not browser/VM portability evidence.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer as realCreateServer, get } from "node:http";
import path from "node:path";
import { COLLECTION_V0_1_PROGRAM_IDS, MAP_PROGRAM_IDS } from "../../../shared/wls-library-catalogue";
import { getCollectionProgramSource } from "../../../shared/wls-library";

const modes = JSON.parse(process.env.LOCKED_RUNNER_MODES || "{}") as Record<string, string>;
const record = (event: string, engine?: string, checks?: string[], details?: { url?: string; method?: string; programIds?: string[]; pattern?: string; serviceWorkers?: unknown }) =>
  appendFileSync(process.env.LOCKED_RUNNER_TRACE!, JSON.stringify({ event, engine, checks, ...details }) + "\n");
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const localRequests = [
  { mode: "local-missing-asset", pathname: "/missing.js", method: "GET", search: "" },
  ...["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"].map(method => ({
    mode: `local-method-${method}`, pathname: "/index.html", method, search: "",
  })),
  ...["GET", "HEAD"].map(method => ({
    mode: `local-query-${method}`, pathname: "/index.html", method, search: "?synthetic=1",
  })),
];
const deliveryRequests = ["/", "/index.html"].flatMap(pathname =>
  ["GET", "HEAD"].map(method => ({
    mode: `delivery-rejection-${pathname === "/" ? "root" : "index"}-${method}`,
    pathname, method,
  })));
let sentinel: ReturnType<typeof realCreateServer>;
let requestingEngine: string | undefined;
let upgradedSocketClosed: Promise<void> | undefined;

// Keep the runner's real loopback sentinel and observe its actual lifecycle.
export const createServer: typeof realCreateServer = (...args: any[]) => {
  const server = realCreateServer(...args);
  sentinel = server;
  server.once("listening", () => record("sentinel-listening"));
  // Observe the real request event, not merely an attempted client connection.
  server.on("request", () => record("sentinel-arrival", requestingEngine));
  server.on("upgrade", (_request, socket) => {
    const engine = requestingEngine;
    record("sentinel-upgrade", engine);
    // Observe, but do not replace, the unchanged runner's socket destruction.
    const destroy = socket.destroy;
    socket.destroy = function (...args) {
      const result = destroy.apply(this, args);
      assert.ok(this.destroyed);
      record("sentinel-socket-destroy", engine);
      return result;
    };
    upgradedSocketClosed = new Promise<void>(resolve => {
      socket.once("close", () => {
        record("sentinel-socket-close", engine);
        resolve();
      });
    });
  });
  server.once("close", () => record("sentinel-close"));
  return server;
};

// Exercise the real runner's observer installation checks without running Vite,
// its subprocess, application configuration, or any application entrypoint.
export async function build(options: any) {
  record("build");
  const mode = modes.build;
  if (mode === "rejected") throw Error("Synthetic Vite build rejected");
  for (const file of ["wls-library.ts", "wls-collection-vm.ts", "wls-map-vm.ts"]) {
    if (mode === `missing-observer:${file}`) continue;
    const id = path.resolve("shared", file);
    // Alter only the disposable transform input, never the canonical file.
    const source = mode === `missing-anchor:${file}` ? "// observer anchor absent" : readFileSync(id, "utf8");
    options.plugins[0].transform(source, id);
  }
  // These reach the real runner's output validation only after all observers
  // have been installed successfully.
  if (mode === "array-bundle") return [];
  if (mode === "missing-output") return {};
  if (mode === "invalid-output") return { output: null };
  if (mode === "invalid-asset") return { output: [{ type: "asset", fileName: "index.html", source: null }] };
  return { output: [{ type: "asset", fileName: "index.html", source: "<!doctype html>" }] };
}

function engine(name: string) {
  return {
    async launch() {
      record("launch", name);
      const mode = modes[name];
      // Allow setup/readiness/evidence and both cleanup steps to fail in the same disposable run.
      const failures = mode?.split("+") ?? [];
      const localRequest = localRequests.find(request => failures.includes(request.mode));
      const deliveryRequest = deliveryRequests.find(request => failures.includes(request.mode));
      if (mode === "missing") throw Error(`Executable doesn't exist at /disposable/${name}/browser`);
      if (mode === "host-library") throw Error(`${name}: error while loading shared libraries: libFixtureMissing.so`);
      return {
        version() {
          if (failures.includes("version")) {
            record("version", name);
            throw Error(`Synthetic ${name} browser.version failure`);
          }
          return "stand-in-only";
        },
        async close() {
          record("browser-close", name);
          if (failures.includes("browser-close")) throw Error(`Synthetic ${name} browser close failure`);
        },
        async newContext(options?: { serviceWorkers?: unknown }) {
          // Option-contract evidence only: no native service worker is created.
          // Record before asserting: combined service-worker-options+browser-close
          // controls retain the rejected option even when cleanup masks its error.
          if (failures.includes("service-worker-options") || options?.serviceWorkers !== "block") {
            record("service-worker-options", name, undefined, { serviceWorkers: options?.serviceWorkers });
          }
          assert.equal(options?.serviceWorkers, "block", "Runner context must block service workers (option contract only)");
          if (failures.includes("new-context")) {
            record("new-context", name);
            throw Error(`Synthetic ${name} newContext failure`);
          }
          let requestHandler: ((route: any) => unknown) | undefined;
          let socketHandler: ((socket: any) => unknown) | undefined;
          return {
            async route(pattern: string, handler: NonNullable<typeof requestHandler>) {
              if (failures.includes("route-setup")) {
                record("route-setup", name);
                throw Error(`Synthetic ${name} route setup failure`);
              }
              assert.equal(pattern, "**/*", "HTTP interception must register the catch-all pattern");
              assert.equal(typeof handler, "function");
              requestHandler = handler;
              if (failures.includes("interception-contract")) record("http-registration", name, undefined, { pattern });
            },
            async routeWebSocket(pattern: string, handler: NonNullable<typeof socketHandler>) {
              if (failures.includes("websocket-setup")) {
                record("websocket-setup", name);
                throw Error(`Synthetic ${name} routeWebSocket setup failure`);
              }
              assert.equal(pattern, "**/*", "WebSocket interception must register the catch-all pattern");
              assert.equal(typeof handler, "function");
              socketHandler = handler;
              if (failures.includes("interception-contract")) record("websocket-registration", name, undefined, { pattern });
            },
            on() {},
            async close() {
              record("context-close", name);
              if (failures.includes("context-close")) {
                // A later browser-close rejection masks this error in the runner.
                record("context-close-rejection", name);
                throw Error(`Synthetic ${name} context close failure`);
              }
            },
            async newPage() {
              // Check registration before any synthetic request can manually
              // invoke a captured handler and conceal a missing interception.
              assert.ok(requestHandler, "HTTP interception must be registered before newPage");
              assert.ok(socketHandler, "WebSocket interception must be registered before newPage");
              const registeredRequestHandler = requestHandler;
              const registeredSocketHandler = socketHandler;
              if (failures.includes("interception-contract")) record("interception-ready", name);
              if (failures.includes("new-page")) {
                record("new-page", name);
                throw Error(`Synthetic ${name} newPage failure`);
              }
              let localOrigin: string;
              return {
                async goto(origin: string) {
                  if (localRequest || deliveryRequest) {
                    // Discover the actual ephemeral sentinel origin from the
                    // unchanged runner, never from an environment override.
                    localOrigin = new URL(origin).origin;
                    record("local-navigation", name, undefined, { url: origin });
                  }
                  if (failures.includes("navigation-rejection")) {
                    record("navigation-rejection", name);
                    // Reject immediately without a request, timer or fixture execution.
                    throw Error(`Synthetic ${name} page.goto navigation failure`);
                  }
                  if (failures.includes("sentinel-arrival") || failures.includes("sentinel-upgrade")) {
                    const address = sentinel.address();
                    assert.ok(sentinel.listening && address && typeof address !== "string");
                    assert.equal(address.address, "127.0.0.1");
                    // Never use an app origin, external target, or guessed port.
                    // Only the exact disposable server supplied by the runner is allowed.
                    assert.equal(origin, `http://127.0.0.1:${address.port}`);
                    requestingEngine = name;
                    try {
                      if (failures.includes("sentinel-upgrade")) {
                        assert.equal(upgradedSocketClosed, undefined);
                        await new Promise<void>((resolve, reject) => {
                          let reset = false;
                          const request = get(`${origin}/sentinel-upgrade`, {
                            agent: false,
                            headers: {
                              Connection: "Upgrade", Upgrade: "websocket",
                              "Sec-WebSocket-Version": "13",
                              "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
                            },
                          }, response => {
                            response.resume();
                            reject(Error("Upgrade unexpectedly received an HTTP response"));
                          });
                          request.on("upgrade", (_response, socket) => {
                            socket.destroy();
                            reject(Error("Sentinel unexpectedly accepted the upgrade"));
                          });
                          request.on("error", error => {
                            if ((error as NodeJS.ErrnoException).code !== "ECONNRESET") reject(error);
                            else reset = true;
                          });
                          request.on("close", () => {
                            try {
                              assert.ok(reset, "Upgrade client must observe the destroyed socket");
                              resolve();
                            } catch (error) { reject(error); }
                          });
                        });
                        // A client reset alone does not prove server upgrade arrival.
                        assert.ok(upgradedSocketClosed, "The real sentinel must emit upgrade");
                        await upgradedSocketClosed;
                        return;
                      }
                      await new Promise<void>((resolve, reject) => {
                        const request = get(`${origin}/sentinel-arrival`, { agent: false }, response => {
                          response.on("error", reject);
                          response.on("end", () => {
                            try {
                              assert.equal(response.statusCode, 403);
                              assert.ok(response.complete);
                              record("sentinel-response-consumed", name);
                              resolve();
                            } catch (error) { reject(error); }
                          });
                          response.resume();
                        });
                        request.on("error", reject);
                      });
                    } finally { requestingEngine = undefined; }
                  }
                },
                async waitForFunction() {
                  // Make an accidental continuation after rejected navigation visible.
                  if (failures.includes("navigation-rejection")) record("readiness", name);
                  if (failures.includes("readiness-timeout")) {
                    record("readiness-timeout", name);
                    // Reject immediately: no timer, browser or fixture execution.
                    throw Error(`Synthetic ${name} page.waitForFunction fixture readiness timeout`);
                  }
                },
                async evaluate() {
                  record("evaluate", name);
                  if (failures.includes("assertion")) {
                    // Reject before returning evidence, even when browser cleanup
                    // will replace this diagnostic in the real runner's finally.
                    record("assertion-rejection", name);
                    throw Error("Synthetic browser assertion: map entries differ");
                  }
                  if (failures.includes("forwarded-request")) {
                    // Bypass route handlers so only the real sentinel's arrivals
                    // evidence changes. Never use an app or external address.
                    const address = sentinel.address();
                    assert.ok(sentinel.listening && address && typeof address !== "string");
                    assert.equal(address.address, "127.0.0.1");
                    record("forwarded-request", name);
                    requestingEngine = name;
                    try {
                      await new Promise<void>((resolve, reject) => {
                        const request = get({
                          hostname: "127.0.0.1", port: address.port,
                          path: "/synthetic-forwarded-request", agent: false,
                        }, response => {
                          response.on("error", reject);
                          response.on("end", () => {
                            try {
                              assert.equal(response.statusCode, 403, "Real sentinel rejects forwarded requests");
                              assert.ok(response.complete);
                              record("forwarded-response-403", name);
                              resolve();
                            } catch (error) { reject(error); }
                          });
                          response.resume();
                        });
                        request.on("error", reject);
                      });
                    } finally { requestingEngine = undefined; }
                  }
                  // Invoke the unchanged runner's registered handlers, not a
                  // replacement assertion or a real network/socket connection.
                  if (deliveryRequest) {
                    const url = new URL(deliveryRequest.pathname, localOrigin).href;
                    record(deliveryRequest.mode, name, undefined, { url, method: deliveryRequest.method });
                    await registeredRequestHandler({
                      request: () => ({ url: () => url, method: () => deliveryRequest.method }),
                      abort: () => record("request-abort", name),
                      async fulfill(options: { body: string; contentType: string }) {
                        record("fulfill-attempt", name, undefined, { url, method: deliveryRequest.method });
                        assert.equal(options.body, "<!doctype html>");
                        assert.equal(options.contentType, "text/html");
                        // Reject delivery only after the real handler selected a
                        // permitted in-memory asset. No real HTTP request is made.
                        throw Error(`Synthetic ${name} route.fulfill delivery failure`);
                      },
                    });
                  }
                  if (localRequest) {
                    const url = new URL(localRequest.pathname + localRequest.search, localOrigin).href;
                    record(localRequest.mode, name, undefined, { url, method: localRequest.method });
                    await registeredRequestHandler({
                      request: () => ({ url: () => url, method: () => localRequest.method }),
                      abort: () => record("request-abort", name),
                      fulfill: () => { throw Error("Synthetic forbidden local request was fulfilled"); },
                    });
                  }
                  if (failures.includes("forbidden-request") || failures.includes("request-abort-rejection")) {
                    record("forbidden-request", name);
                    await registeredRequestHandler({
                      request: () => ({
                        url: () => "https://blocked.invalid/synthetic-request",
                        method: () => "GET",
                      }),
                      async abort() {
                        if (failures.includes("request-abort-rejection")) {
                          record("request-abort-attempt", name);
                          throw Error(`Synthetic ${name} route.abort failure`);
                        }
                        record("request-abort", name);
                      },
                      fulfill: () => { throw Error("Synthetic forbidden request was fulfilled"); },
                    });
                  }
                  if (failures.includes("forbidden-websocket")) {
                    record("forbidden-websocket", name);
                    await registeredSocketHandler({
                      url: () => "wss://blocked.invalid/synthetic-socket",
                      close: () => record("socket-close", name),
                    });
                  }
                  const programs = (ids: readonly string[]) => ids.map(id => ({
                    id, sha256: sha256(getCollectionProgramSource(id)),
                  }));
                  const manifest = "synthetic collection manifest";
                  const mapManifest = "synthetic map manifest";
                  const evidence = {
                    manifest, mapManifest,
                    locked: { manifestSha256: sha256(manifest), programs: programs(COLLECTION_V0_1_PROGRAM_IDS) },
                    mapLocked: { manifestSha256: sha256(mapManifest), programs: programs(MAP_PROGRAM_IDS) },
                    checks: Array.from({ length: 7 }, (_, i) => `synthetic reporting control ${i + 1}`),
                  };
                  for (const [kind, locked, otherIds] of [
                    ["collection", evidence.locked, MAP_PROGRAM_IDS],
                    ["map", evidence.mapLocked, COLLECTION_V0_1_PROGRAM_IDS],
                  ] as const) {
                    const mutation = failures.find(failure => failure.startsWith(`${kind}-programs-`));
                    if (!mutation) continue;
                    switch (mutation.slice(`${kind}-programs-`.length)) {
                      case "empty": locked.programs = []; break;
                      case "omitted": locked.programs.pop(); break;
                      // Preserve length and valid digests while hiding one canonical ID.
                      case "duplicate": locked.programs[1] = { ...locked.programs[0] }; break;
                      case "extra-duplicate": locked.programs.push({ ...locked.programs[0] }); break;
                      case "wrong-catalogue": locked.programs[0] = programs(otherIds)[0]; break;
                      case "missing-list": Reflect.deleteProperty(locked, "programs"); break;
                      case "reordered": locked.programs.reverse(); break;
                      default: throw Error(`Unknown source membership mutation: ${mutation}`);
                    }
                    // Independent of digest corruption and shortened check-count controls:
                    // every returned digest and all seven check groups remain valid.
                    assert.equal(evidence.locked.manifestSha256, sha256(manifest));
                    assert.equal(evidence.mapLocked.manifestSha256, sha256(mapManifest));
                    for (const entry of [...(evidence.locked.programs ?? []), ...(evidence.mapLocked.programs ?? [])]) {
                      assert.equal(entry.sha256, sha256(getCollectionProgramSource(entry.id)));
                    }
                    assert.equal(evidence.checks.length, 7);
                    record(mutation, name, evidence.checks, { programIds: locked.programs?.map(entry => entry.id) });
                  }
                  if (failures.includes("collection-manifest-digest")) {
                    evidence.locked.manifestSha256 = "incorrect";
                    // Preserve the injected corruption even if cleanup replaces the assertion diagnostic.
                    record("collection-manifest-digest", name);
                  }
                  if (failures.includes("collection-source-digest")) {
                    evidence.locked.programs[0].sha256 = "incorrect";
                    record("collection-source-digest", name);
                  }
                  if (failures.includes("map-manifest-digest")) {
                    evidence.mapLocked.manifestSha256 = "incorrect";
                    record("map-manifest-digest", name);
                  }
                  if (failures.includes("map-digest")) {
                    evidence.mapLocked.programs[0].sha256 = "incorrect";
                    record("map-digest", name);
                  }
                  if (failures.includes("check-count")) {
                    evidence.checks.pop();
                    // Keep the shortened evidence visible if cleanup replaces the assertion diagnostic.
                    record("check-count", name, evidence.checks);
                  }
                  if (failures.includes("forwarded-request")) record("forwarded-evidence", name, evidence.checks);
                  return evidence;
                },
              };
            },
          };
        },
      };
    },
  };
}

export const chromium = engine("chromium");
export const firefox = engine("firefox");
export const webkit = engine("webkit");
