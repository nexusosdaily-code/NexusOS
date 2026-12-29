import type { Server } from "node:http";
import type { HmrOptions } from "vite";

/** Share the app's HTTP listener, but never its authenticated media paths. */
export function developmentHmr(server: Server): HmrOptions {
  // Let the browser derive wss/443 from its proxied HTTPS page. Do not embed
  // localhost, a development hostname, or a second WebSocket port in the client.
  return { server, path: "/ws/vite-hmr" };
}
