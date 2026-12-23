import { PYTHON_CONSTANTS_SOURCE as constantsSource } from "./wls-python-constants.generated";
import { getBinaryProgramSource } from "./wls-binary-library";
import { BINARY_LIBRARY_RELEASE } from "./wls-binary-library-catalogue";
import { executeBinary } from "./wls-binary-vm";
import { MODULE_IMPORTS, parsePythonModule } from "./wls-python-module";
import type { Instruction } from "./wls-python-module-syntax";

/** Reviewed immutable source commitments. These do not authenticate the host interpreter. */
export const MODULE_DEPENDENCIES = Object.freeze({
  constants: { name: "wnsp_v7.constants", profile: "WLS-PY/2", sha256: "91618e309ed82b8c946fc27ba8c392773f6160181e8ac04f046c3b086dcbdfe3" },
  hashing: { ...BINARY_LIBRARY_RELEASE, program: "binary.sha256", sha256: "4707ac2dd4042c9a87c5c4f328d7b256168b545f1df855a102f9a91b32933088" },
});
export type DependencyEvidence = { name: string; profile: string; version: string; sha256?: string; calls: number; cycles: number; hashedBytes: number };
export interface DependencyHost {
  charge(work?: number): void;
  evidence: Map<string, DependencyEvidence>;
}
/** Snapshot is captured before verification and the same verified string is executed. */
export function moduleDependencies(host: DependencyHost, sources?: { hash: string; constants: string }) {
  const hashSource = sources?.hash ?? getBinaryProgramSource("binary.sha256");
  const constants = sources?.constants ?? constantsSource;
  let verified = false;
  const canonicalHash = (bytes: Uint8Array): string => {
    host.charge(bytes.byteLength + 2);
    const result = executeBinary(hashSource, { input: bytes });
    const name = MODULE_DEPENDENCIES.hashing.name;
    const previous = host.evidence.get(name) ?? { name, profile: BINARY_LIBRARY_RELEASE.executionProfile, version: BINARY_LIBRARY_RELEASE.version,
      sha256: MODULE_DEPENDENCIES.hashing.sha256, calls: 0, cycles: 0, hashedBytes: 0 };
    previous.calls++; previous.cycles += result.trace.length; previous.hashedBytes += result.hashedBytes;
    host.evidence.set(name, previous);
    if (typeof result.value !== "string") throw new Error("Unexpected canonical SHA-256 result");
    return result.value;
  };
  function verify() {
    if (verified) return;
    if (canonicalHash(new TextEncoder().encode(hashSource)) !== MODULE_DEPENDENCIES.hashing.sha256) throw new Error("Canonical hashing source commitment mismatch");
    verified = true;
  }
  return {
    hash(bytes: Uint8Array) { verify(); return canonicalHash(bytes); },
    constants(): Instruction[] {
      verify();
      if (canonicalHash(new TextEncoder().encode(constants)) !== MODULE_DEPENDENCIES.constants.sha256) throw new Error("Constants source commitment mismatch");
      host.evidence.set("wnsp_v7.constants", { name: "wnsp_v7.constants", profile: "WLS-PY/2", version: "1", sha256: MODULE_DEPENDENCIES.constants.sha256, calls: 1, cycles: 0, hashedBytes: 0 });
      return parsePythonModule(constants);
    },
    surface(module: string) {
      if (!Object.prototype.hasOwnProperty.call(MODULE_IMPORTS, module)) throw new Error(`Import is not allowlisted: ${module}`);
      return MODULE_IMPORTS[module];
    },
  };
}
