// ALM2-154: aziende e contatti citati con @ nelle note del CRM. La nota resta della scheda dove è scritta e compare
// anche in quella citata («Citata nella nota di …»); togliere «@Nome» dal testo toglie la citazione.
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

test('ALM2-154: una nota cita un\'azienda e un contatto e compare anche nelle loro schede', async () => {
  const asa = (await api('GET', '/api/crm/asa')).body.asa[0].key;
  const mk = async name => (await api('POST', '/api/crm/subjects', { name, roles: ['cliente'], asa: [asa] })).body.id;
  const pos = await mk('Poseidongroup');
  const rossi = await mk('Studio Rossi Architetti');
  const stella = (await api('POST', '/api/crm/contacts', { first_name: 'Stella', last_name: 'Martini' })).body.id;
  assert.ok(stella, 'contatto creato');

  const r = await api('POST', `/api/crm/subjects/${pos}/notes`, {
    kind: 'telefonata', body: 'Il progetto lo firma @Studio Rossi Architetti, chiedere a @Stella Martini le tavole.',
    refs: [{ type: 's', id: rossi }, { type: 'c', id: stella }, { type: 's', id: 999999 }, { type: 'x', id: 1 }],
  });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.refs.map(x => `${x.type}${x.id}:${x.name}`).sort(), [`c${stella}:Stella Martini`, `s${rossi}:Studio Rossi Architetti`].sort());
  assert.equal(r.body.home_name, 'Poseidongroup');

  // nella scheda citata: c'è, marcata come citata; nella scheda di partenza no
  const inRossi = (await api('GET', `/api/crm/subjects/${rossi}/notes`)).body;
  assert.equal(inRossi.length, 1);
  assert.equal(inRossi[0].cited, true);
  assert.equal(inRossi[0].home_name, 'Poseidongroup');
  const inStella = (await api('GET', `/api/crm/contacts/${stella}/notes`)).body;
  assert.equal(inStella.length, 1);
  assert.equal(inStella[0].cited, true);
  const inPos = (await api('GET', `/api/crm/subjects/${pos}/notes`)).body;
  assert.equal(inPos.length, 1);
  assert.equal(inPos[0].cited, false);

  // modifica senza refs: tolto «@Stella Martini» dal testo, la citazione del contatto se ne va, quella dello studio resta
  const p = await api('PATCH', `/api/crm/notes/${r.body.id}`, { body: 'Il progetto lo firma @Studio Rossi Architetti.' });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.refs.map(x => x.type + x.id), [`s${rossi}`]);
  assert.equal((await api('GET', `/api/crm/contacts/${stella}/notes`)).body.length, 0);
  assert.equal((await api('GET', `/api/crm/subjects/${rossi}/notes`)).body.length, 1);

  // con refs vuoti non cita più nessuno
  const q = await api('PATCH', `/api/crm/notes/${r.body.id}`, { refs: [] });
  assert.deepEqual(q.body.refs, []);
  assert.equal((await api('GET', `/api/crm/subjects/${rossi}/notes`)).body.length, 0);
});
