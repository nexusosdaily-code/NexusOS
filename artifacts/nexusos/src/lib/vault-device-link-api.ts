import { waveVaultRequest } from "@/hooks/use-wave-vault";
import type { DeviceLinkJoin, DeviceLinkPayload } from "@shared/wave-vault-device-link";

export type DeviceLinkState = "waiting" | "joined" | "confirmed" | "delivered";
export type DeviceLinkStatus = { linkId: string; state: DeviceLinkState; expiresAt: string; join: DeviceLinkJoin | null };

/** Talks to the memory-only "add another device" relay. It only ever carries opaque messages. */
export interface DeviceLinkApi {
  create(): Promise<DeviceLinkStatus>;
  read(linkId: string, signal?: AbortSignal): Promise<DeviceLinkStatus>;
  join(linkId: string, join: DeviceLinkJoin): Promise<DeviceLinkStatus>;
  confirm(linkId: string): Promise<DeviceLinkStatus>;
  deliver(linkId: string, payload: DeviceLinkPayload): Promise<DeviceLinkStatus>;
  collect(linkId: string): Promise<DeviceLinkPayload>;
  cancel(linkId: string): Promise<void>;
}

const base = "/api/wave-vault/device-links";
const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const path = (linkId: string, action = "") => `${base}/${encodeURIComponent(linkId)}${action ? `/${action}` : ""}`;

export const deviceLinkApi: DeviceLinkApi = {
  create: async () => (await waveVaultRequest<{ link: DeviceLinkStatus }>(base, json({}))).link,
  read: async (linkId, signal) => (await waveVaultRequest<{ link: DeviceLinkStatus }>(path(linkId), { signal })).link,
  join: async (linkId, join) => (await waveVaultRequest<{ link: DeviceLinkStatus }>(path(linkId, "join"), json(join))).link,
  confirm: async linkId => (await waveVaultRequest<{ link: DeviceLinkStatus }>(path(linkId, "confirm"), json({}))).link,
  deliver: async (linkId, payload) => (await waveVaultRequest<{ link: DeviceLinkStatus }>(path(linkId, "deliver"), json(payload))).link,
  collect: async linkId => (await waveVaultRequest<{ payload: DeviceLinkPayload }>(path(linkId, "collect"), json({}))).payload,
  cancel: async linkId => { await waveVaultRequest<{ ok: true }>(path(linkId), { method: "DELETE" }); },
};
