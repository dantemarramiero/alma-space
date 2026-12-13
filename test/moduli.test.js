// ALM2-171: moduli accesi, solo amministratori o spenti (Impostazioni › Moduli).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const moduli = require('../lib/moduli');

let server, base, db;
const cookies = {};
const ADMIN = 'dante@almacis.it';
const WORKER = 'tommaso.moretti@almacis.it';

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${encodeURIComponent(email)}`, { redirect: 'manual' });
  const c = res.headers.get('set-cookie');
  cookies[email] = c ? c.split(';')[0] : null;
}
async function api(who, method, path, body) {
  const res = await fetch(base + path, {
    method, headers: { cookie: cookies[who] || '', 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

before(async () => {
  moduli._reset();
  db = await createDb({});
  const made = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db });
  server = made.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const e of [ADMIN, WORKER]) await login(e);
});
after(async () => {
  moduli._reset();
  server?.close();
  await db?.close();
});

test('percorsi: il prefisso più lungo vince (Impianti sopra il CRM)', () => {
  assert.equal(moduli.moduleOfPath('/api/crm/impianti/cerca'), 'impianti');
  assert.equal(moduli.moduleOfPath('/api/crm/scheda/3'), 'crm');
  assert.equal(moduli.moduleOfPath('/api/tickets'), 'project');
  assert.equal(moduli.moduleOfPath('/api/ticketsx'), null);
  assert.equal(moduli.moduleOfPath('/api/feed'), null);
});

test('solo gli amministratori cambiano lo stato; Agorà non si spegne', async () => {
  assert.equal((await api(WORKER, 'GET', '/api/impostazioni/moduli')).status, 403);
  assert.equal((await api(WORKER, 'PUT', '/api/impostazioni/moduli/energy', { state: 'off' })).status, 403);
  assert.equal((await api(ADMIN, 'PUT', '/api/impostazioni/moduli/planet', { state: 'off' })).status, 400);
  assert.equal((await api(ADMIN, 'PUT', '/api/impostazioni/moduli/energy', { state: 'boh' })).status, 400);
  assert.equal((await api(ADMIN, 'PUT', '/api/impostazioni/moduli/nessuno', { state: 'off' })).status, 404);
  const r = await api(ADMIN, 'GET', '/api/impostazioni/moduli');
  assert.equal(r.status, 200);
  assert.equal(r.body.modules.find(m => m.key === 'planet').fixed, true);
});

test('spento: API 404 per tutti, anche gli amministratori; /api/me e registro aggiornati', async () => {
  assert.equal((await api(ADMIN, 'PUT', '/api/impostazioni/moduli/strategy', { state: 'off' })).status, 200);
  for (const who of [ADMIN, WORKER]) {
    const r = await api(who, 'GET', '/api/strategy/hoshin');
    assert.equal(r.status, 404);
    assert.equal(r.body.code, 'module_off');
  }
  assert.equal((await api(WORKER, 'GET', '/api/me')).body.moduli.strategy, 'off');
  // il cambio c'è negli ultimi cambi (dal registro)
  const list = await api(ADMIN, 'GET', '/api/impostazioni/moduli');
  assert.ok(list.body.changes.some(c => /Alma Strategy spento/.test(c.label)));
  assert.equal(moduli.isOn('strategy'), false);
  // riacceso: di nuovo raggiungibile (qualunque risposta che non sia «spento»)
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/strategy', { state: 'on' });
  assert.notEqual((await api(WORKER, 'GET', '/api/strategy/hoshin')).body?.code, 'module_off');
});

test('solo amministratori: gli altri non lo raggiungono, gli amministratori sì', async () => {
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/project', { state: 'adm' });
  assert.equal((await api(WORKER, 'GET', '/api/tickets')).body?.code, 'module_off');
  assert.notEqual((await api(ADMIN, 'GET', '/api/tickets')).body?.code, 'module_off');
  assert.equal(moduli.isOn('project'), false); // promemoria fermi finché non è acceso per tutti
  // ricerca: niente ticket e progetti per chi non vede il modulo
  const s = await api(WORKER, 'GET', '/api/search?q=pr');
  assert.equal(s.status, 200);
  assert.deepEqual([s.body.tickets?.length ?? 0, s.body.projects?.length ?? 0], [0, 0]);
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/project', { state: 'on' });
});

test('CRM spento spegne anche Impianti e Procurement', async () => {
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/crm', { state: 'off' });
  const me = (await api(ADMIN, 'GET', '/api/me')).body.moduli;
  assert.equal(me.impianti, 'off');
  assert.equal(me.procurement, 'off');
  assert.equal((await api(ADMIN, 'GET', '/api/crm/impianti/cerca?q=ab')).body?.code, 'module_off');
  const row = (await api(ADMIN, 'GET', '/api/impostazioni/moduli')).body.modules.find(m => m.key === 'impianti');
  assert.deepEqual([row.own, row.state], ['on', 'off']);
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/crm', { state: 'on' });
  assert.equal(moduli.stateOf('impianti'), 'on');
});

test('lo stato resta dopo un riavvio (letto dalla tabella settings)', async () => {
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/hqse', { state: 'adm' });
  moduli._reset();
  assert.equal(moduli.stateOf('hqse'), 'on');
  await moduli.load(db);
  assert.equal(moduli.stateOf('hqse'), 'adm');
  await api(ADMIN, 'PUT', '/api/impostazioni/moduli/hqse', { state: 'on' });
});
