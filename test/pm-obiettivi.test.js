// ALM2-115 · obiettivi allineati al file HR «Performance Management Nuovo.xlsx»: verso e consuntivo → raggiungimento,
// riepilogo per pilastro, competenze per obiettivo, pesi a 100, proposta di Alma per la scheda del CIO, export in Excel.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('./orologio').oggiE('2026-12-16T10:00:00+01:00'); // la scheda di partenza è quella del file HR 2026
const fs = require('node:fs');
const path = require('node:path');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const PO = require('../lib/pm-objectives');
const { readXlsx, unzip } = require('../lib/xlsx');

let server, base, db, D, L, X, ids = {};
const ADMIN = 'admin@almacis.it';
async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, p, body) {
  const res = await fetch(base + p, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  if (type.includes('spreadsheetml')) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  return { status: res.status, body: text && type.includes('json') ? JSON.parse(text) : text };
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
});
after(async () => { server?.close(); await db?.close(); });

test('la logica è la stessa nel browser e sul server', () => {
  const strip = s => s.replace(/\r\n/g, '\n').replace(/^export /gm, '').split('\n').filter(l => !l.startsWith('//') && !l.startsWith('module.exports')).join('\n').trim();
  const esm = fs.readFileSync(path.join(__dirname, '../orbita/js/pm-calc.js'), 'utf8');
  const cjs = fs.readFileSync(path.join(__dirname, '../lib/pm-objectives.js'), 'utf8');
  assert.equal(strip(cjs), strip(esm));
});

test('il target scritto dà verso e numero; il consuntivo dà il raggiungimento', () => {
  assert.deepEqual(PO.parseTarget('≥ 99,5%'), { direction: 'su', num: 99.5 });
  assert.deepEqual(PO.parseTarget('≤ 8 ore'), { direction: 'giu', num: 8 });
  assert.deepEqual(PO.parseTarget('Entro ± 5%'), { direction: 'entro', num: 5 });
  assert.deepEqual(PO.parseTarget('≥ 1.500 ore / anno'), { direction: 'su', num: 1500 });
  assert.deepEqual(PO.parseTarget('TBD'), { direction: null, num: null });
  assert.equal(PO.computedAchievement({ target: '≥ 80%', actual: 71 }), 89);
  assert.equal(PO.computedAchievement({ target: '≤ 5%', actual: 7 }), 71);
  assert.equal(PO.computedAchievement({ target: '≤ 5%', actual: 3 }), 100);
  assert.equal(PO.computedAchievement({ target: '≤ 5%', direction: 'entro', actual: -3.1 }), 100);
  assert.equal(PO.computedAchievement({ target: '≥ 1.500 ore', actual: 1620 }), 100);
  assert.equal(PO.computedAchievement({ target: 'TBD', actual: 3 }), null);
  assert.equal(PO.achievementOf({ target: '≥ 80%', actual: 71, achievement: 50 }), 50, 'scritto a mano vince');
  assert.equal(PO.achievementOf({ target: '≥ 80%', actual: 71 }, 30), 30, 'Hoshin vince');
});

test('riepilogo per pilastro e pesi riportati a 100', () => {
  const S = PO.pillarSummary([
    { pillar: 'Innovazione', weight: 10, target: '≥ 80%', actual: 71 }, { pillar: 'Innovazione', weight: 10, achievement: 67 },
    { pillar: 'Persone', weight: 8, target: '100%', actual: 67 }, { pillar: 'Persone', weight: 6, target: '≥ 70%' },
  ]);
  assert.equal(S.rows.length, 2);
  assert.equal(S.rows[0].weight, 20);
  assert.equal(S.rows[0].achievement, 78);
  assert.equal(S.rows[1].missing, 1);
  assert.equal(S.rows[1].achievement, 67);
  assert.deepEqual(PO.rebalance([10, 10, 10]), [34, 33, 33]);
  assert.equal(PO.rebalance([10, 10, 8, 5, 10, 8, 7, 8, 10, 10, 5, 5, 6]).reduce((a, b) => a + b, 0), 100);
});

test('Alma propone l’allineamento della scheda del CIO al file, una volta sola, voce per voce', async () => {
  const { body } = await D('GET', '/api/pm/person');
  const req = body.request;
  assert.equal(req?.status, 'pending');
  const labels = req.changes.map(c => c.label).join('\n');
  assert.match(labels, /Tasso di adozione|Target/);
  assert.ok(req.changes.some(c => c.field === 'obj_new'), 'obiettivo nuovo sulla cultura digitale');
  assert.ok(req.changes.some(c => c.field === 'description' && /cultura digitale aziendale/.test(c.after)));
  assert.ok(req.changes.some(c => c.key === 'hard_skills') && req.changes.some(c => c.key === 'soft_skills'));
  // una sola: riaprire la scheda non ne crea un'altra
  await D('GET', '/api/pm/person');
  const { rows } = await db.query('SELECT count(*)::int AS n FROM pm_change_requests WHERE user_id = $1', [ids.dante]);
  assert.equal(rows[0].n, 1);

  // Dante non ha un responsabile: decide un amministratore; si accetta tutto
  const r = await X('POST', `/api/pm/requests/${req.id}/decide`, { decisions: req.changes.map(() => ({ decision: 'ok' })) });
  assert.equal(r.status, 200);
  const after2 = (await D('GET', '/api/pm/person')).body;
  const objs = after2.objectives;
  assert.equal(objs.length, 13);
  assert.equal(objs.reduce((s, o) => s + o.weight, 0), 100, 'pesi ancora a 100 con la cultura digitale');
  const ia = objs.find(o => /strumenti di IA/.test(o.objective));
  assert.equal(ia.target, '≥ 80%');
  assert.equal(ia.direction, 'su');
  assert.equal(objs.find(o => /fattore umano/.test(o.objective)).kpi.startsWith('Tasso di click'), true);
  assert.equal(objs.find(o => /spesa IT/.test(o.objective)).direction, 'entro');
  const cultura = objs.find(o => /cultura digitale/.test(o.objective));
  assert.equal(cultura.weight, 6);
  assert.equal(cultura.pillar, 'Persone');
  assert.ok(objs.every(o => o.soft_skills.length), 'ogni obiettivo ha le sue soft skills');
  assert.match(after2.role.description, /cultura digitale aziendale/);
  // decisa: non si ripropone
  await D('GET', '/api/pm/person');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pm_change_requests WHERE user_id = $1 AND status = 'pending'", [ids.dante])).rows[0].n, 0);
});

test('consuntivo, verso e competenze si salvano; valori non validi no', async () => {
  const { body } = await D('GET', '/api/pm/person');
  const o = body.objectives.find(x => /fattore umano/.test(x.objective));
  let r = await D('PATCH', `/api/pm/objectives/${o.id}`, { actual: '7,5' });
  assert.equal(r.status, 200);
  assert.equal(Number(r.body.actual), 7.5);
  assert.equal(PO.computedAchievement(r.body), 67);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { actual: 'tanti' })).status, 400);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { direction: 'storto' })).status, 400);
  r = await D('PATCH', `/api/pm/objectives/${o.id}`, { hard_skills: ['Capacità di usare i tool AI'], soft_skills: ['Gestione dello stress', 'Gestione dello stress'] });
  assert.deepEqual(r.body.soft_skills, ['Gestione dello stress']);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.id}`, { soft_skills: ['a', 'b', 'c', 'd'] })).status, 400, 'al massimo 3');
  assert.equal((await L('PATCH', `/api/pm/objectives/${o.id}`, { actual: 1 })).status, 403);
});

test('pesi oltre 100: non si approva; «Ripartisci» li riporta a 100', async () => {
  const { body } = await D('GET', '/api/pm/person');
  const o = body.objectives[0];
  await D('PATCH', `/api/pm/objectives/${o.id}`, { weight: o.weight + 7 });
  const r = await X('PATCH', `/api/pm/objectives/${o.id}`, { approved: true });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /107%/);
  const rb = await D('POST', '/api/pm/objectives/rebalance', {});
  assert.equal(rb.status, 200);
  assert.equal(rb.body.reduce((s, x) => s + x.weight, 0), 100);
  assert.equal((await X('PATCH', `/api/pm/objectives/${o.id}`, { approved: true })).status, 200);
  assert.equal((await L('POST', '/api/pm/objectives/rebalance', { user_id: ids.dante })).status, 403);
});

test('la scheda si scarica nel formato del file HR, con il riepilogo in formule', async () => {
  const r = await D('GET', '/api/pm/export.xlsx');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /Performance Management/);
  const sheets = readXlsx(r.buf);
  const names = Object.keys(sheets);
  assert.deepEqual(names, ['Performance Management', 'Obiettivi', 'Obiettivi - Summary']);
  assert.equal(sheets.Obiettivi[0][0], 'Responsabilità Principali');
  assert.equal(sheets.Obiettivi.length, 14, 'intestazione + 13 obiettivi');
  const get = unzip(r.buf);
  const summary = get('xl/worksheets/sheet3.xml');
  assert.match(summary, /<f>SUMIF\(Obiettivi!\$L:\$L,\$A2,Obiettivi!\$I:\$I\)<\/f>/);
  assert.match(get('xl/styles.xml'), /FFE97132/);
  assert.match(get('xl/workbook.xml'), /fullCalcOnLoad/);
  assert.equal((await L('GET', `/api/pm/export.xlsx?user=${ids.dante}`)).status, 403);
});

test('anno: si sceglie, il passato è chiuso, l’anno nuovo si copia (ALM2-120)', async () => {
  const cur = (await D('GET', '/api/pm/person')).body;
  assert.equal(cur.year, cur.current);
  assert.ok(cur.years.includes(cur.current + 1), 'c’è anche il prossimo anno');
  const next = cur.current + 1;
  let r = await D('GET', `/api/pm/person?year=${next}`);
  assert.equal(r.body.year, next);
  assert.equal(r.body.objectives.length, 0);
  assert.equal(r.body.closed, false);
  assert.equal((await D('GET', `/api/pm/person?year=${next + 5}`)).status, 400, 'non oltre il prossimo anno');
  // copia: obiettivi, pesi e competenze sì, consuntivi e approvazioni no
  r = await D('POST', '/api/pm/objectives/copy', { from: cur.year, to: next });
  assert.equal(r.status, 201);
  assert.equal(r.body.length, cur.objectives.length);
  assert.equal(r.body.reduce((t, o) => t + o.weight, 0), cur.objectives.reduce((t, o) => t + o.weight, 0));
  assert.ok(r.body.every(o => !o.approved && o.actual === null && o.achievement === null && o.year === next));
  assert.deepEqual(r.body.map(o => o.objective), cur.objectives.map(o => o.objective));
  assert.equal((await D('POST', '/api/pm/objectives/copy', { from: cur.year, to: next })).status, 400, 'non due volte');
  assert.equal((await L('POST', '/api/pm/objectives/copy', { user_id: ids.dante, from: cur.year, to: next })).status, 403);
  // l'export segue l'anno
  const x = await D('GET', `/api/pm/export.xlsx?year=${next}`);
  assert.match(x.headers.get('content-disposition'), new RegExp(String(next)));
  // anno passato: in sola lettura per chi non è amministratore
  const past = cur.current - 1;
  await db.query('INSERT INTO pm_objectives (user_id, year, position, objective, weight) VALUES ($1, $2, 0, $3, 100)', [ids.dante, past, 'Obiettivo vecchio']);
  const old = (await D('GET', `/api/pm/person?year=${past}`)).body;
  assert.equal(old.closed, true);
  assert.ok(old.years.includes(past));
  assert.equal((await D('PATCH', `/api/pm/objectives/${old.objectives[0].id}`, { actual: 3 })).status, 403);
  assert.equal((await D('POST', '/api/pm/objectives', { year: past })).status, 403);
  assert.equal((await X('PATCH', `/api/pm/objectives/${old.objectives[0].id}`, { actual: 3 })).status, 200, 'l’amministratore sì');
  // dashboard team per anno
  const t = (await X('GET', `/api/pm/team?year=${next}`)).body;
  assert.equal(t.year, next);
  assert.equal(t.people.find(p => p.id === ids.dante).objectives.length, cur.objectives.length);
});
