import { createHash } from "node:crypto";

export type ProbeField = "referer" | "ua";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Preserve the existing counter equivalence rule, not web-origin grouping:
 * first 500 UTF-16 units, case folded only for referrers. This is a pseudonym,
 * not encryption: guessed headers can be tested against these unkeyed hashes.
 * The version lives in field_type, never in attacker-controlled key text.
 */
export function probeCounterKey(field: ProbeField, raw: string): string {
  const prefix = raw.slice(0, 500);
  return digest(`${field}\0${field === "referer" ? prefix.toLowerCase() : prefix}`);
}

export function probeHostname(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Full-value exact matching and the existing referrer hostname/subdomain scope. */
export function probeBlockValue(field: ProbeField, raw: string): string {
  const exact = digest(`${field}\0${field === "referer" ? raw.toLowerCase() : raw}`);
  const host = field === "referer" ? probeHostname(raw) : null;
  return `pb1:${field}:${exact}${host ? `:${digest(`host\0${host}`)}` : ""}`;
}

export function isProbeBlockValue(field: ProbeField, value: string): boolean {
  return (field === "ua"
    ? /^pb1:ua:[a-f0-9]{64}$/
    : /^pb1:referer:[a-f0-9]{64}(?::[a-f0-9]{64})?$/).test(value);
}

/**
 * Interpret stored block tokens only here. A raw header that resembles a token
 * must still be hashed; it cannot impersonate another header's identity.
 * Legacy plaintext blocks are deliberately still supported, without rewriting
 * their historical rows or weakening their exact/hostname match semantics.
 */
export function matchesProbeBlock(
  field: ProbeField, raw: string, blocks: Set<string>, privateBlocks: Set<string> = new Set(),
): boolean {
  const exact = field === "referer" ? raw.toLowerCase() : raw;
  if (blocks.has(exact) || privateBlocks.has(probeBlockValue(field, raw))) return true;
  if (field !== "referer") return false;
  const host = probeHostname(raw);
  if (!host) return false;
  const suffixDigests = new Set<string>();
  const parts = host.split(".");
  for (let i = 0; i < parts.length; i++) {
    suffixDigests.add(digest(`host\0${parts.slice(i).join(".")}`));
  }
  for (const block of privateBlocks) {
    if (isProbeBlockValue(field, block)) {
      const hostDigest = block.split(":")[3];
      if (hostDigest && suffixDigests.has(hostDigest)) return true;
    }
  }
  for (const block of blocks) {
    const legacyHost = probeHostname(block);
    if (legacyHost && (host === legacyHost || host.endsWith("." + legacyHost))) return true;
  }
  return false;
}
