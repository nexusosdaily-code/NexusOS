/** Deliberately code-closed. No environment variable, admin flag, request field
 * or provider balance can open spending. A later exact founder approval must
 * separately review the live funding adapter, custody and fee/obligation budget. */
export function assertNewExternalSpendingApproved(): void {
  throw Object.assign(new Error("New external reservations are closed pending exact founder approval and independently verified Bitcoin funding"), {
    status: 423, code: "EXTERNAL_FUNDING_REVIEW_REQUIRED",
  });
}
