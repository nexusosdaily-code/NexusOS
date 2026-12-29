/** Never show raw response bodies: an intermediary may return HTML or other text. */
export async function readWifLoginResponse(response: Response): Promise<void> {
  const status = response.status;
  const fallback = status === 403
    ? "Sign-in was denied (HTTP 403). Access has not been granted."
    : status === 429
      ? "Too many sign-in attempts (HTTP 429). Wait before trying again."
      : `Sign-in returned an unreadable response (HTTP ${status}). Access has not been confirmed.`;

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(fallback);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(fallback);
  }
  const result = data as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(
      typeof result.error === "string" && result.error.trim()
        ? result.error.slice(0, 300)
        : fallback,
    );
  }
  // A successful HTTP status alone is not a successful sign-in response.
  if (result.error || !result.user || typeof result.user !== "object" || Array.isArray(result.user)) {
    throw new Error(fallback);
  }
  const user = result.user as Record<string, unknown>;
  if (typeof user.id !== "number" && typeof user.id !== "string") {
    throw new Error(fallback);
  }
}
