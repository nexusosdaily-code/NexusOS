/**
 * Forwarding address for our browser-run Nostr relay.
 *
 * Nostr apps connect to /ws/relay. The founder's browser connects out to
 * /ws/relay-host and holds the line open. This server keeps no notes: it only
 * passes messages between the two, and refuses what the relay rule refuses.
 */
import type { Express } from "express";
import type { IncomingMessage, Server } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { verifyEvent, type Event } from "nostr-tools";
import { relayRefusal } from "@shared/nostr-relay-rule";

const MAX_APPS = 50;
const MAX_BYTES = 96 * 1024;
const MESSAGES_PER_10S = 60;
const MAX_BUFFERED = 2 * 1024 * 1024;

export interface RelayOptions {
  owner: () => string;
  /** Resolves true only for a same-site, signed-in founder connection. */
  authoriseHost: (ws: WebSocket, req: IncomingMessage) => Promise<boolean>;
  /** Re-checked while the line is open, so signing out closes it. */
  stillHost: (ws: WebSocket) => Promise<boolean>;
}

const send = (ws: WebSocket | null, data: unknown) => {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED) { ws.close(1013, "Too slow"); return; }
  ws.send(JSON.stringify(data));
};

/** Our own posts are also offered to our relay. Nothing happens while it is offline. */
export function offerToOwnRelay(event: Event) { offer(event); }
let offer: (event: Event) => void = () => {};

export function registerNostrRelay(app: Express, server: Server, options: RelayOptions) {
  let host: WebSocket | null = null;
  offer = event => send(host, { own: event });
  const apps = new Map<string, WebSocket>();
  const appServer = new WebSocketServer({ noServer: true, maxPayload: MAX_BYTES });
  const hostServer = new WebSocketServer({ noServer: true, maxPayload: MAX_BYTES });

  app.get("/api/nostr/relay-status", (_req, res) => {
    res.json({ online: host !== null, apps: apps.size, owner: options.owner() });
  });
  // NIP-11 description for Nostr apps.
  app.get("/ws/relay", (_req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.type("application/nostr+json").send(JSON.stringify({
      name: "NexusOS relay",
      description: "Notes from NexusOS. Online only while our relay browser is open.",
      pubkey: options.owner(),
      supported_nips: [1, 9, 11],
      limitation: { restricted_writes: true, max_message_length: MAX_BYTES },
    }));
  });

  const offline = (ws: WebSocket, message: unknown[]) => {
    const [type, first] = message;
    if (type === "EVENT") send(ws, ["OK", (first as Event)?.id ?? "", false, "error: relay is offline"]);
    if (type === "REQ") send(ws, ["CLOSED", first, "error: relay is offline"]);
  };

  appServer.on("connection", ws => {
    ws.on("error", () => {});
    if (apps.size >= MAX_APPS) { ws.close(1013, "Relay is busy"); return; }
    const id = randomUUID();
    apps.set(id, ws);
    let count = 0, windowStart = Date.now();
    ws.on("message", data => {
      if (Date.now() - windowStart > 10_000) { count = 0; windowStart = Date.now(); }
      if (++count > MESSAGES_PER_10S) { ws.close(1008, "Too many messages"); return; }
      let message: unknown;
      try { message = JSON.parse(data.toString()); } catch { message = null; }
      if (!Array.isArray(message) || !["EVENT", "REQ", "CLOSE"].includes(message[0])) {
        send(ws, ["NOTICE", "unsupported message"]);
        return;
      }
      if (message[0] === "EVENT") {
        const event = message[1] as Event;
        let refusal = "invalid: bad signature";
        try {
          if (verifyEvent(event)) refusal = relayRefusal(event, JSON.stringify(event).length, options.owner());
        } catch { /* malformed */ }
        if (refusal) { send(ws, ["OK", event?.id ?? "", false, refusal]); return; }
      }
      if (!host) offline(ws, message);
      else send(host, { c: id, m: message });
    });
    ws.on("close", () => { apps.delete(id); send(host, { c: id, closed: true }); });
  });

  const dropApps = () => apps.forEach(ws => ws.close(1012, "Relay restarted"));

  hostServer.on("connection", async (ws, req) => {
    ws.on("error", () => {});
    try {
      if (!await options.authoriseHost(ws, req)) { ws.close(1008, "Founder sign-in required"); return; }
    } catch { ws.close(1011, "Could not check sign-in"); return; }
    if (ws.readyState !== WebSocket.OPEN) return;
    const previous = host;
    host = ws;
    previous?.close(4000, "Relay started somewhere else");
    // Subscriptions live in the browser, so apps must ask a new host again.
    dropApps();
    ws.on("message", async data => {
      if (host !== ws || !await options.stillHost(ws)) return;
      try {
        const { c, m } = JSON.parse(data.toString());
        if (typeof c === "string" && Array.isArray(m)) send(apps.get(c) ?? null, m);
      } catch { /* ignore a malformed frame */ }
    });
    ws.on("close", () => { if (host === ws) { host = null; dropApps(); } });
    send(ws, { ready: true });
  });

  const heartbeat = setInterval(() => {
    if (host) void options.stillHost(host);
    host?.ping();
    apps.forEach(ws => ws.ping());
  }, 30_000);
  heartbeat.unref?.();

  server.on("upgrade", (req, socket, head) => {
    let path: string;
    try { path = new URL(req.url ?? "", "http://socket.invalid").pathname; } catch { return; }
    const target = path === "/ws/relay" ? appServer : path === "/ws/relay-host" ? hostServer : undefined;
    if (target) target.handleUpgrade(req, socket, head, ws => target.emit("connection", ws, req));
  });
  server.once("close", () => {
    clearInterval(heartbeat);
    appServer.clients.forEach(ws => ws.terminate());
    hostServer.clients.forEach(ws => ws.terminate());
    host = null;
  });
}
