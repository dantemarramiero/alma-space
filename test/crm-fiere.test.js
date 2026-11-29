// ALM2-109 (canvas CRM v19): fiere con partecipanti, evento in Outlook, contatti segnati da soli, biglietti d'ingresso, proposte di Alma.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { createCalendarioFake } = require('../lib/crm-calendario-fake');
const F = require('../lib/crm-fiere');

let server, base, db, cal, D, E, G;
const ADMIN = 'direzione@almacis.it';
const today = F.todayRome();
const plus = n => F.addDays(today, n);
const prompts = [];
async function fakeOpenAI(url, init) {
  const input = String(JSON.parse(init.body).input);
  prompts.push(input);
  const fiere = [
    { nome: 'Accadueo', data_inizio: plus(100), data_fine: plus(102), luogo: 'BolognaFiere', sito: 'https://www.accadueo.example', perche: 'gestori del servizio idrico', fonte: 'https://www.accadueo.example/date' },
    { nome: 'Fiera Vecchia', data_inizio: '2020-01-01', data_fine: '2020-01-03', luogo: 'Altrove', sito: 'https://vecchia.example' },
    { nome: 'Senza sito', data_inizio: plus(50) },
  ];
  return { ok: true, json: async () => ({ output_text: JSON.stringify({ fiere }), output: [{ type: 'web_search_call' }], usage: { input_tokens: 800, output_tokens: 200 } }) };
}

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body, headers = {}) => {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, type: res.headers.get('content-type') };
};
const meId = async who => (await who('GET', '/api/me')).body.id ?? (await who('GET', '/api/me')).body.user?.id;
const form = (path, fields) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });

before(async () => {
  db = await createDb({});
  cal = createCalendarioFake();
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], calendarioFake: cal, radarFetch: fakeOpenAI });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('edile@almacis.it'));
  G = as(await login('reti@almacis.it'));
});
after(async () => { server?.close(); await db?.close(); });

test('nuova fiera: partecipanti con i loro giorni, evento di Outlook creato, aggiornato e annullato', async () => {
  const [eId, gId] = [await meId(E), await meId(G)];
  assert.equal((await D('POST', '/api/crm/fiere', { name: 'X', date_from: plus(5), date_to: plus(3) })).status, 400);
  assert.equal((await D('POST', '/api/crm/fiere', { name: 'X', date_from: plus(1), date_to: plus(3), people: [{ user_id: eId, day_from: plus(9) }] })).status, 400);
  const r = await D('POST', '/api/crm/fiere', { name: 'Ecomondo Test', date_from: plus(10), date_to: plus(13), place: 'Rimini Fiera', stand: 'B5 112', outlook: true,
    people: [{ user_id: await meId(D) }, { user_id: eId, day_from: plus(10), day_to: plus(11) }, { user_id: gId }] });
  assert.equal(r.status, 201);
  assert.equal(r.body.in_outlook, true);
  assert.equal(r.body.phase, 'prossima');
  const ev = cal.created.at(-1);
  assert.equal(ev.isAllDay, true);
  assert.equal(ev.start.dateTime, `${plus(10)}T00:00:00`);
  assert.equal(ev.end.dateTime, `${plus(14)}T00:00:00`); // fine esclusiva: il giorno dopo l'ultimo
  assert.equal(ev.location.displayName, 'Rimini Fiera');
  assert.deepEqual(ev.attendees.map(a => a.emailAddress.address).sort(), ['edile@almacis.it', 'reti@almacis.it']); // l'organizzatore non è invitato
  // l'invito ai colleghi arriva anche in campanella
  await new Promise(x => setTimeout(x, 60));
  const { rows: n } = await db.query("SELECT n.body FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = 'reti@almacis.it' AND n.kind = 'crm'");
  assert.ok(n.some(x => /Ecomondo Test/.test(x.body)));
  // un partecipante cambia le date: l'evento si sposta e Giulia esce dagli invitati
  const p = await E('PATCH', `/api/crm/fiere/${r.body.id}`, { date_to: plus(12), people: [{ user_id: await meId(D) }, { user_id: eId }] });
  assert.equal(p.status, 200);
  const live = cal.events.find(x => x.id === ev.id);
  assert.equal(live.end.dateTime, `${plus(13)}T00:00:00`);
  assert.deepEqual(live.attendees.map(a => a.emailAddress.address), ['edile@almacis.it']);
  // chi non c'entra non la modifica
  assert.equal((await G('PATCH', `/api/crm/fiere/${r.body.id}`, { name: 'Altro' })).status, 403);
  // la scheda mostra le risposte all'invito
  const s = (await D('GET', `/api/crm/fiere/${r.body.id}`)).body;
  assert.deepEqual(s.replies.map(x => x.email), ['edile@almacis.it']);
  assert.equal(s.can_edit, true);
  // cancellata: evento annullato
  assert.equal((await D('DELETE', `/api/crm/fiere/${r.body.id}`)).status, 200);
  assert.ok(cal.deleted.includes(ev.id));
  assert.equal((await D('GET', `/api/crm/fiere/${r.body.id}`)).status, 404);
});

test('nei giorni di fiera le schede nuove di un partecipante si segnano da sole; fuori dai suoi giorni no', async () => {
  const [dId, eId] = [await meId(D), await meId(E)];
  const f = (await D('POST', '/api/crm/fiere', { name: 'Fiera di Oggi', date_from: plus(-1), date_to: plus(2), outlook: false,
    people: [{ user_id: dId }, { user_id: eId, day_from: plus(1), day_to: plus(2) }] })).body;
  assert.equal(f.phase, 'in_corso');
  assert.equal((await D('GET', '/api/crm/fiere/oggi')).body.fair.id, f.id);
  assert.equal((await E('GET', '/api/crm/fiere/oggi')).body.fair, null, 'Marco va domani: oggi niente');
  // azienda al volo: origine «Fiera o evento» e collegata
  const s = (await D('POST', '/api/crm/subjects/rapida', { name: 'Hera Fiera Spa' })).body;
  assert.equal(s.origin, 'Fiera o evento');
  assert.equal(s.fair.id, f.id);
  // contatto a mano
  const c = (await D('POST', '/api/crm/contacts', { first_name: 'Luca', last_name: 'Ferretti', email: 'l.ferretti@hera.example', links: [{ subject_id: s.id }] })).body;
  assert.equal(c.fair.id, f.id);
  // tolta la spunta: non c'entra
  const no = (await D('POST', '/api/crm/contacts', { first_name: 'Non', last_name: 'Fiera', fiera: false })).body;
  assert.equal(no.fair, null);
  // con Alma: fonte «alma»
  await D('POST', '/api/crm/contacts', { first_name: 'Paolo', last_name: 'Ricci' }, { 'X-Alma-Fonte': 'alma' });
  // chi non è partecipante oggi: niente
  const other = (await E('POST', '/api/crm/contacts', { first_name: 'Anna', last_name: 'Altrove' })).body;
  assert.equal(other.fair, null);
  const card = (await D('GET', `/api/crm/fiere/${f.id}`)).body;
  assert.equal(card.numbers.subjects, 1);
  assert.equal(card.numbers.contacts, 2);
  assert.deepEqual(card.contacts.map(x => x.source).sort(), ['alma', 'mano', 'mano']);
  const luca = card.contacts.find(x => x.contact_name === 'Luca Ferretti');
  assert.equal(luca.contact_company, 'Hera Fiera Spa');
  assert.equal(card.contacts.find(x => x.subject_name === 'Hera Fiera Spa').subject_new, true);
  // aggiunto e tolto a mano
  const add = await E('POST', `/api/crm/fiere/${f.id}/contatti`, { contact_id: other.id });
  assert.equal(add.status, 201);
  const cid = (await D('GET', `/api/crm/fiere/${f.id}`)).body.contacts.find(x => x.contact_id === other.id).id;
  assert.equal((await E('DELETE', `/api/crm/fiere/${f.id}/contatti/${cid}`)).status, 200);
  // elenco: in corso
  const all = (await G('GET', '/api/crm/fiere')).body;
  assert.ok(all.in_corso.some(x => x.id === f.id && x.numbers.contacts === 2));
});

test('collega dopo: le mie schede create nei giorni della fiera (± giorni scelti), solo mie, in blocco', async () => {
  // Giulia (reti) non è in nessuna fiera: le sue schede non si segnano da sole
  const s = (await G('POST', '/api/crm/subjects/rapida', { name: 'Campiglio Impianti Srl' })).body;
  const c = (await G('POST', '/api/crm/contacts', { first_name: 'Sara', last_name: 'Neve', links: [{ subject_id: s.id }] })).body;
  const old = (await G('POST', '/api/crm/contacts', { first_name: 'Mario', last_name: 'Pista' })).body;
  const before = (await G('POST', '/api/crm/contacts', { first_name: 'Troppo', last_name: 'Prima' })).body;
  const other = (await E('POST', '/api/crm/contacts', { first_name: 'Di', last_name: 'Marco' })).body;
  assert.equal(s.fair ?? null, null);
  // fiera di ieri e l'altro ieri, creata dopo: Mario l'ha messo due giorni fa, «Troppo Prima» sei giorni fa
  await db.query(`UPDATE crm_contacts SET created_at = now() - interval '2 days' WHERE id = $1`, [old.id]);
  await db.query(`UPDATE crm_contacts SET created_at = now() - interval '6 days' WHERE id = $1`, [before.id]);
  const f = (await G('POST', '/api/crm/fiere', { name: 'Madonna di Campiglio 2026', date_from: plus(-2), date_to: plus(-1), outlook: false })).body;
  assert.equal(f.phase, 'passata');
  // dopo = 1 (di serie): ci sono anche quelli di oggi; Marco e i 6 giorni fa no
  let r = (await G('GET', `/api/crm/fiere/${f.id}/da-collegare`)).body;
  assert.equal(r.dopo, 1);
  assert.deepEqual(r.contacts.map(x => x.name).sort(), ['Mario Pista', 'Sara Neve']);
  assert.deepEqual(r.subjects.map(x => x.name), ['Campiglio Impianti Srl']);
  assert.equal(r.contacts.find(x => x.name === 'Sara Neve').company, 'Campiglio Impianti Srl');
  // senza giorni dopo: solo Mario
  r = (await G('GET', `/api/crm/fiere/${f.id}/da-collegare?dopo=0`)).body;
  assert.deepEqual(r.contacts.map(x => x.name), ['Mario Pista']);
  // collega: la spunta tolta a Sara resta fuori; id non miei o fuori dai giorni ignorati
  const ok = await G('POST', `/api/crm/fiere/${f.id}/collega-giorni`, { subject_ids: [s.id], contact_ids: [old.id, other.id, before.id], dopo: 1 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.added, 2);
  const card = (await G('GET', `/api/crm/fiere/${f.id}`)).body;
  assert.equal(card.numbers.contacts, 1);
  assert.equal(card.numbers.subjects, 1);
  // già collegati: non tornano nell'elenco
  r = (await G('GET', `/api/crm/fiere/${f.id}/da-collegare`)).body;
  assert.deepEqual(r.contacts.map(x => x.name), ['Sara Neve']);
  assert.equal(r.subjects.length, 0);
});

test('il biglietto digitale in fiera: chi lascia i suoi dati è della fiera, e dopo «Conferma» con fonte «biglietto»', async () => {
  const dId = await meId(D);
  const f = (await D('POST', '/api/crm/fiere', { name: 'Fiera del Biglietto', date_from: today, date_to: today, outlook: false, people: [{ user_id: dId }] })).body;
  await D('PATCH', '/api/biglietto', { accept_leads: true });
  const token = (await D('GET', '/api/biglietto')).body.url.split('/biglietto/')[1];
  const ok = await form(`/biglietto/${token}/lascia`, { nome: 'Anna', cognome: 'Moretti', email: 'a.moretti@iren.example', azienda: 'Iren Fiera', consenso: '1' });
  assert.equal(ok.status, 303);
  const leads = (await D('GET', '/api/biglietto/contatti')).body.leads;
  const l = leads.find(x => x.email === 'a.moretti@iren.example');
  assert.equal(l.fair_name, 'Fiera del Biglietto');
  let card = (await D('GET', `/api/crm/fiere/${f.id}`)).body;
  assert.equal(card.numbers.to_confirm, 1);
  assert.equal(card.leads[0].email, 'a.moretti@iren.example');
  const conf = await D('POST', `/api/biglietto/contatti/${l.id}/conferma`, {});
  assert.equal(conf.status, 200);
  card = (await D('GET', `/api/crm/fiere/${f.id}`)).body;
  assert.equal(card.numbers.to_confirm, 0);
  const anna = card.contacts.find(x => x.contact_name === 'Anna Moretti');
  assert.equal(anna.source, 'biglietto');
  assert.ok(card.numbers.from_card >= 1);
});

test('biglietto d\'ingresso: lo carica chi ci va (o chi organizza), ognuno apre il suo il giorno della fiera', async () => {
  const [dId, eId, gId] = [await meId(D), await meId(E), await meId(G)];
  const f = (await D('POST', '/api/crm/fiere', { name: 'Fiera Ingresso', date_from: today, date_to: plus(1), outlook: false, people: [{ user_id: dId }, { user_id: eId }] })).body;
  const pdf = Buffer.from('%PDF-1.4 biglietto');
  const up = await E('POST', `/api/crm/fiere/${f.id}/biglietti?user_id=${eId}&name=ingresso.pdf&type=application/pdf`, pdf, { 'Content-Type': 'application/octet-stream' });
  assert.equal(up.status, 201);
  assert.equal((await G('POST', `/api/crm/fiere/${f.id}/biglietti?user_id=${eId}&name=x.pdf`, pdf, { 'Content-Type': 'application/octet-stream' })).status, 403);
  assert.equal((await D('POST', `/api/crm/fiere/${f.id}/biglietti?user_id=${gId}&name=x.pdf`, pdf, { 'Content-Type': 'application/octet-stream' })).status, 400); // non è partecipante
  const mine = (await E('GET', '/api/crm/fiere/oggi')).body;
  assert.equal(mine.ticket.id, up.body.id);
  const file = await E('GET', `/api/crm/fiere/biglietti/${up.body.id}`);
  assert.equal(file.status, 200);
  assert.match(file.type, /application\/pdf/);
  // uno per tutti: chi non ha il suo vede quello comune
  const all = await D('POST', `/api/crm/fiere/${f.id}/biglietti?name=tutti.png&type=image/png`, Buffer.from('png'), { 'Content-Type': 'application/octet-stream' });
  assert.equal((await D('GET', '/api/crm/fiere/oggi')).body.ticket.id, all.body.id);
  assert.equal((await E('GET', '/api/crm/fiere/oggi')).body.ticket.id, up.body.id, 'il suo prima di quello comune');
  const card = (await D('GET', `/api/crm/fiere/${f.id}`)).body;
  assert.equal(card.people.find(p => p.user_id === eId).ticket, true);
  assert.equal(card.tickets.length, 2);
});

test('proposte di Alma: una ricerca per BU, solo fiere future con il sito, «Non ci interessa» non torna', async () => {
  prompts.length = 0;
  const r = await D('POST', '/api/crm/fiere/proposte/cerca', {});
  assert.equal(r.status, 200);
  assert.ok(prompts.length >= 3, 'una ricerca per ogni BU con una descrizione');
  assert.match(prompts[0], /Rispondi solo con/);
  let list = (await D('GET', '/api/crm/fiere/proposte')).body;
  const acc = list.proposte.filter(x => x.name === 'Accadueo');
  assert.ok(acc.length >= 1);
  assert.ok(!list.proposte.some(x => x.name === 'Senza sito'));
  const vecchia = list.proposte.find(x => x.name === 'Fiera Vecchia');
  assert.ok(!vecchia || vecchia.date_from === null, 'date fuori periodo tolte');
  // crea dalla proposta
  const made = await D('POST', '/api/crm/fiere', { name: 'Accadueo', date_from: acc[0].date_from, date_to: acc[0].date_to, outlook: false, suggestion_id: acc[0].id });
  assert.equal(made.status, 201);
  list = (await D('GET', '/api/crm/fiere/proposte')).body;
  assert.equal(list.proposte.find(x => x.id === acc[0].id).fair_id, made.body.id);
  // scartata: sparisce e una nuova ricerca non la rimette
  const other = list.proposte.find(x => x.name === 'Accadueo' && x.id !== acc[0].id) || list.proposte.find(x => x.id !== acc[0].id);
  if (other) {
    assert.equal((await D('POST', `/api/crm/fiere/proposte/${other.id}`, { status: 'scartata' })).status, 200);
    await D('POST', '/api/crm/fiere/proposte/cerca', {});
    assert.ok(!(await D('GET', '/api/crm/fiere/proposte')).body.proposte.some(x => x.id === other.id));
  }
  assert.ok((await D('GET', '/api/crm/fiere')).body.proposte >= 0);
});

test('lib: evento di tutto il giorno e testo delle date', () => {
  const b = F.eventBody({ id: 7, name: 'SAIE', date_from: '2026-10-15', date_to: '2026-10-18', place: 'Bologna', stand: 'A1' },
    [{ name: 'Dante', email: 'd@x.it' }, { name: 'Marco', email: 'm@x.it', day_from: '2026-10-15', day_to: '2026-10-16' }], { organizerEmail: 'd@x.it', baseUrl: 'https://a.b' });
  assert.equal(b.end.dateTime, '2026-10-19T00:00:00');
  assert.deepEqual(b.attendees.map(a => a.emailAddress.address), ['m@x.it']);
  assert.match(b.body.content, /Marco \(15–16 ott\)/);
  assert.match(b.body.content, /a\.b\/app#\/crm\/fiere\/7/);
  assert.equal(F.rangeText('2026-10-30', '2026-11-02'), '30 ott – 2 nov');
});
