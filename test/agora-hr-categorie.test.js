// ALM2-128 HR Point, ALM2-127 iniziative e Cantiere solidale, ALM2-134 categorie da Target
// (canvas U6MsMxiifbj2WDANpMCdXY, approvato da Dante il 03/12/2026).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { createCalendarioFake } = require('../lib/crm-calendario-fake');
const { daySlots, mondayOf } = require('../routes/hr-point');
const S = require('../lib/crm-sottocategorie');

let server, base, db, gov, D, A, F, aId, fId;
const ADMIN = 'direzione@almacis.it';
const cal = createCalendarioFake();
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 14); return mondayOf(d.toISOString().slice(0, 10)); };

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body, { raw } = {}) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}) },
    body: raw || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const me = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };

before(async () => {
  db = await createDb({});
  ({ app: server, gov } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], calendarioFake: cal }));
  server = server.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  A = as(await login('anna.hr@almacis.it'));
  F = as(await login('fabio@almacis.it'));
  await me(D); aId = await me(A); fId = await me(F);
});
after(() => server?.close());

test('HR Point: orari del giorno dentro le ore, senza occupati e passati', () => {
  const s = daySlots('2030-01-08', [{ start_hm: '09:00', end_hm: '11:00' }], 30, [{ start: '2030-01-08T09:30', end: '2030-01-08T10:00' }], '2030-01-01T00:00');
  assert.deepEqual(s.map(x => `${x.start.slice(11)}${x.free ? '' : '×'}`), ['09:00', '09:30×', '10:00', '10:30']);
});

test('HR Point: chi segue cosa (amministratori), ore, prenota con invito, niente doppioni, annulla', async () => {
  const { types } = (await D('GET', '/api/hr-point')).body;
  assert.ok(types.some(t => t.name === 'Punto di ascolto'));
  const hr = (await D('GET', '/api/hr-point/hr')).body;
  assert.equal((await F('PUT', '/api/hr-point/types', { types: [] })).status, 403);
  const busta = hr.types.find(t => t.name === 'Busta paga');
  const ascolto = hr.types.find(t => t.name === 'Punto di ascolto');
  assert.equal((await D('PUT', '/api/hr-point/types', { types: hr.types.map(t => ({ ...t, hr_user_id: aId })) })).status, 200);
  assert.equal((await F('PUT', '/api/hr-point/hours', { hours: [{ weekday: 1, start: '09:00', end: '11:00' }] })).status, 403, 'F non è HR');
  assert.equal((await A('PUT', '/api/hr-point/hours', { hours: [1, 2, 3, 4, 5].map(weekday => ({ weekday, start: '09:00', end: '11:00' })) })).status, 200);
  const week = nextMonday();
  const slots = (await F('GET', `/api/hr-point/slots?type=${busta.id}&week=${week}`)).body;
  assert.equal(slots.hr.id, aId);
  const free = slots.days.flatMap(d => d.slots).filter(x => x.free);
  assert.ok(free.length >= 4);
  const pick = free[0].start;
  const b = await F('POST', '/api/hr-point/bookings', { type_id: busta.id, start: pick, note: 'straordinari' });
  assert.equal(b.status, 201);
  const ev = cal.created.at(-1);
  assert.equal(ev.subject, 'HR Point · Busta paga');
  assert.equal(ev.attendees[0].emailAddress.address, 'anna.hr@almacis.it');
  assert.equal((await D('POST', '/api/hr-point/bookings', { type_id: busta.id, start: pick })).status, 409, 'orario già preso');
  assert.equal((await F('POST', '/api/hr-point/bookings', { type_id: busta.id, start: `${week}T15:00` })).status, 400, 'fuori dalle ore');
  // riservato: l'invito non dice il motivo
  const free2 = (await F('GET', `/api/hr-point/slots?type=${ascolto.id}&week=${week}`)).body.days.flatMap(d => d.slots).find(x => x.free);
  assert.equal((await F('POST', '/api/hr-point/bookings', { type_id: ascolto.id, start: free2.start })).status, 201);
  assert.equal(cal.created.at(-1).subject, 'Appuntamento HR Point');
  const notes = (await db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'hr' ORDER BY id", [aId])).rows;
  assert.ok(notes.some(n => /Busta paga/.test(n.body)));
  assert.ok(notes.some(n => /appuntamento HR Point per/.test(n.body) && !/ascolto/i.test(n.body)));
  // l'HR vede la settimana; F annulla il suo
  const hrw = (await A('GET', `/api/hr-point/hr?week=${week}`)).body;
  assert.equal(hrw.bookings.length, 2);
  assert.equal((await F('GET', '/api/hr-point/hr')).status, 403);
  const mine = (await F('GET', '/api/hr-point')).body.mine;
  assert.equal((await D('DELETE', `/api/hr-point/bookings/${mine[0].id}`)).status, 200, 'anche un amministratore');
  assert.equal((await F('GET', '/api/hr-point')).body.mine.length, 1);
});

test('iniziative: raccolta con obiettivo, volontariato a turni con i posti', async () => {
  const r = (await F('POST', '/api/iniziative', { title: 'Banco alimentare', kind: 'raccolta', goal: 500, unit: 'kg' })).body;
  await F('POST', `/api/iniziative/${r.id}/partecipo`, { amount: 12 });
  await A('POST', `/api/iniziative/${r.id}/partecipo`, { amount: 8 });
  const v = (await F('POST', '/api/iniziative', { title: 'Itaca', kind: 'volontariato', shifts: [{ day: '2030-12-14', from: '09:00', to: '12:00', seats: 1 }] })).body;
  const ini = (await D('GET', '/api/iniziative')).body.open;
  const key = ini.find(i => i.id === v.id).shifts[0].key;
  assert.equal((await A('POST', `/api/iniziative/${v.id}/partecipo`, { shift: key })).status, 200);
  assert.equal((await D('POST', `/api/iniziative/${v.id}/partecipo`, { shift: key })).status, 409, 'turno pieno');
  const banco = (await D('GET', '/api/iniziative')).body.open.find(i => i.id === r.id);
  assert.equal(banco.reached, 20);
  assert.equal(banco.people, 2);
  assert.equal((await A('PATCH', `/api/iniziative/${r.id}`, { title: 'x' })).status, 403, 'la cambia chi l\'ha creata');
  assert.equal((await F('PATCH', `/api/iniziative/${r.id}`, { closed: true })).status, 200);
  assert.ok((await D('GET', '/api/iniziative')).body.closed.some(i => i.id === r.id));
});

test('Cantiere solidale: metti, lo prendo (una volta), ritirato', async () => {
  const x = (await F('POST', '/api/solidale', { title: 'Trapano', origin: 'mio', category: 'attrezzi', price: 25 })).body;
  assert.equal((await F('POST', `/api/solidale/${x.id}/prendo`)).status, 400, 'non il proprio');
  assert.equal((await A('POST', `/api/solidale/${x.id}/prendo`)).status, 200);
  assert.equal((await D('POST', `/api/solidale/${x.id}/prendo`)).status, 409);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND body LIKE '%Trapano%'", [fId])).rowCount);
  assert.equal((await A('POST', `/api/solidale/${x.id}/stato`, { status: 'ritirato' })).status, 403);
  assert.equal((await F('POST', `/api/solidale/${x.id}/stato`, { status: 'ritirato' })).status, 200);
  const d = (await D('GET', '/api/solidale')).body;
  assert.equal(d.items.find(i => i.id === x.id)?.status, 'ritirato', 'i ritirati restano 14 giorni, in fondo e sbiaditi');
  assert.equal(d.raised, 25);
  assert.equal((await D('GET', '/api/solidale?cat=attrezzi')).status, 200);
});

test('categorie da Target: anteprima, applica, rinomina anche nei fornitori', async () => {
  assert.deepEqual(S.parseTarget([['Codice', 'Descrizione'], ['M1', 'Calcestruzzo'], ['M9', 'Vernici']], { category: 'materiali' }).map(x => x.code), ['M1', 'M9']);
  const asa = (await D('GET', '/api/crm')).body.asa[0].key;
  const s = (await D('POST', '/api/crm/subjects', { name: 'Cementi Srl', roles: ['fornitore'], asa: [asa], supplier_categories: ['materiali'], supplier_subcategories: ['Calcestruzzo'] })).body;
  const csv = Buffer.from('Codice;Descrizione\nM1;Calcestruzzo\nM9;Vernici e pitture\n');
  assert.equal((await F('POST', '/api/crm/sottocategorie/target?category=materiali', null, { raw: csv })).status, 403, 'solo la direzione');
  const prev = (await D('POST', '/api/crm/sottocategorie/target?category=materiali', null, { raw: csv })).body;
  assert.deepEqual(prev.nuove.map(x => x.name), ['Vernici e pitture']);
  assert.deepEqual(prev.codice.map(x => x.name), ['Calcestruzzo']);
  assert.equal((await D('POST', '/api/crm/sottocategorie/target?category=materiali&apply=1', null, { raw: csv })).status, 200);
  assert.ok((await D('GET', '/api/crm')).body.meta.supplierSubcategories.materiali.includes('Vernici e pitture'));
  // Target rinomina M1: passa anche al fornitore
  await D('POST', '/api/crm/sottocategorie/target?category=materiali&apply=1', null, { raw: Buffer.from('Codice;Descrizione\nM1;Calcestruzzo preconfezionato\nM9;Vernici e pitture\n') });
  const after = (await D('GET', `/api/crm/subjects/${s.id}`)).body;
  assert.deepEqual(after.supplier_subcategories, ['Calcestruzzo preconfezionato']);
  const list = (await F('GET', '/api/crm/sottocategorie')).body.categories.find(c => c.key === 'materiali').subs;
  assert.equal(list.find(x => x.name === 'Calcestruzzo preconfezionato').suppliers, 1);
  // una sparita da Target resta, segnata
  await D('POST', '/api/crm/sottocategorie/target?category=materiali&apply=1', null, { raw: Buffer.from('Codice;Descrizione\nM1;Calcestruzzo preconfezionato\n') });
  const gone = (await F('GET', '/api/crm/sottocategorie')).body.categories.find(c => c.key === 'materiali').subs.find(x => x.name === 'Vernici e pitture');
  assert.equal(gone.gone, true);
});

// ALM2-146: chi segue cosa e le ore dei colleghi anche al ruolo «Team HR», non a tutti
test('HR Point: il team HR gestisce chi segue cosa come gli amministratori', async () => {
  const T = as(await login('teamhr.point@almacis.it'));
  await me(T);
  assert.equal((await T('GET', '/api/hr-point/hr')).status, 403, 'senza ruolo non è HR');
  await db.query("INSERT INTO role_assignments (email, role_key) VALUES ('teamhr.point@almacis.it', 'hr')");
  await gov.reload();
  assert.equal((await T('GET', '/api/me')).body.hr, true, 'Impostazioni › Moduli mostra HR Point a chi ha hr in /api/me');
  const hr = await T('GET', '/api/hr-point/hr');
  assert.equal(hr.status, 200);
  assert.equal(hr.body.can_admin, true);
  assert.equal((await T('PUT', '/api/hr-point/types', { types: hr.body.types })).status, 200);
  assert.equal((await T('PUT', '/api/hr-point/hours', { user_id: aId, hours: [{ weekday: 2, start: '14:00', end: '16:00' }] })).status, 200);
  assert.equal((await F('PUT', '/api/hr-point/hours', { user_id: aId, hours: [] })).status, 403);
});
