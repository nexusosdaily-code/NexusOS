import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashBinaryWavelength, BINARY_HASH_SOURCE } from "@shared/wls-binary-hashing";
import { BINARY_LIMITS, compileBinary, executeBinary } from "@shared/wls-binary-vm";
import { compileLibraryProgram, executeLibraryProgram } from "@shared/wls-execution";
import { compileLibraryProgram as compilerOnly } from "@shared/wls-library-compiler";

const program = (body: string) => `WLS-BINARY/1\n${body}`;
describe("callable WLS binary dependency", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 200000])("executes source for %i exact bytes", size => {
    const backing = new Uint8Array(size + 4);
    const bytes = backing.subarray(2, size + 2);
    for (let i = 0; i < size; i++) bytes[i] = (i * 31) % 256;
    const saved = bytes.slice();
    const result = hashBinaryWavelength(bytes);
    expect(result.value).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(result.trace).toEqual(["SHA256", "RETURN"]);
    expect(result.hashedBytes).toBe(size);
    expect(bytes).toEqual(saved);
  });
  it("dispatches real source through both compilers and the library interpreter", () => {
    expect(compileLibraryProgram(BINARY_HASH_SOURCE)).toEqual(compilerOnly(BINARY_HASH_SOURCE));
    expect(executeLibraryProgram(BINARY_HASH_SOURCE, { input: new TextEncoder().encode("abc") }).value)
      .toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("slices exact ranges, returns independent bytes and measures length", () => {
    const input = new Uint8Array([0, 255, 128, 4]);
    const source = program('BYTES_SLICE ["part","input",1,3]\nRETURN ["part"]');
    const result = executeBinary(source, { input }).value as Uint8Array;
    expect([...result]).toEqual([255, 128]);
    result.fill(0);
    expect([...input]).toEqual([0, 255, 128, 4]);
    expect(executeBinary(program('BYTES_LEN ["n","input"]\nRETURN ["n"]'), { input }).value).toBe(4);
  });
  it.each([
    'SHA256 ["x","missing"]\nRETURN ["x"]',
    'BYTES_LEN ["n","input"]\nSHA256 ["h","n"]\nRETURN ["h"]',
    'BYTES_SLICE ["x","input",2,1]\nRETURN ["x"]',
    'BYTES_SLICE ["x","input",0,5]\nRETURN ["x"]',
  ])("rejects invalid runtime operands: %s", body => {
    expect(() => executeBinary(program(body), { input: new Uint8Array(4) })).toThrow();
  });
  it.each([
    'FETCH ["x"]\nRETURN ["x"]', 'SHA256 ["x"]\nRETURN ["x"]',
    'RETURN ["x"]\nSHA256 ["y","x"]', 'RETURN ["__proto__"]',
    'BYTES_SLICE ["x","input",-1,1]\nRETURN ["x"]', 'SHA256 ["x","input"]',
    'SHA256 ["x","input"]\nRETURN ["x", "input"]',
  ])("rejects malformed source: %s", body => {
    expect(() => compileBinary(program(body))).toThrow();
  });
  it("rejects unsupported values, getters, shared memory and aggregate input overflow", () => {
    for (const input of ["abc", [1, 2], new Uint16Array(4), new Uint8Array(new SharedArrayBuffer(4))]) {
      expect(() => hashBinaryWavelength(input)).toThrow();
    }
    let invoked = false;
    const inputs = Object.defineProperty({}, "input", { get() { invoked = true; return new Uint8Array(); } });
    expect(() => executeBinary(BINARY_HASH_SOURCE, inputs)).toThrow();
    expect(invoked).toBe(false);
    expect(() => executeBinary(BINARY_HASH_SOURCE, {
      input: new Uint8Array(BINARY_LIMITS.memoryBytes), extra: new Uint8Array(1),
    })).toThrow(/memory/);
  });
  it("enforces hash-work, memory, register and instruction limits", () => {
    const input = new Uint8Array(900000);
    expect(() => executeBinary(program(
      Array.from({ length: 5 }, () => 'SHA256 ["h","input"]').join("\n") + '\nRETURN ["h"]',
    ), { input })).toThrow(/work limit/);
    expect(() => executeBinary(program('BYTES_SLICE ["x","input",0,900000]\nRETURN ["x"]'), { input })).toThrow(/memory/);
    expect(() => executeBinary(BINARY_HASH_SOURCE, Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`r${i}`, new Uint8Array()]),
    ))).toThrow(/register/);
    expect(() => compileBinary(program(Array.from({ length: 128 }, () => 'SHA256 ["h","input"]').join("\n") +
      '\nRETURN ["h"]'))).toThrow(/instruction/);
    expect(() => compileBinary("WLS-BINARY/1\n" + " ".repeat(8192))).toThrow(/size/);
  });
  it("honours cancellation and permits a clean later run", () => {
    const controller = new AbortController(); controller.abort();
    expect(() => hashBinaryWavelength(new Uint8Array(), controller.signal)).toThrow();
    expect(hashBinaryWavelength(new Uint8Array()).value).toBe(createHash("sha256").digest("hex"));
  });
  it("keeps binary instructions unavailable to retained profiles", () => {
    for (const profile of ["WLS-COLLECTION/1", "WLS-MAP/1", "WLS-UNKNOWN/1"]) {
      expect(() => compileLibraryProgram(BINARY_HASH_SOURCE.replace("WLS-BINARY/1", profile))).toThrow();
    }
  });
});
