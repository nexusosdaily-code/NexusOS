import {
  createCollectionPackageLock, verifyCollectionPackageLock,
  getLockedCollectionPackageSources, executeLockedCollectionPackageProgram,
} from "../../../shared/wls-package-lock";
import { runLockedCollectionTestSuite } from "../../../shared/wls-test-runner";
import { COLLECTION_V0_1_PROGRAM_IDS as COLLECTION_PROGRAM_IDS, MAP_PROGRAM_IDS } from "../../../shared/wls-library-catalogue";
import { CollectionVMError } from "../../../shared/wls-collection-vm";
import { probeServiceWorker } from "./service-workers";

// Only the fixture build inserts calls to these observers. No application or
// portable module exports are changed, and the real VM/digest still run.
const probe = {
  loads: [] as string[], executions: [] as string[], changed: false,
  load(id: string) {
    this.loads.push(id);
    return this.changed ? 'WLS-COLLECTION/1\nCONST ["result",999]\nRETURN ["result"]' : undefined;
  },
};
Object.assign(globalThis, { __lockedProbe: probe });
function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
function equal(actual: unknown, expected: unknown, message: string) {
  check(JSON.stringify(actual) === JSON.stringify(expected), message);
}
function reset() { probe.loads = []; probe.executions = []; probe.changed = false; }
async function rejects(action: () => unknown, message: string) {
  try { await action(); } catch (error) {
    check(error instanceof CollectionVMError, "Failure must be a typed collection error");
    check(error.message.includes(message), `Expected ${message}; got ${error.message}`);
    return;
  }
  throw Error(`Expected rejection: ${message}`);
}
const manifest = JSON.stringify({
  profile: "WLS-PACKAGE/1", name: "browser.fixture", version: "1.0.0",
  executionProfile: "WLS-COLLECTION/1", dependencies: { "wls.collections": "0.1.0" },
  programs: COLLECTION_PROGRAM_IDS,
}, null, 2) + "\n";
const example = (name: string, extra = {}) => ({
  name, program: "recipient.count", inputs: { items: ["Ψ", "🙂"] }, expect: { value: 2 }, ...extra,
});
const suite = (cases: unknown[]) => JSON.stringify({ profile: "WLS-TEST/1", cases });

async function run() {
  check(isSecureContext && globalThis.crypto?.subtle, "Native Web Crypto requires a secure context");
  // Uses the actual runner's context, CSP and interception, not copied policy.
  const serviceWorker = await probeServiceWorker("block");
  document.querySelector("#status")!.textContent = `Native service worker: ${serviceWorker.outcome}`;
  const checks: string[] = [];
  const locked = await createCollectionPackageLock(manifest);
  const lockText = JSON.stringify(locked);
  equal((await verifyCollectionPackageLock(manifest, lockText)).verified, true, "Lock verification");
  checks.push(`native Web Crypto lock creation and verification; service worker ${serviceWorker.outcome} (zero registrations/controller)`);

  const mapManifest = JSON.stringify({
    profile: "WLS-PACKAGE/1", name: "browser.maps", version: "1.0.0",
    executionProfile: "WLS-MAP/1", dependencies: { "wls.collections": "0.3.0" },
    programs: MAP_PROGRAM_IDS,
  });
  const mapLocked = await createCollectionPackageLock(mapManifest);
  const mapLock = JSON.stringify(mapLocked);
  equal((await verifyCollectionPackageLock(mapManifest, mapLock)).verified, true, "Map lock verification");
  const mapInput = { entries: [["__proto__", "Ψ🙂"], ["é", "one"], ["e\u0301", "two"]] };
  const mapCases = [
    { name: "empty", program: "map.empty", inputs: {}, expect: { value: { entries: [] } } },
    { name: "copy", program: "map.copy", inputs: { map: mapInput }, expect: { value: mapInput } },
    { name: "size", program: "map.size", inputs: { map: mapInput }, expect: { value: 3 } },
    { name: "has", program: "map.has", inputs: { map: mapInput, key: "missing" }, expect: { value: false } },
    { name: "get", program: "map.get", inputs: { map: mapInput, key: "__proto__" }, expect: { value: "Ψ🙂" } },
    { name: "set", program: "map.set", inputs: { map: mapInput, key: "é", value: "new" },
      expect: { value: { entries: [["__proto__", "Ψ🙂"], ["é", "new"], ["e\u0301", "two"]] } } },
    { name: "delete", program: "map.delete", inputs: { map: mapInput, key: "é" },
      expect: { value: { entries: [["__proto__", "Ψ🙂"], ["e\u0301", "two"]] } } },
    { name: "keyAt", program: "map.keyAt", inputs: { map: mapInput, index: 2 }, expect: { value: "e\u0301" } },
    { name: "missing", program: "map.get", inputs: { map: mapInput, key: "missing" }, expect: { error: true } },
    { name: "duplicates", program: "map.copy", inputs: { map: { entries: [["a", "1"], ["a", "2"]] } }, expect: { error: true } },
    { name: "exhaustion", program: "map.set", inputs: {
      map: { entries: Array.from({ length: 20 }, (_, i) => [String(i), "v"]) }, key: "extra", value: "v",
    }, expect: { error: true } },
  ];
  equal((await runLockedCollectionTestSuite(suite(mapCases), mapManifest, mapLock)).passed,
    mapCases.length, "All map catalogue programs execute in the browser");
  const copied = (await executeLockedCollectionPackageProgram(mapManifest, mapLock, "map.copy", { map: mapInput })).value;
  check(typeof copied === "object" && !Array.isArray(copied) && "entries" in copied, "Map result shape");
  check(Object.isFrozen(copied) && Object.isFrozen(copied.entries) &&
    copied.entries.every(Object.isFrozen), "Map result deeply frozen");
  mapInput.entries[0][1] = "changed";
  equal(copied.entries[0][1], "Ψ🙂", "Map result snapshots browser inputs");
  mapInput.entries[0][1] = "Ψ🙂";
  checks.push("map release: all eight programs, Unicode/prototype keys, missing/duplicate errors, bounds and immutability");

  const result = await runLockedCollectionTestSuite(suite([
    example("unicode count"),
    example("ordered unicode list", {
      program: "string.concat", inputs: { left: ["Ψ", "🙂"], right: ["e\u0301"] },
      expect: { value: ["Ψ", "🙂", "e\u0301"] },
    }),
    example("runtime error", { inputs: {}, expect: { error: true } }),
    example("mismatch", { expect: { value: 7 } }),
    example("missing error", { expect: { error: true } }),
    example("unexpected error", { inputs: {} }),
  ]), manifest, lockText);
  equal(result, {
    profile: "WLS-TEST/1", total: 6, passed: 3, failed: 3,
    results: [
      ["unicode count", "recipient.count", true, "matched-value"],
      ["ordered unicode list", "string.concat", true, "matched-value"],
      ["runtime error", "recipient.count", true, "matched-error"],
      ["mismatch", "recipient.count", false, "value-mismatch"],
      ["missing error", "recipient.count", false, "missing-error"],
      ["unexpected error", "recipient.count", false, "unexpected-error"],
    ].map(([name, program, passed, reason]) => ({ name, program, passed, reason })),
    integrity: "verified",
  }, "Exact sanitized browser report");
  checks.push("all result reasons, Unicode inputs and sanitized report");

  for (const later of [
    example("bad expectation", { expect: { value: 2, error: true } }),
    example("first"),
  ]) {
    reset();
    await rejects(() => runLockedCollectionTestSuite(
      suite([example("first"), later]), manifest, lockText,
    ), later.name === "first" ? "duplicate test name" : "exactly one valid");
    equal(probe.loads, [], "All JSON cases validated before any source lookup");
    equal(probe.executions, [], "Later malformed case prevents earlier execution");
  }
  const restricted = JSON.stringify({ ...JSON.parse(manifest), programs: ["recipient.count"] });
  const restrictedLock = JSON.stringify(await createCollectionPackageLock(restricted));
  reset();
  await rejects(() => runLockedCollectionTestSuite(suite([
    example("first"), example("undeclared", { program: "recipient.at", expect: { error: true } }),
  ]), restricted, restrictedLock), "not declared by this locked package");
  equal(probe.executions, [], "All program bindings planned before execution, even expected-error cases");
  checks.push("all-case schema and package-membership planning before execution");

  reset();
  const tampered = { ...locked, programs: locked.programs.map(entry =>
    entry.id === "recipient.at" ? { ...entry, sha256: "0".repeat(64) } : entry) };
  await rejects(() => runLockedCollectionTestSuite(
    suite([example("untouched program", { expect: { error: true } })]), manifest, JSON.stringify(tampered),
  ), "integrity mismatch");
  equal(probe.executions, [], "Even an unused declared program must verify before execution");
  await rejects(() => verifyCollectionPackageLock(manifest + "\n", lockText), "integrity mismatch");
  checks.push("full-package integrity and exact manifest-byte enforcement");

  const subtle = crypto.subtle;
  const descriptor = Object.getOwnPropertyDescriptor(subtle, "digest");
  const nativeDigest = subtle.digest.bind(subtle);
  const hashed: string[] = [];
  Object.defineProperty(subtle, "digest", { configurable: true, value: async (
    algorithm: AlgorithmIdentifier, data: BufferSource,
  ) => {
    equal(algorithm, "SHA-256", "Real SHA-256 algorithm");
    hashed.push(new TextDecoder().decode(data));
    const digest = await nativeDigest(algorithm, data);
    // Change the loader across a genuine native digest await, after snapshot.
    probe.changed = true;
    return digest;
  } });
  try {
    reset();
    const repeated = await runLockedCollectionTestSuite(suite([
      example("first"), example("second"), example("third"),
    ]), manifest, lockText);
    equal(repeated.passed, 3, "Every case executes the original verified source, not replacement 999");
    check(probe.changed, "Loader changed while hashing");
    equal(hashed.length, COLLECTION_PROGRAM_IDS.length + 1, "One hash per program plus manifest, not per case");
    equal(hashed.at(-1), manifest, "Exact manifest hash input");
    for (const id of COLLECTION_PROGRAM_IDS) {
      equal(probe.loads.filter(value => value === id).length, 2,
        "Only manifest compilation and snapshot lookup; no post-verification reload");
    }
    equal(probe.executions.length, 3, "Execution observer must see real cases");
    check(probe.executions.every(source => hashed.includes(source)), "Executed sources were hashed");
    equal(probe.executions[0], probe.executions[1], "Repeated cases reuse exact verified source");

    reset(); hashed.length = 0;
    const sources = await getLockedCollectionPackageSources(manifest, lockText);
    check(Object.isFrozen(sources) && sources.every(Object.isFrozen), "Verified snapshot is immutable");
    equal(sources.map(entry => entry.source), hashed.slice(0, -1), "Returned snapshot is exactly what was hashed");
    reset(); hashed.length = 0;
    equal((await executeLockedCollectionPackageProgram(
      manifest, lockText, "recipient.count", { items: ["a", "b"] },
    )).value, 2, "Single-program helper also uses verified snapshot");

    reset(); hashed.length = 0;
    equal((await runLockedCollectionTestSuite(suite(mapCases), mapManifest, mapLock)).passed,
      mapCases.length, "Map cases execute captured map sources after loader changes during digest");
    equal(hashed.length, MAP_PROGRAM_IDS.length + 1, "Map package hashed once");
    equal(probe.executions.length, mapCases.length, "Observer sees actual map execution");
    check(probe.executions.every(source => source.startsWith("WLS-MAP/1") && hashed.includes(source)),
      "Every map source executed was hashed");
  } finally {
    if (descriptor) Object.defineProperty(subtle, "digest", descriptor);
    else Reflect.deleteProperty(subtle, "digest");
    reset();
  }
  checks.push("one immutable verified snapshot across native hashing awaits and repeated cases");

  const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    for (const missing of [undefined, {}]) {
      Object.defineProperty(globalThis, "crypto", { configurable: true, value: missing });
      reset();
      for (const action of [
        () => createCollectionPackageLock(manifest),
        () => verifyCollectionPackageLock(manifest, lockText),
        () => getLockedCollectionPackageSources(manifest, lockText),
        () => executeLockedCollectionPackageProgram(manifest, lockText, "recipient.count", { items: [] }),
        () => runLockedCollectionTestSuite(suite([example("no crypto", { expect: { error: true } })]), manifest, lockText),
      ]) await rejects(action, "SHA-256 is unavailable; package integrity cannot be checked.");
      equal(probe.executions, [], "No crypto must not run cases or satisfy expected runtime errors");
    }
  } finally {
    if (cryptoDescriptor) Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
    else Reflect.deleteProperty(globalThis, "crypto");
  }
  equal((await runLockedCollectionTestSuite(suite([example("recovery")]), manifest, lockText)).passed,
    1, "Restoring native crypto recovers");
  checks.push("explicit fail-closed errors for missing crypto/subtle, then native recovery");
  return { manifest, locked, mapManifest, mapLocked, checks };
}
Object.assign(globalThis, { lockedFixture: { run } });
document.querySelector("#status")!.textContent = "Ready for native browser checks.";
