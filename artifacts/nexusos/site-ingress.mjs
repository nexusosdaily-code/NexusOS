import { createConnection, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { createDevelopmentIngress } from "./development-ingress.mjs";

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("A valid PORT is required for the NexusOS web service");
}

// One NexusOS server must own HTML as well as the API: it applies the same
// request guards, origin handling, session logic and per-host metadata as before.
// This listener only connects the web artifact's route to that local server.
// Connect over the workspace interface, not loopback: the existing development
// access gate grants special access to loopback health/API requests.
const backendHost = Object.values(networkInterfaces()).flat()
  .find(address => address?.family === "IPv4" && !address.internal)?.address;
if (!backendHost) throw new Error("NexusOS requires a non-loopback workspace interface");

const ingress = process.env.NODE_ENV === "development"
  ? createDevelopmentIngress({ backendHost })
  : createServer({ allowHalfOpen: true }, (browser) => {
  const nexus = createConnection({ host: backendHost, port: 8080, allowHalfOpen: true });
  browser.on("error", () => nexus.destroy());
  nexus.on("error", () => {
    if (!nexus.connecting && nexus.bytesWritten === 0 && !browser.destroyed) {
      browser.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 3\r\nContent-Length: 0\r\n\r\n");
    } else {
      browser.destroy();
    }
  });
  browser.on("close", () => nexus.destroy());
  nexus.on("close", (hadError) => { if (!hadError) browser.end(); });
  browser.pipe(nexus).pipe(browser);
});
ingress.listen(port, "0.0.0.0");
