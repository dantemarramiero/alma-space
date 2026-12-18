-- ALM2-202 · Operai: concorso «Foto dell'anno», consenso al primo accesso (canvas HcDs5yDWRUeQrefcZZ3tUQ, approvato da Dante il 18/12/2026).

-- chi ha fatto la foto di un post: chi pubblica è sempre autore, qui ci sono anche i colleghi che indica
CREATE TABLE IF NOT EXISTS post_autori (
  post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS post_autori_user_idx ON post_autori(user_id);

-- una foto esclusa dal concorso da HQSE o HR (resta in bacheca, non conta in classifica)
ALTER TABLE posts ADD COLUMN IF NOT EXISTS gara_esclusa_at TIMESTAMPTZ;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS gara_esclusa_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS gara_motivo TEXT;

-- accettazione di termini d'uso e informativa privacy (compreso l'uso dell'immagine), una riga per versione
CREATE TABLE IF NOT EXISTS consensi_privacy (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  versione   INTEGER NOT NULL,
  accettato  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, versione)
);

-- avviso all'autore quando una foto è esclusa o riammessa
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('like', 'comment', 'reply', 'mention', 'comment_like', 'pin', 'note_mention', 'rda_new', 'rda_accepted', 'rda_rejected',
                  'due_tomorrow', 'overdue_project', 'software_proposal', 'mezzi', 'ticket_reminder', 'energy', 'strategy', 'it',
                  'new_post', 'ticket_assigned', 'a3_update', 'crm', 'hr', 'feedback', 'evento', 'story_like', 'story_reply', 'foto_anno'));
