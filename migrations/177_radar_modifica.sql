-- «Modifica la segnalazione» (ALM2-96 e ALM2-106, tavola F2 approvata da Dante il 30/11/2026): chi l'ha segnalata (o la
-- direzione) la corregge; il testo dell'articolo può essere lungo (30.000 caratteri) e avere i passaggi evidenziati (==…==).
ALTER TABLE crm_signals ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE crm_signals ADD COLUMN IF NOT EXISTS edited_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
