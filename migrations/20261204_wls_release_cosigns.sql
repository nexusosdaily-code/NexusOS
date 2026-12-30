-- Stage 4 Governance Step 1: Multi-Operator Release Co-Signing for wls-verify.live.
-- Enforces one co-signature per account (owner_id) per release_tag at the database level,
-- preventing Sybil inflation from spinning up multiple mirrors. Zero wallet balance writes.
CREATE TABLE IF NOT EXISTS wls_release_cosigns (
  id uuid PRIMARY KEY,
  release_tag text NOT NULL,
  owner_id varchar NOT NULL,
  operator_id uuid NOT NULL REFERENCES wls_mirror_operators(id),
  operator_wallet_address text NOT NULL,
  rebuilt_release_sha256 text NOT NULL,
  build_environment text NOT NULL,
  notes text NOT NULL DEFAULT '',
  attestation_sha256 text NOT NULL,
  cosigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_tag, owner_id)
);

CREATE INDEX IF NOT EXISTS wls_release_cosigns_release_idx
  ON wls_release_cosigns(release_tag, cosigned_at DESC, id);

CREATE INDEX IF NOT EXISTS wls_release_cosigns_operator_idx
  ON wls_release_cosigns(operator_id, cosigned_at DESC);
