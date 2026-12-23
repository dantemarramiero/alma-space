-- HQSE · creazione e modifica dei cantieri (canvas approvato il 23/12/2026, scheda «Aggiungi un cantiere» di Vittoria RMS).
-- Codice, denominazione, localizzazione, date e capocommessa stanno in `cantieri` (usata anche dal resto di Alma Space);
-- i campi propri di HQSE e di Vittoria vanno qui, così la tabella comune non cambia.
CREATE TABLE IF NOT EXISTS hqse_cantieri_dati (
  cantiere_id          INTEGER PRIMARY KEY REFERENCES cantieri(id) ON DELETE CASCADE,
  destinazione         TEXT NOT NULL DEFAULT '',
  a_terra              BOOLEAN NOT NULL DEFAULT false,
  rif_esterno          TEXT NOT NULL DEFAULT '',                -- riferimento a prodotto esterno
  lettore_virtuale     TEXT NOT NULL DEFAULT '',
  reminder_days        INTEGER CHECK (reminder_days IS NULL OR reminder_days BETWEEN 0 AND 365),
  permessi_estesi      BOOLEAN NOT NULL DEFAULT false,          -- gestione dei permessi di lavoro estesi (modulo futuro)
  uscita_automatica    BOOLEAN NOT NULL DEFAULT false,          -- presenze (modulo futuro)
  reg_visitatori       BOOLEAN NOT NULL DEFAULT true,           -- registrazione automatica dei visitatori di altri cantieri
  lavori               TEXT NOT NULL DEFAULT '',                -- descrizione dei lavori
  cse_email            TEXT NOT NULL DEFAULT '',
  cse_lang             TEXT NOT NULL DEFAULT 'it',
  resp1_email          TEXT NOT NULL DEFAULT '',                -- diventa il capocommessa (cantieri.chief_email)
  resp1_lang           TEXT NOT NULL DEFAULT 'it',
  resp2_email          TEXT NOT NULL DEFAULT '',
  resp2_lang           TEXT NOT NULL DEFAULT 'it',
  auth_azienda         BOOLEAN NOT NULL DEFAULT true,           -- «Associa all'azienda»
  auth_risorse_interne BOOLEAN NOT NULL DEFAULT false,          -- «Associa a tutte le risorse umane interne dell'azienda»
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hqse_cantiere_committenti (
  id           SERIAL PRIMARY KEY,
  cantiere_id  INTEGER NOT NULL REFERENCES cantieri(id) ON DELETE CASCADE,
  subject_id   INTEGER NOT NULL REFERENCES crm_subjects(id) ON DELETE CASCADE,
  date_from    DATE NOT NULL,
  date_to      DATE NOT NULL,
  UNIQUE (cantiere_id, subject_id)
);
