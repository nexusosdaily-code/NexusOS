import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { SessionSockets } from "./session-sockets";
import { P2P_MAX_HANDOVER_RETRIES, P2P_OFFER_MS, registerP2PFileChannel, type DeliveryJob } from "./p2p-file-channel";
import { DELIVERY_AGENT, deliveryAgentHandler, deliveryJobFor } from "./delivery-agent";
import { assertReferenceOnly, type CoordinatorJob } from "./coordinator-jobs";
import { P2P_NOTE_MIME } from "@shared/p2p-files";

/**
 * Delivery Agent: offer expiry and limited handover retries run as
 * Coordinator jobs; every retry is a new offer the recipient must accept,
 * and jobs hold server-generated references only.
 */
let server: Server, sessions: SessionSockets, channel: ReturnType<typeof registerP2PFileChannel>;
let origin: string, clients: WebSocket[];
let scheduled: DeliveryJob[], scheduleError: Error | undefined, withAgent: boolean;
const records = new Map<string, { id: string; userId: string; expiresAt: Date }>();
const inbox = new Map<WebSocket, any[]>();
const addr = (id: string) => `wnsp://Ψ(12,3,H)/${id}`;
const FILE = { name: "family-private-video.mp4", size: 10, type: "video/mp4" };

async function until(test: () => boolean) {
  const end = Date.now() + 2500;
  while (!test()) {
    if (Date.now() > end) throw new Error("Delivery fixture timed out");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
async function peer(id: string) {
  records.set(id, { id, userId: id, expiresAt: new Date(Date.now() + 60_000) });
  const ws = new WebSocket(origin.replace("http", "ws") + "/ws/p2p-files", { headers: { Origin: origin, Cookie: `auth_token=${id}` } });
  clients.push(ws); inbox.set(ws, []);
  ws.on("message", raw => inbox.get(ws)!.push(JSON.parse(raw.toString())));
  await until(() => inbox.get(ws)!.some(m => m.type === "ready"));
  return ws;
}
const send = (ws: WebSocket, value: unknown) => ws.send(JSON.stringify(value));
const messages = (ws: WebSocket, type: string) => inbox.get(ws)!.filter(m => m.type === type);
const job = (input: DeliveryJob): CoordinatorJob => {
  const q = deliveryJobFor(input);
  return { id: randomUUID(), jobKey: q.jobKey, kind: q.kind, targetChannel: q.targetChannel, refs: q.refs ?? {}, attempts: 1, maxAttempts: 1 } as unknown as CoordinatorJob;
};
const run = (input: DeliveryJob) => deliveryAgentHandler(() => channel)(job(input));

beforeEach(async () => {
  records.clear(); inbox.clear(); clients = []; scheduled = []; scheduleError = undefined;
  server = createServer();
  sessions = new SessionSockets(async ids => [...records.values()].filter(row => ids.includes(row.id)));
  channel = registerP2PFileChannel(server, sessions, {
    session: async token => records.get(token),
    settings: async id => ({ address: addr(id), muted: false }),
    resolve: async address => {
      const id = [...records.keys()].find(id => addr(id) === address);
      if (!id) throw new Error("unknown");
      return { userId: id, address };
    },
    ...(withAgent === false ? {} : { delivery: { schedule: async (j: DeliveryJob) => { if (scheduleError) throw scheduleError; scheduled.push(j); } } }),
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(async () => {
  withAgent = true;
  sessions.dispose(); channel.close();
  for (const ws of clients) ws.terminate();
  for (const ws of channel.wss.clients) ws.terminate();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

async function offered(sender: WebSocket, recipient: WebSocket, recipientId: string, file = FILE) {
  const before = messages(recipient, "offer").length;
  send(sender, { type: "offer", requestId: randomUUID(), recipient: addr(recipientId), file });
  await until(() => messages(recipient, "offer").length > before);
  return messages(recipient, "offer").at(-1)!;
}
async function accepted(sender: WebSocket, recipient: WebSocket, transferId: string) {
  const before = messages(sender, "accept").length;
  send(recipient, { type: "accept", id: transferId });
  await until(() => messages(sender, "accept").length > before);
}

describe("Delivery Agent offer expiry", () => {
  it("queues one expiry job per offer batch and expires only unaccepted, due offers", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    await until(() => scheduled.length === 1);
    expect(scheduled[0]).toMatchObject({ kind: "offer_expiry" });
    const due = scheduled[0] as Extract<DeliveryJob, { kind: "offer_expiry" }>;
    expect(due.at.getTime()).toBeGreaterThan(Date.now() + P2P_OFFER_MS - 5_000);
    // Not due yet: nothing happens.
    expect(await run(due)).toEqual({ kind: "finished", outcome: { expired: 0, open: 1 } });
    channel.transfers.get(offer.id)!.expires = Date.now() - 1;
    expect(await run(due)).toEqual({ kind: "finished", outcome: { expired: 1, open: 0 } });
    await until(() => messages(bob, "cancel").length === 1 && messages(alice, "cancel").length === 1);
    expect(messages(bob, "cancel")[0]).toMatchObject({ id: offer.id, reason: "Transfer timed out" });
  });

  it("never expires an offer the recipient accepted; that handover gets its own deadline job", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    await accepted(alice, bob, offer.id);
    await until(() => scheduled.length === 2);
    expect(scheduled[1]).toMatchObject({ kind: "handover_expiry", transferRef: offer.id });
    channel.transfers.get(offer.id)!.expires = Date.now() - 1;
    expect((await run(scheduled[0])).outcome).toEqual({ expired: 0, open: 1 });
    expect((await run(scheduled[1])).outcome).toEqual({ expired: 1 });
    await until(() => messages(bob, "cancel").length === 1);
  });

  it("falls back to the exact local deadline when an expiry job cannot be queued", async () => {
    scheduleError = new Error("store down");
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    await until(() => channel.transfers.get(offer.id)?.localExpiry === true);
  });
});

describe("Delivery Agent handover retries", () => {
  it("re-offers a failed handover a limited number of times, and the recipient must accept each one", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    let current = await offered(alice, bob, "bob");
    for (let attempt = 1; attempt <= P2P_MAX_HANDOVER_RETRIES; attempt++) {
      await accepted(alice, bob, current.id);
      send(alice, { type: "failed", id: current.id });
      await until(() => scheduled.some(j => j.kind === "handover_retry" && j.attempt === attempt));
      await until(() => messages(bob, "handover-failed").length === attempt);
      expect(messages(alice, "handover-failed").at(-1)).toEqual({ type: "handover-failed", id: current.id, attempt, maxAttempts: P2P_MAX_HANDOVER_RETRIES });
      // The recipient's second report is a no-op, and the failed transfer cannot be accepted again directly.
      send(bob, { type: "failed", id: current.id });
      send(bob, { type: "accept", id: current.id });
      await until(() => messages(bob, "error").length === attempt);
      expect(messages(bob, "error").at(-1).message).toBe("Transfer is not awaiting acceptance");
      const retry = scheduled.find(j => j.kind === "handover_retry" && j.attempt === attempt)!;
      expect(await run(retry)).toEqual({ kind: "finished", outcome: { reoffered: 1 } });
      await until(() => messages(bob, "offer").length === attempt + 1);
      const next = messages(bob, "offer").at(-1)!;
      expect(next).toMatchObject({ file: FILE, from: addr("alice"), retry: { of: current.id, attempt, maxAttempts: P2P_MAX_HANDOVER_RETRIES } });
      await until(() => messages(alice, "offered").some(m => m.id === next.id));
      // Consent still required: the agent created an offer, not an accepted transfer.
      expect(channel.transfers.get(next.id)!.accepted).toBe(false);
      expect(messages(alice, "accept").filter(m => m.id === next.id)).toEqual([]);
      // Running the same retry job again does nothing.
      expect((await run(retry)).outcome).toEqual({ reoffered: 0, gone: 1 });
      current = next;
    }
    await accepted(alice, bob, current.id);
    send(alice, { type: "failed", id: current.id });
    await until(() => messages(bob, "cancel").length === 1);
    expect(messages(bob, "cancel")[0]).toMatchObject({ id: current.id, reason: "Handover failed; the automatic retry limit was reached" });
    expect(scheduled.filter(j => j.kind === "handover_retry")).toHaveLength(P2P_MAX_HANDOVER_RETRIES);
  });

  it("lets the recipient decline a retry offer, and stops retrying when a participant left", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    const first = await offered(alice, bob, "bob");
    await accepted(alice, bob, first.id);
    send(bob, { type: "failed", id: first.id });
    await until(() => scheduled.some(j => j.kind === "handover_retry"));
    await run(scheduled.find(j => j.kind === "handover_retry")!);
    await until(() => messages(bob, "offer").length === 2);
    const retryOffer = messages(bob, "offer")[1];
    send(bob, { type: "decline", id: retryOffer.id });
    await until(() => messages(alice, "decline").length === 1);
    expect(channel.transfers.size).toBe(0);

    const second = await offered(alice, bob, "bob");
    await accepted(alice, bob, second.id);
    send(alice, { type: "failed", id: second.id });
    await until(() => scheduled.filter(j => j.kind === "handover_retry").length === 2);
    bob.close(1000);
    await until(() => channel.transfers.size === 0);
    expect((await run(scheduled.filter(j => j.kind === "handover_retry")[1])).outcome).toEqual({ reoffered: 0, gone: 1 });
  });

  it("ends the handover instead of retrying when a retry cannot be queued, or for encrypted notes", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    await accepted(alice, bob, offer.id);
    scheduleError = new Error("store down");
    send(alice, { type: "failed", id: offer.id });
    await until(() => messages(bob, "cancel").length === 1);
    expect(messages(bob, "cancel")[0].reason).toBe("Handover failed; automatic retry is unavailable");
    scheduleError = undefined;
    const note = await offered(alice, bob, "bob", { name: "Encrypted P2P note", size: 0, type: P2P_NOTE_MIME });
    await accepted(alice, bob, note.id);
    send(alice, { type: "failed", id: note.id });
    await until(() => messages(bob, "cancel").length === 2);
    expect(scheduled.filter(j => j.kind === "handover_retry")).toEqual([]);
  });

  it("refuses a retry request for a handover that was never accepted", async () => {
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    send(alice, { type: "failed", id: offer.id });
    await until(() => messages(alice, "error").length === 1);
    expect(messages(alice, "error")[0].message).toBe("Transfer is not in a handover");
    expect(channel.transfers.get(offer.id)!.retries).toBe(0);
  });
});

describe("Delivery Agent job contents", () => {
  it("holds only server-generated references, never names, addresses or files", () => {
    const transferRef = randomUUID(), batchRef = randomUUID(), at = new Date();
    for (const input of [{ kind: "offer_expiry", batchRef, at }, { kind: "handover_expiry", transferRef, at },
      { kind: "handover_retry", transferRef, attempt: 1, at }] as DeliveryJob[]) {
      const q = deliveryJobFor(input);
      expect(q.targetChannel).toBe(DELIVERY_AGENT.psiChannel);
      expect(() => assertReferenceOnly(q.refs)).not.toThrow();
      const text = JSON.stringify(q);
      for (const leak of [FILE.name, "wnsp://", "alice", "bob"]) expect(text).not.toContain(leak);
    }
  });

  it("refuses malformed references and fails visibly when the signaling channel is not running", async () => {
    await expect(deliveryAgentHandler(() => channel)({ kind: "p2p_offer_expiry", refs: { batchRef: "x" } } as unknown as CoordinatorJob)).rejects.toThrow();
    await expect(deliveryAgentHandler(() => channel)({ kind: "p2p_handover_retry", refs: { transferRef: randomUUID(), attempt: 3 } } as unknown as CoordinatorJob)).rejects.toThrow();
    await expect(deliveryAgentHandler(() => undefined)(job({ kind: "offer_expiry", batchRef: randomUUID(), at: new Date() }))).rejects.toThrow(/p2p_channel_unavailable/);
  });
});

describe("without the Delivery Agent", () => {
  it("keeps the previous behaviour: a failed handover simply ends", async () => {
    withAgent = false;
    // Rebuild the fixture without a scheduler.
    sessions.dispose(); channel.close();
    for (const ws of channel.wss.clients) ws.terminate();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    server = createServer();
    sessions = new SessionSockets(async ids => [...records.values()].filter(row => ids.includes(row.id)));
    channel = registerP2PFileChannel(server, sessions, {
      session: async token => records.get(token),
      settings: async id => ({ address: addr(id), muted: false }),
      resolve: async address => ({ userId: address.split("/").at(-1)!, address }),
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const alice = await peer("alice"), bob = await peer("bob");
    const offer = await offered(alice, bob, "bob");
    expect(channel.transfers.get(offer.id)!.localExpiry).toBe(true);
    await accepted(alice, bob, offer.id);
    send(alice, { type: "failed", id: offer.id });
    await until(() => messages(bob, "cancel").length === 1);
    expect(messages(bob, "cancel")[0].reason).toBe("Handover failed");
  });
});
