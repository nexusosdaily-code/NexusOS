/** Disposable subprocess fixture only. No application imports or real inputs. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openSyntheticRevocationOutbox } from "../private-revocation-outbox";
import type { DeviceStateAnchor, SyntheticStateStore } from "../private-device-persistence";

try {
  const [directory, phase] = process.argv.slice(2);
  if (!directory || !["begin", "verify"].includes(phase)) throw new Error();
  const input = JSON.parse(readFileSync(0, "utf8"));
  for (const field of ["keyHex", "linkHex", "id"]) {
    if (typeof input[field] !== "string" || !/^[a-f0-9]{64}$/.test(input[field])) throw new Error();
  }
  const checkpointPath = join(directory, "checkpoint.bin"), anchorPath = join(directory, "anchor.json");
  const store: SyntheticStateStore = {
    readCheckpoint: () => new Uint8Array(readFileSync(checkpointPath)),
    readAnchor: () => JSON.parse(readFileSync(anchorPath, "utf8")) as DeviceStateAnchor,
    writeCheckpoint: value => { writeFileSync(checkpointPath, value, { mode: 0o600 }); },
    advanceAnchor: (expected, next) => {
      if (JSON.stringify(store.readAnchor()) !== JSON.stringify(expected)) throw new Error();
      writeFileSync(anchorPath, JSON.stringify(next), { mode: 0o600 });
    },
  };
  const box = openSyntheticRevocationOutbox(store, Buffer.from(input.keyHex, "hex"), "fixture-sender", "restore");
  const now = 1_800_000_000_000;
  if (phase === "begin") {
    if (box.inspect(input.id, now).state !== "queued") throw new Error();
    box.beginAttempt(input.id, Buffer.from(input.linkHex, "hex"), now);
  }
  const state = box.inspect(input.id, now);
  if (state.state !== "awaiting-challenge" || state.attempts !== 1) throw new Error();
  box.close();
  console.log("PASS");
} catch {
  console.error("Synthetic outbox subprocess fixture failed");
  process.exitCode = 1;
}
