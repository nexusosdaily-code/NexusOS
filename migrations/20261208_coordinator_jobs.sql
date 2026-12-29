-- Development-only, additive Coordinator job store. No backfills, triggers,
-- balance changes or copies of identities, wave addresses or private content.
CREATE TABLE IF NOT EXISTS coordinator_agents (
  agent_id text PRIMARY KEY,
  display_name text NOT NULL,
  band text NOT NULL,
  psi_channel text NOT NULL UNIQUE,
  channel_nm real NOT NULL,
  cadence_ms integer,
  active boolean NOT NULL DEFAULT true,
  registered_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coordinator_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  target_channel text NOT NULL REFERENCES coordinator_agents(psi_channel),
  status text NOT NULL DEFAULT 'waiting',
  priority integer NOT NULL DEFAULT 5,
  refs jsonb NOT NULL DEFAULT '{}'::jsonb,
  deadline_at timestamptz,
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 1,
  claimed_by text,
  lease_until timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer,
  outcome jsonb,
  error_code text,
  person_prompt text,
  resumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coordinator_jobs_status_check CHECK (status IN ('waiting','running','finished','failed','awaiting_person','cancelled')),
  CONSTRAINT coordinator_jobs_priority_check CHECK (priority BETWEEN 1 AND 10),
  CONSTRAINT coordinator_jobs_attempts_check CHECK (max_attempts BETWEEN 1 AND 10 AND attempts >= 0)
);

CREATE INDEX IF NOT EXISTS coordinator_jobs_claim_idx
  ON coordinator_jobs(target_channel, status, priority, run_after);
CREATE INDEX IF NOT EXISTS coordinator_jobs_status_idx
  ON coordinator_jobs(status, updated_at);
