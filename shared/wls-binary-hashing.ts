import { executeBinary } from "./wls-binary-vm";

export const BINARY_HASH_PACKAGE = Object.freeze({
  name: "@wls/binary-hashing", version: "0.1.0", executionProfile: "WLS-BINARY/1",
  implementation: "WLS source with established host SHA-256", distribution: "local-only",
  externalCapabilities: Object.freeze([] as string[]),
});
/** Real profile source compiled and interpreted on every invocation. */
export const BINARY_HASH_SOURCE = `WLS-BINARY/1
SHA256 ["digest","input"]
RETURN ["digest"]`;

export function hashBinaryWavelength(input: unknown, signal?: AbortSignal) {
  return { package: BINARY_HASH_PACKAGE, ...executeBinary(BINARY_HASH_SOURCE, { input }, { signal }) };
}
