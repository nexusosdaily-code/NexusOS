import { createHash } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { expect, it } from "vitest";
import { VaultByteStream } from "./wave-vault-streams";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function verify(parts: Buffer[], size: number, expected: string) {
  const output: Buffer[] = [], meter = new VaultByteStream(size, expected);
  await pipeline(Readable.from(parts), meter, new Writable({
    highWaterMark: 1024,
    write(chunk, _encoding, done) { output.push(Buffer.from(chunk)); setImmediate(done); },
  }));
  return { bytes: Buffer.concat(output), hash: meter.digest };
}
it.each([0, 1, 65535, 65536, 65537, 200000])("preserves exact verified bytes with backpressure for %i bytes", async size => {
  const input = Buffer.alloc(size, 0x5a);
  const parts: Buffer[] = [];
  for (let offset = 0; offset < size; offset += 17001) parts.push(input.subarray(offset, offset + 17001));
  const result = await verify(parts, size, digest(input));
  expect(result.bytes).toEqual(input);
  expect(result.hash).toBe(digest(input));
});
it("rejects corruption, truncation, oversize and never releases the retained bad tail", async () => {
  const input = Buffer.from("synthetic");
  await expect(verify([input], input.length, "0".repeat(64))).rejects.toThrow("integrity");
  await expect(verify([input], input.length + 1, digest(input))).rejects.toThrow("Incomplete");
  await expect(verify([input], input.length - 1, digest(input))).rejects.toThrow("exceeds");
  const meter = new VaultByteStream(input.length, "0".repeat(64)), output: Buffer[] = [];
  meter.on("data", chunk => output.push(chunk));
  await expect(pipeline(Readable.from([input]), meter)).rejects.toThrow("integrity");
  expect(output).toEqual([]);
});
it("retains an owned tail copy when the caller reuses its input buffer", async () => {
  const input = Buffer.from("synthetic"), expected = digest(input), meter = new VaultByteStream(input.length, expected);
  const output: Buffer[] = [];
  meter.on("data", chunk => output.push(Buffer.from(chunk)));
  const done = new Promise<void>((resolve, reject) => { meter.on("end", resolve); meter.on("error", reject); });
  meter.write(input);
  input.fill(0);
  meter.end();
  await done;
  expect(Buffer.concat(output).toString()).toBe("synthetic");
});
