-- HQSE · Documenti dei fornitori come risultano in Vittoria (sola lettura).
-- È uno «scatto» del file «DocumentStatus» (foglio Documenti Fornitori): ogni caricamento sostituisce il precedente.
-- Non entra nelle checklist di Alma e non conta nei «documenti in regola»: serve a vedere cosa c'era in Vittoria.
CREATE TABLE IF NOT EXISTS hqse_vittoria_docs (
  id               SERIAL PRIMARY KEY,
  supplier_id      INTEGER NOT NULL REFERENCES hqse_suppliers(id) ON DELETE CASCADE,
  doc_name         TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT '',   -- Stato Documento: Da inserire, Approvato, Scaduto, Rifiutato, In scadenza, In attesa di convalida
  valid_from       DATE,                       -- Valido dal
  valid_to         DATE,                       -- Data Scadenza
  site             TEXT NOT NULL DEFAULT '',   -- Cantiere («Tutti» o il codice)
  checklist_state  TEXT NOT NULL DEFAULT '',   -- Stato CheckList: Valido, Valido con avvertimenti, Non valido
  created_on       DATE,                       -- Data Creazione
  loaded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  loaded_by        INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS hqse_vittoria_docs_supplier ON hqse_vittoria_docs (supplier_id);
