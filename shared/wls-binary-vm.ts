import { boundedBinaryView, BoundedSha256, HASH_CHUNK_BYTES } from "./wls-binary-hash-host";
import { BINARY_LIMITS, binaryFail, binaryRegister, compileBinary } from "./wls-binary-compiler";
export { BINARY_PROFILE, BINARY_LIMITS, BinaryVMError, compileBinary } from "./wls-binary-compiler";

type Value = Uint8Array | number | string;

/** Pure synchronous profile: private byte snapshots, no I/O or arbitrary host calls. */
export function executeBinary(
  source: string, inputs: Readonly<Record<string, unknown>>, options: { signal?: AbortSignal } = {},
) {
  const code = compileBinary(source);
  options.signal?.throwIfAborted();
  if (inputs === null || typeof inputs !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(inputs))) binaryFail("Expected plain binary inputs");
  const keys = Reflect.ownKeys(inputs);
  if (keys.length > BINARY_LIMITS.registers) binaryFail("Binary register limit exceeded");
  const registers = new Map<string, Value>();
  let memory = 0, hashedBytes = 0;
  const read = (name: string): Value => {
    if (!registers.has(name)) binaryFail("Uninitialised binary register");
    return registers.get(name)!;
  };
  const bytes = (name: string): Uint8Array => {
    const value = read(name);
    if (!(value instanceof Uint8Array)) binaryFail("Expected binary register");
    return value as Uint8Array;
  };
  const cost = (value: Value | undefined) =>
    value instanceof Uint8Array ? value.byteLength : typeof value === "string" ? value.length * 2 : 8;
  const put = (name: string, value: Value) => {
    if (!registers.has(name) && registers.size >= BINARY_LIMITS.registers) binaryFail("Binary register limit exceeded");
    const next = memory - (registers.has(name) ? cost(registers.get(name)) : 0) + cost(value);
    if (next > BINARY_LIMITS.memoryBytes) binaryFail("Binary memory limit exceeded");
    const previous = registers.get(name);
    registers.set(name, value); memory = next;
    if (previous instanceof Uint8Array && previous !== value) previous.fill(0);
  };
  // Validate budget before allocating snapshots; never execute input getters.
  const initial: [string, Uint8Array][] = [];
  let inputBytes = 0;
  for (const key of keys) {
    if (!binaryRegister(key)) binaryFail("Invalid binary input register");
    const descriptor = Object.getOwnPropertyDescriptor(inputs, key);
    if (!descriptor || !("value" in descriptor)) binaryFail("Binary inputs must be data");
    const view = boundedBinaryView(descriptor!.value);
    inputBytes += view.byteLength;
    if (inputBytes > BINARY_LIMITS.memoryBytes) binaryFail("Binary input memory limit exceeded");
    initial.push([key as string, view]);
  }
  const trace: string[] = [];
  try {
    for (const [key, view] of initial) put(key, new Uint8Array(view));
    for (const instruction of code) {
      options.signal?.throwIfAborted();
      const [a, b, start, end] = instruction.args;
      const target = a as string, operand = b as string;
      trace.push(instruction.op);
      switch (instruction.op) {
        case "BYTES_LEN": put(target, bytes(operand).byteLength); break;
        case "BYTES_SLICE": {
          const input = bytes(operand);
          if ((start as number) > (end as number) || (end as number) > input.byteLength) binaryFail("Binary slice out of range");
          // Budget includes transient output while the old register still exists.
          if (memory + (end as number) - (start as number) > BINARY_LIMITS.memoryBytes) binaryFail("Binary slice memory limit exceeded");
          put(target, input.slice(start as number, end as number)); break;
        }
        case "SHA256": {
          const input = bytes(operand);
          hashedBytes += input.byteLength;
          if (hashedBytes > BINARY_LIMITS.hashBytes) binaryFail("Binary hash work limit exceeded");
          const hash = new BoundedSha256(input.byteLength);
          try {
            for (let offset = 0; offset < input.byteLength; offset += HASH_CHUNK_BYTES) {
              options.signal?.throwIfAborted();
              hash.update(input.subarray(offset, offset + HASH_CHUNK_BYTES));
            }
            put(target, hash.finish());
          } finally { hash.destroy(); }
          break;
        }
        case "RETURN": {
          const value = read(target);
          return { value: value instanceof Uint8Array ? new Uint8Array(value) : value, trace, hashedBytes };
        }
        default: binaryFail("Unsupported binary instruction");
      }
    }
    return binaryFail("Binary program ended without a result");
  } finally {
    // Clear owned byte snapshots only, never caller buffers.
    for (const value of registers.values()) if (value instanceof Uint8Array) value.fill(0);
    registers.clear();
  }
}
