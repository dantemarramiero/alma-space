-- ALM2-192 · BU propria delle persone del CRM (canvas GCukKDn65cB6nys18Zjgxs, approvato da Dante il 14/12/2026).
-- Le BU dell'azienda arrivano da sole; qui solo quelle in più che la persona segue. Solo aggiunte.
ALTER TABLE crm_contacts ADD COLUMN IF NOT EXISTS asa TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS crm_contacts_asa ON crm_contacts USING gin (asa);
