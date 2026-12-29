-- Person-facing prompts produced by Coordinator agents (Wave Agreement agent).
-- References only: an agreement id, a version number and a fixed prompt code.
-- Never agreement text, titles, comments, wave addresses or file content.
-- One row per person per agreement, so new versions and reminders merge into
-- the same prompt instead of piling up.
CREATE TABLE IF NOT EXISTS agent_prompts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id varchar NOT NULL,
  subject_kind text NOT NULL CHECK (subject_kind IN ('wave_agreement')),
  subject_ref uuid NOT NULL,
  prompt_code text NOT NULL CHECK (prompt_code IN ('review_new_version', 'sign_pending', 'signatures_cleared')),
  version integer NOT NULL CHECK (version >= 1),
  reminders integer NOT NULL DEFAULT 0 CHECK (reminders BETWEEN 0 AND 2),
  merged_events integer NOT NULL DEFAULT 1 CHECK (merged_events >= 1),
  last_reminded_at timestamptz,
  dismissed_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, subject_kind, subject_ref)
);
CREATE INDEX IF NOT EXISTS agent_prompts_open_idx ON agent_prompts(user_id, updated_at DESC)
  WHERE resolved_at IS NULL AND dismissed_at IS NULL;
