/**
 * campaign_log.slot originally held a non-negative array index. New records
 * store -(announcementId + 1), so even ID 0 is unambiguous without a migration.
 * IDs are permanent, non-negative integers and must never be recycled.
 */
export function encodeCampaignPosition(announcementId: number): number {
  if (!Number.isInteger(announcementId) || announcementId < 0 || announcementId > 2147483647) {
    throw new Error(`Invalid announcement ID: ${announcementId}`);
  }
  return -(announcementId + 1);
}

/** Resolve to today's array index, not the successor (history also uses this). */
export function resolveCampaignPosition(
  saved: number,
  slots: readonly { id: number }[],
): number {
  if (!Number.isInteger(saved)) return -1;
  if (saved >= 0) {
    // Legacy records have no catalogue version/identity. Retain index semantics;
    // guessing an ID here would silently reinterpret historical data.
    return saved < slots.length ? saved : -1;
  }
  return slots.findIndex(slot => slot.id === -saved - 1);
}
