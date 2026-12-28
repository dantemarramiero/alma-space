// ALM2-102 (tavole F3/F4): eventi interni di Alma Agorà con adesioni, posti, ospiti, elenco per chi organizza,
// promemoria a giorni scelti, foto dal giorno dell'evento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { romeNow } = require('../lib/workdays');

let server, base, db, app, D, E, F, G;
const ADMIN = 'direzione@almacis.it';
const day = (n = 0) => { const d = new Date(`${romeNow().day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body, raw) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(raw ? { 'Content-Type': 'image/png' } : body ? { 'Content-Type': 'application/json' } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, type: res.headers.get('content-type') };
};
const meId = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, crmFetchEvents: async () => [] });
  app = out;
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('vittoria@almacis.it'));
  F = as(await login('enrico@almacis.it'));
  G = as(await login('fabio@almacis.it'));
});
after(async () => { server?.close(); await db?.close(); });

test('chiunque crea un evento e lo organizza; lo modifica solo chi organizza o la direzione', async () => {
  const r = await E('POST', '/api/eventi', { title: 'Cena di Natale Almacis', starts_on: day(19), starts_time: '20:30', place: 'Ristorante', description: 'Menù di pesce', rsvp_by: day(12) });
  assert.equal(r.status, 201);
  assert.equal(r.body.can_edit, true);
  assert.equal(r.body.remind_noreply_days, 3, 'promemoria di serie: 3 giorni prima delle adesioni');
  assert.equal(r.body.remind_going_days, 1);
  assert.equal((await F('PATCH', `/api/eventi/${r.body.id}`, { title: 'No' })).status, 403);
  assert.equal((await D('PATCH', `/api/eventi/${r.body.id}`, { remind_noreply_days: 5 })).body.remind_noreply_days, 5);
  // controlli
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(5), rsvp_by: day(6) })).status, 400, 'adesioni dopo l\'evento');
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(5), starts_time: '25:00' })).status, 400);
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(5), starts_time: '20:00', ends_time: '19:00' })).status, 400);
  const list = (await G('GET', '/api/eventi')).body;
  assert.ok(list.upcoming.some(e => e.id === r.body.id && e.can_edit === false && e.rsvp_open));
});

test('Vengo / Non vengo con ospiti e posti; i numeri a tutti, l\'elenco solo a chi organizza; esporta', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Corso sicurezza in quota', starts_on: day(30), capacity: 3, rsvp_by: day(20) })).body;
  assert.equal((await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si', guests: 1 })).body.going, 1);
  assert.equal((await G('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si', guests: 1 })).body.my_answer, 'attesa', 'posti finiti con l\'ospite: lista d\'attesa');
  const g = await G('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  assert.equal(g.status, 200);
  assert.equal(g.body.my_answer, 'si');
  assert.equal((await D('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' })).body.my_answer, 'attesa', 'posti finiti: lista d\'attesa');
  assert.equal((await D('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'no' })).status, 200);
  // chi cambia idea libera il posto
  assert.equal((await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si', guests: 0 })).body.guests, 0);
  const seen = (await G('GET', `/api/eventi/${ev.id}`)).body;
  assert.equal(seen.going, 2);
  assert.equal(seen.not_going, 1);
  assert.equal(seen.people, undefined, 'chi non viene e chi non ha risposto lo vede chi organizza');
  // ALM2-188: i nomi di chi viene li vedono tutti, senza l'orario di entrata
  assert.deepEqual(seen.attendees.map(a => a.user_id).sort(), [await meId(F), await meId(G)].sort());
  assert.deepEqual(Object.keys(seen.attendees[0]).sort(), ['guests', 'user_id']);
  const org = (await E('GET', `/api/eventi/${ev.id}`)).body;
  assert.equal(org.people.going.length, 2);
  assert.ok(org.people.no_reply.includes(await meId(E)));
  const csv = await E('GET', `/api/eventi/${ev.id}/export`);
  assert.match(csv.type, /text\/csv/);
  assert.match(csv.body, /Viene/);
  assert.equal((await G('GET', `/api/eventi/${ev.id}/export`)).status, 403);
  // adesioni chiuse
  await db.query('UPDATE company_events SET rsvp_by = $2 WHERE id = $1', [ev.id, day(-1)]);
  assert.equal((await G('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'no' })).status, 409);
});

test('promemoria: a chi non ha risposto N giorni prima delle adesioni, a chi viene M giorni prima; una volta sola', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Giornata in cantiere a Chieti', starts_on: day(1), place: 'Chieti', remind_going_days: 1, rsvp_by: day(1), remind_noreply_days: 2 })).body;
  await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  await D('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'no' });
  const noon = new Date(`${day(0)}T11:00:00Z`);
  await app.eventReminders.run(noon);
  const q = (email, like) => db.query("SELECT n.body, n.link FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = 'evento' AND n.body LIKE $2", [email, like]).then(r => r.rows);
  assert.equal((await q('fabio@almacis.it', '%non hai ancora detto se vieni%')).length, 1, 'G non ha risposto');
  assert.equal((await q('direzione@almacis.it', '%non hai ancora detto%')).length, 0, 'D ha risposto no');
  assert.equal((await q('vittoria@almacis.it', '%non hai ancora detto%')).length, 0, 'chi organizza non riceve il sollecito');
  const go = await q('enrico@almacis.it', 'ti ricorda%ci vediamo domani%');
  assert.equal(go.length, 1);
  assert.equal(go[0].link, `/eventi/${ev.id}`);
  await app.eventReminders.run(noon);
  assert.equal((await q('fabio@almacis.it', '%non hai ancora detto se vieni%')).length, 1, 'una volta sola');
  // spostato l'evento: chi viene lo sa subito
  await E('PATCH', `/api/eventi/${ev.id}`, { starts_time: '09:00' });
  assert.equal((await q('enrico@almacis.it', 'ha cambiato%')).length, 1);
});

test('foto: dal giorno dell\'evento; le toglie chi le ha caricate o chi organizza; restano dopo la pulizia', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Festa d\'estate', starts_on: day(3) })).body;
  const m = (await G('POST', '/api/media?w=1&h=1', null, PNG)).body;
  assert.equal((await G('POST', `/api/eventi/${ev.id}/foto`, { media_ids: [m.id] })).status, 409, 'prima dell\'evento no');
  await db.query('UPDATE company_events SET starts_on = $2 WHERE id = $1', [ev.id, day(0)]);
  const m2 = (await F('POST', '/api/media?w=1&h=1', null, PNG)).body;
  assert.equal((await G('POST', `/api/eventi/${ev.id}/foto`, { media_ids: [m2.id] })).status, 400, 'non si usano le foto degli altri');
  assert.equal((await G('POST', `/api/eventi/${ev.id}/foto`, { media_ids: [m.id] })).status, 201);
  const d = (await F('GET', `/api/eventi/${ev.id}`)).body;
  assert.equal(d.photos.length, 1);
  assert.equal(d.photos[0].can_delete, false);
  assert.equal((await F('DELETE', `/api/eventi/${ev.id}/foto/${d.photos[0].id}`)).status, 403);
  await db.query("UPDATE media SET created_at = now() - interval '3 days' WHERE id = $1", [m.id]);
  await require('../lib/media').purgeMedia(db);
  assert.equal((await db.query('SELECT 1 FROM media WHERE id = $1', [m.id])).rows.length, 1, 'la pulizia non porta via le foto degli eventi');
  assert.equal((await E('DELETE', `/api/eventi/${ev.id}/foto/${d.photos[0].id}`)).status, 200, 'chi organizza la toglie');
});
