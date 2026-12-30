import { createConnection, createServer } from "node:net";

const recoveryMessage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NexusOS — Development service unavailable</title>
<style>
body{margin:0;background:#081219;color:#e5eff2;font:17px/1.6 system-ui,sans-serif}
main{max-width:42rem;margin:10vh auto;padding:1.5rem}
h1{font-size:1.65rem;line-height:1.25}p{color:#b9cbd2}
nav{display:flex;flex-wrap:wrap;gap:.8rem;margin:1.5rem 0}
a{display:inline-block;color:#e5ffff;border:1px solid #5c939c;padding:.8rem 1rem;border-radius:.5rem;text-decoration:none}
a:focus-visible{outline:3px solid #80e8ff;outline-offset:4px}
</style></head><body><main>
<h1>NexusOS development backend unavailable.</h1>
<p>The website service is temporarily unavailable. This is not a password rejection.</p>
<p>Restart the API Server workflow, then reload the editor or page.
If the service has already recovered, use a button below to open it again.</p>
<nav aria-label="Development recovery">
<a href="/">Open NexusOS</a>
<a href="/ce-se-pipeline">Open CE–SE pipeline</a>
<a href="/wls-verifier/">Open WLS Verifier</a>
</nav>
<p>The web ingress is still running. Requests are not automatically retried.
If a save or other action was interrupted, check its result before submitting it again.</p>
<p>These links open pages only. They do not resubmit an interrupted action.
WLS Verifier is served separately; offline use requires prior preparation.</p>
</main></body></html>`;
const unavailableResponse = "HTTP/1.1 503 Service Unavailable\r\n" +
  "Connection: close\r\nCache-Control: no-store\r\n" +
  "Content-Type: text/html; charset=utf-8\r\nX-Content-Type-Options: nosniff\r\n" +
  "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\r\n" +
  `Content-Length: ${Buffer.byteLength(recoveryMessage)}\r\n\r\n${recoveryMessage}`;

// Development transport reachability only, not application readiness or an auth
// check. Never probe an HTTP route (even a GET may have application side effects).
// The caller supplies the same non-loopback destination as the normal ingress.
export function createDevelopmentIngress({
  backendHost, backendPort = 8080, probeIntervalMs = 3000,
  connectTimeoutMs = 2000, report = message => console.warn(message),
}) {
  let reachable;
  let stopped = false;
  let timer;
  let probe;
  const sockets = new Set();
  function record(next) {
    if (stopped || reachable === next) return;
    reachable = next;
    report(next
      ? "[NexusOS development] Backend connection available."
      : "[NexusOS development] Backend unavailable; ingress is still running. Restart the API Server workflow, then reload the editor or page. Interrupted actions are not retried.");
  }
  function connect() {
    const socket = createConnection({ host: backendHost, port: backendPort, allowHalfOpen: true });
    sockets.add(socket);
    const deadline = setTimeout(() => socket.destroy(new Error("Connection deadline")), connectTimeoutMs);
    socket.once("connect", () => { clearTimeout(deadline); record(true); });
    socket.once("close", () => { clearTimeout(deadline); sockets.delete(socket); });
    return socket;
  }
  function check() {
    if (stopped) return;
    probe = connect();
    probe.once("connect", () => probe.destroy());
    probe.once("error", () => record(false));
    probe.once("close", () => {
      if (!stopped) {
        timer = setTimeout(check, probeIntervalMs);
        timer.unref();
      }
    });
  }
  const server = createServer({ allowHalfOpen: true }, browser => {
    // Do not queue request bytes into a failed connection. Once connected, keep
    // the original byte stream, path, headers and remote-interface trust boundary.
    browser.pause();
    sockets.add(browser);
    const nexus = connect();
    let connected = false;
    let responseStarted = false;
    let failed = false;
    function unavailable() {
      if (failed || browser.destroyed) return;
      failed = true;
      record(false);
      // An explicit response also avoids an empty connection close inviting a
      // browser transport retry. The action's outcome may still be unknown.
      if (!responseStarted) browser.end(unavailableResponse);
      else browser.destroy(); // Never append a second response to partial bytes.
    }
    browser.on("error", () => nexus.destroy());
    browser.on("close", () => { sockets.delete(browser); nexus.destroy(); });
    nexus.once("connect", () => {
      connected = true;
      if (browser.destroyed) return nexus.destroy();
      nexus.on("data", () => { responseStarted = true; });
      browser.pipe(nexus).pipe(browser, { end: false });
    });
    nexus.on("end", () => {
      if (!responseStarted) unavailable();
      else browser.end();
      nexus.end();
    });
    nexus.on("error", unavailable);
    nexus.on("close", hadError => {
      if (!connected || !responseStarted) unavailable();
      else if (!hadError) browser.end();
    });
  });
  server.once("listening", check);
  // Stop probes before closing the listener, including when idle connections
  // would otherwise hold server.close() open.
  const close = server.close.bind(server);
  server.close = callback => {
    stopped = true;
    clearTimeout(timer);
    probe?.destroy();
    for (const socket of sockets) socket.destroy();
    return close(callback);
  };
  return server;
}
