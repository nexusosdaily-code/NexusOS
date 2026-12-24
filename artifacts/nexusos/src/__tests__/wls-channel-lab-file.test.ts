import { describe, expect, it, vi } from "vitest";
import {
  CHANNEL_FILE_LIMIT, CHANNEL_LINE_LIMIT, CHANNEL_SOURCE_LIMIT,
  createChannelLabDraft, createChannelLabFile, readChannelLabFile,
} from "@/lib/wls-channel-lab-custom";

function payload() {
  return { format: "WLS-CHANNEL-SCENARIO/1", scenario: "fallback-occupied", ...createChannelLabDraft("fallback-occupied") };
}

function asFile(value: unknown) {
  return new Blob([JSON.stringify(value)], { type: "application/json" });
}

describe("local WLS channel scenario files", () => {
  it("round-trips both sources at the character and line limits and preserves input spelling", async () => {
    const draft = createChannelLabDraft("fallback-occupied");
    const lineBreaks = "\n".repeat(CHANNEL_LINE_LIMIT - 1);
    draft.sources.A = `${lineBreaks}${"\u0000".repeat(CHANNEL_SOURCE_LIMIT - lineBreaks.length)}`;
    draft.sources.B = "\u0001".repeat(CHANNEL_SOURCE_LIMIT);
    draft.channels.preferred = { coordinate: " Ψ( 255, 99, V ) ", occupation: String(Number.MAX_SAFE_INTEGER) };
    draft.channels.fallback = { coordinate: "Ψ(000,00,H)", occupation: "000" };
    const data = { scenario: "fallback-occupied", draft } as const;
    const file = createChannelLabFile(data);
    expect(file.type).toBe("application/json");
    expect(await readChannelLabFile(file)).toEqual(data);
  });

  it.each([
    [null, /not a supported WLS channel scenario/],
    [{ ...payload(), format: "WLS-CHANNEL-SCENARIO/2" }, /not a supported WLS channel scenario/],
    [{ ...payload(), scenario: "constructor" }, /supported built-in program order/],
    [{ ...payload(), sources: { A: "WLS-CORE/1" } }, /both Program A and Program B/],
    [{ ...payload(), channels: [] }, /Preferred channel needs a coordinate/],
    [{ ...payload(), channels: { ...payload().channels, fallback: { coordinate: "Ψ(2,0,H)", occupation: 1 } } }, /starting occupation as text/],
  ])("rejects an unsupported file structure (%#)", async (data, message) => {
    await expect(readChannelLabFile(asFile(data))).rejects.toThrow(message);
  });

  it.each([
    ["Ψ(256,0,H)", "0", /band 0–255/],
    ["Ψ(2,100,H)", "0", /mode 0–99/],
    ["Ψ( 024, 07, H )", "0", /Choose two different coordinates/],
    ["Ψ(2,0,H)", "-1", /non-negative whole number/],
    ["Ψ(2,0,H)", "9007199254740992", /non-negative whole number/],
  ])("rejects invalid fallback settings %s and %s", async (coordinate, occupation, message) => {
    const data = payload();
    data.channels.fallback = { coordinate, occupation };
    await expect(readChannelLabFile(asFile(data))).rejects.toThrow(message);
  });

  it.each([
    ["A", "x".repeat(CHANNEL_SOURCE_LIMIT + 1), /Program A — Use at most 4096 characters and 120 lines/],
    ["B", `x${"\n".repeat(CHANNEL_LINE_LIMIT)}`, /Program B — Use at most 4096 characters and 120 lines/],
    ["B", "  \n", /Program B — Enter some WLS source/],
  ] as const)("enforces the same source limits for Program %s", async (program, source, message) => {
    const data = payload();
    data.sources[program] = source;
    await expect(readChannelLabFile(asFile(data))).rejects.toThrow(message);
  });

  it("checks the byte limit before reading and reports file read failures", async () => {
    const oversized = new Blob([new Uint8Array(CHANNEL_FILE_LIMIT + 1)]);
    const text = vi.spyOn(oversized, "text");
    await expect(readChannelLabFile(oversized)).rejects.toThrow("64 KiB or smaller");
    expect(text).not.toHaveBeenCalled();

    const unreadable = asFile(payload());
    vi.spyOn(unreadable, "text").mockRejectedValue(new Error("private filename"));
    await expect(readChannelLabFile(unreadable)).rejects.toThrow(/^The browser could not read the selected file\.$/);
  });
});
