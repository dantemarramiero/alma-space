-- ALM2-221: gli operai entrano senza la password di Microsoft (canvas operai, tavole 27–33, via di Dante 21/12/2026).
-- QR unico alla presentazione → «Chi sei?» dall'organigramma → PIN di 4 numeri → un amministratore o l'HR conferma.
-- Il telefono resta collegato a quella persona: users.email = org_people.email, così valgono tutti i collegamenti di oggi.

ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash TEXT;                 -- scrypt del PIN (NULL = niente PIN)
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_errori INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_bloccato_at TIMESTAMPTZ;   -- dopo 5 PIN sbagliati: serve l'HR

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS via_pin BOOLEAN NOT NULL DEFAULT false; -- entrato col PIN: niente Microsoft da ricontrollare

CREATE TABLE IF NOT EXISTS accesso_richieste (
  id          SERIAL PRIMARY KEY,
  email       TEXT NOT NULL,                 -- la persona scelta in «Chi sei?» (org_people.email, minuscolo)
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,          -- sha256 del segreto che il telefono tiene nel cookie mentre aspetta
  pin_hash    TEXT NOT NULL,
  device      TEXT,                          -- «iPhone», «Android»… per riconoscere il telefono in sala
  stato       TEXT NOT NULL DEFAULT 'attesa' CHECK (stato IN ('attesa', 'confermata', 'rifiutata', 'annullata', 'usata')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at  TIMESTAMPTZ,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS accesso_richieste_email_idx ON accesso_richieste (email, stato);
