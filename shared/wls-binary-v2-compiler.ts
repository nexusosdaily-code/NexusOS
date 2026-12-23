/** Compiler-only contract: no host cryptography, generated sources or capabilities. */
export const BINARY_PROFILE = "WLS-BINARY/2";
export const BINARY_LIMITS = Object.freeze({
  sourceLength: 8192, instructions: 128, registers: 32,
  valueBytes: 1_048_576, memoryBytes: 2_097_152, hashBytes: 4_194_304,
});
export class BinaryVMError extends Error {
  constructor(message: string) { super(message); this.name = "BinaryVMError"; }
}
export const binaryRegister = /^[A-Za-z][A-Za-z0-9_]{0,31}(?![\s\S])/;
const signatures: Readonly<Record<string, string>> = Object.freeze({
  CONST: "ri", BYTES_HEX: "rh", BYTES_LEN: "rr", BYTES_SLICE: "rrrr",
  SHA256: "rr", RETURN: "r",
});
export function compileBinary(source: string) {
  const fail = (message: string): never => { throw new BinaryVMError(message); };
  if (typeof source !== "string" || source.length > BINARY_LIMITS.sourceLength) fail("Binary source limit exceeded.");
  const lines = source.split("\n");
  if (lines.shift()?.trim() !== BINARY_PROFILE) fail("Unsupported binary execution profile.");
  const code: Readonly<{ op: string; args: readonly (string | number)[]; line: number }>[] = [];
  lines.forEach((raw, index) => {
    const text = raw.trim();
    if (!text || text.startsWith("//")) return;
    const match = /^([A-Z_0-9]+)\s+(\[.*\])$/.exec(text);
    if (!match || !Object.prototype.hasOwnProperty.call(signatures, match[1])) fail("Unknown binary instruction.");
    const [, op, json] = match!;
    let args: unknown;
    try { args = JSON.parse(json); } catch { fail("Invalid binary instruction arguments."); }
    const signature = signatures[op];
    if (!Array.isArray(args) || args.length !== signature.length) fail("Invalid binary instruction arity.");
    for (let i = 0; i < signature.length; i++) {
      const arg = (args as unknown[])[i];
      if (signature[i] === "i") {
        if (typeof arg !== "number" || !Number.isSafeInteger(arg)) fail("Expected a safe integer literal.");
      } else if (signature[i] === "h") {
        if (typeof arg !== "string" || arg.length % 2 || !/^[a-fA-F0-9]*(?![\s\S])/.test(arg)) fail("Expected exact even-length hexadecimal bytes.");
      } else if (typeof arg !== "string" || !binaryRegister.test(arg)) fail("Invalid binary register.");
    }
    code.push(Object.freeze({ op, args: Object.freeze(args as (string | number)[]), line: index + 2 }));
    if (code.length > BINARY_LIMITS.instructions) fail("Binary instruction limit exceeded.");
  });
  if (!code.length || code.at(-1)!.op !== "RETURN" || code.slice(0, -1).some(ins => ins.op === "RETURN")) {
    fail("Binary program must have one final RETURN.");
  }
  return Object.freeze(code);
}
