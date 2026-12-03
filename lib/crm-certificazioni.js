// ALM2-135 · Certificazioni nelle schede del CRM (canvas 1ZCkJY9ZN7iwL7uXvXubk8, approvato da Dante il 03/12/2026).
// Due fonti:
//   - la qualifica HQSE: documenti approvati delle certificazioni CL6 (lib/hqse-catalogo.js) → «verificata», sola lettura;
//   - aggiunte a mano da un collega (crm_certifications) → «dichiarata» senza PDF, «con documento» con il PDF.
// Una certificazione a mano dello stesso tipo di una HQSE valida non si mostra (vale quella verificata).
// Scaduta = valid_until passata; in scadenza = entro 30 giorni.

const SOON_DAYS = 30;
// stesse voci della qualifica HQSE (codici di hqse_doc_types), più F-Gas; «altra» ha il nome scritto a mano
const CATALOG = [
  ['iso9001', 'ISO 9001'], ['iso14001', 'ISO 14001'], ['iso45001', 'ISO 45001'], ['iso27001', 'ISO 27001'], ['iso37001', 'ISO 37001'],
  ['iso50001', 'ISO 50001'], ['iso30415', 'ISO 30415'], ['sa8000', 'SA8000'], ['pdr125', 'PdR 125'], ['mod231', 'Modello 231'],
  ['rating_legalita', 'Rating di legalità'], ['rating_sost', 'Rating di sostenibilità'], ['ghc', 'GHC'], ['fgas', 'F-Gas'],
];
const LABEL = Object.fromEntries(CATALOG);
const HQSE_CODES = CATALOG.map(([c]) => c).filter(c => c !== 'fgas');

const romeDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const iso = d => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function stateOf(c, today = romeDay()) {
  if (c.valid_until && c.valid_until < today) return 'scaduta';
  if (c.source === 'hqse') return 'verificata';
  return c.has_file ? 'con_documento' : 'dichiarata';
}

// certificazioni di più schede: Map subjectId → [{ ...}] già ordinate (valide prima, poi per nome)
async function certsOf(db, subjectIds, { today = romeDay() } = {}) {
  const ids = [...new Set(subjectIds.map(Number).filter(Boolean))];
  const out = new Map(ids.map(id => [id, []]));
  if (!ids.length) return out;
  const [{ rows: hq }, { rows: man }] = await Promise.all([
    db.query(`SELECT d.id, s.subject_id, t.code, t.name, COALESCE(d.extended_to, d.valid_to) AS valid_until, d.file_id, d.decided_at
                FROM hqse_documents d JOIN hqse_suppliers s ON s.id = d.supplier_id JOIN hqse_doc_types t ON t.id = d.doc_type_id
               WHERE d.status = 'approvato' AND d.worker_id IS NULL AND d.vehicle_id IS NULL AND t.code = ANY($2::text[]) AND s.subject_id = ANY($1::int[])`, [ids, HQSE_CODES]),
    db.query(`SELECT c.id, c.subject_id, c.code, c.name, c.issuer, c.number, c.valid_until, c.file_name, c.file_size, c.created_by, c.created_at, u.name AS created_by_name
                FROM crm_certifications c LEFT JOIN users u ON u.id = c.created_by WHERE c.subject_id = ANY($1::int[])`, [ids]),
  ]);
  for (const r of hq) {
    const c = { id: `h${r.id}`, ref_id: r.id, source: 'hqse', subject_id: r.subject_id, code: r.code, label: LABEL[r.code] || r.name.replace(/^Certificazione /, ''),
      issuer: '', number: '', valid_until: iso(r.valid_until), has_file: Boolean(r.file_id), decided_at: r.decided_at };
    out.get(r.subject_id).push(c);
  }
  for (const r of man) {
    const list = out.get(r.subject_id);
    const c = { id: `m${r.id}`, ref_id: r.id, source: 'manuale', subject_id: r.subject_id, code: r.code, label: r.code === 'altra' ? r.name : (LABEL[r.code] || r.name),
      issuer: r.issuer, number: r.number, valid_until: iso(r.valid_until), has_file: Boolean(r.file_size), file_name: r.file_name,
      created_by: r.created_by, created_by_name: r.created_by_name || '', created_at: r.created_at };
    list.push(c);
  }
  for (const [id, list] of out) {
    for (const c of list) {
      c.state = stateOf(c, today);
      c.soon = c.state !== 'scaduta' && Boolean(c.valid_until) && c.valid_until <= addDays(today, SOON_DAYS);
    }
    // la stessa certificazione verificata in HQSE e valida nasconde quella scritta a mano
    const verified = new Set(list.filter(c => c.source === 'hqse' && c.state !== 'scaduta').map(c => c.code));
    const shown = list.filter(c => !(c.source === 'manuale' && c.code !== 'altra' && verified.has(c.code)))
      // più HQSE dello stesso tipo (rinnovi): resta la più recente
      .filter((c, i, all) => c.source !== 'hqse' || !all.some(o => o !== c && o.source === 'hqse' && o.code === c.code && String(o.valid_until || '') > String(c.valid_until || '')));
    shown.sort((a, b) => (a.state === 'scaduta') - (b.state === 'scaduta') || (a.source === 'hqse' ? 0 : 1) - (b.source === 'hqse' ? 0 : 1) || a.label.localeCompare(b.label, 'it'));
    out.set(id, shown);
  }
  return out;
}

// riassunto per gli elenchi: [{ code, label, state, soon }]
const brief = list => list.map(({ code, label, state, soon, source }) => ({ code, label, state, soon, source }));

// filtro degli elenchi: tutte le certificazioni chieste, valide oggi (o anche scadute se valid=false)
function matches(list, codes, { valid = true } = {}) {
  return codes.every(code => list.some(c => c.code === code && (!valid || c.state !== 'scaduta')));
}

// scadenze fra oggi e 30 giorni, non ancora avvisate: [{ source, ref_id, valid_until, subject_id, label }]
async function dueSoon(db, { today = romeDay() } = {}) {
  const until = addDays(today, SOON_DAYS);
  const { rows } = await db.query(
    `SELECT 'manuale' AS source, c.id AS ref_id, c.valid_until, c.subject_id, c.code, c.name FROM crm_certifications c
      WHERE c.valid_until BETWEEN $1 AND $2
     UNION ALL
     SELECT 'hqse', d.id, COALESCE(d.extended_to, d.valid_to), s.subject_id, t.code, t.name
       FROM hqse_documents d JOIN hqse_suppliers s ON s.id = d.supplier_id JOIN hqse_doc_types t ON t.id = d.doc_type_id
      WHERE d.status = 'approvato' AND d.worker_id IS NULL AND d.vehicle_id IS NULL AND t.code = ANY($3::text[])
        AND COALESCE(d.extended_to, d.valid_to) BETWEEN $1 AND $2`, [today, until, HQSE_CODES]);
  const { rows: sent } = rows.length ? await db.query('SELECT source, ref_id, valid_until FROM crm_certification_alerts') : { rows: [] };
  const done = new Set(sent.map(s => `${s.source}:${s.ref_id}:${iso(s.valid_until)}`));
  return rows.map(r => ({ ...r, valid_until: iso(r.valid_until), label: r.code === 'altra' ? r.name : (LABEL[r.code] || r.name) }))
    .filter(r => !done.has(`${r.source}:${r.ref_id}:${r.valid_until}`));
}

module.exports = { CATALOG, LABEL, HQSE_CODES, SOON_DAYS, certsOf, brief, matches, dueSoon, stateOf, romeDay, addDays };
