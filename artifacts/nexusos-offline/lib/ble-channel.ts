import { gcm } from "@noble/ciphers/aes.js";
import { p256 } from "@noble/curves/nist.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  joinMessage, offlineBinding, offlineHello, offlineSignature, offlineTranscript, OFFLINE_WIRE_LIMIT,
  type OfflineAuthority, type OfflineTranscript,
} from "../../../shared/wls-offline";
import type { NativeLink } from "./native";

const FRAME_BYTES = 20;
const CONNECT_TIMEOUT = 125_000;
const PACKET_TIMEOUT = 100_000; // includes bounded foreground time to review and approve
const text = (buffer: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(buffer);
const encoded = (value: unknown) => utf8ToBytes(JSON.stringify(value));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** One length-prefixed logical frame in each direction, with at most one unread frame. */
export class FrameDecoder {
  private frame: Uint8Array | null = null;
  private offset = 0;
  read(packet: Uint8Array) {
    if (!packet.length || packet.length > FRAME_BYTES) throw new Error("Invalid BLE packet");
    if (!this.frame) {
      if (packet.length < 4) throw new Error("Incomplete BLE frame header");
      const n = view(packet).getUint32(0);
      if (!n || n > OFFLINE_WIRE_LIMIT) throw new Error("Invalid BLE frame length");
      this.frame = new Uint8Array(n);
      this.offset = 0;
      packet = packet.subarray(4);
    }
    if (this.offset + packet.length > this.frame.length) throw new Error("BLE frame exceeded its declared length");
    this.frame.set(packet, this.offset);
    this.offset += packet.length;
    if (this.offset !== this.frame.length) return;
    const ready = this.frame;
    this.frame = null; this.offset = 0;
    return ready;
  }
}
export function* framePackets(payload: Uint8Array) {
  if (!payload.length || payload.length > OFFLINE_WIRE_LIMIT) throw new Error("Bluetooth message exceeds the pilot bound");
  const head = new Uint8Array(4 + Math.min(payload.length, FRAME_BYTES - 4));
  view(head).setUint32(0, payload.length);
  head.set(payload.subarray(0, FRAME_BYTES - 4), 4);
  yield head;
  for (let i = FRAME_BYTES - 4; i < payload.length; i += FRAME_BYTES) yield payload.subarray(i, i + FRAME_BYTES);
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  void promise.catch(() => {}); // radio may close before the foreground awaits this event
  return { promise, resolve, reject };
}
export class BlePipe {
  private readonly decoder = new FrameDecoder();
  private readonly ready = deferred<void>();
  private readonly interruption = deferred<never>();
  private readonly subscriptions: { remove(): void }[];
  private next?: ReturnType<typeof deferred<Uint8Array>>;
  private buffered?: Uint8Array;
  private failure?: Error;
  private writing = false;
  constructor(private readonly native: NativeLink, report: (state: string) => void) {
    this.subscriptions = [
      native.addListener("onLink", ({ state, detail }) => {
        if (state === "error") this.close(detail || "Bluetooth disconnected.");
        else { if (state === "ready") this.ready.resolve(); report(state); }
      }),
      native.addListener("onPacket", ({ hex }) => {
        if (this.failure) return;
        try {
          const frame = this.decoder.read(hexToBytes(hex));
          if (!frame) return;
          if (this.next) { const waiter = this.next; this.next = undefined; waiter.resolve(frame); }
          else if (!this.buffered) this.buffered = frame;
          else this.close("Unexpected queued Bluetooth message.");
        } catch { this.close("Malformed Bluetooth packet; start a new transfer."); }
      }),
    ];
  }
  async open() {
    const timer = setTimeout(() => this.close("Bluetooth connection timed out."), CONNECT_TIMEOUT);
    try { await this.native.start(); await this.ready.promise; }
    finally { clearTimeout(timer); }
  }
  close(message = "Transfer cancelled or interrupted. Restart nearby mode to try again.") {
    if (this.failure) return;
    this.failure = new Error(message);
    this.interruption.reject(this.failure);
    this.ready.reject(this.failure); this.next?.reject(this.failure); this.buffered = undefined;
    this.subscriptions.forEach(subscription => subscription.remove());
    this.stopped = this.native.stop();
    void this.stopped.catch(() => {});
  }
  private stopped?: Promise<void>;
  async finished() { await this.stopped; }
  async untilClosed<T>(work: Promise<T>) { return Promise.race([work, this.interruption.promise]); }
  async send(payload: Uint8Array) {
    if (this.writing) throw new Error("Concurrent Bluetooth writes are not allowed.");
    this.writing = true;
    try {
      for (const frame of framePackets(payload)) {
        if (this.failure) throw this.failure;
        await this.native.send(bytesToHex(frame));
      }
    } finally { this.writing = false; }
  }
  async receive() {
    if (this.failure) throw this.failure;
    if (this.buffered) { const value = this.buffered; this.buffered = undefined; return value; }
    if (this.next) throw new Error("Concurrent Bluetooth reads are not allowed.");
    const waiter = this.next = deferred<Uint8Array>();
    const timer = setTimeout(() => this.close("The other device did not respond in time."), PACKET_TIMEOUT);
    try { return await waiter.promise; }
    finally { clearTimeout(timer); if (this.next === waiter) this.next = undefined; }
  }
}
const signature = (who: OfflineAuthority, message: string, value: string) => {
  try { return p256.verify(hexToBytes(offlineSignature.parse(value)), utf8ToBytes(message), hexToBytes(who.key), {
    format: "der", prehash: true, lowS: true,
  }); } catch { return false; }
};
export { signature as verifyDeviceSignature };
// Android Keystore and CryptoKit can emit high-S ECDSA signatures. Normalize
// their public encoding, never the private key, so evidence has one accepted form.
export function canonicalDeviceSignature(der: string) {
  const signature = p256.Signature.fromHex(offlineSignature.parse(der), "der");
  return (signature.hasHighS() ? new p256.Signature(signature.r, p256.Point.CURVE().n - signature.s) : signature).toHex("der");
}

export function sealedChannel(pipe: Pick<BlePipe, "send" | "receive">, tx: Uint8Array, rx: Uint8Array) {
  let written = 0, read = 0;
  function nonce(sequence: number) {
    if (sequence >= 256) throw new Error("Bluetooth message limit reached.");
    const bytes = new Uint8Array(12);
    view(bytes).setUint32(8, sequence);
    return bytes;
  }
  const send = (message: Uint8Array) => pipe.send(gcm(tx, nonce(written++)).encrypt(message));
  async function receive() {
    try { return gcm(rx, nonce(read++)).decrypt(await pipe.receive()); }
    catch { throw new Error("Bluetooth link ended or packet authentication failed."); }
  }
  return {
    send, receive,
    async control(value: unknown) { await send(encoded(value)); },
    async expect(): Promise<unknown> { return JSON.parse(text(await receive())); },
  };
}

export async function authenticatePeer(pipe: BlePipe, local: OfflineAuthority, peer: OfflineAuthority,
  sending: boolean, sign: (message: string) => Promise<string>, random: (size: number) => Promise<Uint8Array>) {
  if (local.expires <= Date.now() || peer.expires <= Date.now()) throw new Error("An enrolment expired. Renew and prepare the peer again online.");
  const seed = await random(48);
  const keys = p256.keygen(seed); seed.fill(0);
  const own = { authority: local.id, ephemeral: bytesToHex(p256.getPublicKey(keys.secretKey, false)),
    challenge: bytesToHex(await random(32)), sending };
  const loadHello = async () => offlineHello.parse(JSON.parse(text(await pipe.receive())));
  try {
    let other;
    if (local.role === "central") { await pipe.send(encoded(own)); other = await loadHello(); }
    else { other = await loadHello(); await pipe.send(encoded(own)); }
    if (other.authority !== peer.id || other.sending === sending || own.challenge === other.challenge ||
        own.ephemeral === other.ephemeral) throw new Error("Peer, role or direction does not match the prepared device.");
    const exchange: OfflineTranscript = offlineTranscript.parse(local.role === "central"
      ? { central: own, peripheral: other } : { central: other, peripheral: own });
    const prove = async () => pipe.send(encoded(await sign(joinMessage(local.role, exchange))));
    const verify = async () => {
      if (!signature(peer, joinMessage(peer.role, exchange), offlineSignature.parse(JSON.parse(text(await pipe.receive())))))
        throw new Error("Could not authenticate the prepared device.");
    };
    if (local.role === "central") { await prove(); await verify(); }
    else { await verify(); await prove(); }
    const point = p256.getSharedSecret(keys.secretKey, hexToBytes(other.ephemeral), false);
    try {
      const salt = sha256(utf8ToBytes(offlineBinding("BLE-handshake", exchange)));
      const derive = (role: string) => hkdf(sha256, point.subarray(1, 33), salt, utf8ToBytes(`NexusOS WLS BLE/1 ${role}`), 32);
      return { exchange, ...sealedChannel(pipe, derive(local.role), derive(peer.role)) };
    } finally { point.fill(0); }
  } finally { keys.secretKey.fill(0); }
}
