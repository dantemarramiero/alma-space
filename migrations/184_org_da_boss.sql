-- Persone e organigramma da BOSS (ALM2-124, Dante 01/12/2026, canvas approvato): org_people non arriva più da
-- Microsoft Graph ma dall'export di BOSS (BSAL-1726). Da Microsoft restano solo l'id dell'account (Teams, condivisioni)
-- e la foto del profilo. Numero 184: 181–183 restano ai branch aperti in parallelo.

-- la persona di BOSS: il suo id, il link per modificarla, il livello del suo incarico principale (1 = vertice) e la foto
ALTER TABLE org_people ADD COLUMN boss_id TEXT;
ALTER TABLE org_people ADD COLUMN boss_url TEXT;
ALTER TABLE org_people ADD COLUMN livello_ordine INTEGER;
ALTER TABLE org_people ADD COLUMN photo_id INTEGER REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE org_people ADD COLUMN photo_checked_at TIMESTAMPTZ;  -- ultima volta che si è chiesta la foto a Microsoft

-- da dove viene l'ultima lettura, e l'ultimo errore (BOSS che non risponde o manda un elenco sospetto)
ALTER TABLE org_sync ADD COLUMN source TEXT NOT NULL DEFAULT 'microsoft' CHECK (source IN ('microsoft', 'boss'));
ALTER TABLE org_sync ADD COLUMN last_error TEXT;
ALTER TABLE org_sync ADD COLUMN last_error_at TIMESTAMPTZ;
ALTER TABLE org_sync ADD COLUMN changes INTEGER NOT NULL DEFAULT 0;

-- nuova regola dei ruoli: «Livello in BOSS fino al» (rule_value = l'ordine del livello, 2 = Vertice e Direzione)
ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_rule_check;
ALTER TABLE roles ADD CONSTRAINT roles_rule_check CHECK (rule IN ('manual', 'job_title', 'department', 'manager', 'guest', 'default', 'level'));
