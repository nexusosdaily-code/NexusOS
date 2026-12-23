/**
 * Proof and integrity agents on the Coordinator job system.
 *
 * Founder rule: agents only conduct work. These agents prepare, replay and
 * check; they never decide, approve, sign, move money, publish, repair records
 * or change rules. Anything needing a person becomes a fixed prompt code.
 *
 * Shared so the server and the pages show the same plain reasons.
 */
export const PROOF_AGENT = {
  agentId: "proof_agent", displayName: "Proof Agent", band: "AUDIT",
  psiChannel: "Ψ(125,20,H)", channelNm: 545,
} as const;
export const INTEGRITY_AGENT = {
  agentId: "integrity_agent", displayName: "Integrity Agent", band: "AUDIT",
  psiChannel: "Ψ(140,25,V)", channelNm: 560,
} as const;

export const PROOF_JOB_KINDS = { build: "proof_build_precheck", blockLink: "proof_block_link_precheck" } as const;
export const INTEGRITY_JOB_KINDS = {
  ledger: "integrity_ledger_history", receipts: "integrity_chain_receipts", stage0: "integrity_stage0_inventory",
} as const;

export const proofJobKey = (part: "build" | "block_link", receiptId: string) => `proof:${part}:${receiptId.toLowerCase()}`;

/** Person-facing prompts. A prompt never means the agent approved anything. */
export const PERSON_PROMPTS: Record<string, string> = {
  download_checked_proof: "The proof replayed and matched its receipt, exactly as WLS Verifier will check it. Download it when you are ready; the download is your action and is signed only then.",
  download_checked_block_link: "The block-link file was checked against the build receipt the way WLS Verifier checks it. Download it when you are ready.",
  stage0_refresh_approval_needed: "Source or route changes have drifted the founder-accepted Stage 0 inventory. A person must approve a refresh. Nothing was refreshed automatically.",
};

/** Plain reasons for fixed failure codes. Failed checks never alter any record. */
export const CHECK_FAILURE_REASONS: Record<string, string> = {
  program_not_retained: "The compiled program is no longer held by the server (for example after a restart), so the proof could not be pre-checked. Export from the build page to check it there.",
  receipt_not_found: "No matching build receipt was found.",
  receipt_invalid: "The saved build receipt did not pass its own format checks.",
  proof_export_not_configured: "Proof export is not configured in this environment, so no proof could be prepared.",
  receipt_predates_proof_key: "This receipt was recorded before the Preview proof key began, so the Verifier would not accept a proof for it.",
  program_digest_mismatch: "The held program does not match the program recorded in the receipt.",
  program_too_large: "The compiled program exceeds the 256 KiB portable proof limit.",
  replay_mismatch: "Replaying the program in the portable runtime did not reproduce the receipt's cycles and result.",
  replay_failed: "The portable replay of this program did not complete.",
  block_link_unavailable: "This receipt has no checkable public block link.",
  block_link_mismatch: "The public block does not commit to this build receipt the way the Verifier requires.",
  build_chain_needs_review: "The public build block history failed its link and hash checks and needs a person's review.",
  monetary_chain_needs_review: "The monetary receipt block history failed its link and hash checks and needs a person's review.",
  file_chain_needs_review: "The file acknowledgement block history failed its link checks and needs a person's review.",
  ledger_chain_too_long: "A block history is longer than this check reads; it needs extended verification.",
  receipt_evidence_mismatch: "A chain receipt did not pass the same offline checks the Verifier runs.",
  receipt_chain_too_long: "The receipt chain is longer than this audit reads; it needs extended verification.",
  inventory_check_unavailable: "The Stage 0 inventory check could not run here (for example, the source files are not present).",
  handler_error: "The check stopped because of an internal error; it may retry once.",
  handler_timeout: "The check took too long and was stopped.",
  lease_expired: "The agent stopped before finishing (for example, the server restarted); it was recovered or closed.",
  deadline_passed: "The job was not run before its deadline.",
  invalid_reference: "The job held a reference the Coordinator does not accept.",
  unknown_job_kind: "The agent does not recognise this kind of job.",
  held_by_financial_policy: "Held by the financial verification policy.",
};

export const plainCheckReason = (code: string | null | undefined) =>
  code ? CHECK_FAILURE_REASONS[code] ?? "The check did not complete." : null;
export const plainPrompt = (code: string | null | undefined) =>
  code ? PERSON_PROMPTS[code] ?? "A person needs to act before this job continues." : null;

/** What a build owner sees about their own proof pre-check. References only. */
export type BuildProofCheck = {
  status: "waiting" | "running" | "finished" | "failed" | "awaiting_person" | "cancelled";
  prompt: string | null;
  errorCode: string | null;
  durationMs: number | null;
  updatedAt: string;
};
