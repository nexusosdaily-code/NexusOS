import { randomBytes } from "node:crypto";

export const PENDING_PROBE_ALERT_CAPACITY = 1_000;
export const PENDING_PROBE_ALERT_TTL_MS = 24 * 60 * 60 * 1_000;

type Block = { field: "referer" | "ua"; value: string };

/**
 * Process-local, FIFO callback cache: at most 1,000 opaque identities for 24 h
 * from creation (not last access). Overflow evicts the oldest pending button.
 * A single unref'd timer expires idle entries; take() also checks the deadline
 * in case the event loop delays that timer. No tombstones or per-alert timers.
 * Restart intentionally invalidates all buttons; nothing is persisted here.
 */
export class PendingProbeAlerts {
  private readonly entries = new Map<string, { block: Block; expiresAt: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  get size(): number { return this.entries.size; }
  keys() { return this.entries.keys(); }
  *values() { for (const entry of this.entries.values()) yield entry.block; }

  add(block: Block): string {
    const now = Date.now();
    this.prune(now);
    while (this.entries.size >= PENDING_PROBE_ALERT_CAPACITY) {
      this.entries.delete(this.entries.keys().next().value!);
    }
    // 32 hex chars + "blk_" stays below Telegram's 64-byte limit. Fresh
    // cryptographic IDs prevent old/restarted buttons from targeting new data.
    let id: string;
    do { id = randomBytes(16).toString("hex"); } while (this.entries.has(id));
    this.entries.set(id, { block, expiresAt: now + PENDING_PROBE_ALERT_TTL_MS });
    this.schedule();
    return id;
  }

  take(id: string): Block | undefined {
    const entry = this.entries.get(id);
    this.entries.delete(id); // Claim synchronously, before any async DB work.
    this.prune(Date.now());
    this.schedule();
    return entry && entry.expiresAt > Date.now() ? entry.block : undefined;
  }

  delete(id: string): void {
    this.entries.delete(id);
    this.schedule();
  }

  clear(): void {
    this.entries.clear();
    this.schedule();
  }

  private prune(now: number): void {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id);
    }
  }

  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.entries.size) return;
    let deadline = Infinity;
    for (const entry of this.entries.values()) deadline = Math.min(deadline, entry.expiresAt);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.prune(Date.now());
      this.schedule();
    }, Math.max(0, deadline - Date.now()));
    this.timer.unref?.();
  }
}
