import { createECDH, createHash, createPrivateKey, createPublicKey, hkdfSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { portableCanonical, portableSigningBytes, type PortablePin, type UnsignedPortableProof } from "@shared/wls-portable-proof";
import livePins from "@shared/wls-live-issuer-pins.json";

export const PILOT_DIRECTORY = "generated-artifacts/wls-portable-pilot";
export const portableKeyId = (spki: string) => createHash("sha256").update(spki).digest("hex");

export function sealPortableProof(proof: UnsignedPortableProof, privateKey: KeyObject): string {
  const signature = sign("sha256", portableSigningBytes(proof), {key: privateKey, dsaEncoding: "ieee-p1363"}).toString("hex");
  return portableCanonical({...proof, signature});
}

export type PortableIssuer = { keyId: string; pin: PortablePin; seal: (proof: UnsignedPortableProof) => string };

/** Explicit, local, disposable Preview configuration only. Never use a production key here. */
export function localPortableIssuer(): PortableIssuer | undefined {
  if (process.env.NODE_ENV !== "development" || process.env.WNSP_PUBLISH_BUILD === "1" ||
      process.env.REPLIT_DEPLOYMENT === "1") return undefined;
  try {
    const p = JSON.parse(readFileSync(`${PILOT_DIRECTORY}/public.json`, "utf8"));
    const key = createPrivateKey(readFileSync(`${PILOT_DIRECTORY}/issuer.pk8`));
    const spki = createPublicKey(key).export({format: "der", type: "spki"}).toString("hex");
    if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1" || p.pin.kind !== "pilot" || p.pin.revoked ||
        p.pin.retiredAt || !Number.isFinite(Date.parse(p.pin.notBefore)) || p.pin.spki !== spki ||
        p.keyId !== portableKeyId(spki)) return undefined;
    return {keyId: p.keyId, pin: p.pin, seal: (proof) => sealPortableProof(proof, key)};
  } catch { return undefined; }
}

/** Founder-approved live issuer: contract and financial transfer proofs only, key held as a deployment secret. */
export const LIVE_ISSUER_SECRET = "WLS_LIVE_ISSUER_SEED";
export type LiveIssuerPins = { version: 1; issuers: Record<string, { spki: string; notBefore: string; retiredAt?: string; revoked?: boolean }> };

/** Domain-separated P-256 key from a long random token. Returns the key and its hex SPKI. */
export function deriveLiveIssuerKey(seedHex: string): { key: KeyObject; spki: string } {
  // Any long random token (e.g. `openssl rand -hex 32`); short or repetitive values are refused.
  if (!/^[A-Za-z0-9+/=_-]{64,512}$/.test(seedHex) || new Set(seedHex).size < 16)
    throw new Error(`${LIVE_ISSUER_SECRET} must be a random token of at least 64 characters.`);
  const d = Buffer.from(hkdfSync("sha256", Buffer.from(seedHex, "utf8"), Buffer.alloc(0), "NEXUS-WLS-LIVE-ISSUER/1", 32));
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(d); // Rejects a scalar outside the curve order.
  const point = ecdh.getPublicKey();
  const b64 = (b: Buffer) => b.toString("base64url");
  const key = createPrivateKey({format: "jwk", key: {kty: "EC", crv: "P-256", d: b64(d),
    x: b64(point.subarray(1, 33)), y: b64(point.subarray(33))}});
  return {key, spki: createPublicKey(key).export({format: "der", type: "spki"}).toString("hex")};
}

const liveCache = new Map<string, PortableIssuer | undefined>();
/**
 * Signs only on the published deployment, and only with a key whose public half is already
 * committed to the pin file that the separately released WLS Verifier bundles. A missing,
 * malformed, unpinned, revoked or retired key disables export rather than issuing a proof
 * no released verifier trusts.
 */
export function liveContractIssuer(env: NodeJS.ProcessEnv = process.env, pins: LiveIssuerPins = livePins as unknown as LiveIssuerPins,
    now = Date.now()): PortableIssuer | undefined {
  const seed = env[LIVE_ISSUER_SECRET];
  if (env.REPLIT_DEPLOYMENT !== "1" || !seed) return undefined;
  const cacheKey = `${seed}\n${JSON.stringify(pins)}`;
  if (!liveCache.has(cacheKey)) {
    let issuer: PortableIssuer | undefined;
    try {
      const {key, spki} = deriveLiveIssuerKey(seed.trim());
      const keyId = portableKeyId(spki);
      const entry = pins?.version === 1 && Object.prototype.hasOwnProperty.call(pins.issuers, keyId) ? pins.issuers[keyId] : undefined;
      if (entry && entry.spki === spki && !entry.revoked && !entry.retiredAt &&
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(entry.notBefore) && Number.isFinite(Date.parse(entry.notBefore))) {
        const pin: PortablePin = {spki, kind: "pilot", notBefore: entry.notBefore};
        issuer = {keyId, pin, seal: (proof) => sealPortableProof(proof, key)};
      } else console.warn("[wls-live-issuer] Configured key is not pinned for release; live proof export stays disabled.");
    } catch (error) {
      console.warn(`[wls-live-issuer] ${(error as Error).message} Live proof export stays disabled.`);
    }
    liveCache.clear();
    liveCache.set(cacheKey, issuer);
  }
  const issuer = liveCache.get(cacheKey);
  // Never issue a proof dated before the pin's start; the verifier would reject it.
  return issuer && now >= Date.parse(issuer.pin.notBefore) ? issuer : undefined;
}

/** Development keeps the disposable pilot; the published site uses the pinned live key. */
export const contractPortableIssuer = (): PortableIssuer | undefined => localPortableIssuer() ?? liveContractIssuer();
/**
 * Financial transfer and chain/P2P receipt proofs use the same live key (finance approved 1 Dec 2026;
 * chain/P2P receipt proofs approved 20 Dec 2026). The released verifier accepts that key for contract,
 * finance, and receipt proofs only; build and file proofs stay development-only.
 */
export const financePortableIssuer = (): PortableIssuer | undefined => localPortableIssuer() ?? liveContractIssuer();
export const receiptPortableIssuer = (): PortableIssuer | undefined => localPortableIssuer() ?? liveContractIssuer();
