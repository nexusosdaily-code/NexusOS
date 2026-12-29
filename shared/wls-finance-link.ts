import { verifyFinanceEvidence } from "./internal-finance";
import { portableCanonical, type FinanceProofClaim } from "./wls-portable-proof";

/**
 * Financial counterpart of the build block link. The opening is the random
 * blinding value sealed into the monetary block when the transaction posted;
 * the link proves that this exact signed record is the one that block commits to.
 */
export const FINANCE_LINK_SCHEMA = "wls-finance-block-link/1";
export const FINANCE_LINK_MAX_BYTES = 2048;
const digest = /^[a-f0-9]{64}$/;

export type FinanceLinkBlock = {
  version: 1; blockNumber: number; receiptId: string; commitment: string; previousHash: string; hash: string;
};
export type FinanceBlockLink = { schema: typeof FINANCE_LINK_SCHEMA; opening: string; block: FinanceLinkBlock };

export async function checkFinanceBlockLink(text: string, claim: FinanceProofClaim, record: unknown) {
  if (new TextEncoder().encode(text).length > FINANCE_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let link: FinanceBlockLink;
  try { link = JSON.parse(text); } catch { throw new Error("This is not a readable WLS block-link file."); }
  if (!link || typeof link !== "object" || Object.keys(link).sort().join(",") !== "block,opening,schema" ||
      link.schema !== FINANCE_LINK_SCHEMA || typeof link.opening !== "string" || !digest.test(link.opening) ||
      !link.block || typeof link.block !== "object")
    throw new Error("This is not a supported WLS financial block-link file.");
  if (portableCanonical(link) !== text) throw new Error("The block-link file has an unexpected encoding.");
  if (link.block.receiptId !== claim.receiptId) throw new Error("This block-link file belongs to a different financial receipt.");
  let checked: Awaited<ReturnType<typeof verifyFinanceEvidence>>;
  try {
    checked = await verifyFinanceEvidence({ version: claim.recordVersion, kind: "internal_finance",
      record, nonce: link.opening, block: link.block });
  } catch (error) {
    const message = error instanceof Error && error.message.length < 160 && !error.message.trim().startsWith("[")
      ? error.message : "The block-link file does not match the financial record.";
    throw new Error(message.includes("commitment") ? "This block does not commit to the imported financial proof." : message);
  }
  return { number: link.block.blockNumber, hash: link.block.hash, commitment: link.block.commitment, record: checked.record };
}
