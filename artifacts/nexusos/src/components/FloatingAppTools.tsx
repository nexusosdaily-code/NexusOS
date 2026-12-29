import type { ReactNode } from "react";
import { useFloatingToolsSuppressed } from "@/lib/floating-tools-visibility";

export function FloatingAppTools({ children }: { children: ReactNode }) {
  const hidden = useFloatingToolsSuppressed();
  // Preserve an open guide's state while removing both visual and keyboard
  // interference. Inline display prevents utility styles overriding [hidden].
  return <div data-testid="floating-app-tools" hidden={hidden} inert={hidden}
    style={hidden ? { display: "none" } : undefined}>{children}</div>;
}
