// Fixture-only handoff gate. The production job still creates its real worker,
// owns its timer and terminates it. Never alter timers or manufacture a result
// here; sensitivity mutations belong only to the disposable Vite build.
export function holdNextLabRequest(kind: "lab" | "source" = "lab") {
  const nativePost = Worker.prototype.postMessage;
  const nativeTerminate = Worker.prototype.terminate;
  let held: { worker: Worker; message: unknown; startedAt: number } | undefined;
  let alertClearedAt: number | undefined;
  let timeoutAt: number | undefined;
  const observer = new MutationObserver(() => {
    if (!held) return;
    const scope = document.querySelector(kind === "source"
      ? '[aria-labelledby="source-heading"]' : '[aria-labelledby="data-heading"]');
    if (!scope) return;
    const hasTimeout = [...scope.querySelectorAll('[role="alert"]')].some(alert =>
      alert.textContent?.includes("Execution exceeded the 10-second deadline."));
    // A prior run's alert may still be mounted when this gate is installed.
    // Require an observed clear after this request before accepting a new alert.
    if (!hasTimeout) {
      alertClearedAt ??= performance.now();
    } else if (alertClearedAt !== undefined) {
      timeoutAt = performance.now();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  Worker.prototype.postMessage = function(message: any, ...rest: any[]) {
    if (message?.kind !== kind) return Reflect.apply(nativePost, this, [message, ...rest]);
    if (held) throw new Error("Only one held Lab request is allowed");
    held = { worker: this, message, startedAt: performance.now() };
    Worker.prototype.postMessage = nativePost;
  };
  return {
    dispose() {
      observer.disconnect();
      Worker.prototype.postMessage = nativePost;
      // Explicit cleanup after the verdict, not evidence of production shutdown.
      if (held) nativeTerminate.call(held.worker);
    },
    deliver() {
      if (!held) throw new Error("No native Lab request was held");
      nativePost.call(held.worker, held.message);
    },
    elapsed() {
      if (!held) throw new Error("No native Lab request was held");
      return performance.now() - held.startedAt;
    },
    timing() {
      return { startedAt: held?.startedAt, alertClearedAt, timeoutAt };
    },
    timeoutElapsed() {
      if (!held || timeoutAt === undefined) throw new Error("Production timeout UI was not observed");
      return timeoutAt - held.startedAt;
    },
  };
}
