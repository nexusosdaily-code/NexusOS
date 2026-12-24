import { createSocket, type Socket } from "node:dgram";
import { once } from "node:events";
import { createConnection, createServer, type Socket as Stream } from "node:net";

const peerAddresses = ["10.78.1.2", "10.78.2.2"];
type Admit = (peer: number, bytes: number) => string | null;
type Cutoff = { reason: string; rejectedBytes: number };

// Test-only UDP forwarding boundary. Each browser's first source endpoint is
// pinned to a distinct connected coturn socket for the life of the case.
export function relayEgressGate(host: string, port: number, admit: Admit) {
  let fault = false;
  let cutoff: Cutoff | undefined;
  const socket = () => {
    const sock = createSocket("udp4");
    sock.on("error", () => { fault = true; });
    return sock;
  };
  const front = socket();
  const peers = peerAddresses.map(address => ({
    address, port: 0, upstream: socket(), forwarded: 0, forwardedData: 0, deniedData: 0,
  }));
  const bind = async (sock: Socket, port: number) => {
    const ready = once(sock, "listening");
    sock.bind(port, host);
    await ready;
  };
  const onSend = (error: Error | null) => { if (error) fault = true; };
  return {
    async start() {
      for (const [index, peer] of peers.entries()) {
        await bind(peer.upstream, 0);
        const connected = once(peer.upstream, "connect");
        peer.upstream.connect(3478, host);
        await connected;
        peer.upstream.on("message", data => {
          if (fault || !peer.port) return;
          // Count every outbound UDP datagram before send, including the TURN
          // envelope, encrypted peer traffic, retries and IPv4/UDP headers.
          const bytes = data.length + 20 + 8;
          // Evidence only, not an admission rule. Large TURN ChannelData
          // frames distinguish attempted peer traffic from STUN keepalives.
          const isData = data.length >= 512 && (data[0] & 0xc0) === 0x40;
          const reason = cutoff?.reason ?? admit(index, bytes);
          if (reason !== null) {
            cutoff ??= { reason, rejectedBytes: bytes };
            if (isData) peer.deniedData++;
            return;
          }
          peer.forwarded += bytes;
          if (isData) peer.forwardedData++;
          front.send(data, peer.port, peer.address, onSend);
        });
      }
      front.on("message", (data, remote) => {
        const peer = peers.find(peer => peer.address === remote.address);
        if (fault || !peer || (peer.port && peer.port !== remote.port)) return;
        peer.port = remote.port;
        // Leave ingress working after cutoff so the test can observe payload
        // from the original allocation arriving at the egress gate.
        peer.upstream.send(data, onSend);
      });
      await bind(front, port);
    },
    snapshot: () => ({
      fault, cutoff, forwarded: peers.map(peer => peer.forwarded),
      forwardedData: peers.map(peer => peer.forwardedData), deniedData: peers.map(peer => peer.deniedData),
    }),
    close() {
      for (const sock of [front, ...peers.map(peer => peer.upstream)]) sock.close();
    },
  };
}

// Test-only transparent stream gate. In TLS mode coturn owns the TLS session;
// this gate only copies opaque bytes, including handshake and record overhead.
export function relayStreamEgressGate(host: string, port: number, upstreamPort: number, admit: Admit,
  { allowClientResetAfterTraffic = false } = {}) {
  let fault = false;
  let cutoff: Cutoff | undefined;
  const peers = peerAddresses.map(address => ({
    address, connections: 0, streams: undefined as [Stream, Stream] | undefined,
    ingress: 0, forwarded: 0, deniedBytes: 0,
  }));
  const front = createServer(browser => {
    const index = peers.findIndex(peer => peer.address === browser.remoteAddress);
    const peer = peers[index];
    browser.on("error", (error: NodeJS.ErrnoException) => {
      // Certificate controls expect Chromium to close: it can reset the
      // stream after TLS rejection or after WLS closes a verified transfer.
      // Cutoff cases still require their original streams to stay healthy.
      if (!(allowClientResetAfterTraffic && error.code === "ECONNRESET" && peer?.ingress && peer.forwarded)) {
        fault = true;
      }
    });
    if (fault || !peer || peer.connections !== 0 || cutoff) {
      fault = true;
      browser.destroy();
      return;
    }
    peer.connections++;
    const upstream = createConnection({ host, port: upstreamPort, localAddress: host });
    peer.streams = [browser, upstream];
    upstream.on("error", () => { fault = true; });
    browser.once("close", () => upstream.destroy());
    upstream.once("close", () => browser.destroy());
    browser.setNoDelay(true);
    upstream.setNoDelay(true);
    // A slow receiver must not turn this disposable proxy into an unbounded
    // queue. Bytes already handed to the socket were admitted before cutoff.
    const write = (source: Stream, destination: Stream, data: Buffer) => {
      if (!destination.write(data)) {
        source.pause();
        destination.once("drain", () => source.resume());
      }
    };
    browser.on("data", (data: Buffer) => {
      if (fault || upstream.destroyed) return;
      // Keep ingress working after cutoff to observe sends on the same stream.
      peer.ingress += data.length;
      write(browser, upstream, data);
    });
    upstream.on("data", (data: Buffer) => {
      if (fault || browser.destroyed) return;
      // Count the complete read chunk before handing it to the browser socket.
      // Never write a prefix of a rejected chunk or resume egress after denial.
      const bytes = data.length;
      const reason = cutoff?.reason ?? admit(index, bytes);
      if (reason !== null) {
        cutoff ??= { reason, rejectedBytes: bytes };
        peer.deniedBytes += bytes;
        return;
      }
      peer.forwarded += bytes;
      write(upstream, browser, data);
    });
  });
  front.on("error", () => { fault = true; });
  return {
    async start() {
      const ready = once(front, "listening");
      front.listen(port, host);
      await ready;
    },
    snapshot: () => ({
      fault, cutoff, forwarded: peers.map(peer => peer.forwarded),
      ingress: peers.map(peer => peer.ingress), deniedBytes: peers.map(peer => peer.deniedBytes),
      active: peers.map(peer => peer.connections === 1 && peer.streams?.every(stream => !stream.destroyed && !stream.connecting)),
    }),
    close() {
      front.close();
      for (const peer of peers) for (const stream of peer.streams ?? []) stream.destroy();
    },
  };
}
