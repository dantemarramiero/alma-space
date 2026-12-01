// Alma Agorà v2 (ALM2-123, 01/12/2026): tipi di post (comunicazione, forum, mercatino), Bacheca della Home divisa,
// documenti aziendali, Vision · Mission · Valori, «mi piace» e risposte alle storie.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, DANTE, ANNA, LUCA, dante, anna, luca;

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body, raw) => {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, 'X-Alma': '1', ...(raw ? { 'Content-Type': 'application/pdf' } : body ? { 'Content-Type': 'application/json' } : {}) },
    body: raw || (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, type: res.headers.get('content-type') };
};

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: 'dante@almacis.it' }), { db, pushSender: async () => {} });
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  DANTE = as(await login('dante@almacis.it'));
  ANNA = as(await login('anna@almacis.it'));
  LUCA = as(await login('luca@almacis.it'));
  dante = (await DANTE('GET', '/api/me')).body;
  anna = (await ANNA('GET', '/api/me')).body;
  luca = (await LUCA('GET', '/api/me')).body;
});

after(async () => {
  server?.close();
  await db?.close();
});

test('tipi di post: la comunicazione solo agli amministratori, la discussione vuole il titolo', async () => {
  assert.equal((await ANNA('POST', '/api/posts', { kind: 'comunicazione', body: 'Ciao a tutti' })).status, 403);
  assert.equal((await ANNA('POST', '/api/posts', { kind: 'forum', body: 'Senza titolo' })).status, 400);
  assert.equal((await ANNA('POST', '/api/posts', { kind: 'boh', body: 'x' })).status, 400);
  const com = await DANTE('POST', '/api/posts', { kind: 'comunicazione', title: 'Festa di Natale', body: 'Aperte le iscrizioni' });
  assert.equal(com.status, 201);
  assert.equal(com.body.kind, 'comunicazione');
  assert.equal(com.body.title, 'Festa di Natale');
  const forum = await ANNA('POST', '/api/posts', { kind: 'forum', title: 'Innovazioni dal Web', body: 'Cosa leggete?' });
  assert.equal(forum.status, 201);
  await LUCA('POST', `/api/posts/${forum.body.id}/comments`, { body: 'Io seguo Hacker News' });
  const mkt = await LUCA('POST', '/api/posts', { kind: 'mercatino', title: 'Vendo bici', body: '150 €' });
  assert.equal(mkt.status, 201);
  await ANNA('POST', '/api/posts', { body: 'Getto del solaio a Pescara' });

  // filtri della Bacheca
  const kinds = async f => (await ANNA('GET', `/api/feed?filter=${f}`)).body.posts.map(p => p.kind);
  assert.deepEqual(await kinds('comunicazioni'), ['comunicazione']);
  assert.deepEqual(await kinds('forum'), ['forum']);
  assert.deepEqual(await kinds('mercatino'), ['mercatino']);
  const side = (await ANNA('GET', '/api/feed/side')).body;
  assert.equal(side.comunicazioni, 1);
  assert.deepEqual(side.mercatino.map(p => p.title), ['Vendo bici']);

  // la Home: dall'azienda, dai colleghi (senza comunicazioni né forum), forum con le risposte
  const home = (await ANNA('GET', '/api/agora/home')).body;
  assert.deepEqual(home.azienda.map(p => p.title), ['Festa di Natale']);
  assert.equal(home.azienda_count, 1);
  assert.ok(home.colleghi.every(p => !['comunicazione', 'forum'].includes(p.kind)));
  assert.deepEqual(home.colleghi.map(p => p.kind), ['post', 'mercatino']);
  assert.deepEqual(home.forum.map(f => [f.title, f.replies]), [['Innovazioni dal Web', 1]]);
  assert.equal(home.can_admin, false);
});

test('Vision · Mission · Valori: c\'è un testo di partenza, li scrivono solo gli amministratori', async () => {
  const c = (await ANNA('GET', '/api/agora/cultura')).body;
  assert.match(c.vision, /leader/);
  assert.equal((await ANNA('PUT', '/api/agora/cultura', { vision: 'x' })).status, 403);
  assert.equal((await DANTE('PUT', '/api/agora/cultura', { vision: 'Nuova vision', mission: 'La mission', valori: 'Persone\nSostenibilità' })).status, 200);
  assert.equal((await ANNA('GET', '/api/agora/home')).body.cultura.valori, 'Persone\nSostenibilità');
});

test('documenti aziendali: collegamento o PDF, li gestiscono gli amministratori, li leggono tutti', async () => {
  assert.equal((await ANNA('POST', '/api/agora/docs', { category: 'manuali', title: 'X', url: 'https://x.it' })).status, 403);
  assert.equal((await DANTE('POST', '/api/agora/docs', { category: 'manuali', title: 'X', url: 'javascript:alert(1)' })).status, 400);
  const m = await DANTE('POST', '/api/agora/docs', { category: 'manuali', title: 'Sistema di Gestione Integrato', owner: 'Qualità', url: 'https://almacis.sharepoint.com/sgi' });
  assert.equal(m.status, 201);
  const c = await DANTE('POST', '/api/agora/docs', { category: 'certificazioni', title: 'Norma SA8000' });
  assert.equal(c.status, 201);
  // un file che non è un PDF non passa
  assert.equal((await DANTE('PUT', `/api/agora/docs/${c.body.id}/file?name=x.pdf`, null, Buffer.from('ciao'))).status, 400);
  const pdf = Buffer.from('%PDF-1.4\n%prova\n');
  const up = await DANTE('PUT', `/api/agora/docs/${c.body.id}/file?name=SA8000.pdf`, null, pdf);
  assert.equal(up.status, 200);
  assert.equal(up.body.has_file, true);
  const file = await ANNA('GET', `/api/agora/docs/${c.body.id}/file`);
  assert.equal(file.status, 200);
  assert.match(file.type, /application\/pdf/);
  const docs = (await ANNA('GET', '/api/agora/home')).body.docs;
  assert.deepEqual(docs.map(d => [d.category, d.title]), [['certificazioni', 'Norma SA8000'], ['manuali', 'Sistema di Gestione Integrato']]);
  assert.equal((await DANTE('PATCH', `/api/agora/docs/${m.body.id}`, { title: 'SGI' })).body.title, 'SGI');
  assert.equal((await ANNA('DELETE', `/api/agora/docs/${m.body.id}`)).status, 403);
  assert.equal((await DANTE('DELETE', `/api/agora/docs/${m.body.id}`)).status, 200);
  // il PDF del documento non lo cancella la pulizia delle foto non usate
  await db.query("UPDATE media SET created_at = now() - interval '3 days'");
  await require('../lib/media').purgeMedia(db);
  assert.equal((await ANNA('GET', `/api/agora/docs/${c.body.id}/file`)).status, 200);
});

test('storie: «mi piace» e risposta arrivano a chi l\'ha pubblicata, che le vede nell\'elenco', async () => {
  const { rows: [m] } = await db.query("INSERT INTO media (owner_id, mime, data, width, height) VALUES ($1, 'image/jpeg', $2, 10, 10) RETURNING id", [anna.id, Buffer.from([0xff, 0xd8, 0xff])]);
  const s = (await ANNA('POST', '/api/stories', { media_id: m.id, caption: 'Cantiere di Pescara' })).body;
  assert.equal((await ANNA('POST', `/api/stories/${s.id}/like`, {})).status, 400); // la propria no
  assert.equal((await LUCA('POST', `/api/stories/${s.id}/like`, {})).status, 200);
  assert.equal((await LUCA('POST', `/api/stories/${s.id}/like`, {})).status, 200); // due volte = una
  assert.equal((await LUCA('POST', `/api/stories/${s.id}/replies`, { body: '' })).status, 400);
  assert.equal((await LUCA('POST', `/api/stories/${s.id}/replies`, { body: 'Bellissimo!' })).status, 201);
  await LUCA('POST', `/api/stories/${s.id}/view`, {});

  const mine = (await ANNA('GET', '/api/stories')).body.find(g => g.user_id === anna.id).items[0];
  assert.equal(mine.like_count, 1);
  assert.equal(mine.reply_count, 1);
  const lucas = (await LUCA('GET', '/api/stories')).body.find(g => g.user_id === anna.id).items[0];
  assert.equal(lucas.liked, true);
  assert.equal(lucas.reply_count, null); // le risposte le conta solo l'autrice

  const v = (await ANNA('GET', `/api/stories/${s.id}/viewers?risposte=1`)).body;
  assert.deepEqual(v.viewers.map(x => [x.user_id, x.liked]), [[luca.id, true]]);
  assert.deepEqual(v.replies.map(r => r.body), ['Bellissimo!']);
  assert.ok(Array.isArray((await ANNA('GET', `/api/stories/${s.id}/viewers`)).body)); // le versioni di prima
  assert.deepEqual((await LUCA('GET', `/api/stories/${s.id}/viewers?risposte=1`)).body, { viewers: [], replies: [] }); // non è sua

  const { rows } = await db.query('SELECT kind, body FROM notifications WHERE user_id = $1 AND kind LIKE $2 ORDER BY id', [anna.id, 'story%']);
  assert.deepEqual(rows.map(r => r.kind), ['story_like', 'story_reply']);
  assert.equal(rows[1].body, 'Bellissimo!');

  assert.equal((await LUCA('DELETE', `/api/stories/${s.id}/like`)).status, 200);
  assert.equal((await LUCA('GET', '/api/stories')).body.find(g => g.user_id === anna.id).items[0].liked, false);
  void dante;
});

test('sondaggio della settimana: pubblicandolo parte l\'avviso a tutti', async () => {
  const r = await DANTE('POST', '/api/welcome/polls', { question: 'Dove facciamo la cena di Natale?', options: ['Centro', 'Collina', 'Mare'], closes_on: '2026-12-04' });
  assert.equal(r.status, 201);
  await new Promise(res => setTimeout(res, 200));
  const { rows } = await db.query("SELECT user_id, body, link FROM notifications WHERE kind = 'new_post' AND body LIKE 'ha aperto il sondaggio%'");
  const to = rows.map(x => x.user_id);
  assert.ok(to.includes(anna.id) && to.includes(luca.id));
  assert.ok(!to.includes(dante.id));
  assert.equal(rows[0].link, '/benvenuto');
});
