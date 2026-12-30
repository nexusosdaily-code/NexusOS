-- Lane check saved with each message and Wave Vault file (shared/wls-lane-hardening.ts).
-- Additive and nullable: existing rows keep NULL and are read as before.
ALTER TABLE lambda_messages ADD COLUMN IF NOT EXISTS lane_tag text;
ALTER TABLE wave_vault_files ADD COLUMN IF NOT EXISTS lane_tag varchar(32);
