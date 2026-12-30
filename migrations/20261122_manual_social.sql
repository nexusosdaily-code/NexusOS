BEGIN;
CREATE TABLE IF NOT EXISTS manual_social_connect (
  state text PRIMARY KEY, owner_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id text NOT NULL, provider text NOT NULL, verifier text NOT NULL, version uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS manual_social_connect_owner_provider ON manual_social_connect(owner_id,provider);
CREATE INDEX IF NOT EXISTS manual_social_connect_expiry ON manual_social_connect(expires_at);
CREATE TABLE IF NOT EXISTS manual_social_accounts (
  id uuid PRIMARY KEY, revision uuid NOT NULL,
  owner_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL, external_id text NOT NULL, label text NOT NULL, credential text NOT NULL,
  connected_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS manual_social_accounts_owner_peer ON manual_social_accounts(owner_id,provider,external_id);
CREATE TABLE IF NOT EXISTS manual_social_jobs (
  id uuid PRIMARY KEY, owner_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL, account_revision uuid NOT NULL, external_id text NOT NULL, provider text NOT NULL,
  account_label text NOT NULL, draft_id uuid NOT NULL, file_name text NOT NULL, digest text NOT NULL, byte_size integer NOT NULL,
  visibility text NOT NULL, state text NOT NULL, message text NOT NULL, handle text, media_id text,
  version uuid NOT NULL, publish_claimed boolean NOT NULL DEFAULT false,
  result_url text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS manual_social_jobs_exact_media ON manual_social_jobs(owner_id,provider,external_id,digest);
CREATE INDEX IF NOT EXISTS manual_social_jobs_owner_updated ON manual_social_jobs(owner_id,updated_at);
COMMIT;
