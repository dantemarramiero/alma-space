// ALM2-190: chiamate collegate ad aziende, persone e progetti, con la nota obbligatoria (canvas EDW2ETkmHk3npPKPXyXkgg).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, cookie;
const CAPO = 'capo@almacis.it';
async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: CAPO }), { db });
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/auth/dev-login?email=${encodeURIComponent(CAPO)}`, { redirect: 'manual' });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(async () => { server?.close(); await db?.close(); });

test('ALM2-190: una chiamata va su persona, azienda e progetto, con la nota obbligatoria', async () => {
  const asa = (await api('GET', '/api/crm/asa')).body.asa[0].key;
  const pos = (await api('POST', '/api/crm/subjects', { name: 'Poseidongroup', roles: ['cliente'], asa: [asa] })).body.id;
  const luca = (await api('POST', '/api/crm/contacts', { first_name: 'Luca', last_name: 'Ferri', links: [{ subject_id: pos, job: 'Acquisti' }] })).body.id;
  const paolo = (await api('POST', '/api/crm/contacts', { first_name: 'Paolo', last_name: 'Verdi' })).body.id;
  const proj = (await api('POST', '/api/projects', { name: 'FV capannone B' })).body.id;

  const base = { contact_ids: [luca], subject_ids: [pos], project_ids: [proj], date: '2026-12-12', time: '10:40', minutes: 15, direction: 'out' };
  // senza nota non si salva, e nemmeno senza nessuno
  assert.equal((await api('POST', '/api/crm/calls', { ...base, body: '   ' })).status, 400);
  assert.equal((await api('POST', '/api/crm/calls', { ...base, contact_ids: [], subject_ids: [], body: 'x' })).status, 400);
  assert.equal((await api('POST', '/api/crm/calls', { ...base, time: '25:00', body: 'x' })).status, 400);

  const r = await api('POST', '/api/crm/calls', { ...base, body: 'Offerta FV entro fine gennaio.', step: { title: 'Rilievo coperture', due_date: '2026-12-19' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.kind, 'telefonata');
  assert.equal(r.body.contact_id, luca);
  assert.equal(r.body.call_time, '10:40');
  assert.equal(r.body.call_minutes, 15);
  assert.equal(r.body.call_direction, 'out');
  assert.deepEqual(r.body.refs.map(x => `${x.type}${x.id}`), [`s${pos}`]);
  assert.deepEqual(r.body.projects.map(p => p.id), [proj]);
  assert.ok(r.body.step_id, 'prossimo passo creato');

  // una sola volta su persona, azienda e progetto
  assert.equal((await api('GET', `/api/crm/contacts/${luca}/notes`)).body.length, 1);
  const inPos = (await api('GET', `/api/crm/subjects/${pos}/notes`)).body;
  assert.equal(inPos.length, 1);
  assert.equal(inPos[0].via, 'Luca Ferri');
  const inProj = (await api('GET', `/api/projects/${proj}/notes`)).body;
  assert.equal(inProj.length, 1);
  assert.equal(inProj[0].crm_call, true);
  assert.equal(inProj[0].crm_id, r.body.id);
  assert.equal(inProj[0].home_name, 'Luca Ferri');

  // modifica: un'altra persona, niente progetto; la nota resta obbligatoria
  assert.equal((await api('PUT', `/api/crm/calls/${r.body.id}`, { ...base, body: '' })).status, 400);
  const u = await api('PUT', `/api/crm/calls/${r.body.id}`, { ...base, contact_ids: [luca, paolo], project_ids: [], minutes: 20, direction: 'in', body: 'Mi ha richiamato lui.' });
  assert.equal(u.status, 200);
  assert.equal(u.body.call_direction, 'in');
  assert.deepEqual(u.body.refs.map(x => `${x.type}${x.id}`).sort(), [`c${paolo}`, `s${pos}`].sort());
  assert.equal((await api('GET', `/api/crm/contacts/${paolo}/notes`)).body.length, 1);
  assert.equal((await api('GET', `/api/projects/${proj}/notes`)).body.length, 0);

  // fissare in alto o cambiare il testo dalla nota non toglie le schede della chiamata
  const p = await api('PATCH', `/api/crm/notes/${r.body.id}`, { pinned: true, body: 'Mi ha richiamato lui, senza @.' });
  assert.equal(p.status, 200);
  assert.equal(p.body.refs.length, 2);

  // una nota normale non si modifica come chiamata
  const plain = (await api('POST', `/api/crm/subjects/${pos}/notes`, { body: 'nota' })).body.id;
  assert.equal((await api('PUT', `/api/crm/calls/${plain}`, { ...base, body: 'x' })).status, 400);
});
