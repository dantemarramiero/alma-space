-- ALM2-154 · aziende e contatti citati nelle note del CRM (canvas H7zVQ3ipSF7MCwkNTY8sJL, approvato da Dante il 13/12/2026).
-- Con @ si cita una scheda del CRM: la nota resta dov'è stata scritta e compare anche nelle Note della scheda citata.
-- Solo aggiunte: le note che ci sono già non cambiano.
CREATE TABLE IF NOT EXISTS crm_note_refs (
  id          SERIAL PRIMARY KEY,
  note_id     INTEGER NOT NULL REFERENCES crm_notes(id) ON DELETE CASCADE,
  subject_id  INTEGER REFERENCES crm_subjects(id) ON DELETE CASCADE,
  contact_id  INTEGER REFERENCES crm_contacts(id) ON DELETE CASCADE,
  CHECK ((subject_id IS NULL) <> (contact_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_note_refs_uq ON crm_note_refs (note_id, COALESCE(subject_id, 0), COALESCE(contact_id, 0));
CREATE INDEX IF NOT EXISTS crm_note_refs_subject ON crm_note_refs (subject_id) WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_note_refs_contact ON crm_note_refs (contact_id) WHERE contact_id IS NOT NULL;
