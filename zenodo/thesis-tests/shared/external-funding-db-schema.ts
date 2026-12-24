import { sql } from "drizzle-orm";
import { pgTable, text, uuid, bigint, jsonb, timestamp, uniqueIndex, check } from "drizzle-orm/pg-core";

// Prospective only. No default, trigger or migration imports legacy balances.
export const externalFundingSources = pgTable("external_funding_sources", {
  id: uuid("id").primaryKey(),
  owner: text("owner").notNull(),
  address: text("address").notNull(),
  requestId: text("request_id").notNull(),
  provider: text("provider").notNull(),
  account: text("account").notNull(),
  network: text("network").notNull(),
  paymentHash: text("payment_hash").notNull(),
  reference: text("reference").notNull(),
  amountSats: bigint("amount_sats", { mode: "bigint" }).notNull(),
  remainingSats: bigint("remaining_sats", { mode: "bigint" }).notNull(),
  evidence: jsonb("evidence").notNull(),
  receiptId: uuid("receipt_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("external_funding_owner_request").on(t.owner, t.requestId),
  uniqueIndex("external_funding_payment").on(t.network, t.paymentHash),
  uniqueIndex("external_funding_provider_reference").on(t.provider, t.reference),
  check("external_funding_nonnegative", sql`${t.amountSats}>0 AND ${t.amountSats}<=2100000000000000 AND ${t.remainingSats}>=0 AND ${t.remainingSats}<=${t.amountSats}`),
]);

export const externalPaymentHolds = pgTable("external_payment_holds", {
  intentId: text("intent_id").primaryKey(),
  owner: text("owner").notNull(),
  address: text("address").notNull(),
  account: text("account").notNull(),
  reservedSats: bigint("reserved_sats", { mode: "bigint" }).notNull(),
  consumedSats: bigint("consumed_sats", { mode: "bigint" }),
  // Exact source IDs and integer strings; never an inferred share of a mixed balance.
  allocations: jsonb("allocations").notNull(),
  authorisationDigest: text("authorisation_digest").notNull(),
  receiptId: uuid("receipt_id").notNull().unique(),
  settlementReceiptId: uuid("settlement_receipt_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check("external_hold_positive", sql`${t.reservedSats}>0 AND (${t.consumedSats} IS NULL OR (${t.consumedSats}>0 AND ${t.consumedSats}<=${t.reservedSats}))`),
]);
