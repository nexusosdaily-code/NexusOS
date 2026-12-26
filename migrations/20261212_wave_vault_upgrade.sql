-- Owner-chosen upgrade of an older locked Wave Vault file to encryption version 2.
-- Additive only. The new bytes are stored as a separate object first; the file row switches to
-- them (blob_id) in one transaction only after the new upload is confirmed, and the old object is
-- removed afterwards. Nothing is upgraded automatically and no stored bytes are rewritten.
ALTER TABLE wave_vault_files ADD COLUMN IF NOT EXISTS blob_id varchar(36);
CREATE TABLE IF NOT EXISTS wave_vault_replacements(
  id varchar(36) PRIMARY KEY,
  file_id varchar(36) NOT NULL REFERENCES wave_vault_files(id) ON DELETE CASCADE,
  owner_id varchar(36) NOT NULL REFERENCES users(id),
  media_type text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0 AND size <= 268435456),
  sha256 varchar(64),
  generation text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','uploading','uploaded','retiring','abandoned','done')),
  old_blob_id varchar(36),
  old_generation text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  expires_at timestamp NOT NULL
);
CREATE INDEX IF NOT EXISTS wave_vault_replacements_owner_idx ON wave_vault_replacements(owner_id, status);
CREATE INDEX IF NOT EXISTS wave_vault_replacements_file_idx ON wave_vault_replacements(file_id);
