import { STREAM_BINARY_PROFILE, streamFail } from "./wls-binary-stream-compiler";

/** A distinct local source release; neither a registry upload nor native WLS crypto. */
export const STREAM_LIBRARY_RELEASE = Object.freeze({
  name: "@wls/streaming-hashing", version: "0.1.0", executionProfile: STREAM_BINARY_PROFILE,
});
export const STREAM_PROGRAM_IDS = Object.freeze(["stream.sha256"] as const);
export type StreamProgramId = typeof STREAM_PROGRAM_IDS[number];
export function isStreamProgramId(id: unknown): id is StreamProgramId {
  return id === "stream.sha256";
}
export function requireStreamProgramId(id: unknown): StreamProgramId {
  if (!isStreamProgramId(id)) return streamFail("Unknown streaming library program.");
  return id;
}

// Browser/Node-safe embedded copy. Tests require byte equality with the .wls source.
const source = 'WLS-BINARY-STREAM/1\nSHA256_STREAM ["digest","input"]\nRETURN ["digest"]\n';
export function getStreamProgramSource(id: unknown): string {
  requireStreamProgramId(id);
  return source;
}
