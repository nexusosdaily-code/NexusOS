import { useLayoutEffect, useSyncExternalStore } from "react";

// Multiple media surfaces may overlap. Closing one must not restore floating
// tools over another; every mounted surface owns its own cleanup token.
const surfaces = new Set<symbol>();
const listeners = new Set<() => void>();
const suppressed = () => surfaces.size > 0;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
function notify() {
  for (const listener of listeners) listener();
}

export function useSuppressFloatingTools() {
  useLayoutEffect(() => {
    const token = Symbol("media surface");
    surfaces.add(token);
    notify();
    return () => {
      surfaces.delete(token);
      notify();
    };
  }, []);
}

export function useFloatingToolsSuppressed() {
  return useSyncExternalStore(subscribe, suppressed, () => false);
}
