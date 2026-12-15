-- ALM2-195 · Cestino delle opportunità scelte dal Radar (canvas TBGNQYdrFYqWt1StaNH1PG, tavola F, approvato da Dante il 15/12/2026).
-- «Sposta nel cestino» non cancella: il segnale passa a «scartato» e il progetto in archivio; qui resta chi, quando e com'era prima,
-- così «Rimetti» li riporta esattamente com'erano. Solo aggiunte.
ALTER TABLE crm_signals ADD COLUMN IF NOT EXISTS trashed_at TIMESTAMPTZ;
ALTER TABLE crm_signals ADD COLUMN IF NOT EXISTS trashed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE crm_signals ADD COLUMN IF NOT EXISTS trashed_prev JSONB;
CREATE INDEX IF NOT EXISTS crm_signals_trashed ON crm_signals (trashed_at) WHERE trashed_at IS NOT NULL;
