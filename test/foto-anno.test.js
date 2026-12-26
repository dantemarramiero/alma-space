// ALM2-202 · Foto dell'anno: autori, cuori (non sulle proprie), parità, esclusioni HQSE/HR, quote del premio, consenso.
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

  // parità 1 a 1: tutte e due in testa; le cifre le vede solo chi assegna il premio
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
  const csv = await DANTE('GET', '/api/foto-anno/quote.csv');
  assert.match(csv.body, /250,00/);
  assert.equal((await ANNA('GET', '/api/foto-anno/quote.csv')).status, 403);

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

test('ALM2-208: bollino «Foto dell\'anno», filtro della bacheca e «Scegli il cantiere» dopo aver pubblicato', async () => {
  fa.setClock(() => new Date('2027-06-01T10:00:00Z')); // cuori aperti
  const { rows: [c] } = await db.query("INSERT INTO cantieri (code, name) VALUES ('C-208', 'Ponte sul Pescara') RETURNING id");
  const up = async who => (await db.query("INSERT INTO media (owner_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, 10, 10) RETURNING id", [ids[who], Buffer.from([0xff, 0xd8, 0xff])])).rows[0].id;
  const conCantiere = await LUCA('POST', '/api/posts', { body: 'Varo della trave', media_ids: [await up('luca')], cantiere_id: c.id });
  const senza = await ANNA('POST', '/api/posts', { body: 'Foto senza cantiere', media_ids: [await up('anna')] });
  const dicembre = await LUCA('POST', '/api/posts', { body: 'Dopo la chiusura', media_ids: [await up('luca')], cantiere_id: c.id });
  const testo = await LUCA('POST', '/api/posts', { body: 'Solo testo', cantiere_id: c.id });
  const prima = await LUCA('POST', '/api/posts', { body: 'Nel 2026', media_ids: [await up('luca')], cantiere_id: c.id });
  for (const r of [conCantiere, senza, dicembre, testo, prima]) assert.equal(r.status, 201, JSON.stringify(r.body));
  await db.query("UPDATE posts SET created_at = '2027-05-01T10:00:00Z' WHERE id = ANY($1::int[])", [[conCantiere.body.id, senza.body.id, testo.body.id]]);
  await db.query("UPDATE posts SET created_at = '2027-12-20T10:00:00Z' WHERE id = $1", [dicembre.body.id]); // dopo il 15/12: fuori gara
  await db.query("UPDATE posts SET created_at = '2026-12-20T10:00:00Z' WHERE id = $1", [prima.body.id]); // prima che parta

  const g = async (who, id) => (await who('GET', `/api/posts/${id}`)).body.in_gara;
  assert.equal(await g(ANNA, conCantiere.body.id), true);
  assert.equal(await g(ANNA, senza.body.id), false);
  assert.equal(await g(ANNA, dicembre.body.id), false);
  assert.equal(await g(ANNA, testo.body.id), false);
  assert.equal(await g(ANNA, prima.body.id), false);

  // il filtro «Foto dell'anno» mostra solo le foto in gara, con il bollino
  let feed = (await ANNA('GET', '/api/feed?filter=gara')).body;
  const inFiltro = feed.posts.map(p => p.id);
  assert.ok(inFiltro.includes(conCantiere.body.id));
  for (const id of [senza.body.id, dicembre.body.id, testo.body.id, prima.body.id]) assert.ok(!inFiltro.includes(id), `post ${id} non doveva esserci`);
  assert.ok(feed.posts.every(p => p.in_gara));
  // nella bacheca normale il segno c'è solo sulle foto in gara
  feed = (await ANNA('GET', '/api/feed')).body;
  assert.equal(feed.posts.find(p => p.id === conCantiere.body.id).in_gara, true);
  assert.equal(feed.posts.find(p => p.id === senza.body.id).in_gara, false);

  // «Scegli il cantiere»: solo chi ha pubblicato; poi la foto è in gara
  assert.equal((await LUCA('PUT', `/api/posts/${senza.body.id}/cantiere`, { cantiere_id: c.id })).status, 403);
  assert.equal((await ANNA('PUT', `/api/posts/${senza.body.id}/cantiere`, { cantiere_id: 999999 })).status, 400);
  const scelto = await ANNA('PUT', `/api/posts/${senza.body.id}/cantiere`, { cantiere_id: c.id });
  assert.equal(scelto.status, 200, JSON.stringify(scelto.body));
  assert.equal(scelto.body.cantiere_name, 'Ponte sul Pescara');
  assert.equal(scelto.body.in_gara, true);

  // esclusa da HQSE/HR: niente bollino
  await db.query('UPDATE posts SET gara_esclusa_at = now() WHERE id = $1', [conCantiere.body.id]);
  assert.equal(await g(ANNA, conCantiere.body.id), false);
  assert.ok(!(await ANNA('GET', '/api/feed?filter=gara')).body.posts.some(p => p.id === conCantiere.body.id));
});

test('ALM2-208 «lascia la medaglia»: a cuori chiusi il bollino sparisce e la vincitrice prende «Foto dell\'anno»', async () => {
  const { rows: [c] } = await db.query("INSERT INTO cantieri (code, name) VALUES ('C-MED', 'Palestra comunale') RETURNING id");
  const up = async who => (await db.query("INSERT INTO media (owner_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, 10, 10) RETURNING id", [ids[who], Buffer.from([0xff, 0xd8, 0xff])])).rows[0].id;
  // anno a parte (2028) per non mescolarsi con le foto degli altri test
  const a = await LUCA('POST', '/api/posts', { body: 'Il tetto nuovo', media_ids: [await up('luca')], cantiere_id: c.id });
  const b = await ANNA('POST', '/api/posts', { body: 'Il cortile', media_ids: [await up('anna')], cantiere_id: c.id });
  await db.query("UPDATE posts SET created_at = '2028-03-01T10:00:00Z' WHERE id = ANY($1::int[])", [[a.body.id, b.body.id]]);
  fa.setClock(() => new Date('2028-06-01T10:00:00Z'));
  assert.equal((await MARCO('POST', `/api/posts/${a.body.id}/like`)).status, 200);
  assert.equal((await DANTE('POST', `/api/posts/${a.body.id}/like`)).status, 200);
  assert.equal((await MARCO('POST', `/api/posts/${b.body.id}/like`)).status, 200);
  await db.query("UPDATE post_likes SET created_at = '2028-07-01T10:00:00Z' WHERE post_id = ANY($1::int[])", [[a.body.id, b.body.id]]);

  // cuori aperti: tutte e due col bollino, nessuna vincitrice
  let pa = (await ANNA('GET', `/api/posts/${a.body.id}`)).body;
  assert.equal(pa.in_gara, true);
  assert.equal(pa.foto_anno, null);

  // dopo il 15/12 alle 23:59: niente bollino; la foto con più cuori è la foto dell'anno
  fa.setClock(() => new Date('2028-12-16T10:00:00Z'));
  pa = (await ANNA('GET', `/api/posts/${a.body.id}`)).body;
  const pb = (await ANNA('GET', `/api/posts/${b.body.id}`)).body;
  assert.equal(pa.in_gara, false);
  assert.equal(pa.foto_anno, 2028);
  assert.equal(pb.in_gara, false);
  assert.equal(pb.foto_anno, null);
  // il filtro «Foto dell'anno» mostra la vincitrice, non le altre
  const feed = (await ANNA('GET', '/api/feed?filter=gara')).body.posts.map(p => p.id);
  assert.ok(feed.includes(a.body.id));
  assert.ok(!feed.includes(b.body.id));
});

test('ALM2-229: le foto per cantiere, senza le escluse, dal cantiere con la foto più recente', async () => {
  const cant = async name => (await db.query('INSERT INTO cantieri (code, name) VALUES ($1, $1) RETURNING id', [name])).rows[0].id;
  const a = await cant('Ponte Nuovo'), b = await cant('Diga Vecchia'), vuoto = await cant('Senza foto');
  const foto = async () => (await db.query("INSERT INTO media (owner_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, 10, 10) RETURNING id", [ids.luca, Buffer.from([0xff, 0xd8, 0xff])])).rows[0].id;
  const pubblica = async (cantiere_id, n, quando) => {
    const media_ids = []; for (let i = 0; i < n; i++) media_ids.push(await foto());
    const p = await LUCA('POST', '/api/posts', { body: 'Prova', media_ids, cantiere_id, autori: [ids.marco] });
    assert.equal(p.status, 201);
    await db.query('UPDATE posts SET created_at = $2 WHERE id = $1', [p.body.id, quando]);
    return p.body.id;
  };
  await pubblica(a, 2, '2027-08-01T10:00:00Z');
  const via = await pubblica(a, 1, '2027-08-03T10:00:00Z');
  await pubblica(b, 1, '2027-08-02T10:00:00Z');
  await db.query('UPDATE posts SET gara_esclusa_at = now() WHERE id = $1', [via]);
  let { body } = await ANNA('GET', '/api/foto-cantieri');
  const mine = body.cantieri.filter(c => [a, b, vuoto].includes(c.id));
  assert.deepEqual(mine.map(c => [c.id, c.totale]), [[b, 1], [a, 2]]);
  assert.deepEqual(mine[1].foto[0].autori, [ids.luca, ids.marco]);
  ({ body } = await ANNA('GET', `/api/foto-cantieri?cantiere=${a}`));
  assert.equal(body.cantieri.length, 1);
  assert.ok(body.cantieri[0].foto.every(p => p.post_id !== via));
  assert.equal((await fetch(`${base}/api/foto-cantieri`)).status, 401);
});

test('ALM2-229: i nomi dei cantieri sono puliti, uguali sul server e nell\'app', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../orbita/js/cantiere-scelta.js'), 'utf8');
  const app = new Function(`${src.match(/export function nomeCantiere[\s\S]*?\n}/)[0].replace('export ', '')}; return nomeCantiere;`)();
  const server = require('../lib/nome-cantiere');
  for (const [raw, pulito] of [['AQ_beni_culturali_lotto2_Aquila_COD2885', 'AQ beni culturali lotto2 Aquila'], ['.0 aggregato_Brittoli_COD2735', 'aggregato Brittoli'],
    ['Pescara Energia_COD2958.0', 'Pescara Energia'], ['DEPURATORE GROTTAMMARE - OPERE ELETTRICHE', 'DEPURATORE GROTTAMMARE - OPERE ELETTRICHE'], ['COD1234', 'COD1234'], ['', '']]) {
    assert.equal(server(raw), pulito); assert.equal(app({ name: raw }).title, pulito);
  }
});
