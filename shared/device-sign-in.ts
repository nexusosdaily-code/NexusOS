/**
 * QR sign-in ("device sign-in"): a new device holds its own non-exportable key;
 * a signed-in device approves it. These parts are shared with the browser.
 */
export const DEVICE_SIGN_IN_PROFILE = "NEXUS-DEVICE-SIGNIN/1" as const;

/** The exact bytes a device signs. `subject` is a one-time request id or nonce. */
export function deviceSignText(host: string, purpose: "approve" | "return", subject: string, publicKey: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([DEVICE_SIGN_IN_PROFILE, host, purpose, subject, publicKey]));
}

const WORDS = ("amber anchor apple arrow basin beacon birch bridge canyon cedar cliff cloud comet copper coral crane " +
  "delta desert ember falcon fern forest garden glacier harbour hazel heron island ivory jade kettle lantern " +
  "lemon lily maple marble meadow meteor mint nectar ocean olive orbit otter pearl pebble pine planet " +
  "quartz raven reef river saddle signal silver sparrow stone summit thistle tiger valley violet willow zephyr").split(" ");

/** Four words both screens must show, bound to this request and this key. */
export async function matchingWords(requestId: string, publicKey: string): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(JSON.stringify([DEVICE_SIGN_IN_PROFILE, requestId, publicKey]))));
  return [0, 1, 2, 3].map(i => WORDS[digest[i] % WORDS.length]).join(", ");
}
