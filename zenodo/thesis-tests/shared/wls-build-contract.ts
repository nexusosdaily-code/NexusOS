import { VM_MAX_SOURCE_LENGTH } from "./vm-security";

export const EXTENDED_BUILD_PROFILE = "WLS-CORE-LAUNCH/2";
/** Opt-in pure profile with bounded windowed text reading (shared/wls-core-text.ts). */
export const TEXT_BUILD_PROFILE = "WLS-CORE-TEXT/1";
export const BUILD_PROFILES = ["WLS-PY/1", "WLS-CORE/1", EXTENDED_BUILD_PROFILE, TEXT_BUILD_PROFILE] as const;
export type BuildProfile = typeof BUILD_PROFILES[number];
export const BUILD_SOURCE_BYTES = VM_MAX_SOURCE_LENGTH;
export const EXTENDED_BUILD_SOURCE_BYTES = 128 * 1024;
export const BUILD_BODY_LIMIT = 800 * 1024; // Maximum JSON escaping plus the manifest.
export const BUILD_ASSET_BYTES = 16 * 1024 * 1024; // Per build total, not per VM input.
export const BUILD_ASSET_COUNT = 4;
export const BUILD_ASSET_OWNER_BYTES = 64 * 1024 * 1024;
export const BUILD_ASSET_OWNER_COUNT = 16;
export const BUILD_DIGEST = /^[0-9a-f]{64}$/;
export const BUILD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const WLS_BUILD_SAMPLE = `WLS-CORE/1
field double(value) {
  collapse(value * 2)
}
print(double(21))`;
export const extendedBuildSample = WLS_BUILD_SAMPLE.replace("WLS-CORE/1", EXTENDED_BUILD_PROFILE);
export const hasExtendedBuildHeader = (source: string) => source.startsWith(`${EXTENDED_BUILD_PROFILE}\n`) ||
  source.startsWith(`${EXTENDED_BUILD_PROFILE}\r\n`);
export const sourceBytesForBuild = (profile: BuildProfile) =>
  profile === EXTENDED_BUILD_PROFILE ? EXTENDED_BUILD_SOURCE_BYTES : BUILD_SOURCE_BYTES;
export function assertExtendedBuildSource(source: string) {
  if (!hasExtendedBuildHeader(source) || source.length > EXTENDED_BUILD_SOURCE_BYTES ||
      new TextEncoder().encode(source).length > EXTENDED_BUILD_SOURCE_BYTES)
    throw new Error("Extended launch requires an explicit WLS-CORE-LAUNCH/2 header and at most 128 KiB of UTF-8 source.");
}
export type BuildAssetBinding = { id: string; size: number; digest: string };
export type BuildAssetEvidence = { size: number; digest: string; disposition: "attached_not_consumed" };
export function isBuildAssetBinding(value: unknown): value is BuildAssetBinding {
  const item = value as Partial<BuildAssetBinding> | null;
  return !!item && typeof item.id === "string" && BUILD_ID.test(item.id) &&
    typeof item.size === "number" && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= BUILD_ASSET_BYTES &&
    typeof item.digest === "string" && BUILD_DIGEST.test(item.digest);
}
export function hasValidBuildAssets(assets: readonly BuildAssetBinding[]) {
  return assets.length <= BUILD_ASSET_COUNT && assets.every(isBuildAssetBinding) &&
    new Set(assets.map(a => a.id)).size === assets.length && assets.reduce((n,a) => n + a.size, 0) <= BUILD_ASSET_BYTES;
}

export interface BuildReceipt {
  id: string;
  profile: BuildProfile;
  cycles: number;
  programDigest: string;
  resultDigest: string;
  recordedAt: string;
  inclusion: "private" | "included" | "unavailable";
  publicBlockId: string | null;
  blockLinkAvailable?: true;
  assets?: BuildAssetEvidence[];
}
// Keep private IDs out of page requests and referrers. API reads still check the owner.
export const buildReceiptUrl = (id: string) => `/nexus-explorer?view=mine#build=${encodeURIComponent(id)}`;
export const encodeBuildProgram = (profile: BuildProfile, instructions: unknown[]) =>
  JSON.stringify({ profile, instructions });
