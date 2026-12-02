-- Alma IT · cruscotto di ogni AI (ALM2-132): da dove vengono i consumi e il tetto del mese.
-- ai_fonte_consumi: 'alma' = l'uso dei modelli dentro Alma Space (assistant_usage: Alma, voce, HQSE, posta a voce,
-- procurement, ricerca bandi), con tetto e modello nelle impostazioni di Alma; 'anthropic' = posti di claude.ai dal
-- censimento (consumi veri solo con una chiave Admin dei costi); 'manuale' = costo del mese scritto a mano.
ALTER TABLE it_applicativi_licenze
  ADD COLUMN ai_fonte_consumi TEXT CHECK (ai_fonte_consumi IS NULL OR ai_fonte_consumi IN ('alma', 'anthropic', 'manuale')),
  ADD COLUMN ai_tetto_mese_eur NUMERIC(10, 2) CHECK (ai_tetto_mese_eur IS NULL OR ai_tetto_mese_eur >= 0),
  ADD COLUMN ai_costo_mese_eur NUMERIC(10, 2) CHECK (ai_costo_mese_eur IS NULL OR ai_costo_mese_eur >= 0);

UPDATE it_applicativi_licenze SET ai_fonte_consumi = 'alma' WHERE codice = 'APP09' AND ai_fonte_consumi IS NULL;
UPDATE it_applicativi_licenze SET ai_fonte_consumi = 'anthropic' WHERE codice = 'APP01' AND ai_fonte_consumi IS NULL;
UPDATE it_applicativi_licenze SET ai_fonte_consumi = 'manuale' WHERE is_ai AND ai_fonte_consumi IS NULL;
