import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";
import { P2P_CHUNK_BYTES, P2P_READ_BYTES } from "@shared/p2p-files";
import { createLockedStreamingPackageExecution } from "@shared/wls-package-lock";
import { P2P_WLS_MANIFEST, P2P_WLS_LOCK } from "@shared/p2p-wls-release";

const connections: P2PFileConnection[] = [];
afterEach(() => { for (const connection of connections.splice(0)) connection.close(); vi.unstubAllGlobals(); });
function sender(file: File, onSend?: () => void) {
  vi.stubGlobal("RTCPeerConnection", class { close() {} });
  const messages: (Uint8Array | string)[] = [];
  const channel = { bufferedAmount: 0, readyState: "open", close() {},
    send(message: Uint8Array | string) {
      messages.push(typeof message === "string" ? message : message.slice());
      onSend?.();
    } };
  const progress = vi.fn(), connection = new P2PFileConnection({
    id: "synthetic", file, info: { name: file.name, size: file.size, type: "" },
    signal() {}, progress, received() {}, failed() {},
    // Node transport fixture: execute the actual pinned WLS job here. The
    // native browser audit separately requires the emitted worker and ownership transfer.
    createIntegrity: async (size, _merkle, options) => {
      const job = await createLockedStreamingPackageExecution(P2P_WLS_MANIFEST, P2P_WLS_LOCK,
        "stream.sha256", { input: size }, { signal: options?.signal });
      return {
        async write(bytes) { const view = new Uint8Array(bytes); await job.write("input", view); return view; },
        async finish() { await job.end("input"); return { digest: job.finish().value, merkle: null }; },
        close() { job.cancel(); },
      };
    },
  });
  connections.push(connection);
  const internal = connection as unknown as { dc: typeof channel; sendFile(): Promise<void> };
  internal.dc = channel;
  return { connection, channel, messages, progress, send: () => internal.sendFile() };
}
it.each([0, 1, 16383, 16384, 16385, 65536, 65537, 200000])(
  "batches local reads but preserves exact 16 KiB wire chunks and checksum for %i bytes", async size => {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251), file = new File([bytes], "synthetic.bin");
    const slices = vi.spyOn(file, "slice"), transfer = sender(file);
    await transfer.send();
    expect(slices).toHaveBeenCalledTimes(Math.ceil(size / P2P_READ_BYTES));
    const chunks = transfer.messages.filter((m): m is Uint8Array => typeof m !== "string");
    expect(chunks).toHaveLength(Math.ceil(size / P2P_CHUNK_BYTES));
    chunks.forEach((chunk, i) => expect(chunk.byteLength).toBe(Math.min(P2P_CHUNK_BYTES, size - i * P2P_CHUNK_BYTES)));
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(bytes));
    expect(JSON.parse(transfer.messages.at(-1) as string)).toEqual({
      type: "end", sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(transfer.progress.mock.calls.every(([value]) => value >= 0 && value <= 99)).toBe(true);
  });
it("does not send prefetched bytes or a completion checksum after cancellation", async () => {
  const file = new File([new Uint8Array(P2P_READ_BYTES)], "synthetic");
  let transfer: ReturnType<typeof sender>;
  transfer = sender(file, () => transfer.connection.close());
  await expect(transfer.send()).rejects.toThrow("closed");
  expect(transfer.messages).toHaveLength(1);
  expect(typeof transfer.messages[0]).not.toBe("string");
});
it("applies backpressure between wire chunks even within a prefetched batch", async () => {
  const file = new File([new Uint8Array(P2P_READ_BYTES)], "synthetic");
  let transfer: ReturnType<typeof sender>;
  transfer = sender(file, () => { transfer.channel.bufferedAmount = 300 * 1024; });
  const pending = expect(transfer.send()).rejects.toThrow("closed");
  await vi.waitFor(() => expect(transfer.messages).toHaveLength(1));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(transfer.messages).toHaveLength(1);
  transfer.connection.close();
  await pending;
});
