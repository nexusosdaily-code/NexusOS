import { and, or, sql } from "drizzle-orm";
import { spectralRecords } from "@shared/schema";

// Deliberate public broadcasts are the only currently classified public writer.
// Missing/legacy classifications fail closed; coordinates are never ownership.
export const publicSpectralRecords = sql`${spectralRecords.data}->>'visibility' = 'public'
  AND ${spectralRecords.data}->>'source' = 'passport-broadcast'
  AND COALESCE(${spectralRecords.data}->>'status', '') <> 'deleted'`;

export function readableSpectralRecords(userId?: string) {
  const owner = userId
    ? sql`${spectralRecords.data}->>'ownerId' = ${userId}
        AND ${spectralRecords.data}->>'visibility' = 'private'
        AND COALESCE(${spectralRecords.data}->>'status', '') <> 'deleted'`
    : sql`false`;
  return or(publicSpectralRecords, owner)!;
}

/** Reserved fields MUST be set after caller metadata, including subsequent updates. */
export function privateSpectralMetadata(data: unknown, ownerId: string) {
  return {
    ...(data && typeof data === "object" && !Array.isArray(data) ? data : {}),
    visibility: "private", ownerId, source: "account-store",
  };
}

export const ownedSpectralRecord = (id: string, userId: string) => and(
  sql`${spectralRecords.id} = ${id}`,
  sql`${spectralRecords.data}->>'ownerId' = ${userId}`,
  sql`COALESCE(${spectralRecords.data}->>'status', '') <> 'deleted'`,
);
