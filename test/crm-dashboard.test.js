// Dashboard commerciale del responsabile (ALM2-159): Radar, Obiettivi, Opportunità e Da aggiungere al CRM
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('./orologio').oggiE('2026-12-16T10:00:00+01:00'); // metà mese: il segnale di 9 giorni fa deve cadere nello stesso mese
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, E, F, eId;
const ADMIN = 'direzione@almacis.it';
async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const meId = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plus = n => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const signal = (who, title) => who('POST', '/api/crm/radar/signals', { title, entity: `Comune di ${title}`, bu: 'edilizia', kind: 'opera_finanziata', amount: 900000, region: 'Abruzzo' }).then(r => r.body);
const subject = async (name, roles, website = null) => (await db.query("INSERT INTO crm_subjects (name, roles, asa, owner_id, website) VALUES ($1, $2, '{edilizia}', $3, $4) RETURNING id", [name, roles, eId, website || ''])).rows[0].id;

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], radarFetch: async () => ({ ok: true, json: async () => ({ output_text: '[]', output: [], usage: {} }) }) });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('edile@almacis.it'));
  F = as(await login('facility@almacis.it'));
  eId = await meId(E);
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  assert.equal((await D('PUT', '/api/crm/commerciale/profiles', { value: { edilizia: { ...s.profiles.edilizia, manager_id: eId } } })).status, 200);
});
after(async () => { server?.close(); await db?.close(); });

test('Radar: prese, scartate e da decidere del mese per la BU del responsabile; oltre i 7 giorni = in ritardo', async () => {
  const a = await signal(F, 'Atri');
  const b = await signal(F, 'Bisenti');
  const c = await signal(F, 'Cellino');
  await signal(F, 'Dogana');
  assert.equal((await E('POST', `/api/crm/radar/signals/${a.id}/interessa`, {})).status, 200);
  // dal 14/12 (ALM2-189) «Mi interessa» crea subito il progetto: qui una presa in carico di prima, ancora senza progetto
  await db.query('DELETE FROM projects WHERE id = (SELECT project_id FROM crm_signals WHERE id = $1)', [a.id]);
  await db.query('UPDATE crm_signals SET project_id = NULL WHERE id = $1', [a.id]);
  assert.equal((await E('POST', `/api/crm/radar/signals/${b.id}/scarta`, { reason: 'fuori_zona' })).status, 200);
  await db.query("UPDATE crm_signals SET created_at = now() - interval '9 days' WHERE id = $1", [c.id]);

  const r = (await E('GET', '/api/crm/dashboard')).body.radar;
  assert.deepEqual(r.bus.map(x => x.key), ['edilizia']);
  assert.equal(r.pending, 2);
  assert.equal(r.late, 1);
  assert.equal(r.state, 'late');
  assert.equal(r.first.id, c.id, 'il più vecchio per primo');
  assert.ok(r.taken >= 1 && r.discarded >= 1);

  // chi non è responsabile di una BU non ha il riquadro del radar
  assert.equal((await F('GET', '/api/crm/dashboard')).body.radar.state, 'none');
});

test('Obiettivi: in ritmo, da sentire e senza passo, clienti e progettisti contati a parte', async () => {
  const s1 = await subject('Comune di Pescara', '{cliente}');
  const s2 = await subject('Studio Ferri Ingegneria', '{progettista}');
  for (const [sid, kind] of [[s1, 'cliente'], [s2, 'progettista']]) {
    assert.equal((await D('POST', '/api/crm/obiettivi', { subject_id: sid, kind, owner_id: eId })).body.status, 'attivo');
  }
  // il Comune sentito ieri e con un passo: in ritmo; lo studio mai sentito: da sentire
  await db.query("INSERT INTO crm_notes (subject_id, note_date, body, author_id) VALUES ($1, $2, 'Telefonata', $3)", [s1, plus(-1), eId]);
  assert.equal((await E('POST', `/api/crm/subjects/${s1}/steps`, { title: 'Sopralluogo', due_date: plus(3) })).status, 201);

  const o = (await E('GET', '/api/crm/dashboard')).body.objectives;
  assert.equal(o.total, 2);
  assert.equal(o.ok, 1);
  assert.equal(o.late, 1);
  assert.deepEqual(o.cli, { n: 1, ok: 1 });
  assert.deepEqual(o.pro, { n: 1, ok: 0 });
  assert.equal(o.first.name, 'Studio Ferri Ingegneria');
  assert.equal(o.state, 'todo');
});

test('Opportunità: in movimento, passo scaduto, senza passo; prese dal radar senza progetto', async () => {
  const sig = await signal(F, 'Elice');
  const launched = await E('POST', '/api/crm/lancio', { signal_id: sig.id, owner_id: eId, phases: [], goal: { value: 900000, probability: 30 } });
  assert.equal(launched.status, 201);
  const op = (await E('GET', '/api/crm/dashboard')).body.opportunities;
  const mine = op.list.find(p => p.id === launched.body.project_id);
  assert.ok(mine, 'il progetto è tra le mie opportunità');
  assert.equal(mine.state, 'nostep');
  assert.equal(op.nostep >= 1, true);
  assert.equal(op.state, 'todo');
  assert.ok(op.taken_no_project.some(t => t.title === 'Atri'), 'presa in carico nel primo test, ancora senza progetto');
});

test('Da aggiungere: persone della posta con scambi veri e degli incontri, aziende nuove; Ignora non le ripropone', async () => {
  await subject('Provincia di Chieti', '{lead}', 'provincia.chieti.it');
  await db.query(`INSERT INTO crm_mail_people (user_id, email, name, received, sent, replied, last_at) VALUES
    ($1, 'p.dimarco@provincia.chieti.it', 'Paolo Di Marco', 3, 1, true, now() - interval '2 days'),
    ($1, 'info@rapino.it', 'Studio Rapino', 2, 2, true, now() - interval '5 days'),
    ($1, 'news@lettera.it', 'Newsletter', 9, 0, false, now() - interval '1 day'),
    ($1, 'collega@almacis.it', 'Collega', 4, 4, true, now() - interval '1 day')`, [eId]);
  await db.query(`INSERT INTO crm_meetings (ical_uid, start_at, end_at, subject, organizer_address, attendees) VALUES
    ('uid-dash', now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 'Riunione ASL', 'edile@almacis.it',
     '[{"name":"Giulia Ranieri","address":"g.ranieri@asl.pe.it"},{"name":"Io","address":"edile@almacis.it"}]')`);

  const a = (await E('GET', '/api/crm/dashboard')).body.adds;
  const emails = a.list.filter(x => x.type === 'persona').map(x => x.email).sort();
  assert.deepEqual(emails, ['g.ranieri@asl.pe.it', 'info@rapino.it', 'p.dimarco@provincia.chieti.it']);
  assert.equal(a.list.find(x => x.email === 'p.dimarco@provincia.chieti.it').company.kind, 'crm');
  assert.equal(a.list.find(x => x.email === 'g.ranieri@asl.pe.it').source, 'incontri');
  assert.deepEqual(a.list.filter(x => x.type === 'azienda').map(x => x.domain).sort(), ['asl.pe.it', 'rapino.it']);
  assert.equal(a.state, 'todo');

  assert.equal((await E('POST', '/api/crm/dashboard/ignora', { email: 'g.ranieri@asl.pe.it', name: 'Giulia Ranieri' })).status, 200);
  assert.equal((await E('POST', '/api/crm/dashboard/ignora', { domain: 'rapino.it' })).body.ignored, 1);
  const after2 = (await E('GET', '/api/crm/dashboard')).body.adds;
  assert.deepEqual(after2.list.map(x => x.email || x.domain), ['p.dimarco@provincia.chieti.it']);

  // la direzione che apre la dashboard di un altro non vede la sua posta; un responsabile non apre quella di altri
  assert.equal((await D('GET', `/api/crm/dashboard?user=${eId}`)).body.adds.state, 'private');
  assert.equal((await F('GET', `/api/crm/dashboard?user=${eId}`)).status, 403);
});

test('La squadra (ALM2-162): solo la direzione; responsabili di BU con i 4 punti, numeri dell\'azienda col mese prima, da guardare per primi', async () => {
  assert.equal((await E('GET', '/api/crm/dashboard/squadra')).status, 403, 'un responsabile non vede la squadra');
  const r = await D('GET', '/api/crm/dashboard/squadra');
  assert.equal(r.status, 200);
  const s = r.body;
  const e = s.people.find(p => p.id === eId);
  assert.ok(e, 'il responsabile di Edilizia è in squadra');
  assert.equal(e.bus.length, 1, 'una BU, con il suo nome');
  assert.ok(e.radar.pending >= 1);
  assert.equal(e.objectives.total, 2);
  assert.ok(e.opportunities.total >= 1);
  assert.ok(e.of >= 3 && e.points <= e.of);
  assert.ok(['ok', 'todo', 'late'].includes(e.state));
  // azienda: percentuali e mese prima
  assert.ok(s.company.radar.arrived >= 1);
  assert.equal(typeof s.company.radar.pct, 'number');
  assert.equal(s.company.objectives.total, 2);
  assert.ok(s.company.opportunities.total >= 1);
  assert.ok(s.company.opportunities.taken_no_project >= 1);
  // da guardare per primi: al massimo 5, ognuno con chi lo segue
  assert.ok(s.first.length >= 1 && s.first.length <= 5);
  assert.ok(s.first.every(c => c.who && c.kind && c.title));
  assert.ok(s.first.some(c => c.kind === 'obiettivo'), 'lo studio mai sentito è tra i primi');
});

test('La squadra, il dettaglio di una scheda in alto (ALM2-163): solo la direzione; voci per responsabile, ognuna con la sua voce di legenda', async () => {
  assert.equal((await E('GET', '/api/crm/dashboard/squadra/voce?k=radar')).status, 403, 'un responsabile non vede il dettaglio della squadra');
  assert.equal((await D('GET', '/api/crm/dashboard/squadra/voce?k=altro')).status, 400);
  const s = (await D('GET', '/api/crm/dashboard/squadra')).body;

  // radar: le stesse del numero in alto (arrivate nel mese), nel gruppo del responsabile della BU
  const r = (await D('GET', '/api/crm/dashboard/squadra/voce?k=radar')).body;
  const count = (v, f) => v.groups.reduce((a, g) => a + g.items.filter(x => x.f === f).length, 0);
  assert.equal(count(r, 'pending'), s.company.radar.pending);
  assert.equal(count(r, 'taken'), s.company.radar.taken);
  assert.equal(count(r, 'discarded'), s.company.radar.discarded);
  const re = r.groups.find(g => g.id === eId);
  assert.ok(re && re.bus.length === 1, 'le pre-opportunità di Edilizia vanno al suo responsabile');
  assert.ok(re.items.some(x => x.f === 'pending' && x.late), 'quella di 9 giorni fa è in ritardo');

  // obiettivi: tutti, con lo stato; opportunità: progetti per chi li segue e prese dal radar senza progetto
  const o = (await D('GET', '/api/crm/dashboard/squadra/voce?k=obiettivi')).body;
  assert.equal(o.groups.reduce((a, g) => a + g.items.length, 0), s.company.objectives.total);
  assert.ok(o.groups.flatMap(g => g.items).every(x => ['ok', 'late', 'step'].includes(x.f) && x.subject_id));
  const p = (await D('GET', '/api/crm/dashboard/squadra/voce?k=opportunita')).body;
  const items = p.groups.flatMap(g => g.items);
  assert.equal(items.filter(x => x.f !== 'taken').length, s.company.opportunities.total);
  assert.equal(items.filter(x => x.f === 'taken').length, s.company.opportunities.taken_no_project);
});
