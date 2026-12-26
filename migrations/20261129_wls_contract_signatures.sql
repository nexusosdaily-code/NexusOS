-- Prospective, non-financial contract signatures. Contract text is never stored;
-- only its SHA-256, the signed record and the private commitment opening.
CREATE TABLE IF NOT EXISTS wls_contract_signatures (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  request_id uuid NOT NULL,
  content_hash text NOT NULL,
  content_bytes integer NOT NULL,
  signed_record jsonb NOT NULL,
  public_record jsonb NOT NULL,
  opening text NOT NULL,
  public_block_id varchar(36) NOT NULL UNIQUE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS wls_contract_owner_recent_idx
  ON wls_contract_signatures(owner_id, recorded_at DESC, id);
