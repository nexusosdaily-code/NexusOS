import { EXTENDED_BUILD_PROFILE, EXTENDED_BUILD_SOURCE_BYTES } from "../../shared/wls-build-contract";

/** Substantive parsed source near 128 KiB: hundreds of independently compiled string assignments. */
export function maximumBuildSource(limit = EXTENDED_BUILD_SOURCE_BYTES) {
  let source = `${EXTENDED_BUILD_PROFILE}\n`;
  for (let i = 0; i < 480; i++) source += `sample${i} := "${"λ".repeat(125)}"\n`;
  source += "emit 6 * 7\n";
  return source + "//" + "x".repeat(limit-new TextEncoder().encode(source).length-2);
}
