// ALM2-143 · I miei obiettivi: responsabilità tra quelle del ruolo, pilastro tra quelli dell'Hoshin Kanri dell'anno,
// competenze dal catalogo unico (curato da amministratori e HR); rinominare una competenza la cambia ovunque.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('./orologio').oggiE('2026-12-16T10:00:00+01:00'); // la scheda e i pilastri di partenza sono quelli del 2026
const fs = require('node:fs');
const path = require('node:path');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, L, X, ids = {}, person;
const ADMIN = 'admin@almacis.it';
async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, p, body) {
  const res = await fetch(base + p, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && (res.headers.get('content-type') || '').includes('json') ? JSON.parse(text) : text };
}
const as = cookie => (method, p, body) => api(cookie, method, p, body);

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login('dante.marramiero@almacis.it'));
  L = as(await login('luca.bianchi@almacis.it'));
  X = as(await login(ADMIN));
  for (const [k, who] of [['dante', D], ['luca', L], ['admin', X]]) ids[k] = (await who('GET', '/api/me')).body.id;
  person = (await D('GET', '/api/pm/person?year=2026')).body;
});
after(async () => { server?.close(); await db?.close(); });

test('la scheda porta pilastri dell’anno, catalogo e soft skills dal catalogo', () => {
  assert.equal(person.pillars.length, 3);
  assert.ok(person.pillars.every(p => p.id && p.name && p.color));
  assert.equal(person.soft_skills.length, 8);
  assert.equal(person.soft_skills[0], 'Gestione dello stress');
  assert.ok(person.hard_catalog.includes('Capacità di usare i tool AI'), 'le hard skills del ruolo CIO sono nel catalogo');
  assert.ok(person.hk_kpis.every(k => 'pillar_id' in k));
  assert.equal(person.can_manage_skills, false);
});

test('il pilastro si sceglie tra quelli dell’Hoshin Kanri dell’anno e ne porta il nome', async () => {
  const o = person.objectives[0];
  const p = person.pillars[2];
  let r = await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar_id: p.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.pillar_id, p.id);
  assert.equal(r.body.pillar, p.name);
  // un pilastro di un altro anno no
  await X('POST', '/api/strategy/years', { year: 2027 }).catch(() => {});
  const { rows: [other] } = await db.query('SELECT id FROM hk_pillars WHERE year <> 2026 LIMIT 1');
  if (other) assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar_id: other.id })).status, 400);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar_id: 999999 })).status, 400);
  // il testo libero non passa più
  await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar: 'Scritto a mano' });
  assert.equal((await db.query('SELECT pillar FROM pm_objectives WHERE id = $1', [o.id])).rows[0].pillar, p.name);
  // rinominare il pilastro in Gestione rinomina anche l'obiettivo
  r = await X('PATCH', `/api/strategy/pillars/${p.id}?year=2026`, { name: 'Design the future!' });
  assert.equal(r.status, 200);
  assert.equal((await db.query('SELECT pillar FROM pm_objectives WHERE id = $1', [o.id])).rows[0].pillar, 'Design the future!');
  await X('PATCH', `/api/strategy/pillars/${p.id}?year=2026`, { name: p.name });
  // togliere il pilastro
  r = await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar_id: null });
  assert.equal(r.body.pillar_id, null);
  assert.equal(r.body.pillar, '');
});

test('la responsabilità è una di quelle del ruolo; quella scritta prima resta finché non si cambia', async () => {
  const o = person.objectives[1];
  const resp = person.role.responsibilities;
  assert.equal(resp.length, 5);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { responsibility: 'Inventata' })).status, 400);
  let r = await D('PATCH', `/api/pm/objectives/${o.id}`, { responsibility: resp[2] });
  assert.equal(r.status, 200);
  assert.equal(r.body.responsibility, resp[2]);
  // valore attuale non più nel ruolo: salvare altri campi con lo stesso testo va bene
  await db.query('UPDATE pm_objectives SET responsibility = $2 WHERE id = $1', [o.id, 'Scritta prima']);
  r = await D('PATCH', `/api/pm/objectives/${o.id}`, { responsibility: 'Scritta prima', notes: 'ok' });
  assert.equal(r.status, 200);
  // vuota si può sempre
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { responsibility: '' })).status, 200);
});

test('una responsabilità riscritta dal mansionario passa agli obiettivi che la usavano', async () => {
  const o = person.objectives[2];
  const resp = person.role.responsibilities;
  await D('PATCH', `/api/pm/objectives/${o.id}`, { responsibility: resp[0] });
  const next = [...resp]; next[0] = `${resp[0]} (rivista)`;
  const r = await X('POST', `/api/pm/admin/roles/${person.role.id}/confirm`, { responsibilities: next });
  assert.equal(r.status, 200);
  assert.equal((await db.query('SELECT responsibility FROM pm_objectives WHERE id = $1', [o.id])).rows[0].responsibility, next[0]);
  await X('POST', `/api/pm/admin/roles/${person.role.id}/confirm`, { responsibilities: resp });
});

test('competenze dell’obiettivo solo dal catalogo', async () => {
  const o = person.objectives[3];
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { soft_skills: ['Non esiste'] })).status, 400);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['Non esiste'] })).status, 400);
  const r = await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['capacità di usare i tool ai'], soft_skills: ['Gestione dello stress'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.hard_skills, ['Capacità di usare i tool AI'], 'grafia del catalogo');
});

test('il catalogo lo curano amministratori e HR: aggiungi, rinomina ovunque, unisci, archivia, elimina', async () => {
  assert.equal((await L('POST', '/api/pm/skills', { kind: 'hard', name: 'X' })).status, 403);
  const all = (await L('GET', '/api/pm/skills')).body;
  assert.equal(all.can_manage, false);
  assert.ok(all.skills.every(s => s.roles === undefined), 'gli altri non vedono gli usi');

  let r = await X('POST', '/api/pm/skills', { kind: 'hard', name: 'Gestione dei fornitori IT', description: 'contratti e SLA' });
  assert.equal(r.status, 201);
  const forn = r.body;
  assert.equal((await X('POST', '/api/pm/skills', { kind: 'hard', name: ' gestione dei fornitori it ' })).status, 409, 'niente doppioni');
  assert.equal((await X('POST', '/api/pm/skills', { kind: 'altro', name: 'Y' })).status, 400);

  // uso: un obiettivo e una valutazione con la competenza
  const o = person.objectives[4];
  await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['Gestione dei fornitori IT'] });
  await db.query(`INSERT INTO pm_reviews (user_id, year, self_scores) VALUES ($1, 2026, '{"Gestione dei fornitori IT": 4}')
                  ON CONFLICT (user_id, year) DO UPDATE SET self_scores = pm_reviews.self_scores || '{"Gestione dei fornitori IT": 4}'`, [ids.dante]);
  await X('POST', `/api/pm/admin/roles/${person.role.id}/confirm`, { hard_skills: [...person.role.hard_skills, 'Gestione dei fornitori IT'] });
  const listed = (await X('GET', '/api/pm/skills')).body.skills.find(s => s.id === forn.id);
  assert.deepEqual([listed.roles, listed.objectives], [1, 1]);

  // rinomina: cambia in ruolo, obiettivo e punteggi
  r = await X('PATCH', `/api/pm/skills/${forn.id}`, { name: 'Gestione dei fornitori ICT' });
  assert.equal(r.status, 200);
  const role = (await db.query('SELECT hard_skills FROM pm_roles WHERE id = $1', [person.role.id])).rows[0];
  assert.ok(role.hard_skills.includes('Gestione dei fornitori ICT') && !role.hard_skills.includes('Gestione dei fornitori IT'));
  assert.deepEqual((await db.query('SELECT hard_skills FROM pm_objectives WHERE id = $1', [o.id])).rows[0].hard_skills, ['Gestione dei fornitori ICT']);
  const rv = (await db.query('SELECT self_scores FROM pm_reviews WHERE user_id = $1 AND year = 2026', [ids.dante])).rows[0].self_scores;
  assert.equal(rv['Gestione dei fornitori ICT'], 4);
  assert.equal(rv['Gestione dei fornitori IT'], undefined);

  // elimina: no se usata
  assert.equal((await X('DELETE', `/api/pm/skills/${forn.id}`)).status, 400);
  // unisci in una che c'è già: chi aveva la prima ha la seconda, senza doppioni
  const tool = (await X('GET', '/api/pm/skills')).body.skills.find(s => s.name === 'Capacità di usare i tool AI');
  await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['Gestione dei fornitori ICT', 'Capacità di usare i tool AI'] });
  r = await X('POST', `/api/pm/skills/${forn.id}/merge`, { into: tool.id });
  assert.equal(r.status, 200);
  assert.deepEqual((await db.query('SELECT hard_skills FROM pm_objectives WHERE id = $1', [o.id])).rows[0].hard_skills, ['Capacità di usare i tool AI']);
  assert.equal((await db.query('SELECT 1 FROM pm_skills WHERE id = $1', [forn.id])).rows.length, 0);
  const soft = (await X('GET', '/api/pm/skills')).body.skills.find(s => s.kind === 'soft');
  assert.equal((await X('POST', `/api/pm/skills/${soft.id}/merge`, { into: tool.id })).status, 400, 'hard con soft no');

  // archivia: non si sceglie più, ma resta dove c'era
  r = await X('PATCH', `/api/pm/skills/${tool.id}`, { archived: true });
  assert.ok(r.body.archived_at);
  assert.equal((await D('PATCH', `/api/pm/objectives/${person.objectives[5].id}`, { hard_skills: ['Capacità di usare i tool AI'] })).status, 400);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['Capacità di usare i tool AI'] })).status, 200, 'resta dove c’era');
  assert.ok(!(await D('GET', '/api/pm/person?year=2026')).body.hard_catalog.includes('Capacità di usare i tool AI'));
  await X('PATCH', `/api/pm/skills/${tool.id}`, { archived: false });

  // una voce nuova mai usata si elimina
  const tmp = (await X('POST', '/api/pm/skills', { kind: 'soft', name: 'Da togliere' })).body;
  assert.equal((await X('DELETE', `/api/pm/skills/${tmp.id}`)).status, 200);
});

test('le proposte della persona usano solo il catalogo; l’amministratore può aggiungere una parola nuova', async () => {
  const r = await D('POST', '/api/pm/requests', { changes: [{ field: 'hard_skills', after: [...person.role.hard_skills, 'Parola nuova'] }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error || r.body.message || JSON.stringify(r.body), /catalogo/);
  const ok = await X('POST', `/api/pm/admin/roles/${person.role.id}/confirm`, { hard_skills: [...person.role.hard_skills, 'Parola nuova'] });
  assert.equal(ok.status, 200);
  assert.ok((await D('GET', '/api/pm/person?year=2026')).body.hard_catalog.includes('Parola nuova'));
});

test('copiando gli obiettivi in un altro anno il pilastro segue il nome', async () => {
  const o = person.objectives[0];
  await D('PATCH', `/api/pm/objectives/${o.id}`, { pillar_id: person.pillars[0].id });
  await db.query('INSERT INTO hk_years (year) VALUES (2027) ON CONFLICT DO NOTHING');
  await db.query("INSERT INTO hk_pillars (year, position, name) SELECT 2027, position, name FROM hk_pillars WHERE year = 2026 AND NOT EXISTS (SELECT 1 FROM hk_pillars WHERE year = 2027)");
  const r = await D('POST', '/api/pm/objectives/copy', { user_id: ids.dante, from: 2026, to: 2027 });
  assert.equal(r.status, 201);
  const copied = r.body.find(x => x.objective === o.objective);
  const { rows: [p] } = await db.query('SELECT year, name FROM hk_pillars WHERE id = $1', [copied.pillar_id]);
  assert.deepEqual([p.year, p.name], [2027, person.pillars[0].name]);
});

test('migrazione 192: i testi scritti prima si collegano con l’abbinamento approvato', async () => {
  const sql = fs.readFileSync(path.join(__dirname, '../migrations/192_pm_tendine_competenze.sql'), 'utf8').replace(/\r\n/g, '\n');
  const updates = sql.split(/;\n/).map(s => s.replace(/^(--[^\n]*\n)+/gm, '').trim()).filter(s => s.startsWith('UPDATE pm_objectives'));
  assert.equal(updates.length, 3);
  // pilastri reali del 2026 con i nomi dell'Hoshin Kanri
  const names = (await db.query('SELECT name FROM hk_pillars WHERE year = 2026 ORDER BY position')).rows.map(r => r.name);
  assert.deepEqual(names, ['Human & Digital Operational Excellence', 'E2E value & reliability', 'Design the future']);
  const resp = person.role.responsibilities;
  await db.query("UPDATE pm_objectives SET pillar_id = NULL, pillar = 'Innovazione', responsibility = 'Innovazione tecnologica' WHERE id = $1", [person.objectives[0].id]);
  await db.query("UPDATE pm_objectives SET pillar_id = NULL, pillar = 'Margine (Ebitda)', responsibility = 'Pianificazione strategica e budget IT' WHERE id = $1", [person.objectives[1].id]);
  await db.query("UPDATE pm_objectives SET pillar_id = NULL, pillar = 'design the future', responsibility = 'Altro' WHERE id = $1", [person.objectives[2].id]);
  for (const u of updates) await db.query(u);
  const get = async id => (await db.query('SELECT o.pillar, o.responsibility, p.name AS pname FROM pm_objectives o LEFT JOIN hk_pillars p ON p.id = o.pillar_id WHERE o.id = $1', [id])).rows[0];
  const a = await get(person.objectives[0].id), b = await get(person.objectives[1].id), c = await get(person.objectives[2].id);
  assert.deepEqual([a.pname, a.pillar, a.responsibility], ['Design the future', 'Design the future', resp[0]]);
  assert.deepEqual([b.pname, b.pillar, b.responsibility], [null, 'Margine (Ebitda)', resp[4]], 'Margine resta da scegliere');
  assert.deepEqual([c.pname, c.responsibility], ['Design the future', 'Altro'], 'stesso nome = collegato da solo');
});

test('il catalogo di partenza ha le 8 soft skills del file HR', async () => {
  const { rows } = await db.query("SELECT name FROM pm_skills WHERE kind = 'soft' AND position < 100 ORDER BY position");
  const { SOFT_SKILLS } = require('../routes/performance');
  assert.deepEqual(rows.map(r => r.name).slice(0, 8), SOFT_SKILLS);
});

test('una responsabilità lunga (fino a 1000 caratteri) si può inviare (ALM2-197)', async () => {
  const send = after => D('POST', '/api/pm/requests', { changes: [{ field: 'resp', index: 4, after }] });
  assert.equal((await send('a'.repeat(1001))).status, 400);
  const r = await send('b'.repeat(900));
  assert.equal(r.status, 201);
  await D('POST', `/api/pm/requests/${r.body.id}/withdraw`);
});
