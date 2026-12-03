// ALM2-134 · Categorie merceologiche dei fornitori, allineate a Target (tavola F1 del canvas U6MsMxiifbj2WDANpMCdXY).
//   GET   /api/crm/sottocategorie                       { categories: [{ key, label, subs: [{ id, name, code, gone, active, suppliers }] }], can_edit }
//   POST  /api/crm/sottocategorie                       { category, name, code }                 (direzione del CRM)
//   PATCH /api/crm/sottocategorie/:id                   { name?, code?, active? } — il nome nuovo passa anche ai fornitori
//   POST  /api/crm/sottocategorie/target?category=&apply=1   corpo = Excel (.xlsx) o CSV di Target → anteprima o applica
const express = require('express');
const { HttpError, v } = require('../lib/http');
const { readXlsx } = require('../lib/xlsx');
const { parseDelimited } = require('../lib/crm-radar');
const { SUPPLIER_CATEGORIES } = require('../lib/crm');
const S = require('../lib/crm-sottocategorie');

function registerCrmSottocategorie(app, { db }) {
  S.refresh(db).catch(err => console.warn('[sottocategorie]', err.message));
  const admin = req => { if (!req.crm?.admin) throw new HttpError(403, 'Le categorie merceologiche le cambia la direzione del CRM'); };
  const current = async () => (await db.query('SELECT * FROM crm_supplier_subcats ORDER BY category, sort, lower(name)')).rows;

  app.get('/api/crm/sottocategorie', async (req, res) => {
    const rows = await current();
    const { rows: used } = await db.query(`SELECT c.cat, x.sub, count(*)::int AS n FROM crm_subjects s, unnest(s.supplier_categories) AS c(cat), unnest(s.supplier_subcategories) AS x(sub)
      WHERE s.merged_into IS NULL GROUP BY c.cat, x.sub`);
    const count = new Map(used.map(u => [`${u.cat}:${u.sub}`, u.n]));
    res.json({
      can_edit: Boolean(req.crm?.admin),
      categories: Object.entries(SUPPLIER_CATEGORIES).map(([key, label]) => ({ key, label,
        subs: rows.filter(r => r.category === key).map(r => ({ id: r.id, name: r.name, code: r.target_code, gone: r.target_gone, active: r.active, suppliers: count.get(`${key}:${r.name}`) || 0 })) })),
    });
  });

  app.post('/api/crm/sottocategorie', async (req, res) => {
    admin(req);
    const category = v.oneOf(req.body?.category, 'categoria', Object.keys(SUPPLIER_CATEGORIES));
    const name = v.text(req.body?.name, 'nome', { max: 120, required: true });
    const code = v.text(req.body?.code, 'codice Target', { max: 40 }) || '';
    const { rows: [{ n }] } = await db.query('SELECT COALESCE(max(sort), 0)::int AS n FROM crm_supplier_subcats WHERE category = $1', [category]);
    try {
      await db.query('INSERT INTO crm_supplier_subcats (category, name, target_code, sort) VALUES ($1, $2, $3, $4)', [category, name, code, n + 1]);
    } catch (err) { if (err.code === '23505') throw new HttpError(409, 'C\'è già una sottocategoria con questo nome'); throw err; }
    await S.refresh(db);
    res.status(201).json({ ok: true });
  });

  async function rename(id, from, to) {
    await db.query('UPDATE crm_supplier_subcats SET name = $2 WHERE id = $1', [id, to]);
    await db.query('UPDATE crm_subjects SET supplier_subcategories = array_replace(supplier_subcategories, $1, $2) WHERE $1 = ANY(supplier_subcategories)', [from, to]);
  }
  app.patch('/api/crm/sottocategorie/:id', async (req, res) => {
    admin(req);
    const { rows: [c] } = await db.query('SELECT * FROM crm_supplier_subcats WHERE id = $1', [v.int(req.params.id, 'id', { min: 1 })]);
    if (!c) throw new HttpError(404, 'Sottocategoria non trovata');
    const b = req.body || {};
    try {
      if (b.name !== undefined) { const to = v.text(b.name, 'nome', { max: 120, required: true }); if (to !== c.name) await rename(c.id, c.name, to); }
    } catch (err) { if (err.code === '23505') throw new HttpError(409, 'C\'è già una sottocategoria con questo nome'); throw err; }
    if (b.code !== undefined) await db.query('UPDATE crm_supplier_subcats SET target_code = $2 WHERE id = $1', [c.id, v.text(b.code, 'codice Target', { max: 40 }) || '']);
    if (b.active !== undefined) await db.query('UPDATE crm_supplier_subcats SET active = $2 WHERE id = $1', [c.id, b.active === true]);
    await S.refresh(db);
    res.json({ ok: true });
  });

  app.post('/api/crm/sottocategorie/target', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    admin(req);
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Carica l\'export delle categorie merceologiche di Target (Excel o CSV)');
    let rows;
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      try { rows = Object.values(readXlsx(buf))[0] || []; } catch { throw new HttpError(400, 'Il file non è un Excel (.xlsx) valido'); }
    } else {
      let text = buf.toString('utf8');
      if (text.includes('�')) text = buf.toString('latin1');
      rows = parseDelimited(text.replace(/^﻿/, ''));
    }
    const category = req.query.category ? v.oneOf(String(req.query.category), 'categoria', Object.keys(SUPPLIER_CATEGORIES)) : null;
    const incoming = S.parseTarget(rows, { category });
    if (!incoming.length) throw new HttpError(400, 'Nel file non ho trovato righe con codice e descrizione');
    const diff = S.diffTarget(await current(), incoming);
    if (req.query.apply !== '1') return res.json({ preview: true, righe: incoming.length, ...diff });
    for (const x of diff.nuove) {
      const { rows: [{ n }] } = await db.query('SELECT COALESCE(max(sort), 0)::int AS n FROM crm_supplier_subcats WHERE category = $1', [x.category]);
      await db.query('INSERT INTO crm_supplier_subcats (category, name, target_code, sort) VALUES ($1, $2, $3, $4) ON CONFLICT (category, name) DO UPDATE SET target_code = EXCLUDED.target_code, target_gone = false, active = true',
        [x.category, x.name, x.code, n + 1]);
    }
    for (const x of diff.rinominate) { await rename(x.id, x.from, x.to); await db.query('UPDATE crm_supplier_subcats SET target_code = $2, target_gone = false WHERE id = $1', [x.id, x.code]); }
    for (const x of diff.codice) await db.query('UPDATE crm_supplier_subcats SET target_code = $2, target_gone = false WHERE id = $1', [x.id, x.code]);
    // quelle che non ci sono più restano (i fornitori le usano), segnate «non più in Target»
    for (const x of diff.sparite) await db.query('UPDATE crm_supplier_subcats SET target_gone = true WHERE id = $1', [x.id]);
    await S.refresh(db);
    res.json({ applied: true, righe: incoming.length, nuove: diff.nuove.length, rinominate: diff.rinominate.length, sparite: diff.sparite.length, senza_categoria: diff.senza_categoria.length });
  });
}

module.exports = { registerCrmSottocategorie };
