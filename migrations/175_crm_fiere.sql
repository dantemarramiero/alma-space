-- Fiere nel CRM (ALM2-109, canvas CRM v19 approvato da Dante il 27/11/2026): la fiera con i colleghi che ci vanno
-- (ognuno con i suoi giorni e il biglietto d'ingresso), l'evento in Outlook, i contatti conosciuti lì segnati da soli
-- e le fiere proposte da Alma per ogni BU.
CREATE TABLE IF NOT EXISTS crm_fairs (
  id                SERIAL PRIMARY KEY,
  name              TEXT NOT NULL,
  date_from         DATE NOT NULL,
  date_to           DATE NOT NULL,
  place             TEXT NOT NULL DEFAULT '',
  stand             TEXT NOT NULL DEFAULT '',
  bu                TEXT NOT NULL DEFAULT '',
  website           TEXT NOT NULL DEFAULT '',
  notes             TEXT NOT NULL DEFAULT '',
  outlook           BOOLEAN NOT NULL DEFAULT true,     -- «Metti la fiera nel calendario Outlook»
  outlook_event_id  TEXT,
  outlook_owner     INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- l'organizzatore dell'evento
  outlook_link      TEXT NOT NULL DEFAULT '',
  outlook_error     TEXT NOT NULL DEFAULT '',
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ,
  CHECK (date_to >= date_from)
);
CREATE INDEX IF NOT EXISTS crm_fairs_dates ON crm_fairs (date_from, date_to) WHERE deleted_at IS NULL;

-- chi di Almacis ci va; senza giorni = tutti i giorni della fiera
CREATE TABLE IF NOT EXISTS crm_fair_people (
  fair_id   INTEGER NOT NULL REFERENCES crm_fairs(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_from  DATE,
  day_to    DATE,
  PRIMARY KEY (fair_id, user_id)
);
CREATE INDEX IF NOT EXISTS crm_fair_people_user ON crm_fair_people (user_id);

-- biglietti d'ingresso: di una persona (user_id) o di tutti (user_id NULL)
CREATE TABLE IF NOT EXISTS crm_fair_tickets (
  id            SERIAL PRIMARY KEY,
  fair_id       INTEGER NOT NULL REFERENCES crm_fairs(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  content_type  TEXT NOT NULL DEFAULT 'application/octet-stream',
  size          INTEGER NOT NULL,
  data          BYTEA NOT NULL,
  added_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_fair_tickets_fair ON crm_fair_tickets (fair_id);

-- chi abbiamo conosciuto alla fiera: aziende e contatti messi nel CRM da un partecipante nei suoi giorni, o a mano
CREATE TABLE IF NOT EXISTS crm_fair_contacts (
  id          SERIAL PRIMARY KEY,
  fair_id     INTEGER NOT NULL REFERENCES crm_fairs(id) ON DELETE CASCADE,
  subject_id  INTEGER REFERENCES crm_subjects(id) ON DELETE CASCADE,
  contact_id  INTEGER REFERENCES crm_contacts(id) ON DELETE CASCADE,
  source      TEXT NOT NULL DEFAULT 'mano' CHECK (source IN ('mano', 'biglietto', 'alma', 'posta')),
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(subject_id, contact_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_fair_contacts_s ON crm_fair_contacts (fair_id, subject_id) WHERE subject_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_fair_contacts_c ON crm_fair_contacts (fair_id, contact_id) WHERE contact_id IS NOT NULL;

-- chi lascia i suoi dati dal QR del biglietto durante la fiera
ALTER TABLE business_card_leads ADD COLUMN IF NOT EXISTS fair_id INTEGER REFERENCES crm_fairs(id) ON DELETE SET NULL;

-- fiere proposte da Alma per ogni BU (ricerca sul web); «Non ci interessa» = scartata, non torna
CREATE TABLE IF NOT EXISTS crm_fair_suggestions (
  id          SERIAL PRIMARY KEY,
  bu          TEXT NOT NULL,
  name        TEXT NOT NULL,
  date_from   DATE,
  date_to     DATE,
  place       TEXT NOT NULL DEFAULT '',
  website     TEXT NOT NULL DEFAULT '',
  why         TEXT NOT NULL DEFAULT '',
  source_url  TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'nuova' CHECK (status IN ('nuova', 'creata', 'scartata')),
  fair_id     INTEGER REFERENCES crm_fairs(id) ON DELETE SET NULL,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  found_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_fair_suggestions_name ON crm_fair_suggestions (bu, lower(name));
CREATE TABLE IF NOT EXISTS crm_fair_searches (
  id        SERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  found     INTEGER NOT NULL DEFAULT 0,
  cost_eur  NUMERIC NOT NULL DEFAULT 0,
  error     TEXT NOT NULL DEFAULT ''
);
