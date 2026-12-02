// Alma IT · base di conoscenza (ALM2-131): le tabelle, la ricerca, lo storico, «Segna come verificato», i
// collegamenti della mappa e l'import dal censimento Excel. Le pagine (routes/it-kb.js) e gli strumenti di Alma
// (lib/assistente-strumenti.js) passano tutti da qui.
// Una scheda si riconosce dal codice: il prefisso dice la tabella (INT01 → it_referenti_interni).

const STATI = ['Da verificare', 'Verificato', 'Da completare', 'Obsoleto'];
const AI_REGISTRO = ['non_registrata', 'in_attesa', 'registrata', 'rifiutata'];
const TIPI_COLLEGAMENTO = ['lettura', 'scrittura', 'entrambe'];

// Campi di ogni tabella: [nome, etichetta, tipo]. Tipi: text, long (testo lungo), md (markdown), date, int, bool.
// «title» è il campo che dà il nome alla scheda; «sheet» il foglio del censimento; «header» la riga d'intestazione.
const TABLES = {
  referenti: { table: 'it_referenti_interni', prefix: 'INT', label: 'Referenti interni', one: 'Referente interno', sheet: 'Referenti interni', title: 'area',
    fields: [['area', 'Area', 'text'], ['referente', 'Referente', 'text'], ['backup', 'Backup', 'text'], ['chi_decide', 'Chi decide', 'text'], ['attivita', 'Attività', 'long'], ['note', 'Note', 'long']] },
  fornitori: { table: 'it_fornitori_contatti', prefix: 'FOR', label: 'Fornitori e contatti', one: 'Fornitore', sheet: 'Fornitori e contatti', title: 'fornitore',
    fields: [['fornitore', 'Fornitore', 'text'], ['ambito', 'Ambito', 'text'], ['area', 'Area', 'text'], ['referente', 'Referente', 'text'], ['email', 'Email', 'text'],
      ['telefono', 'Telefono', 'text'], ['canale_ticket', 'Canale ticket', 'text'], ['orari_sla', 'Orari e SLA', 'text'], ['societa_servita', 'Società servita', 'text'],
      ['referente_interno', 'Referente interno', 'text'], ['note', 'Note', 'long']] },
  applicativi: { table: 'it_applicativi_licenze', prefix: 'APP', label: 'Applicativi e licenze', one: 'Applicativo', sheet: 'Applicativi e licenze', title: 'prodotto',
    fields: [['prodotto', 'Prodotto', 'text'], ['fornitore', 'Fornitore', 'text'], ['area', 'Area', 'text'], ['owner', 'Owner', 'text'],
      ['licenze_acquistate', 'Licenze acquistate', 'int'], ['licenze_assegnate', 'Licenze assegnate', 'int'], ['scadenza', 'Scadenza', 'date'],
      ['rinnovo_automatico', 'Rinnovo automatico', 'bool'], ['costo', 'Costo', 'text'], ['account_admin', 'Account amministratore', 'text'],
      ['contratto', 'Contratto', 'text'], ['in_dismissione', 'In dismissione', 'bool'], ['note', 'Note', 'long']],
    ai: [['ai_scopo', 'A cosa serve', 'long'], ['ai_modello', 'Modello', 'text'], ['ai_dati', 'Dati che riceve', 'long'], ['ai_database', 'Database e tabelle', 'long'],
      ['ai_dati_personali', 'Dati personali', 'text'], ['ai_dove_gira', 'Dove gira', 'text'], ['ai_conserva_dati', 'Conserva i dati', 'text'],
      ['ai_addestramento', 'Si addestra sui dati', 'text'], ['ai_backup', 'Backup del responsabile', 'text'],
      ['ai_tetto_mese_eur', 'Tetto del mese (€)', 'num'], ['ai_costo_mese_eur', 'Costo del mese scritto a mano (€)', 'num']] },
  contratti: { table: 'it_contratti', prefix: 'CON', label: 'Contratti', one: 'Contratto', sheet: 'Contratti', title: 'oggetto',
    fields: [['oggetto', 'Oggetto', 'text'], ['fornitore', 'Fornitore', 'text'], ['area', 'Area', 'text'], ['data_firma', 'Firmato il', 'date'], ['durata', 'Durata', 'text'],
      ['scadenza', 'Scadenza', 'date'], ['tacito_rinnovo', 'Tacito rinnovo', 'bool'], ['preavviso', 'Preavviso', 'text'], ['importo', 'Importo', 'text'],
      ['firmatario', 'Firmatario', 'text'], ['link_pdf', 'PDF firmato', 'text'], ['applicativi', 'Applicativi', 'text'], ['note', 'Note', 'long']] },
  infrastruttura: { table: 'it_infrastruttura', prefix: 'INF', label: 'Infrastruttura', one: 'Elemento', sheet: 'Infrastruttura', title: 'elemento',
    fields: [['elemento', 'Elemento', 'text'], ['tipo', 'Tipo', 'text'], ['sede', 'Sede', 'text'], ['area', 'Area', 'text'], ['rete_ip', 'Rete o IP', 'text'],
      ['caratteristiche', 'Caratteristiche', 'long'], ['fornitore', 'Fornitore', 'text'], ['scadenza_certificato', 'Scadenza certificato', 'date'],
      ['garanzia_fino', 'Garanzia fino al', 'date'], ['in_dismissione', 'In dismissione', 'bool'], ['note', 'Note', 'long']] },
  credenziali: { table: 'it_credenziali', prefix: 'CRD', label: 'Credenziali', one: 'Credenziale', sheet: 'Credenziali', header: 2, title: 'sistema',
    fields: [['sistema', 'Sistema', 'text'], ['account', 'Account', 'text'], ['area', 'Area', 'text'], ['privilegi', 'Privilegi', 'text'], ['voce_vault', 'Voce nel vault', 'text'],
      ['titolare', 'Titolare', 'text'], ['chi_accede', 'Chi accede', 'text'], ['mfa', 'MFA', 'text'], ['ultima_rotazione', 'Ultima rotazione', 'date'],
      ['criticita', 'Criticità', 'text'], ['note', 'Note', 'long']] },
  procedure: { table: 'it_procedure', prefix: 'PRC', label: 'Procedure', one: 'Procedura', sheet: 'Procedure', title: 'titolo',
    fields: [['titolo', 'Titolo', 'text'], ['quando_serve', 'Quando serve', 'long'], ['area', 'Area', 'text'], ['owner', 'Owner', 'text'], ['elementi', 'Elementi coinvolti', 'text'],
      ['testo', 'Testo', 'md'], ['note', 'Note', 'long']] },
  domande: { table: 'it_domande_aperte', prefix: 'Q', label: 'Domande aperte', one: 'Domanda', sheet: 'Buchi e domande', title: 'domanda',
    fields: [['domanda', 'Domanda', 'long'], ['area', 'Area', 'text'], ['assegnatario', 'Assegnatario', 'text'], ['scadenza', 'Entro', 'date'],
      ['risposta', 'Risposta', 'long'], ['risposta_il', 'Risposta il', 'date'], ['scheda', 'Scheda collegata', 'text'], ['note', 'Note', 'long']] },
  collegamenti: { table: 'it_collegamenti', prefix: 'LNK', label: 'Collegamenti', one: 'Collegamento', title: 'etichetta',
    fields: [['da_codice', 'Da', 'text'], ['a_codice', 'A', 'text'], ['tipo', 'Tipo', 'text'], ['etichetta', 'Etichetta', 'text'], ['descrizione', 'Descrizione', 'long'],
      ['database_sorgente', 'Database o sorgente', 'text'], ['oggetti', 'Tabelle, oggetti o campi', 'text'], ['dati_personali', 'Dati personali', 'text'],
      ['frequenza', 'Quando', 'text'], ['protocollo', 'Protocollo', 'text'], ['accesso', 'Accesso', 'text'], ['permessi', 'Permessi concessi', 'text'],
      ['voce_vault', 'Voce nel vault', 'text'], ['responsabile', 'Responsabile', 'text'], ['backup', 'Backup', 'text'], ['ai_modello', 'Modello AI', 'text'],
      ['ai_dove_gira', 'Dove gira l\'AI', 'text'], ['ai_conserva_dati', 'L\'AI conserva i dati', 'text'], ['ai_addestramento', 'L\'AI si addestra sui dati', 'text'],
      ['previsto', 'Non ancora attivo', 'bool'], ['area', 'Area', 'text'], ['note', 'Note', 'long']] },
};
const SHEETS_IGNORATI = ['Leggimi', 'Scadenze'];
// Le otto tabelle del censimento (i collegamenti sono della mappa, non di un foglio).
const KB_KEYS = ['referenti', 'fornitori', 'applicativi', 'contratti', 'infrastruttura', 'credenziali', 'procedure', 'domande'];

// Parole che non devono mai diventare un campo delle credenziali (né di nessuna tabella IT).
const SEGRETI = /(pass(word|wd)?|pwd|secret|segreto|token|chiave|api_?key|private_?key|pin\b|otp)/i;

const allFields = t => [...t.fields, ...(t.ai || [])];
const byPrefix = codice => {
  const m = /^([A-Z]+)\d+$/.exec(String(codice || '').trim().toUpperCase());
  return m ? Object.entries(TABLES).find(([, t]) => t.prefix === m[1]) || null : null;
};
const titleOf = (t, row) => (row ? String(row[t.title] || '').trim() || row.codice : '');

function snake(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// Un valore come lo vuole il campo: date (anche numero seriale di Excel o gg/mm/aaaa), interi, sì/no.
function cast(type, v) {
  if (v === undefined) return undefined;
  if (v === null || (typeof v === 'string' && v.trim() === '')) return ['bool', 'int', 'num', 'date'].includes(type) ? null : '';
  if (type === 'int') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.').trim());
    return Number.isInteger(n) && n >= 0 ? n : undefined; // non numerico: resta nelle note
  }
  if (type === 'num') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/./g, '').replace(',', '.').replace(/[€s]/g, ''));
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
  }
  if (type === 'bool') {
    if (typeof v === 'boolean') return v;
    const s = snake(v);
    if (['si', 'yes', 'true', 'x', '1', 'vero'].includes(s)) return true;
    if (['no', 'false', '0', 'falso'].includes(s)) return false;
    return undefined;
  }
  if (type === 'date') {
    if (typeof v === 'number') { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5); return d.toISOString().slice(0, 10); }
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
    if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    return undefined;
  }
  return String(v).trim();
}

// I soli campi che si possono scrivere da una pagina o dall'import (mai codice, storico, chi ha verificato).
function clean(t, input, { withState = true } = {}) {
  const out = {};
  for (const [name, , type] of allFields(t)) {
    if (!(name in input)) continue;
    const v = cast(type, input[name]);
    if (v !== undefined) out[name] = typeof v === 'string' ? v.slice(0, type === 'md' ? 50000 : 5000) : v;
  }
  if ('fonte' in input) out.fonte = String(input.fonte || '').slice(0, 500);
  if (withState && input.stato !== undefined) {
    if (!STATI.includes(input.stato)) throw Object.assign(new Error(`Stato non valido: usa ${STATI.join(', ')}`), { status: 400 });
    out.stato = input.stato;
  }
  if (t.table === 'it_collegamenti' && out.tipo !== undefined && !TIPI_COLLEGAMENTO.includes(out.tipo)) {
    throw Object.assign(new Error('Tipo di collegamento: lettura, scrittura o entrambe'), { status: 400 });
  }
  return out;
}

async function nextCode(q, t) {
  const { rows: [r] } = await q.query(
    `SELECT COALESCE(MAX(substring(codice FROM '[0-9]+$')::int), 0) + 1 AS n FROM ${t.table}`);
  return `${t.prefix}${String(r.n).padStart(2, '0')}`;
}

async function log(q, { userId, tabella, codice, azione, prima = null, dopo = null }) {
  await q.query('INSERT INTO it_storico (user_id, tabella, codice, azione, prima, dopo) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId || null, tabella, codice, azione, prima ? JSON.stringify(prima) : null, dopo ? JSON.stringify(dopo) : null]);
}

// Solo i campi cambiati, prima e dopo.
function diff(before, after) {
  const prima = {}, dopo = {};
  for (const [k, v] of Object.entries(after)) {
    const b = before[k] instanceof Date ? before[k].toISOString().slice(0, 10) : before[k];
    if ((b ?? null) !== (v ?? null) && String(b ?? '') !== String(v ?? '')) { prima[k] = b ?? null; dopo[k] = v ?? null; }
  }
  return Object.keys(dopo).length ? { prima, dopo } : null;
}

function createItKb({ db }) {
  async function get(codice) {
    const hit = byPrefix(codice);
    if (!hit) return null;
    const [key, t] = hit;
    const { rows: [row] } = await db.query(
      `SELECT x.*, uv.name AS verificato_da_nome, uu.name AS updated_by_nome FROM ${t.table} x
         LEFT JOIN users uv ON uv.id = x.verificato_da LEFT JOIN users uu ON uu.id = x.updated_by
        WHERE x.codice = $1`, [String(codice).trim().toUpperCase()]);
    return row ? { key, t, row } : null;
  }

  // Elenco di una tabella: ricerca su tutti i campi di testo (tutte le parole), filtri stato e area.
  async function list(key, { q = '', stato = '', area = '', assegnatario = '', ai = null } = {}) {
    const t = TABLES[key];
    if (!t) return null;
    const where = [], args = [];
    const textFields = allFields(t).filter(([, , ty]) => ['text', 'long', 'md'].includes(ty)).map(([n]) => n);
    const hay = `concat_ws(' ', codice, ${textFields.join(', ')}, fonte)`;
    for (const w of String(q).trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      args.push(`%${w}%`);
      where.push(`${hay} ILIKE $${args.length}`);
    }
    if (stato) { args.push(stato); where.push(`stato::text = $${args.length}`); }
    if (area && t.fields.some(([n]) => n === 'area')) { args.push(area); where.push(`area = $${args.length}`); }
    if (assegnatario && key === 'domande') { args.push(assegnatario); where.push(`assegnatario = $${args.length}`); }
    if (ai !== null && key === 'applicativi') where.push(ai ? 'is_ai' : 'NOT is_ai');
    const { rows } = await db.query(
      `SELECT * FROM ${t.table} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY substring(codice FROM '^[A-Z]+'), substring(codice FROM '[0-9]+$')::int`, args);
    const areas = t.fields.some(([n]) => n === 'area')
      ? (await db.query(`SELECT DISTINCT area FROM ${t.table} WHERE area <> '' ORDER BY area`)).rows.map(r => r.area) : [];
    return { key, label: t.label, rows, areas };
  }

  // Ricerca su tutte le tabelle (o solo su quelle chieste).
  async function search(q, keys = null) {
    const wanted = (keys && keys.length ? keys : [...KB_KEYS, 'collegamenti']).filter(k => TABLES[k]);
    const out = [];
    for (const key of wanted) {
      const r = await list(key, { q });
      for (const row of r.rows) out.push({ key, tabella: TABLES[key].label, codice: row.codice, titolo: titleOf(TABLES[key], row), stato: row.stato, row });
    }
    return out;
  }

  async function create(key, input, userId) {
    const t = TABLES[key];
    const data = clean(t, input);
    if (key === 'collegamenti') {
      if (!data.da_codice || !data.a_codice || !data.tipo) throw Object.assign(new Error('Servono «da», «a» e il tipo (lettura, scrittura o entrambe)'), { status: 400 });
      data.da_codice = data.da_codice.toUpperCase(); data.a_codice = data.a_codice.toUpperCase();
      for (const c of [data.da_codice, data.a_codice]) if (!(await get(c))) throw Object.assign(new Error(`Scheda ${c} non trovata`), { status: 400 });
    }
    if (key === 'applicativi' && input.is_ai) {
      data.is_ai = true;
      data.ai_registro = AI_REGISTRO.includes(input.ai_registro) ? input.ai_registro : 'in_attesa';
      data.ai_richiesta_da = userId || null;
      data.ai_fonte_consumi = 'manuale';
    }
    const codice = await nextCode(db, t);
    const cols = ['codice', ...Object.keys(data), 'updated_by'];
    const vals = [codice, ...Object.values(data), userId || null];
    await db.query(`INSERT INTO ${t.table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, vals);
    await log(db, { userId, tabella: t.table, codice, azione: 'creata', dopo: data });
    return (await get(codice)).row;
  }

  async function update(codice, input, userId) {
    const hit = await get(codice);
    if (!hit) return null;
    const { t, row } = hit;
    const data = clean(t, input);
    if (hit.key === 'domande' && data.risposta && !row.risposta_il && data.risposta_il === undefined) data.risposta_il = new Date().toISOString().slice(0, 10);
    const d = diff(row, data);
    if (!d) return row;
    const keys = Object.keys(d.dopo);
    await db.query(
      `UPDATE ${t.table} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${keys.length + 2} WHERE codice = $1`,
      [row.codice, ...keys.map(k => d.dopo[k]), userId || null]);
    await log(db, { userId, tabella: t.table, codice: row.codice, azione: 'modificata', prima: d.prima, dopo: d.dopo });
    return (await get(row.codice)).row;
  }

  async function verify(codice, userId) {
    const hit = await get(codice);
    if (!hit) return null;
    const { t, row } = hit;
    await db.query(`UPDATE ${t.table} SET stato = 'Verificato', verificato_da = $2, verificato_il = CURRENT_DATE, updated_at = now(), updated_by = $2 WHERE codice = $1`,
      [row.codice, userId || null]);
    await log(db, { userId, tabella: t.table, codice: row.codice, azione: 'verificata', prima: { stato: row.stato }, dopo: { stato: 'Verificato' } });
    return (await get(row.codice)).row;
  }

  // Approva o rifiuta un'AI del registro (team IT).
  async function decideAi(codice, esito, userId) {
    const hit = await get(codice);
    if (!hit || hit.key !== 'applicativi' || !hit.row.is_ai) return null;
    const value = esito === 'approva' ? 'registrata' : 'rifiutata';
    await db.query('UPDATE it_applicativi_licenze SET ai_registro = $2, ai_deciso_da = $3, ai_deciso_il = CURRENT_DATE, updated_at = now(), updated_by = $3 WHERE codice = $1',
      [hit.row.codice, value, userId || null]);
    await log(db, { userId, tabella: hit.t.table, codice: hit.row.codice, azione: 'modificata', prima: { ai_registro: hit.row.ai_registro }, dopo: { ai_registro: value } });
    return (await get(hit.row.codice)).row;
  }

  async function remove(codice, userId) {
    const hit = await get(codice);
    if (!hit) return false;
    if (hit.key !== 'collegamenti') {
      const { rows } = await db.query('SELECT codice FROM it_collegamenti WHERE da_codice = $1 OR a_codice = $1', [hit.row.codice]);
      if (rows.length) throw Object.assign(new Error(`Prima togli i collegamenti ${rows.map(r => r.codice).join(', ')}`), { status: 409 });
    }
    await db.query(`DELETE FROM ${hit.t.table} WHERE codice = $1`, [hit.row.codice]);
    await db.query('DELETE FROM it_mappa_posizioni WHERE codice = $1', [hit.row.codice]);
    await log(db, { userId, tabella: hit.t.table, codice: hit.row.codice, azione: 'eliminata', prima: { [hit.t.title]: hit.row[hit.t.title] } });
    return true;
  }

  async function history(codice) {
    const { rows } = await db.query(
      `SELECT s.at, s.azione, s.prima, s.dopo, u.name AS user_name FROM it_storico s LEFT JOIN users u ON u.id = s.user_id
        WHERE s.codice = $1 ORDER BY s.at DESC, s.id DESC LIMIT 100`, [String(codice).toUpperCase()]);
    return rows;
  }

  // Nome leggibile di un elenco di codici (per collegamenti e dipendenze).
  async function names(codici) {
    const out = {};
    for (const c of new Set(codici)) { const h = await get(c); if (h) out[c] = { titolo: titleOf(h.t, h.row), tabella: h.t.label, stato: h.row.stato }; }
    return out;
  }

  // Cosa dipende da un elemento: i collegamenti che partono o arrivano lì, e chi c'è dall'altra parte, a cascata
  // (fino a 3 passi) per «se cade X, cosa smette di funzionare».
  async function dependencies(codice) {
    const start = String(codice).toUpperCase();
    const { rows: links } = await db.query('SELECT * FROM it_collegamenti');
    const direct = links.filter(l => l.da_codice === start || l.a_codice === start);
    const seen = new Set([start]);
    let frontier = [start];
    const chain = [];
    for (let depth = 1; depth <= 3 && frontier.length; depth++) {
      const next = [];
      for (const c of frontier) {
        for (const l of links.filter(x => x.da_codice === c || x.a_codice === c)) {
          const other = l.da_codice === c ? l.a_codice : l.da_codice;
          if (seen.has(other)) continue;
          seen.add(other); next.push(other);
          chain.push({ codice: other, passi: depth, tramite: l.codice, tipo: l.tipo, etichetta: l.etichetta });
        }
      }
      frontier = next;
    }
    const n = await names([start, ...direct.flatMap(l => [l.da_codice, l.a_codice]), ...chain.map(c => c.codice)]);
    // ciò che una scheda nomina nel testo (procedure, domande, credenziali sul sistema)
    const { rows: refs } = await db.query(
      `SELECT codice, domanda AS titolo, 'Domande aperte' AS tabella FROM it_domande_aperte WHERE scheda = $1
       UNION ALL SELECT codice, sistema, 'Credenziali' FROM it_credenziali WHERE sistema <> '' AND sistema = $2`, [start, n[start]?.titolo || '']);
    return { codice: start, nome: n[start] || null,
      collegamenti: direct.map(l => ({ codice: l.codice, da: l.da_codice, da_nome: n[l.da_codice]?.titolo, a: l.a_codice, a_nome: n[l.a_codice]?.titolo, tipo: l.tipo, etichetta: l.etichetta, previsto: l.previsto })),
      a_cascata: chain.map(c => ({ ...c, nome: n[c.codice]?.titolo, tabella: n[c.codice]?.tabella })),
      riferimenti: refs };
  }

  // Le licenze del censimento collegato (piani con acquistate, assegnate e libere) per un applicativo.
  async function censusPlans(row) {
    let softwareId = row.software_id;
    if (!softwareId) {
      const { rows: [s] } = await db.query(
        `SELECT id FROM software WHERE lower(name) = lower($1) OR (lower(vendor) = lower($1) AND status <> 'archiviato') ORDER BY (lower(name) = lower($1)) DESC LIMIT 1`, [row.prodotto]);
      softwareId = s?.id || null;
    }
    if (!softwareId) return null;
    const { rows } = await db.query(
      `SELECT p.name, p.seats, p.source_assigned, p.renewal_date,
              (SELECT COUNT(*)::int FROM software_assignments a WHERE a.plan_id = p.id) AS assegnate_persone
         FROM software_plans p WHERE p.software_id = $1 ORDER BY lower(p.name)`, [softwareId]);
    return rows.map(p => {
      const assegnate = p.source_assigned ?? p.assegnate_persone;
      return { piano: p.name, acquistate: p.seats, assegnate, libere: p.seats == null || assegnate == null ? null : Math.max(0, p.seats - assegnate), rinnovo: p.renewal_date };
    });
  }

  async function deadlines(days = 90) {
    const { rows } = await db.query('SELECT * FROM it_scadenze WHERE giorni <= $1 ORDER BY scadenza, codice', [Math.max(0, Math.min(3650, Number(days) || 90))]);
    return rows;
  }

  // Referente interno e fornitore per un tema («VPN della Cantina», «Microsoft 365»…): cerca nelle schede di
  // referenti, fornitori, infrastruttura e applicativi, e restituisce chi segue e chi chiamare.
  async function contactFor(tema) {
    const words = String(tema || '').trim();
    const hits = await search(words, ['referenti', 'fornitori', 'infrastruttura', 'applicativi']);
    const loose = hits.length ? hits : (await Promise.all(words.split(/\s+/).filter(w => w.length > 3).map(w => search(w, ['referenti', 'fornitori', 'infrastruttura', 'applicativi'])))).flat();
    const uniq = [...new Map(loose.map(h => [h.codice, h])).values()];
    const fornitoriNomi = new Set(uniq.filter(h => ['infrastruttura', 'applicativi'].includes(h.key)).map(h => h.row.fornitore).filter(Boolean));
    const fornitori = uniq.filter(h => h.key === 'fornitori');
    for (const nome of fornitoriNomi) {
      if (fornitori.some(f => f.row.fornitore.toLowerCase() === nome.toLowerCase())) continue;
      const { rows } = await db.query('SELECT * FROM it_fornitori_contatti WHERE lower(fornitore) = lower($1)', [nome]);
      for (const row of rows) fornitori.push({ key: 'fornitori', codice: row.codice, row });
    }
    const aree = new Set(uniq.map(h => h.row.area).filter(Boolean));
    const { rows: referenti } = await db.query(`SELECT * FROM it_referenti_interni WHERE area = ANY($1::text[])`, [[...aree]]);
    return {
      elementi: uniq.filter(h => ['infrastruttura', 'applicativi'].includes(h.key)).map(h => h.row),
      fornitori: fornitori.map(f => f.row),
      referenti: [...new Map([...uniq.filter(h => h.key === 'referenti').map(h => h.row), ...referenti].map(r => [r.codice, r])).values()],
    };
  }

  // Import idempotente: righe con il codice → upsert per codice; colonne che non sono campi finiscono nelle note.
  async function importRows(key, rows, userId, fonte) {
    const t = TABLES[key];
    const res = { create: 0, aggiornate: 0, saltate: 0 };
    for (const raw of rows) {
      const codice = String(raw.codice || '').trim().toUpperCase();
      if (!new RegExp(`^${t.prefix}\\d{2,}$`).test(codice)) { res.saltate++; continue; }
      const known = new Set(allFields(t).map(([n]) => n));
      const extra = [];
      const input = {};
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'codice' || v === null || v === undefined || v === '') continue;
        if (SEGRETI.test(k)) continue; // una colonna di segreti non entra mai
        if (known.has(k) || k === 'stato' || k === 'fonte') input[k] = v;
        else extra.push(`${k.replace(/_/g, ' ')}: ${v}`);
      }
      if (input.stato && !STATI.includes(input.stato)) delete input.stato;
      for (const [n, , type] of allFields(t)) {
        if (n in input && cast(type, input[n]) === undefined) { extra.push(`${n.replace(/_/g, ' ')}: ${input[n]}`); delete input[n]; }
      }
      if (extra.length) input.note = [input.note, ...extra].filter(Boolean).join('\n');
      const { rows: [existing] } = await db.query(`SELECT * FROM ${t.table} WHERE codice = $1`, [codice]);
      // la fonte dell'import si scrive solo se la riga è nuova o cambia davvero
      if (!input.fonte && (!existing || diff(existing, clean(t, input)))) input.fonte = fonte;
      const data = clean(t, input);
      if (existing) {
        const d = diff(existing, data);
        if (!d) continue;
        const keys = Object.keys(d.dopo);
        await db.query(`UPDATE ${t.table} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${keys.length + 2} WHERE codice = $1`,
          [codice, ...keys.map(k => d.dopo[k]), userId || null]);
        await log(db, { userId, tabella: t.table, codice, azione: 'importata', prima: d.prima, dopo: d.dopo });
        res.aggiornate++;
      } else {
        const cols = ['codice', ...Object.keys(data), 'updated_by'];
        await db.query(`INSERT INTO ${t.table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, [codice, ...Object.values(data), userId || null]);
        await log(db, { userId, tabella: t.table, codice, azione: 'importata', dopo: data });
        res.create++;
      }
    }
    return res;
  }

  return { get, list, search, create, update, verify, decideAi, remove, history, names, dependencies, censusPlans, deadlines, contactFor, importRows };
}

// Dal file Excel del censimento alle righe per tabella: foglio → tabella, intestazione alla riga giusta (Credenziali:
// riga 2, sopra c'è una nota), colonne in snake_case. «Leggimi» e «Scadenze» non si importano.
function sheetsToRows(sheets) {
  const out = {};
  for (const [name, grid] of Object.entries(sheets)) {
    if (SHEETS_IGNORATI.some(s => snake(s) === snake(name))) continue;
    const key = KB_KEYS.find(k => snake(TABLES[k].sheet) === snake(name));
    if (!key) continue;
    const t = TABLES[key];
    const headerIdx = (t.header || 1) - 1;
    // un'intestazione vale sia come nome del campo («voce_vault») sia come la sua etichetta («Voce nel vault»)
    const alias = new Map(allFields(t).flatMap(([n, l]) => [[n, n], [snake(l), n]]));
    const header = (grid[headerIdx] || []).map(h => alias.get(snake(h)) || snake(h));
    // la colonna della chiave: quella che si chiama codice/id, altrimenti la prima con i codici del prefisso
    let keyCol = header.findIndex(h => ['codice', 'id', 'chiave', 'cod', 'codice_scheda'].includes(h));
    if (keyCol < 0) keyCol = header.findIndex((_, i) => grid.slice(headerIdx + 1).some(r => new RegExp(`^${t.prefix}\\d{2,}$`, 'i').test(String(r?.[i] ?? '').trim())));
    out[key] = grid.slice(headerIdx + 1).filter(r => r && r.some(c => c !== null && c !== '')).map(r => {
      const o = {};
      header.forEach((h, i) => { if (h && i !== keyCol) o[h] = r[i] ?? null; });
      o.codice = keyCol >= 0 ? r[keyCol] : null;
      return o;
    });
  }
  return out;
}

module.exports = { TABLES, KB_KEYS, STATI, AI_REGISTRO, TIPI_COLLEGAMENTO, SEGRETI, byPrefix, snake, cast, sheetsToRows, createItKb };
