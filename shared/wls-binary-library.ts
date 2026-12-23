import { requireBinaryProgramId } from "./wls-binary-library-catalogue";
import { BINARY_LIBRARY_SOURCES } from "./wls-binary-library-sources.generated";

/** Exact canonical source, with no I/O or execution during loading. */
export function getBinaryProgramSource(id: unknown): string {
  return BINARY_LIBRARY_SOURCES[requireBinaryProgramId(id)];
}
