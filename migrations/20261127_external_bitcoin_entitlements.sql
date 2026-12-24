-- Development-only, additive prospective schema. No historical rows, balance
-- adjustments, grants, provider writes, triggers or backfills.
CREATE TABLE IF NOT EXISTS external_funding_sources (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  address text NOT NULL,
  request_id text NOT NULL,
  provider text NOT NULL,
  account text NOT NULL,
  network text NOT NULL,
  payment_hash text NOT NULL,
  reference text NOT NULL,
  amount_sats bigint NOT NULL,
  remaining_sats bigint NOT NULL,
  evidence jsonb NOT NULL,
  receipt_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_funding_nonnegative CHECK (
    amount_sats>0 AND amount_sats<=2100000000000000 AND remaining_sats>=0 AND remaining_sats<=amount_sats)
);
CREATE UNIQUE INDEX IF NOT EXISTS external_funding_owner_request ON external_funding_sources(owner,request_id);
CREATE UNIQUE INDEX IF NOT EXISTS external_funding_payment ON external_funding_sources(network,payment_hash);
CREATE UNIQUE INDEX IF NOT EXISTS external_funding_provider_reference ON external_funding_sources(provider,reference);
CREATE TABLE IF NOT EXISTS external_payment_holds (
  intent_id text PRIMARY KEY,
  owner text NOT NULL,
  address text NOT NULL,
  account text NOT NULL,
  reserved_sats bigint NOT NULL,
  consumed_sats bigint,
  allocations jsonb NOT NULL,
  authorisation_digest text NOT NULL,
  receipt_id uuid NOT NULL UNIQUE,
  settlement_receipt_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_hold_positive CHECK (
    reserved_sats>0 AND (consumed_sats IS NULL OR (consumed_sats>0 AND consumed_sats<=reserved_sats)))
);
