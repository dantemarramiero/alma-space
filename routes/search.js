// Ricerca unica: ticket, progetti, note, email dei progetti, persone e post, con le stesse regole di visibilità
// del resto dell'app (access.js). Al massimo 8 risultati per gruppo, con un pezzo di testo intorno a ciò che si è cercato.
const { HttpError, v } = require('../lib/http');

const LIMIT = 8;

// Pezzo di testo intorno alla prima occorrenza (per mostrare dove compare la parola).
function snippet(text, q, size = 140) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const i = t.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return t.length > size ? `${t.slice(0, size)}…` : t;
  let start = Math.max(0, i - 50);
  // l'estratto parte a inizio parola, non a metà
  if (start > 0) { const sp = t.indexOf(' ', start); start = sp >= 0 && sp < i ? sp + 1 : start; }
  const out = t.slice(start, start + size);
  return `${start ? '…' : ''}${out}${start + size < t.length ? '…' : ''}`;
}

// fase dell'opportunità del Radar, come le colonne della Lavagna
const STAGE = { programmata: 'Programmata', finanziata: 'Finanziata', progetto: 'Progetto approvato', determina: 'Gara in arrivo', vinta_altri: 'Vinta da altri' };
const eur = n => (n == null ? '' : n >= 1e6 ? `${(n / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} M€` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString('it-IT')} k€` : `${Math.round(n)} €`);

// CRM (ALM2-183): aziende, contatti e le email, gli incontri e le note collegati. Email, incontri e note escono sia per il
// loro testo sia perché sono collegati a un'azienda o a un contatto trovato col nome (cercando una persona escono le sue).
// Chi vede il CRM vede tutte le schede (seeSql = TRUE in routes/crm.js), quindi qui basta il controllo d'accesso al CRM.
const CONTACT_NAME = `trim(concat_ws(' ', c.title, c.first_name, c.last_name))`;
const LINKED = (L) => `COALESCE((SELECT ${CONTACT_NAME} FROM crm_contacts c WHERE c.id = ${L}.contact_id), (SELECT s.name FROM crm_subjects s WHERE s.id = ${L}.subject_id))`;
async function searchCrm(db, like, start) {
  const [{ rows: subjects }, { rows: contacts }] = await Promise.all([
    db.query(`SELECT s.id, s.name, s.roles, s.city FROM crm_subjects s
               WHERE s.merged_into IS NULL AND (s.name ILIKE $1 OR s.short_name ILIKE $1 OR s.vat ILIKE $1)
               ORDER BY (s.name ILIKE $2) DESC, lower(s.name) LIMIT ${LIMIT}`, [like, start]),
    db.query(`SELECT c.id, ${CONTACT_NAME} AS name, c.email,
                     (SELECT trim(concat_ws(' · ', NULLIF(l.job, ''), s.name)) FROM crm_contact_links l JOIN crm_subjects s ON s.id = l.subject_id
                       WHERE l.contact_id = c.id AND l.date_to IS NULL ORDER BY l.is_primary DESC, l.id LIMIT 1) AS sub
                FROM crm_contacts c
               WHERE c.last_name ILIKE $1 OR c.first_name ILIKE $1 OR (c.first_name || ' ' || c.last_name) ILIKE $1
                  OR (c.last_name || ' ' || c.first_name) ILIKE $1 OR c.email ILIKE $1
               ORDER BY (c.last_name ILIKE $2 OR c.first_name ILIKE $2) DESC, lower(c.last_name) LIMIT ${LIMIT}`, [like, start]),
  ]);
  const sIds = subjects.map(s => s.id), cIds = contacts.map(c => c.id);
  // collegato a una scheda trovata col nome, oppure il testo contiene la parola
  const byLink = L => `(${L}.subject_id = ANY($2::int[]) OR ${L}.contact_id = ANY($3::int[]))`;
  const p = [like, sIds, cIds];
  const [{ rows: emails }, { rows: meetings }, { rows: notes }] = await Promise.all([
    db.query(`SELECT DISTINCT ON (e.sent_at, e.id) e.id, e.subject, e.from_name, e.from_address, e.sent_at, (e.sent_at AT TIME ZONE 'Europe/Rome')::date::text AS sent_day, e.body_text,
                     L.subject_id, L.contact_id, ${LINKED('L')} AS who
                FROM crm_emails e JOIN crm_email_links L ON L.email_id = e.id
               WHERE ${byLink('L')} OR e.subject ILIKE $1 OR e.from_name ILIKE $1 OR e.from_address ILIKE $1 OR e.to_list::text ILIKE $1 OR e.body_text ILIKE $1
               ORDER BY e.sent_at DESC NULLS LAST, e.id DESC, (L.contact_id IS NULL) LIMIT ${LIMIT}`, p),
    db.query(`SELECT DISTINCT ON (m.start_at, m.id) m.id, m.subject, m.location, m.start_at::text AS start_at, m.body_text,
                     L.subject_id, L.contact_id, ${LINKED('L')} AS who
                FROM crm_meetings m JOIN crm_meeting_links L ON L.meeting_id = m.id AND NOT L.removed
               WHERE ${byLink('L')} OR m.subject ILIKE $1 OR m.location ILIKE $1 OR m.attendees::text ILIKE $1 OR m.body_text ILIKE $1
               ORDER BY m.start_at DESC, m.id DESC, (L.contact_id IS NULL) LIMIT ${LIMIT}`, p),
    // le note di un incontro si aprono sulla scheda a cui è collegato l'incontro
    db.query(`SELECT n.id, n.title, n.body, n.note_date::text AS note_date,
                     COALESCE(n.subject_id, ml.subject_id) AS subject_id, COALESCE(n.contact_id, ml.contact_id) AS contact_id,
                     ${LINKED('x')} AS who
                FROM crm_notes n
                LEFT JOIN LATERAL (SELECT L.subject_id, L.contact_id FROM crm_meeting_links L WHERE L.meeting_id = n.meeting_id AND NOT L.removed
                                    ORDER BY (L.contact_id IS NULL), L.id LIMIT 1) ml ON n.meeting_id IS NOT NULL
                CROSS JOIN LATERAL (SELECT COALESCE(n.subject_id, ml.subject_id) AS subject_id, COALESCE(n.contact_id, ml.contact_id) AS contact_id) x
               WHERE n.deleted_at IS NULL AND (${byLink('x')} OR n.title ILIKE $1 OR n.body ILIKE $1)
               ORDER BY n.note_date DESC, n.id DESC LIMIT ${LIMIT}`, p),
  ]);
  return { subjects, contacts, emails, meetings, notes };
}

function registerSearch(app, { db, access, crmAccess }) {
  app.get('/api/search', async (req, res) => {
    const q = (v.text(req.query.q, 'ricerca', { max: 100 }) || '').trim();
    if (q.length < 2) throw new HttpError(400, 'Scrivi almeno 2 lettere');
    const like = `%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`;

    // Con un amministratore i filtri valgono TRUE e non usano l'utente: il parametro si passa solo se serve.
    const tf = (alias) => access.ticketFilter(req, alias, '$2');
    const pf = (alias) => access.projectFilter(req, alias, '$2');
    const run = async (sql, usesUser) => (await db.query(sql, usesUser ? [like, req.user.id] : [like])).rows;
    const needsUser = !access.isAdmin(req);

    // opportunità del Radar: solo a chi vede il CRM, le stesse della Lavagna (non scartate)
    const moduli = require('../lib/moduli'); // ALM2-171: niente risultati dai moduli spenti
    const seesRadar = (crmAccess ? await crmAccess.canUse(req) : false) && moduli.visible('crm', access.isAdmin(req));
    const runP = moduli.visible('project', access.isAdmin(req)) ? run : async () => [];
    const crm = seesRadar ? await searchCrm(db, like, `${like.slice(1)}`) : { subjects: [], contacts: [], emails: [], meetings: [], notes: [] };
    const [tickets, projects, notes, emails, users, orgPeople, posts, signals] = await Promise.all([
      runP(`SELECT t.id, t.title, t.description, t.status, t.due_date::text AS due_date, p.name AS project_name
             FROM tickets t LEFT JOIN projects p ON p.id = t.project_id
            WHERE (t.title ILIKE $1 OR t.description ILIKE $1) AND ${tf('t')}
            ORDER BY (t.title ILIKE $1) DESC, (t.status = 'done'), t.updated_at DESC LIMIT ${LIMIT}`, needsUser),
      runP(`SELECT p.id, p.name, p.description, p.status FROM projects p
            WHERE (p.name ILIKE $1 OR p.description ILIKE $1) AND ${pf('p')}
            ORDER BY (p.name ILIKE $1) DESC, (p.status = 'archived'), p.name LIMIT ${LIMIT}`, needsUser),
      runP(`SELECT n.id, n.title, n.body, n.kind, n.note_date::text AS note_date, n.project_id, n.ticket_id,
                  COALESCE(np.name, tp.name) AS project_name, tk.title AS ticket_title
             FROM notes n
             LEFT JOIN projects np ON np.id = n.project_id
             LEFT JOIN tickets tk ON tk.id = n.ticket_id
             LEFT JOIN projects tp ON tp.id = tk.project_id
            WHERE n.deleted_at IS NULL AND (n.title ILIKE $1 OR n.body ILIKE $1)
              AND ((n.project_id IS NOT NULL AND ${pf('np')}) OR (n.ticket_id IS NOT NULL AND ${tf('tk')}))
            ORDER BY n.note_date DESC, n.id DESC LIMIT ${LIMIT}`, needsUser),
      runP(`SELECT e.id, e.project_id, e.subject, e.from_name, e.from_address, e.sent_at, e.body_text, p.name AS project_name
             FROM project_emails e JOIN projects p ON p.id = e.project_id
            WHERE (e.subject ILIKE $1 OR e.from_name ILIKE $1 OR e.from_address ILIKE $1 OR e.body_text ILIKE $1) AND ${pf('p')}
            ORDER BY e.sent_at DESC NULLS LAST LIMIT ${LIMIT}`, needsUser),
      run(`SELECT u.id, u.name, u.email, u.job_title, u.avatar_id FROM users u
            WHERE u.name ILIKE $1 OR u.email ILIKE $1 OR u.job_title ILIKE $1 ORDER BY u.name LIMIT ${LIMIT}`, false),
      run(`SELECT o.oid, o.name, o.email, o.job_title, o.department FROM org_people o
            WHERE (o.name ILIKE $1 OR o.email ILIKE $1 OR o.job_title ILIKE $1 OR o.department ILIKE $1)
              AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(o.email))
            ORDER BY o.name LIMIT ${LIMIT}`, false),
      run(`SELECT p.id, p.author_id, p.body, p.created_at FROM posts p WHERE p.body ILIKE $1 ORDER BY p.id DESC LIMIT ${LIMIT}`, false),
      seesRadar ? run(`SELECT g.id, g.title, g.summary, g.entity, g.place, g.region, g.amount, g.stage, g.to_gare, g.status, s.name AS subject_name
             FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id
            WHERE g.status IN ('nuovo', 'interessa', 'boss')
              AND (g.title ILIKE $1 OR g.entity ILIKE $1 OR g.place ILIKE $1 OR g.region ILIKE $1 OR g.cig ILIKE $1 OR g.summary ILIKE $1 OR s.name ILIKE $1)
            ORDER BY (g.title ILIKE $1) DESC, (g.stage = 'vinta_altri'), g.score DESC, g.created_at DESC LIMIT ${LIMIT}`, false) : [],
    ]);

    // «10 dic» come nelle schede del CRM (con l'anno se non è quello in corso)
    const day = d => {
      if (!d) return '';
      const iso = String(d instanceof Date ? d.toISOString() : d).slice(0, 10);
      const dt = new Date(`${iso}T12:00:00Z`);
      if (Number.isNaN(dt.getTime())) return '';
      const thisYear = iso.slice(0, 4) === new Date().toISOString().slice(0, 4);
      return dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
    };
    const ROLE = { lead: 'Lead', cliente: 'Cliente', fornitore: 'Fornitore', partner: 'Partner', concorrente: 'Concorrente' };
    // a chi è collegato (la scheda da aprire): prima il contatto, se c'è, altrimenti l'azienda
    const target = r => (r.contact_id ? { to: 'contatti', to_id: r.contact_id } : r.subject_id ? { to: 'scheda', to_id: r.subject_id } : {});
    const groups = [
      { type: 'subject', label: 'Aziende', items: crm.subjects.map(s => ({ id: s.id, title: s.name, sub: [(s.roles || []).map(r => ROLE[r]).filter(Boolean).join(', '), s.city].filter(Boolean).join(' · ') })) },
      { type: 'contact', label: 'Contatti', items: crm.contacts.map(c => ({ id: c.id, title: c.name, sub: [c.sub, c.email].filter(Boolean).join(' · ') })) },
      { type: 'crm_email', label: 'Email del CRM', items: crm.emails.map(e => ({ id: e.id, title: e.subject || '(senza oggetto)', sub: [e.from_name || e.from_address, day(e.sent_day), e.who ? `con ${e.who}` : ''].filter(Boolean).join(' · '),
        snippet: snippet(e.body_text, q), ...target(e) })) },
      { type: 'crm_meeting', label: 'Incontri', items: crm.meetings.map(m => ({ id: m.id, title: m.subject || 'Incontro', sub: [day(m.start_at), m.location, m.who ? `con ${m.who}` : ''].filter(Boolean).join(' · '),
        snippet: m.subject && m.subject.toLowerCase().includes(q.toLowerCase()) ? '' : snippet(m.body_text, q), ...target(m) })) },
      { type: 'crm_note', label: 'Note del CRM', items: crm.notes.map(n => ({ id: n.id, title: n.title || snippet(n.body, q, 80) || 'Nota', sub: [day(n.note_date), n.who ? `su ${n.who}` : ''].filter(Boolean).join(' · '),
        snippet: snippet(n.body, q), ...target(n) })) },
      { type: 'ticket', label: 'Ticket', items: tickets.map(t => ({ id: t.id, title: t.title, sub: [t.project_name, t.status === 'done' ? 'fatto' : null, t.due_date ? `scade ${t.due_date}` : null].filter(Boolean).join(' · '), snippet: t.title.toLowerCase().includes(q.toLowerCase()) ? '' : snippet(t.description, q) })) },
      { type: 'project', label: 'Progetti', items: projects.map(p => ({ id: p.id, title: p.name, sub: p.status === 'archived' ? 'archiviato' : '', snippet: snippet(p.description, q) })) },
      { type: 'note', label: 'Note di progetti e ticket', items: notes.map(n => ({ id: n.id, title: n.title || n.project_name || n.ticket_title || 'Nota', sub: [n.note_date, n.ticket_id ? `ticket «${n.ticket_title}»` : n.project_name].filter(Boolean).join(' · '), snippet: snippet(n.body, q), project_id: n.project_id, ticket_id: n.ticket_id })) },
      { type: 'email', label: 'Email dei progetti', items: emails.map(e => ({ id: e.id, title: e.subject, sub: [e.from_name || e.from_address, e.project_name].filter(Boolean).join(' · '), snippet: snippet(e.body_text, q), project_id: e.project_id })) },
      { type: 'person', label: 'Persone', items: [
        ...users.map(u => ({ id: u.id, title: u.name, sub: [u.job_title, u.email].filter(Boolean).join(' · '), avatar_id: u.avatar_id })),
        ...orgPeople.map(o => ({ oid: o.oid, title: o.name, sub: [o.job_title, o.department].filter(Boolean).join(' · ') })),
      ].slice(0, LIMIT) },
      { type: 'radar', label: 'Opportunità del Radar', items: signals.map(g => ({ id: g.id, title: g.title,
        sub: [g.subject_name || g.entity, eur(g.amount == null ? null : Number(g.amount)), g.place || g.region, g.to_gare ? 'Gara in arrivo' : STAGE[g.stage] || 'Programmata', g.status === 'interessa' ? 'interessa' : g.status === 'boss' ? 'su BOSS' : null].filter(Boolean).join(' · '),
        snippet: g.title.toLowerCase().includes(q.toLowerCase()) ? '' : snippet(g.summary, q) })) },
      { type: 'post', label: 'Post', items: posts.map(p => ({ id: p.id, title: snippet(p.body, q, 90), author_id: p.author_id, sub: '' })) },
    ].filter(g => g.items.length);
    res.json({ q, groups, total: groups.reduce((n, g) => n + g.items.length, 0) });
  });
}

module.exports = { registerSearch, snippet };
