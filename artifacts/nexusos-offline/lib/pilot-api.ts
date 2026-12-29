import { z } from "zod";
import { offlineAuthority, offlineHash, offlineId } from "../../../shared/wls-offline";
import { offlineReceiptSchema } from "../../../shared/wls-nearby-receipt";
export const API_PATH = "/api/wls/files/offline";
export const receiptSchema = offlineReceiptSchema;
export type Receipt = z.infer<typeof receiptSchema>;
export const pairingSchema = z.object({ id: offlineId });
export const sessionSchema = z.object({ authority: offlineAuthority, token: offlineHash });
export function pilotOrigin() {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (!domain || !/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(domain)) throw new Error("No trusted development host was configured for this build.");
  return `https://${domain}`;
}
export class PilotHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export async function pilotApi<T>(path: string, schema: z.ZodType<T>, input?: unknown, token?: string): Promise<T> {
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 15_000);
  try {
    const response = await fetch(`${pilotOrigin()}${API_PATH}${path}`, {
      method: input === undefined ? "GET" : "POST", credentials: "omit", redirect: "error",
      headers: { Accept: "application/json", ...(input === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }), signal: abort.signal,
    });
    const json: unknown = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    if (!response.ok) {
      const result = z.object({ error: z.string().max(200) }).safeParse(json);
      throw new PilotHttpError(result.success ? response.status : 503,
        result.success ? result.data.error : "Pilot server unavailable. Check the development host and sign in again if needed.");
    }
    return schema.parse(json);
  } finally { clearTimeout(deadline); }
}
