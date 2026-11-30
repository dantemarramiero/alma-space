-- Profilo → Notifiche: le voci «Eventi di Alma Agorà» (ALM2-102) e «Mi menzionano con @» (ALM2-119) si possono salvare.
ALTER TABLE notification_prefs DROP CONSTRAINT IF EXISTS notification_prefs_kind_check;
ALTER TABLE notification_prefs ADD CONSTRAINT notification_prefs_kind_check
  CHECK (kind IN ('new_post', 'ticket_assigned', 'a3_update', 'nb_gate_due', 'nb_gate_late', 'nb_quiet', 'nb_task_late', 'evento', 'mention'));
