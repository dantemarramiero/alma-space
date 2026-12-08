-- ALM2-143 · Alma Strategy › I miei obiettivi: responsabilità, pilastro e competenze si scelgono da tendina.
-- 1) Catalogo unico di hard e soft skill (pm_skills), gestito da amministratori e HR. Ruoli e obiettivi continuano a
--    salvare le parole (JSONB di testi), così la valutazione di Alma HR e l'export Excel restano uguali; il catalogo
--    decide quali parole si possono scegliere, e rinominare una voce la cambia ovunque.
-- 2) Pilastro dell'obiettivo collegato ai pilastri dell'Hoshin Kanri dell'anno (pillar_id); il testo «pillar» resta
--    allineato al nome (riepilogo ed Excel), e per gli obiettivi non collegati è il testo «scritto prima».
-- 3) Collegamento dei testi scritti a mano nel 2026, con l'abbinamento approvato da Dante sul canvas (08/12/2026).

CREATE TABLE pm_skills (
  id           SERIAL PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('hard', 'soft')),
  name         TEXT NOT NULL CHECK (btrim(name) <> ''),
  description  TEXT NOT NULL DEFAULT '',
  position     INTEGER NOT NULL DEFAULT 0,
  archived_at  TIMESTAMPTZ,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pm_skills_kind_name ON pm_skills (kind, lower(btrim(name)));

-- le 8 soft skills del file HR (fino a oggi fisse nel codice), nello stesso ordine
INSERT INTO pm_skills (kind, name, position) VALUES
  ('soft', 'Gestione dello stress', 0),
  ('soft', 'Autonomia, integrità e rispetto delle regole', 1),
  ('soft', 'Orientamento al cambiamento e all’innovazione', 2),
  ('soft', 'Leadership (chi coordina) / team working', 3),
  ('soft', 'Pianificazione e organizzazione', 4),
  ('soft', 'Comunicazione e capacità relazionale', 5),
  ('soft', 'Determinazione e orientamento al risultato', 6),
  ('soft', 'Positività e proattività', 7);

-- le hard skills già scritte nei ruoli del mansionario (e negli obiettivi), senza doppioni
INSERT INTO pm_skills (kind, name, position)
SELECT 'hard', s.name, (row_number() OVER (ORDER BY s.first_seen, s.name))::int - 1
  FROM (SELECT DISTINCT ON (lower(btrim(x))) btrim(x) AS name, ord AS first_seen
          FROM (SELECT x, r.id * 100 + o AS ord FROM pm_roles r, jsonb_array_elements_text(r.hard_skills) WITH ORDINALITY AS t(x, o)
                UNION ALL
                SELECT x, 100000000 + p.id * 10 + o FROM pm_objectives p, jsonb_array_elements_text(p.hard_skills) WITH ORDINALITY AS t(x, o)) all_x
         WHERE btrim(x) <> ''
         ORDER BY lower(btrim(x)), ord) s
ON CONFLICT DO NOTHING;
-- soft skills scritte negli obiettivi ma non tra le 8 (non dovrebbero esserci): entrano nel catalogo per non perderle
INSERT INTO pm_skills (kind, name, position)
SELECT DISTINCT ON (lower(btrim(x))) 'soft', btrim(x), 100
  FROM pm_objectives p, jsonb_array_elements_text(p.soft_skills) AS t(x)
 WHERE btrim(x) <> ''
 ORDER BY lower(btrim(x))
ON CONFLICT DO NOTHING;

-- pilastro dell'obiettivo = un pilastro dell'Hoshin Kanri dello stesso anno
ALTER TABLE pm_objectives ADD COLUMN pillar_id INTEGER REFERENCES hk_pillars(id) ON DELETE SET NULL;
CREATE INDEX pm_objectives_pillar ON pm_objectives(pillar_id);

-- testi uguali al nome di un pilastro dell'anno: collegati da soli
UPDATE pm_objectives o SET pillar_id = p.id, pillar = p.name
  FROM hk_pillars p
 WHERE p.year = o.year AND o.pillar_id IS NULL AND lower(btrim(p.name)) = lower(btrim(o.pillar));

-- abbinamento approvato sul canvas ALM2-143 (tavola 2), solo 2026 e solo questi testi esatti;
-- «Margine (Ebitda)» e «Margine (Ebitda), Clima aziendale» restano da scegliere
UPDATE pm_objectives o SET pillar_id = p.id, pillar = p.name
  FROM (VALUES ('Innovazione', 'Design the future'),
               ('Continuità e sicurezza', 'E2E value & reliability'),
               ('Efficienza operativa', 'Human & Digital Operational Excellence'),
               ('Persone', 'Human & Digital Operational Excellence'),
               ('Strategia e governance', 'Human & Digital Operational Excellence')) AS m(old_text, pillar_name)
  JOIN hk_pillars p ON p.name = m.pillar_name AND p.year = 2026
 WHERE o.year = 2026 AND o.pillar_id IS NULL AND btrim(o.pillar) = m.old_text;

-- responsabilità scritte a mano dal CIO → le 5 del suo ruolo, nello stesso ordine del mansionario (tavola 2)
UPDATE pm_objectives o SET responsibility = r.responsibilities ->> m.idx
  FROM (VALUES ('Innovazione tecnologica', 0), ('Continuità operativa e sicurezza', 1), ('Crescita e sviluppo del team IT', 2),
               ('Processi e flussi informativi digitali', 3), ('Pianificazione strategica e budget IT', 4)) AS m(old_text, idx),
       pm_profiles pp JOIN pm_roles r ON r.id = pp.role_id
 WHERE pp.user_id = o.user_id AND o.year = 2026 AND r.title = 'CIO' AND jsonb_array_length(r.responsibilities) = 5
   AND btrim(o.responsibility) = m.old_text AND COALESCE(r.responsibilities ->> m.idx, '') <> '';
