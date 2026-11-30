-- Eventi interni di Alma Agorà (ALM2-102, proposta di Vittoria Marinelli, tavole F3/F4 approvate da Dante il 30/11).
-- Gli eventi aziendali che c'erano già (pagina di benvenuto) diventano eventi completi: orario, descrizione, chi
-- organizza, adesioni con scadenza, posti, ospiti, promemoria automatici a giorni scelti da chi organizza, foto.
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS starts_time TEXT NOT NULL DEFAULT '';
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS ends_time TEXT NOT NULL DEFAULT '';
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS organizer_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS rsvp_by DATE;
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS capacity INTEGER CHECK (capacity IS NULL OR capacity > 0);
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS guests_allowed BOOLEAN NOT NULL DEFAULT true;
-- giorni prima della chiusura delle adesioni (a chi non ha risposto) e prima dell'evento (a chi viene); NULL = niente
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS remind_noreply_days INTEGER CHECK (remind_noreply_days IS NULL OR remind_noreply_days BETWEEN 0 AND 60);
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS remind_going_days INTEGER CHECK (remind_going_days IS NULL OR remind_going_days BETWEEN 0 AND 60);
ALTER TABLE company_events ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
UPDATE company_events SET organizer_id = created_by WHERE organizer_id IS NULL;

CREATE TABLE IF NOT EXISTS company_event_rsvps (
  event_id    INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer      TEXT NOT NULL CHECK (answer IN ('si', 'no')),
  guests      INTEGER NOT NULL DEFAULT 0 CHECK (guests BETWEEN 0 AND 5),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS company_event_photos (
  id          SERIAL PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  media_id    INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_event_photos_event_idx ON company_event_photos(event_id, id);

-- avvisi «evento» (promemoria e cambi dell'evento)
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('like', 'comment', 'reply', 'mention', 'comment_like', 'pin', 'note_mention', 'rda_new', 'rda_accepted', 'rda_rejected',
                  'due_tomorrow', 'overdue_project', 'software_proposal', 'mezzi', 'ticket_reminder', 'energy', 'strategy', 'it',
                  'new_post', 'ticket_assigned', 'a3_update', 'crm', 'hr', 'feedback', 'evento'));
