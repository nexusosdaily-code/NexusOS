import { compileJavaScriptWavelength, jsFail } from "./wavelength-javascript";
import { executeMap, MAP_LIMITS, type MapValue } from "./wls-map-vm";
import { getCollectionProgramSource } from "./wls-library";
import { VM_MAX_CYCLES, VM_MAX_SOURCE_LENGTH } from "./vm-security";

// Identity is deliberately separate from the immutable native Map snapshots:
// JavaScript aliases and Map.set() chaining must observe the same Map object.
class MapReference {
  constructor(public data: MapValue) {}
}
type Value = string | number | boolean | null | undefined | MapReference;
const isMap = (value: Value): value is MapReference => value instanceof MapReference;

/** Actual bounded pure stack execution. No JS evaluation or host object access. */
export function executeJavaScriptWavelength(source: string) {
  const code = compileJavaScriptWavelength(source), stack: Value[] = [];
  const variables = new Map<string, { value: Value; constant: boolean }>();
  const output: string[] = [], nativeOperations: string[] = [];
  let cycles = 0, outputSize = 0;
  const charge = (count = 1) => {
    cycles += count;
    if (cycles > VM_MAX_CYCLES) jsFail("JavaScript execution cycle safety limit exceeded.");
  };
  const pop = (): Value => {
    if (!stack.length) jsFail("JavaScript stack underflow.");
    return stack.pop();
  };
  const map = (value: Value): MapReference => isMap(value) ? value : jsFail("Expected a native-backed Map.");
  const string = (value: Value): string => typeof value === "string" ? value : jsFail("Map keys and values must be strings.");
  const integer = (value: Value): number => typeof value === "number" && Number.isSafeInteger(value) ? value : jsFail("Expected a safe integer; coercion is unsupported.");
  const safe = (value: number): number => Number.isSafeInteger(value) ? value : jsFail("JavaScript safe-integer result required.");
  const truthy = (v: Value) => v !== null && v !== undefined && v !== false && v !== 0 && v !== "";
  const checkMemory = () => {
    let bytes = 0;
    const seen = new Set<MapReference>();
    for (const value of [...stack, ...Array.from(variables.values(), v => v.value)]) {
      if (isMap(value)) {
        if (seen.has(value)) continue;
        seen.add(value);
        bytes += 32 + value.data.entries.reduce((sum, [k, v]) => sum + 32 + 2 * (k.length + v.length), 0);
      } else bytes += typeof value === "string" ? 16 + value.length * 2 : 16;
    }
    if (stack.length > 256 || variables.size > 64 || bytes > MAP_LIMITS.memoryBytes) jsFail("JavaScript live memory/register safety limit exceeded.");
  };
  const native = (id: string, inputs: Record<string, unknown>) => {
    const result = executeMap(getCollectionProgramSource(id), inputs, Math.min(MAP_LIMITS.cycles, VM_MAX_CYCLES - cycles));
    // Count the canonical dependency's work in the caller's total budget too.
    charge(result.trace.length);
    nativeOperations.push(id);
    return result.value;
  };
  for (const ins of code) {
    charge();
    switch (ins.op) {
      case "CONST": stack.push(ins.args[0]); break;
      case "UNDEF": stack.push(undefined); break;
      case "LOAD": {
        const slot = variables.get(String(ins.args[0]));
        if (!slot) jsFail("Undefined JavaScript variable.");
        stack.push(slot!.value); break;
      }
      case "DECL": {
        const name = String(ins.args[0]);
        if (variables.has(name)) jsFail("Duplicate JavaScript declaration.");
        variables.set(name, { value: pop(), constant: ins.args[1] === "const" }); break;
      }
      case "ASSIGN": {
        const slot = variables.get(String(ins.args[0]));
        if (!slot || slot.constant) jsFail("Assignment requires an existing let variable.");
        slot!.value = pop(); break;
      }
      case "UNARY": {
        const value = pop(), op = ins.args[0];
        stack.push(op === "!" ? !truthy(value) : safe(op === "-" ? -integer(value) : integer(value))); break;
      }
      case "BINARY": {
        const right = pop(), left = pop(), op = ins.args[0];
        if (op === "===" || op === "!==") { stack.push(op === "===" ? left === right : left !== right); break; }
        if (op === "+" && typeof left === "string" && typeof right === "string") {
          if (left.length + right.length > 4096) jsFail("JavaScript string safety limit exceeded.");
          stack.push(left + right); break;
        }
        if (["<", "<=", ">", ">="].includes(String(op))) {
          if (!((typeof left === "string" && typeof right === "string") ||
              (typeof left === "number" && typeof right === "number"))) jsFail("Comparisons require two strings or two integers.");
          // Types were checked above; there is no host-language coercion here.
          const a = left as number, b = right as number;
          stack.push(op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b); break;
        }
        const a = integer(left), b = integer(right);
        if ((op === "/" || op === "%") && b === 0) jsFail("Division by zero is outside the integer subset.");
        stack.push(safe(op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : op === "/" ? a / b : a % b));
        break;
      }
      case "MAP_NEW": stack.push(new MapReference(native("map.empty", {}) as MapValue)); break;
      case "MAP_SIZE": {
        const receiver = map(pop());
        stack.push(native("map.size", { map: receiver.data }) as number); break;
      }
      case "MAP_CLEAR": {
        const receiver = map(pop());
        receiver.data = native("map.empty", {}) as MapValue; stack.push(undefined); break;
      }
      case "MAP_SET": {
        const value = string(pop()), key = string(pop()), receiver = map(pop());
        receiver.data = native("map.set", { map: receiver.data, key, value }) as MapValue;
        stack.push(receiver); break;
      }
      case "MAP_GET":
      case "MAP_HAS":
      case "MAP_DELETE": {
        const key = string(pop()), receiver = map(pop());
        const present = native("map.has", { map: receiver.data, key }) as boolean;
        if (ins.op === "MAP_HAS") stack.push(present);
        else if (ins.op === "MAP_GET") {
          // Native map.get uses an empty-string miss; JavaScript requires undefined.
          stack.push(present ? native("map.get", { map: receiver.data, key }) as string : undefined);
        } else {
          receiver.data = native("map.delete", { map: receiver.data, key }) as MapValue;
          stack.push(present);
        }
        break;
      }
      case "PRINT": {
        const count = Number(ins.args[0]);
        if (stack.length < count) jsFail("JavaScript print stack underflow.");
        const args = stack.splice(stack.length - count, count);
        if (args.some(isMap)) jsFail("Print Map scalar results, not Map objects.");
        if (args.length > 1 && typeof args[0] === "string" && args[0].includes("%")) {
          jsFail("console.log format substitutions are unsupported.");
        }
        const text = args.map(v => Object.is(v, -0) ? "-0" : String(v)).join(" ");
        outputSize += text.length + 1;
        if (outputSize > VM_MAX_SOURCE_LENGTH) jsFail("JavaScript output safety limit exceeded.");
        output.push(text); break;
      }
      case "DROP": pop(); break;
      case "HALT":
        if (stack.length) jsFail("JavaScript halt requires an empty stack.");
        return { output, cycles, nativeOperations };
      default: jsFail("Unsupported JavaScript operation.");
    }
    checkMemory();
  }
  return jsFail("JavaScript program ended without halting.");
}
