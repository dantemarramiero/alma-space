-- ALM2-135 · Certificazioni nelle schede del CRM (canvas 1ZCkJY9ZN7iwL7uXvXubk8, approvato da Dante il 03/12/2026).
-- Quelle della qualifica HQSE si leggono da hqse_documents (approvate): qui solo quelle aggiunte a mano da un collega,
-- con il PDF facoltativo. Un avviso a chi segue la scheda 30 giorni prima della scadenza (una volta per scadenza).
CREATE TABLE IF NOT EXISTS crm_certifications (
  id           SERIAL PRIMARY KEY,
  subject_id   INTEGER NOT NULL REFERENCES crm_subjects(id) ON DELETE CASCADE,
  code         TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 40),
  name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  issuer       TEXT NOT NULL DEFAULT '',
  number       TEXT NOT NULL DEFAULT '',
  valid_until  DATE,
  file_name    TEXT NOT NULL DEFAULT '',
  file_type    TEXT NOT NULL DEFAULT '',
  file_size    INTEGER NOT NULL DEFAULT 0,
  file_data    BYTEA,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_certifications_subject ON crm_certifications (subject_id);

-- avvisi di scadenza già mandati: source 'manuale' (crm_certifications.id) o 'hqse' (hqse_documents.id)
CREATE TABLE IF NOT EXISTS crm_certification_alerts (
  source      TEXT NOT NULL CHECK (source IN ('manuale', 'hqse')),
  ref_id      INTEGER NOT NULL,
  valid_until DATE NOT NULL,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, ref_id, valid_until)
);
