-- Per-file encryption version label for locked Wave Vault files (1 = ML-KEM-768, 2 = X-Wing).
-- Additive and nullable. The server reads the label from the first bytes it stores at upload;
-- it is a display label only. Devices verify the file when opening it. Nothing stored is rewritten.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'wave_vault_files' AND column_name = 'encryption_version'
  ) THEN
    ALTER TABLE wave_vault_files ADD COLUMN encryption_version smallint;
    ALTER TABLE wave_vault_files ADD CONSTRAINT wave_vault_encryption_version_valid
      CHECK (encryption_version IS NULL OR encryption_version IN (1, 2));
    -- Runs once, when the column is first added: every locked file stored before this column
    -- existed was sealed by code that only wrote version 1.
    UPDATE wave_vault_files SET encryption_version = 1
      WHERE media_type IN ('application/vnd.wls.pq-envelope+json', 'application/vnd.wls.pq-envelope-chunked+bin');
  END IF;
END $$;
