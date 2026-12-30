import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BlePipe, FrameDecoder, canonicalDeviceSignature, framePackets } from "../artifacts/nexusos-offline/lib/ble-channel";
import type { NativeLink } from "../artifacts/nexusos-offline/lib/native";
import { transfer, type Approval, type TransferHooks } from "../artifacts/nexusos-offline/lib/transfer";
import { PilotVault } from "../artifacts/nexusos-offline/lib/vault";
import { type OfflineAuthority, type OfflineEvidence, type OfflineRole } from "../shared/wls-offline";

const entropy = { operationId: randomUUID, random: async (n: number) => new Uint8Array(randomBytes(n)) };
function device(role: OfflineRole, address: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = publicKey.export({ format: "jwk" });
  const authority: OfflineAuthority = { role, address, id: randomUUID(), account: randomUUID(), device: randomUUID(),
    issued: Date.now() - 1000, expires: Date.now() + 86_399_000,
    key: `04${Buffer.from(key.x!, "base64url").toString("hex")}${Buffer.from(key.y!, "base64url").toString("hex")}` };
  return { authority, sign: async (message: string) => canonicalDeviceSignature(sign("sha256", Buffer.from(message), privateKey).toString("hex")) };
}
function inMemoryPipe() {
  const packets: string[] = [];
  type Events = {
    onPacket?: (event: { hex: string }) => void;
    onLink?: (event: { state: string; detail: string }) => void;
  };
  const endpoints: Events[] = [{}, {}];
  const ready = new Set<number>();
  const link = (n: number) => ({
    addListener(event: keyof Events, listener: never) {
      endpoints[n][event] = listener;
      return { remove() { delete endpoints[n][event]; } };
    },
    async start() {
      ready.add(n);
      if (ready.size === 2) for (const endpoint of endpoints) endpoint.onLink?.({ state: "ready", detail: "" });
    },
    async send(hex: string) {
      if (ready.size !== 2) throw new Error("Test packet pipe disconnected");
      packets.push(hex);
      endpoints[1 - n].onPacket?.({ hex });
    },
    async stop() {
      if (!ready.delete(n)) return;
      endpoints[1 - n].onLink?.({ state: "error", detail: "Test packet pipe disconnected" });
    },
  }) as NativeLink;
  return { a: new BlePipe(link(0), () => {}), b: new BlePipe(link(1), () => {}), packets };
}
async function runTransfer(options: { sender: OfflineRole; size: number; cancelAt?: Approval }) {
  const galaxy = device("central", "wnsp://Ψ(9,5,H)/test");
  const ipad = device("peripheral", "wnsp://Ψ(9,6,V)/test");
  const { a, b, packets } = inMemoryPipe();
  const file = { name: "disposable.txt", bytes: new Uint8Array(randomBytes(options.size)) };
  const events: string[] = [], evidence = new Map<OfflineRole, OfflineEvidence>();
  let received: Uint8Array | undefined;
  const ui = (role: OfflineRole, pipe: BlePipe): TransferHooks => ({
    permission: async (action, operation) => {
      events.push(action);
      expect(operation.digest).toBe(createHash("sha256").update(file.bytes).digest("hex"));
      if (action === options.cancelAt) { pipe.close("Cancelled on receiver"); throw new Error("Cancelled on receiver"); }
    },
    progress: (offset, total) => { expect(offset).toBeLessThanOrEqual(total); },
    verified: (result, digest) => {
      events.push("verified");
      expect(result.name).toBe(file.name);
      expect(digest).toBe(createHash("sha256").update(result.bytes).digest("hex"));
      received = result.bytes;
    },
    queue: async proof => { evidence.set(role, proof); events.push(`${role} queued`); },
    queued: () => {},
  });
  async function execute(pipe: BlePipe, local: typeof galaxy, peer: typeof ipad) {
    try { await transfer(pipe, local.authority, peer.authority, options.sender === local.authority.role ? file : null, local.sign,
      ui(local.authority.role, pipe), entropy); }
    catch (error) { pipe.close(); throw error; }
  }
  const result = await Promise.allSettled([execute(a, galaxy, ipad), execute(b, ipad, galaxy)]);
  a.close(); b.close();
  await Promise.all([a.finished(), b.finished()]);
  return { result, sent: file.bytes, received, events, evidence, packets, galaxy, ipad };
}

describe("offline client protocol (in-memory byte pipe, not Bluetooth evidence)", () => {
  it.each(["central", "peripheral"] as const)("checks independent bytes for a 64 KiB %s sender and queues exactly the same proof", async sender => {
    const output = await runTransfer({ sender, size: 65536 });
    expect(output.result).toEqual([{ status: "fulfilled", value: undefined }, { status: "fulfilled", value: undefined }]);
    expect(output.received).toEqual(output.sent);
    expect(output.evidence.get("central")).toEqual(output.evidence.get("peripheral"));
    expect(output.events.slice(0, 4)).toEqual(["approve", "accept", "verified", "acknowledge"]);
    expect(output.packets.every(packet => packet.length <= 40)).toBe(true);
    expect(output.packets.join("")).not.toContain(Buffer.from("disposable.txt").toString("hex"));
  });
  it.each(["accept", "acknowledge"] as const)("does not queue either device when cancelled at %s", async cancelAt => {
    const output = await runTransfer({ sender: "central", size: 37, cancelAt });
    expect(output.result.every(result => result.status === "rejected")).toBe(true);
    expect(output.evidence.size).toBe(0);
    if (cancelAt === "acknowledge") expect(output.received).toEqual(output.sent);
    else expect(output.received).toBeUndefined();
  });
  it("frames exactly one bounded message and rejects oversized and overflowing frames", () => {
    const payload = new Uint8Array(randomBytes(8192));
    const decoder = new FrameDecoder();
    const decoded = [...framePackets(payload)].map(packet => decoder.read(packet));
    expect(decoded.filter(Boolean)).toEqual([payload]);
    expect(() => [...framePackets(new Uint8Array(8193))]).toThrow();
    expect(() => new FrameDecoder().read(Uint8Array.from([0, 0, 0, 1, 1, 2]))).toThrow();
  });
  it("reopens encrypted evidence, fails closed on corruption or key loss, and preserves waiting rows at capacity", async () => {
    const output = await runTransfer({ sender: "central", size: 512 });
    expect(output.result.every(result => result.status === "fulfilled")).toBe(true);
    const evidence = output.evidence.get("central")!;
    let cipher: string | null = null, key: string | null = null, fail = false;
    const storage = {
      readCiphertext: async () => cipher, writeCiphertext: async (next: string) => { if (fail) throw new Error(); cipher = next; },
      readKey: async () => key, writeKey: async (next: string) => { key = next; },
      random: entropy.random,
    };
    const make = () => new PilotVault(storage, () => {});
    const vault = make();
    await vault.open();
    await vault.update(old => ({ ...old, identity: output.galaxy.authority }));
    await vault.enqueue(evidence);
    const second = make();
    await second.open();
    expect(second.current().queue).toEqual([{ status: "waiting", evidence }]);
    expect(cipher).not.toContain(evidence.operation.digest);
    fail = true;
    await expect(second.update(old => ({ ...old, queue: [] }))).rejects.toThrow("Could not save");
    expect(second.current().queue).toEqual([{ status: "waiting", evidence }]);
    fail = false;
    // Simulate validly stored distinct pending entries by writing the fixture
    // directly; the wire tests above exercise creation of the signed evidence.
    await second.update(old => ({ ...old, queue: Array.from({ length: 16 }, () => ({
      status: "waiting", evidence: { ...evidence, operation: { ...evidence.operation, id: randomUUID() } },
    })) }));
    await expect(second.enqueue(evidence)).rejects.toThrow("queue is full");
    expect(second.current().queue).toHaveLength(16);
    const original = cipher!, originalKey = key;
    key = null;
    await expect(make().open()).rejects.toThrow("key is missing");
    expect(cipher).toBe(original);
    key = originalKey;
    cipher = original.slice(0, -2) + (original.endsWith("00") ? "ff" : "00");
    await expect(make().open()).rejects.toThrow("could not be verified");
  });
});
