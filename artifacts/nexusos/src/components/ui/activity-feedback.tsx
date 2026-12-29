import { CheckCircle2, Circle, CircleX, Clock3, LoaderCircle, ScanSearch } from "lucide-react";
import type { HTMLAttributes } from "react";

export type ActivityState = "idle" | "waiting" | "working" | "verifying" | "success" | "error";

export const activityClassName = "activity-control";

export function activityAttributes(state: ActivityState): {
  "data-activity": ActivityState;
  "aria-busy": boolean;
} {
  return {
    "data-activity": state,
    "aria-busy": state === "working" || state === "verifying",
  };
}

const stateLabels: Record<ActivityState, string> = {
  idle: "Ready",
  waiting: "Waiting",
  working: "Working",
  verifying: "Verifying",
  success: "Complete",
  error: "Failed",
};

const icons = {
  idle: Circle,
  waiting: Clock3,
  working: LoaderCircle,
  verifying: ScanSearch,
  success: CheckCircle2,
  error: CircleX,
};

type ActivityIndicatorProps = {
  state: ActivityState;
  label?: string;
  compact?: boolean;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children">;

export function ActivityIndicator({ state, label, compact = false, className = "", ...props }: ActivityIndicatorProps) {
  const Icon = icons[state];
  return (
    <span
      {...props}
      {...activityAttributes(state)}
      aria-busy={undefined}
      className={`activity-feedback${compact ? " activity-feedback--compact" : ""}${className ? ` ${className}` : ""}`}
      role="status"
      aria-live="polite"
    >
      <Icon className={`activity-feedback__icon${state === "working" || state === "verifying" ? " activity-feedback__icon--active" : ""}`} aria-hidden="true" />
      <span>{label ?? stateLabels[state]}</span>
    </span>
  );
}
