import { createCipheriv, createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  openSyntheticPersistentDevices, DEVICE_STATE_LIMITS,
  type DeviceStateAnchor, type SyntheticStateStore,
} from "./private-device-persistence";
import { makePeerProof, publicKeyPin } from "./private-client-trust";

const peer = generateKeyPairSync("ed25519"), replacement = generateKeyPairSync("ed25519");
const pin = publicKeyPin(peer.publicKey), nextPin = publicKeyPin(replacement.publicKey);
const key = randomBytes(32), now = 1_800_000_000_000;
const request = { purpose: "private-call", role: "offer", peerId: "synthetic-peer",
  verifierId: "synthetic-local", sessionId: "synthetic-session" } as const;
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
function memory() {
  const state = { checkpoint: null as Uint8Array | null, anchor: null as DeviceStateAnchor | null };
  const store: SyntheticStateStore = {
    readCheckpoint: () => state.checkpoint?.slice() ?? null,
    readAnchor: () => state.anchor ? { ...state.anchor } : null,
    writeCheckpoint: bytes => { state.checkpoint = bytes.slice(); },
    advanceAnchor: (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(state.anchor)) throw new Error("Anchor changed");
      state.anchor = { ...next };
    },
  };
  return { state, store };
}
function fixture() {
  const fixture = memory();
  const devices = openSyntheticPersistentDevices(fixture.store, key, request.verifierId, "initialize");
  devices.confirmIndependentComparison(request.peerId, pin, null);
  return { ...fixture, devices };
}
const restore = (fixture: ReturnType<typeof memory>, localKey = key, id = request.verifierId as string) =>
  openSyntheticPersistentDevices(fixture.store, localKey, id, "restore");
function verified(devices: ReturnType<typeof restore>, stop = vi.fn()) {
  const gate = devices.openSession(request, stop);
  gate.verify(makePeerProof(gate.context, sdp, now + 60_000, peer.privateKey), sdp, now);
  return gate;
}

describe("offline encrypted device-history persistence", () => {
  it("restores verified devices but never pending/verified sessions or consumed challenges", () => {
    const f = fixture(), old = verified(f.devices);
    const signed = makePeerProof(old.context, sdp, now + 60_000, peer.privateKey);
    const devices = restore(f), fresh = devices.openSession(request, vi.fn());
    expect(() => fresh.assertPrivateUseAllowed(now)).toThrow("fresh verified");
    expect(fresh.context.nonce).not.toBe(old.context.nonce);
    expect(() => fresh.verify(signed, sdp, now)).toThrow("Wrong peer");
    expect(verified(devices).assertPrivateUseAllowed(now)).toBe(true);
  });
  it("retains revoked/replaced pins and does not resurrect devices across restarts", () => {
    const f = fixture();
    f.devices.revoke(request.peerId, pin);
    const devices = restore(f);
    expect(() => devices.openSession(request, vi.fn())).toThrow("independently verified");
    expect(() => devices.confirmIndependentComparison(request.peerId, pin, pin)).toThrow("Previously");
    devices.confirmIndependentComparison(request.peerId, nextPin, pin);
    const again = restore(f);
    expect(() => again.confirmIndependentComparison(request.peerId, pin, nextPin)).toThrow("Previously");
    const gate = again.openSession(request, vi.fn());
    expect(gate.verify(makePeerProof(gate.context, sdp, now + 60_000, replacement.privateKey), sdp, now)).toBe(true);
  });
  it("encrypts peer identifiers and pins and never stores the local encryption key or sessions", () => {
    const f = fixture();
    verified(f.devices);
    const visible = Buffer.from(f.state.checkpoint!).toString("utf8");
    for (const secret of [request.peerId, pin, key.toString("hex"), request.sessionId, "private-call"]) {
      expect(visible).not.toContain(secret);
    }
    expect(Object.keys(JSON.parse(visible)).sort()).toEqual(
      ["ciphertext", "iv", "revision", "schema", "tag", "verifierId"],
    );
  });
  it("refuses old history against a retained newer anchor, including a valid old ciphertext", () => {
    const f = fixture(), previous = f.state.checkpoint!.slice();
    f.devices.revoke(request.peerId, pin);
    f.state.checkpoint = previous;
    expect(() => restore(f)).toThrow("state refused");
    expect(() => openSyntheticPersistentDevices(f.store, key, request.verifierId, "initialize")).toThrow();
  });
  it("refuses wrong/lost keys and cross-verifier state without resetting existing history", () => {
    const f = fixture(), saved = f.state.checkpoint!.slice();
    for (const wrong of [randomBytes(32), new Uint8Array(), new Uint8Array(31), new Uint8Array(33)]) {
      expect(() => restore(f, wrong as Buffer)).toThrow();
    }
    expect(() => restore(f, key, "different-local")).toThrow();
    expect(f.state.checkpoint).toEqual(saved);
  });
  it.each(["schema", "verifierId", "revision", "iv", "ciphertext", "tag", "extra"])(
    "rejects altered %s even when the fixture anchor digest is recomputed", field => {
      const f = fixture(), packet = JSON.parse(Buffer.from(f.state.checkpoint!).toString());
      packet[field] = field === "schema" ? 2 : field === "revision" ? packet.revision + 1 : "changed";
      f.state.checkpoint = Buffer.from(JSON.stringify(packet));
      f.state.anchor = { ...f.state.anchor!, digest: createHash("sha256").update(f.state.checkpoint).digest("hex") };
      expect(() => restore(f)).toThrow("state refused");
    },
  );
  it("refuses partial, deleted, truncated and oversized state instead of initializing an empty registry", () => {
    for (const missing of ["checkpoint", "anchor", "both", "truncated", "oversized"] as const) {
      const f = fixture();
      if (missing === "checkpoint" || missing === "both") f.state.checkpoint = null;
      if (missing === "anchor" || missing === "both") f.state.anchor = null;
      if (missing === "truncated") f.state.checkpoint = f.state.checkpoint!.slice(0, -1);
      if (missing === "oversized") f.state.checkpoint = new Uint8Array(DEVICE_STATE_LIMITS.bytes + 1);
      expect(() => restore(f)).toThrow();
      if (missing !== "both") {
        expect(() => openSyntheticPersistentDevices(f.store, key, request.verifierId, "initialize")).toThrow();
      }
    }
  });
  for (const stage of ["writeCheckpoint", "advanceAnchor"] as const) {
    it(`locks existing sessions after ${stage} failure, including failed cleanup`, () => {
      const f = fixture(), stop = vi.fn(() => { throw new Error("Synthetic cleanup"); });
      const gate = verified(f.devices, stop);
      f.store[stage] = () => { throw new Error("Synthetic storage failure with private diagnostic"); };
      expect(() => f.devices.revoke(request.peerId, pin)).toThrow("state refused");
      expect(() => gate.assertPrivateUseAllowed(now)).toThrow("state refused");
      expect(() => f.devices.openSession(request, vi.fn())).toThrow();
      expect(stop).toHaveBeenCalledTimes(1);
      if (stage === "writeCheckpoint") expect(() => restore(f)).toThrow();
      else {
        // A rejected anchor reservation cannot durably record revocation.
        // The failed writer is locked, but restore still sees the last success.
        expect(verified(restore(f)).assertPrivateUseAllowed(now)).toBe(true);
      }
    });
  }
  it("locks on dishonest/no-op writes and torn checkpoint/anchor updates", () => {
    for (const stage of ["writeCheckpoint", "advanceAnchor"] as const) {
      const f = fixture(), gate = verified(f.devices);
      f.store[stage] = () => {};
      expect(() => f.devices.revoke(request.peerId, pin)).toThrow("state refused");
      expect(() => gate.assertPrivateUseAllowed(now)).toThrow("state refused");
      if (stage === "writeCheckpoint") expect(() => restore(f)).toThrow();
      else expect(verified(restore(f)).assertPrivateUseAllowed(now)).toBe(true);
    }
  });
  it("blocks stale instances and their verified sessions after another instance advances the anchor", () => {
    const f = fixture(), gate = verified(f.devices), second = restore(f);
    second.revoke(request.peerId, pin);
    expect(() => gate.assertPrivateUseAllowed(now)).toThrow("state refused");
    expect(() => f.devices.confirmIndependentComparison("other", nextPin, null)).toThrow();
    expect(() => restore(f).openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("acknowledges that rolling back BOTH trusted anchor and ciphertext defeats this storage model", () => {
    const f = fixture(), checkpoint = f.state.checkpoint!.slice(), retained = { ...f.state.anchor! };
    f.devices.revoke(request.peerId, pin);
    f.state.checkpoint = checkpoint; f.state.anchor = retained;
    // This is why the anchor must be independently retained/non-rollbackable.
    expect(verified(restore(f)).assertPrivateUseAllowed(now)).toBe(true);
  });
  it("refuses acknowledgement if the anchor changes while checkpoint bytes are being written", () => {
    const f = fixture(), write = f.store.writeCheckpoint;
    f.store.writeCheckpoint = bytes => {
      write(bytes);
      f.state.anchor = { revision: f.state.anchor!.revision + 1, digest: "a".repeat(64) };
    };
    expect(() => f.devices.revoke(request.peerId, pin)).toThrow("state refused");
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
    expect(() => restore(f)).toThrow();
  });
  it("retains an incomplete reservation if the trusted adapter throws after advancing it", () => {
    const f = fixture(), advance = f.store.advanceAnchor;
    f.store.advanceAnchor = (expected, next) => {
      advance(expected, next);
      throw new Error("Synthetic crash after anchor reservation");
    };
    expect(() => f.devices.revoke(request.peerId, pin)).toThrow("state refused");
    expect(() => restore(f)).toThrow();
  });
  it("retains authorization after invalid comparison input without changing durable state", () => {
    const f = fixture(), gate = verified(f.devices), before = f.state.checkpoint!.slice();
    expect(() => f.devices.confirmIndependentComparison(request.peerId, nextPin, null)).toThrow("Previous");
    expect(f.state.checkpoint).toEqual(before);
    expect(gate.assertPrivateUseAllowed(now)).toBe(true);
  });
  it("requires a strict bounded, internally consistent authenticated history", () => {
    for (const event of [
      { kind: "unknown" }, { kind: "revoke", peerId: request.peerId, pin },
      { kind: "compare", peerId: request.peerId, newPin: pin, previousPin: null, extra: true },
    ]) {
      const f = fixture(), revision = 2, iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(JSON.stringify(["wnsp-synthetic-device-state-1", request.verifierId, revision])));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ events: [event] })), cipher.final()]);
      f.state.checkpoint = Buffer.from(JSON.stringify({
        schema: 1, verifierId: request.verifierId, revision, iv: iv.toString("base64"),
        ciphertext: ciphertext.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
      }));
      f.state.anchor = { revision, digest: createHash("sha256").update(f.state.checkpoint).digest("hex") };
      expect(() => restore(f)).toThrow("state refused");
    }
  });
  it("bounds history without evicting old revocations", () => {
    const f = fixture();
    f.devices.revoke(request.peerId, pin);
    for (let i = 2; i < DEVICE_STATE_LIMITS.events; i++) f.devices.revoke(request.peerId, pin);
    expect(() => f.devices.revoke(request.peerId, pin)).toThrow("state refused");
    expect(() => restore(f).openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("frees expired/closed wrapper handles and closes all sessions explicitly", () => {
    const f = fixture(), stop = vi.fn();
    for (let i = 0; i < 40; i++) {
      const gate = verified(f.devices, stop);
      expect(() => gate.assertPrivateUseAllowed(now + 60_000)).toThrow("expired");
    }
    expect(stop).toHaveBeenCalledTimes(40);
    verified(f.devices, stop);
    f.devices.close();
    expect(stop).toHaveBeenCalledTimes(41);
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
  });
  it("does not print private diagnostics or call fetch during persistence and failure", () => {
    const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("Network forbidden"); });
    const logs = (["log", "info", "warn", "error", "debug"] as const)
      .map(level => vi.spyOn(console, level).mockImplementation(() => undefined));
    try {
      const f = fixture(), another = restore(f);
      verified(another);
      f.store.writeCheckpoint = () => { throw new Error("SYNTHETIC-PRIVATE diagnostic"); };
      expect(() => another.revoke(request.peerId, pin)).toThrow("state refused");
      expect(network).not.toHaveBeenCalled();
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally { network.mockRestore(); for (const log of logs) log.mockRestore(); }
  });
  it("persists revocation through two genuinely separate Node processes using disposable disk files", () => {
    const root = mkdtempSync(join(tmpdir(), "synthetic-device-state-"));
    const f = fixture(), statePath = join(root, "checkpoint.bin"), anchorPath = join(root, "anchor.json");
    writeFileSync(statePath, f.state.checkpoint!, { mode: 0o600 });
    writeFileSync(anchorPath, JSON.stringify(f.state.anchor), { mode: 0o600 });
    f.devices.close();
    try {
      for (const phase of ["revoke", "denied"]) {
        const result = spawnSync(process.execPath, [
          "--import", "tsx", "scripts/fixtures/private-device-state-child.ts",
        ], {
          input: JSON.stringify({ statePath, anchorPath, keyHex: key.toString("hex"), phase, pin }),
          encoding: "utf8", timeout: 15_000, env: { PATH: process.env.PATH },
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("PASS\n");
        expect(result.stderr).toBe("");
      }
      expect(JSON.parse(readFileSync(anchorPath, "utf8")).revision).toBe(3);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
