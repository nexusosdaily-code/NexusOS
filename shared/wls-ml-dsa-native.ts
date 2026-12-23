// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * ML-DSA-65 through the runtime's built-in Web Cryptography where it exists, for
 * per-chunk envelope signing and verification. Same FIPS 204 signatures as
 * @noble/post-quantum, which stays the path for every other key and runtime.
 *
 * Opt-in per key: only keys registered here use the built-in implementation.
 * Built-in signing needs the 32-byte seed, so it applies to keys whose creator
 * registers the seed; the imported private key is non-extractable.
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const ALGORITHM = { name: "ML-DSA-65" };
const MAX_KEYS = 16;
const signers = new Map<string, CryptoKey>();
const verifiers = new Map<string, Promise<CryptoKey | null>>();

const keyId = (publicKey: Uint8Array) => Array.from(publicKey, b => b.toString(16).padStart(2, "0")).join("");

function remember<T>(map: Map<string, T>, id: string, value: T) {
  map.delete(id);
  map.set(id, value);
  if (map.size > MAX_KEYS) map.delete(map.keys().next().value!);
}

async function importKey(format: string, bytes: Uint8Array, usage: KeyUsage): Promise<CryptoKey | null> {
  try {
    return await globalThis.crypto.subtle.importKey(format as "raw", bytes.slice(), ALGORITHM, false, [usage]);
  } catch {
    return null; // This runtime has no built-in ML-DSA-65.
  }
}

/** Enables built-in signing for the key generated from `seed`. Resolves false where unsupported. */
export async function registerNativeMlDsa65Signer(publicKey: Uint8Array, seed: Uint8Array): Promise<boolean> {
  const signer = await importKey("raw-seed", seed, "sign");
  const verifier = await importKey("raw-public", publicKey, "verify");
  if (!signer || !verifier) return false;
  // Prove the seed belongs to this public key before trusting the pairing.
  const probe = new TextEncoder().encode("NEXUS-ML-DSA-65-NATIVE-PAIRING-CHECK");
  const signature = await globalThis.crypto.subtle.sign(ALGORITHM, signer, probe);
  if (!await globalThis.crypto.subtle.verify(ALGORITHM, verifier, signature, probe)) return false;
  remember(signers, keyId(publicKey), signer);
  return true;
}

/** Allows built-in verification of signatures made by this public key. */
export function allowNativeMlDsa65Verifier(publicKey: Uint8Array): void {
  const id = keyId(publicKey);
  if (!verifiers.has(id)) remember(verifiers, id, importKey("raw-public", publicKey, "verify"));
}

export async function signMlDsa65(message: Uint8Array, publicKey: Uint8Array, secretKey: () => Uint8Array): Promise<Uint8Array> {
  const signer = signers.size ? signers.get(keyId(publicKey)) : undefined;
  if (!signer) return ml_dsa65.sign(message, secretKey());
  return new Uint8Array(await globalThis.crypto.subtle.sign(ALGORITHM, signer, message.slice()));
}

export async function verifyMlDsa65(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): Promise<boolean> {
  const verifier = verifiers.size ? await verifiers.get(keyId(publicKey)) : null;
  if (!verifier) return ml_dsa65.verify(signature, message, publicKey);
  return globalThis.crypto.subtle.verify(ALGORITHM, verifier, signature.slice(), message.slice());
}
