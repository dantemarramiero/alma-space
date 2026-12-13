// ALM2-164 · «Dalla tua agenda»: incontri ed email degli ultimi 14 giorni, «Non c'entra», «Aggiungi al CRM».
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { createPostaFake } = require('../lib/crm-posta-fake');
const { createCalendarioFake } = require('../lib/crm-calendario-fake');
const A = require('../lib/crm-agenda');

let server, base, db, D;
const ADMIN = 'direzione@almacis.it';

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, postaFake: createPostaFake(), calendarioFake: createCalendarioFake(), crmFetchEvents: async () => [] });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await login('marco.bianchi@almacis.it');
  const cookie = await login(ADMIN);
  D = (method, path, body) => api(cookie, method, path, body);
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, website) VALUES ('Studio Tecnico Rossi s.r.l.', 'studiotecnicorossi.it') RETURNING id");
  const { rows: [c] } = await db.query("INSERT INTO crm_contacts (first_name, last_name, email) VALUES ('Luca', 'Rossi', 'l.rossi@studiotecnicorossi.it') RETURNING id");
  await db.query('INSERT INTO crm_contact_links (contact_id, subject_id) VALUES ($1, $2)', [c.id, s.id]);
  D.subject = s.id;
});
after(async () => { server?.close(); await db?.close(); });

test('nomi dalle email e dai nomi di Outlook', () => {
  assert.deepEqual(A.splitName('Mario Rossi', 'x@y.it'), { first: 'Mario', last: 'Rossi' });
  assert.deepEqual(A.splitName('', 'mario.rossi@y.it'), { first: 'Mario', last: 'Rossi' });
  assert.deepEqual(A.splitName('Rossi, Mario', 'x@y.it'), { first: 'Mario', last: 'Rossi' });
  assert.equal(A.baseSubject('RE: R: Fwd: Offerta'), 'Offerta');
});

test('regole: colleghi mai, chi è nel CRM resta, Gmail senza azienda, «Non c\'entra» toglie', () => {
  const ev = (id, people) => ({ id, iCalUId: id, subject: id, start: { dateTime: '2026-12-10T10:00:00' }, end: { dateTime: '2026-12-10T11:00:00' },
    organizer: { emailAddress: { address: 'me@almacis.it' } }, attendees: people.map(a => ({ emailAddress: { address: a, name: '' } })) });
  const opts = {
    me: 'me@almacis.it', internal: a => a.endsWith('@almacis.it'), isAuto: a => a.startsWith('noreply'),
    companyOf: a => (a.endsWith('@gmail.com') ? { kind: 'personale' } : { kind: 'nuova', domain: a.split('@')[1], name: 'Nuova' }),
    contacts: new Map([['luca@rossi.it', { id: 7, name: 'Luca Rossi', subject_id: 3, subject: 'Rossi' }]]),
  };
  const out = A.build({ ...opts, events: [ev('solo-colleghi', ['marco@almacis.it']), ev('misto', ['luca@rossi.it', 'anna@nuova.it', 'pino@gmail.com']), ev('via', ['x@nuova.it'])], ignored: new Set(['m:via|2026-12-10T10:00:00']) });
  assert.deepEqual(out.items.map(i => i.title), ['misto']);
  const it = out.items[0];
  assert.equal(it.new_people, 2);
  assert.equal(it.people.find(p => p.address === 'luca@rossi.it').state, 'crm');
  assert.equal(it.people.find(p => p.address === 'pino@gmail.com').company, null);
  assert.ok(it.suggest_opportunity);
  assert.ok(it.todo);
});

test('elenco dalla propria agenda e «Non c\'entra» annullabile', async () => {
  const r = await D('GET', '/api/crm/agenda');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(Array.isArray(r.body.items));
  assert.ok(r.body.items.every(i => i.people.some(p => p.state !== 'collega')), 'niente incontri di soli colleghi');
  assert.ok(r.body.items.some(i => i.kind === 'email'), 'ci sono le email');
  const first = r.body.items[0];
  assert.equal((await D('POST', '/api/crm/agenda/ignora', { key: first.key, title: first.title })).status, 200);
  assert.ok(!(await D('GET', '/api/crm/agenda')).body.items.some(i => i.key === first.key));
  assert.equal((await D('GET', '/api/crm/agenda/ignorati')).body.items[0].key, first.key);
  assert.equal((await D('DELETE', '/api/crm/agenda/ignora', { key: first.key })).status, 200);
  assert.ok((await D('GET', '/api/crm/agenda')).body.items.some(i => i.key === first.key));
  assert.equal((await D('POST', '/api/crm/agenda/ignora', { key: 'x' })).status, 400);
});

test('Aggiungi al CRM: persone, azienda dal dominio e opportunità, una volta sola', async () => {
  const body = {
    source: 'incontro', title: 'Capannone Val Pescara · call',
    people: [{ email: 'andrea.pace@studiopace-ing.com', name: 'Andrea Pace' }, { email: 'l.rossi@studiotecnicorossi.it', name: 'Luca Rossi' }],
    companies: [{ domain: 'studiopace-ing.com', name: 'Studio Pace Ingegneria', role: 'progettista' }],
    opportunity: { name: 'Capannone Val Pescara', committente: 'Studio Pace Ingegneria', key: 'm:test|1' },
  };
  const r = await D('POST', '/api/crm/agenda/aggiungi', body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.subjects.length, 1);
  const pace = r.body.contacts.find(c => c.email === 'andrea.pace@studiopace-ing.com');
  assert.ok(pace.created && pace.subject_id === r.body.subjects[0].id);
  assert.equal(r.body.contacts.find(c => c.email === 'l.rossi@studiotecnicorossi.it').created, false); // era già nel CRM
  const { rows: [c] } = await db.query('SELECT first_name, last_name FROM crm_contacts WHERE id = $1', [pace.id]);
  assert.deepEqual([c.first_name, c.last_name], ['Andrea', 'Pace']);
  const { rows: [s] } = await db.query('SELECT roles, origin FROM crm_subjects WHERE id = $1', [r.body.subjects[0].id]);
  assert.deepEqual(s.roles, ['progettista']);
  const { rows: [g] } = await db.query('SELECT title, status, subject_id FROM crm_signals WHERE id = $1', [r.body.signal_id]);
  assert.equal(g.status, 'interessa');
  assert.equal(g.subject_id, r.body.subjects[0].id);
  assert.equal((await D('POST', '/api/crm/agenda/aggiungi', body)).status, 409); // stessa opportunità due volte no
  // nasce il progetto di Alma Project (trattativa), con le persone; la scheda dell'azienda lo mostra con fase e prossimo passo
  const l = await D('POST', '/api/crm/lancio', { signal_id: r.body.signal_id, name: 'Capannone Val Pescara', phases: [] });
  assert.equal(l.status, 201, JSON.stringify(l.body));
  assert.equal(l.body.kind, 'trattativa');
  const ps = await D('GET', `/api/crm/subjects/${r.body.subjects[0].id}/projects`);
  const p = ps.body.find(x => x.id === l.body.project_id);
  assert.ok(p, 'il progetto è nella scheda dell\'azienda');
  assert.equal(p.crm_kind, 'trattativa');
  assert.equal(p.crm_step, 0);
  const { rows: links } = await db.query('SELECT contact_id FROM crm_project_links WHERE project_id = $1 AND contact_id IS NOT NULL', [l.body.project_id]);
  assert.equal(links.length, 2); // Andrea Pace e Luca Rossi
  assert.equal((await D('POST', '/api/crm/agenda/aggiungi', { people: [{ email: 'marco.bianchi@almacis.it' }] })).status, 400); // colleghi no
});
