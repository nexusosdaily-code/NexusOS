export class WlsFileHttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Retry only signaling, where the server accepts an exact repeat without inserting it again. */
export async function sendWlsSignal(
  send: (signal: AbortSignal) => Promise<unknown>,
  transfer: AbortSignal,
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (transfer.aborted) throw transfer.reason;
    const request = new AbortController();
    const cancel = () => request.abort(transfer.reason);
    transfer.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(() => request.abort(), 3000);
    try {
      const reply = await send(request.signal);
      if ((reply as { ok?: unknown } | null)?.ok !== true) throw new Error("Signaling delivery was not confirmed");
      return;
    } catch (error) {
      if (transfer.aborted || attempt === 2 || (error instanceof WlsFileHttpError && error.status < 500)) throw error;
    } finally {
      clearTimeout(timeout);
      transfer.removeEventListener("abort", cancel);
    }
    await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
  }
}
