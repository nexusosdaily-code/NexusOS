-- Private, bounded invitation state; no change to historical receipts or wallet data.
CREATE TABLE IF NOT EXISTS wls_file_invites (
  recipient_id varchar PRIMARY KEY,
  wave_address text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);
