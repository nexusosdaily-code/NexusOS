// Synthetic loopback-only child: do not force exit or unref resources. Its
// parent requires natural process exit, including request deadline cleanup.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import {
  createNestedAssetHost, probeNestedAssetHost, assertNestedProbeOutcome,
  checkNestedAssetHostControls,
} from "./collection-renaming-isolation.mjs";

const child = "/assets/synthetic-child.js";
const policy = "default-src 'none'; script-src 'self'; script-src-attr 'none'; " +
  "style-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'none'; " +
  "img-src data:; object-src 'none'; base-uri 'none'; form-action 'none'";
const fixture = {
  nestedWorkerAssets: [child], policy,
  assets: new Map([[child, 'postMessage("synthetic");']]),
};

async function listen(server, port = 0) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

async function assertListenerClosed(origin) {
  // Rebinding proves the owned listener released its port, not merely that
  // some client stopped reading. No application service is contacted.
  const replacement = createServer();
  await listen(replacement, Number(new URL(origin).port));
  await new Promise(resolve => replacement.close(resolve));
  assert.equal(replacement.listening, false);
}

async function interruptedHostClients() {
  const host = await createNestedAssetHost(fixture, policy, []);
  const clients = [];
  const closures = [];
  try {
    // Leave headers incomplete so neither the HTTP handler nor the upgrade
    // handler has finished parsing the request when the client disconnects.
    for (const headers of [
      `GET ${child} HTTP/1.1\r\nHost: localhost\r\n`,
      `GET ${child} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n`,
    ]) {
      const socket = connect(Number(new URL(host.origin).port), "127.0.0.1");
      clients.push(socket);
      const closed = once(socket, "close");
      closures.push(closed);
      await once(socket, "connect");
      await new Promise(resolve => socket.write(headers, resolve));
      socket.destroy();
      await closed;
    }
    // Also hold incomplete HTTP and upgrade clients open during host teardown.
    for (const extra of ["", "Connection: Upgrade\r\nUpgrade: websocket\r\n"]) {
      const socket = connect(Number(new URL(host.origin).port), "127.0.0.1");
      clients.push(socket);
      closures.push(once(socket, "close"));
      await once(socket, "connect");
      await new Promise(resolve => socket.write(
        `GET ${child} HTTP/1.1\r\nHost: localhost\r\n${extra}`, resolve));
    }
    // Flush a complete request on another connection to ensure the host has
    // accepted the preceding sockets before closing, without sleeps.
    const result = await probeNestedAssetHost(host.origin, child);
    assert.equal(result.body, fixture.assets.get(child));
    assert.equal(result.headers["content-security-policy"], policy);
    assert.deepEqual(host.unexpected, []);
    await host.close(); // Includes the host's listening/socket-count assertions.
    await Promise.all(closures);
    assert.ok(clients.every(socket => socket.destroyed));
    await assertListenerClosed(host.origin);
  } finally {
    for (const socket of clients) socket.destroy();
    // If an assertion failed before teardown, still release owned resources.
    // A second close is safe for this disposable host.
    await host.close();
  }
}

async function stalledProbes(abort) {
  const sockets = new Set();
  const serverClosures = [];
  const arrivals = [];
  let ready;
  const allArrived = new Promise(resolve => { ready = resolve; });
  function arrived(req, res) {
    arrivals.push(req.url);
    if (req.url === "/partial") {
      res.writeHead(403, { "Content-Length": "100" });
      res.write("incomplete"); // Receiving 403 is not enough: body must finish.
    }
    if (arrivals.length === 3) ready();
  }
  const server = createServer(arrived);
  server.on("upgrade", (req, socket) => {
    arrived(req);
    // The synthetic peer never sends a handshake, but must consume EOF and
    // close its half of the connection when the probing client disconnects.
    socket.on("end", () => socket.destroy());
    socket.resume();
  });
  server.on("connection", socket => {
    sockets.add(socket);
    serverClosures.push(new Promise(resolve => socket.once("close", resolve)));
    socket.on("close", () => sockets.delete(socket));
  });
  const origin = await listen(server);
  const controllers = Array.from({ length: 3 }, () => new AbortController());
  const faults = [
    { kind: "stalled-headers", path: "/headers" },
    { kind: "stalled-body", path: "/partial" },
    { kind: "stalled-upgrade", path: "/upgrade", upgrade: true },
  ];
  let pending;
  try {
    // Attach rejection handlers immediately, before aborting any sibling.
    pending = Promise.allSettled(faults.map((fault, i) =>
      probeNestedAssetHost(origin, fault.path, "GET", fault.upgrade, {
        signal: controllers[i].signal,
      })));
    await allArrived;
    if (abort) controllers.forEach(controller => controller.abort());
    const outcomes = await pending;
    assert.equal(outcomes.length, 3);
    for (const [i, outcome] of outcomes.entries()) {
      assert.equal(outcome.status, "rejected", "Interrupted probes must all reject");
      if (abort) assert.equal(outcome.reason.code, "ABORT_ERR");
      else assert.match(outcome.reason.message, /Nested host probe timed out/);
      assert.throws(() => assertNestedProbeOutcome(outcome, faults[i]),
        /must finish without timeout\/setup failure/,
        "The real host verdict must not accept aborts/timeouts as rejection evidence");
    }
    assert.deepEqual([...arrivals].sort(), faults.map(fault => fault.path).sort());
    // Do not hide probe leaks by having the server destroy their sockets.
    await Promise.all(serverClosures);
    assert.equal(sockets.size, 0, "Every probe must close its own connection");
  } finally {
    controllers.forEach(controller => controller.abort());
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    if (pending) await pending;
    await Promise.all(serverClosures);
    assert.equal(server.listening, false);
    assert.equal(sockets.size, 0);
    await assertListenerClosed(origin);
  }
}

const mode = process.argv[2];
if (mode === "host-aborts") await interruptedHostClients();
else if (mode === "probe-aborts") await stalledProbes(true);
else if (mode === "probe-timeouts") await stalledProbes(false);
else if (mode === "allowlist") await checkNestedAssetHostControls(fixture);
else throw new Error(`Unknown cleanup scenario: ${mode}`);
console.log(`CLEANUP VERIFIED ${mode}: all requests settled, sockets and listeners closed`);
