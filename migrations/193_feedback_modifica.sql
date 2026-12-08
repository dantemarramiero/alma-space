-- «I miei feedback» (ALM2-144; numero 193: 190–192 sono di ALM2-141/142/143): scheda completa, Modifica e Ritira
-- finché il feedback è «Da valutare», poi solo note. Tutto va anche su Linear; se Linear non risponde resta in coda
-- qui e parte al giro dei 15 minuti, come l'invio.

-- nuovo esito: ritirato dall'autore (su Linear: commento «Motivo: ritirato dall'autore» e Canceled)
ALTER TABLE feedback DROP CONSTRAINT IF EXISTS feedback_outcome_check;
ALTER TABLE feedback ADD CONSTRAINT feedback_outcome_check
  CHECK (outcome IN ('da_valutare', 'approvato', 'risolto', 'non_accolto', 'doppione', 'ritirato'));

ALTER TABLE feedback
  ADD COLUMN edited_at        TIMESTAMPTZ,                     -- ultima modifica dell'autore
  ADD COLUMN linear_stale     BOOLEAN NOT NULL DEFAULT false,  -- testo/tipo/foto cambiati e non ancora su Linear
  ADD COLUMN withdrawn_at     TIMESTAMPTZ,                     -- ritirato dall'autore
  ADD COLUMN withdraw_sent    BOOLEAN NOT NULL DEFAULT false,  -- ritiro già scritto su Linear
  ADD COLUMN photos_on_ticket BOOLEAN NOT NULL DEFAULT false;  -- feedback di prima: le foto sono solo sull'issue

-- prima di oggi le foto si cancellavano dopo il caricamento su Linear: per quei feedback restano solo sul ticket
UPDATE feedback SET photos_on_ticket = true WHERE linear_id IS NOT NULL;

-- da ora le foto restano anche qui (per la scheda); asset_url = indirizzo su Linear una volta caricata
ALTER TABLE feedback_images ADD COLUMN asset_url TEXT;

-- note dell'autore dopo la valutazione: diventano commenti sull'issue
CREATE TABLE feedback_notes (
  id                 SERIAL PRIMARY KEY,
  feedback_id        INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  body               TEXT NOT NULL,
  linear_comment_id  TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX feedback_notes_fb_idx ON feedback_notes (feedback_id);
