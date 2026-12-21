-- HQSE · Anagrafica fornitori completa (canvas approvato il 21/12/2026): le caselle del file «Anagrafica Clienti/Fornitori» che non c'erano.
-- Indirizzo, città, CAP, telefono, email, PEC, sito restano nell'anagrafica unica del CRM (crm_subjects).
ALTER TABLE hqse_suppliers ADD COLUMN IF NOT EXISTS vittoria_code TEXT NOT NULL DEFAULT '';      -- «Codice» del file (non univoco: non serve ad abbinare)
ALTER TABLE hqse_suppliers ADD COLUMN IF NOT EXISTS activity TEXT NOT NULL DEFAULT '';           -- «Attività» / lavorazione
ALTER TABLE hqse_suppliers ADD COLUMN IF NOT EXISTS manager TEXT NOT NULL DEFAULT '';            -- «Responsabile» (persona di contatto)
ALTER TABLE hqse_suppliers ADD COLUMN IF NOT EXISTS is_client BOOLEAN;                           -- è anche cliente di Almacis
ALTER TABLE hqse_suppliers ADD COLUMN IF NOT EXISTS vittoria_created_on DATE;                    -- «Data Creazione»
