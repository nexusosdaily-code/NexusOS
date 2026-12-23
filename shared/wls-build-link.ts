import { portableCanonical, portableDigest } from "./wls-portable-proof";
import type { BuildProfile } from "./wls-build-contract";

// Exact-receipt linkage only. A matching envelope is not an independently trusted chain tip.
export const BUILD_BLOCK_PREFIX = "NEXUS_WLS_BUILD_V1:";
export const BUILD_LINK_SCHEMA = "wls-build-block-link/1";
export const BUILD_LINK_MAX_BYTES = 2048;
const digest = /^[a-f0-9]{64}$/;
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
type Block = { number: number; receiptId: string; previousHash: string; commitment: string; hash: string };
export type BuildBlock = Block & ({ version: 1 } | { version: 2; proofCommitment: string });
export type LinkedBuildBlock = Extract<BuildBlock, { version: 2 }>;
export type BuildLinkClaim = {
  receiptTag: string; profile: BuildProfile; programDigest: string; resultDigest: string; cycles: number; recordedAt: string;
};
export type BuildBlockLink = { schema: typeof BUILD_LINK_SCHEMA; opening: string; block: LinkedBuildBlock };

export function buildBlockHashInput(block: Omit<Block, "hash"> & ({ version: 1 } | { version: 2; proofCommitment: string })) {
  const fields = [BUILD_BLOCK_PREFIX, block.version, block.number, block.receiptId, block.previousHash, block.commitment];
  return JSON.stringify(block.version === 2 ? [...fields, block.proofCommitment] : fields);
}

export function buildLinkCommitmentInput(claim: BuildLinkClaim, opening: string) {
  return JSON.stringify(["NEXUS_WLS_BUILD_LINK_V1", claim.receiptTag, opening, claim.profile,
    claim.programDigest, claim.resultDigest, claim.cycles, claim.recordedAt]);
}

export function hasBuildBlockShape(value: unknown): value is BuildBlock {
  const b = value as Partial<Block> & {version?: unknown; proofCommitment?: unknown} | null;
  return !!b && typeof b === "object" && (b.version === 1 || b.version === 2) &&
    Object.keys(b).sort().join(",") === (b.version === 1 ? "commitment,hash,number,previousHash,receiptId,version" :
      "commitment,hash,number,previousHash,proofCommitment,receiptId,version") &&
    typeof b.number === "number" && Number.isSafeInteger(b.number) && b.number >= 0 && b.number <= 2147483647 &&
    typeof b.receiptId === "string" && id.test(b.receiptId) &&
    [b.hash, b.previousHash, b.commitment, ...(b.version === 2 ? [b.proofCommitment] : [])]
      .every(value => typeof value === "string" && digest.test(value));
}

export async function checkBuildBlockLink(text: string, claim: BuildLinkClaim) {
  if (new TextEncoder().encode(text).length > BUILD_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let link: BuildBlockLink;
  try { link = JSON.parse(text); } catch { throw new Error("This is not a readable WLS block-link file."); }
  if (!link || typeof link !== "object" || Object.keys(link).sort().join(",") !== "block,opening,schema" ||
      link.schema !== BUILD_LINK_SCHEMA || typeof link.opening !== "string" || !digest.test(link.opening) ||
      !hasBuildBlockShape(link.block) || link.block.version !== 2) throw new Error("This is not a supported WLS block-link file.");
  if (portableCanonical(link) !== text) throw new Error("The block-link file has an unexpected encoding.");
  if (await portableDigest(buildBlockHashInput(link.block)) !== link.block.hash) throw new Error("The block does not match its recorded hash.");
  if (await portableDigest(buildLinkCommitmentInput(claim, link.opening)) !== link.block.proofCommitment)
    throw new Error("This block does not commit to the imported build proof.");
  return {number: link.block.number, hash: link.block.hash, commitment: link.block.proofCommitment};
}
