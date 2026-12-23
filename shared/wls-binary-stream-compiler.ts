/** Streaming execution contract; separate from retained whole-buffer profiles. */
export const STREAM_BINARY_PROFILE = "WLS-BINARY-STREAM/1";
export const STREAM_BINARY_LIMITS = Object.freeze({
  sourceLength: 8192, instructions: 128, streams: 32,
  chunkBytes: 65536, chunks: 8192, totalBytes: 256 * 1024 * 1024,
});
export class StreamingBinaryError extends Error {}
export function streamFail(message: string): never { throw new StreamingBinaryError(message); }
const register = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(v);

export function compileStreamingBinary(source: string) {
  if (typeof source !== "string" || source.length > STREAM_BINARY_LIMITS.sourceLength) streamFail("Invalid streaming source size");
  const lines = source.split("\n");
  if (lines.shift()?.trim() !== STREAM_BINARY_PROFILE) streamFail("Unsupported streaming profile");
  const code: { op: string; args: readonly string[]; line: number }[] = [];
  const streams = new Set<string>(), outputs = new Set<string>();
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("//")) return;
    if (code.at(-1)?.op === "RETURN") streamFail("Unreachable streaming instruction");
    const match = /^(SHA256_STREAM|RETURN)\s+(\[.*\])$/.exec(line);
    if (!match) streamFail("Unknown streaming instruction");
    const [, op, json] = match!;
    let args: unknown;
    try { args = JSON.parse(json); } catch { streamFail("Invalid streaming arguments"); }
    if (!Array.isArray(args) || args.length !== (op === "RETURN" ? 1 : 2) || !args.every(register)) streamFail("Invalid streaming operands");
    const operands = args as string[];
    if (op === "SHA256_STREAM") {
      const [output, input] = operands;
      if (streams.has(input) || outputs.has(output) || output === input ||
          streams.has(output) || outputs.has(input)) streamFail("Streaming names must be distinct and single-use");
      streams.add(input); outputs.add(output);
      if (streams.size > STREAM_BINARY_LIMITS.streams) streamFail("Streaming register limit exceeded");
    } else if (!outputs.has(operands[0])) streamFail("RETURN requires a digest register");
    code.push(Object.freeze({ op, args: Object.freeze(operands), line: index + 2 }));
    if (code.length > STREAM_BINARY_LIMITS.instructions) streamFail("Streaming instruction limit exceeded");
  });
  if (code.at(-1)?.op !== "RETURN") streamFail("Streaming program must end with RETURN");
  return Object.freeze(code);
}
