import { createServer, type Server } from "node:http";
import cookieParser from "cookie-parser";
import express from "express";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const guests = new Set(["private:guest"]);
vi.mock("./db", () => ({
  pool: { query: async (_sql: string, [stream, user]: string[]) => ({ rows: guests.has(`${stream}:${user}`) ? [{}] : [] }) },
  db: {},
}));

import { wireLiveVideoRoutes } from "./fixtures/live-video-browser";
import { SessionSockets } from "./session-sockets";

const rooms = new Map(["pending", "live"].map(status => [status === "live" ? "private" : "waiting",
  { id: status === "live" ? "private" : "waiting", broadcasterId: "owner", isPublic: false, status, title: "Secret title" }]));
const sessions = new Map(["owner", "guest", "stranger"].map(userId =>
  [`token-${userId}`, { id: `session-${userId}`, userId, token: `token-${userId}`, expiresAt: new Date(Date.now() + 600_000) }]));
const removed: string[] = [];
const storage: any = {
  sessions,
  getStream: async (id: string) => rooms.get(id),
  getUser: async (id: string) => ({ id, username: id }),
  addStreamViewer: async () => ({ id: "viewer" }),
  removeStreamViewer: async (id: string, user: string) => { removed.push(`${id}:${user}`); },
  getStreamViewers: async () => [],
  checkRateLimit: async () => true,
  getActiveSocketSessions: async (ids: string[]) => [...sessions.values()].filter(s => ids.includes(s.id)),
  getSessionByToken: async (token: string) => sessions.get(token),
};

let server: Server, origin: string, registry: SessionSockets;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), cookieParser());
  server = createServer(app);
  registry = new SessionSockets(ids => storage.getActiveSocketSessions(ids));
  wireLiveVideoRoutes(app, server, storage, registry);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  registry.dispose();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

async function call(method: string, path: string, user?: string) {
  const response = await fetch(origin + path, { method, headers: user ? { Cookie: `auth_token=token-${user}` } : {} });
  return { status: response.status, body: await response.json().catch(() => null) };
}

describe("a private stream looks the same as one that does not exist", () => {
  const routes = [["GET", ""], ["POST", "/join"], ["POST", "/heartbeat"], ["POST", "/leave"],
    ["GET", "/viewers"], ["POST", "/start"], ["POST", "/end"]];
  for (const room of ["private", "waiting"]) for (const [method, suffix] of routes) {
    it(`${method} ${suffix || "/"} on a ${room} room, to a stranger`, async () => {
      expect(await call(method, `/api/streams/${room}${suffix}`, "stranger"))
        .toEqual(await call(method, `/api/streams/missing${suffix}`, "stranger"));
    });
  }
  it("also matches for a visitor who is not signed in, without the title", async () => {
    const hidden = await call("GET", "/api/streams/private");
    expect(hidden).toEqual(await call("GET", "/api/streams/missing"));
    expect(hidden.status).toBe(404);
    expect(JSON.stringify(hidden.body)).not.toContain("Secret title");
  });
  it("still lets the owner and an invited guest in", async () => {
    for (const user of ["owner", "guest"]) {
      expect((await call("GET", "/api/streams/private", user)).status).toBe(200);
      expect((await call("POST", "/api/streams/private/heartbeat", user)).status).toBe(200);
    }
    expect((await call("POST", "/api/streams/private/join", "guest")).status).toBe(200);
    expect((await call("POST", "/api/streams/private/leave", "guest")).status).toBe(200);
    expect(removed).toContain("private:guest");
  });
  it("closes the live socket with the same reason", async () => {
    const reason = (id: string, role: string) => new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${origin.replace("http", "ws")}/ws/streaming?streamId=${id}&role=${role}`,
        { headers: { Cookie: "auth_token=token-stranger", Origin: origin } });
      ws.on("close", (code, text) => resolve(`${code} ${text}`));
      ws.on("error", reject);
    });
    for (const role of ["viewer", "broadcaster"]) {
      expect(await reason("private", role)).toBe("1008 Stream not found");
      expect(await reason("missing", role)).toBe("1008 Stream not found");
    }
  });
});
