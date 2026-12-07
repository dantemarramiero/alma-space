-- ALM2-128 HR Point e ALM2-127 iniziative solidali e Cantiere solidale
-- (canvas U6MsMxiifbj2WDANpMCdXY approvato da Dante il 03/12/2026).

-- HR Point: per ogni tipo di appuntamento l'incaricato HR (Impostazioni «chi segue cosa»)
CREATE TABLE IF NOT EXISTS hr_point_types (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  hr_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  minutes     INTEGER NOT NULL DEFAULT 30 CHECK (minutes IN (15, 30, 45, 60)),
  private     BOOLEAN NOT NULL DEFAULT false,          -- punto di ascolto: l'invito non dice il motivo
  place       TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- le ore in cui ogni incaricato fa HR Point (dentro queste, gli orari liberi del suo Outlook)
CREATE TABLE IF NOT EXISTS hr_point_hours (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday   INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 5),
  start_hm  TEXT NOT NULL CHECK (start_hm ~ '^\d{2}:\d{2}$'),
  end_hm    TEXT NOT NULL CHECK (end_hm ~ '^\d{2}:\d{2}$'),
  PRIMARY KEY (user_id, weekday, start_hm)
);
CREATE TABLE IF NOT EXISTS hr_point_bookings (
  id          SERIAL PRIMARY KEY,
  type_id     INTEGER NOT NULL REFERENCES hr_point_types(id) ON DELETE RESTRICT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hr_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  start_at    TIMESTAMP NOT NULL,                        -- ora italiana
  end_at      TIMESTAMP NOT NULL,
  teams       BOOLEAN NOT NULL DEFAULT false,
  note        TEXT NOT NULL DEFAULT '',
  event_id    TEXT NOT NULL DEFAULT '',                  -- evento Outlook nel calendario di chi prenota
  status      TEXT NOT NULL DEFAULT 'prenotato' CHECK (status IN ('prenotato', 'annullato')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_point_bookings_hr ON hr_point_bookings (hr_user_id, start_at) WHERE status = 'prenotato';
CREATE UNIQUE INDEX IF NOT EXISTS hr_point_bookings_slot ON hr_point_bookings (hr_user_id, start_at) WHERE status = 'prenotato';

INSERT INTO hr_point_types (name, minutes, private, sort)
SELECT * FROM (VALUES ('Busta paga', 30, false, 1), ('Punto di ascolto', 45, true, 2), ('Ferie, permessi e malattia', 15, false, 3),
  ('Welfare e rimborsi', 30, false, 4), ('Documenti e certificati', 15, false, 5), ('Formazione', 30, false, 6), ('Altro', 30, false, 7)) AS t(name, minutes, private, sort)
WHERE NOT EXISTS (SELECT 1 FROM hr_point_types);

-- Iniziative solidali (Eventi e iniziative): obiettivo con unità (kg, euro, ore, posti) che si riempie con chi partecipa
CREATE TABLE IF NOT EXISTS agora_initiatives (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body        TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT 'raccolta' CHECK (kind IN ('raccolta', 'volontariato')),
  goal        NUMERIC,
  unit        TEXT NOT NULL DEFAULT '',
  ends_on     DATE,
  owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  photo_id    INTEGER REFERENCES media(id) ON DELETE SET NULL,
  closed      BOOLEAN NOT NULL DEFAULT false,
  shifts      JSONB NOT NULL DEFAULT '[]',                -- volontariato: [{ key, day, from, to, seats }]
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agora_initiative_joins (
  initiative_id INTEGER NOT NULL REFERENCES agora_initiatives(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        NUMERIC NOT NULL DEFAULT 0,
  note          TEXT NOT NULL DEFAULT '',
  shift         TEXT NOT NULL DEFAULT '',                 -- volontariato: il turno scelto
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (initiative_id, user_id)
);

-- Cantiere solidale: oggetti usati e resi di cantiere tra colleghi
CREATE TABLE IF NOT EXISTS solidale_items (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  origin      TEXT NOT NULL DEFAULT 'mio' CHECK (origin IN ('cantiere', 'ufficio', 'mio')),
  category    TEXT NOT NULL DEFAULT 'altro' CHECK (category IN ('materiali', 'attrezzi', 'arredi', 'elettronica', 'altro')),
  commessa    TEXT NOT NULL DEFAULT '',
  pickup      TEXT NOT NULL DEFAULT '',
  price       NUMERIC CHECK (price IS NULL OR price >= 0),
  pickup_by   DATE,
  status      TEXT NOT NULL DEFAULT 'disponibile' CHECK (status IN ('disponibile', 'prenotato', 'ritirato', 'tolto')),
  taken_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  taken_at    TIMESTAMPTZ,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS solidale_photos (
  id       SERIAL PRIMARY KEY,
  item_id  INTEGER NOT NULL REFERENCES solidale_items(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  sort     INTEGER NOT NULL DEFAULT 0
);

-- ALM2-134 · Sottocategorie dei fornitori, allineate alle categorie merceologiche di Target (tavola F1).
-- Il fornitore tiene i nomi in crm_subjects.supplier_subcategories; qui l'elenco che si sceglie, col codice Target.
CREATE TABLE IF NOT EXISTS crm_supplier_subcats (
  id           SERIAL PRIMARY KEY,
  category     TEXT NOT NULL,
  name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  target_code  TEXT NOT NULL DEFAULT '',
  target_gone  BOOLEAN NOT NULL DEFAULT false,      -- c'era in Target e nell'ultimo import non c'è più
  active       BOOLEAN NOT NULL DEFAULT true,
  sort         INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category, name)
);
