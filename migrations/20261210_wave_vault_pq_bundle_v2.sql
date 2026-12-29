-- Encryption version 2 (additive only): a person's published encryption key can
-- also carry an X-Wing (ML-KEM-768 + X25519) WLS_PQ_DEVICE_BUNDLE/2 for the same
-- device key. Existing rows keep working through version 1; nothing is rewritten.
ALTER TABLE wave_vault_pq_bundles
  ADD COLUMN IF NOT EXISTS bundle_v2_json text,
  ADD COLUMN IF NOT EXISTS kem_key_id_v2 varchar(64);
