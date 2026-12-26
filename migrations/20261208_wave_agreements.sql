-- Wave Agreements: private, participant-only drafts, amendments, comments and
-- version-bound signatures. Non-financial: no wallet, balance or fee columns.
-- Versions are append-only; a trigger refuses UPDATE and DELETE so an earlier
-- version can never be silently overwritten.
CREATE TABLE IF NOT EXISTS wave_agreements (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  creator_id varchar NOT NULL,
  status text NOT NULL DEFAULT 'drafting' CHECK (status IN ('drafting', 'final')),
  current_version integer NOT NULL CHECK (current_version >= 1),
  final_version integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  finalised_at timestamptz,
  CHECK ((status = 'final') = (final_version IS NOT NULL AND finalised_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS wave_agreement_participants (
  agreement_id uuid NOT NULL REFERENCES wave_agreements(id),
  user_id varchar NOT NULL,
  username text NOT NULL,
  wave_address text NOT NULL,
  role text NOT NULL CHECK (role IN ('initiator', 'participant')),
  position integer NOT NULL CHECK (position >= 0),
  last_seen_version integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agreement_id, user_id),
  UNIQUE (agreement_id, position)
);
CREATE INDEX IF NOT EXISTS wave_agreement_participant_user_idx ON wave_agreement_participants(user_id, agreement_id);

CREATE TABLE IF NOT EXISTS wave_agreement_versions (
  agreement_id uuid NOT NULL REFERENCES wave_agreements(id),
  version integer NOT NULL CHECK (version >= 1),
  author_id varchar NOT NULL,
  kind text NOT NULL CHECK (kind IN ('draft', 'amendment')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  content text NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  characters integer NOT NULL CHECK (characters BETWEEN 1 AND 4096),
  anchor_nm double precision NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agreement_id, version)
);

CREATE OR REPLACE FUNCTION wave_agreement_versions_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Wave agreement versions are append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS wave_agreement_versions_append_only ON wave_agreement_versions;
CREATE TRIGGER wave_agreement_versions_append_only BEFORE UPDATE OR DELETE ON wave_agreement_versions
  FOR EACH ROW EXECUTE FUNCTION wave_agreement_versions_append_only();

CREATE TABLE IF NOT EXISTS wave_agreement_comments (
  id uuid PRIMARY KEY,
  agreement_id uuid NOT NULL REFERENCES wave_agreements(id),
  version integer NOT NULL,
  author_id varchar NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agreement_id, version) REFERENCES wave_agreement_versions(agreement_id, version)
);
CREATE INDEX IF NOT EXISTS wave_agreement_comments_idx ON wave_agreement_comments(agreement_id, created_at, id);

-- One signature slot per participant per version. A slot is "pending" while the
-- contract-signing request is in flight; cleared_at records that a later
-- version superseded it (the earlier chain record itself is never erased).
CREATE TABLE IF NOT EXISTS wave_agreement_signatures (
  agreement_id uuid NOT NULL,
  version integer NOT NULL,
  user_id varchar NOT NULL,
  request_id uuid NOT NULL UNIQUE,
  receipt_id uuid UNIQUE,
  signed_at timestamptz,
  cleared_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agreement_id, version, user_id),
  FOREIGN KEY (agreement_id, version) REFERENCES wave_agreement_versions(agreement_id, version),
  FOREIGN KEY (agreement_id, user_id) REFERENCES wave_agreement_participants(agreement_id, user_id),
  CHECK ((receipt_id IS NULL) = (signed_at IS NULL))
);

-- Each participant's own agreement chain, linked by wavelength anchor.
CREATE TABLE IF NOT EXISTS wave_agreement_chain_links (
  user_id varchar NOT NULL,
  position integer NOT NULL CHECK (position >= 1),
  agreement_id uuid NOT NULL REFERENCES wave_agreements(id),
  version integer NOT NULL,
  content_hash text NOT NULL,
  signer_key_id text NOT NULL CHECK (signer_key_id ~ '^[a-f0-9]{64}$'),
  anchor_nm double precision NOT NULL,
  previous_anchor_nm double precision,
  previous_link_hash text NOT NULL CHECK (previous_link_hash ~ '^[a-f0-9]{64}$'),
  link_hash text NOT NULL UNIQUE CHECK (link_hash ~ '^[a-f0-9]{64}$'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, position),
  UNIQUE (user_id, agreement_id),
  CHECK ((position = 1) = (previous_anchor_nm IS NULL))
);
