-- Alma Strategy, obiettivi allineati al file HR «Performance Management Nuovo.xlsx» (ALM2-115, canvas Alma HR pagina
-- «Obiettivi dal file PM», tavole AQ–AT). Su ogni obiettivo:
-- - verso del KPI (su = più alto è meglio, giu = più basso è meglio, entro = entro la soglia in valore assoluto) e
--   target numerico: vuoti = letti dal target scritto («≥ 99,5%» → su, 99,5);
-- - consuntivo: il valore misurato, da cui nasce il raggiungimento (prende il posto di «Ultimo valore»);
-- - competenze allenate: quelle del ruolo (mansionario) e le soft skills della scheda, al massimo 3 + 3.
ALTER TABLE pm_objectives ADD COLUMN direction   TEXT CHECK (direction IN ('su', 'giu', 'entro'));
ALTER TABLE pm_objectives ADD COLUMN target_num  NUMERIC;
ALTER TABLE pm_objectives ADD COLUMN actual      NUMERIC;
ALTER TABLE pm_objectives ADD COLUMN hard_skills JSONB NOT NULL DEFAULT '[]';
ALTER TABLE pm_objectives ADD COLUMN soft_skills JSONB NOT NULL DEFAULT '[]';

-- l'ultimo valore scritto, se è un numero, diventa il consuntivo («99,7%» → 99.7, «1.620 ore» → 1620, «3.5» → 3.5)
UPDATE pm_objectives SET actual = CASE
    WHEN n ~ '^-?[0-9]{1,3}(\.[0-9]{3})+(,[0-9]+)?$' THEN replace(replace(n, '.', ''), ',', '.')::numeric
    WHEN n ~ '^-?[0-9]+(,[0-9]+)?$' THEN replace(n, ',', '.')::numeric
    WHEN n ~ '^-?[0-9]+(\.[0-9]+)?$' THEN n::numeric END
  FROM (SELECT id AS oid, substring(trim(last_value) from '^-?[0-9][0-9.,]*') AS n FROM pm_objectives) x
 WHERE x.oid = pm_objectives.id AND pm_objectives.actual IS NULL
   AND trim(pm_objectives.last_value) ~ '^-?[0-9][0-9.,]*\s*(%|h|ore|ore lavorative)?$';

-- la proposta di Alma che allinea una scheda al file (una sola volta per origine)
ALTER TABLE pm_change_requests ADD COLUMN origin TEXT;
