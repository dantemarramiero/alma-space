// ALM2-119: le @menzioni arrivano davvero. Campanella + telefono + email (preferenza «Mi menzionano con @»), anche
// scritte a mano con il solo nome quando è di una persona sola, e a chi entra nel progetto dopo la nota.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, F, S, pushed;
const ADMIN = 'direzione@almacis.it';
const pushSender = async (_sub, payload) => { pushed.push(JSON.parse(payload)); };

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const meId = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };
const bells = (email, kind) => db.query('SELECT n.* FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = $2 ORDER BY n.id', [email, kind]).then(r => r.rows);

before(async () => {
  db = await createDb({});
  pushed = [];
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, crmFetchEvents: async () => [], pushSender });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  F = as(await login('fabio.basile@almacis.it'));
  S = as(await login('simone.mancinelli@almacis.it'));
  await login('simone.recchia@almacis.it');
  await db.query("UPDATE users SET name = 'Basile Fabio' WHERE email = 'fabio.basile@almacis.it'");
  await db.query("UPDATE users SET name = 'Mancinelli Simone' WHERE email = 'simone.mancinelli@almacis.it'");
  await db.query("UPDATE users SET name = 'Recchia Simone' WHERE email = 'simone.recchia@almacis.it'");
  await db.query("UPDATE users SET name = 'Dante Marramiero' WHERE email = $1", [ADMIN]);
});
after(async () => { server?.close(); await db?.close(); });

test('@nome.cognome e @Nome scritto a mano (se è di una persona sola) in un post: campanella e telefono', async () => {
  // il telefono di Fabio è iscritto alle notifiche push
  await F('POST', '/api/push/subscribe', { subscription: { endpoint: 'https://push.example/fabio', keys: { p256dh: 'x', auth: 'y' } } });
  const r = await D('POST', '/api/posts', { body: 'Grazie @Fabio per il sopralluogo, e @Simone (ce ne sono due: nessuno)' });
  assert.equal(r.status, 201);
  assert.equal((await bells('fabio.basile@almacis.it', 'mention')).length, 1);
  assert.equal((await bells('simone.mancinelli@almacis.it', 'mention')).length, 0, '@Simone è ambiguo');
  assert.equal((await bells('simone.recchia@almacis.it', 'mention')).length, 0);
  await new Promise(res => setTimeout(res, 50));
  assert.ok(pushed.some(p => /ti ha menzionato/.test(p.title) && /in un post/.test(p.body)), 'arriva anche sul telefono');
  // @nome.cognome resta il modo sicuro
  await D('POST', '/api/posts', { body: 'Vedi tu @simone.mancinelli' });
  assert.equal((await bells('simone.mancinelli@almacis.it', 'mention')).length, 1);
});

test('chi la spegne in Profilo → Notifiche non riceve la campanella; la preferenza c\'è con l\'email accesa di serie', async () => {
  const prefs = (await S('GET', '/api/notifiche/preferenze')).body;
  const m = prefs.kinds.find(k => k.kind === 'mention');
  assert.ok(m, 'voce «Mi menzionano con @»');
  assert.deepEqual(m.defaults, { bell: true, push: true, email: true });
  assert.equal((await S('PUT', '/api/notifiche/preferenze', { kinds: [{ kind: 'mention', bell: false, push: false, email: false }, { kind: 'evento', bell: true, push: false, email: false }] })).status, 200, 'si salvano anche Eventi e menzioni');
  await D('POST', '/api/posts', { body: 'Ancora @simone.mancinelli' });
  assert.equal((await bells('simone.mancinelli@almacis.it', 'mention')).length, 1, 'niente di nuovo');
  await S('PUT', '/api/notifiche/preferenze', { kinds: [{ kind: 'mention', bell: true, push: true, email: true }] });
});

test('nota del progetto: chi non vede il progetto riceve la menzione appena viene aggiunto tra i membri', async () => {
  const sId = await meId(S);
  const p = (await D('POST', '/api/projects', { name: 'Efficientamento fotovoltaico di Gruppo Cantina' })).body;
  const n = (await D('POST', `/api/projects/${p.id}/notes`, { body: 'Cantina: @simone.mancinelli ci fornisce i dati di produzione' })).body;
  assert.deepEqual(n.mentions.cannot_see, [sId]);
  assert.equal((await bells('simone.mancinelli@almacis.it', 'note_mention')).length, 0);
  await D('POST', `/api/projects/${p.id}/members`, { user_ids: [sId] });
  const got = await bells('simone.mancinelli@almacis.it', 'note_mention');
  assert.equal(got.length, 1, 'arriva quando entra nel progetto');
  assert.equal(got[0].note_id, n.id);
  // aggiungerlo di nuovo non la manda una seconda volta
  await D('POST', `/api/projects/${p.id}/members`, { user_ids: [sId] });
  assert.equal((await bells('simone.mancinelli@almacis.it', 'note_mention')).length, 1);
  // ora che è membro, la menzione arriva subito
  const n2 = (await D('POST', `/api/projects/${p.id}/notes`, { body: 'Aggiornamento per @Mancinelli' })).body;
  assert.deepEqual(n2.mentions.notified, [sId]);
});

test('commento: chi è menzionato riceve la menzione; l\'autore del post una notifica sola, «commento»', async () => {
  const post = (await F('POST', '/api/posts', { body: 'Foto del cantiere' })).body;
  await D('POST', `/api/posts/${post.id}/comments`, { body: 'Bella @fabio.basile! Guarda anche tu @simone.mancinelli' });
  const m = (await bells('simone.mancinelli@almacis.it', 'mention')).filter(x => x.post_id === post.id);
  assert.equal(m.length, 1);
  assert.ok(m[0].comment_id);
  assert.equal((await bells('fabio.basile@almacis.it', 'comment')).filter(x => x.post_id === post.id).length, 1);
  assert.equal((await bells('fabio.basile@almacis.it', 'mention')).filter(x => x.post_id === post.id).length, 0, 'una notifica sola');
});
