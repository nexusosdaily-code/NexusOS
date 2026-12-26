import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";

const peers: P2PFileConnection[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const peer of peers.splice(0)) peer.close();
  vi.useRealTimers();
});

function fixture(allowRecovery = true) {
  const pc = {
    connectionState: "new" as RTCPeerConnectionState,
    onconnectionstatechange: undefined as (() => void) | undefined,
    close: vi.fn(),
  };
  const failed = vi.fn(), received = vi.fn(), reconnecting = vi.fn();
  const connection = new P2PFileConnection({
    id: "synthetic",
    info: { name: "source.txt", size: 9, type: "text/plain" },
    signal: vi.fn(), progress: vi.fn(), received, failed,
    ...(allowRecovery ? { reconnecting } : {}),
    createPeer: () => pc as unknown as RTCPeerConnection,
  });
  peers.push(connection);
  const change = (state: RTCPeerConnectionState) => {
    pc.connectionState = state;
    pc.onconnectionstatechange?.();
  };
  return { pc, failed, received, reconnecting, connection, change };
}

describe("temporary WLS file peer disconnections", () => {
  it("recovers on the original peer without closing it, failing, or claiming receipt", () => {
    const f = fixture();
    f.change("connected");
    f.change("disconnected");
    vi.advanceTimersByTime(11_999);
    expect(f.reconnecting.mock.calls).toEqual([[true]]);
    f.change("connected");
    vi.advanceTimersByTime(1_000);
    expect(f.reconnecting.mock.calls).toEqual([[true], [false]]);
    expect(f.pc.close).not.toHaveBeenCalled();
    expect(f.failed).not.toHaveBeenCalled();
    expect(f.received).not.toHaveBeenCalled();
  });

  it("fails once after 12 seconds, even if the browser repeats the temporary state", () => {
    const f = fixture();
    f.change("disconnected");
    vi.advanceTimersByTime(11_999);
    f.change("disconnected");
    expect(f.failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(f.reconnecting).toHaveBeenCalledTimes(1);
    expect(f.failed).toHaveBeenCalledExactlyOnceWith("Connection between the devices was lost. Delivery was not confirmed.");
    expect(f.pc.close).toHaveBeenCalledTimes(1);
    expect(f.received).not.toHaveBeenCalled();
  });

  it("still fails immediately for a terminal failure during the grace period", () => {
    const f = fixture();
    f.change("disconnected");
    f.change("failed");
    expect(f.failed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(f.failed).toHaveBeenCalledTimes(1);
    expect(f.pc.close).toHaveBeenCalledTimes(1);
  });

  it("cleans up the timer on cancellation and leaves other transmitters unchanged", () => {
    const f = fixture();
    f.change("disconnected");
    f.connection.close();
    vi.advanceTimersByTime(60_000);
    expect(f.failed).not.toHaveBeenCalled();
    const other = fixture(false);
    other.change("disconnected");
    expect(other.failed).toHaveBeenCalledTimes(1);
  });
});
