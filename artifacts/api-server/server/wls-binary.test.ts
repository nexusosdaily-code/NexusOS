import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { compileLibraryProgram, executeLibraryProgram, executeLibraryProgramAsync } from "@shared/wls-execution";
import { compileLibraryProgram as compileOnly } from "@shared/wls-library-compiler";
import { BINARY_LIMITS, compileBinary } from "@shared/wls-binary-v2-compiler";
import { BoundedSha256 } from "@shared/wls-binary-hash-host";
import { compileCollection, compileMap } from "@shared/wls-library-compiler";
import { compileWLS } from "./wnsp_vm";
import { compilePythonWavelength } from "@shared/wavelength-python";
import { resolveCollectionPackage } from "@shared/wls-package";
import { BINARY_HASH_SOURCE, hashBinaryWavelength } from "@shared/wls-binary-hashing";
import { BINARY_LIMITS as V1_LIMITS } from "@shared/wls-binary-compiler";

const program = (body: string) => `WLS-BINARY/2\n${body}`;
const hash = program('SHA256 ["digest","input"]\nRETURN ["digest"]');
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("actual binary WLS compilation and execution", () => {
  it("compiles and executes a source-only exact slice example via the supported runtime", () => {
    const source = readFileSync("examples/wls-binary/hash-slice.wls", "utf8");
    expect(compileLibraryProgram(source)).toEqual(compileOnly(source));
    expect(executeLibraryProgram(source, {}).value).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(executeLibraryProgram(source, {}).trace.map(x => x.op)).toContain("SHA256");
  });
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"],
    ["a".repeat(1_000_000), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"],
  ])("matches an independent published SHA-256 vector (%#)", (text, expected) => {
    expect(executeLibraryProgram(hash, { input: new TextEncoder().encode(text) }).value).toBe(expected);
  });
  it.each([1, 55, 56, 63, 64, 65, 255, 65535, 65536, 65537, BINARY_LIMITS.valueBytes])(
    "hashes exactly %i offset-view bytes, independently checked with Node", size => {
      const backing = Uint8Array.from({ length: size + 9 }, (_, i) => i % 256);
      const input = backing.subarray(3, size + 3);
      expect(executeLibraryProgram(hash, { input }).value).toBe(digest(input));
    });
  it("owns binary inputs and outputs; ignores shadowed view metadata", async () => {
    const input = new Uint8Array([0, 128, 255]);
    Object.defineProperties(input, {
      byteLength: { get: () => { throw Error("shadow"); } },
      byteOffset: { value: 99 }, buffer: { value: new ArrayBuffer(0) },
    });
    const expected = digest(new Uint8Array([0, 128, 255]));
    const result = executeLibraryProgramAsync(hash, { input });
    input.fill(1);
    expect((await result).value).toBe(expected);
    const returned = executeLibraryProgram(program('RETURN ["input"]'), { input }).value as Uint8Array;
    returned.fill(8);
    expect([...input]).toEqual([1, 1, 1]);
  });
  it("slices exact endpoints and supports empty values and lengths", () => {
    const source = program('BYTES_HEX ["data","0080FF"]\nCONST ["start",1]\nCONST ["end",3]\nBYTES_SLICE ["out","data","start","end"]\nRETURN ["out"]');
    expect([...executeLibraryProgram(source, {}).value as Uint8Array]).toEqual([128, 255]);
    expect(executeLibraryProgram(program('BYTES_HEX ["x",""]\nBYTES_LEN ["n","x"]\nRETURN ["n"]'), {}).value).toBe(0);
  });
});

describe("binary limits and malformed inputs", () => {
  it.each([null, "abc", [0, 1], new DataView(new ArrayBuffer(2)), new Uint16Array(2),
    new Uint8Array(new SharedArrayBuffer(2)), 1.5, NaN, Infinity])("rejects non-byte input %#", input => {
    expect(() => executeLibraryProgram(hash, { input })).toThrow();
  });
  it("rejects detached buffers rather than hashing empty input", () => {
    const input = new Uint8Array(1);
    structuredClone(input.buffer, { transfer: [input.buffer] });
    expect(() => executeLibraryProgram(hash, { input })).toThrow();
  });
  it("never invokes record accessors, and rejects malformed records/names", () => {
    const getter = vi.fn();
    expect(() => executeLibraryProgram(hash, Object.defineProperty({}, "input", { get: getter }))).toThrow();
    expect(getter).not.toHaveBeenCalled();
    for (const inputs of [[], null, Object.create({ input: [] }), { "bad\n": 0 }, { [Symbol()]: 1 }]) {
      expect(() => executeLibraryProgram(hash, inputs as never)).toThrow();
    }
  });
  it.each([
    'BYTES_HEX ["x","0"]', 'BYTES_HEX ["x","gg"]', 'BYTES_HEX ["x","a\\n"]',
    'BYTES_HEX ["bad\\n","00"]', 'CONST ["x",1.5]', 'CONST ["x",true]',
    'SHA256 ["x","y","sha1"]', 'SHA256 ["x"]', 'SHA256 ["x",{}]', 'eval ["x"]',
    'JUMP ["x"]', 'BYTES_UTF8 ["x","abc"]', 'RETURN ["x"]\nCONST ["x",1]',
    'SHA256 ["x","input"]',
  ])("rejects malformed source %#", body => {
    expect(() => compileBinary(program(body))).toThrow();
  });
  it("rejects unsupported version, source and instruction limits", () => {
    expect(() => compileBinary(hash.replace("/2", "/3"))).toThrow();
    expect(() => compileBinary(hash + " ".repeat(8192))).toThrow(/source limit/);
    expect(() => compileBinary(program('CONST ["x",1]\n'.repeat(128) + 'RETURN ["x"]'))).toThrow(/instruction limit/);
    expect(compileBinary(program('CONST ["x",1]\n'.repeat(127) + 'RETURN ["x"]'))).toHaveLength(128);
  });
  it("rejects invalid operand types, missing registers and slice endpoints", () => {
    for (const input of [{}, { input: 1 }]) expect(() => executeLibraryProgram(hash, input)).toThrow();
    const source = program('BYTES_SLICE ["x","input","start","end"]\nRETURN ["x"]');
    for (const [start, end] of [[-1, 0], [1, 0], [0, 4], [0, new Uint8Array(0)]]) {
      expect(() => executeLibraryProgram(source, { input: new Uint8Array(3), start, end })).toThrow();
    }
  });
  it("enforces per-value, aggregate, register and cumulative hashing budgets", () => {
    expect(() => executeLibraryProgram(hash, { input: new Uint8Array(BINARY_LIMITS.valueBytes + 1) })).toThrow(/memory limit/);
    const large = new Uint8Array(BINARY_LIMITS.valueBytes);
    expect(() => executeLibraryProgram(hash, { input: large, b: large, c: large })).toThrow(/memory limit/);
    const ret = program('RETURN ["r0"]');
    const registers = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`r${i}`, i]));
    expect(executeLibraryProgram(ret, registers).value).toBe(0);
    expect(() => executeLibraryProgram(ret, { ...registers, extra: 1 })).toThrow(/register limit/);
    expect(() => executeLibraryProgram(program('CONST ["extra",1]\nRETURN ["extra"]'), registers)).toThrow(/register limit/);
    const repeated = (n: number) => program('SHA256 ["d","input"]\n'.repeat(n) + 'RETURN ["d"]');
    expect(executeLibraryProgram(repeated(4), { input: large }).value).toBe(digest(large));
    expect(() => executeLibraryProgram(repeated(5), { input: large })).toThrow(/work limit/);
    expect(() => executeLibraryProgram(program('BYTES_SLICE ["out","input","s","e"]\nRETURN ["out"]'),
      { input: large, b: large, s: 0, e: 1 })).toThrow(/memory limit/);
  });
});

describe("cancellation, host failures and profile isolation", () => {
  it("preserves the incoming /1 package ABI and fences incompatible /2 semantics", () => {
    const input = new Uint8Array([0, 128, 255]);
    const v1 = hashBinaryWavelength(input);
    expect(v1.value).toBe(digest(input));
    expect(v1.trace).toEqual(["SHA256", "RETURN"]);
    expect(v1.hashedBytes).toBe(3);
    expect(executeLibraryProgram('WLS-BINARY/1\nBYTES_SLICE ["x","input",1,3]\nRETURN ["x"]', { input }).value)
      .toEqual(new Uint8Array([128, 255]));
    expect(() => compileLibraryProgram('WLS-BINARY/1\nBYTES_HEX ["x","00"]\nRETURN ["x"]')).toThrow();
    expect(() => compileLibraryProgram(program('BYTES_SLICE ["x","input",1,3]\nRETURN ["x"]'))).toThrow();
    expect(() => executeLibraryProgram(BINARY_HASH_SOURCE, { input: new Uint8Array(V1_LIMITS.memoryBytes) })).toThrow(/memory/);
    expect(() => executeLibraryProgram(BINARY_HASH_SOURCE, { input, start: 1 })).toThrow();
    const v2 = executeLibraryProgram(hash, { input });
    expect(v2.trace).toEqual([{ op: "SHA256", line: 2 }, { op: "RETURN", line: 3 }]);
  });
  it("rejects pre-cancellation and mid-hash cancellation, destroys state and recovers", async () => {
    const pre = AbortSignal.abort(new Error("cancel-before"));
    await expect(executeLibraryProgramAsync(hash, { input: new Uint8Array() }, { signal: pre })).rejects.toThrow("cancel-before");
    const controller = new AbortController();
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    try {
      const result = executeLibraryProgramAsync(hash, { input: new Uint8Array(1_048_576) }, { signal: controller.signal });
      setTimeout(() => controller.abort(new Error("cancel-during")), 0);
      await expect(result).rejects.toThrow("cancel-during");
      expect(destroy).toHaveBeenCalled();
    } finally { destroy.mockRestore(); }
    expect((await executeLibraryProgramAsync(hash, { input: new Uint8Array() })).value).toBe(digest(new Uint8Array()));
  });
  it("propagates host errors without partial digests and destroys state", async () => {
    const update = vi.spyOn(BoundedSha256.prototype, "update").mockImplementation(() => { throw Error("host-failure"); });
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    try {
      expect(() => executeLibraryProgram(hash, { input: new Uint8Array(1) })).toThrow("host-failure");
      await expect(executeLibraryProgramAsync(hash, { input: new Uint8Array(1) })).rejects.toThrow("host-failure");
      expect(destroy).toHaveBeenCalledTimes(2);
    } finally { update.mockRestore(); destroy.mockRestore(); }
  });
  it("does not grant binary capabilities to old compilers, packages or contract previews", () => {
    for (const compile of [compileCollection, compileMap, compileWLS, compilePythonWavelength]) {
      expect(() => compile(hash)).toThrow();
      for (const body of ['BYTES_HEX ["x","00"]', 'BYTES_LEN ["x","y"]', 'BYTES_SLICE ["x","y","s","e"]', 'SHA256 ["x","y"]']) {
        expect(() => compile(body + '\nRETURN ["x"]')).toThrow();
      }
    }
    expect(() => resolveCollectionPackage(JSON.stringify({
      profile: "WLS-PACKAGE/1", name: "test.binary", version: "0.1.0", executionProfile: "WLS-BINARY/2",
      dependencies: [], programs: [],
    }))).toThrow(/execution profile/);
  });
});
