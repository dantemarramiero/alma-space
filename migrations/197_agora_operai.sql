-- ALM2-160 Bacheca operai sul telefono (canvas HcDs5yDWRUeQrefcZZ3tUQ, approvato da Dante il 12/12/2026).
-- «Porta un amico»: la segnalazione arriva all'HR per email; qui ne resta una copia, così non si perde se l'email non parte.
CREATE TABLE IF NOT EXISTS agora_referrals (
  id           SERIAL PRIMARY KEY,
  author_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  nome         TEXT NOT NULL,
  cognome      TEXT NOT NULL,
  email        TEXT NOT NULL,
  telefono     TEXT,
  mestiere     TEXT,
  descrizione  TEXT,
  cv_name      TEXT,
  cv_mime      TEXT,
  cv_data      BYTEA,
  emailed_to   TEXT[] NOT NULL DEFAULT '{}',
  emailed_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agora_referrals_created ON agora_referrals (created_at DESC);
