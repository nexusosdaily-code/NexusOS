-- Apply only to a disposable pilot database; not part of production startup.
CREATE TABLE IF NOT EXISTS wls_offline_devices (
  id uuid PRIMARY KEY,
  account_id varchar NOT NULL,
  role text NOT NULL CHECK (role IN ('central','peripheral')),
  public_key text NOT NULL UNIQUE,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS wls_offline_devices_account_idx ON wls_offline_devices(account_id);
CREATE TABLE IF NOT EXISTS wls_offline_authorities (
  id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES wls_offline_devices(id),
  address text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS wls_offline_authorities_latest_idx ON wls_offline_authorities(device_id, issued_at DESC);
CREATE TABLE IF NOT EXISTS wls_offline_pairings (
  id uuid PRIMARY KEY,
  proof text NOT NULL,
  confirmation text NOT NULL,
  public_key text NOT NULL,
  role text NOT NULL CHECK (role IN ('central','peripheral')),
  mode text NOT NULL CHECK (mode IN ('enrol','resume')),
  expires_at timestamptz NOT NULL,
  account_id varchar,
  browser_session_id varchar,
  authority_id uuid REFERENCES wls_offline_authorities(id),
  token_hash text UNIQUE,
  session_until timestamptz
);
CREATE INDEX IF NOT EXISTS wls_offline_pairings_expiry_idx ON wls_offline_pairings(expires_at);
CREATE TABLE IF NOT EXISTS wls_offline_evidence (
  operation_id uuid PRIMARY KEY REFERENCES wls_file_operations(id),
  receipt_id uuid NOT NULL UNIQUE,
  evidence jsonb NOT NULL
);
