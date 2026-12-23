/**
 * Short-lived Cloudflare Realtime TURN credentials for P2P file transfers.
 *
 * The long-lived TURN key stays on the server. Signed-in participants receive
 * only temporary relay usernames/passwords. Browsers still try direct paths
 * first; the relay carries already end-to-end encrypted WebRTC traffic only
 * when no direct path works. Cloudflare can see participant IP addresses,
 * timing and traffic volume, but not file contents or notes.
 */
export type P2PRelayIceServer = { urls: string[]; username?: string; credential?: string };
export type P2PRelayCredentials = { iceServers: P2PRelayIceServer[]; expiresAt: number };
export type P2PRelayProvider = (userId: string) => Promise<P2PRelayCredentials | undefined>;

/** Credentials last 12 hours; a participant is refreshed well before expiry. */
export const P2P_RELAY_TTL_SECONDS = 12 * 60 * 60;
export const P2P_RELAY_REFRESH_MS = 4 * 60 * 60 * 1000;
/** A cached credential is reused only while at least this much lifetime remains. */
const MIN_REMAINING_MS = 8 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_CACHED_USERS = 5_000;

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ status: number; json(): Promise<unknown> }>;

const URL_PATTERN = /^(stun|turn|turns):[a-z0-9.-]{1,253}(:\d{1,5})?(\?transport=(udp|tcp))?$/i;

/** Accept only a small, well-formed ICE server list; browsers block port 53, so drop it. */
export function parseRelayIceServers(body: unknown): P2PRelayIceServer[] {
  const list = (body as { iceServers?: unknown })?.iceServers;
  const raw = Array.isArray(list) ? list : list && typeof list === "object" ? [list] : [];
  const servers: P2PRelayIceServer[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== "object") continue;
    const { urls, username, credential } = entry as Record<string, unknown>;
    const candidates = (Array.isArray(urls) ? urls : [urls]).filter((url): url is string =>
      typeof url === "string" && url.length <= 300 && URL_PATTERN.test(url) && !/:53(\?|$)/.test(url));
    if (!candidates.length) continue;
    const relay = candidates.some(url => /^turns?:/i.test(url));
    if (relay && (typeof username !== "string" || typeof credential !== "string" ||
        !username || !credential || username.length > 512 || credential.length > 512)) continue;
    servers.push({ urls: candidates.slice(0, 12), ...(relay ? { username: username as string, credential: credential as string } : {}) });
  }
  if (!servers.some(server => server.urls.some(url => /^turns?:/i.test(url)))) throw new Error("Relay response contained no TURN server");
  return servers;
}

export function createP2PRelayProvider(options: {
  keyId: string; apiToken: string; fetch?: Fetch; now?: () => number; ttlSeconds?: number;
}): P2PRelayProvider {
  if (!/^[a-f0-9]{32}$/i.test(options.keyId) || !options.apiToken) throw new Error("Invalid TURN relay configuration");
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  const now = options.now ?? Date.now;
  const ttl = options.ttlSeconds ?? P2P_RELAY_TTL_SECONDS;
  const cache = new Map<string, P2PRelayCredentials>();
  const inflight = new Map<string, Promise<P2PRelayCredentials | undefined>>();
  const generate = async (): Promise<P2PRelayCredentials | undefined> => {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const issuedAt = now();
    try {
      const response = await doFetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(options.keyId)}/credentials/generate-ice-servers`,
        { method: "POST", signal, headers: { Authorization: `Bearer ${options.apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ttl }) });
      if (response.status !== 200 && response.status !== 201) throw new Error(`status ${response.status}`);
      return { iceServers: parseRelayIceServers(await response.json()), expiresAt: issuedAt + ttl * 1000 };
    } catch (error) {
      // Never log the response body or credentials; the status/category is enough.
      console.error(`P2P relay credentials unavailable (${error instanceof Error ? error.message.slice(0, 80) : "error"}); direct connections only`);
      return undefined;
    }
  };
  return async userId => {
    const cached = cache.get(userId);
    if (cached && cached.expiresAt - now() >= MIN_REMAINING_MS) return cached;
    const pending = inflight.get(userId);
    if (pending) return pending;
    const job = generate().then(result => {
      inflight.delete(userId);
      if (result) {
        if (cache.size >= MAX_CACHED_USERS) {
          for (const [key, value] of cache) if (value.expiresAt - now() < MIN_REMAINING_MS) cache.delete(key);
          if (cache.size >= MAX_CACHED_USERS) cache.delete(cache.keys().next().value!);
        }
        cache.set(userId, result);
      }
      return result;
    });
    inflight.set(userId, job);
    return job;
  };
}

/**
 * Enabled only when both secrets are configured. Test runs never call the
 * real provider, so isolated suites cannot spend relay quota or reach the network.
 */
export function p2pRelayProviderFromEnvironment(env: NodeJS.ProcessEnv = process.env): P2PRelayProvider | undefined {
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim(), apiToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  if (!keyId || !apiToken || env.VITEST) return undefined;
  try { return createP2PRelayProvider({ keyId, apiToken }); }
  catch { console.error("P2P relay is misconfigured; direct connections only"); return undefined; }
}
