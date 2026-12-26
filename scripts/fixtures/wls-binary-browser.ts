import { compileLibraryProgram, executeLibraryProgram, executeLibraryProgramAsync } from "../../shared/wls-execution";
import { BINARY_LIMITS } from "../../shared/wls-binary-v2-compiler";
import { compileCollection, compileMap } from "../../shared/wls-library-compiler";
import { assertLegacyExecutionSource } from "../../shared/vm-security";
import { BINARY_HASH_SOURCE, hashBinaryWavelength } from "../../shared/wls-binary-hashing";

const source = (body: string) => `WLS-BINARY/2\n${body}`;
const hash = source('SHA256 ["digest","input"]\nRETURN ["digest"]');
function assert(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
function rejects(fn: () => unknown) {
  try { fn(); } catch { return; }
  throw Error("Expected rejection");
}
async function probe() {
  const legacy = hashBinaryWavelength(new TextEncoder().encode("abc"));
  assert(legacy.value === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "Retained /1 vector");
  assert(legacy.trace.join(",") === "SHA256,RETURN" && legacy.hashedBytes === 3, "Retained /1 ABI");
  const legacySlice = executeLibraryProgram('WLS-BINARY/1\nBYTES_SLICE ["x","input",1,3]\nRETURN ["x"]',
    { input: new Uint8Array([0, 128, 255]) }).value;
  assert(legacySlice instanceof Uint8Array && [...legacySlice].join(",") === "128,255", "Retained literal slice");
  rejects(() => compileLibraryProgram('WLS-BINARY/1\nBYTES_HEX ["x","00"]\nRETURN ["x"]'));
  rejects(() => compileLibraryProgram(source('BYTES_SLICE ["x","input",1,3]\nRETURN ["x"]')));
  rejects(() => executeLibraryProgram(BINARY_HASH_SOURCE, { input: new Uint8Array(1024 * 1024) }));
  const vectors = [];
  for (const size of [0, 1, 55, 56, 63, 64, 65, 256, 65535, 65536, 65537, 1_048_576]) {
    const backing = Uint8Array.from({ length: size + 7 }, (_, i) => i % 256);
    const input = backing.subarray(3, size + 3);
    assert(compileLibraryProgram(hash).length === 2, "Must compile actual source");
    const sync = executeLibraryProgram(hash, { input });
    const asyncResult = await executeLibraryProgramAsync(hash, { input });
    assert(sync.value === asyncResult.value, "Sync and async byte semantics differ");
    vectors.push({ size, digest: sync.value });
  }
  const example = source('BYTES_HEX ["payload","00616263ff"]\nCONST ["start",1]\nCONST ["end",4]\nBYTES_SLICE ["message","payload","start","end"]\nSHA256 ["digest","message"]\nRETURN ["digest"]');
  assert(executeLibraryProgram(example, {}).value ===
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "Known vector");
  assert(executeLibraryProgram(source('BYTES_HEX ["x","00ff80"]\nBYTES_LEN ["n","x"]\nRETURN ["n"]'), {}).value === 3, "Byte length");
  const returned = executeLibraryProgram(source('BYTES_HEX ["x","00ff80"]\nRETURN ["x"]'), {}).value;
  assert(returned instanceof Uint8Array && [...returned].join(",") === "0,255,128", "Binary return");
  const original = new Uint8Array([0, 128, 255]);
  const pending = executeLibraryProgramAsync(hash, { input: original });
  original.fill(0);
  const snapshot = await pending;
  assert(snapshot.value === executeLibraryProgram(hash, { input: new Uint8Array([0, 128, 255]) }).value, "Snapshot ownership");
  const malformed = [
    'BYTES_HEX ["x","a\\n"]', 'BYTES_HEX ["x","0"]', 'BYTES_HEX ["x","zz"]',
    'CONST ["x",0.5]', 'SHA256 ["x"]', 'JUMP ["x"]', 'IMPORT ["x","url"]',
  ];
  for (const body of malformed) rejects(() => compileLibraryProgram(source(body + '\nRETURN ["x"]')));
  for (const input of ["abc", [0], new DataView(new ArrayBuffer(1)), new Uint16Array(2), NaN]) {
    rejects(() => executeLibraryProgram(hash, { input }));
  }
  let getterCalls = 0;
  rejects(() => executeLibraryProgram(hash, Object.defineProperty({}, "input", { get: () => { getterCalls++; } })));
  assert(getterCalls === 0, "Input getter executed");
  const detached = new Uint8Array(3);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  rejects(() => executeLibraryProgram(hash, { input: detached }));
  const shadowed = new Uint8Array([0, 128, 255]);
  Object.defineProperty(shadowed, "byteLength", { get() { throw Error("shadowed accessor"); } });
  assert(executeLibraryProgram(hash, { input: shadowed }).value === snapshot.value, "Intrinsic byte metadata");
  const large = new Uint8Array(BINARY_LIMITS.valueBytes);
  rejects(() => executeLibraryProgram(hash, { input: new Uint8Array(BINARY_LIMITS.valueBytes + 1) }));
  rejects(() => executeLibraryProgram(hash, { input: large, b: large, c: large }));
  rejects(() => executeLibraryProgram(source('SHA256 ["d","input"]\n'.repeat(5) + 'RETURN ["d"]'), { input: large }));
  rejects(() => executeLibraryProgram(source('BYTES_SLICE ["x","input","s","e"]\nRETURN ["x"]'), { input: large, s: -1, e: 0 }));
  rejects(() => compileLibraryProgram(hash + " ".repeat(8192)));
  rejects(() => compileLibraryProgram(source('CONST ["x",1]\n'.repeat(128) + 'RETURN ["x"]')));
  rejects(() => executeLibraryProgram(hash, Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`r${i}`, 0]))));
  for (const compile of [compileCollection, compileMap, assertLegacyExecutionSource]) {
    rejects(() => compile(hash));
  }
  for (const body of ['BYTES_HEX ["x","00"]', 'BYTES_LEN ["x","y"]', 'BYTES_SLICE ["x","y","s","e"]', 'SHA256 ["x","y"]']) {
    rejects(() => assertLegacyExecutionSource(body));
  }
  const controller = new AbortController();
  let cancelled = false;
  const running = executeLibraryProgramAsync(hash, { input: large }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  try { await running; } catch (error) { cancelled = (error as Error).name === "AbortError"; }
  assert(cancelled, "In-flight cancellation did not reject");
  let preCancelled = false;
  try { await executeLibraryProgramAsync(hash, { input: large }, { signal: AbortSignal.abort() }); }
  catch (error) { preCancelled = (error as Error).name === "AbortError"; }
  assert(preCancelled, "Pre-cancellation did not reject");
  const recovery = await executeLibraryProgramAsync(hash, { input: new Uint8Array() });
  assert(recovery.value === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "Recovery");
  return { status: "PASS", legacyProfile: "WLS-BINARY/1", profile: "WLS-BINARY/2",
    legacyDigest: legacy.value, vectors, cancelled, preCancelled, malformed: malformed.length };
}
// Ordinary script task, not debugger-injected execution; failures are explicit.
Object.assign(window, { binaryResult: probe().catch(error => ({ status: "FAIL", error: String(error) })) });
