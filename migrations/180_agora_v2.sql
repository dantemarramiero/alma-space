-- Alma Agorà v2 (ALM2-123, canvas approvato da Dante il 01/12/2026): quello che c'era nella vecchia intranet.
-- 1) Tipi di post nuovi: «comunicazione» (comunicazioni aziendali, le scrivono gli amministratori), «forum»
--    (una discussione con un titolo; le risposte sono i commenti) e «mercatino» (annunci tra colleghi).
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_kind_check;
ALTER TABLE posts ADD CONSTRAINT posts_kind_check CHECK (kind IN ('post', 'grazie', 'cantiere', 'comunicazione', 'forum', 'mercatino'));
ALTER TABLE posts ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '';

-- 2) Documenti aziendali: manuali e certificazioni/politiche. Ognuno è un collegamento (SharePoint, OneDrive, sito)
--    oppure un PDF caricato (tabella media). Li gestiscono gli amministratori; li leggono tutti.
CREATE TABLE IF NOT EXISTS company_docs (
  id          SERIAL PRIMARY KEY,
  category    TEXT NOT NULL CHECK (category IN ('manuali', 'certificazioni')),
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  owner       TEXT NOT NULL DEFAULT '',          -- chi lo cura (es. «Qualità», «Ester D'andrea»)
  url         TEXT NOT NULL DEFAULT '',
  media_id    INTEGER REFERENCES media(id) ON DELETE SET NULL,
  file_name   TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_docs_cat_idx ON company_docs(category, position, id);

-- 3) Storie (richiesta di Dante del 01/12): «mi piace» e risposte. La risposta la legge solo chi ha pubblicato la
--    storia (come un messaggio), e gli arriva in campanella; i «mi piace» li vede l'autore nell'elenco di chi l'ha vista.
CREATE TABLE IF NOT EXISTS story_likes (
  story_id   INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);
CREATE TABLE IF NOT EXISTS story_replies (
  id         SERIAL PRIMARY KEY,
  story_id   INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS story_replies_story_idx ON story_replies(story_id, id);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('like', 'comment', 'reply', 'mention', 'comment_like', 'pin', 'note_mention', 'rda_new', 'rda_accepted', 'rda_rejected',
                  'due_tomorrow', 'overdue_project', 'software_proposal', 'mezzi', 'ticket_reminder', 'energy', 'strategy', 'it',
                  'new_post', 'ticket_assigned', 'a3_update', 'crm', 'hr', 'feedback', 'evento', 'story_like', 'story_reply'));
