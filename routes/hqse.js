// HQSE · Qualifica fornitori (ALM2-98, fase 1 ALM2-100; canvas approvato da Dante il 26/11/2026, tavole 6 e 9).
// - «Checklist e regole»: checklist (azienda, dipendenti, mezzi, per commessa) e tipi di documento con validità,
//   reminder, proroga, «blocca il cantiere», istruzioni per il fornitore e controlli dell'AI. Catalogo iniziale da Vittoria.
// - «Fornitori»: le aziende del CRM centrale messe in qualifica; scheda con livello, checklist, dipendenti, cantieri, storico.
// Le altre fasi (portale, verifica con AI, reminder, cantieri, import) usano le stesse tabelle.
const { HttpError, v } = require('../lib/http');
const H = require('../lib/hqse');
const S = require('../lib/hqse-stato');
const P = require('../lib/hqse-portale');
const C = require('../lib/hqse-carica');
const A = require('../lib/hqse-anagrafica');
const DB = require('../lib/hqse-dashboard');
const VD = require('../lib/hqse-vittoria-docs');
const VC = require('../lib/hqse-cantieri-vittoria');

const BASE = '/api/hqse';
const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

function registerHqse(app, { db, config, hqsePortale, isAdmin }) {

  app.use(BASE, (req, _res, next) => next(req.user && H.canSee(req.user.email, isAdmin(req)) ? undefined : new HttpError(403, 'HQSE non è ancora aperto a te')));
  app.use(BASE, (_req, _res, next) => H.ready(db).then(() => next(), next));

  const event = (supplierId, text, actorId) => db.query('INSERT INTO hqse_events (supplier_id, text, actor_id) VALUES ($1, $2, $3)', [supplierId, text, actorId || null]);
  const typeOut = t => ({ ...t, validity: H.validityLabel(t.validity_rule, t.validity_months) });

  const states = ids => S.computeStates(db, ids, todayRome(), { notes: true });

  async function supplierOr404(id) {
    const { rows: [s] } = await db.query(`SELECT q.*, c.name, c.vat, c.city, c.province, c.roles, c.tax_code, c.address, c.zip, c.phone, c.email, c.pec, c.website FROM hqse_suppliers q JOIN crm_subjects c ON c.id = q.subject_id WHERE q.id = $1`, [id]);
    if (!s) throw new HttpError(404, 'Fornitore non trovato');
    return s;
  }
  const assign = (supplierId, checklistIds, origin, userId) => S.assign(db, { supplierId, checklistIds, origin, userId });

  // ── configurazione: checklist, tipi di documento, regole ──────────────────────────────────────
  app.get(`${BASE}/config`, async (_req, res) => {
    const { rows: checklists } = await db.query(`SELECT c.id, c.code, c.name, c.kind, c.commesse, c.optional, c.description,
        (SELECT COUNT(*)::int FROM hqse_checklist_docs d WHERE d.checklist_id = c.id) AS docs,
        (SELECT COUNT(DISTINCT a.supplier_id)::int FROM hqse_assignments a WHERE a.checklist_id = c.id) AS suppliers
       FROM hqse_checklists c WHERE NOT c.archived ORDER BY c.sort, c.id`);
    const { rows: tipi } = await db.query(`SELECT a.tipo, array_agg(c.code ORDER BY c.sort) AS codes FROM hqse_appalto_checklists a JOIN hqse_checklists c ON c.id = a.checklist_id GROUP BY a.tipo`);
    const byTipo = Object.fromEntries(tipi.map(t => [t.tipo, t.codes]));
    res.json({
      checklists,
      tipi_appalto: H.catalogo.TIPI_APPALTO.map(t => ({ key: t.key, label: t.label, hint: t.hint, checklists: byTipo[t.key] || [] })),
      rules: H.RULES, status: H.STATUS, levels: H.LEVELS, risks: H.RISKS, doc_states: H.DOC_STATES,
      domande_risorsa: H.catalogo.DOMANDE_RISORSA.length,
    });
  });

  app.get(`${BASE}/checklists/:id`, async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [cl] } = await db.query('SELECT * FROM hqse_checklists WHERE id = $1 AND NOT archived', [id]);
    if (!cl) throw new HttpError(404, 'Checklist non trovata');
    const { rows: docs } = await db.query(`SELECT t.*, d.required FROM hqse_checklist_docs d JOIN hqse_doc_types t ON t.id = d.doc_type_id
       WHERE d.checklist_id = $1 AND NOT t.archived ORDER BY d.sort, t.name`, [id]);
    const { rows: tipi } = await db.query('SELECT tipo FROM hqse_appalto_checklists WHERE checklist_id = $1', [id]);
    res.json({ ...cl, tipi: tipi.map(t => t.tipo), docs: docs.map(typeOut) });
  });

  app.post(`${BASE}/checklists`, async (req, res) => {
    const name = v.text(req.body.name, 'nome', { required: true, max: 120 });
    const kind = v.oneOf(req.body.kind ?? 'fornitore', 'tipo', ['fornitore', 'risorsa', 'mezzo']);
    const commesse = (Array.isArray(req.body.commesse) ? req.body.commesse : []).map(x => String(x).trim().toUpperCase()).filter(Boolean).slice(0, 50);
    const { rows: [{ n }] } = await db.query('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM hqse_checklists');
    const code = `C${Date.now().toString(36).toUpperCase()}`;
    const { rows: [cl] } = await db.query('INSERT INTO hqse_checklists (code, name, kind, commesse, sort) VALUES ($1, $2, $3, $4, $5) RETURNING *', [code, name, kind, commesse, n]);
    res.status(201).json(cl);
  });

  app.post(`${BASE}/checklists/:id/docs`, async (req, res) => {
    const id = Number(req.params.id);
    let typeId = Number(req.body.doc_type_id) || null;
    if (!typeId) { // documento nuovo: nasce col nome e le regole di base
      const { rows: [cl] } = await db.query('SELECT kind FROM hqse_checklists WHERE id = $1', [id]);
      if (!cl) throw new HttpError(404, 'Checklist non trovata');
      const f = H.docTypeFields({ name: req.body.name ?? '', ...req.body });
      const { rows: [t] } = await db.query(`INSERT INTO hqse_doc_types (code, name, scope, instructions, validity_rule, validity_months, updated_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [`d_${Date.now().toString(36)}`, f.name, cl.kind, f.instructions || '', f.validity_rule || 'documento', f.validity_months ?? null, req.user.id]);
      typeId = t.id;
    }
    const { rows: [{ n }] } = await db.query('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM hqse_checklist_docs WHERE checklist_id = $1', [id]);
    await db.query('INSERT INTO hqse_checklist_docs (checklist_id, doc_type_id, sort) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, typeId, n]);
    res.status(201).json({ ok: true, doc_type_id: typeId });
  });

  // «Obbligatorio» di un documento dentro una checklist
  app.put(`${BASE}/checklists/:id/docs/:typeId`, async (req, res) => {
    if (typeof req.body?.required !== 'boolean') throw new HttpError(400, 'Serve required: true o false');
    const { rowCount } = await db.query('UPDATE hqse_checklist_docs SET required = $3 WHERE checklist_id = $1 AND doc_type_id = $2', [Number(req.params.id), Number(req.params.typeId), req.body.required]);
    if (!rowCount) throw new HttpError(404, 'Documento non trovato nella checklist');
    res.json({ ok: true, required: req.body.required });
  });

  // «Note allegato»: la nota di HQSE su un documento caricato
  app.put(`${BASE}/documenti/:id/nota`, async (req, res) => {
    const note = v.text(req.body?.note ?? '', 'nota', { max: 500 }) || '';
    const { rowCount } = await db.query('UPDATE hqse_documents SET note = $2 WHERE id = $1', [Number(req.params.id), note]);
    if (!rowCount) throw new HttpError(404, 'Documento non trovato');
    res.json({ ok: true, note });
  });

  app.delete(`${BASE}/checklists/:id/docs/:typeId`, async (req, res) => {
    await db.query('DELETE FROM hqse_checklist_docs WHERE checklist_id = $1 AND doc_type_id = $2', [Number(req.params.id), Number(req.params.typeId)]);
    res.json({ ok: true });
  });

  app.get(`${BASE}/doc-types/:id`, async (req, res) => {
    const { rows: [t] } = await db.query('SELECT * FROM hqse_doc_types WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw new HttpError(404, 'Documento non trovato');
    const { rows: used } = await db.query(`SELECT c.id, c.code, c.name FROM hqse_checklist_docs d JOIN hqse_checklists c ON c.id = d.checklist_id
       WHERE d.doc_type_id = $1 AND NOT c.archived ORDER BY c.sort`, [t.id]);
    const { rows: [{ n }] } = await db.query("SELECT COUNT(DISTINCT supplier_id)::int AS n FROM hqse_documents WHERE doc_type_id = $1 AND status <> 'superato'", [t.id]);
    const { rows: [mf] } = await db.query('SELECT name, mime, size FROM hqse_doc_type_files WHERE doc_type_id = $1', [t.id]);
    res.json({ ...typeOut(t), checklists: used, uploaded_by_suppliers: n, template_file: mf || null });
  });

  // modello del documento (canvas del 23/12/2026): un file per tipo di documento, scaricabile dalla checklist del fornitore
  app.get(`${BASE}/doc-types/:id/modello`, async (req, res) => {
    const { rows: [f] } = await db.query('SELECT name, mime, data FROM hqse_doc_type_files WHERE doc_type_id = $1', [Number(req.params.id)]);
    if (!f) throw new HttpError(404, 'Per questo documento non c\'è un modello');
    res.set('Content-Type', f.mime).set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`).send(f.data);
  });
  app.put(`${BASE}/doc-types/:id/modello`, async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [t] } = await db.query('SELECT id, template_name FROM hqse_doc_types WHERE id = $1', [id]);
    if (!t) throw new HttpError(404, 'Documento non trovato');
    const f = req.body?.file || {};
    const mime = String(f.mime || '').toLowerCase();
    const data = Buffer.from(String(f.base64 || ''), 'base64');
    if (!C.ACCEPT.test(mime) || !data.length || data.length > C.MAX_FILE) throw new HttpError(400, 'Carica un PDF, un\'immagine o un documento Word fino a 8 MB');
    const name = String(f.nome || 'modello').slice(0, 200);
    await db.query(`INSERT INTO hqse_doc_type_files (doc_type_id, name, mime, size, data, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (doc_type_id) DO UPDATE SET name = EXCLUDED.name, mime = EXCLUDED.mime, size = EXCLUDED.size, data = EXCLUDED.data, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`, [id, name, mime, data.length, data, req.user.id]);
    if (!t.template_name) await db.query('UPDATE hqse_doc_types SET template_name = $2 WHERE id = $1', [id, name]);
    res.json({ ok: true, name, size: data.length });
  });
  app.delete(`${BASE}/doc-types/:id/modello`, async (req, res) => {
    await db.query('DELETE FROM hqse_doc_type_files WHERE doc_type_id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  app.put(`${BASE}/doc-types/:id`, async (req, res) => {
    const id = Number(req.params.id);
    let f;
    try { f = H.docTypeFields(req.body || {}); } catch (err) { throw new HttpError(err.status || 400, err.message); }
    const keys = Object.keys(f);
    if (!keys.length) throw new HttpError(400, 'Niente da salvare');
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    const vals = keys.map(k => (k === 'ai_checks' ? JSON.stringify(f[k]) : f[k]));
    const { rows: [t] } = await db.query(`UPDATE hqse_doc_types SET ${sets.join(', ')}, updated_by = $${keys.length + 2}, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...vals, req.user.id]);
    if (!t) throw new HttpError(404, 'Documento non trovato');
    res.json(typeOut(t));
  });

  // ── fornitori in qualifica ────────────────────────────────────────────────────────────────────
  // aziende del CRM da mettere in qualifica (quelle già in HQSE escluse)
  app.get(`${BASE}/aziende`, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const { rows } = await db.query(`SELECT s.id, s.name, s.vat, s.city, s.province, s.roles FROM crm_subjects s
       WHERE s.merged_into IS NULL AND NOT EXISTS (SELECT 1 FROM hqse_suppliers h WHERE h.subject_id = s.id)
         AND (s.name ILIKE $1 OR s.short_name ILIKE $1 OR s.vat ILIKE $1)
       ORDER BY ('fornitore' = ANY(s.roles)) DESC, lower(s.name) LIMIT 12`, [`%${q}%`]);
    res.json(rows);
  });

  // quanti fornitori per stato (i numeri sui filtri dell'elenco)
  app.get(`${BASE}/fornitori/conteggi`, async (_req, res) => {
    const { rows } = await db.query('SELECT status, COUNT(*)::int AS n FROM hqse_suppliers GROUP BY status');
    const per = Object.fromEntries(Object.keys(H.STATUS).map(k => [k, 0]));
    for (const r of rows) per[r.status] = r.n;
    res.json({ tutti: rows.reduce((a, r) => a + r.n, 0), ...per });
  });

  // Dashboard documenti ed estrazioni Excel (manuale Vittoria «dashboard», canvas del 23/12/2026)
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const sendXlsx = (res, name, buf) => res.set('Content-Type', XLSX_MIME).set('Content-Disposition', `attachment; filename="${name}-${todayRome()}.xlsx"`).send(buf);
  app.get(`${BASE}/dashboard`, async (req, res) => res.json(await DB.dashboard(db, DB.parseFilters(req.query), todayRome())));
  app.get(`${BASE}/dashboard/documenti.xlsx`, async (req, res) => sendXlsx(res, 'documenti-fornitori', await DB.documentsXlsx(db, DB.parseFilters(req.query), todayRome())));
  app.get(`${BASE}/fornitori.xlsx`, async (req, res) => sendXlsx(res, 'fornitori', await DB.suppliersXlsx(db, DB.parseFilters(req.query), todayRome())));

  app.get(`${BASE}/fornitori`, async (req, res) => {
    const params = [];
    const where = ['TRUE'];
    if (req.query.q) { params.push(`%${String(req.query.q).trim()}%`); where.push(`(c.name ILIKE $${params.length} OR c.vat ILIKE $${params.length})`); }
    if (req.query.status && H.STATUS[req.query.status]) { params.push(req.query.status); where.push(`q.status = $${params.length}`); }
    const { rows } = await db.query(`SELECT q.id, q.subject_id, q.tipo_appalto, q.status, q.level, q.risk, q.whitelist, c.name, c.vat, c.city, c.province
       FROM hqse_suppliers q JOIN crm_subjects c ON c.id = q.subject_id WHERE ${where.join(' AND ')} ORDER BY lower(c.name) LIMIT 2000`, params);
    const st = await states(rows.map(r => r.id));
    res.json(rows.map(r => ({ ...r, docs: st[r.id].docs, workers: st[r.id].workers })));
  });

  // Anagrafica completa (canvas del 21/12/2026): tutte le informazioni di ogni fornitore + aggiornamento dal file, solo campi vuoti
  app.get(`${BASE}/anagrafica`, async (_req, res) => res.json(await A.list(db)));
  // Documenti dei fornitori come in Vittoria (sola lettura): scatto del file DocumentStatus, anteprima poi «Applica»
  app.post(`${BASE}/vittoria-documenti/aggiorna`, async (req, res) => {
    try {
      const csv = req.body?.xlsx ? VD.xlsxToCsv(Buffer.from(String(req.body.xlsx), 'base64')) : String(req.body?.csv || ''); // il file Excel di Vittoria, o il CSV
      res.json(await VD.run(db, csv, { apply: req.body?.applica === true, userId: req.user.id }));
    }
    catch (err) { if (err.status && !(err instanceof HttpError)) throw new HttpError(err.status, err.message); throw err; }
  });
  app.get(`${BASE}/fornitori/:id/documenti-vittoria`, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Fornitore non valido');
    res.json(await VD.forSupplier(db, id));
  });
  // Cantieri e fornitori di Vittoria (sola lettura, ALM2-233): dalla colonna «Cantiere» dello stesso file
  app.get(`${BASE}/fornitori/:id/cantieri-vittoria`, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Fornitore non valido');
    res.json(await VC.forSupplier(db, id));
  });
  app.get(`${BASE}/cantieri/:id/fornitori-vittoria`, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Cantiere non valido');
    const out = await VC.forCantiere(db, id);
    if (!out) throw new HttpError(404, 'Cantiere non trovato');
    res.json(out);
  });
  app.get(`${BASE}/vittoria-cantieri`, async (_req, res) => res.json(await VC.panoramica(db)));
  app.post(`${BASE}/vittoria-cantieri/associa`, async (req, res) => res.json(await VC.associaDaVittoria(db, { apply: req.body?.applica === true, userId: req.user.id })));
  app.post(`${BASE}/anagrafica/aggiorna`, async (req, res) => {
    try { res.json(await A.run(db, String(req.body?.csv || ''), { apply: req.body?.applica === true, userId: req.user.id })); }
    catch (err) { if (err.status && !(err instanceof HttpError)) throw new HttpError(err.status, err.message); throw err; }
  });

  app.post(`${BASE}/fornitori`, async (req, res) => {
    const subjectId = v.int(req.body.subject_id, 'azienda', { min: 1 });
    if (!subjectId) throw new HttpError(400, 'Scegli l\'azienda dal CRM');
    const tipo = v.oneOf(req.body.tipo_appalto ?? 'lavori', 'tipo di appalto', Object.keys(H.TIPI));
    const { rows: [subj] } = await db.query('SELECT id, name FROM crm_subjects WHERE id = $1 AND merged_into IS NULL', [subjectId]);
    if (!subj) throw new HttpError(404, 'Azienda non trovata nel CRM');
    const { rows: [s] } = await db.query(`INSERT INTO hqse_suppliers (subject_id, tipo_appalto, created_by) VALUES ($1, $2, $3)
       ON CONFLICT (subject_id) DO NOTHING RETURNING *`, [subjectId, tipo, req.user.id]);
    if (!s) throw new HttpError(409, `${subj.name} è già in qualifica`);
    // nel CRM diventa (anche) fornitore
    await db.query(`UPDATE crm_subjects SET roles = array_append(roles, 'fornitore') WHERE id = $1 AND NOT ('fornitore' = ANY(roles))`, [subjectId]);
    const { rows: cls } = await db.query(`SELECT c.id FROM hqse_appalto_checklists a JOIN hqse_checklists c ON c.id = a.checklist_id WHERE a.tipo = $1
       UNION SELECT id FROM hqse_checklists WHERE code = 'WL'`, [tipo]);
    await assign(s.id, cls.map(c => c.id), 'questionario', req.user.id);
    await event(s.id, `Messo in qualifica come «${H.TIPI[tipo].label}»`, req.user.id);
    res.status(201).json(s);
  });

  app.get(`${BASE}/fornitori/:id`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const [st, { rows: sites }, { rows: history }] = await Promise.all([
      states([s.id]),
      db.query(`SELECT k.id, k.code, k.name, l.date_from, l.date_to FROM hqse_site_links l JOIN cantieri k ON k.id = l.cantiere_id
                 WHERE l.supplier_id = $1 AND l.worker_id IS NULL ORDER BY k.code`, [s.id]),
      db.query(`SELECT e.text, e.at, u.name AS actor FROM hqse_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.supplier_id = $1 ORDER BY e.at DESC LIMIT 30`, [s.id]),
    ]);
    const { rows: vehicles } = await db.query('SELECT id, kind, plate FROM hqse_vehicles WHERE supplier_id = $1 ORDER BY id', [s.id]);
    res.json({ ...s, tipo_label: H.TIPI[s.tipo_appalto]?.label || s.tipo_appalto, ...st[s.id], sites, history, vehicle_list: vehicles });
  });

  // invito al portale (fornitori messi in qualifica da Alma): il referente riceve il link
  app.post(`${BASE}/fornitori/:id/invita`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!require('../lib/hqse-portale').validEmail(email)) throw new HttpError(400, 'Scrivi un indirizzo email valido');
    const name = v.text(req.body.name, 'nome', { max: 120 }) || '';
    const { rows: [has] } = await db.query("SELECT 1 FROM hqse_portal_users WHERE supplier_id = $1 AND role = 'referente' AND active", [s.id]);
    const { rows: [pu] } = await db.query(`INSERT INTO hqse_portal_users (supplier_id, email, name, role, invited_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (supplier_id, email) DO UPDATE SET active = true RETURNING *`, [s.id, email, name, has ? 'collega' : 'referente', req.user.email]);
    if (!hqsePortale) throw new HttpError(500, 'Portale non disponibile');
    await hqsePortale.sendWelcome(pu, s.name, H.TIPI[s.tipo_appalto]?.label);
    await event(s.id, `Invitato al portale ${email}`, req.user.id);
    res.status(201).json({ ok: true });
  });

  app.get(`${BASE}/fornitori/:id/persone`, async (req, res) => {
    const { rows } = await db.query('SELECT id, email, name, role, can_upload, last_login FROM hqse_portal_users WHERE supplier_id = $1 AND active ORDER BY role DESC, created_at', [Number(req.params.id)]);
    res.json(rows);
  });

  app.get(`${BASE}/documenti/:id/file`, async (req, res) => {
    const { rows: [f] } = await db.query('SELECT f.name, f.mime, f.data FROM hqse_documents d JOIN hqse_files f ON f.id = d.file_id WHERE d.id = $1', [Number(req.params.id)]);
    if (!f) throw new HttpError(404, 'File non trovato');
    res.set('Content-Type', f.mime).set('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`).send(f.data);
  });

  // widget sul sito (tavola 2): testi, tipi di appalto mostrati, privacy, chi avvisare
  app.get(`${BASE}/widget`, async (_req, res) => {
    const P = require('../lib/hqse-portale');
    const { rows: [r] } = await db.query('SELECT settings, updated_at FROM hqse_widget WHERE id = 1');
    const { rows: [n] } = await db.query(`SELECT COUNT(*) FILTER (WHERE q.created_at > now() - interval '30 days')::int AS nuovi,
        COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM hqse_portal_users u WHERE u.supplier_id = q.id AND u.last_login IS NOT NULL))::int AS mai
       FROM hqse_suppliers q WHERE q.status = 'registrato' OR q.created_at > now() - interval '30 days'`);
    res.json({ settings: P.widgetSettings(r?.settings), updated_at: r?.updated_at || null, origins: P.widgetOrigins(), stats: n,
      tipi: H.catalogo.TIPI_APPALTO.map(t => ({ key: t.key, label: t.label, hint: t.hint })) });
  });
  app.put(`${BASE}/widget`, async (req, res) => {
    const P = require('../lib/hqse-portale');
    const b = req.body || {};
    const s = {
      titolo: v.text(b.titolo, 'titolo', { required: true, max: 120 }),
      testo: v.text(b.testo, 'testo', { max: 600 }) || '',
      grazie: v.text(b.grazie, 'messaggio dopo l\'invio', { max: 300 }) || P.WIDGET_DEFAULT.grazie,
      privacy_url: v.text(b.privacy_url, 'link alla privacy', { max: 300 }) || '',
      tipi: (Array.isArray(b.tipi) ? b.tipi : []).filter(k => H.TIPI[k]),
      avvisa: String(b.avvisa || '').trim().toLowerCase().slice(0, 200),
    };
    if (!s.tipi.length) throw new HttpError(400, 'Lascia almeno un tipo di appalto');
    if (s.privacy_url && !/^https?:\/\//.test(s.privacy_url)) throw new HttpError(400, 'Il link alla privacy deve iniziare con https://');
    await db.query(`INSERT INTO hqse_widget (id, settings, updated_by, updated_at) VALUES (1, $1, $2, now())
       ON CONFLICT (id) DO UPDATE SET settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(s), req.user.id]);
    res.json({ ok: true, settings: s });
  });

  app.patch(`${BASE}/fornitori/:id`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const b = req.body || {};
    const f = {
      status: v.oneOf(b.status, 'stato', Object.keys(H.STATUS)),
      level: v.oneOf(b.level, 'livello', Object.keys(H.LEVELS)),
      risk: v.oneOf(b.risk, 'rischio', Object.keys(H.RISKS)),
      whitelist: b.whitelist === undefined ? undefined : b.whitelist === null ? null : Boolean(b.whitelist),
      notes: v.text(b.notes, 'note', { max: 4000 }),
    };
    const keys = Object.keys(f).filter(k => f[k] !== undefined);
    if (!keys.length) throw new HttpError(400, 'Niente da salvare');
    await db.query(`UPDATE hqse_suppliers SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [s.id, ...keys.map(k => f[k])]);
    const said = [];
    if (f.status && f.status !== s.status) said.push(`stato «${H.STATUS[f.status]}»`);
    if (f.level && f.level !== s.level) said.push(`livello «${H.LEVELS[f.level]}»`);
    if (f.risk !== undefined && f.risk !== s.risk) said.push(`rischio «${H.RISKS[f.risk]}»`);
    if (said.length) await event(s.id, `Cambiato ${said.join(', ')}`, req.user.id);
    res.json({ ok: true });
  });

  // «Modifica» nel riquadro Anagrafica (canvas del 21/12/2026): i dati dell'azienda stanno nel CRM, quelli di qualifica in HQSE
  app.patch(`${BASE}/fornitori/:id/anagrafica`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const b = req.body || {};
    const txt = (k, label, max = 200) => (b[k] === undefined ? undefined : v.text(b[k], label, { max }));
    const mail = (k, label) => { const t = txt(k, label); if (t && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) throw new HttpError(400, `${label}: indirizzo non valido`); return t === undefined ? t : t.toLowerCase(); };
    const crm = {
      name: txt('name', 'denominazione'), vat: txt('vat', 'P.IVA', 20), tax_code: txt('tax_code', 'codice fiscale', 20), address: txt('address', 'indirizzo'), city: txt('city', 'città', 100),
      province: txt('province', 'provincia', 2), zip: txt('zip', 'CAP', 5), phone: txt('phone', 'telefono', 40), email: mail('email', 'Email'), pec: mail('pec', 'PEC'), website: txt('website', 'sito web'),
    };
    if (crm.name !== undefined && !crm.name) throw new HttpError(400, 'La denominazione non può essere vuota');
    if (crm.vat !== undefined) {
      crm.vat = crm.vat.replace(/^IT/i, '').replace(/\D/g, '');
      if (crm.vat && crm.vat.length !== 11) throw new HttpError(400, 'La P.IVA deve avere 11 cifre');
      if (crm.vat) {
        const { rows: [dup] } = await db.query("SELECT name FROM crm_subjects WHERE regexp_replace(vat, '\\D', '', 'g') = $1 AND id <> $2 AND merged_into IS NULL LIMIT 1", [crm.vat, s.subject_id]);
        if (dup) throw new HttpError(409, `La P.IVA è già di ${dup.name} nel CRM`);
      }
    }
    if (crm.tax_code !== undefined) crm.tax_code = crm.tax_code.toUpperCase();
    if (crm.province !== undefined) crm.province = crm.province.toUpperCase();
    if (crm.zip && !/^\d{5}$/.test(crm.zip)) throw new HttpError(400, 'Il CAP ha 5 cifre');
    if (crm.website) crm.website = /^https?:\/\//i.test(crm.website) ? crm.website : `https://${crm.website}`;
    const hq = { activity: txt('activity', 'attività'), manager: txt('manager', 'responsabile'), vittoria_code: txt('vittoria_code', 'codice Vittoria', 60), notes: txt('notes', 'note', 4000),
      is_client: b.is_client === undefined ? undefined : b.is_client === null ? null : Boolean(b.is_client) };
    const apply = async (table, id, f) => {
      const ks = Object.keys(f).filter(k => f[k] !== undefined);
      if (ks.length) await db.query(`UPDATE ${table} SET ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')}${table === 'hqse_suppliers' ? ', updated_at = now()' : ''} WHERE id = $1`, [id, ...ks.map(k => f[k])]);
      return ks.length;
    };
    const n = (await apply('crm_subjects', s.subject_id, crm)) + (await apply('hqse_suppliers', s.id, hq));
    if (!n) throw new HttpError(400, 'Niente da salvare');
    await event(s.id, 'Aggiornati i dati anagrafici', req.user.id);
    res.json({ ok: true });
  });

  app.post(`${BASE}/fornitori/:id/checklists`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const cid = v.int(req.body.checklist_id, 'checklist', { min: 1 });
    const { rows: [cl] } = await db.query("SELECT id, code, name FROM hqse_checklists WHERE id = $1 AND kind = 'fornitore' AND NOT archived", [cid]);
    if (!cl) throw new HttpError(404, 'Checklist non trovata');
    await assign(s.id, [cl.id], 'manuale', req.user.id);
    await event(s.id, `Aggiunta la checklist «${cl.name}»`, req.user.id);
    res.status(201).json({ ok: true });
  });

  // «Carica» (canvas approvato il 18/12/2026): documenti arrivati a HQSE via email o a mano, caricati al posto del fornitore.
  // Si possono caricare solo i documenti richiesti dalle checklist dell'azienda o dei suoi dipendenti attivi.
  app.get(`${BASE}/fornitori/:id/caricabili`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const [{ rows: workers }, { rows: docs }] = await Promise.all([
      db.query(`SELECT w.id, trim(concat(c.first_name, ' ', c.last_name)) AS name FROM hqse_workers w JOIN crm_contacts c ON c.id = w.contact_id
                 WHERE w.supplier_id = $1 AND w.ended_on IS NULL ORDER BY c.last_name, c.first_name`, [s.id]),
      db.query(`SELECT DISTINCT a.worker_id, t.id AS type_id, t.name, t.validity_rule, t.validity_months FROM hqse_assignments a
                 JOIN hqse_checklist_docs d ON d.checklist_id = a.checklist_id JOIN hqse_doc_types t ON t.id = d.doc_type_id AND NOT t.archived
                 LEFT JOIN hqse_workers w ON w.id = a.worker_id
                 WHERE a.supplier_id = $1 AND a.vehicle_id IS NULL AND (a.worker_id IS NULL OR w.ended_on IS NULL) AND (a.valid_to IS NULL OR a.valid_to >= (now() AT TIME ZONE 'Europe/Rome')::date) ORDER BY t.name`, [s.id]),
    ]);
    res.json({ workers, docs: docs.map(d => ({ ...d, validity: H.validityLabel(d.validity_rule, d.validity_months) })) });
  });

  // storico di un documento dell'azienda: tutte le versioni caricate, dalla più recente (guida Vittoria, icona «storico»)
  app.get(`${BASE}/fornitori/:id/documenti-storico/:typeId`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const { rows } = await db.query(`SELECT d.id, d.status, d.file_name, d.file_id IS NOT NULL AS has_file, d.issued_on, d.valid_to, d.extended_to, d.reason, d.uploaded_by, d.created_at, d.decided_at
        FROM hqse_documents d WHERE d.supplier_id = $1 AND d.worker_id IS NULL AND d.vehicle_id IS NULL AND d.doc_type_id = $2 ORDER BY d.created_at DESC, d.id DESC`, [s.id, Number(req.params.typeId)]);
    res.json({ rows });
  });

  app.post(`${BASE}/fornitori/:id/documenti`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const b = req.body || {};
    const doc = await C.saveUpload(db, s.id, { ...b, vehicle_id: null }, {
      uploadedBy: req.user.email, actorId: req.user.id, eventText: t => `HQSE ha caricato «${t.name}» al posto del fornitore` });
    if (b.avvisa === true && hqsePortale?.mailer) {
      const { rows } = await db.query('SELECT email FROM hqse_portal_users WHERE supplier_id = $1 AND active', [s.id]);
      const baseUrl = config?.baseUrl || '';
      for (const r of rows) {
        await hqsePortale.mailer.send({ to: r.email, subject: `Abbiamo caricato noi: ${doc.type.name}`,
          html: P.emailHtml(baseUrl, { saluto: 'Buongiorno,', righe: [`abbiamo ricevuto <b>${P.esc(doc.type.name)}</b> di ${P.esc(s.name)} e l'abbiamo caricato noi nel portale. Lo verifichiamo e vi avvisiamo se serve sistemare qualcosa.`], bottone: 'Apri il portale', link: `${baseUrl}/fornitori` }) })
          .catch(e => console.warn('[hqse] email «Carica»:', e.message));
      }
    }
    res.status(201).json({ id: doc.id, status: doc.status, valid_to: doc.valid_to });
  });

  app.delete(`${BASE}/fornitori/:id/checklists/:checklistId`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const { rows: [cl] } = await db.query('SELECT name FROM hqse_checklists WHERE id = $1', [Number(req.params.checklistId)]);
    const { rowCount } = await db.query('DELETE FROM hqse_assignments WHERE supplier_id = $1 AND checklist_id = $2 AND worker_id IS NULL AND vehicle_id IS NULL', [s.id, Number(req.params.checklistId)]);
    if (rowCount && cl) await event(s.id, `Tolta la checklist «${cl.name}»`, req.user.id);
    res.json({ ok: true });
  });

  // «Scadenza associazione» (canvas del 23/12/2026): data passata = checklist non valida; data vuota = riattivata
  app.put(`${BASE}/fornitori/:id/checklists/:checklistId/scadenza`, async (req, res) => {
    const s = await supplierOr404(Number(req.params.id));
    const to = v.date(req.body?.date_to ?? null, 'scadenza associazione') ?? null;
    const { rows: [cl] } = await db.query('SELECT name FROM hqse_checklists WHERE id = $1', [Number(req.params.checklistId)]);
    const { rowCount } = await db.query('UPDATE hqse_assignments SET valid_to = $3 WHERE supplier_id = $1 AND checklist_id = $2 AND worker_id IS NULL AND vehicle_id IS NULL', [s.id, Number(req.params.checklistId), to]);
    if (!rowCount) throw new HttpError(404, 'Questa checklist non è associata al fornitore');
    const today = todayRome();
    await event(s.id, !to ? `Riattivata la checklist «${cl.name}»` : to < today ? `Checklist «${cl.name}» non valida dal ${to.split('-').reverse().join('/')}` : `Checklist «${cl.name}»: scadenza associazione ${to.split('-').reverse().join('/')}`, req.user.id);
    res.json({ ok: true, date_to: to, valid: !to || to >= today });
  });
}

module.exports = { registerHqse };
