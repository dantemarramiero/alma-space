// HQSE · Dashboard documenti ed estrazioni Excel come in Vittoria RMS (manuale «dashboard», canvas del 23/12/2026).
const S = require('./hqse-stato');
const H = require('./hqse');
const { buildXlsx } = require('./xlsx-write');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = v => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const dmy = v => (day(v) ? day(v).split('-').reverse().join('/') : '');

// filtri: fornitore (id), tipo (tipo di appalto), attivi ('1' = non terminati), dal (data), obbligatori ('si' | 'no'), q, status
function parseFilters(qs = {}) {
  return {
    fornitore: Number(qs.fornitore) || null,
    tipo: H.TIPI[qs.tipo] ? qs.tipo : '',
    attivi: qs.attivi === '1' || qs.attivi === 'true',
    dal: ISO.test(String(qs.dal || '')) ? qs.dal : '',
    obbligatori: ['si', 'no'].includes(qs.obbligatori) ? qs.obbligatori : '',
    q: String(qs.q || '').trim().slice(0, 100),
    status: H.STATUS[qs.status] ? qs.status : '',
  };
}

async function suppliers(db, f) {
  const params = [];
  const where = ['TRUE'];
  if (f.fornitore) { params.push(f.fornitore); where.push(`q.id = $${params.length}`); }
  if (f.tipo) { params.push(f.tipo); where.push(`q.tipo_appalto = $${params.length}`); }
  if (f.attivi) where.push("q.status <> 'terminato'");
  if (f.status) { params.push(f.status); where.push(`q.status = $${params.length}`); }
  if (f.q) { params.push(`%${f.q}%`); where.push(`(c.name ILIKE $${params.length} OR c.vat ILIKE $${params.length})`); }
  const { rows } = await db.query(`SELECT q.id, q.status, q.level, q.tipo_appalto, q.vittoria_code, q.activity, q.manager, c.name, c.vat, c.tax_code, c.address, c.city, c.province, c.zip, c.phone, c.email, c.pec
      FROM hqse_suppliers q JOIN crm_subjects c ON c.id = q.subject_id WHERE ${where.join(' AND ')} ORDER BY lower(c.name) LIMIT 5000`, params);
  return rows;
}

const KEY = { in_verifica: 'attesa', approvato: 'approvati', respinto: 'rifiutati', integrazione: 'rifiutati', scaduto: 'scaduti', in_scadenza: 'in_scadenza', da_caricare: 'da_caricare' };
const bag = () => ({ attesa: 0, approvati: 0, rifiutati: 0, scaduti: 0, in_scadenza: 0, da_caricare: 0 });
const total = b => b.attesa + b.approvati + b.rifiutati + b.scaduti + b.in_scadenza;

// grafici ad anello: stato dei documenti dei fornitori, delle risorse umane e delle attrezzature
async function dashboard(db, f, today) {
  const list = await suppliers(db, f);
  const st = await S.computeStates(db, list.map(s => s.id), today);
  const out = { fornitori: bag(), risorse: bag(), attrezzature: bag() };
  // «documenti basati dal»: si guardano i documenti con data del documento da quel giorno; quelli da caricare restano
  const keep = d => (!f.obbligatori || (f.obbligatori === 'si') === Boolean(d.required)) && !(f.dal && d.issued_on && d.issued_on < f.dal);
  const add = (b, d) => { if (keep(d) && KEY[d.state]) b[KEY[d.state]]++; };
  for (const s of list) {
    const x = st[s.id];
    const own = new Map(x.checklists.filter(c => !c.optional || f.obbligatori !== 'si').flatMap(c => c.docs).filter(d => !H.isSkipped(d)).map(d => [d.type_id, d]));
    for (const d of own.values()) add(out.fornitori, d);
    for (const l of Object.values(x.worker_docs)) for (const d of l) add(out.risorse, d);
    for (const l of Object.values(x.vehicle_docs)) for (const d of l) add(out.attrezzature, d);
  }
  const stati = {}; const livelli = {};
  for (const s of list) { stati[s.status] = (stati[s.status] || 0) + 1; livelli[s.level] = (livelli[s.level] || 0) + 1; }
  return { fornitori: { ...out.fornitori, total: total(out.fornitori) }, risorse: { ...out.risorse, total: total(out.risorse) }, attrezzature: { ...out.attrezzature, total: total(out.attrezzature) },
    stato_fornitori: { total: list.length, stati: Object.entries(H.STATUS).map(([k, l]) => ({ key: k, label: l, n: stati[k] || 0 })), livelli: Object.entries(H.LEVELS).map(([k, l]) => ({ key: k, label: l, n: livelli[k] || 0 })) } };
}

// Excel «documenti»: una riga per ogni documento di ogni fornitore, con anagrafica, contatti e ultimo sollecito
async function documentsXlsx(db, f, today) {
  const list = await suppliers(db, f);
  const ids = list.map(s => s.id);
  const st = await S.computeStates(db, ids, today, { notes: true });
  const docIds = [...new Set(ids.flatMap(id => st[id].checklists.flatMap(c => c.docs.map(d => d.document_id)).filter(Boolean)))];
  const { rows: docs } = docIds.length ? await db.query(`SELECT d.id, d.uploaded_by, u.name AS decided_by FROM hqse_documents d LEFT JOIN users u ON u.id = d.decided_by WHERE d.id = ANY($1::int[])`, [docIds]) : { rows: [] };
  const who = new Map(docs.map(d => [d.id, d]));
  const { rows: rem } = ids.length ? await db.query('SELECT supplier_id, MAX(sent_at) AS at FROM hqse_reminders WHERE supplier_id = ANY($1::int[]) AND ok GROUP BY supplier_id', [ids]) : { rows: [] };
  const sollecito = new Map(rem.map(r => [r.supplier_id, r.at]));
  const head = ['Ragione sociale', 'Stato fornitore', 'Codice', 'Responsabile', 'Codice fiscale', 'Partita IVA', 'Email', 'PEC', 'Telefono', 'Indirizzo', 'CAP', 'Città', 'Prov.', 'Attività', 'Checklist', 'Cantiere', 'Documento', 'Obbligatorio', 'Valido dal', 'Valido al', 'Note allegato', 'Caricato da', 'Approvato da', 'Stato documento', 'Ultimo sollecito'];
  const rows = [head];
  for (const s of list) {
    for (const c of st[s.id].checklists) {
      for (const d of c.docs) {
        const w = who.get(d.document_id) || {};
        rows.push([s.name, H.STATUS[s.status], s.vittoria_code, s.manager, s.tax_code, s.vat, s.email, s.pec, s.phone, s.address, s.zip, s.city, s.province, s.activity,
          `${c.code} ${c.name}`, c.commesse?.length ? c.commesse.join(', ') : 'Tutti', d.name, d.required ? 'Sì' : 'No', dmy(d.issued_on), dmy(d.until), d.note || '', w.uploaded_by || '', w.decided_by || '',
          H.DOC_STATES[d.state] || d.state, dmy(sollecito.get(s.id))]);
      }
    }
  }
  return buildXlsx([{ name: 'Documenti fornitori', cols: [34, 14, 9, 20, 18, 14, 28, 28, 16, 30, 7, 18, 6, 20, 30, 16, 44, 11, 11, 11, 24, 20, 20, 18, 14], rows }]);
}

// colore di una checklist: verde = completata, arancione = in corso, rosso = mancano, scaduti o respinti (vuota se non associata)
function checklistColor(c) {
  const req = c.docs.filter(d => d.required !== false && !H.isSkipped(d));
  if (!req.length) return 'g';
  if (req.some(d => ['scaduto', 'respinto', 'integrazione'].includes(d.state)) || req.every(d => d.state === 'da_caricare')) return 'r';
  return req.every(d => d.state === 'approvato') ? 'g' : 'o';
}

// Excel «stampa vista corrente»: tutti i fornitori della vista, una colonna per ogni checklist dell'azienda, nessuna esclusa
async function suppliersXlsx(db, f, today) {
  const list = await suppliers(db, f);
  const ids = list.map(s => s.id);
  const st = await S.computeStates(db, ids, today);
  const { rows: cls } = await db.query("SELECT id, code, name FROM hqse_checklists WHERE kind = 'fornitore' AND NOT archived ORDER BY sort, id");
  const { rows: sites } = ids.length ? await db.query(`SELECT l.supplier_id, k.code FROM hqse_site_links l JOIN cantieri k ON k.id = l.cantiere_id WHERE l.supplier_id = ANY($1::int[]) AND l.worker_id IS NULL ORDER BY k.code`, [ids]) : { rows: [] };
  const cant = new Map();
  for (const r of sites) cant.set(r.supplier_id, [...(cant.get(r.supplier_id) || []), r.code]);
  const rows = [['Codice', 'Denominazione', 'Partita IVA', 'Indirizzo', 'CAP', 'Città', 'Prov.', 'Email', 'PEC', 'Telefono', 'Attività', 'Responsabile', 'Stato', 'Livello', 'Cantieri', ...cls.map(c => `${c.code} ${c.name}`)]];
  for (const s of list) {
    const mine = new Map([...st[s.id].checklists].map(c => [c.id, c]));
    rows.push([s.vittoria_code, s.name, s.vat, s.address, s.zip, s.city, s.province, s.email, s.pec, s.phone, s.activity, s.manager, H.STATUS[s.status], H.LEVELS[s.level], (cant.get(s.id) || []).join(', '),
      ...cls.map(c => (mine.has(c.id) ? { v: ' ', s: checklistColor(mine.get(c.id)) } : null))]);
  }
  return buildXlsx([{ name: 'Fornitori', cols: [9, 34, 14, 30, 7, 18, 6, 28, 28, 16, 20, 20, 14, 16, 26, ...cls.map(() => 16)], rows }]);
}

module.exports = { parseFilters, dashboard, documentsXlsx, suppliersXlsx, checklistColor };
