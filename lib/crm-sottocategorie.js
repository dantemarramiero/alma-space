// ALM2-134 · Sottocategorie dei fornitori allineate a Target (tavola F1 del canvas U6MsMxiifbj2WDANpMCdXY, approvato da
// Dante il 03/12/2026). L'elenco sta in crm_supplier_subcats (all'inizio quello di prima, da lib/crm.js); si allunga a mano o
// con l'export Excel/CSV di Target. `state` tiene in memoria la mappa per la validazione e per meta del CRM.
const { SUPPLIER_CATEGORIES, SUPPLIER_SUBCATEGORIES } = require('./crm');

const state = { map: { ...SUPPLIER_SUBCATEGORIES }, names: [...new Set(Object.values(SUPPLIER_SUBCATEGORIES).flat())], loaded: false };

async function refresh(db) {
  const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM crm_supplier_subcats');
  if (!n) {
    let sort = 0;
    for (const [cat, list] of Object.entries(SUPPLIER_SUBCATEGORIES)) for (const name of list) {
      await db.query('INSERT INTO crm_supplier_subcats (category, name, sort) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [cat, name, ++sort]);
    }
  }
  const { rows } = await db.query('SELECT category, name FROM crm_supplier_subcats WHERE active ORDER BY category, sort, lower(name)');
  const map = Object.fromEntries(Object.keys(SUPPLIER_CATEGORIES).map(k => [k, []]));
  for (const r of rows) (map[r.category] ||= []).push(r.name);
  state.map = map;
  state.names = [...new Set(rows.map(r => r.name))];
  state.loaded = true;
  return state;
}

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// righe dell'Excel/CSV di Target → [{ code, name, category }]. Intestazione riconosciuta da «codice», «descrizione» e
// (facoltativa) «categoria»; senza intestazione: colonna A codice, B nome.
function parseTarget(rows, { category } = {}) {
  const clean = (rows || []).map(r => (r || []).map(c => String(c ?? '').trim())).filter(r => r.some(Boolean));
  if (!clean.length) return [];
  const head = clean[0].map(norm);
  const find = (...keys) => head.findIndex(h => keys.some(k => h.includes(k)));
  let iCode = find('codice', 'cod', 'code');
  let iName = find('descrizione', 'descr', 'nome', 'categoria merceologica');
  let iCat = head.findIndex((h, i) => i !== iName && /^(macro )?categoria$|gruppo|famiglia/.test(h));
  const hasHead = iCode >= 0 || iName >= 0;
  if (!hasHead) { iCode = 0; iName = 1; iCat = -1; }
  if (iName < 0) iName = iCode === 0 ? 1 : 0;
  const cats = Object.entries(SUPPLIER_CATEGORIES).map(([k, label]) => [k, norm(label)]);
  const catOf = v => {
    const t = norm(v);
    if (!t) return null;
    const hit = cats.find(([k, l]) => t === l || t.includes(l) || l.includes(t) || t === k);
    return hit ? hit[0] : null;
  };
  const out = [];
  for (const r of clean.slice(hasHead ? 1 : 0)) {
    const name = (r[iName] || '').replace(/\s+/g, ' ').slice(0, 120);
    if (!name) continue;
    const cat = (iCat >= 0 ? catOf(r[iCat]) : null) || category || null;
    out.push({ code: iCode >= 0 ? (r[iCode] || '').slice(0, 40) : '', name, category: cat, raw_category: iCat >= 0 ? r[iCat] || '' : '' });
  }
  return out;
}

// confronto con quello che c'è: nuove, rinominate (stesso codice), sparite da Target (avevano un codice), uguali
function diffTarget(current, incoming) {
  const byCode = new Map(current.filter(c => c.target_code).map(c => [`${c.category}:${c.target_code}`, c]));
  const byName = new Map(current.map(c => [`${c.category}:${norm(c.name)}`, c]));
  const seen = new Set();
  const out = { nuove: [], rinominate: [], codice: [], uguali: 0, senza_categoria: [], sparite: [] };
  for (const x of incoming) {
    if (!x.category) { out.senza_categoria.push(x); continue; }
    const c = (x.code && byCode.get(`${x.category}:${x.code}`)) || byName.get(`${x.category}:${norm(x.name)}`);
    if (!c) { out.nuove.push(x); continue; }
    seen.add(c.id);
    if (norm(c.name) !== norm(x.name)) out.rinominate.push({ id: c.id, from: c.name, to: x.name, code: x.code, category: x.category });
    else if (x.code && c.target_code !== x.code) out.codice.push({ id: c.id, name: c.name, code: x.code });
    else out.uguali++;
  }
  const cats = new Set(incoming.map(x => x.category).filter(Boolean));
  out.sparite = current.filter(c => c.target_code && cats.has(c.category) && !seen.has(c.id)).map(c => ({ id: c.id, name: c.name, category: c.category }));
  return out;
}

module.exports = { state, refresh, parseTarget, diffTarget, norm };
