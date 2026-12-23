/** Compiler-only binary profile. No host capabilities or runtime imports. */
export const BINARY_PROFILE = "WLS-BINARY/1";
export const BINARY_LIMITS = Object.freeze({
  sourceLength: 8192, instructions: 128, registers: 32,
  memoryBytes: 1024 * 1024, hashBytes: 4 * 1024 * 1024,
});
const signatures: Readonly<Record<string, string>> = Object.freeze({
  BYTES_LEN: "rr", BYTES_SLICE: "rrnn", SHA256: "rr", RETURN: "r",
});
export class BinaryVMError extends Error {}
export const binaryFail = (message: string): never => { throw new BinaryVMError(message); };
export const binaryRegister = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(value);

export function compileBinary(source: string) {
  if (typeof source !== "string" || source.length > BINARY_LIMITS.sourceLength) binaryFail("Invalid binary source size");
  const lines = source.split("\n");
  if (lines.shift()?.trim() !== BINARY_PROFILE) binaryFail("Unsupported binary profile");
  const code: { op: string; args: readonly (string | number)[]; line: number }[] = [];
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("//")) return;
    if (code.at(-1)?.op === "RETURN") binaryFail("Unreachable binary instruction");
    const match = /^([A-Z0-9_]+)\s+(\[.*\])$/.exec(line);
    if (!match || !Object.prototype.hasOwnProperty.call(signatures, match[1])) binaryFail("Unknown binary instruction");
    const [, op, json] = match!;
    let args: unknown;
    try { args = JSON.parse(json); } catch { binaryFail("Invalid binary arguments"); }
    const signature = signatures[op];
    if (!Array.isArray(args) || args.length !== signature.length) binaryFail("Invalid binary instruction arity");
    (args as unknown[]).forEach((arg, i) => {
      if (signature[i] === "r" ? !binaryRegister(arg) :
        typeof arg !== "number" || !Number.isSafeInteger(arg) || arg < 0 || arg > BINARY_LIMITS.memoryBytes) {
        binaryFail("Invalid binary operand");
      }
    });
    code.push(Object.freeze({ op, args: Object.freeze(args as (string | number)[]), line: index + 2 }));
    if (code.length > BINARY_LIMITS.instructions) binaryFail("Binary instruction limit exceeded");
  });
  if (code.at(-1)?.op !== "RETURN") binaryFail("Binary program must end with RETURN");
  return Object.freeze(code);
}
