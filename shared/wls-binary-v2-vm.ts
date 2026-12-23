import { BINARY_LIMITS, BinaryVMError, binaryRegister, compileBinary } from "./wls-binary-v2-compiler";
import { boundedBinaryView, BoundedSha256, HASH_CHUNK_BYTES } from "./wls-binary-hash-host";
export { BINARY_PROFILE, BINARY_LIMITS, BinaryVMError, compileBinary } from "./wls-binary-v2-compiler";

type Value = number | string | Uint8Array;
export type BinaryExecutionOptions = { signal?: AbortSignal };
const fail = (message: string): never => { throw new BinaryVMError(message); };

/**
 * No caller bytecode, coercion, eval, I/O, storage or contract effects.
 * Bytes are owned snapshots. No input/returned view aliases the register file.
 * A generator shares the exact interpreter between sync and cancellable runners.
 */
function* run(source: string, inputs: Readonly<Record<string, unknown>>, options: BinaryExecutionOptions) {
  const check = () => options.signal?.throwIfAborted();
  check();
  const code = compileBinary(source);
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(inputs))) fail("Binary inputs must be a plain record.");
  const keys = Reflect.ownKeys(inputs);
  if (keys.length > BINARY_LIMITS.registers) fail("Binary register limit exceeded.");
  const values = new Map<string, Value>();
  let memory = 0, work = 0;
  const cost = (value: Value) => typeof value === "number" ? 8 :
    typeof value === "string" ? value.length * 2 : value.byteLength;
  const reserve = (name: string, bytes: number) => {
    if (!values.has(name) && values.size >= BINARY_LIMITS.registers) fail("Binary register limit exceeded.");
    if (bytes > BINARY_LIMITS.valueBytes || memory - (values.has(name) ? cost(values.get(name)!) : 0) + bytes >
        BINARY_LIMITS.memoryBytes) fail("Binary memory limit exceeded.");
  };
  const put = (name: string, value: Value) => {
    reserve(name, cost(value));
    memory += cost(value) - (values.has(name) ? cost(values.get(name)!) : 0);
    values.set(name, value);
  };
  // Snapshot all inputs before the first yield; ignore shadowed typed-array accessors.
  for (const key of keys) {
    if (typeof key !== "string" || !binaryRegister.test(key)) fail("Invalid binary input register.");
    const descriptor = Object.getOwnPropertyDescriptor(inputs, key)!;
    if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) fail("Binary input accessors are unsupported.");
    const value: unknown = descriptor.value;
    if (typeof value === "number" && Number.isSafeInteger(value)) put(key as string, value);
    else {
      const view = boundedBinaryView(value);
      reserve(key as string, view.byteLength);
      put(key as string, new Uint8Array(view));
    }
  }
  const read = (name: string): Value => values.has(name) ? values.get(name)! : fail(`Undefined binary register: ${name}.`);
  const bytes = (name: string) => {
    const value = read(name);
    return value instanceof Uint8Array ? value : fail("Expected binary bytes.");
  };
  const integer = (name: string) => {
    const value = read(name);
    return typeof value === "number" ? value : fail("Expected binary integer.");
  };
  const trace: { op: string; line: number }[] = [];
  try {
    for (const ins of code) {
      check();
      const [a, b, c, d] = ins.args as string[];
      trace.push({ op: ins.op, line: ins.line });
      switch (ins.op) {
        case "CONST": put(a, ins.args[1] as number); break;
        case "BYTES_HEX": {
          reserve(a, b.length / 2);
          const value = new Uint8Array(b.length / 2);
          for (let i = 0; i < value.length; i++) value[i] = parseInt(b.slice(i * 2, i * 2 + 2), 16);
          put(a, value); break;
        }
        case "BYTES_LEN": put(a, bytes(b).byteLength); break;
        case "BYTES_SLICE": {
          const value = bytes(b), start = integer(c), end = integer(d);
          if (start < 0 || end < start || end > value.byteLength) fail("Binary slice range is invalid.");
          reserve(a, end - start);
          put(a, value.slice(start, end)); break;
        }
        case "SHA256": {
          const value = bytes(b);
          work += value.byteLength;
          if (work > BINARY_LIMITS.hashBytes) fail("Binary hash work limit exceeded.");
          reserve(a, 128);
          const hash = new BoundedSha256(value.byteLength);
          try {
            for (let offset = 0; offset < value.byteLength; offset += HASH_CHUNK_BYTES) {
              check();
              hash.update(value.subarray(offset, offset + HASH_CHUNK_BYTES));
              yield;
              check();
            }
            put(a, hash.finish());
          } finally { hash.destroy(); }
          break;
        }
        case "RETURN": {
          check();
          const value = read(a);
          return { value: value instanceof Uint8Array ? value.slice() : value, trace };
        }
        default: fail("Unsupported binary instruction.");
      }
      yield;
    }
    return fail("Binary program ended without a result.");
  } finally { values.clear(); }
}

/** Synchronous bounded execution; pre-abort checked, no event-loop cancellation. */
export function executeBinary(source: string, inputs: Readonly<Record<string, unknown>>, options: BinaryExecutionOptions = {}) {
  const execution = run(source, inputs, options);
  let step = execution.next();
  while (!step.done) step = execution.next();
  return step.value;
}

/** Event-loop cancellation between instructions and at most 64 KiB hash updates. */
export async function executeBinaryAsync(source: string, inputs: Readonly<Record<string, unknown>>, options: BinaryExecutionOptions = {}) {
  const execution = run(source, inputs, options);
  try {
    let step = execution.next();
    while (!step.done) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      step = execution.next();
    }
    return step.value;
  } finally { execution.return(undefined as never); }
}
