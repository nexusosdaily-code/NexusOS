import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { browserSocketToken } from "./browser-session-policy";
import { boundedSocketLookup, type SessionSockets, type SocketSession, type SocketEndOutcome } from "./session-sockets";
import { createP2PSignalingHealth, type P2PSignalingOutcome } from "./p2p-signaling-health";
import { P2P_MAX_FILE_BYTES, isP2PNoteOnlyInfo } from "@shared/p2p-files";
import { isPqPublicBundleShape, isPqSignedPrekeyShape, isPqV2PublicBundleShape, isPqV2SignedPrekeyShape } from "@shared/p2p-pq-framing";
import type { PqDevicePublicBundle, PqSignedPrekeyPublic } from "@shared/wls-pq-envelope";
import type { PqV2DevicePublicBundle, PqV2SignedPrekeyPublic } from "@shared/wls-pq-envelope-v2";
import { P2P_RELAY_REFRESH_MS, type P2PRelayProvider } from "./p2p-relay-credentials";

const pqBundleSchema = z.custom<PqDevicePublicBundle>(isPqPublicBundleShape, "Invalid PQ public bundle");
const pqPrekeySchema = z.custom<PqSignedPrekeyPublic>(isPqSignedPrekeyShape, "Invalid PQ signed prekey");
/** Envelope version 2 (X-Wing, base64url) keys, sent beside the version 1 keys. */
const pqBundleV2Schema = z.custom<PqV2DevicePublicBundle>(isPqV2PublicBundleShape, "Invalid PQ v2 public bundle");
const pqPrekeyV2Schema = z.custom<PqV2SignedPrekeyPublic>(isPqV2SignedPrekeyShape, "Invalid PQ v2 signed prekey");
const fileSchema = z.object({
  name: z.string().min(1).max(255).refine(name => !/[\u0000-\u001f]/.test(name)),
  size: z.number().int().min(0).max(P2P_MAX_FILE_BYTES),
  type: z.string().max(128),
});
const offerSchema = z.object({
  type: z.literal("offer"), requestId: z.string().uuid(),
  recipient: z.string().trim().min(1).max(600).nullable(), file: fileSchema,
  pqBundle: pqBundleSchema.optional(),
  pqBundleV2: pqBundleV2Schema.optional(),
  /** Content-channel support (docs/p2p-content-channels-v1-spec.md); meaningful only beside pqBundle. */
  contentChannels: z.literal(1).optional(),
  /** Optional adaptive GF(2^41) Reed-Solomon FEC support; defaults to off when absent. */
  adaptiveFec: z.literal(1).optional(),
  /** Optional lane-bound FEC stripes; meaningful only beside adaptiveFec. */
  laneHardening: z.literal(1).optional(),
  /** Optional Phase 6 Q51 heralded session commit (#28); defaults to off when absent. */
  heraldCommit: z.literal(1).optional(),
  /** Optional Phase 6 blind XOR relay network coding over GF(2^41) (#31); defaults to off when absent. */
  blindRelayCoding: z.literal(1).optional(),
});
const routedSchema = z.object({
  type: z.enum(["accept", "decline", "cancel", "signal", "received", "failed"]),
  id: z.string().uuid(),
  pqBundle: pqBundleSchema.optional(),
  pqPrekey: pqPrekeySchema.optional(),
  pqBundleV2: pqBundleV2Schema.optional(),
  pqPrekeyV2: pqPrekeyV2Schema.optional(),
  contentChannels: z.literal(1).optional(),
  adaptiveFec: z.literal(1).optional(),
  laneHardening: z.literal(1).optional(),
  heraldCommit: z.literal(1).optional(),
  blindRelayCoding: z.literal(1).optional(),
  signal: z.union([
    z.object({ type: z.enum(["offer", "answer"]), sdp: z.string().max(60_000) }),
    z.object({ candidate: z.string().max(4096), sdpMid: z.string().max(64).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(100).nullable().optional(), usernameFragment: z.string().max(256).nullable().optional() }),
  ]).optional(),
});
/** Unaccepted offers expire after two minutes; an accepted handover has 30 minutes. */
export const P2P_OFFER_MS = 120_000;
export const P2P_HANDOVER_MS = 30 * 60_000;
/** A failed handover is re-offered at most twice; the recipient must accept each new offer. */
export const P2P_MAX_HANDOVER_RETRIES = 2;
export const P2P_RETRY_DELAY_MS = 3_000;
/** With the Delivery Agent, the local sweep is only a backstop this long after the agent's due time. */
export const P2P_BACKSTOP_GRACE_MS = 60_000;

/**
 * Delivery Agent work for this channel, queued in the Coordinator. Job
 * references are server-generated transfer/batch ids only; never wave
 * addresses, filenames or file content.
 */
export type DeliveryJob =
  | { kind: "offer_expiry"; batchRef: string; at: Date }
  | { kind: "handover_expiry"; transferRef: string; at: Date }
  | { kind: "handover_retry"; transferRef: string; attempt: number; at: Date };
export type DeliveryScheduler = { schedule(job: DeliveryJob): Promise<void> };

export type FileChannelDeps = {
  session: (token: string) => Promise<SocketSession | undefined>;
  settings: (id: string) => Promise<{ address: string; muted: boolean }>;
  resolve: (address: string) => Promise<{ userId: string; address: string }>;
  /** When present, expiry and handover retries run as Delivery Agent jobs. */
  delivery?: DeliveryScheduler;
  /** When present, each signed-in socket receives short-lived TURN relay credentials. */
  relay?: P2PRelayProvider;
};
type Peer = { ws: WebSocket; userId: string; address: string };
type Transfer = {
  id: string; sender: Peer; recipient: Peer; accepted: boolean;
  pqOffered: boolean; pqBundle?: PqDevicePublicBundle;
  /** Present only beside pqBundle; lets the recipient choose envelope version 2. */
  pqBundleV2?: PqV2DevicePublicBundle;
  /** The sender advertised content-channel support; relayed unchanged to the recipient. */
  contentChannels?: 1;
  /** The sender advertised adaptive GF(2^41) RS FEC support; relayed unchanged to the recipient. */
  adaptiveFec?: 1;
  /** The sender advertised lane-bound stripes; relayed unchanged to the recipient. */
  laneHardening?: 1;
  /** The sender advertised Q51 heralded session commit (#28); relayed unchanged to the recipient. */
  heraldCommit?: 1;
  /** The sender advertised blind XOR relay network coding (#31); relayed unchanged to the recipient. */
  blindRelayCoding?: 1;
  broadcast: boolean; file: z.infer<typeof fileSchema>; expires: number;
  /** Server-generated id shared by the offers one request created. */
  batch: string;
  retries: number; retrying: boolean;
  /** Set when no Delivery Agent job covers this transfer: the local sweep expires it on time. */
  localExpiry: boolean;
};

/** Signaling only: file bytes travel over WebRTC, never through this socket. */
export function registerP2PFileChannel(server: Server, sessions: SessionSockets, deps: FileChannelDeps) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 70_000 });
  const health = createP2PSignalingHealth();
  const peers = new Set<Peer>();
  const transfers = new Map<string, Transfer>();
  const send = (peer: Peer, data: unknown) => sessions.send(peer.ws, JSON.stringify(data));
  const finish = (transfer: Transfer, type: "cancel" | "decline" | "received", reason?: string) => {
    transfers.delete(transfer.id);
    send(transfer.sender, { type, id: transfer.id, reason });
    send(transfer.recipient, { type, id: transfer.id, reason });
  };
  const sweep = setInterval(() => {
    for (const transfer of transfers.values()) {
      const due = transfer.localExpiry || !deps.delivery ? transfer.expires : transfer.expires + P2P_BACKSTOP_GRACE_MS;
      if (due <= Date.now()) finish(transfer, "cancel", "Transfer timed out");
    }
  }, 5_000);
  // Queue Delivery Agent work; if it cannot be queued, the local sweep keeps
  // the exact deadline so nothing is left open.
  const plan = (job: DeliveryJob, covered: () => Transfer[]) => {
    if (!deps.delivery) { for (const t of covered()) t.localExpiry = true; return; }
    deps.delivery.schedule(job).catch(() => {
      for (const t of covered()) t.localExpiry = true;
      console.error("P2P delivery job could not be queued; local expiry applies");
    });
  };
  const inBatch = (batch: string) => [...transfers.values()].filter(t => t.batch === batch);
  const planOffers = (batch: string) => plan({ kind: "offer_expiry", batchRef: batch, at: new Date(Date.now() + P2P_OFFER_MS) }, () => inBatch(batch));
  sweep.unref();
  const upgrade = (req: Parameters<WebSocketServer["handleUpgrade"]>[0],
    socket: Parameters<WebSocketServer["handleUpgrade"]>[1], head: Buffer) => {
    if (req.url?.split("?")[0] === "/ws/p2p-files") {
      wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
    }
  };
  server.on("upgrade", upgrade);
  wss.on("error", () => console.error("P2P file signaling unavailable"));
  wss.on("connection", async (ws, req) => {
    let peer: Peer | undefined;
    let closed = false;
    let readySent = false;
    let ended = false;
    const recordEnd = (outcome?: P2PSignalingOutcome) => {
      if (ended) return;
      ended = true;
      if (outcome) health.record(outcome);
    };
    const interrupted = () => recordEnd(readySent ? "transport_disconnected" : "not_ready");
    let relayTimer: ReturnType<typeof setInterval> | undefined;
    const cleanup = () => {
      closed = true;
      if (relayTimer) clearInterval(relayTimer);
      if (!peer) return;
      peers.delete(peer);
      for (const transfer of [...transfers.values()]) {
        if (transfer.sender === peer || transfer.recipient === peer) finish(transfer, "cancel", "Peer disconnected");
      }
    };
    ws.once("close", code => {
      // Normal close/going away is not evidence of a fault. Ignore reason bytes.
      if (code === 1000 || code === 1001) recordEnd();
      else interrupted();
      cleanup();
    });
    ws.once("session-ended", (outcome: SocketEndOutcome) => {
      if (outcome === "stream_ended" || outcome === "server_shutdown") recordEnd();
      else if (outcome === "transport_disconnected") interrupted();
      else recordEnd(outcome);
      cleanup();
    });
    ws.on("error", () => { interrupted(); cleanup(); });
    let startupFailure: P2PSignalingOutcome = "session_check_unavailable";
    try {
      const token = browserSocketToken(req);
      const session = token && await boundedSocketLookup(() => deps.session(token));
      if (!session || !await sessions.attach(ws, session)) {
        recordEnd(token ? "session_check_rejected" : "handshake_rejected");
        ws.close(1008, "Authentication required"); return;
      }
      startupFailure = "not_ready";
      const own = await boundedSocketLookup(() => deps.settings(session.userId));
      if (closed || !await sessions.authorize(ws)) return;
      peer = { ws, userId: session.userId, address: own.address };
      peers.add(peer);
      sessions.send(ws, JSON.stringify({ type: "ready", address: own.address, muted: own.muted,
        online: new Set([...peers].map(p => p.userId)).size }), undefined, false, () => {
        if (ended) return;
        readySent = true;
        health.record("ready_sent");
        if (deps.relay) {
          // Relay credentials follow "ready" so a slow provider never delays signaling.
          const pushRelay = () => {
            const current = peer;
            if (!current || closed) return;
            void deps.relay!(current.userId).then(relay => {
              if (relay && !closed && peers.has(current)) send(current, { type: "relay", iceServers: relay.iceServers, expiresAt: relay.expiresAt });
            });
          };
          pushRelay();
          relayTimer = setInterval(pushRelay, P2P_RELAY_REFRESH_MS);
          relayTimer.unref();
        }
      });
      // Serialize processing and bound queued work; malformed frames do not
      // create transfers, and no client can choose the sender identity.
      let chain = Promise.resolve();
      let queued = 0;
      let windowStart = Date.now(), offersInWindow = 0;
      let frameWindowStart = Date.now(), framesInWindow = 0;
      const requests = new Set<string>();
      ws.on("message", (raw, binary) => {
        if (Date.now() - frameWindowStart > 60_000) { frameWindowStart = Date.now(); framesInWindow = 0; }
        if (binary || ++framesInWindow > 240 || ++queued > 80) {
          recordEnd("signaling_limit");
          cleanup(); ws.close(1008, "Signaling limit exceeded"); return;
        }
        let requestId: string | undefined;
        chain = chain.then(async () => {
          if (!peer || closed || !await sessions.authorize(ws)) return;
          const message = JSON.parse(raw.toString());
          if (message.type === "offer") {
            if (z.string().uuid().safeParse(message.requestId).success) requestId = message.requestId;
            const input = offerSchema.parse(message);
            requestId = input.requestId;
            if (Date.now() - windowStart > 60_000) { windowStart = Date.now(); offersInWindow = 0; requests.clear(); }
            if (++offersInWindow > 10) throw new Error("Please wait before sending more offers");
            if (requests.has(input.requestId)) throw new Error("Duplicate offer");
            requests.add(input.requestId);
            if ([...transfers.values()].filter(t => t.sender.userId === peer!.userId).length >= 128) {
              throw new Error("Too many pending transfers; cancel or wait for them to finish");
            }
            let targets: Peer[];
            if (input.recipient) {
              const target = await boundedSocketLookup(() => deps.resolve(input.recipient!));
              targets = [...peers].filter(p => p.userId === target.userId && p !== peer).slice(-1);
              if (!targets.length) throw new Error("Recipient is offline. Ask them to open P2P Receive");
            } else {
              // One destination tab per online account. All content categories
              // use this same deliberate broadcast action; there is no
              // emergency privilege or way to override a recipient's mute.
              const unique = new Map<string, Peer>();
              for (const p of peers) if (p.userId !== peer.userId) unique.set(p.userId, p);
              targets = [...unique.values()];
            }
            let offered = 0, capacityReached = false;
            const batch = randomUUID();
            for (const target of targets) {
              if (closed || !await sessions.authorize(ws)) break;
              if (!await sessions.authorize(target.ws)) continue;
              const settings = await boundedSocketLookup(() => deps.settings(target.userId));
              // A disconnect/revocation can occur during the preference read.
              // Do not recreate a transfer after that socket's cleanup ran.
              if (closed || !await sessions.authorize(ws)) break;
              if (!await sessions.authorize(target.ws) || closed) continue;
              if (input.recipient === null && settings.muted) continue;
              if ([...transfers.values()].filter(t => t.recipient.userId === target.userId).length >= 32) continue;
              if ([...transfers.values()].filter(t => t.sender.userId === peer!.userId).length >= 128) {
                capacityReached = true; break;
              }
              const transfer: Transfer = {
                id: randomUUID(), sender: peer, recipient: target, accepted: false,
                pqOffered: Boolean(input.pqBundle), pqBundle: input.pqBundle,
                ...(input.pqBundle && input.pqBundleV2 ? { pqBundleV2: input.pqBundleV2 } : {}),
                ...(input.pqBundle && input.contentChannels === 1 ? { contentChannels: 1 as const } : {}),
                ...(input.adaptiveFec === 1 && !isP2PNoteOnlyInfo(input.file) ? { adaptiveFec: 1 as const } : {}),
                ...(input.adaptiveFec === 1 && input.laneHardening === 1 && !isP2PNoteOnlyInfo(input.file) ? { laneHardening: 1 as const } : {}),
                ...(input.heraldCommit === 1 && !isP2PNoteOnlyInfo(input.file) ? { heraldCommit: 1 as const } : {}),
                ...(input.blindRelayCoding === 1 && !isP2PNoteOnlyInfo(input.file) ? { blindRelayCoding: 1 as const } : {}),
                broadcast: input.recipient === null, file: input.file, expires: Date.now() + P2P_OFFER_MS,
                batch, retries: 0, retrying: false, localExpiry: false,
              };
              transfers.set(transfer.id, transfer);
              send(target, {
                type: "offer", id: transfer.id, file: transfer.file, from: peer.address, broadcast: transfer.broadcast,
                ...(input.pqBundle ? { pqBundle: input.pqBundle } : {}),
                ...(transfer.pqBundleV2 ? { pqBundleV2: transfer.pqBundleV2 } : {}),
                ...(transfer.contentChannels ? { contentChannels: transfer.contentChannels } : {}),
                ...(transfer.adaptiveFec ? { adaptiveFec: transfer.adaptiveFec } : {}),
                ...(transfer.laneHardening ? { laneHardening: transfer.laneHardening } : {}),
                ...(transfer.heraldCommit ? { heraldCommit: transfer.heraldCommit } : {}),
                ...(transfer.blindRelayCoding ? { blindRelayCoding: transfer.blindRelayCoding } : {}),
              });
              send(peer, {
                type: "offered", requestId: input.requestId, id: transfer.id, file: transfer.file,
                peer: target.address, broadcast: transfer.broadcast,
              });
              offered++;
            }
            if (offered) planOffers(batch);
            send(peer, { type: "offer-result", requestId: input.requestId, offered,
              reason: capacityReached ? `Partial broadcast: ${offered} offers sent; the 128 pending-offer limit was reached` :
                offered ? undefined : "No available recipients (offline, muted, or inbox full)" });
            return;
          }
          const input = routedSchema.parse(message);
          const transfer = transfers.get(input.id);
          if (!transfer || (transfer.sender !== peer && transfer.recipient !== peer)) throw new Error("Transfer unavailable");
          if (input.type === "cancel") { finish(transfer, "cancel", "Cancelled by participant"); return; }
          const receiver = transfer.recipient === peer;
          if (input.type === "accept" || input.type === "decline") {
            if (!receiver || transfer.accepted) throw new Error("Transfer is not awaiting acceptance");
            if (input.type === "decline") { finish(transfer, "decline"); return; }
            // A failed handover waits for the Delivery Agent's new offer; only that offer can be accepted.
            if (transfer.retrying) throw new Error("Transfer is not awaiting acceptance");
            const acceptV1 = Boolean(input.pqBundle && input.pqPrekey);
            const acceptV2 = Boolean(input.pqBundleV2 && input.pqPrekeyV2);
            if ((input.pqBundle && !input.pqPrekey) || (!input.pqBundle && input.pqPrekey) ||
              (input.pqBundleV2 && !input.pqPrekeyV2) || (!input.pqBundleV2 && input.pqPrekeyV2) ||
              (acceptV1 && acceptV2) || (acceptV2 && !transfer.pqBundleV2)) {
              throw new Error("Invalid signaling message");
            }
            if (transfer.pqOffered && !acceptV1 && !acceptV2) {
              throw new Error("Post-quantum acceptance keys required for this transfer");
            }
            const settings = await boundedSocketLookup(() => deps.settings(peer!.userId));
            if (closed || transfers.get(input.id) !== transfer || !await sessions.authorize(ws)) return;
            if (transfer.broadcast && settings.muted) { finish(transfer, "cancel", "Broadcasts muted"); return; }
            transfer.accepted = true;
            transfer.expires = Date.now() + P2P_HANDOVER_MS;
            plan({ kind: "handover_expiry", transferRef: transfer.id, at: new Date(transfer.expires) }, () => [transfer]);
            send(transfer.sender, {
              type: "accept", id: transfer.id,
              ...(acceptV1 ? { pqBundle: input.pqBundle, pqPrekey: input.pqPrekey } : {}),
              ...(acceptV2 ? { pqBundleV2: input.pqBundleV2, pqPrekeyV2: input.pqPrekeyV2 } : {}),
              ...((acceptV1 || acceptV2) && input.contentChannels === 1 ? { contentChannels: 1 } : {}),
              ...(transfer.adaptiveFec === 1 && input.adaptiveFec === 1 ? { adaptiveFec: 1 } : {}),
              ...(transfer.laneHardening === 1 && input.laneHardening === 1 && input.adaptiveFec === 1 ? { laneHardening: 1 } : {}),
              ...(transfer.heraldCommit === 1 && input.heraldCommit === 1 ? { heraldCommit: 1 } : {}),
              ...(transfer.blindRelayCoding === 1 && input.blindRelayCoding === 1 ? { blindRelayCoding: 1 } : {}),
            });
          } else if (input.type === "signal") {
            if (!transfer.accepted || !input.signal) throw new Error("Accept the transfer before connecting");
            if ("type" in input.signal && input.signal.type !== (receiver ? "answer" : "offer")) {
              throw new Error("Unexpected signaling role");
            }
            sessions.send((receiver ? transfer.sender : transfer.recipient).ws,
              JSON.stringify({ type: "signal", id: transfer.id, signal: input.signal }), ws);
          } else if (input.type === "received") {
            if (!receiver || !transfer.accepted) throw new Error("Recipient acknowledgement required");
            finish(transfer, "received");
          } else if (input.type === "failed") {
            // Either side reports that the accepted handover broke. The first
            // report counts; the other side's report is then a no-op.
            if (transfer.retrying) return;
            if (!transfer.accepted) throw new Error("Transfer is not in a handover");
            if (!deps.delivery || isP2PNoteOnlyInfo(transfer.file)) { finish(transfer, "cancel", "Handover failed"); return; }
            if (transfer.retries >= P2P_MAX_HANDOVER_RETRIES) {
              finish(transfer, "cancel", "Handover failed; the automatic retry limit was reached"); return;
            }
            const attempt = ++transfer.retries;
            transfer.accepted = false;
            transfer.retrying = true;
            const at = Date.now() + P2P_RETRY_DELAY_MS * attempt;
            transfer.expires = at + P2P_OFFER_MS;
            for (const p of [transfer.sender, transfer.recipient])
              send(p, { type: "handover-failed", id: transfer.id, attempt, maxAttempts: P2P_MAX_HANDOVER_RETRIES });
            try {
              await deps.delivery.schedule({ kind: "handover_retry", transferRef: transfer.id, attempt, at: new Date(at) });
            } catch {
              if (transfers.get(transfer.id) === transfer) finish(transfer, "cancel", "Handover failed; automatic retry is unavailable");
            }
          }
        }).catch(error => {
          if (peer && !closed) send(peer, { type: "error", requestId,
            // Schema errors are not useful public details; resolver failures
            // use a fixed address message rather than leaking DB exceptions.
            message: error instanceof z.ZodError ? "Invalid signaling message" :
              /^(Recipient is offline|Please wait|Duplicate offer|Too many pending|Transfer unavailable|Transfer is not|Accept the|Recipient acknowledgement)/.test(error?.message ?? "")
                ? error.message : "Unable to route this transfer. Check the exact registered wave address and connection." });
        }).finally(() => { queued--; });
      });
    } catch {
      recordEnd(startupFailure);
      cleanup(); ws.close(1011, "P2P connection unavailable");
    }
  });
  return {
    wss, transfers, signalingHealth: health.snapshot,
    settingsChanged(userId: string, muted: boolean) {
      for (const peer of peers) if (peer.userId === userId) send(peer, { type: "settings", muted });
      for (const transfer of [...transfers.values()]) {
        if (muted && transfer.recipient.userId === userId && transfer.broadcast) finish(transfer, "cancel", "Broadcasts muted");
      }
    },
    /** Delivery Agent: expire the still-unaccepted offers of one batch once due. */
    expireOffers(batchRef: string) {
      let expired = 0, open = 0;
      for (const t of inBatch(batchRef)) {
        if (!t.accepted && !t.retrying && t.expires <= Date.now() + 1_000) { finish(t, "cancel", "Transfer timed out"); expired++; }
        else open++;
      }
      return { expired, open };
    },
    /** Delivery Agent: end an accepted handover that outlived its window. */
    expireHandover(transferRef: string) {
      const t = transfers.get(transferRef);
      if (!t) return { expired: 0, gone: 1 };
      if (!t.accepted || t.expires > Date.now() + 1_000) return { expired: 0, open: 1 };
      finish(t, "cancel", "Transfer timed out");
      return { expired: 1 };
    },
    /**
     * Delivery Agent: re-offer a failed handover to the same recipient. This is
     * a new offer: the recipient must accept it again, and nothing is sent
     * until they do. The agent never accepts or declines for anyone.
     */
    async retryHandover(transferRef: string, attempt: number) {
      const old = transfers.get(transferRef);
      if (!old || !old.retrying || old.retries !== attempt) return { reoffered: 0, gone: 1 };
      const stop = (reason: string) => { if (transfers.get(transferRef) === old) finish(old, "cancel", reason); return { reoffered: 0, stopped: 1 }; };
      if (!peers.has(old.sender) || !peers.has(old.recipient) ||
          !await sessions.authorize(old.sender.ws) || !await sessions.authorize(old.recipient.ws))
        return stop("Handover retry stopped: a participant is no longer connected");
      if (old.broadcast) {
        let muted: boolean;
        try { muted = (await boundedSocketLookup(() => deps.settings(old.recipient.userId))).muted; }
        catch { return stop("Handover retry is unavailable right now"); }
        if (muted) return stop("Broadcasts muted");
      }
      if (transfers.get(transferRef) !== old) return { reoffered: 0, gone: 1 };
      const next: Transfer = { ...old, id: randomUUID(), batch: randomUUID(), accepted: false, retrying: false,
        localExpiry: false, expires: Date.now() + P2P_OFFER_MS };
      transfers.delete(old.id);
      transfers.set(next.id, next);
      const retry = { of: old.id, attempt, maxAttempts: P2P_MAX_HANDOVER_RETRIES };
      send(next.recipient, { type: "offer", id: next.id, file: next.file, from: next.sender.address, broadcast: next.broadcast, retry,
        ...(next.pqBundle ? { pqBundle: next.pqBundle } : {}),
        ...(next.pqBundleV2 ? { pqBundleV2: next.pqBundleV2 } : {}),
        ...(next.contentChannels ? { contentChannels: next.contentChannels } : {}),
        ...(next.adaptiveFec ? { adaptiveFec: next.adaptiveFec } : {}),
        ...(next.laneHardening ? { laneHardening: next.laneHardening } : {}),
        ...(next.heraldCommit ? { heraldCommit: next.heraldCommit } : {}),
        ...(next.blindRelayCoding ? { blindRelayCoding: next.blindRelayCoding } : {}) });
      send(next.sender, { type: "offered", id: next.id, file: next.file, peer: next.recipient.address, broadcast: next.broadcast, retry });
      planOffers(next.batch);
      return { reoffered: 1 };
    },
    close() {
      health.close();
      clearInterval(sweep); server.off("upgrade", upgrade);
      for (const peer of peers) peer.ws.close(1001, "Server shutting down");
      wss.close();
    },
  };
}
