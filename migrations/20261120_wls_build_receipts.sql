-- Prospective, non-financial build evidence only. No source or output is retained.
CREATE TABLE IF NOT EXISTS wls_build_receipts (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  request_id uuid NOT NULL,
  source_digest text NOT NULL,
  profile text NOT NULL,
  program_digest text NOT NULL,
  result_digest text NOT NULL,
  cycles integer NOT NULL,
  nonce text NOT NULL,
  public_id uuid UNIQUE,
  public_block_id varchar(36) UNIQUE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS wls_build_owner_recent_idx
  ON wls_build_receipts(owner_id, recorded_at DESC, id);
