import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createStreamingBinaryExecution as create, compileStreamingBinary as compile,
  STREAM_BINARY_LIMITS as limits } from "@shared/wls-binary-stream-vm";
import { BoundedSha256 } from "@shared/wls-binary-hash-host";
import { hashBinaryWavelength, BINARY_HASH_SOURCE } from "@shared/wls-binary-hashing";
import { compileLibraryProgram } from "@shared/wls-library-compiler";

const source = readFileSync("examples/wls-binary/hash-stream.wls", "utf8");
const two = `WLS-BINARY-STREAM/1
SHA256_STREAM ["first","a"]
SHA256_STREAM ["second","b"]
RETURN ["first"]`;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
describe("separate streaming WLS execution contract", () => {
  async function checkStreamingSize(size: number) {
      const job = create(source, { input: size });
      const expected = createHash("sha256");
      const update = vi.spyOn(BoundedSha256.prototype, "update");
      try {
        for (let offset = 0; offset < size; offset += 65536) {
          const chunk = new Uint8Array(Math.min(65536, size - offset));
          for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i) % 251;
          expected.update(chunk);
          const pending = job.write("input", chunk);
          expect(job.status.ownedBytes).toBe(chunk.length);
          expect(job.status.hashedBytes).toBe(offset);
          chunk.fill(17);
          await pending;
          expect(job.status.ownedBytes).toBe(0);
          expect(job.status.hashedBytes).toBe(offset + chunk.length);
          expect(job.status.chunks).toBe(Math.floor(offset / 65536) + 1);
          expect(update.mock.calls.at(-1)![0].every(v => v === 0)).toBe(true); // actual owned chunk erased
          expect(chunk.every(v => v === 17)).toBe(true);
          update.mockClear(); // Test instrumentation must not retain a chunk list either.
        }
        job.end("input");
        expect(job.finish()).toMatchObject({ value: expected.digest("hex"), hashedBytes: size, declaredBytes: size,
          trace: [{ op: "SHA256_STREAM" }, { op: "RETURN" }] });
        expect(job.status).toMatchObject({ state: "completed", ownedBytes: 0, activeHash: false,
          hashedBytes: size, chunks: Math.ceil(size / 65536), peakOwnedBytes: Math.min(size, 65536) });
      } finally { job.cancel(); update.mockRestore(); }
  }
  it.each([0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 8388673])(
    "executes compiled source for %i bytes with bounded snapshots", checkStreamingSize);
  // Slow lane only: do not increase default unit-test deadlines or input sizes.
  it.skipIf(process.env.WNSP_BINARY_STREAM_MAX_TEST !== "1")(
    "consumes the full 256 MiB maximum with 64 KiB logical ownership, not a heap measurement", async () => {
      expect(limits.totalBytes).toBe(256 * 1024 * 1024);
      await checkStreamingSize(256 * 1024 * 1024);
    }, 120_000);
  it.skipIf(process.env.WNSP_BINARY_STREAM_MAX_TEST !== "1")(
    "consumes two source-ordered inputs totalling 256 MiB and independently checks both returned digests", async () => {
      const sizes = [96 * 1024 * 1024 + 1, 160 * 1024 * 1024 - 1];
      const total = 256 * 1024 * 1024;
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(total);
      expect(limits.totalBytes).toBe(total);
      // RETURN exposes one digest: execute the complete source for each return
      // register rather than adding a test-only digest API to the interpreter.
      for (const returned of [0, 1]) {
        const job = create(two.replace('RETURN ["first"]', `RETURN ["${returned ? "second" : "first"}"]`),
          { a: sizes[0], b: sizes[1] });
        const expected: string[] = [];
        let acknowledged = 0, chunks = 0;
        const update = vi.spyOn(BoundedSha256.prototype, "update");
        try {
          for (const [input, name] of ["a", "b"].entries()) {
            const hash = createHash("sha256");
            for (let offset = 0; offset < sizes[input]; offset += 65536) {
              const backing = new Uint8Array(Math.min(65536, sizes[input] - offset) + 7);
              const chunk = backing.subarray(3, backing.length - 4);
              for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i + input * 37) % 251;
              hash.update(chunk);
              const pending = job.write(name, chunk);
              chunks++;
              expect(job.status).toMatchObject({ ownedBytes: chunk.length, hashedBytes: acknowledged, chunks });
              chunk.fill(17);
              await pending;
              acknowledged += chunk.length;
              expect(job.status).toMatchObject({ ownedBytes: 0, hashedBytes: acknowledged, chunks,
                peakOwnedBytes: 65536, activeHash: true });
              expect(update.mock.calls.at(-1)![0].every(v => v === 0)).toBe(true);
              expect(chunk.every(v => v === 17)).toBe(true);
              update.mockClear();
            }
            job.end(name);
            expected.push(hash.digest("hex"));
            expect(job.status).toMatchObject({ state: "open", activeHash: false, ownedBytes: 0,
              hashedBytes: sizes.slice(0, input + 1).reduce((sum, size) => sum + size, 0), chunks });
          }
          expect(expected[0]).not.toBe(expected[1]);
          expect(chunks).toBe(4097);
          expect(job.finish()).toEqual({ value: expected[returned], hashedBytes: total, declaredBytes: total,
            trace: [{ op: "SHA256_STREAM", line: 2 }, { op: "SHA256_STREAM", line: 3 }, { op: "RETURN", line: 4 }] });
          expect(job.status).toEqual({ state: "completed", activeHash: false, ownedBytes: 0,
            hashedBytes: total, chunks: 4097, peakOwnedBytes: 65536 });
          expect(() => job.finish()).toThrow(/closed/);
        } finally { job.cancel(); update.mockRestore(); }
      }
    }, 120_000);
  it("checks the published million-a vector without a million-byte value", async () => {
    const job = create(source, { input: 1000000 });
    for (let offset = 0; offset < 1000000; offset += 65536) {
      await job.write("input", new Uint8Array(Math.min(65536, 1000000 - offset)).fill(97));
    }
    job.end("input");
    expect(job.finish().value).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });
  it("requires all source streams exactly once in source order and budgets their sum", async () => {
    const job = create(two, { a: 3, b: 0 });
    await job.write("a", new TextEncoder().encode("abc"));
    job.end("a"); job.end("b");
    expect(job.finish()).toMatchObject({ value: digest(new TextEncoder().encode("abc")), hashedBytes: 3 });
    expect(() => create(two, { a: limits.totalBytes, b: 1 })).toThrow(/cumulative/);
    const boundary = create(two, { a: limits.totalBytes, b: 0 });
    boundary.cancel();
    const wrong = create(two, { a: 0, b: 0 });
    expect(() => wrong.end("b")).toThrow(/order/);
    expect(wrong.status.state).toBe("failed");
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, "3", null])("rejects invalid declared count %s before hashing", size => {
    expect(() => create(source, { input: size as number })).toThrow();
  });
  it("rejects missing/extra/symbol/accessor declarations without invoking getters", () => {
    let calls = 0;
    for (const declaration of [{}, { input: 0, extra: 0 }, { input: 0, [Symbol()]: 0 },
      Object.defineProperty({}, "input", { get() { calls++; return 0; } })]) {
      expect(() => create(source, declaration)).toThrow();
    }
    expect(calls).toBe(0);
  });
  it.each([
    'SHA256_STREAM ["d","input"]\nSHA256_STREAM ["e","input"]\nRETURN ["d"]',
    'SHA256_STREAM ["d","a"]\nSHA256_STREAM ["d","b"]\nRETURN ["d"]',
    'SHA256_STREAM ["a","a"]\nRETURN ["a"]',
    'RETURN ["missing"]', 'SHA256 ["d","input"]\nRETURN ["d"]',
    'SHA256_STREAM ["d","input",1]\nRETURN ["d"]',
    'SHA256_STREAM ["d","input"]\nRETURN ["d"]\nRETURN ["d"]',
  ])("rejects incompatible or ambiguous source %s", body => {
    expect(() => compile(`WLS-BINARY-STREAM/1\n${body}`)).toThrow();
  });
  it("enforces source, stream and profile bounds", () => {
    expect(() => compile(source + " ".repeat(limits.sourceLength))).toThrow(/size/);
    const body = Array.from({ length: 33 }, (_, i) => `SHA256_STREAM ["d${i}","s${i}"]`).join("\n");
    expect(() => compile(`WLS-BINARY-STREAM/1\n${body}\nRETURN ["d0"]`)).toThrow(/register/);
    expect(() => compile(source.replace("STREAM/1", "STREAM/2"))).toThrow(/profile/);
    expect(() => compileLibraryProgram(source)).toThrow(); // Standalone, no package distribution graph changes.
    expect(hashBinaryWavelength(new TextEncoder().encode("abc")).trace).toEqual(["SHA256", "RETURN"]);
    expect(() => hashBinaryWavelength(new Uint8Array(1048577))).toThrow();
    expect(() => compile(BINARY_HASH_SOURCE)).toThrow();
  });
  it.each([new Uint8Array(), new Uint8Array(65537), [1], "a", new Uint16Array(1),
    new Uint8Array(new SharedArrayBuffer(1))])("makes bad chunks terminal", async input => {
    const job = create(source, { input: 1 });
    await expect(job.write("input", input)).rejects.toThrow();
    expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
    expect(() => job.finish()).toThrow();
    await expect(job.write("input", new Uint8Array(1))).rejects.toThrow();
  });
  it("uses intrinsic view metadata and rejects detached input", async () => {
    const bytes = new Uint8Array([11, 97, 98, 99, 12]).subarray(1, 4);
    Object.defineProperty(bytes, "byteLength", { get() { throw Error("shadowed"); } });
    const job = create(source, { input: 3 });
    await job.write("input", bytes); job.end("input");
    expect(job.finish().value).toBe(digest(new TextEncoder().encode("abc")));
    const detached = new Uint8Array(1);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    await expect(create(source, { input: 1 }).write("input", detached)).rejects.toThrow();
  });
  it("makes underflow, overflow, repeated EOF and premature finish terminal", async () => {
    const short = create(source, { input: 2 });
    await short.write("input", new Uint8Array(1));
    expect(() => short.end("input")).toThrow(/Incomplete/);
    expect(short.status.activeHash).toBe(false);
    const long = create(source, { input: 1 });
    await expect(long.write("input", new Uint8Array(2))).rejects.toThrow();
    const repeat = create(source, { input: 0 }); repeat.end("input");
    expect(() => repeat.end("input")).toThrow();
    const early = create(source, { input: 0 });
    expect(() => early.finish()).toThrow(/Unfinished/);
  });
  it("cleans pending ownership and hash state on abort, including idle and pre-aborted sessions", async () => {
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    const update = vi.spyOn(BoundedSha256.prototype, "update");
    try {
      const controller = new AbortController();
      const job = create(source, { input: 131072 }, { signal: controller.signal });
      await job.write("input", new Uint8Array(65536));
      setTimeout(() => controller.abort(), 0); // Must run during the ordinary task yield.
      await expect(job.write("input", new Uint8Array(65536))).rejects.toMatchObject({ name: "AbortError" });
      expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false, hashedBytes: 65536 });
      expect(destroy).toHaveBeenCalled();
      const idleController = new AbortController();
      const idle = create(source, { input: 2 }, { signal: idleController.signal });
      await idle.write("input", new Uint8Array(1)); idleController.abort();
      expect(idle.status.activeHash).toBe(false);
      const pre = create(source, { input: 0 }, { signal: AbortSignal.abort() });
      expect(() => pre.end("input")).toThrow();
      expect(update.mock.calls.every(([chunk]) => chunk.every(v => v === 0))).toBe(true);
    } finally { destroy.mockRestore(); update.mockRestore(); }
  });
  it("fails overlapping writes and releases the already-admitted snapshot", async () => {
    const job = create(source, { input: 2 });
    const pending = job.write("input", new Uint8Array([42]));
    const settled = expect(pending).rejects.toThrow(/Overlapping/);
    await expect(job.write("input", new Uint8Array(1))).rejects.toThrow(/Overlapping/);
    await settled;
    expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
  });
  it.each([
    ["pending", false], ["pending", true], ["idle", false], ["idle", true],
  ] as const)("isolates a %s abort (survivor created first: %s)", async (phase, survivorFirst) => {
    const controller = new AbortController();
    // Disjoint views of one caller buffer also catch accidental caller-buffer erasure.
    const text = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    const backing = new TextEncoder().encode("abc" + text);
    const original = backing.slice();
    const victimBytes = backing.subarray(0, 3), survivorBytes = backing.subarray(3);
    const admitVictim = () => create(source, { input: 3 }, { signal: controller.signal });
    const admitSurvivor = () => create(source, { input: survivorBytes.length });
    const first = survivorFirst ? admitSurvivor() : admitVictim();
    const second = survivorFirst ? admitVictim() : admitSurvivor();
    const victim = survivorFirst ? second : first, survivor = survivorFirst ? first : second;
    const update = vi.spyOn(BoundedSha256.prototype, "update");
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    try {
      await victim.write("input", victimBytes.subarray(0, 1));
      const victimHash = update.mock.instances[0];
      const victimSnapshot = update.mock.calls[0][0];
      await survivor.write("input", survivorBytes.subarray(0, 13));
      const survivorHash = update.mock.instances[1];
      expect(victimHash).not.toBe(survivorHash);
      expect(destroy.mock.instances).toEqual([]);
      const beforeVictim = victim.status;
      let afterAbort: { victim: typeof victim.status; survivor: typeof survivor.status } | undefined;
      // Registered before either write's task: abort occurs while both snapshots
      // are owned (or while victim is idle and survivor's write is pending).
      setTimeout(() => {
        controller.abort();
        afterAbort = { victim: victim.status, survivor: survivor.status };
      }, 0);
      const victimPending = phase === "pending"
        ? victim.write("input", victimBytes.subarray(1, 2)) : undefined;
      const rejection = victimPending?.then(() => { throw Error("Expected aborted write"); }, error => error);
      const survivorPending = survivor.write("input", survivorBytes.subarray(13, 30));
      const survivorBeforeAbort = survivor.status;
      expect(survivorBeforeAbort).toMatchObject({ state: "open", activeHash: true, ownedBytes: 17, chunks: 2 });
      expect(victim.status.ownedBytes).toBe(phase === "pending" ? 1 : 0);
      const [reason] = await Promise.all([rejection, survivorPending]);
      if (phase === "pending") expect(reason).toBe(controller.signal.reason);
      expect(afterAbort!.survivor).toEqual(survivorBeforeAbort);
      expect(afterAbort!.victim).toEqual({ ...beforeVictim, state: "failed",
        activeHash: false, chunks: phase === "pending" ? 2 : 1 });
      expect(destroy.mock.instances).toEqual([victimHash]);
      expect(victimSnapshot).toEqual(new Uint8Array(1));
      expect(survivor.status).toMatchObject({ state: "open", activeHash: true,
        ownedBytes: 0, hashedBytes: 30, chunks: 2 });
      const terminalVictim = victim.status;
      await expect(victim.write("input", victimBytes.subarray(2))).rejects.toBe(controller.signal.reason);
      expect(() => victim.end("input")).toThrow(controller.signal.reason);
      expect(() => victim.finish()).toThrow(controller.signal.reason);
      await survivor.write("input", survivorBytes.subarray(30));
      survivor.end("input");
      expect(survivor.finish()).toMatchObject({ value: digest(survivorBytes), hashedBytes: 56, declaredBytes: 56,
        trace: [{ op: "SHA256_STREAM" }, { op: "RETURN" }] });
      expect(survivor.status).toEqual({ state: "completed", hashedBytes: 56, chunks: 3,
        ownedBytes: 0, peakOwnedBytes: 26, activeHash: false });
      expect(destroy.mock.instances.filter(hash => hash === survivorHash)).toHaveLength(1);
      expect(victim.status).toEqual(terminalVictim);
      expect(update.mock.calls.every(([chunk]) => chunk.every(byte => byte === 0))).toBe(true);
      expect(backing).toEqual(original);
      const completedSurvivor = survivor.status;
      const recovery = create(source, { input: 3 });
      await recovery.write("input", victimBytes.subarray(0, 1));
      victim.cancel(); survivor.cancel(); // Late cleanup cannot touch a newly active job.
      await recovery.write("input", victimBytes.subarray(1));
      recovery.end("input");
      expect(recovery.finish()).toMatchObject({ value: digest(victimBytes), hashedBytes: 3, declaredBytes: 3 });
      expect(recovery.status).toEqual({ state: "completed", hashedBytes: 3, chunks: 2,
        ownedBytes: 0, peakOwnedBytes: 2, activeHash: false });
      expect(victim.status).toEqual(terminalVictim);
      expect(survivor.status).toEqual(completedSurvivor);
      expect(backing).toEqual(original);
    } finally { victim.cancel(); survivor.cancel(); update.mockRestore(); destroy.mockRestore(); }
  });
  it("cleans actual snapshot and destroys hash on host faults, then recovers", async () => {
    const update = vi.spyOn(BoundedSha256.prototype, "update").mockImplementation(() => { throw Error("host fault"); });
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    try {
      const job = create(source, { input: 3 });
      const caller = new Uint8Array([1, 2, 3]);
      await expect(job.write("input", caller)).rejects.toThrow("host fault");
      expect(update.mock.calls[0][0]).toEqual(new Uint8Array(3));
      expect(caller).toEqual(new Uint8Array([1, 2, 3]));
      expect(destroy).toHaveBeenCalled();
      expect(job.status.activeHash).toBe(false);
    } finally { update.mockRestore(); destroy.mockRestore(); }
    const recovery = create(source, { input: 0 });
    recovery.end("input");
    expect(recovery.finish().value).toBe(digest(new Uint8Array()));
    expect(() => recovery.finish()).toThrow(/closed/);
  });
  it("explicit cancellation releases abandoned jobs and rejects pending writes", async () => {
    const job = create(source, { input: 1 });
    const pending = job.write("input", new Uint8Array(1));
    job.cancel();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
  });
  it("bounds cumulative chunk scheduling independently of byte work", async () => {
    vi.useFakeTimers();
    const job = create(source, { input: limits.chunks + 1 });
    try {
      for (let i = 0; i < limits.chunks; i++) {
        const pending = job.write("input", new Uint8Array(1));
        await vi.runAllTimersAsync();
        await pending;
      }
      expect(job.status.chunks).toBe(limits.chunks);
      await expect(job.write("input", new Uint8Array(1))).rejects.toThrow(/chunk work/);
      expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
    } finally { job.cancel(); vi.useRealTimers(); }
  }, 30000);
  it("destroys state and publishes no result if host finalization fails", () => {
    const finish = vi.spyOn(BoundedSha256.prototype, "finish").mockImplementation(() => { throw Error("digest fault"); });
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    try {
      const job = create(source, { input: 0 });
      expect(() => job.end("input")).toThrow("digest fault");
      expect(destroy).toHaveBeenCalled();
      expect(job.status).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
      expect(() => job.finish()).toThrow("digest fault");
    } finally { finish.mockRestore(); destroy.mockRestore(); }
  });
});
