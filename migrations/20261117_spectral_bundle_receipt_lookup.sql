-- Prospective lookup optimisation only: no receipt, balance or historical row
-- is rewritten, deduplicated or reinterpreted. Deliberately NON-UNIQUE: this is
-- not authority to reconcile any pre-existing duplicate receipts.
-- Apply separately after review, outside a transaction (psql -v ON_ERROR_STOP=1).
-- CONCURRENTLY avoids blocking ordinary audit writers while building the index.
-- If interrupted, inspect pg_index.indisvalid before retrying: IF NOT EXISTS
-- does not repair an invalid index. Do not drop an index blindly.
CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_logs_bundle_intent_idx
  ON audit_logs (user_id, (details->>'requestId'))
  WHERE action = 'spectral_bundle_nxt_posted';
