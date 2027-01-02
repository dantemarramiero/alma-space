// ALM2-234: la Postazione del Gruppo legge i ticket aperti di una persona (sola lettura, con chiave ed elenco di email).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const moduli = require('../lib/moduli');

const CHIAVE = 'chiave-di-prova';
const ANNA = 'anna@esempio.test', BRUNO = 'bruno@esempio.test', SPENTA = 'spenta@esempio.test', IGNOTA = 'ignota@esempio.test', CAPO = 'capo@esempio.test';
const env = { DEV_LOGIN: '1', PORT: '0', BASE_URL: 'https://alma.esempio.test', ADMIN_EMAILS: CAPO };

let db, anna, bruno, capo;
const servers = [];

async function avvia(extra) {
  const { app } = await createApp(readConfig({ ...env, ...extra }), { db });
  const server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
async function leggi(base, { chiave = CHIAVE, email = ANNA, method = 'GET' } = {}) {
  const res = await fetch(`${base}/api/postazione/ticket`, {
    method, headers: { ...(chiave ? { Authorization: `Bearer ${chiave}` } : {}), ...(email ? { 'X-Persona-Email': email } : {}) },
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}
const uno = async (sql, params) => (await db.query(sql, params)).rows[0].id;
const utente = (email, name) => uno('INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id', [email, name]);
async function ticket(title, chi, { da = null, ...campi } = {}) {
  const f = { title, ...campi }, k = Object.keys(f);
  const id = await uno(`INSERT INTO tickets (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(f));
  for (const u of chi) await db.query('INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by) VALUES ($1, $2, $3)', [id, u, da]);
  return id;
}
const ticketIt = (title, status, chi) => uno(
  "INSERT INTO it_tickets (user_id, person_name, title, body, status, priority, handled_by) VALUES ($1, 'Bruno', $2, 'Non stampa', $3, 'alta', $4) RETURNING id", [bruno, title, status, chi]);
const titoli = r => r.body.ticket.map(t => t.titolo).sort();

let base;
before(async () => {
  db = await createDb({});
  base = await avvia({ POSTAZIONE_CHIAVE: CHIAVE, POSTAZIONE_EMAIL: ` ${ANNA.toUpperCase()}, ${SPENTA},${IGNOTA},${CAPO}` });
  [anna, bruno, capo] = [await utente(ANNA, 'Anna'), await utente(BRUNO, 'Bruno'), await utente(CAPO, 'Capo')];
  const spenta = await utente(SPENTA, 'Spenta');
  await db.query('UPDATE users SET suspended_at = now() WHERE id = $1', [spenta]);
  await ticket('Della persona disattivata', [spenta]);
});
after(async () => {
  servers.forEach(s => s.close());
  await db?.close();
});

test('senza chiave impostata la porta resta chiusa', async () => {
  const chiusa = await avvia({ POSTAZIONE_EMAIL: ANNA });
  for (const chiave of [CHIAVE, null]) {
    const r = await leggi(chiusa, { chiave });
    assert.equal(r.status, 503);
    assert.equal(r.body.ticket, undefined);
  }
});

test('chiave sbagliata o mancante: 401', async () => {
  for (const chiave of ['sbagliata', null, `${CHIAVE}x`]) {
    const r = await leggi(base, { chiave });
    assert.equal(r.status, 401);
    assert.equal(r.body.ticket, undefined);
  }
});

test('email non in elenco, sconosciuta o di una persona disattivata: stessa risposta, nessun dato', async () => {
  const risposte = [];
  for (const email of [BRUNO, IGNOTA, SPENTA]) risposte.push(await leggi(base, { email }));
  for (const r of risposte) {
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, risposte[0].body);
    assert.equal(r.body.ticket, undefined);
  }
  assert.equal((await leggi(base, { email: null })).status, 400);
});

test('elenco delle email vuoto: nessuno', async () => {
  const vuota = await avvia({ POSTAZIONE_CHIAVE: CHIAVE });
  assert.equal((await leggi(vuota)).status, 403);
});

test('solo i ticket aperti della persona, con tutti i campi', async () => {
  const progetto = await uno("INSERT INTO projects (name, owner_id) VALUES ('Sede nuova', $1) RETURNING id", [bruno]);
  const id = await ticket('Preventivo', [anna, bruno], { da: bruno, project_id: progetto, status: 'doing', priority: 'high', due_date: '2027-01-15', description: 'Tre offerte' });
  await ticket('Da fare', [anna]);
  await ticket('In revisione', [anna], { status: 'review' });
  await ticket('Chiuso', [anna], { status: 'done' });
  await ticket('Di Bruno', [bruno]);
  await ticket('Creato da Anna per Bruno', [bruno], { created_by: anna });
  await ticket('Supporto da accettare', [anna], { rda_function: 'it', rda_state: 'pending' });
  await ticket('Supporto rifiutato', [anna], { rda_function: 'it', rda_state: 'rejected' });
  await ticket('Supporto accettato', [anna], { rda_function: 'it', rda_state: 'accepted' });
  for (const [i, testo] of ['primo', 'secondo', 'terzo'].entries()) {
    await db.query('INSERT INTO ticket_comments (ticket_id, user_id, body, created_at) VALUES ($1, $2, $3, $4)', [id, bruno, testo, `2027-01-0${i + 1}T10:00:00Z`]);
  }

  const r = await leggi(base, { email: ' Anna@Esempio.TEST ' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.body.gestionale, 'alma-space');
  assert.deepEqual(titoli(r), ['Da fare', 'In revisione', 'Preventivo', 'Supporto accettato']);
  assert.deepEqual(r.body.ticket.find(t => t.titolo === 'Preventivo'), {
    id: `ticket-${id}`, tipo: 'ticket', numero: `#${id}`, titolo: 'Preventivo', progetto: 'Sede nuova', stato: 'doing', priorita: 'high',
    scadenza: '2027-01-15', assegnato_da: 'Bruno', descrizione: 'Tre offerte',
    commenti: [
      { autore: 'Bruno', testo: 'secondo', data: '2027-01-02T10:00:00.000Z' },
      { autore: 'Bruno', testo: 'terzo', data: '2027-01-03T10:00:00.000Z' },
    ],
    link: `https://alma.esempio.test/app#/tickets/${id}`,
  });
  const semplice = r.body.ticket.find(t => t.titolo === 'Da fare');
  assert.deepEqual([semplice.progetto, semplice.scadenza, semplice.assegnato_da, semplice.commenti], [null, null, null, []]);
});

test('valgono le regole di accesso: i progetti di Alma Energy solo ai membri, anche per un amministratore', async () => {
  const energy = await uno("INSERT INTO projects (name, owner_id, energy) VALUES ('Impianto', $1, true) RETURNING id", [bruno]);
  await ticket('Tetto', [capo], { project_id: energy });
  await ticket('Normale', [capo]);
  assert.deepEqual(titoli(await leggi(base, { email: CAPO })), ['Normale'], 'un amministratore vede solo i suoi, senza Energy');
  await db.query('INSERT INTO energy_members (email) VALUES ($1)', [CAPO]);
  assert.deepEqual(titoli(await leggi(base, { email: CAPO })), ['Normale', 'Tetto']);
});

test('ticket IT presi in carico: non chiusi, annullati, passati a Linear o di altri, e solo per chi è del team IT', async () => {
  const id = await ticketIt('Stampante', 'in_corso', capo);
  for (const s of ['chiuso', 'annullato', 'linear']) await ticketIt(`IT ${s}`, s, capo);
  await ticketIt('IT di Bruno', 'in_corso', bruno);
  await ticketIt('IT di nessuno', 'nuovo', null);
  await ticketIt('IT di Anna', 'in_corso', anna);
  const it = r => r.body.ticket.filter(t => t.tipo === 'it');
  assert.deepEqual(it(await leggi(base, { email: CAPO })), [{
    id: `it-${id}`, tipo: 'it', numero: `#${id}`, titolo: 'Stampante', progetto: null, stato: 'in_corso', priorita: 'alta',
    scadenza: null, assegnato_da: null, descrizione: 'Non stampa', commenti: [], link: 'https://alma.esempio.test/app#/it/ticket',
  }]);
  assert.deepEqual(it(await leggi(base)), [], 'Anna non è del team IT: in Alma Space quella pagina non la vede');
});

test('un modulo spento non dà ticket', async () => {
  try {
    await moduli.setState(db, 'project', 'off', capo);
    assert.deepEqual((await leggi(base)).body.ticket, []);
  } finally {
    await moduli.setState(db, 'project', 'on', capo);
  }
});

test('solo lettura: gli altri metodi non entrano, e la chiave non apre il resto delle API', async () => {
  for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await leggi(base, { method })).status, 401);
  const res = await fetch(`${base}/api/tickets`, { headers: { Authorization: `Bearer ${CHIAVE}`, 'X-Persona-Email': ANNA } });
  assert.equal(res.status, 401);
});
