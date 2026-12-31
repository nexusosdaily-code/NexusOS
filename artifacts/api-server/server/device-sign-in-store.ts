/** Database storage for approved QR sign-in devices. */
import { eq } from "drizzle-orm";
import { deviceSignIns } from "@shared/schema";
import type { DeviceStore } from "./device-sign-in";

export async function deviceSignInStore(): Promise<DeviceStore> {
  const { db } = await import("./db");
  return {
    async byKey(publicKey) {
      return (await db.select().from(deviceSignIns).where(eq(deviceSignIns.publicKey, publicKey)).limit(1))[0];
    },
    forUser: userId => db.select().from(deviceSignIns).where(eq(deviceSignIns.userId, userId)),
    async save(device) {
      const [row] = await db.insert(deviceSignIns).values(device)
        .onConflictDoUpdate({ target: deviceSignIns.publicKey, set: { ...device, sessionId: null } }).returning();
      return row;
    },
    async used(id, sessionId) {
      await db.update(deviceSignIns).set({ sessionId, lastUsedAt: new Date() }).where(eq(deviceSignIns.id, id));
    },
    async remove(id) { await db.delete(deviceSignIns).where(eq(deviceSignIns.id, id)); },
  };
}
