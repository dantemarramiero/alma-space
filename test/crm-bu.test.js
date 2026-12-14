// ALM2-192: BU di riferimento su aziende e persone (canvas GCukKDn65cB6nys18Zjgxs).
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

test('ALM2-192: BU dell\'azienda in un clic, BU propria della persona, filtro per BU', async () => {
  const pos = (await api('POST', '/api/crm/subjects', { name: 'Poseidongroup', roles: ['cliente'], asa: ['edilizia'] })).body.id;
  const luca = (await api('POST', '/api/crm/contacts', { first_name: 'Luca', last_name: 'Ferri', links: [{ subject_id: pos, job: 'Acquisti', is_primary: true }] })).body.id;

  // azienda: si cambiano solo le BU, almeno una
  const s = await api('PATCH', `/api/crm/subjects/${pos}`, { asa: ['edilizia', 'impianti'] });
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.asa, ['edilizia', 'impianti']);
  assert.equal((await api('PATCH', `/api/crm/subjects/${pos}`, { asa: [] })).status, 400);

  // persona: parte senza BU sue, le BU dell'azienda arrivano coi collegamenti
  let c = (await api('GET', `/api/crm/contacts/${luca}`)).body;
  assert.deepEqual(c.asa, []);
  assert.deepEqual(c.links[0].asa, ['edilizia', 'impianti']);

  // BU propria: una che non è dell'azienda; una BU che non esiste no
  assert.equal((await api('PATCH', `/api/crm/contacts/${luca}`, { asa: ['inventata'] })).status, 400);
  const p = await api('PATCH', `/api/crm/contacts/${luca}`, { asa: ['facility'] });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.asa, ['facility']);

  // il filtro della lista Persone trova Luca per la BU sua e per quella dell'azienda
  const byOwn = (await api('GET', '/api/crm/contacts?asa=facility')).body.contacts;
  assert.deepEqual(byOwn.map(x => x.id), [luca]);
  assert.deepEqual(byOwn[0].asa, ['facility']);
  assert.ok((await api('GET', '/api/crm/contacts?asa=impianti')).body.contacts.some(x => x.id === luca));
  assert.ok(!(await api('GET', '/api/crm/contacts?asa=restauro')).body.contacts.some(x => x.id === luca));

  // togliere tutte le BU sue si può: restano quelle dell'azienda
  assert.deepEqual((await api('PATCH', `/api/crm/contacts/${luca}`, { asa: [] })).body.asa, []);
  // modificare altro non tocca le BU
  await api('PATCH', `/api/crm/contacts/${luca}`, { asa: ['energy'] });
  c = (await api('PATCH', `/api/crm/contacts/${luca}`, { mobile: '333 1234567' })).body;
  assert.deepEqual(c.asa, ['energy']);
});
