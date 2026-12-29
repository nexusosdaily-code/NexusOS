import { afterEach, expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { createServer as createViteServer } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import { developmentHmr } from "./vite-hmr";

// Native multi-tab edits/reloads/restart coverage (isolated Vite fixture):
// npm run test:browser-development-hmr
// probe-development-memory.ts intentionally disables HMR for its comparison.
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.reverse()) await close();
  cleanup.length = 0;
});

it("uses a dedicated path on the existing listener without a hard-coded browser host or port", () => {
  const server = createServer();
  expect(developmentHmr(server)).toEqual({ server, path: "/ws/vite-hmr" });
});

it("completes a real Vite handshake alongside independent application WebSockets", async () => {
  const server = createServer((_req, res) => res.end("fixture"));
  const peers: WebSocket[] = [];
  cleanup.push(async () => {
    for (const peer of peers) peer.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const application = new WebSocketServer({ noServer: true });
  cleanup.push(async () => {
    for (const peer of application.clients) peer.terminate();
    await new Promise<void>((resolve) => application.close(() => resolve()));
  });
  const paths = ["/ws/signaling", "/ws/streaming", "/ws/p2p-files"];
  server.on("upgrade", (req, socket, head) => {
    if (paths.includes(req.url!.split("?")[0])) {
      application.handleUpgrade(req, socket, head, (ws) => {
        application.emit("connection", ws, req);
      });
    }
  });
  application.on("connection", (ws) => ws.send("application-only"));
  const vite = await createViteServer({
    configFile: false, envFile: false,
    server: { middlewareMode: true, hmr: developmentHmr(server) },
    appType: "custom",
  });
  cleanup.push(() => vite.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  const connect = async (path: string, protocol?: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}${path}`, protocol);
    peers.push(ws);
    const message = once(ws, "message");
    await once(ws, "open");
    const [body] = await message;
    return body.toString();
  };
  expect(JSON.parse(await connect("/ws/vite-hmr", "vite-hmr"))).toEqual({ type: "connected" });
  for (const path of paths) expect(await connect(path)).toBe("application-only");
  // App traffic remains routable after the HMR connection has been established.
  expect(await connect("/ws/signaling")).toBe("application-only");
}, 20_000);
