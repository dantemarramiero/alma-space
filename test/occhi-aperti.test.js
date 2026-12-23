// ALM2-225 · Occhi aperti: invio, chi vede che cosa, presa in carico, chiusura, condivisione senza nome, foto e video, avvisi.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const O = require('../lib/occhi-aperti');
const moduli = require('../lib/moduli');

let server, base, db, DANTE, ANNA, LUCA, MARCO, ids, sito;
const spinte = [];
const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(200, 7)]);

const as = cookie => async (method, path, body, headers = {}) => {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buf, body: res.headers.get('content-type')?.includes('json') ? JSON.parse(buf.toString()) : buf.toString() };
};
const login = async email => (await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const foto = async who => (await who('POST', '/api/media?w=10&h=10', FOTO)).body.id;
const avvisi = async who => (await db.query("SELECT body, link FROM notifications WHERE user_id = $1 AND kind = 'occhi_aperti' ORDER BY id", [ids[who]])).rows;

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: 'dante@almacis.it' }), { db, pushSender: async (_s, p) => { spinte.push(JSON.parse(p)); } });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  [DANTE, ANNA, LUCA, MARCO] = await Promise.all(['dante', 'anna', 'luca', 'marco'].map(async n => as(await login(`${n}@almacis.it`))));
  ids = Object.fromEntries((await db.query('SELECT id, email FROM users')).rows.map(r => [r.email.split('@')[0], r.id]));
  ({ rows: [{ id: sito }] } = await db.query("INSERT INTO cantieri (code, name) VALUES ('C-9', 'Acquedotto Val Pescara') RETURNING id"));
  await db.query("INSERT INTO push_subscriptions (user_id, endpoint, keys) VALUES ($1, 'https://push.example/1', '{}')", [ids.marco]);
});
after(async () => { moduli._reset(); server?.close(); await db?.close(); });

test('il titolo è la prima frase, tagliata a parola intera', () => {
  assert.equal(O.titolo('Manca il parapetto. Si può cadere.'), 'Manca il parapetto');
  assert.equal(O.titolo('Prima riga\nseconda'), 'Prima riga');
  assert.ok(O.titolo('parola '.repeat(40)).length <= 91);
});

test('una segnalazione: invio, presa in carico, sistemata, condivisa senza nome', async () => {
  assert.equal((await MARCO('POST', '/api/occhi-aperti', { tipo: 'segnalazione', testo: 'x' })).status, 400); // manca di che si tratta
  assert.equal((await MARCO('POST', '/api/occhi-aperti', { tipo: 'segnalazione', categoria: 'pericolo', testo: ' ' })).status, 400);
  assert.equal((await MARCO('POST', '/api/occhi-aperti', { categoria: 'pericolo', testo: 'x', media_ids: [await foto(LUCA)] })).status, 400); // foto di un altro
  const m = await foto(MARCO);
  const r = await MARCO('POST', '/api/occhi-aperti', { tipo: 'segnalazione', categoria: 'pericolo', cantiere_id: sito, testo: 'Manca il parapetto sullo scavo.', soluzione: 'Due transenne', media_ids: [m] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id;
  assert.match((await avvisi('dante'))[0].body, /segnala «Manca il parapetto sullo scavo» · Acquedotto/);
  assert.equal((await DANTE('GET', '/api/badges')).body.occhi, 1);
  assert.equal((await LUCA('GET', '/api/badges')).body.occhi, 0);

  // la vedono solo chi l'ha mandata e HQSE, foto compresa
  assert.equal((await MARCO('GET', `/api/occhi-aperti/${id}`)).body.stato, 'inviata');
  assert.equal((await LUCA('GET', `/api/occhi-aperti/${id}`)).status, 404);
  assert.equal((await LUCA('GET', `/api/media/${m}`)).status, 404);
  assert.equal((await DANTE('GET', `/api/media/${m}`)).status, 200);
  assert.equal((await MARCO('GET', `/api/media/${m}`)).status, 200);
  for (const [met, p] of [['GET', 'gestione'], ['GET', 'gestione/elenco.csv'], ['PUT', `${id}/presa`], ['PUT', `${id}/chiusura`]]) assert.equal((await LUCA(met, `/api/occhi-aperti/${p}`, met === 'PUT' ? {} : undefined)).status, 403, p);
  assert.equal((await LUCA('POST', `/api/occhi-aperti/${id}/aggiungi`, { testo: 'ciao' })).status, 404);

  // presa in carico: serve una persona di HQSE; avviso in campanella e sul telefono
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/presa`, { assegnata_a: ids.luca })).status, 400);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/presa`, { assegnata_a: ids.dante, entro: '2027-01-19', risposta: 'Grazie, arrivano domattina.' })).status, 200);
  let d = (await MARCO('GET', `/api/occhi-aperti/${id}`)).body;
  assert.equal(d.stato, 'presa'); assert.equal(d.entro, '2027-01-19'); assert.equal(d.messaggi[0].testo, 'Grazie, arrivano domattina.'); assert.equal(d.gestori, undefined);
  assert.equal((await avvisi('marco')).at(-1).link, `/occhi-aperti/${id}`);
  await new Promise(x => setTimeout(x, 100));
  assert.equal(spinte.at(-1).title, 'Presa in carico');

  const m2 = await foto(MARCO);
  assert.equal((await MARCO('POST', `/api/occhi-aperti/${id}/aggiungi`, {})).status, 400);
  assert.equal((await MARCO('POST', `/api/occhi-aperti/${id}/aggiungi`, { testo: 'Oggi è peggio', media_ids: [m2] })).status, 201);
  assert.equal((await DANTE('GET', `/api/occhi-aperti/${id}`)).body.messaggi[1].foto[0].id, m2);

  // chiusura: serve scrivere come; senza condivisione resta privata
  const dopo = await foto(DANTE);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/chiusura`, { chiusura: '' })).status, 400);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/chiusura`, { esito: 'rifiutata', chiusura: 'no' })).status, 400);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/chiusura`, { chiusura: 'Montato il parapetto.', dopo_ids: [dopo] })).status, 200);
  assert.equal((await LUCA('GET', '/api/occhi-aperti/altri')).body.casi.length, 0);
  assert.equal((await LUCA('GET', `/api/media/${dopo}`)).status, 404);
  const n = (await avvisi('marco')).length;
  await DANTE('PUT', `/api/occhi-aperti/${id}/chiusura`, { chiusura: 'Montato il parapetto.', condivisa: true });
  assert.equal((await avvisi('marco')).length, n); // correggere non manda un altro avviso
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${id}/presa`, { assegnata_a: ids.dante })).status, 409);

  // condivisa: gli altri vedono il caso senza nome e solo la foto di copertina (quella del dopo)
  const c = await LUCA('GET', '/api/occhi-aperti/altri');
  assert.equal(c.body.casi.length, 1); assert.equal(c.body.casi[0].foto.id, dopo); assert.equal(c.body.casi[0].chiusura, 'Montato il parapetto.');
  assert.doesNotMatch(JSON.stringify(c.body), /marco|autore|author|Oggi è peggio|transenne/i);
  assert.equal((await LUCA('GET', `/api/media/${dopo}`)).status, 200);
  assert.equal((await LUCA('GET', `/api/media/${m}`)).status, 404);
  assert.equal((await LUCA('GET', '/api/occhi-aperti')).body.altri.length, 1);
  assert.equal((await MARCO('GET', '/api/occhi-aperti')).body.altri.length, 0); // la sua è già tra «Le tue»
  assert.equal((await LUCA('GET', '/api/occhi-aperti/altri?categoria=mezzo')).body.casi.length, 0);
  await DANTE('PUT', `/api/occhi-aperti/${id}/chiusura`, { chiusura: 'Montato il parapetto.', condivisa: false });
  assert.equal((await LUCA('GET', `/api/media/${dopo}`)).status, 404); // tolta la condivisione, sparisce subito
});

test('una proposta: per tutti i cantieri, «non si può fare» con il motivo, contatori ed esportazione', async () => {
  const p = (await ANNA('POST', '/api/occhi-aperti', { tipo: 'proposta', testo: '=Una cassetta per furgone', soluzione: 'Meno tempo perso' })).body.id;
  let g = (await DANTE('GET', '/api/occhi-aperti/gestione')).body;
  assert.equal(g.casi[0].id, p); assert.equal(g.numeri.inviate, 1); assert.equal(g.numeri.proposte_attesa, 1); assert.equal(g.numeri.mese, 1);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${p}/chiusura`, { esito: 'rifiutata', chiusura: '' })).status, 400);
  assert.equal((await DANTE('PUT', `/api/occhi-aperti/${p}/chiusura`, { esito: 'rifiutata', chiusura: 'Non c\'è spazio', condivisa: true })).status, 200);
  const d = (await ANNA('GET', `/api/occhi-aperti/${p}`)).body;
  assert.equal(d.stato, 'rifiutata'); assert.equal(d.condivisa, false);
  assert.match((await avvisi('anna')).at(-1).body, /non si può fare/);
  const csv = (await DANTE('GET', '/api/occhi-aperti/gestione/elenco.csv')).body;
  assert.match(csv, /"'=Una cassetta/); assert.match(csv, /Tutti i cantieri/); assert.match(csv, /Non si può fare/);
});

test('video: si carica, si legge a pezzi, non entra nei post; la pulizia non lo tocca', async () => {
  const v = await MARCO('POST', '/api/media/video', VIDEO);
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.equal((await MARCO('POST', '/api/media/video', Buffer.from('non sono un video, davvero'))).status, 400);
  assert.equal((await MARCO('POST', '/api/posts', { body: 'x', media_ids: [v.body.id] })).status, 400);
  const id = (await MARCO('POST', '/api/occhi-aperti', { categoria: 'mezzo', testo: 'Il cicalino non suona', media_ids: [v.body.id] })).body.id;
  assert.equal((await MARCO('GET', `/api/occhi-aperti/${id}`)).body.prima[0].video, true);
  const r = await MARCO('GET', `/api/media/${v.body.id}`, null, { range: 'bytes=0-9' });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), `bytes 0-9/${VIDEO.length}`); assert.deepEqual(r.buf, VIDEO.subarray(0, 10));
  const t = await MARCO('GET', `/api/media/${v.body.id}`);
  assert.equal(t.status, 200); assert.deepEqual(t.buf, VIDEO);
  assert.equal((await MARCO('GET', `/api/media/${v.body.id}`, null, { range: `bytes=${VIDEO.length}-` })).status, 416);
  await db.query("UPDATE media SET created_at = now() - interval '3 days'");
  await require('../lib/media').purgeMedia(db);
  assert.equal((await db.query('SELECT 1 FROM media WHERE id = $1', [v.body.id])).rows.length, 1);
});

test('spento o «solo amministratori»: gli altri non lo vedono', async () => {
  await DANTE('PUT', '/api/impostazioni/moduli/occhi', { state: 'adm' });
  assert.equal((await MARCO('GET', '/api/occhi-aperti')).status, 404);
  assert.equal((await DANTE('GET', '/api/occhi-aperti')).status, 200);
  await DANTE('PUT', '/api/impostazioni/moduli/occhi', { state: 'on' });
  assert.equal((await MARCO('GET', '/api/occhi-aperti')).status, 200);
});
