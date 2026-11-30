// ALM2-96 / ALM2-106 (tavola F2): «Modifica la segnalazione», testo lungo con i passaggi evidenziati, avviso a chi deve decidere.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, E, F, G;
const ADMIN = 'direzione@almacis.it';
const sender = { async teams() {}, async mail() {} };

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

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], condividiSender: sender });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('edile@almacis.it'));
  F = as(await login('facility@almacis.it'));
  G = as(await login('reti@almacis.it'));
});
after(async () => { server?.close(); await db?.close(); });

test('chi l\'ha segnalata (o la direzione) la modifica; gli altri no; testo fino a 30.000 caratteri con ==evidenziato==', async () => {
  const long = `Collemaggio: un intervento ==da 8,7 milioni di euro== per gli uffici. ${'Testo lungo dell\'articolo. '.repeat(400)}`;
  assert.ok(long.length > 3000 && long.length < 30000);
  const g = (await G('POST', '/api/crm/radar/signals', { title: 'Asl L\'Aquila · Collemaggio', summary: long })).body;
  assert.equal(g.summary.length, long.trim().length, 'alla creazione il testo lungo non si taglia più a 3.000');
  let one = (await G('GET', `/api/crm/radar/signals/${g.id}`)).body;
  assert.equal(one.can_edit, true);
  assert.equal((await F('GET', `/api/crm/radar/signals/${g.id}`)).body.can_edit, false);
  assert.equal((await F('PATCH', `/api/crm/radar/signals/${g.id}`, { title: 'No' })).status, 403);
  const p = await G('PATCH', `/api/crm/radar/signals/${g.id}`, { title: 'Asl L\'Aquila · Collemaggio: piano da 8,7 milioni', amount: '8.700.000', entity: 'Asl Avezzano-Sulmona-L\'Aquila' });
  assert.equal(p.status, 200);
  assert.equal(Number(p.body.amount), 8700000);
  one = (await G('GET', `/api/crm/radar/signals/${g.id}`)).body;
  assert.ok(one.edited_at);
  assert.ok(one.edited_by_name.length > 0);
  assert.match(one.summary, /==da 8,7 milioni di euro==/);
  // la direzione può
  assert.equal((await D('PATCH', `/api/crm/radar/signals/${g.id}`, { summary: 'corto' })).status, 200);
  // controlli
  assert.equal((await G('PATCH', `/api/crm/radar/signals/${g.id}`, { title: '' })).status, 400);
  assert.equal((await G('PATCH', `/api/crm/radar/signals/${g.id}`, { url: 'ftp://x' })).status, 400);
  assert.equal((await G('PATCH', `/api/crm/radar/signals/${g.id}`, { summary: 'x'.repeat(30001) })).status, 400);
});

test('chi deve ancora decidere riceve l\'avviso «ha aggiornato la segnalazione»; chi ha già deciso no', async () => {
  const [eId, fId] = [await meId(E), await meId(F)];
  const g = (await G('POST', '/api/crm/radar/signals', { title: 'Concessioni idroelettriche' })).body;
  await G('POST', `/api/crm/radar/signals/${g.id}/chiedi`, { user_ids: [eId, fId], due_on: '2026-12-31', teams: false, mail: false });
  await db.query("UPDATE crm_signal_asks SET decision = 'tieni', decided_at = now() WHERE signal_id = $1 AND user_id = $2", [g.id, fId]);
  await G('PATCH', `/api/crm/radar/signals/${g.id}`, { summary: 'Aggiunto il quadro economico: ==12 milioni==' });
  await new Promise(r => setTimeout(r, 80));
  const q = email => db.query("SELECT n.body, n.link FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.body LIKE 'ha aggiornato la segnalazione%'", [email]).then(r => r.rows);
  const e = await q('edile@almacis.it');
  assert.equal(e.length, 1);
  assert.equal(e[0].link, `/crm/segnale/${g.id}`);
  assert.equal((await q('facility@almacis.it')).length, 0);
});
