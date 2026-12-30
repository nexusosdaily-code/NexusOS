-- Additive, prospective non-financial evidence. No wallet or historical writes.
CREATE TABLE IF NOT EXISTS wls_file_operations (
  id uuid PRIMARY KEY,
  sender_id varchar NOT NULL,
  recipient_id varchar NOT NULL,
  body jsonb NOT NULL,
  binding text NOT NULL,
  ack_secret text NOT NULL,
  commitment_nonce text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wls_file_sender_created_idx
  ON wls_file_operations(sender_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS wls_file_recipient_created_idx
  ON wls_file_operations(recipient_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS wls_file_receipt_lookup_idx
  ON wls_file_operations ((body->>'receiptId'));
CREATE TABLE IF NOT EXISTS wls_file_signals (
  sequence bigserial PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES wls_file_operations(id),
  sender_id varchar NOT NULL,
  body jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS wls_file_signal_cursor_idx
  ON wls_file_signals(operation_id, sequence);
