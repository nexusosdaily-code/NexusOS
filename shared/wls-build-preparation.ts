import { TEXT_BUILD_PROFILE, type BuildProfile } from "./wls-build-contract";
import { prepareWlsCoreTextBuild } from "./wls-core-text";
import { PORTABLE_CORE_SOURCE_COMPATIBILITY, prepareBuild, preparePortableCoreBuild } from "./wls-build-launch";

export type BuildSourceCompatibility = typeof PORTABLE_CORE_SOURCE_COMPATIBILITY;

/** Request metadata only: not persisted into, or attested by, historical proofs. */
export function assertBuildSourceCompatibility(profile: BuildProfile, version: unknown): asserts version is BuildSourceCompatibility | undefined {
  if (version === undefined) return;
  if (version !== PORTABLE_CORE_SOURCE_COMPATIBILITY)
    throw new Error("Unsupported core source compatibility version");
  if (profile !== "WLS-CORE/1" && profile !== "WLS-CORE-LAUNCH/2")
    throw new Error("Portable core source compatibility requires a core build profile");
}

/** Absent selection must keep the original preparation, bytes and eligibility. */
export function prepareReviewedBuild(profile: BuildProfile, source: string, version?: BuildSourceCompatibility) {
  assertBuildSourceCompatibility(profile, version);
  if (profile === TEXT_BUILD_PROFILE) return prepareWlsCoreTextBuild(source);
  return version === undefined ? prepareBuild(profile, source) :
    preparePortableCoreBuild(profile as Exclude<BuildProfile, "WLS-PY/1">, source, version);
}
