// Obiettivi del responsabile (ALM2-148): pagina «Obiettivi», proposta, approvazione della direzione, ritmo, toglierli col motivo.
// I conti stanno in lib/crm-obiettivi.js.
const { HttpError, v } = require('../lib/http');
const { loadSettings, managerOf } = require('../lib/crm-commerciale');
const { KINDS, OPEN_SELECT, rulesOf, enrich, effortEvents, todayRome, prevMonth, monthOf } = require('../lib/crm-obiettivi');

const REMOVE_REASONS = ['Conquistato', 'Non interessa più', 'Ha cambiato studio o azienda', 'Lo segue un altro', 'Altro'];

function registerCrmObiettivi(app, { db, notifier = null }) {
  const people = async () => (await db.query('SELECT id, name FROM users')).rows;
  // le BU di cui uno è responsabile (profili BU nelle impostazioni del CRM)
  const busOf = (settings, users, userId) => Object.entries(settings.profiles || {}).filter(([, p]) => managerOf(p, users)?.id === userId).map(([k]) => k);
  const canManage = (req, o, myBus) => req.crm.admin || o.owner_id === req.user.id || o.proposed_by === req.user.id || (o.bu && myBus.includes(o.bu));
  async function one(id) {
    const { rows: [o] } = await db.query('SELECT * FROM crm_objectives WHERE id = $1', [id]);
    if (!o) throw new HttpError(404, 'Obiettivo non trovato');
    return o;
  }

  // GET /api/crm/obiettivi?scope=mine|all|<bu>  (tavola A)
  app.get('/api/crm/obiettivi', async (req, res) => {
    const [settings, users, { rows: labels }] = await Promise.all([loadSettings(db), people(), db.query('SELECT key, label FROM crm_asa')]);
    const rules = rulesOf(settings);
    const myBus = busOf(settings, users, req.user.id);
    const scope = String(req.query.scope || 'mine');
    let where = '', params = [];
    if (scope === 'all') {
      if (!req.crm.admin) throw new HttpError(403, 'Tutte le BU le vede la direzione');
    } else if (scope !== 'mine') {
      if (!req.crm.admin && !myBus.includes(scope)) throw new HttpError(403, 'Vedi gli obiettivi delle BU di cui sei responsabile');
      where = ' AND o.bu = $1'; params = [scope];
    } else { where = ' AND o.owner_id = $1'; params = [req.user.id]; }
    const { rows } = await db.query(`${OPEN_SELECT}${where} ORDER BY lower(s.name)`, params);
    const today = todayRome();
    const list = await enrich(db, rows, { today });
    const active = list.filter(o => o.status === 'attivo');
    const inPrev = active.filter(o => o.existed_prev);
    const sum = (arr, k) => arr.reduce((n, o) => n + o[k].total, 0);
    const radar = await radarPicks(scope, req.user.id, today, req.crm.admin); // ALM2-186: quarta area, le opportunità scelte dal Radar
    const split = arr => ({ incontri: arr.reduce((n, o) => n + o.effort.incontri, 0), email: arr.reduce((n, o) => n + o.effort.email, 0),
      passi: arr.reduce((n, o) => n + o.effort.passi + o.effort.note, 0) });
    res.json({
      today, month: monthOf(today), prev: prevMonth(monthOf(today)), scope, rules,
      me: { id: req.user.id, admin: req.crm.admin, bus: myBus.map(k => ({ key: k, label: labels.find(a => a.key === k)?.label || k })) },
      kpis: {
        in_ritmo: { n: active.filter(o => !o.late).length, prev: inPrev.filter(o => !o.late_prev).length },
        da_sentire: { n: active.filter(o => o.late).length, prev: inPrev.filter(o => o.late_prev).length },
        saliti: { n: active.filter(o => o.rel_up).length },
        sforzi: { n: sum(active, 'effort'), prev: sum(active, 'effort_prev'), split: split(active) },
        senza_passo: active.filter(o => o.state === 'step').length,
      },
      blocks: Object.entries(KINDS).map(([kind, label]) => ({ kind, label, max: rules[`obj_max_${kind === 'cliente' ? 'clienti' : 'progettisti'}`],
        rows: list.filter(o => o.kind === kind).sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.subject_name.localeCompare(b.subject_name, 'it')) })),
      radar,
      remove_reasons: REMOVE_REASONS,
    });
  });
  const ORDER = { late: 0, step: 1, proposto: 2, ok: 3 };

  // ALM2-186 (canvas approvato da Dante il 14/12/2026): le opportunità su cui si è detto «Interessa» nel Radar, con la fase
  // verso la gara e il prossimo passo ancora da fare del loro piano d'azione. Miei = decise da me o con un piano mio aperto.
  const COLUMN_TEXT = { programmata: 'Programmata', finanziata: 'Finanziata', progetto: 'Progetto approvato', determina: 'Gara in arrivo', vinta_altri: 'Vinta da altri' };
  // ALM2-195: «miei» anche i progetti di cui sono responsabile; il prossimo passo è il primo compito aperto del progetto
  // (dal 14/12 «Mi interessa» crea il progetto, ALM2-189), altrimenti quello del vecchio piano d'azione.
  const pickWhere = (scope, userId, params) => {
    if (scope === 'mine') {
      params.push(userId);
      return ` AND (g.decided_by = $${params.length} OR pr.owner_id = $${params.length} OR EXISTS (SELECT 1 FROM crm_plans p WHERE p.signal_id = g.id AND p.owner_id = $${params.length} AND p.status <> 'chiuso'))`;
    }
    if (scope !== 'all') { params.push(scope); return ` AND g.bu = $${params.length}`; }
    return '';
  };
  async function radarPicks(scope, userId, today, admin = false) {
    const params = [];
    const where = pickWhere(scope, userId, params);
    const { rows } = await db.query(`SELECT g.id, g.title, g.entity, g.bu, g.stage, g.to_gare, g.amount, g.deadline, g.expected_on, g.decided_by, g.project_id, pr.owner_id AS project_owner,
        s.name AS subject_name, a.label AS bu_label,
        COALESCE((SELECT json_build_object('title', t.title, 'due_date', t.due_date) FROM tickets t WHERE g.project_id IS NOT NULL AND t.project_id = g.project_id AND t.status <> 'done'
          ORDER BY t.due_date NULLS LAST, t.id LIMIT 1),
        (SELECT json_build_object('title', st.title, 'due_date', st.due_date) FROM crm_steps st JOIN crm_plans p ON p.id = st.plan_id
          WHERE p.signal_id = g.id AND p.status <> 'chiuso' AND st.done_at IS NULL ORDER BY st.due_date NULLS LAST, st.sort LIMIT 1)) AS next_step
      FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id LEFT JOIN crm_asa a ON a.key = g.bu LEFT JOIN projects pr ON pr.id = g.project_id
      WHERE g.status = 'interessa' AND g.trashed_at IS NULL${where} ORDER BY g.decided_at DESC NULLS LAST LIMIT 100`, params);
    const tp = [];
    const { rows: [{ n: trashed }] } = await db.query(`SELECT count(*)::int AS n FROM crm_signals g LEFT JOIN projects pr ON pr.id = g.project_id
      WHERE g.trashed_at IS NOT NULL${pickWhere(scope, userId, tp)}`, tp);
    const iso = d => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);
    const list = rows.map(g => {
      const step = g.next_step || null;
      const due = step ? iso(step.due_date) : null;
      return { id: g.id, title: g.title, who: g.subject_name || g.entity || '', bu: g.bu, bu_label: g.bu_label || g.bu || '', project_id: g.project_id,
        can_trash: admin || g.project_owner === userId || (!g.project_owner && g.decided_by === userId),
        phase: g.to_gare ? 'Gara in arrivo' : COLUMN_TEXT[g.stage] || 'Programmata', amount: g.amount != null ? Number(g.amount) : null,
        deadline: iso(g.deadline), expected_on: iso(g.expected_on),
        next_step: step ? { title: step.title, due_date: due, late: Boolean(due && due < today) } : null };
    });
    return { list, late: list.filter(g => g.next_step?.late).length, no_step: list.filter(g => !g.next_step).length, trashed };
  }

  // ── Cestino delle opportunità (ALM2-195, tavola F): niente si cancella, «Rimetti» riporta tutto com'era ──────────────
  async function trashable(req, id) {
    const { rows: [g] } = await db.query(`SELECT g.id, g.title, g.status, g.decided_by, g.project_id, g.trashed_at, g.trashed_prev, pr.owner_id AS project_owner, pr.status AS project_status
      FROM crm_signals g LEFT JOIN projects pr ON pr.id = g.project_id WHERE g.id = $1`, [id]);
    if (!g) throw new HttpError(404, 'Opportunità non trovata');
    if (!(req.crm.admin || g.project_owner === req.user.id || (!g.project_owner && g.decided_by === req.user.id))) {
      throw new HttpError(403, 'La sposta nel cestino il responsabile del progetto o la direzione');
    }
    return g;
  }
  app.post('/api/crm/obiettivi/radar/:id/cestino', async (req, res) => {
    const g = await trashable(req, v.int(req.params.id, 'opportunità', { min: 1 }));
    if (g.trashed_at) return res.json({ ok: true, already: true });
    await db.tx(async q => {
      await q.query(`UPDATE crm_signals SET trashed_at = now(), trashed_by = $2, trashed_prev = $3, status = 'scartato' WHERE id = $1`,
        [g.id, req.user.id, JSON.stringify({ status: g.status, project_status: g.project_status || null })]);
      if (g.project_id) await q.query(`UPDATE projects SET status = 'archived', updated_at = now() WHERE id = $1`, [g.project_id]);
    });
    res.json({ ok: true });
  });
  app.post('/api/crm/obiettivi/radar/:id/rimetti', async (req, res) => {
    const g = await trashable(req, v.int(req.params.id, 'opportunità', { min: 1 }));
    if (!g.trashed_at) return res.json({ ok: true, already: true });
    const prev = g.trashed_prev || {};
    await db.tx(async q => {
      await q.query('UPDATE crm_signals SET trashed_at = NULL, trashed_by = NULL, trashed_prev = NULL, status = $2 WHERE id = $1', [g.id, prev.status || 'interessa']);
      if (g.project_id) await q.query('UPDATE projects SET status = $2, updated_at = now() WHERE id = $1', [g.project_id, prev.project_status || 'active']);
    });
    res.json({ ok: true, project_id: g.project_id });
  });
  // GET /api/crm/obiettivi/cestino?scope=…: le opportunità tolte, con chi e quando (stesso ambito della pagina)
  app.get('/api/crm/obiettivi/cestino', async (req, res) => {
    const scope = String(req.query.scope || 'mine');
    const params = [];
    const where = pickWhere(scope, req.user.id, params);
    const { rows } = await db.query(`SELECT g.id, g.title, g.trashed_at, u.name AS trashed_by_name, a.label AS bu_label, g.decided_by, pr.owner_id AS project_owner, COALESCE(s.name, g.entity, '') AS who
      FROM crm_signals g LEFT JOIN projects pr ON pr.id = g.project_id LEFT JOIN users u ON u.id = g.trashed_by LEFT JOIN crm_asa a ON a.key = g.bu
      LEFT JOIN crm_subjects s ON s.id = g.subject_id
      WHERE g.trashed_at IS NOT NULL${where} ORDER BY g.trashed_at DESC LIMIT 200`, params);
    res.json(rows.map(g => ({ id: g.id, title: g.title, who: g.who, bu_label: g.bu_label || '', trashed_at: g.trashed_at, trashed_by: g.trashed_by_name || '',
      can_restore: req.crm.admin || g.project_owner === req.user.id || (!g.project_owner && g.decided_by === req.user.id) })));
  });

  // l'obiettivo di un'azienda (scheda, tavola B): stato, sforzi per mese, cosa abbiamo fatto, chi lo conosce
  app.get('/api/crm/obiettivi/azienda/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    const { rows } = await db.query(`${OPEN_SELECT} AND o.subject_id = $1`, [id]);
    if (!rows.length) return res.json({ objective: null });
    const [o] = await enrich(db, rows);
    const since = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10);
    const users = await people();
    const log = (await effortEvents(db, [id], since)).sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id).slice(0, 8)
      .map(e => ({ ...e, who_name: users.find(u => u.id === e.who)?.name || '' }));
    const settings = await loadSettings(db);
    res.json({ objective: { ...o, can_manage: canManage(req, o, busOf(settings, users, req.user.id)) }, log, remove_reasons: REMOVE_REASONS,
      why_now: o.kind === 'progettista' ? await whyNow(id) : null });
  });

  // «Perché sentirlo adesso» (tavola B): le opere che progetta (incarichi ANAC, prima quelle ancora da mandare in gara)
  // e i segnali del Radar in cui è il progettista
  async function whyNow(subjectId) {
    const { rows: [s] } = await db.query('SELECT vat, tax_code FROM crm_subjects WHERE id = $1', [subjectId]);
    const cf = [s?.vat, s?.tax_code].map(x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^IT(?=\d{11}$)/, '')).find(Boolean);
    let works = [], toTender = 0, total = 0;
    if (cf) {
      const d = await require('../lib/crm-progettisti').scheda(db, cf, { months: 24 }).catch(() => null);
      if (d) {
        total = d.incarichi; toTender = d.da_bandire;
        const rank = o => (o.dopo?.stato === 'da_bandire' ? 0 : o.dopo?.stato === 'aggiudicata' ? 2 : 1);
        works = [...d.opere].sort((x, y) => rank(x) - rank(y) || String(y.awarded_on).localeCompare(String(x.awarded_on))).slice(0, 3)
          .map(o => ({ object: o.object, sa_name: o.sa_name, amount: o.dopo?.amount ?? null, fee: o.amount, tipo: o.tipo, awarded_on: o.awarded_on,
            stato: o.dopo?.stato || '', impresa: o.dopo?.impresa?.name || '', year: o.dopo?.year || null }));
      }
    }
    const { rows: signals } = await db.query(
      `SELECT g.id, g.title, g.entity, g.status, g.bu, a.label AS bu_label FROM crm_signal_links l JOIN crm_signals g ON g.id = l.signal_id
          LEFT JOIN crm_asa a ON a.key = g.bu
        WHERE l.subject_id = $1 AND l.role LIKE 'progettista%' ORDER BY g.id DESC LIMIT 5`, [subjectId]);
    return { works, to_tender: toTender, total, signals, has_cf: Boolean(cf) };
  }

  // da approvare (direzione): in cima a «La mia settimana»
  app.get('/api/crm/obiettivi/da-approvare', async (req, res) => {
    if (!req.crm.admin) return res.json({ list: [] });
    const { rows } = await db.query(`${OPEN_SELECT} AND o.status = 'proposto' ORDER BY o.created_at`);
    res.json({ list: rows });
  });

  // proporre (tavola C): dal responsabile per sé; la direzione e il responsabile di BU anche per altri. La direzione non ha bisogno di approvazione.
  app.post('/api/crm/obiettivi', async (req, res) => {
    const b = req.body || {};
    const subjectId = v.int(b.subject_id, 'Azienda', { min: 1 });
    const kind = v.oneOf(b.kind, 'Tipo', Object.keys(KINDS));
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    const rules = rulesOf(settings);
    const myBus = busOf(settings, users, req.user.id);
    const ownerId = b.owner_id ? v.int(b.owner_id, 'Chi lo segue', { min: 1 }) : req.user.id;
    const { rows: [s] } = await db.query('SELECT id, name, asa, roles, merged_into FROM crm_subjects WHERE id = $1', [subjectId]);
    if (!s || s.merged_into) throw new HttpError(404, 'Azienda non trovata');
    const bu = b.bu ? String(b.bu) : (s.asa || [])[0] || '';
    if (ownerId !== req.user.id && !req.crm.admin && !(bu && myBus.includes(bu))) throw new HttpError(403, 'Per un altro lo segna la direzione o il responsabile della BU');
    if (!users.some(u => u.id === ownerId)) throw new HttpError(400, 'Persona non trovata');
    const rhythm = b.rhythm_days ? v.int(b.rhythm_days, 'Ritmo di contatto (giorni)', { min: 7, max: 365 }) : rules.obj_rhythm_days;
    const why = v.text(b.why, 'Perché puntiamo su di lui', { max: 600 }) || '';
    const max = rules[`obj_max_${kind === 'cliente' ? 'clienti' : 'progettisti'}`];
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM crm_objectives WHERE owner_id = $1 AND kind = $2 AND status IN ('proposto', 'attivo')", [ownerId, kind]);
    if (n >= max) throw new HttpError(400, `Al massimo ${max} ${KINDS[kind].toLowerCase()} obiettivo a persona: togline uno prima di aggiungerne un altro`);
    const auto = req.crm.admin;
    try {
      const { rows: [o] } = await db.query(
        `INSERT INTO crm_objectives (subject_id, kind, owner_id, bu, rhythm_days, why, status, proposed_by, decided_by, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [subjectId, kind, ownerId, bu, rhythm, why, auto ? 'attivo' : 'proposto', req.user.id, auto ? req.user.id : null, auto ? new Date() : null]);
      res.status(201).json(o);
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, `${s.name} è già un obiettivo`);
      throw e;
    }
  });

  // la direzione approva o dice di no col perché
  app.post('/api/crm/obiettivi/:id/decidi', async (req, res) => {
    if (!req.crm.admin) throw new HttpError(403, 'Approva la direzione');
    const o = await one(v.int(req.params.id, 'id', { min: 1 }));
    if (o.status !== 'proposto') throw new HttpError(400, 'Già deciso');
    const ok = Boolean((req.body || {}).ok);
    const note = v.text((req.body || {}).note, 'Perché', { max: 600 }) || '';
    if (!ok && !note) throw new HttpError(400, 'Scrivi il perché del no');
    const { rows: [r] } = await db.query('UPDATE crm_objectives SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1 RETURNING *',
      [o.id, ok ? 'attivo' : 'rifiutato', req.user.id, note]);
    res.json(r);
  });

  // cambiare ritmo, perché o chi lo segue (alla riunione)
  app.patch('/api/crm/obiettivi/:id', async (req, res) => {
    const o = await one(v.int(req.params.id, 'id', { min: 1 }));
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    const myBus = busOf(settings, users, req.user.id);
    if (!canManage(req, o, myBus)) throw new HttpError(403, 'Lo cambia chi lo segue, il responsabile della BU o la direzione');
    const b = req.body || {};
    const set = {};
    if (b.rhythm_days !== undefined) set.rhythm_days = v.int(b.rhythm_days, 'Ritmo di contatto (giorni)', { min: 7, max: 365 });
    if (b.why !== undefined) set.why = v.text(b.why, 'Perché', { max: 600 }) || '';
    if (b.owner_id !== undefined) {
      if (!req.crm.admin && !(o.bu && myBus.includes(o.bu))) throw new HttpError(403, 'Chi lo segue lo cambia il responsabile della BU o la direzione');
      set.owner_id = v.int(b.owner_id, 'Chi lo segue', { min: 1 });
      if (!users.some(u => u.id === set.owner_id)) throw new HttpError(400, 'Persona non trovata');
    }
    const keys = Object.keys(set);
    if (!keys.length) return res.json(o);
    const { rows: [r] } = await db.query(`UPDATE crm_objectives SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [o.id, ...keys.map(k => set[k])]);
    res.json(r);
  });

  // togliere un obiettivo, sempre col motivo: resta nella storia
  app.post('/api/crm/obiettivi/:id/togli', async (req, res) => {
    const o = await one(v.int(req.params.id, 'id', { min: 1 }));
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    if (!canManage(req, o, busOf(settings, users, req.user.id))) throw new HttpError(403, 'Lo toglie chi lo segue, il responsabile della BU o la direzione');
    const reason = v.text((req.body || {}).reason, 'Motivo', { max: 300 });
    if (!reason) throw new HttpError(400, 'Scrivi il motivo');
    await db.query("UPDATE crm_objectives SET status = 'tolto', removed_reason = $2, removed_by = $3, removed_at = now() WHERE id = $1", [o.id, reason, req.user.id]);
    res.json({ ok: true });
  });

  // per «La mia settimana» e la riunione
  async function silentFor(userId) {
    const { rows } = await db.query(`${OPEN_SELECT} AND o.status = 'attivo' AND o.owner_id = $1`, [userId]);
    return (await enrich(db, rows, { months: 1 })).filter(o => o.late).sort((a, b) => (b.days ?? 1e6) - (a.days ?? 1e6));
  }
  // ALM2-159: tutti i miei obiettivi attivi con lo stato (ok · late · step) per la Dashboard commerciale
  async function mineFor(userId) {
    const { rows } = await db.query(`${OPEN_SELECT} AND o.status = 'attivo' AND o.owner_id = $1`, [userId]);
    return enrich(db, rows, { months: 1 });
  }
  // ALM2-162: tutti gli obiettivi attivi dell'azienda, con lo stato di oggi e quello di fine mese prima
  async function activeAll() {
    const { rows } = await db.query(`${OPEN_SELECT} AND o.status = 'attivo'`);
    return enrich(db, rows, { months: 1 });
  }
  // portafoglio per persona di una BU (o di tutte) e gli obiettivi fermi (tavola D)
  async function portfolio(bu) {
    const { rows } = await db.query(`${OPEN_SELECT} AND o.status = 'attivo'${bu ? ' AND o.bu = $1' : ''}`, bu ? [bu] : []);
    const list = await enrich(db, rows, { months: 1 });
    const by = new Map();
    for (const o of list) {
      const k = o.owner_id || 0;
      if (!by.has(k)) by.set(k, { owner_id: o.owner_id, name: o.owner_name || 'Senza responsabile', cli: 0, cli_ok: 0, pro: 0, pro_ok: 0, late: 0, eff: 0, eff_prev: 0, up: 0 });
      const p = by.get(k);
      if (o.kind === 'cliente') { p.cli++; if (!o.late) p.cli_ok++; } else { p.pro++; if (!o.late) p.pro_ok++; }
      if (o.late) p.late++;
      p.eff += o.effort.total; p.eff_prev += o.effort_prev.total;
      if (o.rel_up) p.up++;
    }
    const people = [...by.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'));
    const tot = people.reduce((t, p) => { for (const k of ['cli', 'cli_ok', 'pro', 'pro_ok', 'late', 'eff', 'eff_prev', 'up']) t[k] += p[k]; return t; },
      { cli: 0, cli_ok: 0, pro: 0, pro_ok: 0, late: 0, eff: 0, eff_prev: 0, up: 0 });
    const stuck = list.filter(o => o.late).sort((a, b) => (b.days ?? 1e6) - (a.days ?? 1e6))
      .map(o => ({ id: o.id, subject_id: o.subject_id, name: o.subject_name, kind: o.kind, owner_id: o.owner_id, owner_name: o.owner_name, days: o.days, rhythm_days: o.rhythm_days,
        next_overdue: o.next_overdue, next_step_date: o.next_step_date }));
    return { people, total: tot, stuck };
  }

  // il lunedì dalle 8 (ora di Roma), insieme all'avviso del Radar: a chi ha obiettivi fuori ritmo, una volta a settimana
  async function remindSilent(now = new Date()) {
    const wd = now.toLocaleDateString('en-GB', { timeZone: 'Europe/Rome', weekday: 'short' });
    const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hour12: false }));
    if (wd !== 'Mon' || hour < 8 || !notifier) return [];
    const week = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    const { rows: owners } = await db.query("SELECT DISTINCT owner_id FROM crm_objectives WHERE status = 'attivo' AND owner_id IS NOT NULL");
    const sent = [];
    for (const { owner_id: uid } of owners) {
      const late = await silentFor(uid);
      if (!late.length) continue;
      const { rowCount } = await db.query('INSERT INTO crm_objective_reminders (week, user_id, n) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [week, uid, late.length]);
      if (!rowCount) continue;
      const names = late.slice(0, 3).map(o => o.short_name || o.subject_name).join(', ');
      await notifier.notify({ userIds: [uid], actorId: null, kind: 'crm',
        body: `Obiettivi da sentire: ${late.length === 1 ? names : `${late.length}, tra cui ${names}`}. Sono fuori dal loro ritmo di contatto: un incontro, una telefonata o un'email questa settimana.`,
        link: '/crm/obiettivi' });
      sent.push({ user_id: uid, n: late.length });
    }
    return sent;
  }
  if (!process.env.NODE_TEST_CONTEXT && notifier) {
    const t = setInterval(() => remindSilent().catch(err => console.warn('[obiettivi] avviso del lunedì', err.message)), 60 * 60 * 1000);
    t.unref?.();
  }

  return { silentFor, mineFor, activeAll, portfolio, remindSilent, REMOVE_REASONS };
}

module.exports = { registerCrmObiettivi };
