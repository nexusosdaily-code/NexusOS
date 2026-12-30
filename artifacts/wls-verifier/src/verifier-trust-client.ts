import type { PortablePins } from "../../../shared/wls-portable-proof";
import {
  authenticateTrust, checkTrustAdvance, trustFreshness, TRUST_FILE_BYTES,
  type TrustAnchor, type TrustSnapshot,
} from "../../../shared/wls-verifier-trust";
import { openTrustStore } from "./trust-checkpoint-store";
import syntheticPins from "./samples/pins.json";
import livePinFile from "../../../shared/wls-live-issuer-pins.json";

declare const __WLS_PREVIEW_PIN__: PortablePins;
declare const __WLS_TRUST_REHEARSAL__: {anchor: TrustAnchor; baseline: string} | null;
type LivePinEntry = { spki: string; notBefore: string; retiredAt?: string; revoked?: boolean };
// The NexusOS live issuer signs contract, financial transfer, and chain/P2P receipt proofs only. It is operated by NexusOS, not independently.
export const LIVE_ISSUER_KINDS: ReadonlySet<string> = new Set(["contract", "finance", "receipt"]);
const livePins: PortablePins = Object.fromEntries(
  Object.entries((livePinFile as {issuers: Record<string, LivePinEntry>}).issuers).map(([keyId, entry]) =>
    [keyId, Object.freeze({...entry, kind: "pilot" as const})]));
export const liveIssuerIds: ReadonlySet<string> = new Set(Object.keys(livePins));
export const hasLiveIssuer = liveIssuerIds.size > 0;
export const bundledPins = Object.freeze({...syntheticPins, ...__WLS_PREVIEW_PIN__, ...livePins}) as PortablePins;
const reserved = new Set(Object.keys(bundledPins));
const config = __WLS_TRUST_REHEARSAL__;
const events = config && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel(`wls-trust:${import.meta.env.BASE_URL}:${config.anchor.channel}`) : null;
export const hasTrustChannel = config !== null;
export const MAX_TRUST_BYTES = TRUST_FILE_BYTES;

type Checkpoint = { text: string; snapshot: TrustSnapshot };
let baselinePromise: Promise<Checkpoint> | undefined;
let lastSeen: Checkpoint | undefined;
let pending: Promise<unknown> = Promise.resolve();

function serialise<T>(run: () => Promise<T>): Promise<T> {
  const result = pending.then(run);
  pending = result.catch(() => {});
  return result;
}

async function resolveCheckpoint(incoming?: string): Promise<TrustSnapshot | undefined> {
  if (!config) {
    if (incoming !== undefined) throw new Error("This verifier release has no independently managed trust channel.");
    return undefined;
  }
  // Never use an unverified stored value as either the trust authority or the rollback floor.
  const authenticate = async (text: string): Promise<Checkpoint> =>
    ({text, snapshot: await authenticateTrust(text, config.anchor, reserved)});
  const baseline = await (baselinePromise ??= authenticate(config.baseline));
  const candidate = incoming === undefined ? undefined : await authenticate(incoming);
  const store = await openTrustStore(config.anchor.channel);
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const raw = await store.read();
      let current = baseline;
      if (raw !== undefined && raw !== baseline.text) {
        const saved = raw === lastSeen?.text ? lastSeen : await authenticate(raw);
        if (saved.snapshot.sequence >= baseline.snapshot.sequence) {
          checkTrustAdvance(baseline.snapshot, saved.snapshot);
          current = saved;
        } else checkTrustAdvance(saved.snapshot, baseline.snapshot);
      }
      if (lastSeen) checkTrustAdvance(lastSeen.snapshot, current.snapshot);
      lastSeen = current;
      if (candidate) {
        checkTrustAdvance(current.snapshot, candidate.snapshot);
        if (trustFreshness(candidate.snapshot) !== "current")
          throw new Error("This trust update is expired or not yet valid. Check the device clock and obtain a current signed update.");
        if (candidate.snapshot.sequence > current.snapshot.sequence) current = candidate;
      }
      if (current.text !== raw) {
        if (!await store.compareAndSave(raw, current.text)) continue;
        events?.postMessage("trust-checkpoint-changed");
      }
      lastSeen = current;
      return current.snapshot;
    }
    throw new Error("The trust checkpoint changed in another tab. Try again.");
  } finally {
    store.close();
  }
}

export const readTrustCheckpoint = () => serialise(() => resolveCheckpoint());

export async function importTrustFile(file: File) {
  if (file.size > TRUST_FILE_BYTES) throw new Error("The trust update is too large.");
  let text: string;
  try { text = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer()); }
  catch { throw new Error("Could not read a UTF-8 trust update file."); }
  return serialise(() => resolveCheckpoint(text));
}

export function onTrustChanged(refresh: () => void) {
  events?.addEventListener("message", refresh);
  return () => events?.removeEventListener("message", refresh);
}
