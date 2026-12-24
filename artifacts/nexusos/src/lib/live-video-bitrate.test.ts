import { describe, expect, it, vi } from "vitest";
import { applyVideoBitrateLimit } from "./live-video-bitrate";

function fixture() {
  const video = {
    track: { kind: "video", readyState: "live" },
    getParameters: vi.fn(() => ({ encodings: [{ rid: "high" }, { rid: "low" }], codecs: [] })),
    setParameters: vi.fn(async (_parameters: RTCRtpSendParameters) => {}),
  };
  const audio = { track: { kind: "audio" }, setParameters: vi.fn() };
  const pc = { connectionState: "connected", getSenders: () => [video, audio] };
  return { video, audio, pc, connection: pc as unknown as RTCPeerConnection };
}

describe("live video encoder bitrate limits", () => {
  it("converts kbps to bits/second and preserves other encoding parameters", async () => {
    const f = fixture();
    await applyVideoBitrateLimit(f.connection, 2500);
    expect(f.video.setParameters).toHaveBeenCalledWith({
      encodings: [{ rid: "high", maxBitrate: 1250000 }, { rid: "low", maxBitrate: 1250000 }], codecs: [],
    });
    expect(f.audio.setParameters).not.toHaveBeenCalled();
  });

  it("serialises slider updates and obtains fresh sender transactions", async () => {
    const f = fixture();
    let release!: () => void;
    const order: string[] = [];
    f.video.getParameters.mockImplementation(() => {
      order.push("get"); return { encodings: [{ rid: "high" }, { rid: "low" }], codecs: [] };
    });
    f.video.setParameters.mockImplementationOnce(async () => {
      order.push("first"); await new Promise<void>(resolve => { release = resolve; });
    }).mockImplementationOnce(async () => { order.push("second"); });
    const first = applyVideoBitrateLimit(f.connection, 2500);
    const second = applyVideoBitrateLimit(f.connection, 1000);
    await vi.waitFor(() => expect(order).toEqual(["get", "first"]));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["get", "first", "get", "second"]);
    expect(f.video.setParameters.mock.calls[1][0].encodings?.[0].maxBitrate).toBe(500000);
  });

  it("shares one peer budget across multiple video tracks and encodings", async () => {
    const f = fixture();
    const other = { ...f.video,
      getParameters: vi.fn(() => ({ encodings: [{ rid: "high" }, { rid: "low" }], codecs: [] })),
      setParameters: vi.fn(async (_parameters: RTCRtpSendParameters) => {}),
    };
    f.pc.getSenders = () => [f.video, other, f.audio];
    await applyVideoBitrateLimit(f.connection, 2500);
    const caps = [f.video, other].flatMap(sender =>
      sender.setParameters.mock.calls[0][0].encodings.map(encoding => encoding.maxBitrate!));
    expect(caps).toEqual([625000, 625000, 625000, 625000]);
    expect(caps.reduce((a, b) => a + b, 0)).toBe(2500000);
  });

  it("allows a later update after a browser rejects an earlier one", async () => {
    const f = fixture();
    f.video.setParameters.mockRejectedValueOnce(new Error("unsupported"));
    await expect(applyVideoBitrateLimit(f.connection, 2500)).rejects.toThrow("unsupported");
    await expect(applyVideoBitrateLimit(f.connection, 1000)).resolves.toBeUndefined();
    expect(f.video.setParameters).toHaveBeenCalledTimes(2);
  });

  it("does not fabricate encodings for an unsupported browser", async () => {
    const f = fixture();
    f.video.getParameters.mockReturnValue({ encodings: [], codecs: [] });
    await expect(applyVideoBitrateLimit(f.connection, 2500)).rejects.toThrow("unavailable");
    expect(f.video.setParameters).not.toHaveBeenCalled();
  });

  it.each(["closed", "ended"])("skips %s media", async state => {
    const f = fixture();
    if (state === "closed") f.pc.connectionState = "closed";
    else f.video.track.readyState = "ended";
    await applyVideoBitrateLimit(f.connection, 2500);
    expect(f.video.setParameters).not.toHaveBeenCalled();
  });

  it.each([0, -1, NaN, Infinity, 1.5])("rejects invalid bitrate %s", async kbps => {
    const f = fixture();
    await expect(applyVideoBitrateLimit(f.connection, kbps)).rejects.toThrow("Invalid");
    expect(f.video.setParameters).not.toHaveBeenCalled();
  });
});
