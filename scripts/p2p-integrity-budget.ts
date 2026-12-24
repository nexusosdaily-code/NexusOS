const MAX_BYTES = 256 * 1024 * 1024;

/**
 * Local headless RTC control took ~191 s for 256 MiB without any WLS code.
 * Keep the original three-minute floor, plus one second/MiB and a minute
 * of setup allowance for larger inputs. This is not a production timeout
 * or a performance guarantee. The fixture also enforces a progress deadline.
 */
export function nativeP2PDeadlineMs(size: number): number {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) {
    throw new Error("Invalid native P2P audit size");
  }
  return Math.max(180_000, 60_000 + Math.ceil(size / (1024 * 1024)) * 1000);
}
