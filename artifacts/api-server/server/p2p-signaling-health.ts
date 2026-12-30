const BUCKET_MS = 5 * 60_000;
const RETENTION_MS = 2 * BUCKET_MS;

const OUTCOMES = [
  "ready_sent",
  "handshake_rejected",
  "not_ready",
  "session_check_rejected",
  "session_check_unavailable",
  "session_ended",
  "signaling_limit",
  "transport_disconnected",
] as const;

export type P2PSignalingOutcome = typeof OUTCOMES[number];
const emptyCounts = () => Object.fromEntries(OUTCOMES.map(outcome => [outcome, 0])) as Record<P2PSignalingOutcome, number>;

/** Process-local counts only: never accept a request, socket, payload, or error. */
export function createP2PSignalingHealth() {
  const started = performance.now();
  let bucket = 0;
  let current = emptyCounts();
  let previous = emptyCounts();
  let stopped = false;
  function rotate() {
    const next = Math.floor((performance.now() - started) / BUCKET_MS);
    if (next <= bucket) return;
    previous = next === bucket + 1 ? current : emptyCounts();
    current = emptyCounts();
    bucket = next;
  }
  const timer = setInterval(rotate, BUCKET_MS);
  timer.unref();

  return {
    record(outcome: P2PSignalingOutcome) {
      if (stopped || !OUTCOMES.includes(outcome)) return;
      rotate();
      current[outcome] = Math.min(Number.MAX_SAFE_INTEGER, current[outcome] + 1);
    },
    snapshot() {
      rotate();
      const counts = emptyCounts();
      for (const outcome of OUTCOMES) {
        counts[outcome] = Math.min(Number.MAX_SAFE_INTEGER, current[outcome] + previous[outcome]);
      }
      return { maxRetentionMs: RETENTION_MS, counts };
    },
    close() {
      stopped = true;
      clearInterval(timer);
      current = emptyCounts();
      previous = emptyCounts();
    },
  };
}
