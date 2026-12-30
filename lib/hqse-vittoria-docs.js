// HQSE · Documenti dei fornitori in Vittoria (sola lettura).
// Legge il foglio «Documenti Fornitori» del file DocumentStatus (CSV, oppure il file Excel così com'è) e lo tiene accanto a ogni fornitore.
//  - l'abbinamento è per P.IVA (poi per nome uguale se manca) con i fornitori che ci sono già in HQSE: non ne crea;
//  - ogni caricamento sostituisce il precedente (è uno scatto), l'anteprima non scrive niente;
//  - non tocca le checklist, i documenti e i conteggi di Alma.
const H = require('./hqse');

const norm = s => String(s ?? '').trim();
const plain = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const firmName = s => plain(s).replace(/\b(s r l s?|s p a|s n c|s a s|soc coop|unipersonale|ditta|impresa)\b/g, '').replace(/\s+/g, ' ').trim();
const key = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const HEAD = {
  ragione_sociale: 'name', partita_iva: 'vat', codice_fiscale: 'tax_code', cantiere: 'site', nome_documento: 'doc', stato_documento: 'state',
  valido_dal: 'valid_from', data_scadenza: 'valid_to', stato_checklist: 'checklist_state', data_creazione: 'created_on',
};

// CSV con ; o , e virgolette; prima riga = intestazioni
function parseRows(text) {
  const src = String(text || '').replace(/^﻿/, '');
  if (!src.trim()) return [];
  const first = src.slice(0, src.indexOf('\n') > -1 ? src.indexOf('\n') : src.length);
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') { q = true; if (cell === '=') cell = ''; }
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map(c => HEAD[key(c)] || null);
  for (const need of ['name', 'doc', 'state']) {
    if (!head.includes(need)) throw Object.assign(new Error('Questo non è il file dei documenti dei fornitori: mancano le colonne «Ragione Sociale», «Nome Documento» e «Stato Documento»'), { status: 400 });
  }
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((k, i) => [k, norm(r[i])]).filter(([k]) => k)));
}

const day = s => {
  const t = norm(s);
  const a = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (a) return `${a[3]}-${a[2].padStart(2, '0')}-${a[1].padStart(2, '0')}`;
  const b = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return b ? `${b[1]}-${b[2]}-${b[3]}` : null;
};
const vatOf = s => { const v = norm(s).replace(/^IT/i, '').replace(/\D/g, ''); return v.length >= 9 && v.length < 11 ? v.padStart(11, '0') : v.length === 11 ? v : ''; };
const STATES = ['Da inserire', 'Approvato', 'Scaduto', 'Rifiutato', 'In scadenza', 'In attesa di convalida'];

async function suppliersIndex(q) {
  const { rows } = await q.query(`SELECT h.id, c.name, regexp_replace(COALESCE(c.vat, ''), '\\D', '', 'g') AS vat FROM hqse_suppliers h JOIN crm_subjects c ON c.id = h.subject_id`);
  const byVat = new Map(), byName = new Map();
  for (const r of rows) {
    if (r.vat.length === 11 && !byVat.has(r.vat)) byVat.set(r.vat, r.id);
    const n = firmName(r.name);
    if (n) byName.set(n, byName.has(n) ? null : r.id); // due con lo stesso nome: non si sa quale
  }
  return { byVat, byName };
}

// apply = false: prova, non scrive niente
async function run(db, text, { apply = false, userId = null } = {}) {
  const rows = parseRows(text);
  if (!rows.length) throw Object.assign(new Error('Il file è vuoto'), { status: 400 });
  await H.ready(db);
  const idx = await suppliersIndex(db);
  const out = { righe: rows.length, fornitori_trovati: 0, righe_abbinate: 0, senza_fornitore: [], stati: {}, senza_nome_documento: 0 };
  const matched = new Set(), unmatched = new Map(), keep = [];
  for (const r of rows) {
    if (!norm(r.doc)) { out.senza_nome_documento++; continue; }
    const vat = vatOf(r.vat);
    const sid = (vat && idx.byVat.get(vat)) || (!vat ? idx.byName.get(firmName(r.name)) : null) || null;
    if (!sid) { const k = vat || firmName(r.name); if (!unmatched.has(k)) unmatched.set(k, norm(r.name)); continue; }
    matched.add(sid);
    keep.push([sid, norm(r.doc).slice(0, 300), norm(r.state).slice(0, 60), day(r.valid_from), day(r.valid_to), norm(r.site).slice(0, 80), norm(r.checklist_state).slice(0, 60), day(r.created_on)]);
    const st = norm(r.state) || 'Senza stato';
    out.stati[st] = (out.stati[st] || 0) + 1;
  }
  out.righe_abbinate = keep.length;
  out.fornitori_trovati = matched.size;
  out.senza_fornitore_n = unmatched.size;
  out.senza_fornitore = [...unmatched.values()].slice(0, 60);
  if (apply) {
    await db.tx(async q => {
      await q.query('DELETE FROM hqse_vittoria_docs');
      for (let i = 0; i < keep.length; i += 500) {
        const part = keep.slice(i, i + 500);
        const vals = [], params = [];
        part.forEach((k, j) => { vals.push(`($${j * 9 + 1}, $${j * 9 + 2}, $${j * 9 + 3}, $${j * 9 + 4}, $${j * 9 + 5}, $${j * 9 + 6}, $${j * 9 + 7}, $${j * 9 + 8}, $${j * 9 + 9})`); params.push(...k, userId); });
        await q.query(`INSERT INTO hqse_vittoria_docs (supplier_id, doc_name, state, valid_from, valid_to, site, checklist_state, created_on, loaded_by) VALUES ${vals.join(', ')}`, params);
      }
    });
  }
  return { applicato: apply, ...out };
}

// i documenti di Vittoria di un fornitore, con i conteggi per stato
async function forSupplier(db, supplierId) {
  const { rows } = await db.query(`SELECT doc_name, state, valid_from, valid_to, site, checklist_state, loaded_at FROM hqse_vittoria_docs WHERE supplier_id = $1
     ORDER BY CASE state WHEN 'Rifiutato' THEN 0 WHEN 'Scaduto' THEN 1 WHEN 'In scadenza' THEN 2 WHEN 'In attesa di convalida' THEN 3 WHEN 'Da inserire' THEN 4 ELSE 5 END, lower(doc_name), site`, [supplierId]);
  const stati = {};
  for (const r of rows) stati[r.state || 'Senza stato'] = (stati[r.state || 'Senza stato'] || 0) + 1;
  return { totale: rows.length, caricato_il: rows[0]?.loaded_at || null, stati, righe: rows };
}

// Il file Excel «DocumentStatus» così com'è (foglio «Documenti Fornitori»): si riporta in CSV con le date come GG/MM/AAAA
// (in Excel sono numeri) e poi si legge come il CSV. Così non serve salvarlo a mano come CSV.
const DATE_HEADS = new Set(['valido_dal', 'data_scadenza', 'data_creazione']);
const serialToDmy = n => {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};
function xlsxToCsv(buf) {
  const bad = msg => Object.assign(new Error(msg), { status: 400 });
  let sheets;
  try { sheets = require('./xlsx').readXlsx(buf, { only: ['Documenti Fornitori'] }); } catch (e) { throw bad(e.message || 'Il file Excel non si legge'); }
  const rows = (sheets['Documenti Fornitori'] || []).filter(r => r && r.some(c => c !== null && c !== ''));
  if (!rows.length) throw bad('Nel file Excel non c\'è il foglio «Documenti Fornitori»: apri DocumentStatus e scegli quello');
  const head = rows[0].map(c => key(c));
  const q = t => (/[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
  const cell = (v, i) => (v === null || v === undefined ? '' : typeof v === 'number' && DATE_HEADS.has(head[i]) ? serialToDmy(v) : String(v));
  return rows.map(r => head.map((_h, i) => q(cell(r[i], i))).join(';')).join('\r\n');
}

module.exports = { parseRows, run, forSupplier, xlsxToCsv, STATES };
