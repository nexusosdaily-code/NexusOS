ALTER TABLE wls_build_receipts ADD COLUMN IF NOT EXISTS asset_manifest jsonb;

CREATE TABLE IF NOT EXISTS wls_build_assets (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  request_id uuid NOT NULL,
  size integer NOT NULL,
  digest text NOT NULL,
  state text NOT NULL DEFAULT 'pending',
  object_id uuid,
  generation text,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS wls_build_assets_owner_idx ON wls_build_assets(owner_id, request_id);
CREATE INDEX IF NOT EXISTS wls_build_assets_expiry_idx ON wls_build_assets(expires_at, id);
