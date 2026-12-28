-- ALM2-196: nella scheda del ticket si vede chi l'ha assegnato (feedback di Tommaso Natale, 15/12/2026).
ALTER TABLE ticket_assignees ADD COLUMN IF NOT EXISTS assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- Le assegnazioni nate insieme al ticket (stessa transazione, stesso orario) le ha fatte chi l'ha creato. Prima del
-- 14/10/2026 assigned_at era ricostruito dalla data del ticket (migrazione 013): lì non si sa, e resta vuoto.
UPDATE ticket_assignees a SET assigned_by = t.created_by
  FROM tickets t
 WHERE t.id = a.ticket_id AND a.assigned_by IS NULL AND a.assigned_at = t.created_at AND t.created_at >= '2026-10-14';
