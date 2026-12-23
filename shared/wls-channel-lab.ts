import { compileWlsCore, WlsCoreExecution, type CoreInstruction, type CoreValue } from "./wls-core-runtime";

export const CHANNEL_LAB_VERSION = "WLS-CHANNEL-LAB/1";
export const CHANNEL_LAB_API = "/api/wls/channel-lab";
export const PRIMARY = "Ψ(24,7,H)";
export const FALLBACK = "Ψ(24,7,V)";

export const channelScenarios = {
  "a-first": { label: "A goes first", order: ["A", "B"], fallbackOccupation: 0 },
  "b-first": { label: "B goes first", order: ["B", "A"], fallbackOccupation: 0 },
  "fallback-occupied": { label: "Fallback already occupied", order: ["A", "B"], fallbackOccupation: 1 },
} as const;

export type ChannelScenario = keyof typeof channelScenarios;
export type ProgramName = "A" | "B";
type Occupations = Record<string, number>;
type Outcome = { program: ProgramName; choice: "primary" | "fallback" | "no channel"; coordinate: typeof PRIMARY | typeof FALLBACK | null };

// Each source is compiled and run independently. Only simulated occupations
// cross the program boundary; no wallet, I/O capability, or network is supplied.
function sourceFor(program: ProgramName, preferred: string, fallback: string) {
  return `WLS-CORE/1
// Program ${program}: claim an empty coordinate or try the fallback.
channel primary := ${preferred}
channel fallback := ${fallback}
primary_state := observe(primary)
resonate when primary_state.occupation == 0 {
  emit primary
  collapse({ program: "${program}", choice: "primary", coordinate: primary })
}
fallback_state := observe(fallback)
resonate when fallback_state.occupation == 0 {
  emit fallback
  collapse({ program: "${program}", choice: "fallback", coordinate: fallback })
}
collapse({ program: "${program}", choice: "no channel", coordinate: null })`;
}

export function channelSourcesFor(preferred: string, fallback: string) {
  return { A: sourceFor("A", preferred, fallback), B: sourceFor("B", preferred, fallback) };
}

export const channelSources = channelSourcesFor(PRIMARY, FALLBACK);
const compiledPrograms = { A: compileWlsCore(channelSources.A), B: compileWlsCore(channelSources.B) };
type OccupationChange = { coordinate: string; from: number; to: number };
export type ChannelStep = {
  program: ProgramName;
  line: number;
  operation: CoreInstruction["op"];
  cycles: number;
  occupations: Occupations;
  observed: string | null;
  change: OccupationChange | null;
  branch: { coordinate: string; occupation: number; taken: boolean } | null;
  outcome: Outcome | null;
};
export type ChannelTrace = {
  version: typeof CHANNEL_LAB_VERSION;
  scenario: ChannelScenario;
  initial: Occupations;
  final: Occupations;
  steps: ChannelStep[];
};

export type ChannelVmStep = Omit<ChannelStep, "outcome" | "change"> & {
  changes: OccupationChange[];
  condition: boolean | null;
  halted: boolean;
  result: CoreValue;
  output: string[];
};

/** Trace actual instructions and the two selected coordinates. No host capabilities are supplied. */
export function* traceChannelProgram(
  program: ProgramName,
  code: ReturnType<typeof compileWlsCore>,
  occupations: Occupations,
  globals?: Record<string, CoreValue>,
): Generator<ChannelVmStep> {
  const coordinates = Object.keys(occupations);
  const vm = new WlsCoreExecution(code, { channels: occupations, globals });
  while (!vm.halted) {
    const pc = vm.pc;
    const instruction = code.code[pc];
    const outputStart = vm.output.length;
    vm.step();
    if (vm.error) throw new Error(vm.error);
    const next = Object.fromEntries(coordinates.map(coordinate => [coordinate, vm.channels.get(coordinate)!]));
    const changes = coordinates.filter(coordinate => next[coordinate] !== occupations[coordinate])
      .map(coordinate => ({ coordinate, from: occupations[coordinate], to: next[coordinate] }));
    const value = instruction.value;
    const read = instruction.op === "SET" && value?.kind === "call" &&
      value.target.kind === "name" && value.target.name === "observe" && !code.fields.has("observe")
      ? vm.variables.get(instruction.name!) : null;
    const observed = read && typeof read === "object" && !Array.isArray(read) &&
      typeof read.psi === "string" && coordinates.includes(read.psi) ? read.psi : null;
    let branch: ChannelStep["branch"] = null;
    let condition: boolean | null = null;
    if (instruction.op === "JFALSE" && instruction.target !== pc + 1) {
      condition = vm.pc === pc + 1;
      // Describe the observed occupation only when it is the direct test or
      // its left operand, which the VM always evaluates.
      const reference = value?.kind === "binary" ? value.left : value;
      const observed = reference?.kind === "member" && reference.name === "occupation" && reference.base.kind === "name"
        ? vm.variables.get(reference.base.name) : null;
      if (observed && typeof observed === "object" && !Array.isArray(observed) &&
        typeof observed.psi === "string" && coordinates.includes(observed.psi) && typeof observed.occupation === "number") {
        branch = { coordinate: observed.psi, occupation: observed.occupation, taken: condition };
      }
    }
    occupations = next;
    yield {
      program, line: instruction.line, operation: instruction.op, cycles: vm.cycleCount, occupations, observed, changes,
      branch, condition, halted: vm.halted, result: vm.result, output: vm.output.slice(outputStart),
    };
  }
}

export function isChannelScenario(value: unknown): value is ChannelScenario {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(channelScenarios, value);
}

function readOutcome(program: ProgramName, result: CoreValue): Outcome {
  if (result && typeof result === "object" && !Array.isArray(result) && result.program === program) {
    if (result.choice === "primary" && result.coordinate === PRIMARY)
      return { program, choice: "primary", coordinate: PRIMARY };
    if (result.choice === "fallback" && result.coordinate === FALLBACK)
      return { program, choice: "fallback", coordinate: FALLBACK };
    if (result.choice === "no channel" && result.coordinate === null)
      return { program, choice: "no channel", coordinate: null };
  }
  throw new Error("The WLS program did not return a valid channel outcome.");
}

export function runChannelLab(scenario: ChannelScenario): ChannelTrace {
  const { order, fallbackOccupation } = channelScenarios[scenario];
  const initial = { [PRIMARY]: 0, [FALLBACK]: fallbackOccupation };
  const steps: ChannelStep[] = [];
  let occupations: Occupations = initial;
  for (const program of order) {
    for (const step of traceChannelProgram(program, compiledPrograms[program], occupations)) {
      const { line, operation, cycles, observed, changes, branch, halted, result } = step;
      if (operation === "JFALSE" && !branch) throw new Error("The WLS branch did not read a simulated channel.");
      occupations = step.occupations;
      steps.push({
        program, line, operation, cycles, occupations, observed, change: changes[0] ?? null,
        branch, outcome: halted ? readOutcome(program, result) : null,
      });
    }
  }
  return { version: CHANNEL_LAB_VERSION, scenario, initial, final: occupations, steps };
}
