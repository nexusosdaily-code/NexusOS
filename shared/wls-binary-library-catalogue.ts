import { BINARY_PROFILE, binaryFail } from "./wls-binary-compiler";

/** Repository-local callable source release, not a published binary package. */
export const BINARY_LIBRARY_RELEASE = Object.freeze({
  name: "@wls/binary-hashing", version: "0.1.0", executionProfile: BINARY_PROFILE,
});
export const BINARY_PROGRAM_FILES = Object.freeze({
  "binary.sha256": "0.1.0/sha256.wls",
} as const);
export type BinaryProgramId = keyof typeof BINARY_PROGRAM_FILES;
export const BINARY_PROGRAM_IDS = Object.freeze(Object.keys(BINARY_PROGRAM_FILES) as BinaryProgramId[]);
export function isBinaryProgramId(id: unknown): id is BinaryProgramId {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(BINARY_PROGRAM_FILES, id);
}
export function requireBinaryProgramId(id: unknown): BinaryProgramId {
  if (!isBinaryProgramId(id)) return binaryFail("Unknown binary library program.");
  return id;
}
