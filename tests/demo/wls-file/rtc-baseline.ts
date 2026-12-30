import type { Page } from "playwright-core";

/** Diagnose real ICE/DTLS byte delivery before testing application effects. */
export async function rtcBaseline(page: Page) {
  // A literal browser task avoids tsx injecting Node-only inferred-name helpers
  // into functions serialized into the native page.
  return await page.evaluate(`new Promise((resolve, reject) => {
    const left = new RTCPeerConnection({ iceServers: [] });
    const right = new RTCPeerConnection({ iceServers: [] });
    const errors = [];
    let candidates = 0;
    const finish = (error, received = "") => {
      clearTimeout(timer);
      left.close(); right.close();
      if (error) reject(new Error(error));
      else resolve({ candidates, received });
    };
    const timer = setTimeout(() => finish(JSON.stringify({
      message: "Native ICE baseline did not deliver",
      candidates, errors, online: navigator.onLine, left: left.iceGatheringState, right: right.iceGatheringState,
      leftConnection: left.iceConnectionState, rightConnection: right.iceConnectionState,
    })), 8_000);
    for (const [sender, receiver] of [[left, right], [right, left]]) {
      sender.onicecandidate = event => {
        if (!event.candidate) return;
        candidates++;
        void receiver.addIceCandidate(event.candidate).catch(error => errors.push(String(error)));
      };
      sender.onicecandidateerror = event => errors.push(event.errorCode + ":" + event.errorText);
    }
    right.ondatachannel = event => {
      event.channel.onmessage = message => finish(undefined, String(message.data));
    };
    const channel = left.createDataChannel("native-baseline");
    channel.onopen = () => channel.send("native-loopback-bytes");
    void (async () => {
      await left.setLocalDescription(await left.createOffer());
      await right.setRemoteDescription(left.localDescription);
      await right.setLocalDescription(await right.createAnswer());
      await left.setRemoteDescription(right.localDescription);
    })().catch(error => finish(String(error)));
  })`) as { candidates: number; received: string };
}
