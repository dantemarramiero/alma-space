-- ALM2-164 · «Dalla tua agenda» nella Dashboard commerciale (canvas PE3us3YMwLcWocFQ9VaYQj, tavole B e C approvate da Dante il 13/12/2026):
-- un incontro o una conversazione email segnati «Non c'entra» non vengono più proposti a chi li ha segnati.
CREATE TABLE IF NOT EXISTS crm_agenda_ignored (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL,                 -- «m:<iCalUId>|<inizio>» per un incontro, «c:<conversationId>» per una conversazione
  title       TEXT NOT NULL DEFAULT '',      -- per l'elenco in Impostazioni CRM, da cui si annulla
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_key)
);
