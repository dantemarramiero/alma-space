-- Procedura commerciale (ALM2-147, canvas approvato da Dante il 09/12/2026): ogni settimana il Radar a zero per BU,
-- ogni mese la riunione commerciale. Qui solo due cose nuove:
-- 1. un progetto del CRM si può chiudere alla riunione come «rimandato» o «perso» (resta archiviato, con il perché);
-- 2. l'avviso del lunedì al responsabile di BU parte una volta sola per settimana e BU.

ALTER TABLE projects
  ADD COLUMN crm_closed      TEXT NOT NULL DEFAULT '' CHECK (crm_closed IN ('', 'rimandato', 'perso')),
  ADD COLUMN crm_closed_at   TIMESTAMPTZ,
  ADD COLUMN crm_closed_note TEXT NOT NULL DEFAULT '';

CREATE TABLE crm_radar_reminders (
  week     DATE NOT NULL,                 -- il lunedì della settimana (ora di Roma)
  bu       TEXT NOT NULL,
  user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  n        INTEGER NOT NULL DEFAULT 0,    -- segnali oltre il limite quando è partito
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (week, bu)
);

-- 3. «progetti senza prossimo passo con data» non si ricostruisce per un mese passato: se ne tiene il numero di fine
--    mese (l'ultimo visto nel mese) per il confronto col mese prima nella riunione
CREATE TABLE crm_riunione_snap (
  month    TEXT NOT NULL,                 -- «2026-12»
  bu       TEXT NOT NULL,                 -- '' = tutte le BU
  no_next  INTEGER NOT NULL,
  seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (month, bu)
);
