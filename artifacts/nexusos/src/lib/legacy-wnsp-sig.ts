/**
 * Legacy WNSP-SIG-v1 format check. These strings were produced in the browser
 * from public data only (a SHA-256 of the text and a wavelength derived from a
 * username), so anyone who knows a username can recreate one. A match shows
 * the string is consistent with that text and username; it proves nothing about
 * who made it. Kept only so older strings can still be read.
 */
export const LEGACY_SIG_NOTICE = "Legacy format check only. WNSP-SIG-v1 strings can be recreated by anyone who knows the username and text, so a match does not prove who signed.";

function nmToBand(nm: number): string {
  if (nm < 450) return "SYSTEM";
  if (nm < 495) return "AUTH";
  if (nm < 520) return "STREAM";
  if (nm < 565) return "LOGIC";
  if (nm < 590) return "INTERFACE";
  if (nm < 625) return "EVENT";
  return "STORAGE";
}

/** The username-derived wavelength used by legacy strings (CE encoding). */
export function legacyCeEncode(name: string): { nm: number; psi: string; band: string } {
  const codes = name.toUpperCase().split("").map(c => c.charCodeAt(0)).filter(c => c >= 32 && c <= 126);
  if (!codes.length) codes.push(77);
  const avg = codes.reduce((a, b) => a + b, 0) / codes.length;
  const nm = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(2));
  const wdm = Math.floor((nm - 380) / 4) + 1;
  const oam = codes.reduce((a, b) => a + b, 0) % 50;
  const pol = codes.length % 2 === 0 ? "H" : "V";
  return { nm, psi: `Ψ(${wdm},${oam},${pol})`, band: nmToBand(nm) };
}

async function sha256Hex(message: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function xorHex(hexA: string, hexB: string): string {
  const len = Math.max(hexA.length, hexB.length);
  const a = hexA.padStart(len, "0");
  const b = hexB.padStart(len, "0");
  let result = "";
  for (let i = 0; i < len; i += 2) {
    result += ((parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16)) & 0xff).toString(16).padStart(2, "0");
  }
  return result;
}

const nmToHex = (nm: number) => Math.round(nm * 100).toString(16).padStart(8, "0");

/** Recomputes the legacy string for a username and text. */
export async function legacyWnspSignature(username: string, content: string): Promise<string> {
  const enc = legacyCeEncode(username);
  const raw = xorHex(await sha256Hex(content), nmToHex(enc.nm));
  const check = await sha256Hex(`WNSP-SIG-v1::${username}::${enc.psi}::${enc.nm}::${raw}`);
  return `WNSP-SIG-v1::${username}::${enc.nm}::${raw.slice(0, 16)}…::${check.slice(0, 8)}`;
}

/** Format consistency only; never an identity verdict. */
export async function checkLegacyWnspSignature(username: string, signature: string, content: string) {
  const expected = await legacyWnspSignature(username, content);
  return { consistent: signature.trim() === expected, expected, encoding: legacyCeEncode(username) };
}
