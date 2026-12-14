// Procedura commerciale (ALM2-147): «Radar da trattare» per BU e «Riunione commerciale» del mese
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, E, F;
const ADMIN = 'direzione@almacis.it';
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
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plus = n => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const signal = (who, title, extra = {}) => who('POST', '/api/crm/radar/signals', { title, entity: `Comune di ${title}`, bu: 'edilizia', kind: 'opera_finanziata', amount: 900000, region: 'Abruzzo', ...extra }).then(r => r.body);

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], radarFetch: async () => ({ ok: true, json: async () => ({ output_text: '[]', output: [], usage: {} }) }) });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('edile@almacis.it'));
  F = as(await login('facility@almacis.it'));
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  assert.equal((await D('PUT', '/api/crm/commerciale/profiles', { value: { edilizia: { ...s.profiles.edilizia, manager_id: await meId(E) } } })).status, 200);
});
after(async () => { server?.close(); await db?.close(); });

test('Radar da trattare: per BU, oltre i 7 giorni, il più vecchio, prese in carico senza progetto, scaduti a parte', async () => {
  const a = await signal(F, 'Atri');
  const b = await signal(F, 'Bisenti');
  const c = await signal(F, 'Cellino');
  await db.query("UPDATE crm_signals SET created_at = now() - interval '19 days' WHERE id = $1", [a.id]);
  await db.query("UPDATE crm_signals SET created_at = now() - interval '9 days' WHERE id = $1", [b.id]);
  // presa in carico da 10 giorni e senza progetto
  assert.equal((await E('POST', `/api/crm/radar/signals/${c.id}/interessa`, {})).status, 200);
  // dal 14/12 (ALM2-189) «Mi interessa» crea subito il progetto: qui una presa in carico di prima, ancora senza progetto
  await db.query('DELETE FROM projects WHERE id = (SELECT project_id FROM crm_signals WHERE id = $1)', [c.id]);
  await db.query("UPDATE crm_signals SET project_id = NULL, decided_at = now() - interval '10 days' WHERE id = $1", [c.id]);
  // scaduta senza decisione: il giro notturno la toglie, si conta a parte
  await signal(F, 'Dogana', { deadline: plus(-2) });
  await D('GET', '/api/crm/radar/board');

  const dir = (await D('GET', '/api/crm/radar/da-trattare')).body;
  assert.equal(dir.scope, 'admin');
  assert.equal(dir.days, 7);
  const ed = dir.rows.find(r => r.bu === 'edilizia');
  assert.equal(ed.n, 2);
  assert.equal(ed.late, 2);
  assert.ok(ed.oldest_days >= 19);
  assert.equal(ed.taken_no_project, 1);
  assert.ok(ed.manager_name);
  assert.equal(dir.expired_month, 1);
  assert.equal(dir.total.bus_late, 1);

  const mgr = (await E('GET', '/api/crm/radar/da-trattare')).body;
  assert.equal(mgr.scope, 'bu');
  assert.deepEqual(mgr.rows.map(r => r.bu), ['edilizia']);
  assert.equal(mgr.mine.length, 1, 'le mie prese in carico senza progetto');

  const other = (await F('GET', '/api/crm/radar/da-trattare')).body;
  assert.equal(other.scope, 'none');
  assert.equal(other.rows.length, 0);
});

test('Riunione commerciale: progetti della BU, quattro numeri, da decidere, cambia responsabile e chiudi', async () => {
  const sig = await signal(F, 'Elice');
  const launched = await F('POST', '/api/crm/lancio', { signal_id: sig.id, owner_id: await meId(F), phases: [], goal: { value: 900000, probability: 30 } });
  assert.equal(launched.status, 201);
  const pid = launched.body.project_id;

  const r = (await F('GET', '/api/crm/riunione?bu=edilizia')).body;
  assert.equal(r.month, today().slice(0, 7));
  assert.ok(r.bus.some(b => b.bu === 'edilizia' && b.projects >= 1));
  const p = r.projects.find(x => x.id === pid);
  assert.ok(p, 'il progetto è nella riunione della sua BU');
  assert.equal(p.no_next, true);
  assert.ok(r.decide.some(x => x.id === pid), 'senza prossimo passo: da decidere');
  assert.ok(r.kpis.late.n >= 2);
  assert.ok(r.kpis.no_next.n >= 1);
  assert.equal(typeof r.kpis.expired.prev, 'number');
  assert.equal((await F('GET', '/api/crm/riunione?month=2099-01')).status, 400);
  assert.ok((await F('GET', `/api/crm/riunione?month=${r.prev}`)).body.projects.length >= 1);

  // cambia responsabile: solo direzione e responsabile della BU; chi lo seguiva resta in squadra
  assert.equal((await F('POST', `/api/crm/progetti/${pid}/responsabile`, { owner_id: await meId(E) })).status, 403);
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/responsabile`, { owner_id: await meId(E) })).status, 200);
  const after1 = (await E('GET', `/api/crm/progetti/${pid}`)).body;
  assert.equal(after1.owner_id, await meId(E));
  const fId = await meId(F);
  assert.ok(after1.team.some(t => t.id === fId));

  // chiudi come perso: esce dalla riunione
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/chiudi`, { outcome: 'boh' })).status, 400);
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/chiudi`, { outcome: 'perso', note: 'l\'ente ha rinunciato' })).status, 200);
  const { rows: [pr] } = await db.query('SELECT status, crm_closed, crm_closed_note FROM projects WHERE id = $1', [pid]);
  assert.deepEqual(pr, { status: 'archived', crm_closed: 'perso', crm_closed_note: 'l\'ente ha rinunciato' });
  assert.ok(!(await D('GET', '/api/crm/riunione?bu=edilizia')).body.projects.some(x => x.id === pid));
});
