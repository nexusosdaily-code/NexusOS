/** Filesystem fault injection and verdicts, not native media evidence by itself. */
import assert from "node:assert/strict";
import { accessSync, constants, mkdirSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";

const excluded = /^libgst(?:mulaw|libav)\.so(?:\.|$)/;

export function withoutWavDecoder(paths: string, root: string) {
  const sources = paths.split(":");
  assert.ok(sources.some(path => readdirSync(path).some(file => /^libgstmulaw\.so(?:\.|$)/.test(file))),
    "Sensitivity control requires an installed mu-law decoder");
  return sources.map((source, index) => {
    const target = join(root, `plugins-${index}`);
    mkdirSync(target, { mode: 0o700 });
    for (const file of readdirSync(source)) {
      if (!excluded.test(file)) symlinkSync(join(source, file), join(target, file));
    }
    assert.ok(statSync(target).isDirectory(), "Broken plugin directories must still exist");
    accessSync(target, constants.R_OK | constants.X_OK);
    assert.ok(!readdirSync(target).some(file => excluded.test(file)));
    return target;
  }).join(":");
}

export function assertNativeMediaResult(result: unknown, broken: boolean) {
  if (broken) {
    assert.deepEqual(result, { kind: "media-error", code: 4 },
      "Missing decoder must produce native MEDIA_ERR_SRC_NOT_SUPPORTED, never coverage/launch/crash/timeout");
  } else {
    assert.ok(result !== null && typeof result === "object" && "kind" in result,
      "Positive control must return a native media result");
    assert.equal(result.kind, "decoded", "Positive control requires actual native audio playback");
    assert.ok("time" in result && typeof result.time === "number" && Number.isFinite(result.time) && result.time >= 0.2);
  }
}
