import React from "react";
import { createRoot } from "react-dom/client";
import PrivateStreamCall from "../../../client/src/components/PrivateStreamCall";
import "./style.css";

// Synthetic device boundary only. Real component, DOM, keyboard and styling.
// No application shell, auth, server APIs, real media or outbound signaling.
const fixture = {
  calls: [] as MediaStreamConstraints[],
  messages: [] as string[],
  streams: [] as MediaStream[],
  enumerateCount: 0,
  denied: false,
  held: false,
  release: () => {},
  devices: [
    { kind: "videoinput", deviceId: "usb-camera", label: "USB camera", groupId: "" },
    { kind: "audioinput", deviceId: "usb-headset", label: "USB headset", groupId: "" },
  ],
};
const mediaDevices = new EventTarget();
Object.assign(mediaDevices, {
  enumerateDevices: async () => { fixture.enumerateCount++; return fixture.devices; },
  getUserMedia: async (constraints: MediaStreamConstraints) => {
    fixture.calls.push(constraints);
    if (fixture.denied) throw new DOMException("Fixture denied permission", "NotAllowedError");
    const canvas = document.createElement("canvas");
    canvas.width = 160; canvas.height = 120;
    const stream = canvas.captureStream();
    fixture.streams.push(stream);
    if (fixture.held) await new Promise<void>(resolve => { fixture.release = resolve; });
    return stream;
  },
});
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: mediaDevices });
class LocalSocket extends EventTarget {
  readyState = WebSocket.OPEN;
  send(message: string) { fixture.messages.push(message); }
}
const socket = new LocalSocket();
Object.defineProperty(window, "RTCPeerConnection", { configurable: true, value: class {
  addTrack() {}
  close() {}
} });
const root = createRoot(document.getElementById("root")!);
root.render(<main className="max-w-xl mx-auto p-3"><PrivateStreamCall socket={socket as unknown as WebSocket} owner={false} /></main>);
Object.assign(window, { deviceFixture: {
  ...fixture,
  state: fixture,
  invite: () => socket.dispatchEvent(new MessageEvent("message", {
    data: JSON.stringify({ type: "private-call-invited", callId: "fixture-call" }),
  })),
  remove: (kind: string) => {
    fixture.devices = fixture.devices.filter(device => device.kind !== kind);
    mediaDevices.dispatchEvent(new Event("devicechange"));
  },
  unmount: () => root.unmount(),
} });

// Screenshot-only state in this isolated fixture, never in application code.
if (new URLSearchParams(location.search).has("preview")) {
  setTimeout(() => {
    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({ type: "private-call-invited", callId: "fixture-call" }),
    }));
    setTimeout(() => {
      const choose = [...document.querySelectorAll("button")].find(button => button.textContent?.startsWith("Choose camera"));
      choose?.click();
    }, 100);
  }, 150);
}
