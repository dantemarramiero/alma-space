// HQSE · Cantieri e fornitori di Vittoria (sola lettura, ALM2-233).
// In Vittoria un fornitore sta su più cantieri e un cantiere ha più fornitori: il collegamento è la colonna «Cantiere»
// del file DocumentStatus, già caricata con «Documenti in Vittoria» (tabella hqse_vittoria_docs, colonna site).
//  - «Tutti» vuol dire tutti i cantieri: non è un cantiere vero, si dà a parte;
//  - il codice di Vittoria si abbina al cantiere di Alma a parità di codice (maiuscole e spazi non contano; «AL 1001» di Vittoria = «AL1001.0» di BOSS);
//  - la lettura non scrive niente e non tocca le associazioni di Alma (hqse_site_links) né le checklist; solo «Associa da Vittoria» (in fondo) scrive.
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

// «Associa da Vittoria»: copia una volta i collegamenti del file di Vittoria nelle associazioni vere di Alma (hqse_site_links), così
// «Chi può entrare in cantiere oggi» ha i fornitori da controllare. Regole, perché è una scrittura:
//  - solo cantieri APERTI di Alma con lo stesso codice (stessa regola dell'abbinamento sopra) e fornitori non terminati;
//  - «Tutti» NON si associa: vorrebbe dire ogni fornitore su ogni cantiere;
//  - non cambia né toglie le associazioni che ci sono già (né quelle dei dipendenti); non crea duplicati: si può rifare;
//  - NON assegna checklist e NON manda email ai fornitori (l'associazione a mano lo fa; qui sarebbero centinaia di email insieme);
//  - un solo evento per fornitore nello storico («Associato a N cantieri dal file di Vittoria»).
async function daAssociare(db) {
  const { rows } = await db.query(`SELECT DISTINCT d.site, d.supplier_id, q.status, d.loaded_at FROM hqse_vittoria_docs d JOIN hqse_suppliers q ON q.id = d.supplier_id`);
  const map = await cantieriByCode(db);
  const { rows: links } = await db.query('SELECT cantiere_id, supplier_id FROM hqse_site_links WHERE worker_id IS NULL');
  const have = new Set(links.map(l => `${l.cantiere_id}:${l.supplier_id}`));
  const nuove = new Map();
  const out = { caricato_il: rows[0]?.loaded_at || null, nuove: [], gia_associate: 0, su_cantieri_chiusi: 0, fornitori_terminati: 0, su_tutti: 0, senza_cantiere: 0 };
  const seen = new Set();
  for (const r of rows) {
    const k = compact(r.site);
    if (!k) continue;
    if (k === TUTTI) { seen.add(r.supplier_id); continue; }
    const c = map.get(k);
    if (!c) { out.senza_cantiere++; continue; }
    if (r.status === 'terminato') { out.fornitori_terminati++; continue; }
    if (c.status !== 'aperto') { out.su_cantieri_chiusi++; continue; }
    const key = `${c.id}:${r.supplier_id}`;
    if (have.has(key)) { out.gia_associate++; continue; }
    nuove.set(key, { cantiere_id: c.id, code: c.code, supplier_id: r.supplier_id });
  }
  out.su_tutti = seen.size;
  out.nuove = [...nuove.values()];
  return out;
}

async function associaDaVittoria(db, { apply = false, userId = null } = {}) {
  const x = await daAssociare(db);
  const perCantiere = new Map();
  for (const n of x.nuove) perCantiere.set(n.code, (perCantiere.get(n.code) || 0) + 1);
  const res = {
    applicato: false, caricato_il: x.caricato_il,
    nuove: x.nuove.length, cantieri: perCantiere.size, fornitori: new Set(x.nuove.map(n => n.supplier_id)).size,
    gia_associate: x.gia_associate, su_cantieri_chiusi: x.su_cantieri_chiusi, fornitori_terminati: x.fornitori_terminati,
    su_tutti: x.su_tutti, senza_cantiere: x.senza_cantiere,
    esempi: [...perCantiere.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([code, n]) => ({ code, nuove: n })),
  };
  if (!apply || !x.nuove.length) return res;
  const perFornitore = new Map();
  for (const n of x.nuove) perFornitore.set(n.supplier_id, (perFornitore.get(n.supplier_id) || 0) + 1);
  await db.tx(async q => {
    await q.query(`INSERT INTO hqse_site_links (cantiere_id, supplier_id, created_by)
       SELECT t.c, t.s, $3::int FROM unnest($1::int[], $2::int[]) AS t(c, s)
       ON CONFLICT (cantiere_id, supplier_id, COALESCE(worker_id, 0)) DO NOTHING`,
    [x.nuove.map(n => n.cantiere_id), x.nuove.map(n => n.supplier_id), userId]);
    await q.query(`INSERT INTO hqse_events (supplier_id, text, actor_id)
       SELECT t.s, t.x, $3::int FROM unnest($1::int[], $2::text[]) AS t(s, x)`,
    [[...perFornitore.keys()], [...perFornitore.values()].map(n => `Associato a ${n} ${n === 1 ? 'cantiere aperto' : 'cantieri aperti'} dal file di Vittoria`), userId]);
  });
  return { ...res, applicato: true };
}

module.exports = { forSupplier, forCantiere, panoramica, associaDaVittoria, compact };
