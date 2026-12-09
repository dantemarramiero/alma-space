-- Obiettivi del responsabile (ALM2-148, canvas approvato da Dante il 09/12/2026): ogni responsabile ha clienti (anche lead)
-- e progettisti su cui punta, con un ritmo di contatto; la direzione approva. Gli sforzi non si scrivono: si contano
-- da incontri, email, note e passi fatti già nel CRM. Prende il posto del «key account».
CREATE TABLE crm_objectives (
  id             SERIAL PRIMARY KEY,
  subject_id     INTEGER NOT NULL REFERENCES crm_subjects(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('cliente', 'progettista')),
  owner_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,      -- chi lo segue
  bu             TEXT NOT NULL DEFAULT '',
  rhythm_days    INTEGER NOT NULL DEFAULT 30 CHECK (rhythm_days BETWEEN 7 AND 365),
  why            TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'proposto' CHECK (status IN ('proposto', 'attivo', 'rifiutato', 'tolto')),
  proposed_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at     TIMESTAMPTZ,
  decision_note  TEXT NOT NULL DEFAULT '',
  removed_reason TEXT NOT NULL DEFAULT '',
  removed_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  removed_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- un'azienda è obiettivo una volta sola alla volta (proposto o attivo); i tolti e i rifiutati restano nella storia
CREATE UNIQUE INDEX crm_objectives_open ON crm_objectives (subject_id) WHERE status IN ('proposto', 'attivo');
CREATE INDEX crm_objectives_owner ON crm_objectives (owner_id) WHERE status IN ('proposto', 'attivo');

-- i key account di oggi diventano obiettivi già attivi di chi li segue, col loro ritmo
INSERT INTO crm_objectives (subject_id, kind, owner_id, bu, rhythm_days, why, status, decided_at)
SELECT s.id, CASE WHEN 'progettista' = ANY(s.roles) THEN 'progettista' ELSE 'cliente' END, s.owner_id, COALESCE(s.asa[1], ''),
       LEAST(GREATEST(COALESCE(s.key_rhythm_days, 30), 7), 365), 'Era key account', 'attivo', now()
  FROM crm_subjects s WHERE s.key_account AND s.merged_into IS NULL;

-- l'avviso del lunedì a chi ha obiettivi da sentire: una volta a settimana per persona
CREATE TABLE crm_objective_reminders (
  week     DATE NOT NULL,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  n        INTEGER NOT NULL DEFAULT 0,
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (week, user_id)
);
