import { COLLECTION_PROFILE, CollectionVMError, compileCollection, executeCollection, COLLECTION_LIMITS } from "./wls-collection-vm";
import { MAP_PROFILE, compileMap, executeMap } from "./wls-map-vm";
import { BINARY_PROFILE, compileBinary, executeBinary } from "./wls-binary-vm";
import { BINARY_PROFILE as BINARY_V2_PROFILE, compileBinary as compileBinaryV2, executeBinary as executeBinaryV2,
  executeBinaryAsync, type BinaryExecutionOptions } from "./wls-binary-v2-vm";
import { STREAM_BINARY_PROFILE, compileStreamingBinary } from "./wls-binary-stream-compiler";

/** Explicit source-header dispatch; unknown profiles fail, never fall back. */
export function executionProfile(source: string) {
  if (typeof source !== "string" || source.length > COLLECTION_LIMITS.sourceLength) {
    throw new CollectionVMError("Library source exceeds its size limit.");
  }
  const header = source.split("\n", 1)[0].trim();
  // Keep legacy compiler diagnostics for unsupported headers.
  if (header !== MAP_PROFILE && header !== COLLECTION_PROFILE && header !== BINARY_PROFILE &&
      header !== BINARY_V2_PROFILE && header !== STREAM_BINARY_PROFILE) compileCollection(source);
  return header;
}
export function compileLibraryProgram(source: string) {
  if (executionProfile(source) === STREAM_BINARY_PROFILE) return compileStreamingBinary(source);
  if (executionProfile(source) === BINARY_V2_PROFILE) return compileBinaryV2(source);
  if (executionProfile(source) === BINARY_PROFILE) return compileBinary(source);
  return executionProfile(source) === MAP_PROFILE ? compileMap(source) : compileCollection(source);
}
export function executeLibraryProgram(source: string, inputs: Readonly<Record<string, unknown>>) {
  if (executionProfile(source) === STREAM_BINARY_PROFILE) {
    throw new CollectionVMError("Streaming programs require the explicit push execution API.");
  }
  if (executionProfile(source) === BINARY_V2_PROFILE) return executeBinaryV2(source, inputs);
  if (executionProfile(source) === BINARY_PROFILE) return executeBinary(source, inputs);
  return executionProfile(source) === MAP_PROFILE ? executeMap(source, inputs) : executeCollection(source, inputs);
}

/** Explicit async binary /2 execution; retained profiles keep their synchronous ABI. */
export async function executeLibraryProgramAsync(source: string, inputs: Readonly<Record<string, unknown>>, options: BinaryExecutionOptions = {}) {
  options.signal?.throwIfAborted();
  if (executionProfile(source) === BINARY_V2_PROFILE) return executeBinaryAsync(source, inputs, options);
  return executeLibraryProgram(source, inputs);
}
