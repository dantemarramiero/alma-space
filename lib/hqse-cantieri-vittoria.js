// HQSE · Cantieri e fornitori di Vittoria (sola lettura, ALM2-233).
// In Vittoria un fornitore sta su più cantieri e un cantiere ha più fornitori: il collegamento è la colonna «Cantiere»
// del file DocumentStatus, già caricata con «Documenti in Vittoria» (tabella hqse_vittoria_docs, colonna site).
//  - «Tutti» vuol dire tutti i cantieri: non è un cantiere vero, si dà a parte;
//  - il codice di Vittoria si abbina al cantiere di Alma a parità di codice (maiuscole e spazi non contano; «AL 1001» di Vittoria = «AL1001.0» di BOSS);
//  - non scrive niente e non tocca le associazioni di Alma (hqse_site_links) né le checklist.
const compact = s => String(s ?? '').toUpperCase().replace(/\s+/g, '');
// la commessa principale di BOSS ha il codice col «.0» in fondo (AL1001.0); Vittoria scrive solo «AL 1001». Le sotto-commesse (AL3014.01) sono uguali nei due.
const mainKey = code => { const k = compact(code); return k.endsWith('.0') ? k.slice(0, -2) : null; };
const TUTTI = 'TUTTI';

const addState = (acc, state) => { const k = state || 'Senza stato'; acc[k] = (acc[k] || 0) + 1; };

async function cantieriByCode(q) {
  const { rows } = await q.query('SELECT id, code, name, status FROM cantieri');
  const map = new Map();
  for (const r of rows) { const k = compact(r.code); if (k && !map.has(k)) map.set(k, r); }
  for (const r of rows) { const k = mainKey(r.code); if (k && !map.has(k)) map.set(k, r); } // «AL 1001» di Vittoria = «AL1001.0» di BOSS, se non c'è un «AL1001» vero
  return map;
}

// i cantieri di Vittoria di un fornitore: uno per riga, con i documenti per stato
async function forSupplier(db, supplierId) {
  const { rows } = await db.query('SELECT site, state, loaded_at FROM hqse_vittoria_docs WHERE supplier_id = $1', [supplierId]);
  if (!rows.length) return { totale: 0, caricato_il: null, tutti: null, cantieri: [], senza_cantiere: 0 };
  const map = await cantieriByCode(db);
  const bySite = new Map();
  let senza = 0;
  for (const r of rows) {
    const k = compact(r.site);
    if (!k) { senza++; continue; }
    if (!bySite.has(k)) bySite.set(k, { site: String(r.site).trim().replace(/\s+/g, ' '), docs: 0, stati: {} });
    const e = bySite.get(k);
    e.docs++; addState(e.stati, r.state);
  }
  const tutti = bySite.get(TUTTI) || null;
  bySite.delete(TUTTI);
  const cantieri = [...bySite.entries()].map(([k, e]) => {
    const c = map.get(k);
    return { ...e, cantiere_id: c?.id || null, cantiere: c?.name || null, stato: c?.status || null };
  }).sort((a, b) => a.site.localeCompare(b.site, 'it', { numeric: true }));
  return { totale: rows.length, caricato_il: rows[0].loaded_at, tutti, cantieri, senza_cantiere: senza };
}

// i fornitori di Vittoria su un cantiere di Alma: uno per riga; chi è su «Tutti» (e non ha righe sue qui) solo contato
async function forCantiere(db, cantiereId) {
  const { rows: [c] } = await db.query('SELECT id, code, name FROM cantieri WHERE id = $1', [cantiereId]);
  if (!c) return null;
  const keys = [compact(c.code), mainKey(c.code)].filter(Boolean);
  const { rows } = await db.query(`SELECT d.supplier_id, d.site, d.state, d.loaded_at, s.name FROM hqse_vittoria_docs d
       JOIN (SELECT h.id, cs.name FROM hqse_suppliers h JOIN crm_subjects cs ON cs.id = h.subject_id) s ON s.id = d.supplier_id
      WHERE upper(regexp_replace(d.site, '\\s', '', 'g')) = ANY($1::text[]) OR upper(regexp_replace(d.site, '\\s', '', 'g')) = 'TUTTI'`, [keys]);
  const own = new Map(), tutti = new Set();
  let loaded = null;
  for (const r of rows) {
    loaded = r.loaded_at;
    if (compact(r.site) === TUTTI) { tutti.add(r.supplier_id); continue; }
    if (!own.has(r.supplier_id)) own.set(r.supplier_id, { supplier_id: r.supplier_id, name: r.name, docs: 0, stati: {} });
    const e = own.get(r.supplier_id);
    e.docs++; addState(e.stati, r.state);
  }
  const fornitori = [...own.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));
  return { cantiere: { id: c.id, code: c.code, name: c.name }, caricato_il: loaded, fornitori, fornitori_su_tutti: [...tutti].filter(id => !own.has(id)).length };
}

// i codici di Vittoria con e senza cantiere in Alma: serve a capire se i codici coincidono
async function panoramica(db) {
  const { rows } = await db.query('SELECT site, supplier_id, loaded_at FROM hqse_vittoria_docs');
  if (!rows.length) return { caricato_il: null, codici: 0, abbinati: 0, senza_cantiere: [], senza_cantiere_n: 0, fornitori_su_tutti: 0 };
  const map = await cantieriByCode(db);
  const codes = new Map(), tutti = new Set();
  for (const r of rows) {
    const k = compact(r.site);
    if (!k) continue;
    if (k === TUTTI) { tutti.add(r.supplier_id); continue; }
    if (!codes.has(k)) codes.set(k, { code: String(r.site).trim().replace(/\s+/g, ' '), fornitori: new Set() });
    codes.get(k).fornitori.add(r.supplier_id);
  }
  const senza = [...codes.entries()].filter(([k]) => !map.has(k)).map(([, e]) => ({ code: e.code, fornitori: e.fornitori.size }))
    .sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));
  return { caricato_il: rows[0].loaded_at, codici: codes.size, abbinati: codes.size - senza.length, senza_cantiere: senza.slice(0, 100), senza_cantiere_n: senza.length, fornitori_su_tutti: tutti.size };
}

module.exports = { forSupplier, forCantiere, panoramica, compact };
