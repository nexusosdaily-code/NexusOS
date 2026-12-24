import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  P2P_CC_VECTORS_FORMAT,
  P2P_CC_SPEC_PATH,
  P2P_CC_VECTORS_PATH,
  findP2PContentChannelSpecGaps,
  generateP2PContentChannelVectors,
  serializeP2PContentChannelVectors,
} from "./p2p-content-channels-vectors";

const SPEC_PATH = P2P_CC_SPEC_PATH;
const SCRIPT_PATH = fileURLToPath(new URL("./p2p-content-channels-vectors.ts", import.meta.url));
const TSX_CLI = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const platformGetRandomValues = globalThis.crypto.getRandomValues;

describe("WLS_P2P_CONTENT_CHANNELS/1 known-answer vectors", () => {
  it("regenerates every committed vector byte for byte from the live implementation", async () => {
    const committedText = readFileSync(P2P_CC_VECTORS_PATH, "utf8");
    expect(JSON.parse(committedText).format).toBe(P2P_CC_VECTORS_FORMAT);
    const regenerated = serializeP2PContentChannelVectors(await generateP2PContentChannelVectors());
    expect(regenerated === committedText, "content-channel vectors drifted; the channel format must not change silently").toBe(true);
  }, 60_000);

  it("restores the platform RNG after generation", () => {
    expect(globalThis.crypto.getRandomValues).toBe(platformGetRandomValues);
  });

  it("documents every label, the channel list and the vector file in the specification", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const committed = JSON.parse(readFileSync(P2P_CC_VECTORS_PATH, "utf8"));
    for (const label of [
      committed.constants.secretInfo, committed.constants.keyDomain, committed.constants.aadDomain,
      committed.constants.contentType, committed.constants.capableParam,
    ]) expect(spec).toContain(label);
    for (const channel of committed.constants.channels) expect(spec).toContain(`\`${channel.name}\``);
    expect(spec).toContain("docs/p2p-content-channels-v1-vectors.json");
    // Every frame is refused on both other channels.
    for (const frame of committed.frames) expect(frame.refusedOn).toHaveLength(2);
  });

  it("the shared spec-coverage helper finds no gaps in the committed specification", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const committed = JSON.parse(readFileSync(P2P_CC_VECTORS_PATH, "utf8"));
    expect(findP2PContentChannelSpecGaps(spec, committed)).toEqual([]);
  });

  it("the shared spec-coverage helper reports a channel name removed from the specification", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const committed = JSON.parse(readFileSync(P2P_CC_VECTORS_PATH, "utf8"));
    for (const channel of committed.constants.channels) {
      const stripped = spec.split(`\`${channel.name}\``).join(channel.name.toUpperCase());
      expect(stripped).not.toContain(`\`${channel.name}\``);
      expect(findP2PContentChannelSpecGaps(stripped, committed)).toEqual([`channel \`${channel.name}\``]);
    }
    const noLabel = spec.split(committed.constants.keyDomain).join("REMOVED");
    expect(findP2PContentChannelSpecGaps(noLabel, committed)).toEqual([`label keyDomain: ${committed.constants.keyDomain}`]);
  });

  it("--check passes on the committed spec and exits non-zero when the spec omits a channel name", () => {
    const run = (specPath?: string) =>
      spawnSync(process.execPath, [TSX_CLI, SCRIPT_PATH, "--check", ...(specPath ? ["--spec", specPath] : [])], { encoding: "utf8" });

    const ok = run();
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("documents every label and channel");

    const dir = mkdtempSync(join(tmpdir(), "p2p-cc-spec-"));
    try {
      const stripped = readFileSync(SPEC_PATH, "utf8").split("`notes`").join("NOTES");
      const brokenSpec = join(dir, "spec-without-notes.md");
      writeFileSync(brokenSpec, stripped);
      const bad = run(brokenSpec);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("channel `notes`");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
