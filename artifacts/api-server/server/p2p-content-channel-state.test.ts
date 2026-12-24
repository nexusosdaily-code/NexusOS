import { afterEach, describe, expect, it, vi } from "vitest";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";
import { contentChannelsForTransfer, type P2PContentChannelMode } from "@shared/p2p-content-channels";
import type { P2PPqSessionState } from "@shared/p2p-pq-framing";

/**
 * Pins how the negotiated content-channel mode surfaces in the post-quantum
 * session state shown on the transfer card. A swapped branch would tell the
 * user that channels were sealed separately when an older peer ran today's
 * format (or hide sealed channels that were in use).
 */
const peers: P2PFileConnection[] = [];
afterEach(() => { for (const peer of peers.splice(0)) peer.close(); });

type Role = "sender" | "receiver";

function firstState(contentChannels: P2PContentChannelMode | undefined, noteOnly: boolean, role: Role = "sender"): P2PPqSessionState {
  const pc = { connectionState: "new", close: vi.fn() };
  const states: P2PPqSessionState[] = [];
  // Only the fields read before any handshake are needed. The sender holds the
  // peer's signed prekey; the receiver holds its own one-time session prekey
  // and never has the file.
  const peerBundle = { schema: "WLS_PQ_DEVICE_BUNDLE/1", address: "wnsp://synthetic-peer", kemKeyId: "synthetic-kem" };
  const pq = (role === "sender"
    ? { localIdentity: {}, peerBundle, peerPrekey: {} }
    : { localIdentity: {}, peerBundle, localPrekey: { kemSecretKeyBytes: new Uint8Array(4), consumed: false } }) as never;
  const info = { name: noteOnly ? "note" : "source.txt", size: noteOnly ? 0 : 9, type: "text/plain" };
  const connection = new P2PFileConnection({
    id: "synthetic",
    info,
    ...(noteOnly ? { noteOnly: true }
      : role === "sender" ? { file: new File(["synthetic"], "source.txt", { type: "text/plain" }) } : {}),
    pq,
    pqState: state => states.push(state),
    ...(contentChannels ? { contentChannels } : {}),
    signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
    createPeer: () => pc as unknown as RTCPeerConnection,
  });
  peers.push(connection);
  expect(states).toHaveLength(1);
  expect(states[0].status).toBe("handshaking");
  return states[0];
}

describe.each<Role>(["sender", "receiver"])("content-channel status in the post-quantum session state (%s)", role => {
  it.each([false, true])("reports separate channels only when both devices agreed (noteOnly=%s)", noteOnly => {
    const state = firstState("agreed", noteOnly, role);
    expect(state.contentChannels).toBe("separate");
    expect(state.contentChannelList).toEqual(noteOnly ? ["notes", "control"] : ["file", "notes", "control"]);
    expect(state.contentChannelList).toEqual(contentChannelsForTransfer(noteOnly));
  });

  it.each([false, true])("reports not-used with no channel list for an older peer (noteOnly=%s)", noteOnly => {
    const state = firstState("peer-unsupported", noteOnly, role);
    expect(state.contentChannels).toBe("not-used");
    expect(state).not.toHaveProperty("contentChannelList");
  });

  it.each([false, true])("omits both fields when channels were not negotiated (noteOnly=%s)", noteOnly => {
    const state = firstState(undefined, noteOnly, role);
    expect(state).not.toHaveProperty("contentChannels");
    expect(state).not.toHaveProperty("contentChannelList");
  });
});
