/**
 * Central verification rollout: unsupported external settlement, mining and
 * financial automation are paused in every environment. Existing queued work
 * and held funds are preserved; no automatic refund or retry is authorised.
 */
export function automaticFinancialJobsAllowed(nodeEnv: string | undefined): boolean {
  return false;
}
