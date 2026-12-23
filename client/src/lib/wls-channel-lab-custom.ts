import {
  channelScenarios, channelSourcesFor, FALLBACK, isChannelScenario, PRIMARY, traceChannelProgram,
  type ChannelScenario, type ChannelVmStep, type ProgramName,
} from "@shared/wls-channel-lab";
import { compileWlsCore } from "@shared/wls-core-runtime";

export const CHANNEL_SOURCE_LIMIT = 4096;
export const CHANNEL_LINE_LIMIT = 120;
export const CHANNEL_TRACE_LIMIT = 256;
const SCENARIO_FILE_FORMAT = "WLS-CHANNEL-SCENARIO/1";
// Allow both sources even at six JSON bytes per source character, plus metadata.
export const CHANNEL_FILE_LIMIT = 64 * 1024;
const starterSources = channelSourcesFor("preferred_coordinate", "fallback_coordinate");

export type ChannelRole = "preferred" | "fallback";
export type ChannelLabDraft = {
  channels: Record<ChannelRole, { coordinate: string; occupation: string }>;
  sources: Record<ProgramName, string>;
};
export type ChannelLabFile = { scenario: ChannelScenario; draft: ChannelLabDraft };

export function createChannelLabDraft(scenario: ChannelScenario): ChannelLabDraft {
  return {
    channels: {
      preferred: { coordinate: PRIMARY, occupation: "0" },
      fallback: { coordinate: FALLBACK, occupation: String(channelScenarios[scenario].fallbackOccupation) },
    },
    sources: { ...starterSources },
  };
}

export type CustomChannelStep = Omit<ChannelVmStep, "halted" | "result" | "output"> & {
  returned: string | null;
  output: string;
};
export type CustomChannelTrace = {
  coordinates: [string, string];
  initial: Record<string, number>;
  steps: CustomChannelStep[];
};

function coordinateInput(text: string, label: string) {
  const match = /^Ψ\(\s*(\d{1,3})\s*,\s*(\d{1,2})\s*,\s*([HV])\s*\)$/.exec(text.trim());
  if (!match || Number(match[1]) > 255) {
    throw new Error(`${label} coordinate must use Ψ(band, mode, H or V), with band 0–255 and mode 0–99.`);
  }
  return `Ψ(${Number(match[1])},${Number(match[2])},${match[3]})`;
}

function occupationInput(text: string, label: string) {
  const value = Number(text);
  if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(value)) {
    throw new Error(`${label} starting occupation must be a non-negative whole number (up to ${Number.MAX_SAFE_INTEGER}).`);
  }
  return value;
}

function startingState({ preferred, fallback }: ChannelLabDraft["channels"]) {
  const primary = coordinateInput(preferred.coordinate, "Preferred");
  const backup = coordinateInput(fallback.coordinate, "Fallback");
  if (primary === backup) throw new Error("Choose two different coordinates for the preferred and fallback channels.");
  const coordinates: [string, string] = [primary, backup];
  return {
    coordinates,
    initial: {
      [primary]: occupationInput(preferred.occupation, "Preferred"),
      [backup]: occupationInput(fallback.occupation, "Fallback"),
    },
  };
}

function checkSource(source: string, program: ProgramName) {
  if (!source.trim()) throw new Error(`Program ${program} — Enter some WLS source.`);
  if (source.length > CHANNEL_SOURCE_LIMIT || source.split("\n").length > CHANNEL_LINE_LIMIT) {
    throw new Error(`Program ${program} — Use at most ${CHANNEL_SOURCE_LIMIT} characters and ${CHANNEL_LINE_LIMIT} lines.`);
  }
}

function validateFileDraft({ draft, scenario }: ChannelLabFile) {
  startingState(draft.channels);
  for (const program of channelScenarios[scenario].order) checkSource(draft.sources[program], program);
}

function checkFileSize(file: Blob) {
  if (file.size > CHANNEL_FILE_LIMIT) throw new Error("A scenario file must be 64 KiB or smaller.");
}

export function createChannelLabFile(data: ChannelLabFile): Blob {
  validateFileDraft(data);
  const { scenario, draft: { channels, sources } } = data;
  // The built-in scenario ID records its order; the occupations here are the edited values.
  const file = new Blob([JSON.stringify({ format: SCENARIO_FILE_FORMAT, scenario, channels, sources }, null, 2)], {
    type: "application/json",
  });
  checkFileSize(file);
  return file;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function readChannel(value: unknown, label: string) {
  const channel = record(value);
  if (typeof channel?.coordinate !== "string" || typeof channel.occupation !== "string") {
    throw new Error(`${label} channel needs a coordinate and starting occupation as text.`);
  }
  return { coordinate: channel.coordinate, occupation: channel.occupation };
}

export async function readChannelLabFile(file: Blob): Promise<ChannelLabFile> {
  checkFileSize(file);
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error("The browser could not read the selected file.");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }
  const data = record(value);
  if (data?.format !== SCENARIO_FILE_FORMAT) throw new Error("The file is not a supported WLS channel scenario.");
  const { scenario } = data;
  if (!isChannelScenario(scenario)) throw new Error("Choose a file with a supported built-in program order.");
  const sources = record(data.sources);
  if (typeof sources?.A !== "string" || typeof sources.B !== "string") {
    throw new Error("The file must contain WLS source text for both Program A and Program B.");
  }
  const channels = record(data.channels);
  const result = {
    scenario,
    draft: {
      sources: { A: sources.A, B: sources.B },
      channels: {
        preferred: readChannel(channels?.preferred, "Preferred"),
        fallback: readChannel(channels?.fallback, "Fallback"),
      },
    },
  };
  validateFileDraft(result);
  return result;
}

function preview(text: string) {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

export function runCustomChannelLab(draft: ChannelLabDraft, scenario: ChannelScenario): CustomChannelTrace {
  const { coordinates, initial } = startingState(draft.channels);
  const [primary, backup] = coordinates;
  const globals = { preferred_coordinate: primary, fallback_coordinate: backup };
  const steps: CustomChannelStep[] = [];
  let occupations = initial;
  for (const program of channelScenarios[scenario].order) {
    const source = draft.sources[program];
    checkSource(source, program);
    try {
      const code = compileWlsCore(source);
      for (const step of traceChannelProgram(program, code, occupations, globals)) {
        if (steps.length >= CHANNEL_TRACE_LIMIT) throw new Error(`The run exceeded the ${CHANNEL_TRACE_LIMIT}-step trace limit.`);
        occupations = step.occupations;
        const { halted, result, output, ...details } = step;
        steps.push({
          ...details,
          returned: halted ? preview(JSON.stringify(result)) : null,
          output: preview(output.join("\n")),
        });
      }
    } catch (error) {
      throw new Error(`Program ${program} — ${error instanceof Error ? error.message : "WLS execution failed."}`);
    }
  }
  return { coordinates, initial, steps };
}
