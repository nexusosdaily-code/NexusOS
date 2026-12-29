/** Kind 27235 is the NIP-98 HTTP authentication event our sign-in pages create. */
export const NOSTR_LOGIN_KIND = 27235;
export const NOSTR_LOGIN_URL = "https://wnsp.io";
export const NOSTR_LOGIN_WINDOW_SECONDS = 120;

// Event id -> expiry (seconds). The published app runs as one VM process.
const usedEvents = new Map<string, number>();

/**
 * Check an already signature-verified event was made for signing in here,
 * and consume it so a captured copy cannot sign in a second time.
 * Returns the reason for refusal, or null when accepted.
 */
export function consumeNostrLoginEvent(
  event: { id: string; kind: number; created_at: number; tags: string[][] },
  nowSeconds = Math.floor(Date.now() / 1000),
): string | null {
  const tag = (name: string) => event.tags.find(t => t[0] === name)?.[1];
  if (event.kind !== NOSTR_LOGIN_KIND || tag("u") !== NOSTR_LOGIN_URL || tag("method") !== "POST") {
    return "This Nostr signature was not made for signing in here";
  }
  if (!(Math.abs(nowSeconds - event.created_at) <= NOSTR_LOGIN_WINDOW_SECONDS)) {
    return "Nostr event expired — please try again";
  }
  usedEvents.forEach((expiry, id) => { if (expiry < nowSeconds) usedEvents.delete(id); });
  if (usedEvents.has(event.id)) return "This Nostr sign-in was already used — please try again";
  usedEvents.set(event.id, event.created_at + NOSTR_LOGIN_WINDOW_SECONDS);
  return null;
}
