-- Alma IT · base di conoscenza del team IT (ALM2-131): otto tabelle (una per foglio del censimento), lo storico delle
-- modifiche, i collegamenti tra sistemi (le frecce della mappa: lettura, scrittura o entrambe), le posizioni sulla
-- mappa, i dispositivi per persona (da Atera o scritti a mano) e la vista delle scadenze.
-- Ogni scheda ha una chiave leggibile («codice»: INT01, FOR06, APP12…) e i campi comuni fonte, stato, verificato_da,
-- verificato_il, created_at, updated_at, updated_by.
-- it_credenziali NON ha e non deve mai avere un campo per password, segreti, token o chiavi: solo dove stanno (voce
-- del vault), di chi sono e chi ci accede. Lo controlla test/it-kb.test.js.

CREATE TYPE it_stato AS ENUM ('Da verificare', 'Verificato', 'Da completare', 'Obsoleto');

CREATE TABLE it_referenti_interni (
  codice        TEXT PRIMARY KEY CHECK (codice ~ '^INT[0-9]{2,}$'),
  area          TEXT NOT NULL DEFAULT '',
  referente     TEXT NOT NULL DEFAULT '',
  backup        TEXT NOT NULL DEFAULT '',
  chi_decide    TEXT NOT NULL DEFAULT '',
  attivita      TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE it_fornitori_contatti (
  codice          TEXT PRIMARY KEY CHECK (codice ~ '^FOR[0-9]{2,}$'),
  fornitore       TEXT NOT NULL DEFAULT '',
  ambito          TEXT NOT NULL DEFAULT '',
  area            TEXT NOT NULL DEFAULT '',
  referente       TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL DEFAULT '',
  telefono        TEXT NOT NULL DEFAULT '',
  canale_ticket   TEXT NOT NULL DEFAULT '',
  orari_sla       TEXT NOT NULL DEFAULT '',
  societa_servita TEXT NOT NULL DEFAULT '',
  referente_interno TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Applicativi e licenze. Le AI sono applicativi con is_ai: il registro delle AI è questa tabella filtrata.
-- software_id lega la scheda al censimento già online (piani, licenze acquistate e assegnate per persona).
CREATE TABLE it_applicativi_licenze (
  codice              TEXT PRIMARY KEY CHECK (codice ~ '^APP[0-9]{2,}$'),
  prodotto            TEXT NOT NULL DEFAULT '',
  fornitore           TEXT NOT NULL DEFAULT '',
  area                TEXT NOT NULL DEFAULT '',
  owner               TEXT NOT NULL DEFAULT '',
  licenze_acquistate  INTEGER CHECK (licenze_acquistate IS NULL OR licenze_acquistate >= 0),
  licenze_assegnate   INTEGER CHECK (licenze_assegnate IS NULL OR licenze_assegnate >= 0),
  scadenza            DATE,
  rinnovo_automatico  BOOLEAN,
  costo               TEXT NOT NULL DEFAULT '',
  account_admin       TEXT NOT NULL DEFAULT '',
  contratto           TEXT NOT NULL DEFAULT '',
  in_dismissione      BOOLEAN NOT NULL DEFAULT false,
  software_id         INTEGER REFERENCES software(id) ON DELETE SET NULL,
  -- registro delle AI
  is_ai               BOOLEAN NOT NULL DEFAULT false,
  ai_registro         TEXT CHECK (ai_registro IS NULL OR ai_registro IN ('non_registrata', 'in_attesa', 'registrata', 'rifiutata')),
  ai_scopo            TEXT NOT NULL DEFAULT '',
  ai_modello          TEXT NOT NULL DEFAULT '',
  ai_dati             TEXT NOT NULL DEFAULT '',
  ai_database         TEXT NOT NULL DEFAULT '',
  ai_dati_personali   TEXT NOT NULL DEFAULT '',
  ai_dove_gira        TEXT NOT NULL DEFAULT '',
  ai_conserva_dati    TEXT NOT NULL DEFAULT '',
  ai_addestramento    TEXT NOT NULL DEFAULT '',
  ai_backup           TEXT NOT NULL DEFAULT '',
  ai_deciso_da        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ai_deciso_il        DATE,
  ai_richiesta_da     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note                TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (NOT is_ai OR ai_registro IS NOT NULL)
);

CREATE TABLE it_contratti (
  codice          TEXT PRIMARY KEY CHECK (codice ~ '^CON[0-9]{2,}$'),
  oggetto         TEXT NOT NULL DEFAULT '',
  fornitore       TEXT NOT NULL DEFAULT '',
  area            TEXT NOT NULL DEFAULT '',
  data_firma      DATE,
  durata          TEXT NOT NULL DEFAULT '',
  scadenza        DATE,
  tacito_rinnovo  BOOLEAN,
  preavviso       TEXT NOT NULL DEFAULT '',
  importo         TEXT NOT NULL DEFAULT '',
  firmatario      TEXT NOT NULL DEFAULT '',
  link_pdf        TEXT NOT NULL DEFAULT '',
  applicativi     TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE it_infrastruttura (
  codice          TEXT PRIMARY KEY CHECK (codice ~ '^INF[0-9]{2,}$'),
  elemento        TEXT NOT NULL DEFAULT '',
  tipo            TEXT NOT NULL DEFAULT '',
  sede            TEXT NOT NULL DEFAULT '',
  area            TEXT NOT NULL DEFAULT '',
  rete_ip         TEXT NOT NULL DEFAULT '',
  caratteristiche TEXT NOT NULL DEFAULT '',
  fornitore       TEXT NOT NULL DEFAULT '',
  scadenza_certificato DATE,
  garanzia_fino   DATE,
  in_dismissione  BOOLEAN NOT NULL DEFAULT false,
  note            TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Solo puntatori: niente campi per il segreto, mai.
CREATE TABLE it_credenziali (
  codice           TEXT PRIMARY KEY CHECK (codice ~ '^CRD[0-9]{2,}$'),
  sistema          TEXT NOT NULL DEFAULT '',
  account          TEXT NOT NULL DEFAULT '',
  area             TEXT NOT NULL DEFAULT '',
  privilegi        TEXT NOT NULL DEFAULT '',
  voce_vault       TEXT NOT NULL DEFAULT '',
  titolare         TEXT NOT NULL DEFAULT '',
  chi_accede       TEXT NOT NULL DEFAULT '',
  mfa              TEXT NOT NULL DEFAULT '',
  ultima_rotazione DATE,
  criticita        TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE it_procedure (
  codice        TEXT PRIMARY KEY CHECK (codice ~ '^PRC[0-9]{2,}$'),
  titolo        TEXT NOT NULL DEFAULT '',
  quando_serve  TEXT NOT NULL DEFAULT '',
  area          TEXT NOT NULL DEFAULT '',
  owner         TEXT NOT NULL DEFAULT '',
  elementi      TEXT NOT NULL DEFAULT '',
  testo         TEXT NOT NULL DEFAULT '',          -- la procedura completa, in markdown
  note          TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE it_domande_aperte (
  codice        TEXT PRIMARY KEY CHECK (codice ~ '^Q[0-9]{2,}$'),
  domanda       TEXT NOT NULL DEFAULT '',
  area          TEXT NOT NULL DEFAULT '',
  assegnatario  TEXT NOT NULL DEFAULT '',
  scadenza      DATE,
  risposta      TEXT NOT NULL DEFAULT '',
  risposta_il   DATE,
  scheda        TEXT NOT NULL DEFAULT '',          -- codice della scheda a cui si riferisce, se c'è
  note          TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Le frecce della mappa: un collegamento (API, VPN, sincronizzazione…) da un elemento a un altro. «tipo» dice la
-- direzione dei dati: lettura (da → a), scrittura (da → a, scrive), entrambe. Mai la chiave: solo la voce del vault.
CREATE TABLE it_collegamenti (
  codice            TEXT PRIMARY KEY CHECK (codice ~ '^LNK[0-9]{2,}$'),
  da_codice         TEXT NOT NULL,
  a_codice          TEXT NOT NULL,
  tipo              TEXT NOT NULL CHECK (tipo IN ('lettura', 'scrittura', 'entrambe')),
  etichetta         TEXT NOT NULL DEFAULT '',
  descrizione       TEXT NOT NULL DEFAULT '',
  database_sorgente TEXT NOT NULL DEFAULT '',
  oggetti           TEXT NOT NULL DEFAULT '',
  dati_personali    TEXT NOT NULL DEFAULT '',
  frequenza         TEXT NOT NULL DEFAULT '',
  protocollo        TEXT NOT NULL DEFAULT '',
  accesso           TEXT NOT NULL DEFAULT '',
  permessi          TEXT NOT NULL DEFAULT '',
  voce_vault        TEXT NOT NULL DEFAULT '',
  responsabile      TEXT NOT NULL DEFAULT '',
  backup            TEXT NOT NULL DEFAULT '',
  ai_modello        TEXT NOT NULL DEFAULT '',
  ai_dove_gira      TEXT NOT NULL DEFAULT '',
  ai_conserva_dati  TEXT NOT NULL DEFAULT '',
  ai_addestramento  TEXT NOT NULL DEFAULT '',
  previsto          BOOLEAN NOT NULL DEFAULT false,   -- non ancora attivo (tratteggiato sulla mappa)
  area              TEXT NOT NULL DEFAULT '',
  note              TEXT NOT NULL DEFAULT '',
  fonte         TEXT NOT NULL DEFAULT '',
  stato         it_stato NOT NULL DEFAULT 'Da verificare',
  verificato_da INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verificato_il DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (da_codice <> a_codice)
);
CREATE INDEX it_collegamenti_da_idx ON it_collegamenti (da_codice);
CREATE INDEX it_collegamenti_a_idx ON it_collegamenti (a_codice);

-- Dove sta un riquadro sulla mappa (spostato a mano); senza riga la pagina lo dispone da sola.
CREATE TABLE it_mappa_posizioni (
  codice     TEXT PRIMARY KEY,
  x          INTEGER NOT NULL,
  y          INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Storico di ogni modifica (come hr_log): prima e dopo dei soli campi cambiati.
CREATE TABLE it_storico (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  tabella    TEXT NOT NULL,
  codice     TEXT NOT NULL,
  azione     TEXT NOT NULL CHECK (azione IN ('creata', 'modificata', 'verificata', 'importata', 'eliminata')),
  prima      JSONB,
  dopo       JSONB
);
CREATE INDEX it_storico_codice_idx ON it_storico (codice, at DESC);

-- Computer (da Atera, in sola lettura) e accessori (scritti a mano) per persona.
CREATE TABLE it_dispositivi (
  id             SERIAL PRIMARY KEY,
  origine        TEXT NOT NULL DEFAULT 'manuale' CHECK (origine IN ('atera', 'manuale')),
  external_id    TEXT,
  nome           TEXT NOT NULL DEFAULT '',
  tipo           TEXT NOT NULL DEFAULT '',
  sistema        TEXT NOT NULL DEFAULT '',
  numero_serie   TEXT NOT NULL DEFAULT '',
  persona_email  TEXT NOT NULL DEFAULT '',
  persona_nome   TEXT NOT NULL DEFAULT '',
  ultimo_utente  TEXT NOT NULL DEFAULT '',
  ultimo_contatto TIMESTAMPTZ,
  garanzia_fino  DATE,
  consegnato_il  DATE,
  restituito_il  DATE,
  note           TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX it_dispositivi_ext_uq ON it_dispositivi (origine, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX it_dispositivi_persona_idx ON it_dispositivi (lower(persona_email));

-- Scadenze: licenze, contratti, certificati (e garanzie) con i giorni che mancano.
CREATE VIEW it_scadenze AS
  SELECT codice, 'it_applicativi_licenze'::text AS tabella, 'scadenza'::text AS campo,
         CASE WHEN rinnovo_automatico THEN 'Rinnovo automatico ' ELSE 'Scadenza licenza ' END || prodotto AS cosa,
         scadenza, (scadenza - CURRENT_DATE) AS giorni, stato
    FROM it_applicativi_licenze WHERE scadenza IS NOT NULL AND stato <> 'Obsoleto'
  UNION ALL
  SELECT codice, 'it_contratti', 'scadenza', 'Contratto ' || oggetto || CASE WHEN fornitore <> '' THEN ' · ' || fornitore ELSE '' END,
         scadenza, (scadenza - CURRENT_DATE), stato
    FROM it_contratti WHERE scadenza IS NOT NULL AND stato <> 'Obsoleto'
  UNION ALL
  SELECT codice, 'it_infrastruttura', 'scadenza_certificato', 'Certificato · ' || elemento,
         scadenza_certificato, (scadenza_certificato - CURRENT_DATE), stato
    FROM it_infrastruttura WHERE scadenza_certificato IS NOT NULL AND stato <> 'Obsoleto'
  UNION ALL
  SELECT codice, 'it_infrastruttura', 'garanzia_fino', 'Garanzia · ' || elemento,
         garanzia_fino, (garanzia_fino - CURRENT_DATE), stato
    FROM it_infrastruttura WHERE garanzia_fino IS NOT NULL AND stato <> 'Obsoleto';

-- ── Dati iniziali (02/12/2026) ─────────────────────────────────────────────────────────────────────────────────────
-- Il file Alma_IT_Censimento_v1.xlsx non c'è: si parte dall'elenco dei software in uso dato da Dante, da quello che
-- Alma Space usa davvero (codice) e dalle criticità del doc «Alma IT: specifica e piano di raccolta». Tutto «Da
-- verificare»: il team IT lo conferma dalle schede. L'import del file (scripts/it-import.js) aggiorna per codice.

INSERT INTO it_applicativi_licenze (codice, prodotto, fornitore, area, is_ai, ai_registro, ai_scopo, in_dismissione, scadenza, rinnovo_automatico, licenze_acquistate, note, fonte) VALUES
  ('APP01', 'Claude', 'Anthropic', 'AI', true, 'registrata', 'Assistente AI per il team (posti di claude.ai)', false, NULL, NULL, NULL, '', 'Elenco di Dante, 02/12/2026'),
  ('APP02', 'Microsoft 365', 'Microsoft', 'Produttività', false, NULL, '', false, '2026-12-05', true, 18,
   '16 Microsoft 365 Apps for business e 2 Business Standard con rinnovo automatico il 05/12/2026; le 16 Apps sono su account tecnici condivisi (possibile spreco). Licenze per piano e assegnate: dal censimento.', 'Elenco di Dante e doc Alma IT, 02/12/2026'),
  ('APP03', 'Suite Autodesk', 'Autodesk', 'Progettazione', false, NULL, '', false, NULL, NULL, NULL, '', 'Elenco di Dante, 02/12/2026'),
  ('APP04', 'Scops', '', 'Gestionale', false, NULL, '', true, NULL, NULL, NULL, 'In dismissione: cosa lo sostituisce è la domanda Q11.', 'Elenco di Dante, 02/12/2026'),
  ('APP05', 'Inaz', 'Inaz', 'Personale', false, NULL, '', true, NULL, NULL, NULL, 'In dismissione: cosa lo sostituisce è la domanda Q11.', 'Elenco di Dante, 02/12/2026'),
  ('APP06', 'BOSS', 'BOSS', 'Gestionale', false, NULL, '', false, NULL, NULL, NULL, 'Se usa AI al suo interno è la domanda Q12.', 'Elenco di Dante, 02/12/2026'),
  ('APP07', 'Alma Space', 'Interno', 'Intranet', false, NULL, '', false, NULL, NULL, NULL, 'Intranet e assistente Alma (Railway, login Microsoft).', 'Elenco di Dante, 02/12/2026'),
  ('APP08', 'Linear', 'Linear', 'Ticket', false, NULL, '', false, NULL, NULL, NULL, 'Usato da Alma Space per feedback e ticket IT.', 'Codice di Alma Space, 02/12/2026'),
  ('APP09', 'OpenAI', 'OpenAI', 'AI', true, 'non_registrata', 'Modello di Alma (chat e voce) e del Radar del CRM', false, NULL, NULL, NULL,
   'In uso dentro Alma Space ma non era nel censimento: da registrare (responsabile: domanda Q07).', 'Codice di Alma Space, 02/12/2026'),
  ('APP10', 'Zoho', 'Zoho', 'CRM', false, NULL, '', true, NULL, NULL, NULL, 'In Alma Space resta solo lo storico del CRM.', 'Codice di Alma Space, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

UPDATE it_applicativi_licenze SET ai_dati = 'Domande delle persone e i dati che Alma legge per rispondere', ai_database = 'Alma Space (Postgres)'
 WHERE codice = 'APP09' AND ai_dati = '';

INSERT INTO it_infrastruttura (codice, elemento, tipo, sede, area, caratteristiche, fornitore, scadenza_certificato, in_dismissione, stato, note, fonte) VALUES
  ('INF01', 'Webserver cantieri', 'Server', 'Almacis', 'Server', 'Certificato SSL Italdata', 'Italdata', '2026-12-12', true, 'Da verificare',
   'Il certificato va chiesto esportabile, altrimenti si ricompra dopo la migrazione su ACWEB01 (Tiziana).', 'Doc Alma IT, 02/12/2026'),
  ('INF02', 'Firewall Fortinet della Cantina', 'Firewall', 'Cantina', 'Rete e firewall', '', 'Micso/Wifiber', NULL, false, 'Da verificare', '', 'Doc Alma IT, 02/12/2026'),
  ('INF03', 'Rete e firewall Almacis', 'Rete', 'Almacis', 'Rete e firewall', '', 'Sistema Azienda', NULL, false, 'Da completare', 'Schema di rete aggiornato da chiedere a Rino Santilli (Q09).', 'Doc Alma IT, 02/12/2026'),
  ('INF04', 'W2K22FILE', 'Server', 'Almacis', 'Server', 'File server; Backup Exec', 'Sistema Azienda', NULL, false, 'Da verificare', 'Unico punto noto dei backup (Q06).', 'Doc Alma IT, 02/12/2026'),
  ('INF05', 'VM Target', 'Server', 'Almacis', 'Server', 'Dominio e SQL', '', NULL, false, 'Da verificare', 'Fornitori esterni amministratori di dominio e SQL, senza scadenza né revisione.', 'Doc Alma IT, 02/12/2026'),
  ('INF06', 'ACWEB01', 'Server', 'Almacis', 'Server', 'Nuovo webserver', '', NULL, false, 'Da verificare', 'Destinazione della migrazione del webserver cantieri.', 'Doc Alma IT, 02/12/2026'),
  ('INF07', 'Azure', 'Cloud', 'Cloud', 'Cloud', '', 'Microsoft', NULL, false, 'Da completare', 'Cosa resta su Azure: da chiarire con Sistema Azienda (Q10).', 'Doc Alma IT, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_fornitori_contatti (codice, fornitore, ambito, area, referente, societa_servita, note, fonte) VALUES
  ('FOR01', 'Micso/Wifiber', 'Firewall Fortinet e connettività della Cantina', 'Rete e firewall', '', 'Cantina', 'Telefono e canale ticket da scrivere.', 'Doc Alma IT, 02/12/2026'),
  ('FOR02', 'Sistema Azienda', 'Sistemi e rete Almacis, backup, VPN dei fornitori', 'Sistemi', 'Rino Santilli', 'Almacis', 'Usa già Bitwarden. Contratto a canone o a chiamata: da chiarire.', 'Doc Alma IT, 02/12/2026'),
  ('FOR03', 'Italdata', 'Certificato SSL del webserver cantieri', 'Server', '', 'Almacis', '', 'Doc Alma IT, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_referenti_interni (codice, area, referente, chi_decide, attivita, fonte) VALUES
  ('INT01', 'Fornitori e contratti', 'Ester D''Andrea', 'Dante Marramiero', 'Rinnovi, contratti, fornitori IT', 'Doc Alma IT (scaletta interviste), 02/12/2026'),
  ('INT02', 'Microsoft 365 e account', 'Tiziana Crisante', 'Dante Marramiero', 'Amministratori M365, MFA, account, dispositivi', 'Doc Alma IT (scaletta interviste), 02/12/2026'),
  ('INT03', 'Alma Space e sviluppo', 'Anne Linda Antonysahayam', 'Dante Marramiero', 'Permessi, tabelle, procedure di sviluppo e rilascio', 'Doc Alma IT (scaletta interviste), 02/12/2026'),
  ('INT04', 'Decisioni e registro delle AI', 'Dante Marramiero', 'Dante Marramiero', 'Password manager, Amministratore di Sistema, approvazione delle AI', 'Doc Alma IT, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_credenziali (codice, sistema, account, area, voce_vault, titolare, criticita, stato, note, fonte) VALUES
  ('CRD01', 'Firewall Fortinet della Cantina', 'Amministratore', 'Rete e firewall', '', '', 'Alta', 'Da completare', 'Il password manager aziendale non è ancora scelto (Q05).', 'Doc Alma IT, 02/12/2026'),
  ('CRD02', 'ACWEB01', 'Account del server', 'Server', '', '', 'Alta', 'Da completare', 'Oggi arriva per mail con un link Bitwarden Send: da spostare nel vault.', 'Doc Alma IT, 02/12/2026'),
  ('CRD03', 'TSplus', 'Product key', 'Server', '', '', 'Alta', 'Da completare', 'Oggi in mail: da spostare nel vault.', 'Doc Alma IT, 02/12/2026'),
  ('CRD04', 'Backup Exec', 'Certificato', 'Server', '', '', 'Alta', 'Da completare', 'Oggi in mail: da spostare nel vault.', 'Doc Alma IT, 02/12/2026'),
  ('CRD05', 'Microsoft 365', '19 account tecnici condivisi e una casella di test', 'Microsoft 365 e account', '', 'Tiziana Crisante', 'Media', 'Da completare', 'Chi li usa e chi ne conosce la password: Q04.', 'Doc Alma IT, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_procedure (codice, titolo, quando_serve, area, owner, testo, fonte) VALUES
  ('PRC01', 'Registrare una nuova AI', 'Prima di creare, collegare o usare un''AI nuova (agente, automazione, chiave API, app con AI dentro)', 'AI', 'Dante Marramiero',
'## Prima si registra, poi si crea

1. Da **Alma IT › Registro delle AI › Registra una nuova AI** scrivi cos''è e a cosa serve, il fornitore e il modello.
2. Scrivi i dati che legge o scrive: database, tabelle, dati personali (dipendenti, clienti, particolari), dove gira il modello (UE o USA), se conserva i dati e se si addestra su di essi.
3. Aggiungi ogni collegamento (API) con il suo tipo: lettura, scrittura o entrambe, i permessi e la voce del vault. **Mai** la chiave.
4. Indica responsabile e backup.
5. La richiesta arriva al team IT. Finché non è approvata l''AI resta rossa sulla mappa e non si mette in uso.
6. Il team IT approva o rifiuta dalla scheda; l''esito arriva a chi l''ha chiesta.',
   'Richiesta di Dante, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_domande_aperte (codice, domanda, area, assegnatario, scheda, fonte) VALUES
  ('Q01', 'Chi è il rivenditore Microsoft?', 'Fornitori e contratti', 'Ester D''Andrea', 'APP02', 'Doc Alma IT, 02/12/2026'),
  ('Q02', 'Cosa copre il contratto (o l''offerta) Sophos?', 'Fornitori e contratti', 'Ester D''Andrea', '', 'Doc Alma IT, 02/12/2026'),
  ('Q03', 'Chi è il registrar del dominio almacis.it e dove si gestiscono i DNS?', 'Microsoft 365 e account', 'Tiziana Crisante', '', 'Doc Alma IT, 02/12/2026'),
  ('Q04', 'Chi usa i 19 account tecnici condivisi di Microsoft 365 e chi ne conosce la password?', 'Microsoft 365 e account', 'Tiziana Crisante', 'CRD05', 'Doc Alma IT, 02/12/2026'),
  ('Q05', 'Quale password manager aziendale usiamo (Bitwarden è il candidato)?', 'Decisioni', 'Dante Marramiero', '', 'Doc Alma IT, 02/12/2026'),
  ('Q06', 'Backup: frequenza, conservazione e prove di ripristino?', 'Sistemi', 'Ester D''Andrea', 'INF04', 'Doc Alma IT (da chiedere a Rino Santilli), 02/12/2026'),
  ('Q07', 'Chi è il responsabile di OpenAI dentro Alma Space?', 'AI', 'Dante Marramiero', 'APP09', 'Censimento del 02/12/2026'),
  ('Q08', 'Chi nominiamo Amministratore di Sistema? Serve anche il registro dei data breach.', 'Decisioni', 'Dante Marramiero', '', 'Doc Alma IT, 02/12/2026'),
  ('Q09', 'Schema di rete aggiornato ed elenco delle utenze VPN dei fornitori', 'Sistemi', 'Ester D''Andrea', 'INF03', 'Doc Alma IT (da chiedere a Rino Santilli), 02/12/2026'),
  ('Q10', 'Cosa resta su Azure?', 'Sistemi', 'Ester D''Andrea', 'INF07', 'Doc Alma IT (da chiedere a Rino Santilli), 02/12/2026'),
  ('Q11', 'Cosa sostituisce Scops e Inaz, e da quando?', 'Decisioni', 'Dante Marramiero', 'APP04', 'Censimento del 02/12/2026'),
  ('Q12', 'BOSS usa AI al suo interno? Quali?', 'AI', 'Dante Marramiero', 'APP06', 'Censimento del 02/12/2026'),
  ('Q13', 'Ci sono altre AI in uso (Copilot, ChatGPT personali, AI dentro Autodesk)?', 'AI', 'Dante Marramiero', '', 'Censimento del 02/12/2026')
ON CONFLICT (codice) DO NOTHING;

INSERT INTO it_collegamenti (codice, da_codice, a_codice, tipo, etichetta, descrizione, database_sorgente, oggetti, dati_personali, protocollo, accesso, previsto, area, fonte) VALUES
  ('LNK01', 'APP06', 'APP07', 'lettura', 'persone', 'Alma Space legge persone e organigramma da BOSS', 'API di BOSS', 'Persone, organigramma', 'Di dipendenti', 'API REST', 'Token BOSS', false, 'Software', 'Codice di Alma Space (ALM2-124)'),
  ('LNK02', 'APP07', 'APP02', 'entrambe', 'login, posta, file', 'Login Microsoft, posta e calendario Outlook, OneDrive, Teams', 'Microsoft Graph', 'Utenti, posta, calendario, file, chat', 'Di dipendenti e di contatti', 'Microsoft Graph', 'OAuth con consenso', false, 'Software', 'Codice di Alma Space'),
  ('LNK03', 'APP01', 'APP07', 'lettura', 'posti', 'Alma Space legge i posti di Claude per il censimento', 'Admin API di Anthropic', 'Utenti dell''organizzazione', 'Di dipendenti', 'API REST', 'Chiave Admin API', false, 'Software', 'Codice di Alma Space'),
  ('LNK04', 'APP07', 'APP08', 'entrambe', 'feedback, ticket', 'Feedback e ticket IT verso Linear, stato di ritorno', 'Linear', 'Issue', 'Nome di chi segnala', 'API GraphQL', 'Chiave API', false, 'Software', 'Codice di Alma Space'),
  ('LNK05', 'APP07', 'APP09', 'entrambe', 'Alma, Radar', 'Domande ad Alma (chat e voce) e Radar del CRM', 'Alma Space (Postgres)', 'Domande e dati letti da Alma', 'Di dipendenti e di contatti', 'API REST', 'Chiave API', false, 'Software', 'Codice di Alma Space'),
  ('LNK06', 'APP10', 'APP07', 'lettura', 'storico CRM', 'Solo lo storico del CRM', 'Zoho One', 'Storico CRM', 'Di contatti', 'API REST', 'OAuth', false, 'Software', 'Codice di Alma Space'),
  ('LNK07', 'INF02', 'INF03', 'entrambe', 'VPN', 'VPN tra la Cantina e la rete Almacis', '', '', '', 'VPN', '', false, 'Infrastruttura', 'Doc Alma IT, 02/12/2026'),
  ('LNK08', 'INF01', 'INF06', 'scrittura', 'migrazione', 'Migrazione del webserver cantieri su ACWEB01', '', '', '', '', '', true, 'Infrastruttura', 'Doc Alma IT, 02/12/2026')
ON CONFLICT (codice) DO NOTHING;
