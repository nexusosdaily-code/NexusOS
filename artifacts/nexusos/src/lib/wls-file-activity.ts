import type { WlsFileOperation } from "@shared/wls-file-execution";
import type { WlsLocalFile } from "@/hooks/use-wls-file-workflow";
import type { ActivityState } from "@/components/ui/activity-feedback";
import { fileActivity, senderRequestStatus } from "@shared/wls-file-status-rule";

// Stage 3: the status rule is authored in WavelengthScript (shared/wls-file-status-rule.ts).
// The previous TypeScript rule is retained there for rollback.
export function wlsFileActivity(operation: WlsFileOperation, local?: WlsLocalFile): { state: ActivityState; label: string } {
  return fileActivity(operation, local);
}

export function wlsSenderRequestStatus(operation: WlsFileOperation, local?: WlsLocalFile) {
  return senderRequestStatus(operation, local);
}
