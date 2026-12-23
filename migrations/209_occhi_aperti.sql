-- ALM2-225 · Occhi aperti: segnalazioni e proposte su sicurezza e ambiente (canvas UTuozyADxfDq3xNxxuoDD8, approvato da Dante il 23/12/2026).

CREATE TABLE IF NOT EXISTS occhi_segnalazioni (
  id            SERIAL PRIMARY KEY,
  tipo          TEXT NOT NULL CHECK (tipo IN ('segnalazione', 'proposta')),
  categoria     TEXT CHECK (categoria IN ('pericolo', 'mezzo', 'ambiente', 'altro')),  -- solo per le segnalazioni
  author_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cantiere_id   INTEGER REFERENCES cantieri(id) ON DELETE SET NULL,                    -- proposta senza cantiere = in tutti i cantieri
  testo         TEXT NOT NULL,
  soluzione     TEXT NOT NULL DEFAULT '',                                              -- proposta: a che cosa serve
  stato         TEXT NOT NULL DEFAULT 'inviata' CHECK (stato IN ('inviata', 'presa', 'sistemata', 'rifiutata')),  -- rifiutata = «Non si può fare»
  assegnata_a   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  entro         DATE,
  presa_at      TIMESTAMPTZ,
  chiusa_at     TIMESTAMPTZ,
  chiusura      TEXT NOT NULL DEFAULT '',                                              -- come si è risolto, come si fa adesso o perché non si può fare
  condivisa     BOOLEAN NOT NULL DEFAULT false,                                        -- la vedono tutti i cantieri, senza il nome
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS occhi_segnalazioni_author_idx ON occhi_segnalazioni(author_id);
CREATE INDEX IF NOT EXISTS occhi_segnalazioni_stato_idx ON occhi_segnalazioni(stato);

-- risposte di HQSE e aggiunte di chi ha segnalato
CREATE TABLE IF NOT EXISTS occhi_messaggi (
  id               SERIAL PRIMARY KEY,
  segnalazione_id  INTEGER NOT NULL REFERENCES occhi_segnalazioni(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  hqse             BOOLEAN NOT NULL DEFAULT false,
  testo            TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS occhi_messaggi_segnalazione_idx ON occhi_messaggi(segnalazione_id);

CREATE TABLE IF NOT EXISTS occhi_media (
  segnalazione_id  INTEGER NOT NULL REFERENCES occhi_segnalazioni(id) ON DELETE CASCADE,
  media_id         INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  momento          TEXT NOT NULL CHECK (momento IN ('prima', 'aggiunta', 'dopo')),
  messaggio_id     INTEGER REFERENCES occhi_messaggi(id) ON DELETE CASCADE,
  PRIMARY KEY (segnalazione_id, media_id)
);
CREATE INDEX IF NOT EXISTS occhi_media_media_idx ON occhi_media(media_id);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('like', 'comment', 'reply', 'mention', 'comment_like', 'pin', 'note_mention', 'rda_new', 'rda_accepted', 'rda_rejected',
                  'due_tomorrow', 'overdue_project', 'software_proposal', 'mezzi', 'ticket_reminder', 'energy', 'strategy', 'it',
                  'new_post', 'ticket_assigned', 'a3_update', 'crm', 'hr', 'feedback', 'evento', 'story_like', 'story_reply', 'foto_anno', 'occhi_aperti'));
