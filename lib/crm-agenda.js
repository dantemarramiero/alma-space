// ALM2-164 · «Dalla tua agenda»: dagli incontri e dalle email di Outlook all'elenco della Dashboard (regole della tavola C).
// Funzioni pure, provate in test/crm-agenda.test.js.
// Regole: 1 chi è già nel CRM resta com'è; 2 i nuovi sono proposti (già spuntati nel pannello); 3 i colleghi Almacis mai;
// 4 l'azienda dal dominio (Gmail, Libero e simili nessuna azienda); 5 l'opportunità proposta sugli incontri con
// un'azienda esterna, spenta sulle email; «Non c'entra» toglie l'incontro o la conversazione per sempre (si annulla).

const nowRome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T').slice(0, 19);
function daysBefore(isoLocal, n) {
  const d = new Date(`${isoLocal.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return `${d.toISOString().slice(0, 10)}T00:00:00`;
}
const local = s => String(s || '').slice(0, 19);
const person = r => ({ name: String(r?.emailAddress?.name || '').trim(), address: String(r?.emailAddress?.address || '').trim().toLowerCase() });
const uniq = list => list.filter((p, i, a) => p.address && a.findIndex(x => x.address === p.address) === i);
const eventPeople = e => uniq([person(e.organizer), ...(e.attendees || []).map(person)]);
const msgPeople = m => uniq([person(m.from), ...(m.toRecipients || []).map(person), ...(m.ccRecipients || []).map(person)]);
const baseSubject = s => String(s || '').replace(/^\s*((re|r|fw|fwd|i|inoltra|rif)\s*:\s*)+/i, '').trim() || '(senza oggetto)';

// «Mario Rossi» → Mario / Rossi; senza nome si usa la parte prima della @ (mario.rossi → Mario / Rossi)
function splitName(name, email) {
  let n = String(name || '').replace(/["']/g, '').trim();
  if (!n || n.includes('@')) n = String(email || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, '').trim();
  if (/,/.test(n)) n = n.split(',').map(x => x.trim()).reverse().join(' '); // «Rossi, Mario»
  const cap = w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  const parts = n.split(/\s+/).filter(Boolean).map(w => (w === w.toLowerCase() ? cap(w) : w));
  if (parts.length <= 1) return { first: '', last: (parts[0] || String(email || '?')).slice(0, 120) };
  return { first: parts.slice(0, -1).join(' ').slice(0, 120), last: parts[parts.length - 1].slice(0, 120) };
}

// persone di un incontro o di una conversazione, già classificate
function classify(list, { me, internal, isAuto, companyOf, contacts, ignoredPeople }) {
  const out = [];
  for (const p of list) {
    if (!p.address || p.address === me || isAuto(p.address)) continue;
    if (internal(p.address)) { out.push({ name: p.name || p.address, address: p.address, state: 'collega' }); continue; }
    const c = contacts.get(p.address);
    if (c) { out.push({ name: c.name || p.name || p.address, address: p.address, state: 'crm', contact_id: c.id, subject_id: c.subject_id || null, subject: c.subject || '' }); continue; }
    const company = companyOf(p.address);
    out.push({ name: p.name || p.address, address: p.address, state: ignoredPeople.has(p.address) ? 'ignorata' : 'nuova',
      company: company.kind === 'personale' ? null : { kind: company.kind, domain: company.domain, name: company.name, subject_id: company.subject_id || null } });
  }
  return out;
}

function summary(people) {
  const ext = people.filter(p => p.state !== 'collega');
  const nuove = ext.filter(p => p.state === 'nuova');
  // aziende: quelle del CRM dei contatti e quelle dai domini delle persone nuove (una per dominio)
  const companies = [];
  for (const p of ext) {
    const c = p.state === 'crm' ? (p.subject_id ? { kind: 'crm', subject_id: p.subject_id, name: p.subject } : null) : p.company;
    if (!c) continue;
    const key = c.subject_id ? `s${c.subject_id}` : `d${c.domain}`;
    if (!companies.some(x => x.key === key)) companies.push({ key, ...c });
  }
  return { ext, nuove, companies };
}

function build({ events = [], msgs = [], me = '', internal, isAuto, companyOf, contacts = new Map(), meetings = [], projects = [], threads = [], ignored = new Set(), ignoredPeople = new Set(), denied = null, limit = 40 }) {
  const ctx = { me, internal, isAuto, companyOf, contacts, ignoredPeople };
  const items = [];
  for (const e of events) {
    const start = local(e.start?.dateTime);
    const key = `m:${e.iCalUId}|${start}`;
    if (ignored.has(key)) continue;
    const people = classify(eventPeople(e), ctx);
    const { ext, nuove, companies } = summary(people);
    if (!ext.length) continue; // solo colleghi: non è roba del CRM
    const m = meetings.find(x => x.ical_uid === e.iCalUId && x.start_at === start);
    const prj = projects.filter(p => p.ical_uid === e.iCalUId && p.start_at === start).map(p => ({ id: p.id, name: p.name }));
    const missingNotes = !(m && m.notes > 0) && !e.isAllDay;
    items.push({
      key, kind: 'incontro', event_id: e.id, title: e.subject || '(senza titolo)', date: start, all_day: Boolean(e.isAllDay),
      meeting_id: m?.id || null, linked: Boolean(m && m.links > 0), people, new_people: nuove.length, companies, projects: prj,
      missing_notes: missingNotes, suggest_opportunity: !prj.length && companies.length > 0,
      todo: nuove.length > 0 || (missingNotes && ext.some(p => p.state === 'crm')),
    });
  }
  // email: una riga per conversazione, con l'ultima email
  const convs = new Map();
  for (const m of msgs) {
    const id = m.conversationId || m.id;
    const date = local(m.receivedDateTime || m.sentDateTime);
    const cur = convs.get(id);
    if (!cur) convs.set(id, { id, last: m, date, count: 1, people: msgPeople(m), out: m.dir === 'out', in: m.dir === 'in' });
    else {
      cur.count++; cur.people = uniq([...cur.people, ...msgPeople(m)]);
      if (m.dir === 'out') cur.out = true; else cur.in = true;
      if (date > cur.date) { cur.date = date; cur.last = m; }
    }
  }
  for (const c of convs.values()) {
    const key = `c:${c.id}`;
    if (ignored.has(key)) continue;
    // solo le conversazioni con qualcuno che ha scritto a me o a cui ho scritto io (niente newsletter)
    if (isAuto(person(c.last.from).address)) continue;
    const people = classify(c.people, ctx);
    const { ext, nuove, companies } = summary(people);
    if (!ext.length) continue;
    const th = threads.find(t => t.conversation_id === c.id && t.project_id);
    items.push({
      key, kind: 'email', conversation_id: c.id, message_id: c.last.id, title: baseSubject(c.last.subject), date: c.date, count: c.count,
      replied: c.in && c.out, people, new_people: nuove.length, companies, projects: th ? [{ id: th.project_id, name: th.name || '' }] : [],
      missing_notes: false, suggest_opportunity: false, todo: nuove.length > 0,
    });
  }
  // prima ciò che c'è da sistemare, poi per data (più recente in alto)
  items.sort((a, b) => (b.todo - a.todo) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return {
    items: items.slice(0, limit),
    counts: { da_sistemare: items.filter(i => i.todo).length, incontri: items.filter(i => i.kind === 'incontro').length, email: items.filter(i => i.kind === 'email').length },
    ...(denied ? { denied } : {}),
  };
}

module.exports = { build, classify, splitName, baseSubject, eventPeople, msgPeople, nowRome, daysBefore, local };
