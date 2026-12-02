// Alma IT del team IT (ALM2-131): base di conoscenza, mappa (software e infrastruttura) con i collegamenti,
// registro delle AI, scadenze, domande aperte, dispositivi per persona (Atera + accessori) e il gruppo IT.
// Tutto riservato al team IT (softwareAccess.canUse: amministratori, reparto IT o gruppo IT in Impostazioni), tranne
// «Registra una nuova AI», che è di tutti: chi crea un'AI la registra prima, il team IT la approva.
const { HttpError } = require('../lib/http');
const { TABLES, KB_KEYS, STATI, createItKb } = require('../lib/it-kb');
const { itUserIds, itTeamEmails } = require('../lib/software-proposals');
const { saveSetting } = require('../lib/settings');
const atera = require('../lib/atera');
const { createItScadenze } = require('../lib/it-kb-scadenze');
const cruscotto = require('../lib/it-ai-cruscotto');

const LIVELLI = { applicativi: 'software', infrastruttura: 'infrastruttura' };

function registerItKb(app, { db, notifier, softwareAccess, isAdmin, ateraFetch = undefined, anthropicFetch = undefined }) {
  const kb = createItKb({ db });
  app.locals.itKb = kb;
  app.locals.itDeps = { softwareAccess }; // per i test degli strumenti di Alma
  app.locals.itScadenze = createItScadenze({ db, notifier }); // avviato da server.js fuori dai test
  const team = async (req, res, next) => {
    try { if (!(await softwareAccess.canUse(req))) throw new HttpError(403, 'Questa parte di Alma IT è del team IT'); next(); } catch (e) { next(e); }
  };
  const fail = e => { if (e.status) throw new HttpError(e.status, e.message); throw e; };
  const tellIt = async (actorId, body, link) => notifier?.notify({ userIds: (await itUserIds(db)).filter(id => id !== actorId), actorId, kind: 'it', body, link }).catch(() => {});
  const keyOf = k => { if (!TABLES[k]) throw new HttpError(404, 'Tabella non trovata'); return k; };

  // ── descrizione delle tabelle per le pagine ────────────────────────────────────────────────────────────────
  app.get('/api/it/kb/meta', team, (req, res) => {
    res.json({ stati: STATI, tabelle: Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k,
      { label: t.label, one: t.one, prefix: t.prefix, title: t.title, fields: t.fields, ai: t.ai || null, kb: KB_KEYS.includes(k) }])) });
  });

  app.get('/api/it/kb/:key', team, async (req, res) => {
    const key = keyOf(req.params.key);
    const ai = req.query.ai === '1' ? true : req.query.ai === '0' ? false : null;
    res.json(await kb.list(key, { q: req.query.q || '', stato: req.query.stato || '', area: req.query.area || '', assegnatario: req.query.assegnatario || '', ai }));
  });

  app.post('/api/it/kb/:key', team, async (req, res) => {
    const key = keyOf(req.params.key);
    const row = await kb.create(key, req.body || {}, req.user.id).catch(fail);
    res.status(201).json(row);
  });

  // ── una scheda ────────────────────────────────────────────────────────────────────────────────────────────
  app.get('/api/it/scheda/:codice', team, async (req, res) => {
    const hit = await kb.get(req.params.codice);
    if (!hit) throw new HttpError(404, 'Scheda non trovata');
    const [storico, dipendenze, licenze] = await Promise.all([
      kb.history(hit.row.codice), kb.dependencies(hit.row.codice),
      hit.key === 'applicativi' ? kb.censusPlans(hit.row) : null]);
    res.json({ key: hit.key, tabella: hit.t.label, fields: hit.t.fields, ai_fields: hit.t.ai || null, row: hit.row, storico, dipendenze, licenze_censimento: licenze });
  });

  app.patch('/api/it/scheda/:codice', team, async (req, res) => {
    const row = await kb.update(req.params.codice, req.body || {}, req.user.id).catch(fail);
    if (!row) throw new HttpError(404, 'Scheda non trovata');
    res.json(row);
  });

  app.post('/api/it/scheda/:codice/verifica', team, async (req, res) => {
    const row = await kb.verify(req.params.codice, req.user.id);
    if (!row) throw new HttpError(404, 'Scheda non trovata');
    res.json(row);
  });

  app.delete('/api/it/scheda/:codice', team, async (req, res) => {
    const ok = await kb.remove(req.params.codice, req.user.id).catch(fail);
    if (!ok) throw new HttpError(404, 'Scheda non trovata');
    res.json({ ok: true });
  });

  // Approva o rifiuta un'AI del registro: l'esito va a chi l'aveva chiesta.
  app.post('/api/it/scheda/:codice/ai', team, async (req, res) => {
    const esito = req.body?.esito;
    if (!['approva', 'rifiuta'].includes(esito)) throw new HttpError(400, 'Esito: approva o rifiuta');
    const row = await kb.decideAi(req.params.codice, esito, req.user.id);
    if (!row) throw new HttpError(404, 'AI non trovata nel registro');
    if (row.ai_richiesta_da && row.ai_richiesta_da !== req.user.id) {
      await notifier?.notify({ userIds: [row.ai_richiesta_da], actorId: req.user.id, kind: 'it',
        body: `${esito === 'approva' ? 'ha approvato' : 'non ha approvato'} l'AI «${row.prodotto}» che hai registrato`, link: '/it/strumenti' }).catch(() => {});
    }
    res.json(row);
  });

  // ── ricerche (anche per Alma) ─────────────────────────────────────────────────────────────────────────────
  app.get('/api/it/cerca', team, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) throw new HttpError(400, 'Scrivi cosa cercare');
    const tabelle = String(req.query.tabelle || '').split(',').map(s => s.trim()).filter(Boolean);
    const hits = await kb.search(q, tabelle.length ? tabelle : null);
    res.json({ q, risultati: hits.map(h => ({ codice: h.codice, tabella: h.tabella, key: h.key, titolo: h.titolo, stato: h.stato,
      verificato_il: h.row.verificato_il, link: `#/it/scheda/${h.codice}` })) });
  });

  app.get('/api/it/referente', team, async (req, res) => {
    const tema = String(req.query.tema || '').trim();
    if (!tema) throw new HttpError(400, 'Di che tema?');
    res.json({ tema, ...(await kb.contactFor(tema)) });
  });

  app.get('/api/it/scadenze', team, async (req, res) => {
    const giorni = Math.max(0, Math.min(3650, Number(req.query.giorni) || 90));
    res.json({ giorni, scadenze: await kb.deadlines(giorni) });
  });

  app.get('/api/it/dipendenze/:codice', team, async (req, res) => {
    const d = await kb.dependencies(req.params.codice);
    if (!d.nome) throw new HttpError(404, 'Scheda non trovata');
    res.json(d);
  });

  // ── mappa ─────────────────────────────────────────────────────────────────────────────────────────────────
  app.get('/api/it/mappa', team, async (req, res) => {
    const [{ rows: apps }, { rows: infra }, { rows: links }, { rows: pos }] = await Promise.all([
      db.query('SELECT codice, prodotto AS nome, fornitore, area, is_ai, ai_registro, in_dismissione, stato FROM it_applicativi_licenze ORDER BY codice'),
      db.query('SELECT codice, elemento AS nome, tipo, sede, area, fornitore, in_dismissione, stato, scadenza_certificato FROM it_infrastruttura ORDER BY codice'),
      db.query('SELECT codice, da_codice, a_codice, tipo, etichetta, previsto, stato FROM it_collegamenti ORDER BY codice'),
      db.query('SELECT codice, x, y FROM it_mappa_posizioni'),
    ]);
    const where = new Map(pos.map(p => [p.codice, { x: p.x, y: p.y }]));
    const nodes = [...apps.map(a => ({ ...a, livello: LIVELLI.applicativi })), ...infra.map(i => ({ ...i, livello: LIVELLI.infrastruttura }))]
      .map(n => ({ ...n, pos: where.get(n.codice) || null }));
    res.json({ nodes, links });
  });

  app.put('/api/it/mappa/posizioni', team, async (req, res) => {
    const list = Array.isArray(req.body?.posizioni) ? req.body.posizioni.slice(0, 500) : [];
    for (const p of list) {
      const codice = String(p.codice || '').toUpperCase();
      if (!/^[A-Z]+\d+$/.test(codice) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      await db.query(`INSERT INTO it_mappa_posizioni (codice, x, y) VALUES ($1, $2, $3)
        ON CONFLICT (codice) DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y, updated_at = now()`, [codice, Math.round(p.x), Math.round(p.y)]);
    }
    res.json({ ok: true });
  });

  // ── cruscotto di un'AI (ALM2-132) ─────────────────────────────────────────────────────────────────────────
  const aiOf = async codice => {
    const hit = await kb.get(codice);
    if (!hit || hit.key !== 'applicativi' || !hit.row.is_ai) throw new HttpError(404, 'AI non trovata nel registro');
    return hit.row;
  };
  app.get('/api/it/ai/:codice/cruscotto', team, async (req, res) => {
    const row = await aiOf(req.params.codice);
    res.json({ ai: row, cruscotto: await cruscotto.dashboard(db, row, { canEdit: Boolean(isAdmin(req)), anthropicFetch }) });
  });
  // Il modello si cambia solo dove Alma Space lo governa, e solo dagli amministratori (come in Impostazioni › Costi AI).
  app.put('/api/it/ai/:codice/modello', team, async (req, res) => {
    if (!isAdmin(req)) throw new HttpError(403, 'Il modello lo cambiano gli amministratori');
    const row = await aiOf(req.params.codice);
    const mode = await cruscotto.setModel(db, row, String(req.body?.modello || ''), req.user.id).catch(fail);
    res.json({ modello: mode });
  });

  // Elenco dei sistemi (solo codice e nome) per scegliere i collegamenti di un'AI: serve anche a chi non è del team.
  app.get('/api/it/sistemi', async (req, res) => {
    const { rows } = await db.query(`SELECT codice, prodotto AS nome, 'software' AS livello FROM it_applicativi_licenze WHERE stato <> 'Obsoleto'
      UNION ALL SELECT codice, elemento, 'infrastruttura' FROM it_infrastruttura WHERE stato <> 'Obsoleto' ORDER BY 2`);
    res.json({ sistemi: rows });
  });

  // ── «Registra una nuova AI»: per tutti ─────────────────────────────────────────────────────────────────────
  // La scheda nasce «in attesa» (rossa sulla mappa) con i suoi collegamenti; il team IT riceve la richiesta.
  app.post('/api/it/ai', async (req, res) => {
    const b = req.body || {};
    const nome = String(b.prodotto || '').trim();
    if (!nome) throw new HttpError(400, 'Come si chiama l\'AI?');
    if (!String(b.ai_scopo || '').trim()) throw new HttpError(400, 'Scrivi a cosa serve');
    const isTeam = await softwareAccess.canUse(req);
    const row = await kb.create('applicativi', { ...b, prodotto: nome, area: b.area || 'AI', is_ai: true,
      ai_registro: isTeam && b.ai_registro === 'registrata' ? 'registrata' : 'in_attesa', owner: b.owner || req.user.name || '',
      fonte: `Registrata da ${req.user.name || req.user.email} il ${new Date().toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' })}` }, req.user.id).catch(fail);
    const collegamenti = [];
    for (const l of Array.isArray(b.collegamenti) ? b.collegamenti.slice(0, 20) : []) {
      const verso = String(l.con || '').toUpperCase();
      if (!verso) continue;
      // la direzione la dà il tipo: «lettura» = l'AI legge da quel sistema (dati verso l'AI)
      const fromAi = l.tipo === 'scrittura' || l.tipo === 'entrambe';
      collegamenti.push(await kb.create('collegamenti', { ...l, da_codice: fromAi ? row.codice : verso, a_codice: fromAi ? verso : row.codice,
        tipo: l.tipo, etichetta: l.etichetta || '', area: 'Software', fonte: row.fonte }, req.user.id).catch(fail));
    }
    await tellIt(req.user.id, `ha registrato una nuova AI da approvare: «${row.prodotto}»`, `/it/scheda/${row.codice}`);
    res.status(201).json({ ...row, collegamenti });
  });

  // ── gruppo IT (Impostazioni) ──────────────────────────────────────────────────────────────────────────────
  app.get('/api/it/team', team, async (req, res) => {
    const emails = await itTeamEmails(db);
    const { rows } = await db.query(`SELECT DISTINCT ON (lower(email)) name, email FROM org_people WHERE lower(email) = ANY($1::text[])`, [emails]);
    res.json({ emails, persone: emails.map(e => rows.find(r => r.email.toLowerCase() === e) || { name: e, email: e }), can_edit: Boolean(isAdmin(req)) });
  });
  app.put('/api/it/team', async (req, res) => {
    if (!isAdmin(req)) throw new HttpError(403, 'Il gruppo IT lo cambiano gli amministratori');
    const emails = [...new Set((Array.isArray(req.body?.emails) ? req.body.emails : []).map(e => String(e).trim().toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+$/.test(e)))].slice(0, 50);
    await saveSetting(db, 'it.team', emails, req.user.id);
    res.json({ emails });
  });

  // ── dispositivi per persona ───────────────────────────────────────────────────────────────────────────────
  app.get('/api/it/dispositivi', team, async (req, res) => {
    const { rows } = await db.query(`SELECT d.*, o.name AS persona_org FROM it_dispositivi d
      LEFT JOIN LATERAL (SELECT name FROM org_people WHERE lower(email) = lower(d.persona_email) AND d.persona_email <> '' LIMIT 1) o ON true
      ORDER BY (d.persona_email = '') DESC, lower(COALESCE(o.name, d.persona_nome)), d.origine, lower(d.nome)`);
    const { rows: people } = await db.query(`SELECT DISTINCT ON (lower(email)) name, email FROM org_people WHERE email IS NOT NULL AND email <> '' ORDER BY lower(email), name`);
    res.json({ atera: { configured: atera.configured() || Boolean(ateraFetch) }, dispositivi: rows, persone: people.sort((a, b) => a.name.localeCompare(b.name, 'it')) });
  });

  const devFields = ['nome', 'tipo', 'sistema', 'numero_serie', 'persona_email', 'persona_nome', 'garanzia_fino', 'consegnato_il', 'restituito_il', 'note'];
  const devData = b => Object.fromEntries(devFields.filter(k => k in b).map(k => [k, ['garanzia_fino', 'consegnato_il', 'restituito_il'].includes(k) ? (b[k] || null) : String(b[k] ?? '').slice(0, 500)]));

  app.post('/api/it/dispositivi', team, async (req, res) => {
    const d = devData(req.body || {});
    if (!d.nome) throw new HttpError(400, 'Che accessorio è?');
    const cols = Object.keys(d);
    const { rows: [row] } = await db.query(`INSERT INTO it_dispositivi (origine, ${cols.join(', ')}, updated_by) VALUES ('manuale', ${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING *`,
      [...Object.values(d), req.user.id]);
    res.status(201).json(row);
  });

  // I dispositivi di Atera si legano a una persona; nome, sistema e numero di serie li scrive Atera.
  app.patch('/api/it/dispositivi/:id', team, async (req, res) => {
    const { rows: [cur] } = await db.query('SELECT * FROM it_dispositivi WHERE id = $1', [Number(req.params.id)]);
    if (!cur) throw new HttpError(404, 'Dispositivo non trovato');
    const d = devData(req.body || {});
    if (cur.origine === 'atera') for (const k of ['nome', 'sistema', 'numero_serie']) delete d[k];
    const keys = Object.keys(d);
    if (!keys.length) return res.json(cur);
    const { rows: [row] } = await db.query(`UPDATE it_dispositivi SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${keys.length + 2} WHERE id = $1 RETURNING *`,
      [cur.id, ...Object.values(d), req.user.id]);
    res.json(row);
  });

  app.delete('/api/it/dispositivi/:id', team, async (req, res) => {
    const { rowCount } = await db.query(`DELETE FROM it_dispositivi WHERE id = $1 AND origine = 'manuale'`, [Number(req.params.id)]);
    if (!rowCount) throw new HttpError(404, 'Si tolgono solo gli accessori scritti a mano');
    res.json({ ok: true });
  });

  // «Aggiorna da Atera»: legge gli agenti e li lega alla persona dall'utente collegato (dominio\nome o email).
  app.post('/api/it/dispositivi/atera', team, async (req, res) => {
    let agents;
    try { agents = await atera.fetchAgents(ateraFetch ? { doFetch: ateraFetch, key: 'test' } : {}); } catch (e) { throw new HttpError(502, e.message); }
    const { rows: people } = await db.query(`SELECT name, email FROM org_people WHERE email IS NOT NULL AND email <> ''`);
    const byLocal = new Map(people.map(p => [p.email.toLowerCase().split('@')[0], p]));
    const byEmail = new Map(people.map(p => [p.email.toLowerCase(), p]));
    let nuovi = 0, aggiornati = 0, legati = 0;
    for (const a of agents) {
      const d = atera.agentToDevice(a);
      if (!d.external_id) continue;
      const u = d.ultimo_utente.toLowerCase();
      const local = u.includes('\\') ? u.split('\\').pop() : u.split('@')[0];
      const person = byEmail.get(u) || byLocal.get(local) || byLocal.get(local.replace(/\s+/g, '.')) || null;
      const { rows: [cur] } = await db.query(`SELECT id, persona_email FROM it_dispositivi WHERE origine = 'atera' AND external_id = $1`, [d.external_id]);
      const email = cur?.persona_email || person?.email || '';
      if (!cur?.persona_email && person) legati++;
      if (cur) {
        await db.query(`UPDATE it_dispositivi SET nome = $2, tipo = $3, sistema = $4, numero_serie = $5, ultimo_utente = $6, ultimo_contatto = $7,
          persona_email = $8, note = CASE WHEN note = '' THEN $9 ELSE note END, updated_at = now() WHERE id = $1`,
          [cur.id, d.nome, d.tipo, d.sistema, d.numero_serie, d.ultimo_utente, d.ultimo_contatto, email, d.modello]);
        aggiornati++;
      } else {
        await db.query(`INSERT INTO it_dispositivi (origine, external_id, nome, tipo, sistema, numero_serie, ultimo_utente, ultimo_contatto, persona_email, note)
          VALUES ('atera', $1, $2, $3, $4, $5, $6, $7, $8, $9)`, [d.external_id, d.nome, d.tipo, d.sistema, d.numero_serie, d.ultimo_utente, d.ultimo_contatto, email, d.modello]);
        nuovi++;
      }
    }
    res.json({ letti: agents.length, nuovi, aggiornati, legati });
  });
}

module.exports = { registerItKb };
