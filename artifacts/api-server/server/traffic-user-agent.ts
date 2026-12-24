/**
 * One engine-token policy for transient detection and legacy GeoIP SQL.
 * A token is a spoofable header claim, never proof of a browser or person.
 */
export const BROWSER_ENGINE_TOKENS = /(Chrome\/|CriOS\/|FxiOS\/|Firefox\/|Safari\/|Edg(e|A|iOS)?\/|Gecko\/|OPR\/)/i;

// These are fixed classifications, NOT header samples or browser-family labels.
// The literal Gecko/ is a compatibility sentinel: existing GeoIP readers using
// the engine regex must continue to exempt engine-present rows. It does not
// assert that the request used Gecko. No schema migration or legacy rewrite.
import { TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT } from "@shared/traffic-browser-signal";
export { TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT };

export function looksLikeRealBrowserEngine(ua: string): boolean {
  return !!ua && BROWSER_ENGINE_TOKENS.test(ua);
}

export function trafficLogUserAgent(ua: string): string {
  // Use the full transient input, just like synchronous bot classification.
  // Do not persist a prefix, digest, version, URL or any other caller text.
  return looksLikeRealBrowserEngine(ua)
    ? TRAFFIC_UA_ENGINE_PRESENT
    : TRAFFIC_UA_ENGINE_ABSENT;
}
