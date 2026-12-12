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
    res.json({ user: { id: me.id, name: me.name }, today: todayRome(), radar, objectives, opportunities, adds });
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

  return { addsFor };
}

module.exports = { registerCrmDashboard };
