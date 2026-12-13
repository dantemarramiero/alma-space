// «Dashboard commerciale» del responsabile (ALM2-159, canvas YRYX2NFkvSV8CF83HDnMmh approvato da Dante il 12/12/2026).
// Prende il posto di «La mia settimana»: cinque domande, ognuna con un numero, uno stato (ok · todo · late) e il dettaglio.
// Qui i quattro riquadri nuovi: Radar, Obiettivi, Opportunità e Da aggiungere al CRM. Incontri senza note, esiti, lead
// senza passo e Nuovi business restano in GET /api/crm/settimana (lo usa anche Alma).
const { HttpError, v } = require('../lib/http');
const { loadSettings, managerOf } = require('../lib/crm-commerciale');
const PROC = require('../lib/crm-procedura');
const S = require('../lib/crm-scrivo');

const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const daysSince = at => (at ? Math.max(0, Math.floor((Date.now() - new Date(at).getTime()) / 864e5)) : null);
const iso = x => (x ? (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10) : null);
const ADD_MONTHS = 3; // persone della posta: scambi degli ultimi 3 mesi
const MEET_DAYS = 60; // persone degli incontri: ultimi 60 giorni

function registerCrmDashboard(app, { db }) {
  // ── 1 · Radar: le pre-opportunità delle mie BU, prese, scartate e da decidere ─────────────────────────────
  async function radarBox(bus, days, labels) {
    if (!bus.length) return { bus: [], state: 'none' };
    const month = todayRome().slice(0, 7);
    const { from, to } = PROC.monthRange(month);
    const [{ rows: [m] }, { rows: open }] = await Promise.all([
      db.query(`SELECT count(*) FILTER (WHERE status IN ('interessa', 'boss'))::int AS taken,
                       count(*) FILTER (WHERE status IN ('scartato', 'gara_scartata'))::int AS discarded,
                       count(*)::int AS arrived
                  FROM crm_signals WHERE NOT to_gare AND bu = ANY($1::text[]) AND created_at >= $2::date AND created_at < $3::date`, [bus, from, to]),
      db.query(`SELECT g.id, g.title, g.entity, g.amount, g.stage, g.score, g.bu, g.created_at, s.name AS subject_name
                  FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id
                 WHERE g.status = 'nuovo' AND NOT g.to_gare AND g.bu = ANY($1::text[])
                 ORDER BY g.created_at LIMIT 200`, [bus]),
    ]);
    const list = open.map(g => {
      const d = daysSince(g.created_at);
      return { id: g.id, title: g.title, entity: g.subject_name || g.entity || '', amount: g.amount != null ? Number(g.amount) : null, stage: g.stage || '',
        score: g.score, bu: g.bu, bu_label: labels(g.bu), days: d, late: d > days };
    });
    const late = list.filter(g => g.late).length;
    return {
      bus: bus.map(b => ({ key: b, label: labels(b) })), month, days,
      arrived: m.arrived, taken: m.taken, discarded: m.discarded, pending: list.length, late,
      first: list[0] || null, list,
      state: late ? 'late' : list.length ? 'todo' : 'ok',
    };
  }

  // ── 2 · Obiettivi: clienti e progettisti che seguo, nel loro ritmo o no ─────────────────────────────────
  async function objectivesBox(userId) {
    const ob = app.locals.crmObiettivi;
    const list = ob ? await ob.mineFor(userId) : [];
    const count = (kind, pred) => list.filter(o => (!kind || o.kind === kind) && pred(o)).length;
    const ok = o => o.state === 'ok';
    const order = { late: 0, step: 1, ok: 2 };
    const rows = list.map(o => ({ id: o.id, subject_id: o.subject_id, name: o.subject_name, kind: o.kind, state: o.state, days: o.days, rhythm_days: o.rhythm_days,
      next_step: o.next_step || '', next_step_date: iso(o.next_step_date) }))
      .sort((a, b) => order[a.state] - order[b.state] || (b.days ?? 1e6) - (a.days ?? 1e6));
    const late = count('', o => o.state === 'late');
    const step = count('', o => o.state === 'step');
    return {
      total: list.length, ok: count('', ok), late, step,
      cli: { n: count('cliente', () => true), ok: count('cliente', ok) }, pro: { n: count('progettista', () => true), ok: count('progettista', ok) },
      first: rows.find(o => o.state !== 'ok') || null, list: rows,
      state: !list.length ? 'none' : late || step ? 'todo' : 'ok',
    };
  }

  // ── 3 · Opportunità: i miei progetti del CRM, in movimento o fermi, e le prese dal radar senza progetto ───────
  async function opportunitiesBox(userId, days) {
    const pr = app.locals.crmProgetti;
    const list = pr ? await pr.mine(userId) : [];
    const today = todayRome();
    const rows = list.map(p => {
      const state = !p.next || !p.next.due_date ? 'nostep' : p.next.due_date < today ? 'late' : 'moving';
      return { id: p.id, name: p.name, entity: p.source?.entity || '', amount: p.source?.amount ?? p.goal?.value ?? null, state, next: p.next };
    });
    const order = { late: 0, nostep: 1, moving: 2 };
    rows.sort((a, b) => order[a.state] - order[b.state] || String(a.next?.due_date || '').localeCompare(String(b.next?.due_date || '')));
    const taken = await PROC.myTakenWithoutProject(db, userId, 0);
    const n = st => rows.filter(r => r.state === st).length;
    return {
      total: rows.length, moving: n('moving'), late: n('late'), nostep: n('nostep'),
      taken_no_project: taken.map(t => ({ id: t.id, title: t.title, entity: t.entity, decided_at: iso(t.decided_at), days: t.days })),
      first: rows.find(r => r.state !== 'moving') || null, list: rows,
      state: !rows.length && !taken.length ? 'none' : n('late') || n('nostep') || taken.some(t => t.days > days) ? 'todo' : 'ok',
    };
  }

  // ── 5 · Da aggiungere al CRM: persone della mia posta e dei miei incontri che nel CRM non ci sono ───────────
  async function addsFor(user) {
    const [{ rows: mail }, { rows: meet }] = await Promise.all([
      // dalla posta: solo chi mi ha scritto e a cui ho risposto (le newsletter e gli avvisi restano fuori)
      db.query(`SELECT p.email, p.name, p.received, p.sent, p.last_at FROM crm_mail_people p
                 WHERE p.user_id = $1 AND p.ignored_at IS NULL AND p.replied AND p.last_at >= now() - ($2 || ' months')::interval
                   AND NOT EXISTS (SELECT 1 FROM crm_contacts c WHERE lower(c.email) = p.email)
                 ORDER BY (p.received + p.sent) DESC, p.last_at DESC LIMIT 200`, [user.id, String(ADD_MONTHS)]),
      // dagli incontri del CRM a cui ero: invitati esterni senza scheda
      db.query(`SELECT lower(a->>'address') AS email, max(COALESCE(a->>'name', '')) AS name, max(m.start_at) AS last_at, count(DISTINCT m.id)::int AS meetings,
                       (array_agg(m.subject ORDER BY m.start_at DESC))[1] AS meeting
                  FROM crm_meetings m CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.attendees, '[]'::jsonb)) a
                 WHERE m.start_at >= now() - make_interval(days => $3) AND m.start_at <= now()
                   AND (m.linked_by = $1 OR lower(m.organizer_address) = lower($2)
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.attendees) x WHERE lower(x->>'address') = lower($2)))
                   AND COALESCE(a->>'address', '') LIKE '%@%' AND lower(a->>'address') <> lower($2)
                   AND NOT EXISTS (SELECT 1 FROM crm_contacts c WHERE lower(c.email) = lower(a->>'address'))
                   AND NOT EXISTS (SELECT 1 FROM crm_mail_people p WHERE p.user_id = $1 AND p.email = lower(a->>'address') AND p.ignored_at IS NOT NULL)
                 GROUP BY 1 ORDER BY max(m.start_at) DESC LIMIT 100`, [user.id, user.email || '', MEET_DAYS]).catch(() => ({ rows: [] })),
    ]);
    const own = S.domainOf(user.email || '');
    const internal = d => !d || d === own || d === 'almacis.it';
    const people = [];
    for (const p of mail) if (!internal(S.domainOf(p.email)) && !S.isAuto(p.email)) people.push({ email: p.email, name: p.name, source: 'posta', emails: p.received + p.sent, received: p.received, sent: p.sent, last_at: p.last_at });
    for (const p of meet) {
      if (internal(S.domainOf(p.email)) || S.isAuto(p.email) || people.some(x => x.email === p.email)) continue;
      people.push({ email: p.email, name: p.name, source: 'incontri', meetings: p.meetings, meeting: p.meeting, last_at: p.last_at, received: 0, sent: 0 });
    }
    const byDomain = await S.subjectsByDomain(db, people.map(p => S.domainOf(p.email)));
    for (const p of people) {
      p.company = S.companyOf(p.email, byDomain);
      // «asl.pe.it» darebbe «Pe»: con un nome di due o tre lettere si mostra il dominio
      if (p.company.kind === 'nuova' && String(p.company.name || '').length <= 3) p.company.name = p.company.domain;
    }
    // aziende nuove: i domini di lavoro di queste persone che nel CRM non ci sono
    const companies = new Map();
    for (const p of people) {
      if (p.company.kind !== 'nuova') continue;
      const c = companies.get(p.company.domain) || { domain: p.company.domain, name: p.company.name, people: 0, source: p.source, last_at: p.last_at };
      c.people++;
      companies.set(p.company.domain, c);
    }
    const list = [...people.map(p => ({ type: 'persona', ...p })), ...[...companies.values()].map(c => ({ type: 'azienda', ...c }))]
      .sort((a, b) => new Date(b.last_at || 0) - new Date(a.last_at || 0));
    return { n: list.length, people: people.length, companies: companies.size, list: list.slice(0, 60), state: list.length ? 'todo' : 'ok' };
  }

  app.get('/api/crm/dashboard', async (req, res) => {
    let userId = req.user.id;
    if (req.query.user && Number(req.query.user) !== userId) {
      if (!req.crm.admin) throw new HttpError(403, 'La dashboard di un altro la vede solo la direzione');
      userId = v.int(req.query.user, 'Persona', { min: 1 });
    }
    const [settings, { rows: users }, { rows: asa }] = await Promise.all([loadSettings(db), db.query('SELECT id, name, email FROM users'), db.query('SELECT key, label FROM crm_asa')]);
    const me = users.find(u => u.id === userId);
    if (!me) throw new HttpError(404, 'Persona non trovata');
    const bus = Object.entries(settings.profiles || {}).filter(([, p]) => managerOf(p, users)?.id === userId).map(([k]) => k);
    const labels = k => asa.find(a => a.key === k)?.label || k;
    const days = PROC.decideDays(settings);
    const [radar, objectives, opportunities, adds] = await Promise.all([
      radarBox(bus, days, labels), objectivesBox(userId), opportunitiesBox(userId, days),
      // la posta è di chi la guarda: la direzione che apre la dashboard di un altro non vede i suoi corrispondenti
      userId === req.user.id ? addsFor(me) : Promise.resolve({ n: 0, people: 0, companies: 0, list: [], state: 'private' }),
    ]);
    res.json({ user: { id: me.id, name: me.name }, today: todayRome(), admin: Boolean(req.crm.admin), radar, objectives, opportunities, adds });
  });

  // «Ignora» un suggerimento: una persona, o tutte quelle di un'azienda nuova. Non torna più, né qui né in «Mi scrivo».
  app.post('/api/crm/dashboard/ignora', async (req, res) => {
    const b = req.body || {};
    let emails = [];
    if (b.domain) {
      const d = String(b.domain).trim().toLowerCase();
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw new HttpError(400, 'Dominio non valido');
      emails = (await addsFor({ id: req.user.id, email: req.user.email })).list.filter(x => x.type === 'persona' && S.domainOf(x.email) === d).map(x => ({ email: x.email, name: x.name }));
    } else {
      const e = String(b.email || '').trim().toLowerCase();
      if (!/^[^\s"@]+@[^\s"@]+\.[^\s"@]+$/.test(e) || e.length > 320) throw new HttpError(400, 'Email non valida');
      emails = [{ email: e, name: v.text(b.name, 'Nome', { max: 200 }) || '' }];
    }
    for (const x of emails) {
      await db.query(`INSERT INTO crm_mail_people (user_id, email, name, ignored_at) VALUES ($1, $2, $3, now())
                      ON CONFLICT (user_id, email) DO UPDATE SET ignored_at = now()`, [req.user.id, x.email, x.name]);
    }
    res.json({ ignored: emails.length });
  });

  // ── ALM2-162 · vista della direzione: «La squadra» (canvas YRYX2NFkvSV8CF83HDnMmh, tavole F e G) ────────────────────
  // incontri collegati al CRM degli ultimi 30 giorni senza nota, di una persona (stessa regola di «Incontri senza note»)
  async function missingNotesFor(user) {
    const { rows } = await db.query(
      `SELECT m.id, m.subject, m.end_at FROM crm_meetings m
        WHERE m.end_at < now() AND m.end_at >= now() - interval '30 days'
          AND EXISTS (SELECT 1 FROM crm_meeting_links L WHERE L.meeting_id = m.id AND NOT L.removed)
          AND NOT EXISTS (SELECT 1 FROM crm_notes n WHERE n.meeting_id = m.id AND n.deleted_at IS NULL)
          AND (m.linked_by = $1 OR lower(m.organizer_address) = lower($2)
               OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.attendees) a WHERE lower(a->>'address') = lower($2)))
        ORDER BY m.end_at LIMIT 50`, [user.id, user.email || '']);
    return rows.map(m => ({ id: m.id, subject: m.subject || 'Incontro', days: daysSince(m.end_at) }));
  }
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);

  // i tre numeri dell'azienda, con il mese prima
  async function companyBox(days, labels) {
    const today = todayRome();
    const month = today.slice(0, 7);
    const { from, to, prev } = PROC.monthRange(month);
    const prevFrom = `${prev}-01`;
    const prevEnd = new Date(Date.parse(`${from}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
    const ob = app.locals.crmObiettivi;
    const pr = app.locals.crmProgetti;
    const [{ rows: [r] }, { rows: [rp] }, { rows: lateBus }, objs, projs, { rows: [tk] }, { rows: [opPrev] }] = await Promise.all([
      db.query(`SELECT count(*)::int AS arrived,
                       count(*) FILTER (WHERE status IN ('interessa', 'boss'))::int AS taken,
                       count(*) FILTER (WHERE status IN ('scartato', 'gara_scartata'))::int AS discarded,
                       count(*) FILTER (WHERE status = 'nuovo')::int AS pending
                  FROM crm_signals WHERE NOT to_gare AND created_at >= $1::date AND created_at < $2::date`, [from, to]),
      // mese prima: arrivate nel mese e decise entro la sua fine
      db.query(`SELECT count(*)::int AS arrived,
                       count(*) FILTER (WHERE status <> 'nuovo' AND decided_at < $2::date)::int AS decided
                  FROM crm_signals WHERE NOT to_gare AND created_at >= $1::date AND created_at < $2::date`, [prevFrom, from]),
      db.query(`SELECT bu, count(*)::int AS n FROM crm_signals WHERE status = 'nuovo' AND NOT to_gare
                 AND created_at < now() - make_interval(days => $1) GROUP BY bu ORDER BY n DESC`, [days]),
      ob ? ob.activeAll() : [],
      pr ? pr.all() : [],
      db.query(`SELECT count(*)::int AS n FROM crm_signals WHERE status = 'interessa' AND project_id IS NULL AND NOT to_gare`),
      // opportunità a fine mese prima: una stima, perché i compiti non tengono il giorno in cui sono stati chiusi
      // (un compito con updated_at dopo quel giorno lo consideriamo ancora aperto allora)
      db.query(`SELECT count(*)::int AS total,
                       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM tickets t WHERE t.project_id = p.id AND t.due_date >= $1::date
                          AND t.created_at < ($1::date + 1) AND (t.status <> 'done' OR t.updated_at >= ($1::date + 1))))::int AS moving
                  FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived' AND p.created_at < ($1::date + 1)
                   AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)`, [prevEnd]),
    ]);
    const n = (list, f) => list.filter(f).length;
    const prevObj = objs.filter(o => o.existed_prev);
    const ops = projs.map(p => (!p.next || !p.next.due_date ? 'nostep' : String(p.next.due_date).slice(0, 10) < today ? 'late' : 'moving'));
    return {
      month, prev,
      radar: { arrived: r.arrived, taken: r.taken, discarded: r.discarded, pending: r.pending, pct: pct(r.taken + r.discarded, r.arrived), prev_pct: pct(rp.decided, rp.arrived),
        late: lateBus.reduce((a, x) => a + x.n, 0), late_bus: lateBus.map(x => labels(x.bu)), days },
      objectives: { total: objs.length, ok: n(objs, o => o.state === 'ok'), step: n(objs, o => o.state === 'step'), late: n(objs, o => o.late),
        cli: { n: n(objs, o => o.kind === 'cliente'), ok: n(objs, o => o.kind === 'cliente' && !o.late) }, pro: { n: n(objs, o => o.kind === 'progettista'), ok: n(objs, o => o.kind === 'progettista' && !o.late) },
        // «nel ritmo» = sentito in tempo e con un passo (come nella dashboard del responsabile); per il mese prima il passo non si sa, conta solo il ritmo
        pct: pct(n(objs, o => o.state === 'ok'), objs.length), prev_pct: pct(n(prevObj, o => !o.late_prev), prevObj.length), stuck: objs.filter(o => o.late) },
      opportunities: { total: ops.length, moving: n(ops, s => s === 'moving'), late: n(ops, s => s === 'late'), nostep: n(ops, s => s === 'nostep'), taken_no_project: tk.n,
        pct: pct(n(ops, s => s === 'moving'), ops.length), prev_pct: pct(opPrev.moving, opPrev.total), estimate_prev: true },
    };
  }

  app.get('/api/crm/dashboard/squadra', async (req, res) => {
    if (!req.crm.admin) throw new HttpError(403, 'La squadra la vede solo la direzione');
    const [settings, { rows: users }, { rows: asa }] = await Promise.all([loadSettings(db), db.query('SELECT id, name, email FROM users'), db.query('SELECT key, label FROM crm_asa')]);
    const labels = k => asa.find(a => a.key === k)?.label || k;
    const days = PROC.decideDays(settings);
    // la squadra: i responsabili di BU (Impostazioni → Profili BU), con le loro BU
    const team = new Map();
    for (const [bu, p] of Object.entries(settings.profiles || {})) {
      const m = managerOf(p, users);
      if (!m) continue;
      if (!team.has(m.id)) team.set(m.id, { user: m, bus: [] });
      team.get(m.id).bus.push(bu);
    }
    const [company, people] = await Promise.all([
      companyBox(days, labels),
      Promise.all([...team.values()].map(async ({ user, bus }) => {
        const [radar, objectives, opportunities, meetings] = await Promise.all([radarBox(bus, days, labels), objectivesBox(user.id), opportunitiesBox(user.id, days), missingNotesFor(user)]);
        const meetState = meetings.length ? 'todo' : 'ok';
        const states = [radar.state, objectives.state, opportunities.state, meetState].filter(s => s !== 'none');
        return {
          id: user.id, name: user.name, bus: bus.map(labels),
          radar: { pending: radar.pending, late: radar.late, state: radar.state, list: radar.list.slice(0, 5) },
          objectives: { total: objectives.total, ok: objectives.ok, late: objectives.late, step: objectives.step, state: objectives.state },
          opportunities: { total: opportunities.total, stalled: opportunities.late + opportunities.nostep, late: opportunities.late, nostep: opportunities.nostep, state: opportunities.state,
            list: opportunities.list.filter(p => p.state !== 'moving').slice(0, 5) },
          meetings: { n: meetings.length, state: meetState, list: meetings.slice(0, 3) },
          points: states.filter(s => s === 'ok').length, of: states.length,
        };
      })),
    ]);
    const weight = p => (p.of - p.points) * 100 + p.radar.late * 3 + p.objectives.late * 2 + p.opportunities.late * 2 + p.meetings.n;
    people.sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name, 'it'));
    for (const p of people) p.state = p.points === p.of ? 'ok' : [p.radar, p.objectives].some(x => x.state === 'late') || p.points === 0 ? 'late' : 'todo';

    // «Da guardare per primi»: il caso più vecchio di ogni tipo, poi i più vecchi in assoluto, fino a 5
    const cand = [];
    for (const p of people) {
      for (const g of p.radar.list) cand.push({ kind: 'radar', title: g.title, days: g.days, late: g.late, meta: `arrivato ${g.days === 1 ? 'ieri' : `${g.days} giorni fa`}, nessuno ha deciso`, who: p.name, who_id: p.id, signal_id: g.id });
      for (const o of p.opportunities.list) {
        const dd = o.state === 'late' && o.next?.due_date ? daysSince(o.next.due_date) : null;
        cand.push({ kind: 'opportunita', title: o.name, days: dd ?? 0, late: o.state === 'late', meta: o.state === 'late' ? `passo scaduto da ${dd} giorni` : 'nessun passo in agenda', who: p.name, who_id: p.id, project_id: o.id });
      }
      for (const m of p.meetings.list) cand.push({ kind: 'incontro', title: m.subject, days: m.days, late: m.days > 7, meta: `nessuna nota da ${m.days} giorni`, who: p.name, who_id: p.id, meeting_id: m.id });
    }
    for (const o of company.objectives.stuck) {
      // mai sentito: conta da quando l'obiettivo c'è
      cand.push({ kind: 'obiettivo', title: `${o.subject_name} (${o.kind})`, days: o.days ?? daysSince(o.decided_at || o.created_at) ?? 0, late: true,
        meta: o.days == null ? `mai sentito, ritmo ${o.rhythm_days}` : `nessun contatto da ${o.days} giorni, ritmo ${o.rhythm_days}`, who: o.owner_name || 'Senza responsabile', who_id: o.owner_id, subject_id: o.subject_id });
    }
    cand.sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
    const first = [];
    for (const k of ['radar', 'obiettivo', 'opportunita', 'incontro']) { const c = cand.find(x => x.kind === k); if (c) first.push(c); }
    for (const c of cand) { if (first.length >= 5) break; if (!first.includes(c)) first.push(c); }
    first.sort((a, b) => Number(b.late) - Number(a.late) || (b.days ?? 0) - (a.days ?? 0));
    delete company.objectives.stuck;
    res.json({ today: todayRome(), company, people, first: first.slice(0, 5) });
  });

  // ── ALM2-163 · il dettaglio di una scheda in alto della squadra (tavola J): tutta l'azienda, per responsabile ─────────
  // Ogni voce ha «f» = la voce di legenda a cui appartiene, così il riquadro si apre già filtrato.
  const VOCI = ['radar', 'obiettivi', 'opportunita'];
  app.get('/api/crm/dashboard/squadra/voce', async (req, res) => {
    if (!req.crm.admin) throw new HttpError(403, 'La squadra la vede solo la direzione');
    const k = String(req.query.k || '');
    if (!VOCI.includes(k)) throw new HttpError(400, 'Voce non valida');
    const [settings, { rows: users }, { rows: asa }] = await Promise.all([loadSettings(db), db.query('SELECT id, name, email FROM users'), db.query('SELECT key, label FROM crm_asa')]);
    const labels = b => asa.find(a => a.key === b)?.label || b;
    const groups = new Map();
    const put = (id, name, item) => {
      const key = id || 0;
      if (!groups.has(key)) groups.set(key, { id: id || null, name: name || 'Senza responsabile', bus: [], items: [] });
      groups.get(key).items.push(item);
      return groups.get(key);
    };
    if (k === 'radar') {
      // le stesse del numero in alto: arrivate nel mese, prese · scartate · da decidere
      const days = PROC.decideDays(settings);
      const { from, to } = PROC.monthRange(todayRome().slice(0, 7));
      const { rows } = await db.query(`SELECT g.id, g.title, g.entity, g.amount, g.bu, g.status, g.score, g.created_at, s.name AS subject_name
          FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id
         WHERE NOT g.to_gare AND g.created_at >= $1::date AND g.created_at < $2::date ORDER BY g.created_at`, [from, to]);
      const mgr = {};
      for (const [bu, p] of Object.entries(settings.profiles || {})) mgr[bu] = managerOf(p, users);
      for (const g of rows) {
        const m = mgr[g.bu];
        const f = ['interessa', 'boss'].includes(g.status) ? 'taken' : ['scartato', 'gara_scartata'].includes(g.status) ? 'discarded' : g.status === 'nuovo' ? 'pending' : null;
        if (!f) continue;
        const d = daysSince(g.created_at);
        const grp = put(m?.id, m?.name, { id: g.id, f, title: g.title, entity: g.subject_name || g.entity || '', amount: g.amount != null ? Number(g.amount) : null,
          score: g.score, bu_label: labels(g.bu), days: d, late: f === 'pending' && d > days });
        if (!grp.bus.includes(labels(g.bu))) grp.bus.push(labels(g.bu));
      }
    } else if (k === 'obiettivi') {
      const ob = app.locals.crmObiettivi;
      for (const o of ob ? await ob.activeAll() : []) {
        put(o.owner_id, o.owner_name, { subject_id: o.subject_id, f: o.state === 'ok' ? 'ok' : o.state === 'step' ? 'step' : 'late', name: o.subject_name, kind: o.kind,
          days: o.days, rhythm_days: o.rhythm_days, next_step: o.next_step || '', next_step_date: iso(o.next_step_date) });
      }
    } else {
      const pr = app.locals.crmProgetti;
      const today = todayRome();
      for (const p of pr ? await pr.all() : []) {
        const f = !p.next || !p.next.due_date ? 'nostep' : String(p.next.due_date).slice(0, 10) < today ? 'late' : 'moving';
        put(p.owner_id, p.owner_name, { id: p.id, f, name: p.name, entity: p.source?.entity || '', amount: p.source?.amount ?? p.goal?.value ?? null, next: p.next });
      }
      const { rows } = await db.query(`SELECT g.id, g.title, g.entity, g.decided_at, g.decided_by FROM crm_signals g
         WHERE g.status = 'interessa' AND g.project_id IS NULL AND NOT g.to_gare ORDER BY g.decided_at`);
      for (const t of rows) put(t.decided_by, users.find(u => u.id === t.decided_by)?.name, { id: t.id, f: 'taken', title: t.title, entity: t.entity || '', decided_at: iso(t.decided_at), days: daysSince(t.decided_at) });
    }
    // prima chi ha più voci che non vanno; a pari, per nome
    const bad = { radar: ['pending'], obiettivi: ['late', 'step'], opportunita: ['late', 'nostep', 'taken'] }[k];
    const list = [...groups.values()].map(g => ({ ...g, bad: g.items.filter(x => bad.includes(x.f)).length }))
      .sort((a, b) => b.bad - a.bad || a.name.localeCompare(b.name, 'it'));
    res.json({ k, today: todayRome(), groups: list });
  });

  return { addsFor };
}

module.exports = { registerCrmDashboard };
