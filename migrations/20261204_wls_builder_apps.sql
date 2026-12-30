-- Phase 1: Verified WavelengthScript Builder Apps & address-only sats payment links.
-- Never writes wallet balances directly; every payment links an authoritative internal-finance receipt.
CREATE TABLE IF NOT EXISTS wls_builder_apps (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  builder_wallet_address text NOT NULL,
  build_id uuid NOT NULL UNIQUE,
  profile text NOT NULL,
  program_digest text NOT NULL,
  result_digest text NOT NULL,
  cycles integer NOT NULL,
  public_block_id varchar(36),
  title text NOT NULL,
  description text NOT NULL,
  price_sats bigint NOT NULL DEFAULT 0 CHECK (price_sats >= 0 AND price_sats <= 10000000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wls_builder_apps_active_idx
  ON wls_builder_apps(status, created_at DESC, id);

CREATE INDEX IF NOT EXISTS wls_builder_apps_owner_idx
  ON wls_builder_apps(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wls_builder_app_payments (
  id uuid PRIMARY KEY,
  app_id uuid NOT NULL REFERENCES wls_builder_apps(id),
  receipt_id uuid NOT NULL UNIQUE,
  payer_wallet_address text NOT NULL,
  builder_wallet_address text NOT NULL,
  amount_sats bigint NOT NULL CHECK (amount_sats > 0),
  kind text NOT NULL CHECK (kind IN ('purchase', 'tip')),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wls_builder_app_payments_app_idx
  ON wls_builder_app_payments(app_id, recorded_at DESC);
