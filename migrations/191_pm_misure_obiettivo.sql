-- Alma Strategy · più misure per obiettivo (ALM2-142, canvas GSkySiDUQpbzM1bLN75MwF, approvato da Dante l'08/12/2026).
-- Un obiettivo si misura con 1, 2 o 3 KPI, ognuno con il suo target. La misura 1 sono i campi che l'obiettivo ha già
-- (kpi, formula, unit, source, frequency, target, direction, target_num, actual, achievement, hk_kpi_id): così tutto ciò
-- che legge pm_objectives continua a funzionare e nessun numero cambia. Le misure 2 e 3 stanno qui.
-- Peso interno facoltativo (0–100): tutti vuoti = parti uguali; measure_weight è quello della misura 1.
ALTER TABLE pm_objectives ADD COLUMN measure_weight INTEGER CHECK (measure_weight BETWEEN 0 AND 100);

CREATE TABLE pm_objective_measures (
  id           SERIAL PRIMARY KEY,
  objective_id INTEGER NOT NULL REFERENCES pm_objectives(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL DEFAULT 2 CHECK (position BETWEEN 2 AND 3),
  kpi          TEXT NOT NULL DEFAULT '',
  formula      TEXT NOT NULL DEFAULT '',
  unit         TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT '',
  frequency    TEXT NOT NULL DEFAULT '',
  target       TEXT NOT NULL DEFAULT '',
  direction    TEXT CHECK (direction IN ('su', 'giu', 'entro')),
  target_num   NUMERIC,
  actual       NUMERIC,
  achievement  INTEGER CHECK (achievement BETWEEN 0 AND 100),
  hk_kpi_id    INTEGER REFERENCES hk_kpis(id) ON DELETE SET NULL,
  weight       INTEGER CHECK (weight BETWEEN 0 AND 100)
);
CREATE INDEX pm_objective_measures_obj ON pm_objective_measures(objective_id, position);
