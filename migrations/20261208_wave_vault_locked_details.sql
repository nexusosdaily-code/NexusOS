-- Locked file names: encrypted name/folder record for files locked on the owner's device.
-- Additive and nullable: older files and unencrypted files keep their plain name and folder.
ALTER TABLE wave_vault_files
  ADD COLUMN IF NOT EXISTS locked_details text;
ALTER TABLE wave_vault_grants
  ADD COLUMN IF NOT EXISTS details_key_wrap text;
