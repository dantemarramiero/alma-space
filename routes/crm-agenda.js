// ALM2-164 · «Dalla tua agenda» (canvas PE3us3YMwLcWocFQ9VaYQj, tavole B e C approvate da Dante il 13/12/2026).
// La voce Agenda esce dal menu del CRM: gli incontri e le email degli ultimi 14 giorni arrivano nella Dashboard, uno per uno,
// con quello che c'è da fare su ognuno (nota, persone o aziende nuove, un'opportunità da creare).
// - GET  /api/crm/agenda              l'elenco (solo la propria agenda: la vede solo chi la riceve)
// - POST /api/crm/agenda/ignora       «Non c'entra»: quell'incontro o quella conversazione non tornano più
// - DELETE /api/crm/agenda/ignora     lo annulla (Impostazioni CRM)
// - GET  /api/crm/agenda/ignorati     cosa ho segnato «Non c'entra»
// - POST /api/crm/agenda/aggiungi     persone e azienda nuove nel CRM, e se chiesta un'opportunità (segnale del Radar preso in carico)
// Il collegamento dell'incontro alle schede usa POST /api/crm/calendario/evento/:eid/collega; il progetto nasce con POST /api/crm/lancio.
const { HttpError, v } = require('../lib/http');
const { graph, TIMEZONE } = require('../lib/graph');
const S = require('../lib/crm-scrivo');
const A = require('../lib/crm-agenda');

const DAYS = 14;
const EV_SELECT = 'id,subject,start,end,isAllDay,organizer,attendees,iCalUId,isCancelled,categories,responseStatus,isOrganizer';
const MSG_SELECT = 'id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isDraft';
const EMAIL_RE = /^[^\s"@<>]+@[^\s"@<>]+\.[^\s"@<>]+$/;
const ROLES = ['lead', 'cliente', 'progettista', 'partner', 'fornitore'];

function registerCrmAgenda(app, { db, auth, calFake, mailFake }) {
  const token = async uid => (calFake || mailFake ? 'fake' : auth.graphToken(uid));
  const tz = { Prefer: `outlook.timezone="${TIMEZONE}"` };
  const cal = (t, path) => (calFake ? calFake.graph(t, 'GET', path, {}) : graph(t, 'GET', path, { headers: tz }));
  const mail = (t, path) => (mailFake ? mailFake.graph(t, 'GET', path, {}) : graph(t, 'GET', path));

  async function internalFn() {
    const { rows } = await db.query('SELECT email FROM users WHERE email IS NOT NULL');
    const emails = new Set(rows.map(u => u.email.toLowerCase()));
    const domains = new Set([...emails].map(e => e.split('@')[1]).filter(d => d && !S.isPersonal(d)));
    return a => emails.has(a) || domains.has(S.domainOf(a));
  }

  // legge Outlook (calendario e posta) e il CRM, e prepara l'elenco
  async function agendaFor(user) {
    const t = await token(user.id);
    const now = A.nowRome();
    const from = A.daysBefore(now, DAYS);
    const [evs, inbox, sent] = await Promise.all([
      cal(t, `/me/calendarView?startDateTime=${encodeURIComponent(from)}&endDateTime=${encodeURIComponent(now)}&$select=${EV_SELECT}&$top=250&$orderby=start/dateTime`)
        .catch(err => { if (err.status === 403) return { value: [], denied: 'calendar' }; throw err; }),
      mail(t, `/me/mailFolders/inbox/messages?$select=${MSG_SELECT}&$top=100&$orderby=receivedDateTime desc`).catch(() => ({ value: [] })),
      mail(t, `/me/mailFolders/sentitems/messages?$select=${MSG_SELECT}&$top=100&$orderby=sentDateTime desc`).catch(() => ({ value: [] })),
    ]);
    const events = (evs.value || []).filter(e => !e.isCancelled && !(e.categories || []).some(c => /^Alma Plan/.test(c)) && A.local(e.end?.dateTime) <= now);
    const msgs = [...(inbox.value || []).map(m => ({ ...m, dir: 'in' })), ...(sent.value || []).map(m => ({ ...m, dir: 'out' }))]
      .filter(m => !m.isDraft && String(m.receivedDateTime || m.sentDateTime || '') >= `${from.slice(0, 10)}`);

    const internal = await internalFn();
    const me = String(user.email || '').toLowerCase();
    const all = new Set();
    for (const e of events) for (const p of A.eventPeople(e)) all.add(p.address);
    for (const m of msgs) for (const p of A.msgPeople(m)) all.add(p.address);
    const addresses = [...all].filter(a => a && a !== me);
    const uids = events.map(e => e.iCalUId);
    const convs = [...new Set(msgs.map(m => m.conversationId).filter(Boolean))];
    const [{ rows: contacts }, { rows: meetings }, { rows: projects }, { rows: threads }, { rows: ignored }, { rows: ignoredPeople }] = await Promise.all([
      addresses.length ? db.query(`SELECT c.id, lower(c.email) AS email, trim(concat_ws(' ', c.first_name, c.last_name)) AS name,
                                          (SELECT l.subject_id FROM crm_contact_links l WHERE l.contact_id = c.id ORDER BY l.is_primary DESC, l.id LIMIT 1) AS subject_id,
                                          (SELECT s.name FROM crm_contact_links l JOIN crm_subjects s ON s.id = l.subject_id WHERE l.contact_id = c.id ORDER BY l.is_primary DESC, l.id LIMIT 1) AS subject
                                     FROM crm_contacts c WHERE lower(c.email) = ANY($1::text[])`, [addresses]) : { rows: [] },
      uids.length ? db.query(`SELECT m.id, m.ical_uid, to_char(m.start_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS start_at,
                                     (SELECT count(*)::int FROM crm_notes n WHERE n.meeting_id = m.id AND n.deleted_at IS NULL) AS notes,
                                     (SELECT count(*)::int FROM crm_meeting_links L WHERE L.meeting_id = m.id AND NOT L.removed) AS links
                                FROM crm_meetings m WHERE m.ical_uid = ANY($1::text[])`, [uids]) : { rows: [] },
      uids.length ? db.query(`SELECT pm.ical_uid, to_char(pm.start_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS start_at, p.id, p.name
                                FROM project_meetings pm JOIN projects p ON p.id = pm.project_id WHERE pm.ical_uid = ANY($1::text[]) AND p.status <> 'archived'`, [uids]) : { rows: [] },
      convs.length ? db.query(`SELECT t.conversation_id, t.project_id, p.name FROM crm_mail_threads t LEFT JOIN projects p ON p.id = t.project_id
                                WHERE t.conversation_id = ANY($1::text[])`, [convs]).catch(() => ({ rows: [] })) : { rows: [] },
      db.query('SELECT item_key FROM crm_agenda_ignored WHERE user_id = $1', [user.id]),
      db.query('SELECT email FROM crm_mail_people WHERE user_id = $1 AND ignored_at IS NOT NULL', [user.id]),
    ]);
    const byDomain = await S.subjectsByDomain(db, addresses.map(S.domainOf));
    return A.build({
      events, msgs, me, internal, isAuto: S.isAuto, companyOf: email => S.companyOf(email, byDomain),
      contacts: new Map(contacts.map(c => [c.email, c])), meetings, projects, threads,
      ignored: new Set(ignored.map(r => r.item_key)), ignoredPeople: new Set(ignoredPeople.map(r => r.email)),
      denied: evs.denied || null,
    });
  }

  app.get('/api/crm/agenda', async (req, res) => {
    res.json(await agendaFor(req.user));
  });
  app.locals.crmAgenda = { agendaFor }; // per il riquadro del telefono e per Alma

  app.post('/api/crm/agenda/ignora', async (req, res) => {
    const key = v.text(req.body?.key, 'elemento', { max: 1200, required: true });
    if (!/^(m|c):/.test(key)) throw new HttpError(400, 'Elemento non valido');
    const title = v.text(req.body?.title, 'titolo', { max: 300 }) || '';
    await db.query(`INSERT INTO crm_agenda_ignored (user_id, item_key, title) VALUES ($1, $2, $3) ON CONFLICT (user_id, item_key) DO NOTHING`, [req.user.id, key, title]);
    res.json({ ok: true });
  });
  app.get('/api/crm/agenda/ignorati', async (req, res) => {
    const { rows } = await db.query('SELECT item_key AS key, title, created_at FROM crm_agenda_ignored WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200', [req.user.id]);
    res.json({ items: rows });
  });
  app.delete('/api/crm/agenda/ignora', async (req, res) => {
    const key = v.text(req.body?.key ?? req.query.key, 'elemento', { max: 1200, required: true });
    await db.query('DELETE FROM crm_agenda_ignored WHERE user_id = $1 AND item_key = $2', [req.user.id, key]);
    res.json({ ok: true });
  });

  // ── Aggiungi al CRM (tavola C): persone, azienda e, se chiesta, l'opportunità ───────────────────────────────
  app.post('/api/crm/agenda/aggiungi', async (req, res) => {
    const b = req.body || {};
    const uid = req.user.id;
    const origin = b.source === 'email' ? 'Posta Outlook' : 'Incontri';
    const people = (Array.isArray(b.people) ? b.people : []).slice(0, 40)
      .map(p => ({ email: String(p?.email || '').trim().toLowerCase(), name: String(p?.name || '').replace(/\s+/g, ' ').trim().slice(0, 200), job: String(p?.job || '').slice(0, 120) }))
      .filter(p => EMAIL_RE.test(p.email) && p.email.length <= 320 && !S.isAuto(p.email));
    const companies = (Array.isArray(b.companies) ? b.companies : []).slice(0, 10)
      .map(c => ({ domain: String(c?.domain || '').toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 120), name: String(c?.name || '').replace(/\s+/g, ' ').trim().slice(0, 200), role: ROLES.includes(c?.role) ? c.role : 'lead' }))
      .filter(c => c.domain && c.name);
    const opp = b.opportunity && String(b.opportunity.name || '').trim() ? {
      name: v.text(b.opportunity.name, 'nome dell\'opportunità', { max: 200, required: true }),
      committente: v.text(b.opportunity.committente, 'committente', { max: 200 }) || '',
      bu: v.text(b.opportunity.bu, 'BU', { max: 60 }) || '',
      key: String(b.opportunity.key || '').slice(0, 500),
    } : null;
    if (!people.length && !companies.length && !opp) throw new HttpError(400, 'Scegli almeno una persona, un\'azienda o l\'opportunità');
    const internal = await internalFn();
    if (people.some(p => internal(p.email))) throw new HttpError(400, 'I colleghi Almacis non si aggiungono al CRM');
    const asas = (await db.query('SELECT key FROM crm_asa')).rows.map(r => r.key);
    const bu = asas.includes(opp?.bu) ? opp.bu : null;
    const myAsa = bu || (req.crm?.asas || []).find(k => asas.includes(k)) || asas[0] || null;

    const out = await db.tx(async q => {
      const subjects = new Map(); // dominio → { id, name, created }
      const byDomain = await S.subjectsByDomain(q, [...new Set([...companies.map(c => c.domain), ...people.map(p => S.domainOf(p.email))])]);
      for (const [d, s] of byDomain) subjects.set(d, { id: s.id, name: s.name, created: false });
      for (const c of companies) {
        if (subjects.has(c.domain)) continue;
        const { rows: [dup] } = await q.query('SELECT id, name FROM crm_subjects WHERE merged_into IS NULL AND lower(name) = lower($1) LIMIT 1', [c.name]);
        if (dup) { subjects.set(c.domain, { id: dup.id, name: dup.name, created: false }); continue; }
        const { rows: [n] } = await q.query(`INSERT INTO crm_subjects (name, roles, asa, owner_id, origin, created_by, created_quick, website, lead_why)
                                             VALUES ($1, $2, $3, $4, $5, $4, true, $6, $7) RETURNING id, name, lead_stage`,
        [c.name, [c.role], myAsa ? [myAsa] : [], uid, origin, c.domain, String(b.title ? `Da «${b.title}»` : '').slice(0, 1000)]);
        await q.query('INSERT INTO crm_stage_history (subject_id, from_stage, to_stage, note, user_id) VALUES ($1, NULL, $2, $3, $4)',
          [n.id, c.role === 'lead' ? n.lead_stage : c.role, `aggiunta da ${b.source === 'email' ? 'un\'email' : 'un incontro'}`, uid]);
        subjects.set(c.domain, { id: n.id, name: n.name, created: true });
      }
      const contacts = [];
      for (const p of people) {
        const { rows: [ex] } = await q.query('SELECT id FROM crm_contacts WHERE lower(email) = $1 LIMIT 1', [p.email]);
        let cid = ex?.id;
        if (!cid) {
          const { first, last } = A.splitName(p.name, p.email);
          const { rows: [c] } = await q.query(`INSERT INTO crm_contacts (first_name, last_name, email, owner_id, created_by, notes)
                                               VALUES ($1, $2, $3, $4, $4, $5) RETURNING id`, [first, last, p.email, uid, `Aggiunto da ${b.source === 'email' ? 'un\'email' : 'un incontro'}${b.title ? `: ${String(b.title).slice(0, 200)}` : ''}`]);
          cid = c.id;
        }
        const s = subjects.get(S.domainOf(p.email));
        if (s) await q.query(`INSERT INTO crm_contact_links (contact_id, subject_id, job, is_primary, date_from) VALUES ($1, $2, $3, true, CURRENT_DATE)
                              ON CONFLICT (contact_id, subject_id) DO NOTHING`, [cid, s.id, p.job]);
        contacts.push({ id: cid, email: p.email, subject_id: s?.id || null, created: !ex });
      }
      let signalId = null;
      if (opp) {
        // il committente: nel CRM per nome, o l'azienda appena aggiunta se ce n'è una sola
        let entityId = null;
        if (opp.committente) {
          const { rows: [s] } = await q.query('SELECT id FROM crm_subjects WHERE merged_into IS NULL AND lower(name) = lower($1) LIMIT 1', [opp.committente]);
          entityId = s?.id || null;
        }
        if (!entityId && Number(b.opportunity.subject_id)) entityId = Number(b.opportunity.subject_id);
        if (opp.key) {
          const { rows: [dup] } = await q.query("SELECT id, project_id FROM crm_signals WHERE source = 'agenda' AND external_id = $1", [opp.key]);
          if (dup) throw new HttpError(409, dup.project_id ? 'Da qui è già nata un\'opportunità in Alma Project' : 'Da qui è già nata un\'opportunità: la trovi nel Radar');
        }
        const { rows: [g] } = await q.query(
          `INSERT INTO crm_signals (source, external_id, kind, bu, title, summary, why, entity, subject_id, status, decided_by, decided_at, created_by)
           VALUES ('agenda', $1, 'trattativa', $2, $3, $4, $5, $6, $7, 'interessa', $8, now(), $8) RETURNING id`,
          [opp.key, bu, opp.name, String(b.title || '').slice(0, 500), `Nata da ${b.source === 'email' ? 'un\'email' : 'un incontro'} nella Dashboard`, opp.committente, entityId, uid]);
        signalId = g.id;
        // le persone dell'incontro o dell'email entrano nel progetto quando nasce (POST /api/crm/lancio copia questi legami)
        for (const c of contacts) await q.query('INSERT INTO crm_signal_links (signal_id, contact_id, linked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [signalId, c.id, uid]);
      }
      return { subjects: [...subjects.values()].filter(s => s.created), contacts, signal_id: signalId };
    });
    res.status(201).json(out);
  });
}

module.exports = { registerCrmAgenda };
