export { readWlsReceiptId, wlsReceiptPath } from "@shared/wls-offline-links";

const path = "/workspace/wls-files";
const prefix = "#wls-invite-v1=";
const requestPrefix = "#wls-request-v1=";
const tokenPattern = /^[a-f0-9]{64}$/;
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
let opened: string | null = null;

export function wlsInviteLink(origin: string, token: string): string {
  if (!tokenPattern.test(token)) throw new Error("Invalid WLS invitation");
  return `${origin}${path}${prefix}${token}`;
}

export function readWlsInviteLink(text: string, origin: string): string {
  // Match the complete canonical link, not merely a matching host suffix or
  // a URL that normalises to the path after decoding or dot-segment removal.
  const link = text.trim();
  const head = `${origin}${path}${prefix}`;
  const token = link.slice(head.length);
  if (!link.startsWith(head) || !tokenPattern.test(token)) throw new Error("Use a valid invitation from this NexusOS site");
  return token;
}

export function captureOpenedWlsInvite(location: Location, history: History) {
  if (location.pathname !== path || !location.hash.startsWith(prefix)) return;
  try { opened = readWlsInviteLink(location.href, location.origin); }
  catch { opened = null; }
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
}

export function takeOpenedWlsInvite() {
  const token = opened;
  opened = null;
  return token;
}

/** Receive links can open in the already-running workspace without a document load. */
export function watchWlsFileLinks(browser: Window, onLink: () => void) {
  const changed = () => {
    captureOpenedWlsInvite(browser.location, browser.history);
    onLink();
  };
  browser.addEventListener("hashchange", changed);
  return () => browser.removeEventListener("hashchange", changed);
}

// A request link is navigation only. It never contains a receive token or
// gives its holder access to the private request.
export function wlsRequestPath(id: string) {
  if (!requestIdPattern.test(id)) throw new Error("Invalid WLS request");
  return `${path}${requestPrefix}${id}`;
}

export function readWlsRequestId(hash: string): string | undefined {
  if (!hash.startsWith(requestPrefix)) return;
  const id = hash.slice(requestPrefix.length);
  return requestIdPattern.test(id) ? id : undefined;
}
