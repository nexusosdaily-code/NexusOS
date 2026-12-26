/**
 * Minimise routine visit records, not the request used for access decisions.
 * Security probes use separate opaque identifiers; see probe-privacy.ts.
 */
export function trafficLogPath(value: string): string {
  let path = value.split(/[?#]/, 1)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Do not retain an undecodable API-looking value as a fallback.
    if (/^\/api/i.test(path)) return "/api/*";
  }
  path = path.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (/^\/api(?:\/|$)/i.test(path)) return "/api/*";
  // Keep public page/probe classification useful; never append a query.
  return path.split(/[?#]/, 1)[0].slice(0, 500);
}

export function trafficLogReferer(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // origin excludes username/password, private paths, query and fragment.
    return url.origin.slice(0, 500);
  } catch {
    return null;
  }
}
