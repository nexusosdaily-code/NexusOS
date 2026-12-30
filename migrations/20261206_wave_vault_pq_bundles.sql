CREATE TABLE IF NOT EXISTS wave_vault_pq_bundles (
  user_id varchar(36) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bundle_json text NOT NULL,
  device_address varchar(80) NOT NULL,
  signer_key_id varchar(64) NOT NULL,
  kem_key_id varchar(64) NOT NULL,
  published_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
