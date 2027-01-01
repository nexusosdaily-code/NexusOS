import { nip19, verifyEvent, type Event } from "nostr-tools";
import { consumeNostrLoginEvent } from "./nostr-login-policy";

/** A fresh, single-use signature naming this account proves who holds the key. */
export function checkNostrLinkProof(event: unknown, username: string):
  { pubkey: string; npub: string } | { error: string } {
  const signed = event as Event;
  let valid = false;
  try { valid = verifyEvent({ ...signed }); } catch { /* missing or malformed */ }
  if (!valid || signed.content !== `NexusOS link ${username}`) {
    return { error: "Sign the link request with your Nostr key" };
  }
  const refusal = consumeNostrLoginEvent(signed);
  if (refusal) return { error: refusal };
  return { pubkey: signed.pubkey, npub: nip19.npubEncode(signed.pubkey) };
}
