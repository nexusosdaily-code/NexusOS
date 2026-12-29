// Explains common mistakes in the Wave Vault "Their encryption key" box (the
// manual WLS_PQ_DEVICE_BUNDLE/1 fallback) before the stricter bundle
// verification runs. Returns null when the text looks like JSON (or is empty)
// so verification can decide.
export const WAVE_ADDRESS_IN_BUNDLE_MESSAGE =
  "This is a wave address, not an encryption key. Put the address in the box above. Here, paste the recipient's encryption key: they get it from Wave Vault → \"Copy my encryption key\", or they can press \"Publish my key\" so you don't need to paste anything.";

export const NOT_JSON_BUNDLE_MESSAGE =
  "This doesn't look like an encryption key. Ask the recipient to open Wave Vault, press \"Copy my encryption key\" and send you the copied text, which starts with {.";

export const ENCRYPTION_KEY_IN_ADDRESS_MESSAGE =
  "This looks like an encryption key, not a wave address. This box needs the person's wave address, for example wnsp://Ψ(52,3,H)/name. For a locked file, a key they send you goes in the \"Their encryption key\" box instead.";

export function describeBundleInputProblem(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  if (/^wnsp:\/\//i.test(value) || /^Ψ\s*\(/.test(value) || /^NXT-[A-Z0-9-]+$/i.test(value)) {
    return WAVE_ADDRESS_IN_BUNDLE_MESSAGE;
  }
  if (!value.startsWith("{")) return NOT_JSON_BUNDLE_MESSAGE;
  return null;
}

// Catches an encryption key (or other JSON) pasted where the recipient's wave
// address belongs. Returns null for anything that might be an address so the
// server stays the authority on whether the address exists.
export function describeAddressInputProblem(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  if (value.startsWith("{") || /WLS_PQ_DEVICE_BUNDLE/i.test(value)) return ENCRYPTION_KEY_IN_ADDRESS_MESSAGE;
  return null;
}
