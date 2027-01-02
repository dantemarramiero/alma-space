// ALM2-142 · più misure per obiettivo (canvas GSkySiDUQpbzM1bLN75MwF): fino a 3 KPI per obiettivo, ognuno con il suo
// target; raggiungimento dell'obiettivo = media delle misure con consuntivo, pesata con i pesi interni (vuoti = parti uguali).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('./orologio').oggiE('2026-12-16T10:00:00+01:00'); // la scheda di partenza è quella del file HR 2026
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
  if (type.includes('spreadsheetml')) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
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

test('una misura sola: il raggiungimento è quello di sempre', () => {
  const o = { target: '≥ 80%', actual: 71 };
  assert.equal(PO.objectiveAchievement(o), PO.achievementOf(o));
  assert.equal(PO.objectiveAchievement({ target: '≥ 80%', actual: 71, achievement: 50 }), 50, 'scritto a mano vince');
  assert.equal(PO.objectiveAchievement({ target: 'TBD' }), null);
  assert.equal(PO.measuresOf({ kpi: 'A', measure_weight: 40 })[0].weight, 40, 'la misura 1 sono i campi dell’obiettivo');
});

test('più misure: media a parti uguali, pesata con i pesi scritti, solo sulle misure con consuntivo', () => {
  const o = { target: '≥ 80%', actual: 71, measures: [{ position: 3, target: '≤ 10 / mese', actual: 12 }, { position: 2, target: '≥ 90%', actual: 93 }] };
  assert.deepEqual(PO.measuresOf(o).map(m => m.target), ['≥ 80%', '≥ 90%', '≤ 10 / mese'], 'in ordine di posizione');
  const det = PO.objectiveDetail(o);
  assert.deepEqual(det.achievements, [89, 100, 83]);
  assert.equal(det.achievement, 91, '(89 + 100 + 83) ÷ 3 = 90,7 → 91 (tavola B)');
  assert.equal(det.written, false);
  // pesi scritti 50 · 30 · 20
  const w = { ...o, measure_weight: 50, measures: [{ position: 2, target: '≥ 90%', actual: 93, weight: 30 }, { position: 3, target: '≤ 10 / mese', actual: 12, weight: 20 }] };
  assert.equal(PO.objectiveAchievement(w), 91, '44,5 + 30 + 16,6 = 91,1');
  assert.equal(PO.measureWeights(PO.measuresOf(w)).sum, 100);
  // una misura senza consuntivo resta fuori dalla media
  const part = { ...o, measures: [{ position: 2, target: '≥ 90%', actual: null }] };
  const pd = PO.objectiveDetail(part);
  assert.equal(pd.achievement, 89);
  assert.equal(pd.measured, 1);
  assert.equal(pd.count, 2);
  // Hoshin su una sola misura
  assert.equal(PO.objectiveAchievement({ ...part, measures: [{ position: 2, source: 'Hoshin Kanri', hk_kpi_id: 9 }] }, m => (m.hk_kpi_id === 9 ? 40 : null)), Math.round((89 + 40) / 2));
  // pesi scritti a metà: quelli vuoti valgono 0
  assert.equal(PO.objectiveAchievement({ ...o, measure_weight: 100, measures: [{ position: 2, target: '≥ 90%', actual: 45 }] }), 89);
  // il riepilogo per pilastro usa il raggiungimento dell'obiettivo
  assert.equal(PO.pillarSummary([{ pillar: 'P', weight: 10, ...o }]).rows[0].achievement, 91);
});

test('si aggiungono fino a 3 misure, si modificano, si tolgono; l’approvazione vuole il target di ognuna', async () => {
  const person = (await D('GET', '/api/pm/person')).body;
  const o = person.objectives[0];
  assert.deepEqual(o.measures, [], 'gli obiettivi di oggi hanno solo la misura 1');
  // chi non può modificare l'obiettivo non aggiunge misure
  assert.equal((await L('POST', `/api/pm/objectives/${o.id}/measures`, {})).status, 403);

  let r = await D('POST', `/api/pm/objectives/${o.id}/measures`, { kpi: 'Rapportini in giornata', target: '≥ 90%' });
  assert.equal(r.status, 201);
  assert.equal(r.body.measures.length, 1);
  assert.equal(r.body.measures[0].position, 2);
  assert.equal(r.body.approved, false, 'una misura nuova va riapprovata');
  r = await D('POST', `/api/pm/objectives/${o.id}/measures`, { kpi: 'Richieste di supporto' });
  assert.equal(r.status, 201);
  const [m2, m3] = r.body.measures;
  assert.equal(m3.position, 3);
  r = await D('POST', `/api/pm/objectives/${o.id}/measures`, {});
  assert.equal(r.status, 400, 'al massimo 3 misure');
  assert.match(r.body.error || JSON.stringify(r.body), /Al massimo 3 misure/);

  // modifica: consuntivo con la virgola, verso non valido no
  r = await D('PATCH', `/api/pm/measures/${m2.id}`, { actual: '93,5' });
  assert.equal(r.status, 200);
  assert.equal(Number(r.body.measures[0].actual), 93.5);
  assert.equal((await D('PATCH', `/api/pm/measures/${m2.id}`, { direction: 'storto' })).status, 400);
  assert.equal((await D('PATCH', `/api/pm/measures/${m2.id}`, { weight: 120 })).status, 400);
  assert.equal((await L('PATCH', `/api/pm/measures/${m2.id}`, { actual: 1 })).status, 403);

  // approvazione (amministratore): la misura 3 non ha il target → no
  await D('PATCH', `/api/pm/objectives/${o.id}`, { target: '≥ 80%' });
  r = await X('PATCH', `/api/pm/objectives/${o.id}`, { approved: true });
  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.body), /misura 3/);
  await D('PATCH', `/api/pm/measures/${m3.id}`, { target: '≤ 10 / mese' });
  // pesi delle misure scritti che non fanno 100 → no
  await D('PATCH', `/api/pm/objectives/${o.id}`, { measure_weight: 50 });
  await D('PATCH', `/api/pm/measures/${m2.id}`, { weight: 30 });
  r = await X('PATCH', `/api/pm/objectives/${o.id}`, { approved: true });
  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.body), /pesi delle misure fanno 80/);
  await D('PATCH', `/api/pm/measures/${m3.id}`, { weight: 20 });
  r = await X('PATCH', `/api/pm/objectives/${o.id}`, { approved: true });
  if (r.status !== 200) assert.match(JSON.stringify(r.body), /pesi fanno/, 'resta solo il controllo dei pesi tra obiettivi');
  else assert.equal(r.body.approved, true);

  // la scheda le restituisce dentro l'obiettivo
  const again = (await D('GET', '/api/pm/person')).body.objectives.find(x => x.id === o.id);
  assert.equal(again.measures.length, 2);
  assert.equal(again.measure_weight, 50);

  // si toglie la 2: la 3 diventa la 2
  r = await D('DELETE', `/api/pm/measures/${m2.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.measures.length, 1);
  assert.equal(r.body.measures[0].id, m3.id);
  assert.equal(r.body.measures[0].position, 2);
  // e poi l'ultima: il peso interno della misura 1 si azzera
  r = await D('DELETE', `/api/pm/measures/${m3.id}`);
  assert.deepEqual(r.body.measures, []);
  assert.equal(r.body.measure_weight, null);
});

test('il file HR ha una riga per misura, con l’obiettivo unito e la media in formula', async () => {
  const person = (await D('GET', '/api/pm/person')).body;
  const o = person.objectives[1];
  await D('POST', `/api/pm/objectives/${o.id}/measures`, { kpi: 'Seconda misura', target: '≥ 10', actual: 5 });
  const r = await D('GET', '/api/pm/export.xlsx');
  assert.equal(r.status, 200);
  const sheets = readXlsx(r.buf);
  const ob = sheets.Obiettivi;
  assert.equal(ob[0][14], 'Misura');
  assert.equal(ob[0][20], 'Raggiungimento obiettivo');
  assert.equal(ob.length, 1 + person.objectives.length + 1, 'una riga in più per la misura 2');
  const row = ob.findIndex(x => x[2] === 'Seconda misura');
  assert.equal(ob[row][14], '2 di 2');
  assert.equal(ob[row][1] ?? '', '', 'l’obiettivo sta solo nella prima riga');
  assert.equal(ob[row][11], ob[row - 1][11], 'il pilastro su ogni riga');
  const get = unzip(r.buf);
  const xml = get('xl/worksheets/sheet2.xml');
  assert.match(xml, new RegExp(`<mergeCell ref="B${row}:B${row + 1}"/>`));
  assert.match(xml, new RegExp(`<f>IF\\(COUNT\\(S${row}:S${row + 1}\\)=0,&quot;&quot;,AVERAGE\\(S${row}:S${row + 1}\\)\\)</f>`));
  const summary = get('xl/worksheets/sheet3.xml');
  assert.match(summary, /SUMIF\(Obiettivi!\$L:\$L,\$A2,Obiettivi!\$W:\$W\)/);
});

test('copiando l’anno le misure vengono con l’obiettivo, senza consuntivi', async () => {
  const person = (await D('GET', '/api/pm/person')).body;
  const next = person.current + 1;
  const r = await D('POST', '/api/pm/objectives/copy', { user_id: ids.dante, from: person.year, to: next });
  assert.equal(r.status, 201);
  const copied = r.body.find(x => x.measures.length);
  assert.ok(copied, 'l’obiettivo con due misure è stato copiato con la sua misura 2');
  assert.equal(copied.measures[0].kpi, 'Seconda misura');
  assert.equal(copied.measures[0].actual, null);
  assert.equal(copied.approved, false);
});
