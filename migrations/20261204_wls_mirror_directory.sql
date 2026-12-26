-- Phase 2: Community Mirror & Checkpoint Observer Directory + address-only sats bounty links.
-- Zero new wallet balance writers; every bounty links an authoritative internal-finance receipt.
CREATE TABLE IF NOT EXISTS wls_mirror_operators (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  operator_wallet_address text NOT NULL,
  mirror_url text NOT NULL UNIQUE,
  label text NOT NULL,
  operator_kind text NOT NULL CHECK (operator_kind IN ('mirror', 'observer', 'both')),
  declared_release_sha256 text NOT NULL,
  latest_checkpoint_height integer,
  latest_checkpoint_hash text,
  operator_disclosure text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wls_mirror_operators_active_idx
  ON wls_mirror_operators(status, created_at DESC, id);

CREATE INDEX IF NOT EXISTS wls_mirror_operators_owner_idx
  ON wls_mirror_operators(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wls_mirror_bounties (
  id uuid PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES wls_mirror_operators(id),
  receipt_id uuid NOT NULL UNIQUE,
  sponsor_wallet_address text NOT NULL,
  operator_wallet_address text NOT NULL,
  amount_sats bigint NOT NULL CHECK (amount_sats > 0),
  note text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wls_mirror_bounties_operator_idx
  ON wls_mirror_bounties(operator_id, recorded_at DESC);
