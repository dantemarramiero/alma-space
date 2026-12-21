# HQSE ↔ Vittoria RMS: stato attuale e proposta di integrazione (ALM2-???)

Questa pagina riunisce quanto emerso esplorando dal vivo Vittoria RMS (21/12/2026) e il codice HQSE già
scritto in Alma Space, per decidere il prossimo passo dell'integrazione.

## 1. Stato attuale di HQSE in Alma Space

Il modulo "Qualifica fornitori" è già implementato per fasi:

| File | Cosa fa |
|---|---|
| `lib/hqse.js` | Chi vede il modulo, regole di scadenza dei documenti, stato di ogni documento richiesto |
| `lib/hqse-catalogo.js` | Catalogo di partenza delle checklist — **letto da Vittoria RMS il 26/11/2026** (Interferenza → Master Check-Lists); dopo il caricamento iniziale si modifica solo da «Checklist e regole», senza codice |
| `lib/hqse-portale.js` | Portale del fornitore: accesso senza password (link via email, poi sessione), invio email dalla casella HQSE |
| `lib/hqse-ai.js` | Lettura AI del documento caricato + proposta di esito; decide sempre una persona HQSE |
| `lib/hqse-carica.js` | Salvataggio di un documento caricato (portale o manuale), con richiamo alla lettura AI |
| `lib/hqse-stato.js` | Calcolo dello stato di ogni documento/fornitore/dipendente/mezzo |
| `lib/hqse-scadenze.js` | Reminder automatici, idoneità cantiere, giro giornaliero delle email |
| `lib/hqse-import.js` | **Import da Vittoria, fase 5 (ALM2-105)** — vedi sotto |

### Import da Vittoria oggi (ALM2-105)

- Manuale: il wizard in `/hqse/import` fa caricare 3 CSV esportati a mano da Vittoria (`fornitori.csv`,
  `dipendenti.csv`, `documenti.csv`), con alias di colonna flessibili e parsing tollerante (`;` o `,`, date in
  più formati).
- Entrano solo: fornitori non terminati, dipendenti attivi, documenti approvati e ancora validi (con file).
- L'abbinamento al CRM è per **P.IVA** (persone giuridiche) o **codice fiscale** (persone fisiche); il CRM
  resta l'anagrafica unica. Rifare l'import aggiorna, non duplica (`ON CONFLICT ... DO NOTHING` + match su
  `vittoria_id`).
- Nessuna chiamata di rete verso Vittoria: tutto parte da file che qualcuno ha esportato a mano.

## 2. Stato attuale di Vittoria RMS (verificato dal vivo il 21/12/2026)

Vittoria RMS (`https://almacisrms.vittoriarms.eu/`) è il gestionale legacy, con moduli: Digital Signage,
Azienda, Dashboard, Audit di sistema, AuditsOK, ERM, Qualità, Ambiente, Sicurezza, Etica, Sanorg, MacOK,
Forma, **Interferenza**, DsBs HUB, Impostazioni, Portal.

La qualifica fornitori vive in **Interferenza → Fornitori / Personale / Attrezzature**:

- **Anagrafica Fornitori**: 557 record (Codice, Denominazione, P.IVA, Data creazione, Indirizzo, Città,
  Attività, Responsabile, Stato, Tipo Cliente/Fornitore) — stessi campi di `fornitori.csv`.
- Scheda fornitore a tab: Rating, Dettaglio, Caratteristiche, Categorizzazione, **Dettaglio regole**,
  Sedi/Indirizzi, **Allegati** (i documenti — descrizione, data, flag importato/obsoleto), Rapporti di audit,
  Saldo BOS, Reclami, Cantieri, Posizione finanziaria Creditsafe, Patente a punti, Responsabili, Altri dati.
- Sotto **Interferenza → Impostazioni**: Master Check-Lists, Documenti Check-List, Schede Controllo, Duvri,
  Questionari DUVRI, Fasi di appalto, Misure di Prevenzione e Protezione, ecc.

### API REST di Vittoria RMS (novità rispetto a quanto noto finora)

`Impostazioni → Integrazione con altri sistemi → Api` porta a `/swagger/index.html`, con **tre definizioni**:

| Definizione | Contenuto |
|---|---|
| Public v0.9 | Solo `Employees` |
| **Public v1.0** | REST completo (GET/POST/PUT/DELETE): `CustomersAndSuppliers` (lista, singolo, crea, modifica, cancella, `updateByIdExt`), `CustomersAndSuppliersCategorizations`, `Employees`, `EmployeesLocationsAndFunctions`, `Sites`, `Plants`, `Departments`, `CostCenters`, `JobTitleDefinitions`, `ListCategorizations`, `Ddt`, `Bill`, `Countries`, `Nations`, `CompanyDashboards`, `TsCausalRequests` |
| Custom v1.0 | `POST /api/custom/v1/customersAndSuppliers/importCustomerAndSupplier`, `CustomPotentialLead` |

- **Autenticazione**: JWT Bearer (`Authorize` in Swagger chiede solo il token, senza prefisso "Bearer").
- **Non è stato trovato** un endpoint per i documenti/allegati del fornitore (la tab "Allegati") né per le
  checklist: sembra che quella parte resti raggiungibile solo da interfaccia.
- Esiste anche un motore di "Servizi di sincronizzazione" (file-based, via FTP, girare ogni 10 minuti,
  configurazione con "Classe/Metodo Vittoria"): sembra pensato per essere impostato dal supporto Vittoria,
  non adatto a un'integrazione gestita da noi.
- Nessuna pagina self-service per generare un token è stata trovata nelle Impostazioni: **va richiesto al
  supporto di Vittoria RMS**.

## 3. Proposta (PRD)

**Obiettivo:** importare in Alma Space/HQSE tutto quanto riguarda la qualifica fornitori oggi su Vittoria RMS
(anagrafica, dipendenti, e se possibile i documenti), superando la dipendenza dall'export CSV manuale.

### Proposta incrementale

1. **Sync anagrafica via API** (sostituisce la parte `fornitori.csv`/`dipendenti.csv` dell'import attuale):
   - Nuovo modulo `lib/hqse-import-vittoria-api.js` che chiama `GET /api/v1/customersAndSuppliers` (e
     `Employees`) con paginazione, normalizza i campi come già fa `hqse-import.js` (`ALIASES`, `digits`,
     `firmName`, `STATUS`, `TIPO`) e alimenta le stesse tabelle `hqse_import_suppliers` / `hqse_import_workers`.
   - Credenziali come il pattern già usato per BOSS (`docs/boss-api-personale.md`): variabili Railway
     `VITTORIA_API_URL` (default `https://almacisrms.vittoriarms.eu`) e `VITTORIA_API_TOKEN`. Finché il token
     non c'è, il wizard resta sull'import CSV manuale (nessuna rottura).
   - Esecuzione: a mano dal wizard `/hqse/import` ("Importa da Vittoria ora") e/o schedulata (es. notturna),
     riusando `stage()`/`match()`/`commit()` di `hqse-import.js` dove possibile.
2. **Documenti**: dato che l'API non li espone, restano da `documenti.csv` esportato a mano finché Vittoria
   non apre un endpoint — **da verificare con il supporto Vittoria** se esiste un modo (anche nella parte
   "Custom") per leggerli.
3. **Passaggio al portale**: nessuna modifica concettuale al flusso "a ondate" già previsto in Alma Space;
   cambia solo la sorgente dei dati (API invece di CSV).

### Aperti

- Chi richiede il token JWT al supporto Vittoria e con quali permessi (sola lettura su
  `CustomersAndSuppliers`/`Employees` dovrebbe bastare)?
- Conferma se l'endpoint custom `importCustomerAndSupplier` serve a noi (scrittura verso Vittoria) o è
  per un'altra integrazione già esistente — da non toccare senza capirlo.
- Verificare con Vittoria se i documenti sono raggiungibili in altro modo (es. export schedulato via
  "Servizi di sincronizzazione" verso un nostro endpoint, invece del CSV manuale).
