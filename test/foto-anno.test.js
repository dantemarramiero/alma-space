// ALM2-202 · Foto dell'anno: autori, cuori (non sulle proprie), parità, esclusioni HQSE/HR, quote per Edenred, consenso.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const fa = require('../lib/foto-anno');

let server, base, db, DANTE, ANNA, LUCA, MARCO, ids;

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
  LUCA = as(await login('luca@almacis.it'));
  MARCO = as(await login('marco@almacis.it'));
  const { rows } = await db.query('SELECT id, email FROM users');
  ids = Object.fromEntries(rows.map(r => [r.email.split('@')[0], r.id]));
});
after(async () => { fa.setClock(null); server?.close(); await db?.close(); });

test('le date: prima del 2027 non parte, poi aperto fino al 15/12 alle 23:59 (ora italiana), poi chiuso', () => {
  assert.equal(fa.stato(new Date('2026-12-18T10:00:00Z')).fase, 'presto');
  assert.equal(fa.stato(new Date('2026-12-18T10:00:00Z')).anno, 2027);
  assert.equal(fa.stato(new Date('2027-03-01T10:00:00Z')).fase, 'aperto');
  assert.equal(fa.stato(new Date('2027-12-15T22:59:00Z')).fase, 'aperto'); // 23:59 a Roma
  assert.equal(fa.stato(new Date('2027-12-15T23:01:00Z')).fase, 'chiuso'); // 00:01 del 16/12 a Roma
});

test('Foto dell\'anno: autori, cuori, parità, esclusione, quote e consenso', async () => {
  const { rows: [c] } = await db.query("INSERT INTO cantieri (code, name) VALUES ('C-1', 'Scuola via Roma') RETURNING id");
  const up = async who => (await db.query("INSERT INTO media (owner_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, 10, 10) RETURNING id", [ids[who], Buffer.from([0xff, 0xd8, 0xff])])).rows[0].id;
  const m1 = await up('luca'), m2 = await up('anna');
  const p1 = await LUCA('POST', '/api/posts', { body: 'Tramonto sul ponteggio', media_ids: [m1], cantiere_id: c.id, autori: [ids.marco] });
  assert.equal(p1.status, 201, JSON.stringify(p1.body));
  assert.deepEqual(p1.body.autori, [ids.marco]);
  const p2 = await ANNA('POST', '/api/posts', { body: 'La gru all\'alba', media_ids: [m2], cantiere_id: c.id });
  assert.equal(p2.status, 201);
  await db.query("UPDATE posts SET created_at = '2027-03-01T10:00:00Z' WHERE id = ANY($1::int[])", [[p1.body.id, p2.body.id]]);
  fa.setClock(() => new Date('2027-06-01T10:00:00Z'));

  // gli autori non mettono il cuore sulla propria foto
  assert.equal((await MARCO('POST', `/api/posts/${p1.body.id}/like`)).status, 400);
  assert.equal((await LUCA('POST', `/api/posts/${p1.body.id}/like`)).status, 400);
  assert.equal((await ANNA('POST', `/api/posts/${p1.body.id}/like`)).status, 200);
  assert.equal((await LUCA('POST', `/api/posts/${p2.body.id}/like`)).status, 200);
  await db.query("UPDATE post_likes SET created_at = '2027-04-01T10:00:00Z'");

  // parità 1 a 1: tutte e due in testa; le cifre le vede solo chi carica su Edenred
  let r = await ANNA('GET', '/api/foto-anno');
  assert.equal(r.body.fase, 'aperto');
  assert.equal(r.body.foto.length, 2);
  assert.ok(r.body.foto.every(p => p.in_testa && p.posizione === 1));
  assert.equal(r.body.foto[0].a_testa, undefined);
  assert.equal(r.body.mie.length, 1);
  r = await DANTE('GET', '/api/foto-anno');
  const q = Object.fromEntries(r.body.foto.map(p => [p.id, p.a_testa]));
  assert.equal(q[p1.body.id], 125); // 500 / 2 foto / 2 autori
  assert.equal(q[p2.body.id], 250);

  // HQSE/HR/admin escludono con il motivo; gli altri no
  assert.equal((await ANNA('POST', `/api/foto-anno/${p2.body.id}/escludi`, { motivo: 'x' })).status, 403);
  assert.equal((await DANTE('POST', `/api/foto-anno/${p2.body.id}/escludi`, { motivo: 'Lavoro non in sicurezza' })).status, 200);
  r = await DANTE('GET', '/api/foto-anno');
  assert.equal(r.body.foto.length, 1);
  assert.equal(r.body.escluse.length, 1);
  assert.equal(r.body.foto[0].a_testa, 250);
  const { rows: avvisi } = await db.query("SELECT body FROM notifications WHERE kind = 'foto_anno' AND user_id = $1", [ids.anna]);
  assert.match(avvisi[0].body, /Lavoro non in sicurezza/);
  const csv = await DANTE('GET', '/api/foto-anno/edenred.csv');
  assert.match(csv.body, /250,00/);
  assert.equal((await ANNA('GET', '/api/foto-anno/edenred.csv')).status, 403);

  // gli autori si correggono fino al 15/12
  assert.equal((await ANNA('PUT', `/api/foto-anno/${p1.body.id}/autori`, { user_ids: [] })).status, 403);
  assert.deepEqual((await LUCA('PUT', `/api/foto-anno/${p1.body.id}/autori`, { user_ids: [ids.marco, ids.dante] })).body.autori, [ids.luca, ids.marco, ids.dante]);
  fa.setClock(() => new Date('2027-12-20T10:00:00Z'));
  assert.equal((await LUCA('PUT', `/api/foto-anno/${p1.body.id}/autori`, { user_ids: [] })).status, 400);
  assert.equal((await ANNA('GET', '/api/foto-anno')).body.fase, 'chiuso');

  // medaglia quando la commessa è chiusa
  assert.equal((await ANNA('GET', '/api/foto-anno')).body.numeri.medaglie, 0);
  await db.query("UPDATE cantieri SET status = 'chiuso' WHERE id = $1", [c.id]);
  const med = (await ANNA("GET", "/api/foto-anno")).body.medaglie; assert.equal(med[0]?.medaglia, true, JSON.stringify(med));
  const vincitrice = med[0].foto[0].id;
  // la medaglia si vede sul post, nel profilo di chi l'ha pubblicata e del coautore
  const feed = (await ANNA('GET', '/api/feed')).body;
  assert.equal(feed.posts.find(p => p.id === vincitrice).medaglia, med[0].cantiere);
  assert.equal(feed.posts.filter(p => p.medaglia).length, med[0].foto.length);
  const autore = med[0].foto[0].autori[0], coautore = med[0].foto[0].autori.at(-1);
  const prof = (await ANNA('GET', `/api/profiles/${autore}`)).body;
  assert.equal(prof.posts.find(p => p.id === vincitrice).medaglia, med[0].cantiere);
  assert.deepEqual((await ANNA('GET', `/api/profiles/${coautore}`)).body.medaglie.map(m => m.post_id), [vincitrice]);

  // consenso al primo accesso
  assert.equal((await MARCO('GET', '/api/me')).body.consenso, false);
  assert.equal((await MARCO('POST', '/api/consenso', {})).status, 400);
  assert.equal((await MARCO('POST', '/api/consenso', { accetto: true })).status, 200);
  assert.equal((await MARCO('GET', '/api/me')).body.consenso, true);
});
