-- ALM2-190 · chiamate collegate ad aziende, persone e progetti (canvas EDW2ETkmHk3npPKPXyXkgg, approvato da Dante il 14/12/2026).
-- Una chiamata è una nota del CRM di tipo «telefonata» con in più ora, durata e chi ha chiamato. Sta sulla persona
-- (o sull'azienda); le altre persone e aziende sono in crm_note_refs, i progetti in crm_note_projects.
-- Solo aggiunte: le note che ci sono già non cambiano.
ALTER TABLE crm_notes ADD COLUMN IF NOT EXISTS call_time TEXT CHECK (call_time IS NULL OR call_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE crm_notes ADD COLUMN IF NOT EXISTS call_minutes INTEGER CHECK (call_minutes IS NULL OR call_minutes BETWEEN 0 AND 600);
ALTER TABLE crm_notes ADD COLUMN IF NOT EXISTS call_direction TEXT CHECK (call_direction IS NULL OR call_direction IN ('out', 'in'));

CREATE TABLE IF NOT EXISTS crm_note_projects (
  note_id     INTEGER NOT NULL REFERENCES crm_notes(id) ON DELETE CASCADE,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, project_id)
);
CREATE INDEX IF NOT EXISTS crm_note_projects_project ON crm_note_projects (project_id);
