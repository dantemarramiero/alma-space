-- HQSE · «Scadenza associazione» delle checklist e modelli dei documenti (canvas approvato il 23/12/2026, guida di Vittoria sulla riattivazione).
-- Una checklist con la scadenza passata è «non valida»: resta associata al fornitore ma non conta nei totali, nei cantieri,
-- nelle scadenze e il fornitore non la vede nel portale. Togliendo la data si riattiva.
ALTER TABLE hqse_assignments ADD COLUMN IF NOT EXISTS valid_to DATE;

-- il file del modello di un tipo di documento (di base c'era solo il nome in hqse_doc_types.template_name)
CREATE TABLE IF NOT EXISTS hqse_doc_type_files (
  doc_type_id INTEGER PRIMARY KEY REFERENCES hqse_doc_types(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  data        BYTEA NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
