import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";
import { transactionAwareDatabase } from "./wallet-transaction-context";
import { installMonetaryPoolBoundary } from "./monetary-policy";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL environment variable is not set");
}

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
  ssl: process.env.DATABASE_URL?.includes("localhost") || process.env.DATABASE_URL?.includes("127.0.0.1")
    ? false
    : { rejectUnauthorized: false },
});

// Tests install this boundary explicitly on their isolated pools; production
// and development cannot opt out through a feature flag.
if (process.env.NODE_ENV !== "test") installMonetaryPoolBoundary(pool);
export const db = transactionAwareDatabase(drizzle(pool, { schema }));
