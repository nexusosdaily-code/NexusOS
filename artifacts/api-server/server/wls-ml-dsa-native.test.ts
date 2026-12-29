// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { allowNativeMlDsa65Verifier, registerNativeMlDsa65Signer, signMlDsa65, verifyMlDsa65 } from "@shared/wls-ml-dsa-native";

const message = new TextEncoder().encode("frame");
const pair = (fill: number) => ml_dsa65.keygen(new Uint8Array(32).fill(fill));
const stubSubtle = (subtle: Record<string, unknown>) => vi.stubGlobal("crypto", { subtle, getRandomValues: crypto.getRandomValues.bind(crypto) });

afterEach(() => { vi.unstubAllGlobals(); });

describe("ML-DSA-65 built-in path selection", () => {
  it("uses the JavaScript library for keys that were never registered", async () => {
    const keys = pair(1);
    const signature = await signMlDsa65(message, keys.publicKey, () => keys.secretKey);
    expect(await verifyMlDsa65(signature, message, keys.publicKey)).toBe(true);
    signature[10] ^= 1;
    expect(await verifyMlDsa65(signature, message, keys.publicKey)).toBe(false);
  });

  it("falls back when the runtime has no built-in ML-DSA", async () => {
    const keys = pair(2);
    stubSubtle({ importKey: async () => { throw new Error("NotSupportedError"); } });
    expect(await registerNativeMlDsa65Signer(keys.publicKey, new Uint8Array(32).fill(2))).toBe(false);
    allowNativeMlDsa65Verifier(keys.publicKey);
    const signature = await signMlDsa65(message, keys.publicKey, () => keys.secretKey);
    expect(await verifyMlDsa65(signature, message, keys.publicKey)).toBe(true);
    signature[10] ^= 1;
    expect(await verifyMlDsa65(signature, message, keys.publicKey)).toBe(false);
  });

  it("rejects when the built-in verifier rejects", async () => {
    const keys = pair(3);
    const verify = vi.fn(async () => false);
    stubSubtle({ importKey: async () => ({}), verify });
    allowNativeMlDsa65Verifier(keys.publicKey);
    expect(await verifyMlDsa65(new Uint8Array(3309), message, keys.publicKey)).toBe(false);
    expect(verify).toHaveBeenCalledOnce();
  });

  it("does not register a signer whose seed fails the pairing check", async () => {
    const keys = pair(4);
    const sign = vi.fn(async () => new ArrayBuffer(3309));
    stubSubtle({ importKey: async () => ({}), sign, verify: async () => false });
    expect(await registerNativeMlDsa65Signer(keys.publicKey, new Uint8Array(32))).toBe(false);
    await signMlDsa65(message, keys.publicKey, () => keys.secretKey);
    expect(sign).toHaveBeenCalledOnce();
  });
});
