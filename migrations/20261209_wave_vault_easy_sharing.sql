-- Easy private sharing (additive only).
-- 1. Waiting shares: an owner can grant a locked file before the recipient has a
--    published encryption key. The row holds no key wrap until the owner's own
--    device wraps the file key to the recipient's verified published key.
ALTER TABLE wave_vault_grants
  ADD COLUMN IF NOT EXISTS waiting_for_key boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS wave_vault_grants_waiting_idx
  ON wave_vault_grants(file_id) WHERE waiting_for_key;

-- 2. Publish history: records only that a person has published a public
--    encryption key at least once, and when they last unpublished it. Automatic
--    publishing is allowed only when no row exists, so it happens at most once and
--    never after a deliberate unpublish. Holds no key material.
CREATE TABLE IF NOT EXISTS wave_vault_pq_publish_history (
  user_id varchar(36) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  first_published_at timestamp NOT NULL DEFAULT now(),
  unpublished_at timestamp
);
-- People who already have a published key count as having published before.
INSERT INTO wave_vault_pq_publish_history(user_id, first_published_at)
  SELECT user_id, published_at FROM wave_vault_pq_bundles
  ON CONFLICT (user_id) DO NOTHING;
