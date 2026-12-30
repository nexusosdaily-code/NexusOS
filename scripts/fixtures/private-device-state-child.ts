/**
 * Test-only subprocess. Parent supplies disposable fixture material over stdin.
 * Never print keys, history, paths or exception details.
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { openSyntheticPersistentDevices, type DeviceStateAnchor } from "../private-device-persistence";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const readAnchor = (): DeviceStateAnchor => JSON.parse(readFileSync(input.anchorPath, "utf8"));
  const devices = openSyntheticPersistentDevices({
    readCheckpoint: () => new Uint8Array(readFileSync(input.statePath)),
    readAnchor,
    writeCheckpoint: bytes => {
      writeFileSync(`${input.statePath}.next`, bytes, { mode: 0o600 });
      renameSync(`${input.statePath}.next`, input.statePath);
    },
    advanceAnchor: (expected, next) => {
      const current = readAnchor();
      if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error("Stale fixture");
      writeFileSync(`${input.anchorPath}.next`, JSON.stringify(next), { mode: 0o600 });
      renameSync(`${input.anchorPath}.next`, input.anchorPath);
    },
  }, Buffer.from(input.keyHex, "hex"), "synthetic-local", "restore");
  const request = { purpose: "private-call", role: "offer", peerId: "synthetic-peer",
    verifierId: "synthetic-local", sessionId: "synthetic-restart" } as const;
  if (input.phase === "revoke") {
    const gate = devices.openSession(request, () => {});
    devices.revoke(request.peerId, input.pin);
    let blocked = false;
    try { gate.assertPrivateUseAllowed(1_800_000_000_000); } catch { blocked = true; }
    if (!blocked) throw new Error("Revocation failed");
  } else if (input.phase === "denied") {
    let blocked = false;
    try { devices.openSession(request, () => {}); } catch { blocked = true; }
    if (!blocked) throw new Error("Revoked device restored");
    blocked = false;
    try { devices.confirmIndependentComparison(request.peerId, input.pin, input.pin); } catch { blocked = true; }
    if (!blocked) throw new Error("Tombstone lost");
  } else throw new Error("Unknown fixture phase");
  devices.close();
  process.stdout.write("PASS\n");
} catch {
  process.stderr.write("Synthetic restart check failed\n");
  process.exitCode = 1;
}
