// ALM2-160 Bacheca operai: chi la vede (organigramma + correzione degli amministratori) e «Porta un amico».
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { byRule } = require('../lib/operai');

let server, base, db, DANTE, ANNA;

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: 'dante@almacis.it' }), { db, pushSender: async () => {} });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  DANTE = as(await login('dante@almacis.it'));
  ANNA = as(await login('anna@almacis.it'));
});
after(async () => { server?.close(); await db?.close(); });

test('la regola dell\'organigramma riconosce i mestieri di cantiere', () => {
  assert.equal(byRule({ job_title: 'Operaio specializzato' }), true);
  assert.equal(byRule({ job_title: 'Capo cantiere' }), true);
  assert.equal(byRule({ department: 'Squadra elettricisti' }), false); // il plurale non è un mestiere: si corregge a mano
  assert.equal(byRule({ job_title: 'Impiegata amministrativa', department: 'Amministrazione' }), false);
  assert.equal(byRule(null), false);
  // ALM2-206: il codice qualifica di BOSS, se c'è, decide da solo
  for (const q of ['Oq', 'Os', 'Og', 'Oa', 'Oc']) assert.equal(byRule({ qualifica: q, job_title: q }), true, q);
  for (const q of ['It', 'Ia', 'Q', 'D', 'Tf']) assert.equal(byRule({ qualifica: q, job_title: q }), false, q);
  assert.equal(byRule({ qualifica: 'It', job_title: 'Capo cantiere' }), false); // impiegato tecnico = ufficio
  assert.equal(byRule({ qualifica: null, job_title: 'Muratore' }), true);
});

test('gli amministratori decidono a mano chi vede la bacheca operai', async () => {
  assert.equal((await ANNA('GET', '/api/me')).body.operai, false);
  assert.equal((await ANNA('PUT', '/api/agora/operai', { email: 'anna@almacis.it', operaio: true })).status, 403);
  const r = await DANTE('PUT', '/api/agora/operai', { email: 'Anna@almacis.it', operaio: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.operaio, true);
  assert.equal((await ANNA('GET', '/api/me')).body.operai, true);
  await DANTE('PUT', '/api/agora/operai', { email: 'anna@almacis.it', operaio: null });
  assert.equal((await ANNA('GET', '/api/me')).body.operai, false);
});

test('Porta un amico: servono i dati, il permesso e cosa sa fare o il CV; resta una copia', async () => {
  const ok = { nome: 'Mario', cognome: 'Rossi', email: 'mario.rossi@example.com', mestiere: 'Operaio', descrizione: 'Carpentiere, 10 anni', permesso: true };
  assert.equal((await ANNA('POST', '/api/agora/porta-amico', { ...ok, permesso: false })).status, 400);
  assert.equal((await ANNA('POST', '/api/agora/porta-amico', { ...ok, email: 'mario' })).status, 400);
  assert.equal((await ANNA('POST', '/api/agora/porta-amico', { ...ok, descrizione: '' })).status, 400);
  assert.equal((await ANNA('POST', '/api/agora/porta-amico', { ...ok, cv: { name: 'x.exe', type: 'application/x-msdownload', data: 'AAAA' } })).status, 400);
  const r = await ANNA('POST', '/api/agora/porta-amico', { ...ok, descrizione: '', cv: { name: 'cv', type: 'application/pdf', data: Buffer.from('%PDF-1.4 prova').toString('base64') } });
  assert.equal(r.status, 201);
  assert.equal(r.body.emailed, false); // in prova Microsoft non è configurato
  const { rows: [row] } = await db.query('SELECT nome, cognome, cv_name, cv_mime, octet_length(cv_data) AS n FROM agora_referrals WHERE id = $1', [r.body.id]);
  assert.equal(row.cognome, 'Rossi');
  assert.equal(row.cv_name, 'cv.pdf');
  assert.ok(row.n > 0);
});

test('il tasto in Persone legge chi vede la bacheca operai (solo amministratori)', async () => {
  assert.equal((await ANNA('GET', '/api/agora/operai')).status, 403);
  await DANTE('PUT', '/api/agora/operai', { email: 'luca@almacis.it', operaio: true });
  const r = await DANTE('GET', '/api/agora/operai');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.people['luca@almacis.it'], { regola: false, mano: true, operaio: true });
  await DANTE('PUT', '/api/agora/operai', { email: 'luca@almacis.it', operaio: null });
});
