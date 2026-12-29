import { transpileToWLS, type SupportedLang } from "./lang-transpiler";
import {
  compilePythonWavelength, translatePython, PYTHON_SUBSET_VERSION,
  PYTHON_SUBSET_DESCRIPTION, PythonSubsetError,
} from "@shared/wavelength-python";
import { executePythonWavelength } from "@shared/wavelength-python-vm";
import { BROWSER_VM_MAX_INSTRUCTIONS, VM_MAX_CYCLES, VM_MAX_SOURCE_LENGTH } from "@shared/vm-security";
import { translateJavaScript, compileJavaScriptWavelength, JAVASCRIPT_PROFILE, JAVASCRIPT_DESCRIPTION, JavaScriptSubsetError } from "@shared/wavelength-javascript";
import { executeJavaScriptWavelength } from "@shared/wavelength-javascript-vm";
import { CollectionVMError, MAP_LIMITS } from "@shared/wls-library-compiler";
import { mapSourceCharacters, renderSourceCharacterWLS, SourceCharacterError } from "@shared/wls-source-characters";

export class ConversionInputError extends Error {}

function buildCharacterMap(source: string) {
  try {
    const map = mapSourceCharacters(source);
    return {
      profile: map.profile,
      base_profile: map.baseProfile,
      character_count: map.characterCount,
      byte_count: map.byteCount,
      line_count: map.lineCount,
      wls: renderSourceCharacterWLS(source),
    };
  } catch (error) {
    if (error instanceof SourceCharacterError) {
      throw new ConversionInputError(error.message);
    }
    throw error;
  }
}

/** Pure conversion boundary. Never calls host Python, services or financial VMs. */
export function convertSource(source: string, language: SupportedLang, name?: string, execute = false) {
  if (execute && language !== "python" && language !== "javascript") {
    throw new ConversionInputError("Execution is available only for the documented Python and JavaScript subsets.");
  }
  const characterMap = buildCharacterMap(source);
  if (language !== "python" && language !== "javascript") {
    return { ...transpileToWLS(source, language, name), characterMap, executionProfile: null, execution: null };
  }
  try {
    const javascript = language === "javascript";
    const wls = javascript ? translateJavaScript(source) : translatePython(source);
    const instructions = javascript ? compileJavaScriptWavelength(wls) : compilePythonWavelength(wls);
    // Explicit opt-in: compile-only requests never run the program.
    const result = execute ? (javascript ? executeJavaScriptWavelength(wls) : executePythonWavelength(wls)) : null;
    return {
      wls, characterMap, executionMode: javascript ? "javascript_subset" : "python_subset",
      executionProfile: javascript ? JAVASCRIPT_PROFILE : PYTHON_SUBSET_VERSION, executable: true,
      diagnostics: [
        javascript ? JAVASCRIPT_DESCRIPTION : PYTHON_SUBSET_DESCRIPTION,
        `Executable only in the ${javascript ? JAVASCRIPT_PROFILE : PYTHON_SUBSET_VERSION} pure engine, not the contract VM. No external effects.`,
      ],
      manifest: null, opcodeCount: instructions.length, spectralAddress: null,
      execution: result ? {
        output: result.output, cycles: result.cycles,
        ...("nativeOperations" in result ? { native_operations: result.nativeOperations } : {}),
      } : null,
      limits: {
        source_characters: 20000,
        bytecode_characters: VM_MAX_SOURCE_LENGTH,
        instructions: BROWSER_VM_MAX_INSTRUCTIONS,
        cycles: VM_MAX_CYCLES,
        ...(javascript ? { map_entries: MAP_LIMITS.entries, map_key_characters: MAP_LIMITS.keyLength,
          map_value_characters: MAP_LIMITS.valueLength, live_memory_bytes: MAP_LIMITS.memoryBytes } : {}),
      },
    };
  } catch (error) {
    if (error instanceof PythonSubsetError || error instanceof JavaScriptSubsetError || error instanceof CollectionVMError ||
        (error instanceof Error && /^Program exceeds the (?:64 KB source limit|2048 instruction browser safety limit)$/.test(error.message))) {
      throw new ConversionInputError(error.message);
    }
    throw error;
  }
}
