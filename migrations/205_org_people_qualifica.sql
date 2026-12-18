-- Organigramma da BOSS: il codice qualifica (Oq, Os, It, Ia, Q, D, Tf…) resta in una colonna propria.
-- In job_title finisce il nome dell'incarico per chi ne ha uno, e il codice andrebbe perso: quadri e dirigenti.
ALTER TABLE org_people ADD COLUMN IF NOT EXISTS qualifica TEXT;
