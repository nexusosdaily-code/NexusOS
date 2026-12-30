import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { createDevelopmentIngress } from "../../artifacts/nexusos/development-ingress.mjs";
import { isForbiddenRequestPath } from "../../artifacts/api-server/server/request-path-security.ts";
import { browserSessionRequestGuard } from "../../artifacts/api-server/server/browser-session-policy.ts";

const host = Object.values(networkInterfaces()).flat()
  .find(address => address?.family === "IPv4" && !address.internal)?.address;
if (!host) throw new Error("Fixture requires the same non-loopback boundary as ingress");
const [role, destination] = process.argv.slice(2);
const sockets = new Set();
const server = role === "ingress"
  ? createDevelopmentIngress({
    backendHost: host, backendPort: Number(destination),
    probeIntervalMs: 60, connectTimeoutMs: 200,
    report: message => process.send({ report: message }),
  })
  : createServer((req, res) => {
    process.send({ request: { method: req.method, url: req.url, remote: req.socket.remoteAddress } });
    if (isForbiddenRequestPath(req.url, true)) return res.writeHead(404).end();
    // Run the original session guard, without storage, credentials or the API.
    req.path = req.url.split("?")[0];
    req.cookies = req.headers.cookie ? { auth_token: "synthetic" } : {};
    res.status = status => { res.statusCode = status; return res; };
    res.json = body => res.end(JSON.stringify(body));
    browserSessionRequestGuard(req, res, () => {
      if (req.url === "/interrupt") {
        req.resume();
        req.once("end", () => {
          process.send({ interrupted: true });
          req.socket.destroy();
        });
        return;
      }
      if (req.url === "/partial") {
        res.writeHead(200, { "Content-Length": "1000" });
        res.write("partial result");
        res.flushHeaders();
        setTimeout(() => req.socket.destroy(), 30);
        return;
      }
      if (req.url === "/api/private" && !req.cookies.auth_token) return res.writeHead(401).end();
      let body = "";
      req.on("data", chunk => { body += chunk; });
      req.on("end", () => res.end(JSON.stringify({ url: req.url, body })));
    });
  });
server.on("connection", socket => {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
});
server.listen(role === "backend" ? Number(destination || 0) : 0, host, () => {
  process.send({ ready: { host, port: server.address().port } });
});
process.on("message", message => {
  if (message !== "close") return;
  for (const socket of sockets) socket.destroy();
  server.close(() => process.exit(0));
});
