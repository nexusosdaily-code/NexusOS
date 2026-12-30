import type { ActivityState } from "@/components/ui/activity-feedback";

export type WalletActivity = { state: ActivityState; label: string };
type MutationState = { isPending: boolean; isError: boolean; isSuccess: boolean };

// HTTP completion means a request finished, not necessarily that funds settled.
export function receivingActivity(mutation: MutationState, invoice: boolean, paid: boolean): WalletActivity {
  if (mutation.isPending) return { state: "working", label: "Creating invoice" };
  if (mutation.isError) return { state: "error", label: "Invoice request failed" };
  if (paid) return { state: "success", label: "Payment confirmed" };
  if (invoice) return { state: "waiting", label: "Waiting for payment" };
  return { state: "idle", label: "Ready to receive" };
}

export function paymentActivity(mutation: MutationState, result?: { status?: string } | null, reserved = false): WalletActivity {
  if (mutation.isPending) return { state: "working", label: reserved ? "Reserving payment" : "Submitting request" };
  if (mutation.isError) return { state: "error", label: "Request failed—check evidence" };
  if (result?.status === "paid") return { state: "success", label: "Provider reports paid" };
  if (result?.status === "failed") return { state: "error", label: "Payment failed" };
  if (mutation.isSuccess || result) return { state: "waiting", label: reserved ? "Reservation recorded—check evidence" : "Check payment evidence" };
  return { state: "idle", label: "Ready" };
}

export function internalSendActivity(mutation: MutationState): WalletActivity {
  if (mutation.isPending) return { state: "working", label: "Sending" };
  if (mutation.isError) return { state: "error", label: "Send failed" };
  if (mutation.isSuccess) return { state: "success", label: "Transfer recorded" };
  return { state: "idle", label: "Ready" };
}
