-- HQSE · Checklist del fornitore come tabella (come in Vittoria): «Obbligatorio» per documento e «Note allegato».
-- required: un documento non obbligatorio, finché manca, non conta nei documenti in regola e non blocca (es. «se applicabile»).
-- Chi c'era prima resta obbligatorio: niente cambia finché HQSE non spegne la casella in Checklist e regole.
ALTER TABLE hqse_checklist_docs ADD COLUMN IF NOT EXISTS required BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE hqse_documents ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';   -- nota di HQSE sul file caricato
