-- Synthetic schema matching shared/schema.ts, never copied from a live database.
-- The caller must select its disposable test schema before executing this file.
CREATE TABLE blockchain_blocks (
  id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
  block_number integer NOT NULL UNIQUE,
  content text NOT NULL,
  wavelength_nm numeric(10,4) NOT NULL,
  psi_channel text NOT NULL,
  wdm integer NOT NULL,
  oam integer NOT NULL,
  polarisation text NOT NULL,
  band text NOT NULL,
  energy_joules numeric(30,20) NOT NULL,
  lambda_mass_kg numeric(30,20) NOT NULL,
  frequency_hz numeric(30,4) NOT NULL,
  previous_psi text,
  nxt_reward numeric(20,8) NOT NULL DEFAULT 0,
  miner_address text,
  tx_count integer NOT NULL DEFAULT 0,
  transactions jsonb DEFAULT '[]'::jsonb,
  mined_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX blockchain_blocks_number_idx ON blockchain_blocks(block_number);
CREATE INDEX blockchain_blocks_psi_idx ON blockchain_blocks(psi_channel);
CREATE INDEX blockchain_blocks_band_idx ON blockchain_blocks(band);
