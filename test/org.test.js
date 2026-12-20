// Organigramma: lettura dei dati salvati, conteggio ticket per persona, filtro delle persone vere.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { isPerson } = require('../routes/org');

let server, base, db, cookie;

async function api(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0' }), { db });
  server = app.listen(0);
  server.keepAliveTimeout = 60000; // più lungo di quello di fetch (undici, ~4 s): sotto carico il server chiudeva una connessione mentre veniva riusata (ECONNRESET)
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/auth/dev-login?email=dante@almacis.it`, { redirect: 'manual' });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

after(async () => {
  server?.close();
  await db?.close();
});

test('solo persone vere: niente ospiti, account disattivati o senza posta', () => {
  assert.equal(isPerson({ accountEnabled: true, userType: 'Member', mail: 'a@almacis.it' }), true);
  assert.equal(isPerson({ accountEnabled: true, userType: 'Guest', mail: 'x@esterno.it' }), false);
  assert.equal(isPerson({ accountEnabled: false, userType: 'Member', mail: 'b@almacis.it' }), false);
  assert.equal(isPerson({ accountEnabled: true, userType: 'Member', mail: null }), false);
});

test('organigramma: persone con responsabile e ticket aperti di chi usa Alma Space', async () => {
  const empty = (await api('GET', '/api/org')).body;
  assert.deepEqual(empty, { people: [], sync: null });

  await db.exec(`
    INSERT INTO org_people (oid, name, email, job_title, department, manager_oid) VALUES
      ('ceo', 'Anna Capo', 'anna@almacis.it', 'Amministratore delegato', 'Direzione', NULL),
      ('d1', 'Dante', 'dante@almacis.it', 'Responsabile IT', 'IT', 'ceo'),
      ('m1', 'Marco Tecnico', 'marco@almacis.it', 'Tecnico', 'IT', 'd1');`);
  const me = (await api('GET', '/api/me')).body;
  const done = (await api('POST', '/api/tickets', { title: 'Chiuso', assignee_ids: [me.id], status: 'done' })).body;
  await api('POST', '/api/tickets', { title: 'Aperto', assignee_ids: [me.id] });
  assert.equal(done.status, 'done');

  const { people } = (await api('GET', '/api/org')).body;
  assert.deepEqual(people.map(p => [p.name, p.manager_oid]), [['Anna Capo', null], ['Dante', 'ceo'], ['Marco Tecnico', 'd1']]);
  const dante = people.find(p => p.oid === 'd1');
  assert.equal(dante.user_id, me.id); // collegato all'account di Alma Space per email
  assert.equal(dante.open_tickets, 1);
  assert.equal(people.find(p => p.oid === 'm1').user_id, null);
});

test('Persone: chi è entrato porta la presentazione del profilo, gli altri no (ALM2-157)', async () => {
  await api('PATCH', '/api/me', { bio: '  Seguo l\'IT di Almacis  ' });
  await db.query("UPDATE users SET last_login = now() WHERE email = 'dante@almacis.it'");
  await db.query("INSERT INTO users (email, name, bio) VALUES ('marco@almacis.it', 'Marco Tecnico', 'Mai entrato') ON CONFLICT DO NOTHING");
  const { people } = (await api('GET', '/api/org')).body;
  const dante = people.find(p => p.oid === 'd1');
  assert.equal(dante.has_profile, true);
  assert.equal(dante.bio, 'Seguo l\'IT di Almacis');
  const marco = people.find(p => p.oid === 'm1');
  assert.equal(marco.has_profile, false); // l'account c'è ma non è mai entrato: niente presentazione
  assert.equal(marco.bio, null);
  assert.equal(people.find(p => p.oid === 'ceo').has_profile, false);
});

test('senza Microsoft configurato la lettura da Microsoft risponde 503', async () => {
  const r = await api('POST', '/api/org/sync', {});
  assert.equal(r.status, 503);
});

test('ALM2-210: scegliere dall\'organigramma chi non è mai entrato gli apre l\'account', async () => {
  await db.exec(`
    INSERT INTO org_people (oid, name, email, job_title, department) VALUES
      ('boss:77', 'Pino Operaio', 'Pino@almacis.it', 'Operaio', 'Cantieri'),
      ('noemail', 'Senza Posta', NULL, NULL, NULL);
    INSERT INTO users (email, name) VALUES ('admin.dante@almacis.it', 'admin dante');`);
  const { people } = (await api('GET', '/api/org')).body;
  assert.equal(people.some(p => p.name === 'admin dante'), false); // gli account tecnici non sono persone dell'organigramma
  assert.equal(people.find(p => p.oid === 'boss:77').user_id, null);

  const r = await api('POST', '/api/org/persona', { oid: 'boss:77' });
  assert.equal(r.status, 201);
  const u = (await db.query('SELECT email, name, job_title, oid, last_login FROM users WHERE id = $1', [r.body.id])).rows[0];
  assert.deepEqual([u.email, u.name, u.job_title, u.oid, u.last_login], ['pino@almacis.it', 'Pino Operaio', 'Operaio', null, null]);
  const again = await api('POST', '/api/org/persona', { oid: 'boss:77' });
  assert.deepEqual([again.status, again.body.id], [200, r.body.id]); // la seconda volta riusa l'account

  assert.equal((await api('POST', '/api/org/persona', { oid: 'nessuno' })).status, 404);
  assert.equal((await api('POST', '/api/org/persona', { oid: 'noemail' })).status, 409);
  await db.query("UPDATE users SET suspended_at = now() WHERE email = 'pino@almacis.it'");
  assert.equal((await api('POST', '/api/org/persona', { oid: 'boss:77' })).status, 409);
  assert.equal((await api('GET', '/api/org')).body.people.find(p => p.oid === 'boss:77').suspended, true);
});

test('ALM2-214: /api/org dice chi è operaio (codice BOSS, mestiere, correzione a mano)', async () => {
  await db.exec(`
    INSERT INTO org_people (oid, name, email, job_title, department, qualifica) VALUES
      ('op1', 'Gino Muratore', 'gino@almacis.it', 'Muratore', 'Cantieri', NULL),
      ('op2', 'Ugo Codice', 'ugo@almacis.it', 'Addetto', 'Cantieri', 'Oq'),
      ('im1', 'Ivo Ufficio', 'ivo@almacis.it', 'Elettricista', 'Ufficio tecnico', 'It'),
      ('op3', 'Rino Corretto', 'rino@almacis.it', 'Operaio', 'Cantieri', NULL);`);
  await require('../lib/operai').setOverride(db, 'rino@almacis.it', false, null);
  const { people } = (await api('GET', '/api/org')).body;
  const op = oid => people.find(p => p.oid === oid).operaio;
  assert.deepEqual([op('op1'), op('op2'), op('im1'), op('op3')], [true, true, false, false]);
});
