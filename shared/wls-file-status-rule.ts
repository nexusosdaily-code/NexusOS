/**
 * Stage 3 migration 3 — WLS Files delivery status messages, authored in WLS.
 *
 * The rule that chooses the status shown for a file request (and the sender's
 * advice text) lives in the WLS-CORE/1 source below and runs in the bounded
 * project VM. The TypeScript here is a host adapter only: it reduces a request
 * to plain status facts, invokes the field and checks the returned shape.
 *
 * Privacy: only status flags, the request state word and the local status text
 * enter the VM. File names, contents, digests, wave addresses, receipt IDs and
 * wallet details do not. Display-only; sending, verification and receipts are
 * unchanged. The previous TypeScript rule is kept as `legacyFileActivity` and
 * `legacySenderRequestStatus` for differential tests and instant rollback.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram, type CoreValue } from "./wls-core-runtime";
import type { WlsFileOperation } from "./wls-file-execution";

export type FileActivityState = "idle" | "working" | "verifying" | "waiting" | "success" | "error";
export type FileStatusOperation = Pick<WlsFileOperation, "state" | "acceptedAt" | "verifiedAt" | "acknowledgedAt">;
export type FileStatusLocal = { status: string; verified?: boolean; failed?: boolean; verifying?: boolean; reconnecting?: boolean };
export type FileActivity = { state: FileActivityState; label: string };
export type SenderRequestStatus = { label: string; detail?: string };

export const FILE_STATUS_RULE_SOURCE = `WLS-CORE/1
field activity(f) {
resonate when f.state == "cancelled" {
collapse { state: "idle", label: "Cancelled" }
}
resonate when f.state == "included" {
collapse { state: "success", label: "Receipt included" }
}
resonate when f.state == "receipted" {
collapse { state: "success", label: "Receipt saved" }
}
resonate when f.acknowledgedAt or f.state == "acknowledged" {
collapse { state: "success", label: "Recipient acknowledged" }
}
resonate when f.failed {
collapse { state: "error", label: f.status }
}
resonate when f.verifiedAt or f.verified or f.state == "verified" {
collapse { state: "waiting", label: "Verified—awaiting acknowledgement" }
}
resonate when f.verifying {
collapse { state: "verifying", label: "Verifying file" }
}
resonate when f.reconnecting {
collapse { state: "working", label: "Reconnecting · Keep both tabs open" }
}
resonate when f.status == "transferring" {
collapse { state: "working", label: "Transferring" }
}
resonate when f.status == "connecting" {
collapse { state: "working", label: "Connecting" }
}
resonate when f.state == "requested" {
collapse { state: "waiting", label: "Waiting for acceptance" }
}
collapse { state: "waiting", label: "Waiting for peer connection" }
}
field sender(f) {
a := activity(f)
resonate when f.state == "cancelled" {
label := "Cancelled before acknowledgement"
resonate when !f.verifiedAt {
label := "Cancelled before delivery was verified"
}
resonate when !f.acceptedAt {
label := "Cancelled before acceptance"
}
collapse { label: label, detail: "To retry, select a file and authorise a new request. If you used QR, get a fresh code first." }
}
resonate when a.state == "error" {
collapse { label: a.label, detail: "Delivery is not confirmed. Check File operations before starting another request." }
}
resonate when f.state == "requested" {
collapse { label: "Request created · Waiting for acceptance", detail: "The recipient must accept in File operations. Keep this sender tab open so it can send the selected file." }
}
resonate when f.state == "accepted" and !f.verified {
label := "Accepted · Waiting for peer connection"
resonate when f.status == "transferring" {
label := "Transferring · Not yet verified"
}
resonate when f.verifying {
label := "Recipient verifying the file"
}
resonate when f.reconnecting and !f.verifying {
label := a.label
}
collapse { label: label, detail: "Keep WLS Files open on both devices. Acceptance does not confirm delivery." }
}
collapse { label: a.label }
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const FILE_STATUS_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

// ── Previous TypeScript implementation, unchanged. Reference and rollback only. ──
export function legacyFileActivity(operation: FileStatusOperation, local?: FileStatusLocal): FileActivity {
  if (operation.state === "cancelled") return { state: "idle", label: "Cancelled" };
  if (operation.state === "included") return { state: "success", label: "Receipt included" };
  if (operation.state === "receipted") return { state: "success", label: "Receipt saved" };
  if (operation.acknowledgedAt || operation.state === "acknowledged") return { state: "success", label: "Recipient acknowledged" };
  if (local?.failed) return { state: "error", label: local.status };
  if (operation.verifiedAt || local?.verified || operation.state === "verified") return { state: "waiting", label: "Verified—awaiting acknowledgement" };
  if (local?.verifying) return { state: "verifying", label: "Verifying file" };
  if (local?.reconnecting) return { state: "working", label: "Reconnecting · Keep both tabs open" };
  if (local?.status === "transferring") return { state: "working", label: "Transferring" };
  if (local?.status === "connecting") return { state: "working", label: "Connecting" };
  return { state: "waiting", label: operation.state === "requested" ? "Waiting for acceptance" : "Waiting for peer connection" };
}

export function legacySenderRequestStatus(operation: FileStatusOperation, local?: FileStatusLocal): SenderRequestStatus {
  const activity = legacyFileActivity(operation, local);
  if (operation.state === "cancelled") return {
    label: !operation.acceptedAt ? "Cancelled before acceptance" : !operation.verifiedAt ? "Cancelled before delivery was verified" : "Cancelled before acknowledgement",
    detail: "To retry, select a file and authorise a new request. If you used QR, get a fresh code first.",
  };
  if (activity.state === "error") return {
    label: activity.label,
    detail: "Delivery is not confirmed. Check File operations before starting another request.",
  };
  if (operation.state === "requested") return {
    label: "Request created · Waiting for acceptance",
    detail: "The recipient must accept in File operations. Keep this sender tab open so it can send the selected file.",
  };
  if (operation.state === "accepted" && !local?.verified) return {
    label: local?.reconnecting && !local.verifying ? activity.label : local?.verifying ? "Recipient verifying the file" : local?.status === "transferring" ? "Transferring · Not yet verified" : "Accepted · Waiting for peer connection",
    detail: "Keep WLS Files open on both devices. Acceptance does not confirm delivery.",
  };
  return { label: activity.label };
}

// ── Host adapter ──────────────────────────────────────────────────────────────
const MAX_TEXT = 4096;
const ACTIVITY_STATES: readonly string[] = ["idle", "working", "verifying", "waiting", "success", "error"];

/**
 * Plain status facts for the VM, or null when the input is outside the shape the
 * WLS rule accepts (non-text state/status or over-long text); those stay on the
 * previous rule, as recorded in the migration ledger.
 */
export function fileStatusFacts(operation: FileStatusOperation, local?: FileStatusLocal): Record<string, CoreValue> | null {
  if (typeof operation?.state !== "string" || operation.state.length > MAX_TEXT) return null;
  if (local !== undefined && (local === null || typeof local.status !== "string" || local.status.length > MAX_TEXT)) return null;
  return {
    state: operation.state,
    acceptedAt: Boolean(operation.acceptedAt),
    verifiedAt: Boolean(operation.verifiedAt),
    acknowledgedAt: Boolean(operation.acknowledgedAt),
    status: local ? local.status : "",
    failed: Boolean(local?.failed),
    verified: Boolean(local?.verified),
    verifying: Boolean(local?.verifying),
    reconnecting: Boolean(local?.reconnecting),
  };
}

let program: CoreProgram | null = null;
function invoke(name: "activity" | "sender", facts: Record<string, CoreValue>) {
  program ??= compileWlsCore(FILE_STATUS_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name, args: [facts] } });
  vm.run();
  if (vm.error) throw new Error(`WLS file status rule failed: ${vm.error}`);
  const r = vm.result;
  if (r === null || typeof r !== "object" || Array.isArray(r)) throw new Error("WLS file status rule returned an unexpected value");
  return { r, cycles: vm.cycleCount };
}

/** Runs the WLS activity field directly. Throws on any VM or shape failure. */
export function runWlsFileActivity(facts: Record<string, CoreValue>): FileActivity & { cycles: number } {
  const { r, cycles } = invoke("activity", facts);
  if (Object.keys(r).length !== 2 || typeof r.state !== "string" || !ACTIVITY_STATES.includes(r.state) || typeof r.label !== "string")
    throw new Error("WLS file activity returned an unexpected value");
  return { state: r.state as FileActivityState, label: r.label, cycles };
}

/** Runs the WLS sender field directly. Throws on any VM or shape failure. */
export function runWlsSenderStatus(facts: Record<string, CoreValue>): SenderRequestStatus & { cycles: number } {
  const { r, cycles } = invoke("sender", facts);
  const keys = Object.keys(r);
  if (typeof r.label !== "string" || !(keys.length === 1 || (keys.length === 2 && typeof r.detail === "string")))
    throw new Error("WLS sender status returned an unexpected value");
  return keys.length === 2 ? { label: r.label, detail: r.detail as string, cycles } : { label: r.label, cycles };
}

export function fileActivity(operation: FileStatusOperation, local?: FileStatusLocal): FileActivity {
  const facts = FILE_STATUS_RULE_IMPLEMENTATION === "wls" ? fileStatusFacts(operation, local) : null;
  if (!facts) return legacyFileActivity(operation, local);
  const { state, label } = runWlsFileActivity(facts);
  return { state, label };
}

export function senderRequestStatus(operation: FileStatusOperation, local?: FileStatusLocal): SenderRequestStatus {
  const facts = FILE_STATUS_RULE_IMPLEMENTATION === "wls" ? fileStatusFacts(operation, local) : null;
  if (!facts) return legacySenderRequestStatus(operation, local);
  const { cycles: _cycles, ...result } = runWlsSenderStatus(facts);
  return result;
}
