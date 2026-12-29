// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import PrivateStreamCall from "./PrivateStreamCall";

class FakeStream {
  getTracks() { return []; }
  getAudioTracks() { return []; }
  getVideoTracks() { return []; }
}

class FakeSocket extends EventTarget {
  readyState = WebSocket.OPEN;
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  async emit(payload: unknown) {
    await act(async () => {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(payload) }));
    });
  }
}

let configs: RTCConfiguration[] = [];

class FakePeer {
  onicecandidate: any = null;
  ontrack: any = null;
  onconnectionstatechange: any = null;
  connectionState = "new";
  constructor(config: RTCConfiguration) {
    configs.push(config);
  }
  addTrack() {}
  addTransceiver() {}
  close() {}
}

beforeEach(() => {
  configs = [];
  const mediaDevices = Object.assign(new EventTarget(), {
    getUserMedia: vi.fn(async () => new FakeStream()),
    enumerateDevices: vi.fn(async () => []),
  });
  vi.stubGlobal("navigator", { mediaDevices });
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("RTCPeerConnection", FakePeer);
  const videoStreams = new WeakMap<HTMLMediaElement, MediaProvider | null>();
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "get").mockImplementation(function (this: HTMLMediaElement) {
    return videoStreams.get(this) ?? null;
  });
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementation(function (this: HTMLMediaElement, value) {
    videoStreams.set(this, value);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PrivateStreamCall Cloudflare TURN relay fallback", () => {
  it("passes valid TURN iceServers into RTCPeerConnection and shows the relay metadata disclosure", async () => {
    const socket = new FakeSocket();
    render(<PrivateStreamCall socket={socket as unknown as WebSocket} owner={false} />);

    await socket.emit({ type: "private-call-available" });
    await socket.emit({
      type: "private-call-relay",
      iceServers: [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }],
      expiresAt: Date.now() + 3_600_000,
    });
    await socket.emit({ type: "private-call-invited", callId: "call-1", from: { username: "Host" } });

    expect(await screen.findByTestId("private-call-relay-notice")).toHaveTextContent(
      /Cloudflare sees connection IPs, timing and data volume/i,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Join with microphone only/i }));

    await waitFor(() => expect(configs).toHaveLength(1));
    expect(configs[0].iceServers).toEqual([
      { urls: "stun:stun.l.google.com:19302" },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" },
    ]);
  });

  it("stays STUN-only and hides the relay notice when no relay credentials are sent", async () => {
    const socket = new FakeSocket();
    render(<PrivateStreamCall socket={socket as unknown as WebSocket} owner={false} />);

    await socket.emit({ type: "private-call-available" });
    await socket.emit({ type: "private-call-invited", callId: "call-2", from: { username: "Host" } });

    const joinBtn = await screen.findByRole("button", { name: /Join with microphone only/i });
    expect(screen.queryByTestId("private-call-relay-notice")).toBeNull();
    fireEvent.click(joinBtn);

    await waitFor(() => expect(configs).toHaveLength(1));
    expect(configs[0].iceServers).toEqual([{ urls: "stun:stun.l.google.com:19302" }]);
  });
});
