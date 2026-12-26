import { describe, expect, it } from "vitest";
import { assertMixedP2PTransfer } from "./p2p-integrity-mixed-browser";

const size = 268435456, digest = "a".repeat(64);
function evidence() {
  return [
    { error: null, complete: true, candidates: ["host", "host"], reads: 4096,
      sentMode: "SHA-256", wireReceipt: { type: "end", sha256: digest } },
    { error: null, complete: true, candidates: ["host", "host"], reads: 0,
      blobSize: size, checkedBytes: size, digest, receipt: null },
  ];
}

describe("independent maximum-size browser transfer evidence", () => {
  it("requires the complete SHA-256-only, fully read result", () => {
    const [sender, receiver] = evidence();
    expect(() => assertMixedP2PTransfer(sender, receiver, size, digest)).not.toThrow();
  });
  it("accepts a local peer-reflexive socket discovered between independent engines", () => {
    const [sender, receiver] = evidence();
    receiver.candidates = ["host", "prflx"];
    expect(() => assertMixedP2PTransfer(sender, receiver, size, digest)).not.toThrow();
  });
  it.each([
    [0, "complete", false], [1, "complete", false],
    [0, "error", "native failure"], [1, "error", "Blob read failed"],
    [0, "reads", 4095], [0, "reads", 4097], [1, "reads", 1],
    [1, "blobSize", size - 1], [1, "checkedBytes", size - 1],
    [1, "digest", "b".repeat(64)], [1, "receipt", {}],
    [0, "sentMode", "SHA-256 + Merkle"],
    [0, "wireReceipt", { type: "end", sha256: digest, merkle: null }],
    [0, "wireReceipt", { type: "end", sha256: "b".repeat(64) }],
    [0, "candidates", ["host", "relay"]], [1, "candidates", ["host", "srflx"]],
  ])("rejects altered peer %s evidence field %s", (peer, key, value) => {
    const peers: any[] = evidence();
    peers[peer as number][key as string] = value;
    expect(() => assertMixedP2PTransfer(peers[0], peers[1], size, digest)).toThrow();
  });
});
