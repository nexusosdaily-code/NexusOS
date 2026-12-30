import { createStreamingBinaryExecution, compileStreamingBinary, STREAM_BINARY_LIMITS } from "../../shared/wls-binary-stream-vm";
import { BoundedSha256 } from "../../shared/wls-binary-hash-host";

// Explicitly supplied by the isolated runner's bundle; never enabled by default.
declare const WLS_BINARY_STREAM_MAX_TEST: boolean;
const source = 'WLS-BINARY-STREAM/1\nSHA256_STREAM ["digest","input"]\nRETURN ["digest"]';
function assert(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function rejected(action: () => unknown) {
  try { await action(); } catch { return; }
  throw Error("Expected rejection");
}
async function checkMaximumMultiInput() {
  const sizes = [96 * 1024 * 1024 + 1, 160 * 1024 * 1024 - 1];
  const total = 256 * 1024 * 1024;
  assert(sizes[0] + sizes[1] === total && STREAM_BINARY_LIMITS.totalBytes === total, "Exact cumulative allowance");
  const runs = [];
  // The public result exposes one register. Consume both streams on each run,
  // selecting each RETURN in turn so the runner can independently check both.
  for (const returned of [0, 1]) {
    const source = `WLS-BINARY-STREAM/1
SHA256_STREAM ["first","a"]
SHA256_STREAM ["second","b"]
RETURN ["${returned ? "second" : "first"}"]`;
    const job = createStreamingBinaryExecution(source, { a: sizes[0], b: sizes[1] });
    let acknowledged = 0, chunks = 0;
    const boundaries = [];
    try {
      for (const [input, name] of ["a", "b"].entries()) {
        for (let offset = 0; offset < sizes[input]; offset += 65536) {
          const backing = new Uint8Array(Math.min(65536, sizes[input] - offset) + 7);
          const chunk = backing.subarray(3, backing.length - 4);
          for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i + input * 37) % 251;
          const pending = job.write(name, chunk);
          chunks++;
          assert(job.status.ownedBytes === chunk.length && job.status.hashedBytes === acknowledged &&
            job.status.chunks === chunks, "Multi-input admission accounting");
          assert(job.status.peakOwnedBytes === 65536, "Bounded logical ownership, not total heap");
          chunk.fill(17);
          await pending;
          acknowledged += chunk.length;
          assert(job.status.ownedBytes === 0 && job.status.hashedBytes === acknowledged &&
            job.status.chunks === chunks && job.status.activeHash, "Multi-input acknowledgement accounting");
          assert(chunk.every(v => v === 17), "Caller chunk is not erased");
        }
        job.end(name);
        assert(job.status.state === "open" && !job.status.activeHash && job.status.ownedBytes === 0,
          "Input boundary cleanup");
        assert(job.status.hashedBytes === sizes.slice(0, input + 1).reduce((sum, size) => sum + size, 0),
          "Cumulative bytes do not reset at input boundary");
        boundaries.push({ input: name, ...job.status });
      }
      const result = job.finish();
      assert(result.hashedBytes === total && result.declaredBytes === total && chunks === 4097, "Full multi-input accounting");
      assert(JSON.stringify(result.trace) === JSON.stringify([
        { op: "SHA256_STREAM", line: 2 }, { op: "SHA256_STREAM", line: 3 }, { op: "RETURN", line: 4 },
      ]), "Exact source-ordered multi-input trace");
      assert(job.status.state === "completed" && !job.status.activeHash && job.status.ownedBytes === 0 &&
        job.status.hashedBytes === total && job.status.chunks === 4097 && job.status.peakOwnedBytes === 65536,
        "Multi-input completion cleanup and accounting");
      await rejected(() => job.finish());
      runs.push({ sizes, returned, boundaries, ...result, ...job.status });
    } finally { job.cancel(); }
  }
  return runs;
}
// Synthetic, separately admitted executions only: no account/admission policy or live I/O.
async function isolationProbe(phase: "pending" | "idle", survivorFirst: boolean) {
  const controller = new AbortController();
  const text = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
  const backing = new TextEncoder().encode("abc" + text), original = backing.slice();
  const victimBytes = backing.subarray(0, 3), survivorBytes = backing.subarray(3);
  const admitVictim = () => createStreamingBinaryExecution(source, { input: 3 }, { signal: controller.signal });
  const admitSurvivor = () => createStreamingBinaryExecution(source, { input: 56 });
  const first = survivorFirst ? admitSurvivor() : admitVictim();
  const second = survivorFirst ? admitVictim() : admitSurvivor();
  const victim = survivorFirst ? second : first, survivor = survivorFirst ? first : second;
  const updates: { hash: BoundedSha256; bytes: Uint8Array }[] = [], destroyed: BoundedSha256[] = [];
  const update = BoundedSha256.prototype.update, destroy = BoundedSha256.prototype.destroy;
  BoundedSha256.prototype.update = function(bytes) {
    updates.push({ hash: this, bytes }); return update.call(this, bytes);
  };
  BoundedSha256.prototype.destroy = function() { destroyed.push(this); return destroy.call(this); };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  try {
    await victim.write("input", victimBytes.subarray(0, 1));
    await survivor.write("input", survivorBytes.subarray(0, 13));
    const victimHash = updates[0].hash, survivorHash = updates[1].hash;
    assert(victimHash !== survivorHash && !destroyed.length, "Distinct live hash instances");
    const beforeVictim = victim.status;
    let afterAbort: { victim: typeof victim.status; survivor: typeof survivor.status } | undefined;
    setTimeout(() => {
      controller.abort();
      afterAbort = { victim: victim.status, survivor: survivor.status };
    }, 0);
    const victimPending = phase === "pending" ? victim.write("input", victimBytes.subarray(1, 2)) : undefined;
    const rejection = victimPending?.then(() => { throw Error("Expected aborted write"); }, error => error);
    const survivorPending = survivor.write("input", survivorBytes.subarray(13, 30));
    const survivorBeforeAbort = survivor.status;
    assert(survivorBeforeAbort.ownedBytes === 17 && survivorBeforeAbort.activeHash, "Live survivor snapshot");
    assert(victim.status.ownedBytes === (phase === "pending" ? 1 : 0), "Victim cancellation phase");
    const [reason] = await Promise.all([rejection, survivorPending]);
    if (phase === "pending") assert(reason === controller.signal.reason, "Exact pending abort reason");
    assert(same(afterAbort!.survivor, survivorBeforeAbort), "Abort cannot alter another pending session");
    assert(same(afterAbort!.victim, { ...beforeVictim, state: "failed", activeHash: false,
      chunks: phase === "pending" ? 2 : 1 }), "Victim terminal counts and ownership");
    assert(destroyed.length === 1 && destroyed[0] === victimHash, "Destroy only victim hash");
    assert(survivor.status.hashedBytes === 30 && survivor.status.chunks === 2 &&
      survivor.status.activeHash && !survivor.status.ownedBytes, "Surviving acknowledgement and counts");
    const terminalVictim = victim.status;
    for (const operation of [
      () => victim.write("input", victimBytes.subarray(2)),
      () => victim.end("input"), () => victim.finish(),
    ]) {
      let error: unknown;
      try { await operation(); } catch (caught) { error = caught; }
      assert(error === controller.signal.reason, "Failed session stays terminal");
    }
    await survivor.write("input", survivorBytes.subarray(30));
    survivor.end("input");
    const result = survivor.finish();
    assert(result.value === "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1" &&
      result.hashedBytes === 56 && result.declaredBytes === 56, "Independent published survivor digest and counts");
    assert(result.trace.map(step => step.op).join(",") === "SHA256_STREAM,RETURN", "Survivor executed trace");
    assert(same(survivor.status, { state: "completed", hashedBytes: 56, chunks: 3,
      ownedBytes: 0, peakOwnedBytes: 26, activeHash: false }), "Separate survivor terminal cleanup");
    assert(destroyed.filter(hash => hash === survivorHash).length === 1, "Destroy survivor only at its EOF");
    assert(updates.every(({ bytes }) => bytes.every(byte => byte === 0)), "Actual consumed snapshots erased");
    assert(same(victim.status, terminalVictim), "Survivor completion leaves victim unchanged");
    assert(backing.every((byte, index) => byte === original[index]), "No cross-session caller erasure");
    const completedSurvivor = survivor.status;
    const recovery = createStreamingBinaryExecution(source, { input: 3 });
    await recovery.write("input", victimBytes.subarray(0, 1));
    victim.cancel(); survivor.cancel();
    await recovery.write("input", victimBytes.subarray(1));
    recovery.end("input");
    const recovered = recovery.finish();
    assert(recovered.value === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" &&
      recovered.hashedBytes === 3 && recovered.declaredBytes === 3, "Nonempty new-session recovery");
    assert(same(recovery.status, { state: "completed", hashedBytes: 3, chunks: 2,
      ownedBytes: 0, peakOwnedBytes: 2, activeHash: false }), "Recovery cleanup and exact counts");
    assert(same(victim.status, terminalVictim) && same(survivor.status, completedSurvivor),
      "Recovery and late cancellation leave terminal sessions unchanged");
    assert(backing.every((byte, index) => byte === original[index]), "Recovery preserves caller bytes");
    return { phase, survivorFirst, result, recovery: recovered, victim: terminalVictim,
      survivor: survivor.status, recovered: recovery.status };
  } finally {
    victim.cancel(); survivor.cancel();
    BoundedSha256.prototype.update = update; BoundedSha256.prototype.destroy = destroy;
  }
}
async function probe() {
  assert(compileStreamingBinary(source)[0].op === "SHA256_STREAM", "Actual source compilation");
  const vectors = [];
  const sizes = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 2097169, 8388673];
  if (WLS_BINARY_STREAM_MAX_TEST) {
    assert(STREAM_BINARY_LIMITS.totalBytes === 256 * 1024 * 1024, "Maximum remains 256 MiB");
    sizes.push(256 * 1024 * 1024);
  }
  for (const size of sizes) {
    const job = createStreamingBinaryExecution(source, { input: size });
    for (let offset = 0; offset < size; offset += 65536) {
      // Only one bounded producer buffer, with a nonzero subview offset.
      const backing = new Uint8Array(Math.min(65536, size - offset) + 7);
      const chunk = backing.subarray(3, backing.length - 4);
      for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i) % 251;
      const pending = job.write("input", chunk);
      assert(job.status.ownedBytes === chunk.length, "Bounded snapshot");
      assert(job.status.hashedBytes === offset, "No hashing before acknowledgement");
      assert(job.status.peakOwnedBytes === Math.min(size, 65536), "Bounded logical ownership, not total heap");
      chunk.fill(0); // Mutation after admission cannot change the owned snapshot.
      await pending;
      assert(job.status.ownedBytes === 0, "No retained chunks after acknowledgement");
      assert(job.status.hashedBytes === offset + chunk.length, "Exact acknowledged byte count");
      assert(job.status.chunks === Math.floor(offset / 65536) + 1, "Exact chunk count");
    }
    job.end("input");
    const result = job.finish();
    assert(result.hashedBytes === size && result.declaredBytes === size, "Exact accounting");
    assert(result.trace.map(i => i.op).join(",") === "SHA256_STREAM,RETURN", "Executed source trace");
    assert(job.status.state === "completed" && !job.status.activeHash && !job.status.ownedBytes, "Success cleanup");
    assert(job.status.hashedBytes === size && job.status.chunks === Math.ceil(size / 65536), "Final accounting");
    vectors.push({ size, digest: result.value, declaredBytes: result.declaredBytes,
      hashedBytes: result.hashedBytes, chunks: job.status.chunks, ownedBytes: job.status.ownedBytes,
      activeHash: job.status.activeHash, state: job.status.state, peakOwnedBytes: job.status.peakOwnedBytes });
  }
  for (const [bytes, expected] of [
    [new Uint8Array(), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    [new TextEncoder().encode("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ] as const) {
    const job = createStreamingBinaryExecution(source, { input: bytes.length });
    if (bytes.length) await job.write("input", bytes);
    job.end("input");
    assert(job.finish().value === expected, "Published vector");
  }
  const controller = new AbortController();
  const cancelled = createStreamingBinaryExecution(source, { input: 131072 }, { signal: controller.signal });
  await cancelled.write("input", new Uint8Array(65536));
  setTimeout(() => controller.abort(), 0);
  const pending = cancelled.write("input", new Uint8Array(65536));
  let aborted = false;
  try { await pending; } catch (error) { aborted = (error as Error).name === "AbortError"; }
  assert(aborted && cancelled.status.hashedBytes === 65536, "In-flight write must reject before hashing");
  assert(cancelled.status.state === "failed" && !cancelled.status.activeHash &&
    cancelled.status.ownedBytes === 0, "Event-loop cancellation and cleanup");
  await rejected(() => cancelled.finish());
  const pre = createStreamingBinaryExecution(source, { input: 0 }, { signal: AbortSignal.abort() });
  await rejected(() => pre.end("input"));
  const overlap = createStreamingBinaryExecution(source, { input: 2 });
  const first = overlap.write("input", new Uint8Array(1));
  const settled = first.catch(() => undefined);
  await rejected(() => overlap.write("input", new Uint8Array(1)));
  await settled;
  assert(overlap.status.state === "failed" && !overlap.status.ownedBytes, "Overlap terminal cleanup");
  for (const input of [new Uint8Array(), new Uint8Array(65537), "abc", [1], new DataView(new ArrayBuffer(1))]) {
    const job = createStreamingBinaryExecution(source, { input: 1 });
    await rejected(() => job.write("input", input));
    assert(job.status.state === "failed" && !job.status.ownedBytes, "Invalid input cleanup");
  }
  const detached = new Uint8Array(1);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const detachedJob = createStreamingBinaryExecution(source, { input: 1 });
  await rejected(() => detachedJob.write("input", detached));
  const short = createStreamingBinaryExecution(source, { input: 2 });
  await short.write("input", new Uint8Array(1));
  await rejected(() => short.end("input"));
  assert(!short.status.activeHash, "Short input cleanup");
  await rejected(() => createStreamingBinaryExecution(source, { input: STREAM_BINARY_LIMITS.totalBytes + 1 }));
  const recovery = createStreamingBinaryExecution(source, { input: 0 });
  recovery.end("input");
  assert(recovery.finish().value === vectors[0].digest, "Recovery");
  const isolation = [];
  for (const phase of ["pending", "idle"] as const) {
    for (const survivorFirst of [false, true]) isolation.push(await isolationProbe(phase, survivorFirst));
  }
  const maximumMultiInputRuns = WLS_BINARY_STREAM_MAX_TEST ? await checkMaximumMultiInput() : [];
  return { status: "PASS", profile: "WLS-BINARY-STREAM/1", maximumSizeRun: WLS_BINARY_STREAM_MAX_TEST,
    ownershipMetric: "logical VM snapshot bytes; not total browser heap",
    vectors, maximumMultiInputRuns, cancelled: true, preCancelled: true, isolation };
}
Object.assign(window, { binaryResult: probe().catch(error => ({ status: "FAIL", error: String(error) })) });
