-- Phase 3: Real-World Verifiable Proof Service (browser-local SHA-256 stamping).
-- Raw files are never uploaded; only SHA-256 digests and authoritative internal-finance receipts are stored.
CREATE TABLE IF NOT EXISTS wls_document_proofs (
  id uuid PRIMARY KEY,
  owner_id varchar NOT NULL,
  stamper_wallet_address text NOT NULL,
  document_sha256 text NOT NULL,
  label text NOT NULL,
  category text NOT NULL CHECK (category IN ('contract', 'invoice', 'research', 'media', 'dataset', 'other')),
  byte_size bigint,
  receipt_id uuid NOT NULL UNIQUE,
  fee_sats bigint NOT NULL CHECK (fee_sats >= 100),
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
  stamped_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wls_document_proofs_public_idx
  ON wls_document_proofs(visibility, stamped_at DESC, id);

CREATE INDEX IF NOT EXISTS wls_document_proofs_sha256_idx
  ON wls_document_proofs(document_sha256, stamped_at DESC);

CREATE INDEX IF NOT EXISTS wls_document_proofs_owner_idx
  ON wls_document_proofs(owner_id, stamped_at DESC);
