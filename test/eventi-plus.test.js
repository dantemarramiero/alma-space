// Eventi di Alma Agorà, funzioni nuove (tavole p-evento e p-evento-edit approvate da Dante il 01/12/2026): copertina,
// dove, programma, domande con i totali, lista d'attesa, domande e messaggi, biglietto con QR e check-in, .ics.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { romeNow } = require('../lib/workdays');

let server, base, db, D, E, F, G;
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
const notes = (email, like) => db.query("SELECT n.body FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = 'evento' AND n.body LIKE $2", [email, like]).then(r => r.rows);

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, crmFetchEvents: async () => [] });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('vittoria@almacis.it'));
  F = as(await login('enrico@almacis.it'));
  G = as(await login('fabio@almacis.it'));
});
after(async () => { server?.close(); await db?.close(); });

test('copertina, dove, programma e domande si salvano; le domande tengono le risposte quando si modificano', async () => {
  const cover = (await E('POST', '/api/media?w=1&h=1', null, PNG)).body;
  const other = (await F('POST', '/api/media?w=1&h=1', null, PNG)).body;
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(9), cover_media_id: other.id })).status, 400, 'non la foto di un altro');
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(9), place_kind: 'online', online_url: 'teams.microsoft.com/x' })).status, 400, 'link senza https');
  const r = await E('POST', '/api/eventi', {
    title: 'Festa di Natale', starts_on: day(20), starts_time: '17:30', place: 'Ex Aurum', address: 'Largo Gardone Riviera, Pescara', cover_media_id: cover.id,
    program: [{ time: '17:30', title: 'Aperitivo di benvenuto', note: 'Sala d\'Annunzio' }, { time: '19:00', title: 'Cena e musica dal vivo' }],
    questions: [{ kind: 'scelta', label: 'Menù', options: ['Carne', 'Pesce'] }, { kind: 'si_no', label: 'Navetta da Chieti' }, { kind: 'testo', label: 'Intolleranze' }],
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.cover_id, cover.id);
  assert.equal(r.body.address, 'Largo Gardone Riviera, Pescara');
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(9), questions: [{ kind: 'scelta', label: 'Menù', options: ['Solo una'] }] })).status, 400);
  assert.equal((await E('POST', '/api/eventi', { title: 'X', starts_on: day(9), program: [{ time: '25:00', title: 'No' }] })).status, 400);

  let d = (await F('GET', `/api/eventi/${r.body.id}`)).body;
  assert.deepEqual(d.program.map(p => p.title), ['Aperitivo di benvenuto', 'Cena e musica dal vivo']);
  assert.equal(d.questions.length, 3);
  const [menu, navetta, intoll] = d.questions;
  assert.equal((await F('PUT', `/api/eventi/${r.body.id}/scelte`, { answers: { [menu.id]: 'Carne' } })).status, 409, 'prima si dice «Vengo»');
  await F('PUT', `/api/eventi/${r.body.id}/risposta`, { answer: 'si' });
  await G('PUT', `/api/eventi/${r.body.id}/risposta`, { answer: 'si' });
  assert.equal((await F('PUT', `/api/eventi/${r.body.id}/scelte`, { answers: { [menu.id]: 'Pollo' } })).status, 400);
  await F('PUT', `/api/eventi/${r.body.id}/scelte`, { answers: { [menu.id]: 'Carne', [navetta.id]: 'si', [intoll.id]: 'Senza glutine' } });
  const g = await G('PUT', `/api/eventi/${r.body.id}/scelte`, { answers: { [menu.id]: 'Pesce', [navetta.id]: 'no' } });
  assert.deepEqual(g.body.questions[0].totals, { Carne: 1, Pesce: 1 });
  d = (await G('GET', `/api/eventi/${r.body.id}`)).body;
  assert.equal(d.questions[0].my_value, 'Pesce');
  assert.equal(d.questions[1].totals.si, 1);
  assert.equal(d.questions[2].totals, undefined, 'il testo libero non fa totali');

  // tolta la domanda sul testo, cambiato l'ordine: le altre tengono le risposte
  await E('PATCH', `/api/eventi/${r.body.id}`, { questions: [{ id: navetta.id, kind: 'si_no', label: 'Navetta da Chieti' }, { id: menu.id, kind: 'scelta', label: 'Menù', options: ['Carne', 'Pesce', 'Vegetariano'] }] });
  d = (await F('GET', `/api/eventi/${r.body.id}`)).body;
  assert.deepEqual(d.questions.map(q => q.label), ['Navetta da Chieti', 'Menù']);
  assert.equal(d.questions[1].my_value, 'Carne');
  const csv = (await E('GET', `/api/eventi/${r.body.id}/export`)).body;
  assert.match(csv, /Menù/);
  assert.match(csv, /Carne/);

  // la copertina resta dopo la pulizia delle foto
  await db.query("UPDATE media SET created_at = now() - interval '3 days' WHERE id = $1", [cover.id]);
  await require('../lib/media').purgeMedia(db);
  assert.equal((await db.query('SELECT 1 FROM media WHERE id = $1', [cover.id])).rows.length, 1);
});

test('lista d\'attesa: a posti finiti si entra in fila, quando si libera un posto entra il primo con un avviso', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Visita in cantina', starts_on: day(15), capacity: 2 })).body;
  await D('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  await E('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  const f = await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  assert.equal(f.body.my_answer, 'attesa');
  await G('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si' });
  const seen = (await G('GET', `/api/eventi/${ev.id}`)).body;
  assert.equal(seen.waiting, 2);
  assert.equal(seen.waiting_position, 2);
  assert.equal(seen.ticket, null, 'in attesa niente biglietto');
  assert.equal((await E('GET', `/api/eventi/${ev.id}`)).body.people.waiting.length, 2);
  // chi è dentro e vuole un ospite che non ci sta non perde il posto
  assert.equal((await E('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si', guests: 1 })).status, 409);
  // D non viene più: entra F (primo della fila), G resta in attesa al primo posto
  await D('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'no' });
  assert.equal((await F('GET', `/api/eventi/${ev.id}`)).body.my_answer, 'si');
  assert.equal((await notes('enrico@almacis.it', '%si è liberato un posto%')).length, 1);
  assert.equal((await G('GET', `/api/eventi/${ev.id}`)).body.waiting_position, 1);
  // chi organizza aggiunge posti: entra anche G
  await E('PATCH', `/api/eventi/${ev.id}`, { capacity: 5 });
  assert.equal((await G('GET', `/api/eventi/${ev.id}`)).body.my_answer, 'si');
});

test('biglietto con QR e check-in: lo fa solo chi organizza, una volta, solo per chi viene', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Cena aziendale', starts_on: day(5), starts_time: '20:00', place: 'Trattoria' })).body;
  await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'si', guests: 1 });
  const d = (await F('GET', `/api/eventi/${ev.id}`)).body;
  assert.match(d.ticket.qr, /<svg/);
  assert.equal(d.ticket.guests, 1);
  const { rows: [{ ticket_token: token }] } = await db.query('SELECT ticket_token FROM company_event_rsvps WHERE event_id = $1 AND user_id = $2', [ev.id, await meId(F)]);
  assert.ok(token);
  assert.equal((await G('POST', `/api/eventi/${ev.id}/checkin`, { token })).status, 403);
  assert.equal((await E('POST', `/api/eventi/${ev.id}/checkin`, { token: 'falso' })).status, 404);
  const c = await E('POST', `/api/eventi/${ev.id}/checkin`, { token });
  assert.equal(c.status, 200);
  assert.equal(c.body.already, false);
  assert.equal(c.body.guests, 1);
  assert.equal(c.body.checked_in, 1);
  assert.equal((await E('POST', `/api/eventi/${ev.id}/checkin`, { token })).body.already, true, 'la seconda volta lo dice');
  assert.equal((await E('GET', `/api/eventi/${ev.id}`)).body.checked_in, 1);
  // chi poi dice «Non vengo» ha un biglietto che non vale più
  await db.query('UPDATE company_event_rsvps SET checked_in_at = NULL WHERE event_id = $1', [ev.id]);
  await F('PUT', `/api/eventi/${ev.id}/risposta`, { answer: 'no' });
  assert.equal((await E('POST', `/api/eventi/${ev.id}/checkin`, { token })).status, 409);
  // nel calendario
  const ics = await G('GET', `/api/eventi/${ev.id}/ics`);
  assert.match(ics.type, /text\/calendar/);
  assert.match(ics.body, /DTSTART;TZID=Europe\/Rome:\d{8}T200000/);
  assert.match(ics.body, /DTEND;TZID=Europe\/Rome:\d{8}T220000/);
  assert.match(ics.body, /SUMMARY:Cena aziendale/);
});

test('domande e messaggi: chi organizza sa dei messaggi, chi ha chiesto sa delle risposte; li toglie chi li ha scritti', async () => {
  const ev = (await E('POST', '/api/eventi', { title: 'Torneo di padel', starts_on: day(8) })).body;
  const q = await F('POST', `/api/eventi/${ev.id}/messaggi`, { body: 'C\'è il parcheggio?' });
  assert.equal(q.status, 201);
  assert.equal((await notes('vittoria@almacis.it', 'ha scritto in «Torneo di padel»%')).length, 1);
  const a = await E('POST', `/api/eventi/${ev.id}/messaggi`, { body: 'Sì, gratuito dopo le 17.', parent_id: q.body.id });
  assert.equal(a.body.parent_id, q.body.id);
  assert.equal((await notes('enrico@almacis.it', 'ha risposto in «Torneo di padel»%')).length, 1);
  const r2 = await G('POST', `/api/eventi/${ev.id}/messaggi`, { body: 'Grazie', parent_id: a.body.id });
  assert.equal(r2.body.parent_id, q.body.id, 'le risposte stanno sotto il messaggio principale');
  const d = (await G('GET', `/api/eventi/${ev.id}`)).body;
  assert.equal(d.comments.length, 3);
  assert.equal(d.comments.find(c => c.id === q.body.id).can_delete, false);
  assert.equal((await G('DELETE', `/api/eventi/${ev.id}/messaggi/${q.body.id}`)).status, 403);
  assert.equal((await F('DELETE', `/api/eventi/${ev.id}/messaggi/${q.body.id}`)).status, 200);
  assert.equal((await G('GET', `/api/eventi/${ev.id}`)).body.comments.length, 0, 'via anche le risposte');
});
