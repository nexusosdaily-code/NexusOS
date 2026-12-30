import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PrivateStreamCall from "./PrivateStreamCall";

// Standalone component fixture: no app shell, accounts, real capture, RTC or network.
class Track {
  enabled = true;
  readyState = "live";
  stop = vi.fn(() => { this.readyState = "ended"; });
  clone = vi.fn(() => new Track(this.kind, this.deviceId));
  constructor(public kind: string, public deviceId: string) {}
  getSettings() { return { deviceId: this.deviceId }; }
}
class Stream {
  constructor(public tracks: Track[] = []) {}
  addTrack(track: Track) { this.tracks.push(track); }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
  getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
}
class Socket extends EventTarget {
  readyState = 1;
  send = vi.fn();
  async message(message: object) {
    await act(async () => { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) })); });
  }
}
const device = (kind: MediaDeviceKind, deviceId: string, label = "") =>
  ({ kind, deviceId, label, groupId: "" } as MediaDeviceInfo);
let devices: MediaDeviceInfo[];
let mediaDevices: EventTarget;
let capture: ReturnType<typeof vi.fn>;
let enumerate: ReturnType<typeof vi.fn>;
let socket: Socket;
let captured: Stream;
let peerTracks: Track[];
let peers: Peer[];
class Peer {
  ontrack: ((event: { track: Track }) => void) | null = null;
  constructor() { peers.push(this); }
  addTrack(track: Track) { peerTracks.push(track); }
  addTransceiver = vi.fn();
  close = vi.fn();
}
let requests: ReturnType<typeof vi.fn<typeof fetch>>;
const choose = () => fireEvent.click(screen.getByRole("button", { name: /Choose camera and microphone/ }));
const allow = () => fireEvent.click(screen.getByRole("button", { name: "Allow device access to list devices" }));
const join = () => fireEvent.click(screen.getByRole("button", { name: /^(Join with|Retry) camera and microphone$/ }));
const permissionReady = () => waitFor(() => expect(screen.getByText(/Device access checked/)).toBeInTheDocument());
async function mount(owner = false, host?: Stream) {
  const onSharingChange = vi.fn();
  const view = render(<PrivateStreamCall socket={socket as unknown as WebSocket} owner={owner}
    getHostCamera={() => host as unknown as MediaStream} onSharingChange={onSharingChange} />);
  await socket.message({ type: "private-call-invited", callId: "local-call" });
  return { ...view, onSharingChange };
}
beforeEach(() => {
  socket = new Socket();
  devices = [device("videoinput", "external-camera", "External camera"), device("audioinput", "headset", "Headset")];
  mediaDevices = new EventTarget();
  captured = new Stream([new Track("video", "external-camera"), new Track("audio", "headset")]);
  capture = vi.fn(async () => captured);
  enumerate = vi.fn(async () => devices);
  Object.assign(mediaDevices, { getUserMedia: capture, enumerateDevices: enumerate });
  vi.stubGlobal("navigator", { mediaDevices });
  vi.stubGlobal("MediaStream", Stream);
  const videoStreams = new WeakMap<HTMLMediaElement, MediaProvider | null>();
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "get").mockImplementation(function (this: HTMLMediaElement) {
    return videoStreams.get(this) ?? null;
  });
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementation(function (this: HTMLMediaElement, value) {
    videoStreams.set(this, value);
  });
  peerTracks = [];
  peers = [];
  vi.stubGlobal("RTCPeerConnection", Peer);
  requests = vi.fn<typeof fetch>(() => { throw new Error("Network forbidden in device fixture"); });
  vi.stubGlobal("fetch", requests);
  vi.spyOn(window, "fetch").mockImplementation(requests);
});
afterEach(() => {
  cleanup();
  expect(requests).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("optional private-call device selection", () => {
  it("never captures or enumerates on mount/invitation, and only lists after a gesture", async () => {
    await mount();
    expect(capture).not.toHaveBeenCalled();
    expect(enumerate).not.toHaveBeenCalled();
    choose();
    await screen.findByRole("option", { name: "External camera" });
    expect(capture).not.toHaveBeenCalled();
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("respects hidden names and device IDs without guessing undisclosed devices", async () => {
    devices = [device("videoinput", ""), device("audioinput", "visible-id")];
    await mount(); choose();
    await screen.findByRole("option", { name: "Microphone 1" });
    expect(screen.getByLabelText("Camera").children).toHaveLength(1);
    expect(capture).not.toHaveBeenCalled();
  });

  it("releases temporary permission tracks before listing and still requires explicit Join", async () => {
    const { onSharingChange } = await mount();
    choose(); allow();
    await permissionReady();
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: true, audio: true });
    captured.getTracks().forEach(t => expect(t.stop).toHaveBeenCalledOnce());
    expect(onSharingChange).not.toHaveBeenCalledWith(true);
    expect(socket.send).not.toHaveBeenCalled();
    expect(peerTracks).toHaveLength(0);
  });

  it("uses exact selected inputs only on Join and keeps defaults optional", async () => {
    await mount(); choose();
    await screen.findByRole("option", { name: "Headset" });
    fireEvent.change(screen.getByLabelText("Camera"), { target: { value: "external-camera" } });
    fireEvent.change(screen.getByLabelText("Microphone"), { target: { value: "headset" } });
    expect(capture).not.toHaveBeenCalled();
    join();
    await screen.findByRole("button", { name: "Leave private call" });
    expect(capture).toHaveBeenCalledExactlyOnceWith({
      video: { deviceId: { exact: "external-camera" } }, audio: { deviceId: { exact: "headset" } },
    });
    expect(peerTracks).toEqual(captured.getTracks());
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ type: "private-call-join" });
  });

  it("joins without ever opening the optional picker", async () => {
    await mount(); join();
    await screen.findByRole("button", { name: "Leave private call" });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: { facingMode: "user" }, audio: true });
    expect(enumerate).not.toHaveBeenCalled();
  });

  it("uses only the selected microphone for an audio join, ignoring the selected camera", async () => {
    capture.mockResolvedValue(new Stream([new Track("audio", "headset")]));
    await mount(); choose();
    await screen.findByRole("option", { name: "Headset" });
    fireEvent.change(screen.getByLabelText("Camera"), { target: { value: "external-camera" } });
    fireEvent.change(screen.getByLabelText("Microphone"), { target: { value: "headset" } });
    fireEvent.click(screen.getByRole("button", { name: "Join with microphone only" }));
    await screen.findByRole("button", { name: "Leave private call" });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: false, audio: { deviceId: { exact: "headset" } } });
    expect(peerTracks.map(t => t.kind)).toEqual(["audio"]);
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ type: "private-call-join", payload: { mode: "audio" } });
    expect(screen.queryByRole("button", { name: "Switch call camera" })).not.toBeInTheDocument();
  });

  it("retries microphone-list permission explicitly without requesting camera access or joining", async () => {
    capture.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
    await mount(); choose();
    const allowMic = () => fireEvent.click(screen.getByRole("button", { name: "Allow microphone access to list microphones" }));
    allowMic();
    await screen.findByText(/Device access was denied/);
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: false, audio: true });
    capture.mockResolvedValue(new Stream([new Track("audio", "headset")]));
    allowMic();
    await permissionReady();
    expect(capture.mock.calls).toEqual([[{ video: false, audio: true }], [{ video: false, audio: true }]]);
    expect(socket.send).not.toHaveBeenCalled();
    expect(peerTracks).toHaveLength(0);
  });

  it("retries a denied audio Join without opening a camera", async () => {
    capture.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Join with microphone only" }));
    await screen.findByText(/Microphone access failed/);
    expect(socket.send).not.toHaveBeenCalled();
    capture.mockResolvedValue(new Stream([new Track("audio", "headset")]));
    fireEvent.click(screen.getByRole("button", { name: "Retry microphone only" }));
    await screen.findByRole("button", { name: "Leave private call" });
    expect(capture.mock.calls).toEqual([[{ video: false, audio: true }], [{ video: false, audio: true }]]);
  });

  it("clones only a matching host microphone for audio calls, never its camera", async () => {
    const host = new Stream([new Track("video", "external-camera"), new Track("audio", "headset")]);
    await mount(true, host); choose();
    await screen.findByRole("option", { name: "Headset" });
    fireEvent.change(screen.getByLabelText("Microphone"), { target: { value: "headset" } });
    fireEvent.click(screen.getByRole("button", { name: "Allow microphone access to list microphones" }));
    await permissionReady();
    fireEvent.click(screen.getByRole("button", { name: "Join with microphone only" }));
    await screen.findByRole("button", { name: "End private call" });
    expect(capture).not.toHaveBeenCalled();
    expect(host.getVideoTracks()[0].clone).not.toHaveBeenCalled();
    expect(peerTracks.map(t => t.kind)).toEqual(["audio"]);
    fireEvent.click(screen.getByRole("button", { name: "End private call" }));
    host.getTracks().forEach(t => expect(t.stop).not.toHaveBeenCalled());
  });

  it("reports permission denial without joining, automatically retrying, or retaining capture", async () => {
    capture.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    await mount(); choose(); allow();
    await screen.findByText(/Device access was denied/);
    expect(capture).toHaveBeenCalledOnce();
    expect(socket.send).not.toHaveBeenCalled();
    expect(peerTracks).toHaveLength(0);
    capture.mockResolvedValue(captured);
    allow(); await permissionReady();
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it.each(["videoinput", "audioinput"] as const)("handles selected %s removal without opening a replacement", async kind => {
    await mount(); choose();
    await screen.findByRole("option", { name: "Headset" });
    const label = kind === "videoinput" ? "Camera" : "Microphone";
    fireEvent.change(screen.getByLabelText(label), { target: { value: kind === "videoinput" ? "external-camera" : "headset" } });
    devices = devices.filter(d => d.kind !== kind);
    await act(async () => { mediaDevices.dispatchEvent(new Event("devicechange")); });
    expect(screen.getByLabelText(label)).toHaveValue("");
    expect(screen.getByText(/was removed/)).toBeInTheDocument();
    expect(capture).not.toHaveBeenCalled();
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("fails explicitly if a selected device disappears between listing and Join; never retries with another input", async () => {
    await mount(); choose();
    await screen.findByRole("option", { name: "External camera" });
    fireEvent.change(screen.getByLabelText("Camera"), { target: { value: "external-camera" } });
    capture.mockRejectedValue(new DOMException("Gone", "OverconstrainedError"));
    join();
    await screen.findByText(/No substitute device was opened/);
    expect(capture).toHaveBeenCalledOnce();
    expect(socket.send).not.toHaveBeenCalled();
    expect(peerTracks).toHaveLength(0);
  });

  it.each(["decline", "ended", "unmount"])("stops late permission tracks after %s without reviving the picker/call", async reason => {
    let release!: (stream: Stream) => void;
    capture.mockImplementation(() => new Promise<Stream>(resolve => { release = resolve; }));
    const view = await mount(); choose(); allow();
    expect(screen.getByRole("button", { name: "Join with camera and microphone" })).toBeDisabled();
    if (reason === "decline") fireEvent.click(screen.getByRole("button", { name: /Decline call/ }));
    if (reason === "ended") await socket.message({ type: "private-call-ended", callId: "local-call" });
    if (reason === "unmount") view.unmount();
    await act(async () => { release(captured); });
    captured.getTracks().forEach(t => expect(t.stop).toHaveBeenCalledOnce());
    expect(enumerate).toHaveBeenCalledTimes(1);
    expect(peerTracks).toHaveLength(0);
    expect(view.onSharingChange).not.toHaveBeenCalledWith(true);
  });

  it("clones a matching host source; leaving never stops original broadcast tracks", async () => {
    const host = new Stream([new Track("video", "host-camera"), new Track("audio", "host-mic")]);
    await mount(true, host); join();
    await screen.findByRole("button", { name: "End private call" });
    expect(capture).not.toHaveBeenCalled();
    expect(peerTracks).toHaveLength(2);
    peerTracks.forEach(t => expect(host.getTracks()).not.toContain(t));
    fireEvent.click(screen.getByRole("button", { name: "End private call" }));
    host.getTracks().forEach(t => expect(t.stop).not.toHaveBeenCalled());
    peerTracks.forEach(t => expect(t.readyState).toBe("ended"));
  });

  it("lists already authorised host devices without interrupting the broadcast with another capture", async () => {
    const host = new Stream([new Track("video", "host-camera"), new Track("audio", "host-mic")]);
    await mount(true, host); choose(); allow();
    await permissionReady();
    expect(capture).not.toHaveBeenCalled();
    host.getTracks().forEach(t => expect(t.stop).not.toHaveBeenCalled());
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("acquires a different selected camera but clones the matching host microphone", async () => {
    const host = new Stream([new Track("video", "host-camera"), new Track("audio", "headset")]);
    capture.mockResolvedValue(new Stream([new Track("video", "external-camera")]));
    await mount(true, host); choose();
    await screen.findByRole("option", { name: "External camera" });
    fireEvent.change(screen.getByLabelText("Camera"), { target: { value: "external-camera" } });
    fireEvent.change(screen.getByLabelText("Microphone"), { target: { value: "headset" } });
    join();
    await screen.findByRole("button", { name: "End private call" });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: { deviceId: { exact: "external-camera" } }, audio: false });
    fireEvent.click(screen.getByRole("button", { name: "End private call" }));
    host.getTracks().forEach(t => expect(t.stop).not.toHaveBeenCalled());
  });

  it("cleans cloned host tracks when selected external capture fails", async () => {
    const host = new Stream([new Track("audio", "headset")]);
    capture.mockRejectedValue(new DOMException("Gone", "NotFoundError"));
    await mount(true, host); join();
    await screen.findByText(/No substitute device was opened/);
    expect(host.getAudioTracks()[0].clone.mock.results[0].value.stop).toHaveBeenCalledOnce();
    expect(host.getAudioTracks()[0].stop).not.toHaveBeenCalled();
  });

  it("keeps Join available if device enumeration is unsupported", async () => {
    Object.assign(mediaDevices, { enumerateDevices: undefined });
    await mount(); choose();
    await screen.findByText(/Device listing is not supported/);
    expect(screen.getByRole("button", { name: "Join with camera and microphone" })).not.toBeDisabled();
    expect(capture).not.toHaveBeenCalled();
  });
});

describe("private-call playback controls (controlled component fixture)", () => {
  it("keeps a failed microphone-only playback resume muted and retries only on another click", async () => {
    const microphone = new Track("audio", "headset");
    captured = new Stream([microphone]);
    const { onSharingChange } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "Join with microphone only" }));
    await screen.findByRole("button", { name: "Leave private call" });
    const [peer] = peers;
    const player = screen.getByTestId<HTMLVideoElement>("private-call-remote");
    // Drive the real controls, but model playback outcomes without a native player.
    const play = vi.spyOn(player, "play").mockResolvedValue(undefined);
    const incomingAudio = new Track("audio", "participant-mic");
    await act(async () => { peer.ontrack?.({ track: incomingAudio }); });
    const remoteStream = player.srcObject;
    expect(remoteStream).toBeInstanceOf(Stream);
    expect(player.muted).toBe(true);
    const enableSound = screen.getByRole("button", { name: "Enable call sound" });
    await act(async () => { fireEvent.click(enableSound); });
    expect(player.muted).toBe(false);
    expect(enableSound).not.toBeInTheDocument();
    play.mockClear();

    const resume = () => screen.getByRole("button", { name: "Resume call playback" });
    fireEvent.pause(player);
    expect(resume()).toBeEnabled();
    expect(play).not.toHaveBeenCalled();
    play.mockRejectedValueOnce(new DOMException("Playback blocked", "NotAllowedError"));
    await act(async () => { fireEvent.click(resume()); });
    expect(play).toHaveBeenCalledTimes(1);
    expect(player.muted).toBe(true);
    expect(resume()).toBeEnabled();
    expect(screen.getByText(/Call playback paused/)).toBeInTheDocument();

    await act(async () => { fireEvent.click(resume()); });
    expect(play).toHaveBeenCalledTimes(2);
    expect(player.muted).toBe(false);
    expect(screen.queryByRole("button", { name: /Resume call playback|Enable call sound/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Call playback paused/)).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Leave private call" })).toBeEnabled();
    expect(capture).toHaveBeenCalledExactlyOnceWith({ video: false, audio: true });
    expect(onSharingChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(socket.send.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
      { type: "private-call-join", callId: "local-call", payload: { mode: "audio" } },
    ]);
    expect(peers).toHaveLength(1);
    expect(peer.close).not.toHaveBeenCalled();
    expect(microphone.stop).not.toHaveBeenCalled();
    expect(incomingAudio.stop).not.toHaveBeenCalled();
    expect(screen.getByTestId("private-call-remote")).toBe(player);
    expect(player.srcObject).toBe(remoteStream);
  });
});
