import { EventEmitter } from "node:events";
import { expect, it, onTestFinished, vi } from "vitest";
import { OfflineWlsFileRelayPolicy, WLS_RELAY_LIMITS, type WlsFileRelayRequest } from "../server/wls-file-relay-policy";
import { relayStreamEgressGate } from "./fixtures/wls-relay-egress-gate";

// Replace only the socket boundary. One data event is one complete read unit;
// neither TCP buffering nor a browser decides where those units end.
const net = vi.hoisted(() => ({ createServer: vi.fn(), createConnection: vi.fn() }));
vi.mock("node:net", () => net);

class ControlledStream extends EventEmitter {
  destroyed = false;
  connecting = false;
  readonly setNoDelay = vi.fn();
  readonly write = vi.fn((_data: Buffer) => true);

  constructor(readonly remoteAddress?: string) { super(); }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("close");
  }
}

const cap = WLS_RELAY_LIMITS.egressBytesPerAttempt;
const remaining = 17;

function expectOnlyWrite(stream: ControlledStream, data: Buffer) {
  expect(stream.write).toHaveBeenCalledTimes(1);
  expect(stream.write.mock.calls[0][0].equals(data)).toBe(true);
}

async function startGate() {
  const front = Object.assign(new EventEmitter(), {
    listen() { front.emit("listening"); },
    close() {},
  });
  const browsers = [new ControlledStream("10.78.1.2"), new ControlledStream("10.78.2.2")];
  const upstreams = [new ControlledStream(), new ControlledStream()];
  net.createServer.mockReset().mockImplementation((accept: (browser: ControlledStream) => void) =>
    front.on("connection", accept));
  net.createConnection.mockReset().mockReturnValueOnce(upstreams[0]).mockReturnValueOnce(upstreams[1]);

  const participants = ["sender", "recipient"];
  const request: WlsFileRelayRequest = {
    operationId: "stream-attempt", senderId: participants[0], recipientId: participants[1],
    state: "accepted", acceptedAt: 0, senderActive: true, recipientActive: true,
  };
  const policy = new OfflineWlsFileRelayPolicy({
    startsAt: 0, endsAt: WLS_RELAY_LIMITS.pilotMs, allowedUserIds: participants,
    budgetMicros: 100n, fixedCostMicros: 0n, attemptCostMicros: 0n, egressMicrosPerGB: 50_000n,
  });
  for (const participant of participants) expect(policy.planCredential(participant, request, 0).ok).toBe(true);
  const admit = vi.fn((peer: number, bytes: number) => {
    const decision = policy.admitEgress(participants[peer], request, 0, bytes);
    return decision.ok ? null : decision.reason;
  });
  const gate = relayStreamEgressGate("127.0.0.1", 0, 3478, admit);
  onTestFinished(() => gate.close());
  await gate.start();
  for (const browser of browsers) front.emit("connection", browser);
  expect(gate.snapshot()).toMatchObject({ fault: false, active: [true, true] });

  return { gate, browsers, upstreams, admit, meteredBytes: () => policy.checkpoint().attempts[0][1].egressBytes };
}

it("forwards both peers' exact-fit egress, then denies the next byte without charging ingress", async () => {
  const { gate, browsers, upstreams, admit, meteredBytes } = await startGate();

  const ingress = [Buffer.from("sender to coturn"), Buffer.from("recipient to coturn")];
  for (const [peer, data] of ingress.entries()) {
    browsers[peer].emit("data", data);
    expectOnlyWrite(upstreams[peer], data);
  }
  expect(admit).not.toHaveBeenCalled();
  expect(meteredBytes()).toBe(0);

  const first = Buffer.alloc(cap - remaining, 0x41);
  const exactFit = Buffer.alloc(remaining, 0x42);
  upstreams[0].emit("data", first);
  upstreams[1].emit("data", exactFit);
  expect(gate.snapshot()).toMatchObject({
    fault: false, cutoff: undefined, forwarded: [first.length, exactFit.length],
    ingress: ingress.map(data => data.length), deniedBytes: [0, 0],
  });
  expect(admit.mock.calls).toEqual([[0, first.length], [1, exactFit.length]]);
  expectOnlyWrite(browsers[0], first);
  expectOnlyWrite(browsers[1], exactFit);
  expect(meteredBytes()).toBe(cap);

  upstreams[0].emit("data", Buffer.from([0x43]));
  expect(admit.mock.lastCall).toEqual([0, 1]);
  for (const browser of browsers) expect(browser.write).toHaveBeenCalledTimes(1);
  expect(gate.snapshot()).toMatchObject({
    fault: false, cutoff: { reason: "egress_limit", rejectedBytes: 1 },
    forwarded: [first.length, exactFit.length], deniedBytes: [1, 0],
  });
  expect(meteredBytes()).toBe(cap);
});

it("rejects a read one byte over the shared remainder without writing any prefix", async () => {
  const { gate, browsers, upstreams, admit, meteredBytes } = await startGate();

  const first = Buffer.alloc(cap - remaining, 0x41);
  const oversized = Buffer.alloc(remaining + 1, 0x42);
  upstreams[0].emit("data", first);
  expect(gate.snapshot()).toMatchObject({ cutoff: undefined, forwarded: [first.length, 0] });
  expect(meteredBytes()).toBe(first.length);

  upstreams[1].emit("data", oversized);
  expect(admit.mock.calls).toEqual([[0, first.length], [1, oversized.length]]);
  expectOnlyWrite(browsers[0], first);
  expect(browsers[1].write).not.toHaveBeenCalled();
  expect(gate.snapshot()).toMatchObject({
    fault: false, cutoff: { reason: "egress_limit", rejectedBytes: oversized.length },
    forwarded: [first.length, 0], deniedBytes: [0, oversized.length],
  });
  expect(meteredBytes()).toBe(first.length);
});
