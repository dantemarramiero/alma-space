-- Eventi di Alma Agorà, le funzioni nuove (tavole p-evento e p-evento-edit approvate da Dante il 01/12/2026):
-- copertina, dove (un posto con indirizzo, online su Teams, in sede), programma della giornata, domande a chi aderisce,
-- lista d'attesa quando i posti finiscono, domande e messaggi sotto l'evento, biglietto con QR e check-in all'ingresso.
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS cover_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS place_kind TEXT NOT NULL DEFAULT 'posto' CHECK (place_kind IN ('posto', 'online', 'sede'));
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS online_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS company_event_program (
  id        SERIAL PRIMARY KEY,
  event_id  INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL DEFAULT 0,
  time      TEXT NOT NULL DEFAULT '',
  title     TEXT NOT NULL,
  note      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS company_event_program_event_idx ON company_event_program(event_id, position);

-- domande a chi aderisce: scelta (Carne / Pesce), sì/no (Navetta), testo libero (Intolleranze)
CREATE TABLE IF NOT EXISTS company_event_questions (
  id        SERIAL PRIMARY KEY,
  event_id  INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL DEFAULT 0,
  kind      TEXT NOT NULL CHECK (kind IN ('scelta', 'si_no', 'testo')),
  label     TEXT NOT NULL,
  options   JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS company_event_questions_event_idx ON company_event_questions(event_id, position);
CREATE TABLE IF NOT EXISTS company_event_answers (
  question_id INTEGER NOT NULL REFERENCES company_event_questions(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value       TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, user_id)
);

-- domande e messaggi sotto l'evento (una risposta sotto un messaggio)
CREATE TABLE IF NOT EXISTS company_event_comments (
  id         SERIAL PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  parent_id  INTEGER REFERENCES company_event_comments(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_event_comments_event_idx ON company_event_comments(event_id, id);

-- lista d'attesa, biglietto e check-in
ALTER TABLE company_event_rsvps DROP CONSTRAINT IF EXISTS company_event_rsvps_answer_check;
ALTER TABLE company_event_rsvps ADD CONSTRAINT company_event_rsvps_answer_check CHECK (answer IN ('si', 'no', 'attesa'));
ALTER TABLE company_event_rsvps ADD COLUMN IF NOT EXISTS ticket_token TEXT UNIQUE;
ALTER TABLE company_event_rsvps ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
