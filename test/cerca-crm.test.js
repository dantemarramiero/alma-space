// Pagina Cerca (ALM2-183): /api/search trova anche aziende, contatti e le email, gli incontri e le note del CRM,
// sia per il testo sia per il nome della scheda collegata. Chi non vede il CRM non li vede.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D;
const ADMIN = 'direzione@almacis.it';

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, path) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1' } });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db });
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const cookie = await login(ADMIN);
  D = path => api(cookie, 'GET', path);

  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, roles, city) VALUES ('Vessa & Partners', '{partner}', 'Avellino') RETURNING id");
  const { rows: [c] } = await db.query("INSERT INTO crm_contacts (first_name, last_name, email) VALUES ('Pasquale', 'Vessa', 'pasqualevessa@example.com') RETURNING id");
  await db.query('INSERT INTO crm_contact_links (contact_id, subject_id, job) VALUES ($1, $2, $3)', [c.id, s.id, 'Owner']);
  // email scritta da un collega al contatto: il nome non è nel testo, esce perché è collegata a lui
  const { rows: [e] } = await db.query(`INSERT INTO crm_emails (internet_message_id, subject, from_name, from_address, sent_at, body_text)
    VALUES ('<m1@x>', 'Intro Marramiero', 'Enrico', 'enrico@almacis.it', '2026-12-05T10:00:00Z', 'Ciao, ti presento Dante') RETURNING id`);
  await db.query('INSERT INTO crm_email_links (email_id, contact_id) VALUES ($1, $2)', [e.id, c.id]);
  const { rows: [m] } = await db.query(`INSERT INTO crm_meetings (ical_uid, start_at, subject, location)
    VALUES ('u1', '2026-12-10 15:00', 'Call parco eolico', 'Teams') RETURNING id`);
  await db.query('INSERT INTO crm_meeting_links (meeting_id, contact_id) VALUES ($1, $2)', [m.id, c.id]);
  await db.query("INSERT INTO crm_notes (meeting_id, title, body) VALUES ($1, 'Esito call', 'Interessati al teaser di Bisaccia')", [m.id]);
  await db.query("INSERT INTO crm_notes (subject_id, body) VALUES ($1, 'Partner per gli impianti in Irpinia')", [s.id]);
});
after(async () => { server?.close(); await db?.close(); });

const group = (body, type) => body.groups.find(g => g.type === type)?.items || [];

test('il nome del contatto trova il contatto, la sua email, il suo incontro e le note', async () => {
  const { status, body } = await D('/api/search?q=pasquale%20vessa');
  assert.equal(status, 200);
  const [c] = group(body, 'contact');
  assert.equal(c.title, 'Pasquale Vessa');
  assert.match(c.sub, /Owner · Vessa & Partners/);
  const [e] = group(body, 'crm_email');
  assert.equal(e.title, 'Intro Marramiero');
  assert.equal(e.to, 'contatti');
  assert.equal(e.to_id, c.id);
  assert.match(e.sub, /con Pasquale Vessa/);
  const [m] = group(body, 'crm_meeting');
  assert.equal(m.title, 'Call parco eolico');
  assert.equal(m.to, 'contatti');
  // la nota dell'incontro si apre sulla scheda del contatto collegato all'incontro
  const n = group(body, 'crm_note');
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Esito call');
  assert.equal(n[0].to_id, c.id);
  // i gruppi del CRM vengono per primi
  assert.equal(body.groups[0].type, 'contact');
});

test('l\'azienda e il testo: nome dell\'azienda, parole dentro note e incontri', async () => {
  const a = (await D('/api/search?q=vessa%20%26')).body;
  assert.equal(group(a, 'subject')[0].title, 'Vessa & Partners');
  assert.equal(group(a, 'crm_note')[0].to, 'scheda');
  assert.equal(group((await D('/api/search?q=bisaccia')).body, 'crm_note')[0].title, 'Esito call');
  assert.equal(group((await D('/api/search?q=eolico')).body, 'crm_meeting').length, 1);
  assert.equal(group((await D('/api/search?q=presento')).body, 'crm_email').length, 1);
  // cognome e nome al contrario
  assert.equal(group((await D('/api/search?q=vessa%20pasquale')).body, 'contact').length, 1);
});

test('chi ha «CRM: Niente» non vede i risultati del CRM', async () => {
  const W = 'worker@almacis.it';
  const cookie = await login(W);
  const admin = await login(ADMIN);
  const ex = await fetch(`${base}/api/impostazioni/privacy/eccezioni`, { method: 'POST', headers: { cookie: admin, 'X-Alma': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: W, area: 'crm', level: 'none' }) });
  assert.equal(ex.status, 201);
  const body = (await api(cookie, 'GET', '/api/search?q=vessa')).body;
  for (const t of ['subject', 'contact', 'crm_email', 'crm_meeting', 'crm_note']) assert.equal(group(body, t).length, 0, t);
});
