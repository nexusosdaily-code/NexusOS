// A private message locked on the sender's device. The same text is sealed twice
// with the Wave Vault keys and WLS_PQ_ENVELOPE/2 (X-Wing + AES-256-GCM + ML-DSA-65):
// one copy for the recipient and one for the sender. The server stores only this.
import {
  openPqV2Envelope, sealPqV2Envelope, toPqV2PublicBundle, verifyPqV2EnvelopeOuter,
  type PqV2DeviceIdentity, type PqV2DevicePublicBundle, type SignedPqV2Envelope,
} from "./wls-pq-envelope-v2";

export const LOCKED_MESSAGE_PREFIX = "WLS_LOCKED_MESSAGE/1:";
export const MAX_PRIVATE_MESSAGE_CHARS = 4000;
/** Two sealed copies of the longest message fit comfortably inside this. */
export const MAX_LOCKED_MESSAGE_CHARS = 120_000;
const CONTENT_TYPE = "text/plain; charset=utf-8";

export const isLockedMessage = (content: string) => content.startsWith(LOCKED_MESSAGE_PREFIX);

function parse(content: string): { to: SignedPqV2Envelope; own: SignedPqV2Envelope } {
  if (!isLockedMessage(content) || content.length > MAX_LOCKED_MESSAGE_CHARS) throw new Error("Not a locked message");
  const value = JSON.parse(content.slice(LOCKED_MESSAGE_PREFIX.length));
  if (!value || Object.keys(value).sort().join() !== "own,to") throw new Error("Not a locked message");
  return value;
}

export async function lockPrivateMessage(
  text: string, sender: PqV2DeviceIdentity, recipient: PqV2DevicePublicBundle,
): Promise<string> {
  if (!text || text.length > MAX_PRIVATE_MESSAGE_CHARS) {
    throw new Error(`Messages can be up to ${MAX_PRIVATE_MESSAGE_CHARS} characters.`);
  }
  const seal = (to: PqV2DevicePublicBundle) =>
    sealPqV2Envelope({ plaintext: text, recipient: to, contentType: CONTENT_TYPE }, sender);
  const [to, own] = await Promise.all([seal(recipient), seal(toPqV2PublicBundle(sender))]);
  return LOCKED_MESSAGE_PREFIX + JSON.stringify({ to, own });
}

/** Opens whichever copy is addressed to this key. The sender's signature is checked. */
export async function openPrivateMessage(content: string, me: PqV2DeviceIdentity) {
  const { to, own } = parse(content);
  const mine = [to, own].find(copy => copy.toAddress === me.address);
  if (!mine) throw new Error("This message was locked with a different key.");
  const opened = await openPqV2Envelope(mine, me);
  return { text: opened.plaintext, fromAddress: opened.fromAddress };
}

/**
 * Server check, without any secret key: both copies are signed by the sender's
 * published key and addressed to the two published keys. The text stays unread.
 */
export async function assertLockedFor(
  content: string, sender: PqV2DevicePublicBundle, recipient: PqV2DevicePublicBundle,
): Promise<void> {
  const { to, own } = parse(content);
  for (const [copy, owner] of [[to, recipient], [own, sender]] as const) {
    await verifyPqV2EnvelopeOuter(copy);
    if (copy.mode !== "oneshot" || copy.fromAddress !== sender.address || copy.toAddress !== owner.address ||
      copy.recipientKemKeyId !== owner.kemKeyId) {
      throw new Error("The message is not locked to the published keys");
    }
  }
}
