// Obiettivi del responsabile (ALM2-148): proposta, approvazione, ritmo, sforzi dal CRM, limite, togliere col motivo, riunione
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, E, F, eId, fId;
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
const subject = async (name, roles) => (await db.query("INSERT INTO crm_subjects (name, roles, asa, owner_id) VALUES ($1, $2, '{edilizia}', $3) RETURNING id", [name, roles, eId])).rows[0].id;

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [], radarFetch: async () => ({ ok: true, json: async () => ({ output_text: '[]', output: [], usage: {} }) }) });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login(ADMIN));
  E = as(await login('edile@almacis.it'));
  F = as(await login('facility@almacis.it'));
  eId = await meId(E); fId = await meId(F);
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  assert.equal((await D('PUT', '/api/crm/commerciale/profiles', { value: { edilizia: { ...s.profiles.edilizia, manager_id: eId } } })).status, 200);
});
after(async () => { server?.close(); await db?.close(); });

test('proposto dal responsabile, approvato dalla direzione; sforzi e ritmo presi dal CRM', async () => {
  const sid = await subject('Studio Ferri Ingegneria', '{progettista}');
  const p = await E('POST', '/api/crm/obiettivi', { subject_id: sid, kind: 'progettista', rhythm_days: 30, why: 'Progetta tre opere in Abruzzo' });
  assert.equal(p.status, 201);
  assert.equal(p.body.status, 'proposto');
  assert.equal((await E('POST', '/api/crm/obiettivi', { subject_id: sid, kind: 'progettista' })).status, 409, 'una volta sola');
  // la direzione lo vede da approvare; il responsabile non può approvarlo
  assert.equal((await D('GET', '/api/crm/obiettivi/da-approvare')).body.list.length, 1);
  assert.equal((await E('POST', `/api/crm/obiettivi/${p.body.id}/decidi`, { ok: true })).status, 403);
  assert.equal((await D('POST', `/api/crm/obiettivi/${p.body.id}/decidi`, { ok: false })).status, 400, 'il no vuole il perché');
  assert.equal((await D('POST', `/api/crm/obiettivi/${p.body.id}/decidi`, { ok: true })).body.status, 'attivo');
  // una nota di 40 giorni fa: fuori ritmo; una di oggi e un passo fatto: in ritmo, 2 sforzi nel mese
  await db.query("INSERT INTO crm_notes (subject_id, title, body, note_date, author_id) VALUES ($1, 'Caffè', 'Caffè', CURRENT_DATE - 40, $2)", [sid, eId]);
  let r = (await E('GET', '/api/crm/obiettivi')).body;
  let o = r.blocks.find(b => b.kind === 'progettista').rows[0];
  assert.equal(o.state, 'late');
  assert.equal(o.days, 40);
  assert.equal(r.kpis.da_sentire.n, 1);
  const week = (await E('GET', '/api/crm/settimana')).body;
  assert.equal(week.objectives.silent.length, 1, 'compare in «La mia settimana»');
  await db.query("INSERT INTO crm_notes (subject_id, kind, title, body, note_date, author_id) VALUES ($1, 'telefonata', 'Telefonata', 'Telefonata', CURRENT_DATE, $2)", [sid, eId]);
  await db.query("INSERT INTO crm_steps (subject_id, title, due_date, owner_id, done_at) VALUES ($1, 'Portfolio', CURRENT_DATE, $2, now())", [sid, eId]);
  r = (await E('GET', '/api/crm/obiettivi')).body;
  o = r.blocks.find(b => b.kind === 'progettista').rows[0];
  assert.equal(o.days, 0);
  assert.equal(o.state, 'step', 'in ritmo ma senza prossimo passo con data');
  assert.equal(o.effort.total, 2);
  assert.equal(o.effort.note, 1);
  assert.equal(o.effort.passi, 1);
  // la scheda: sforzi per mese e cosa abbiamo fatto
  const card = (await E('GET', `/api/crm/obiettivi/azienda/${sid}`)).body;
  assert.equal(card.objective.months.length, 6);
  assert.equal(card.objective.months.at(-1).n, 2);
  assert.ok(card.log.length >= 3);
  assert.equal(card.objective.can_manage, true);
  // «Perché sentirlo adesso»: senza P.IVA niente ANAC, ma i segnali del Radar progettati da lui ci sono
  assert.equal(card.why_now.has_cf, false);
  assert.deepEqual(card.why_now.works, []);
  assert.ok(Array.isArray(card.why_now.signals));
});

test('la direzione lo segna già attivo; limite per persona; chi non è responsabile non lo segna per altri', async () => {
  const sid = await subject('Comune di Pescara', '{cliente}');
  assert.equal((await D('POST', '/api/crm/obiettivi', { subject_id: sid, kind: 'cliente', owner_id: eId })).body.status, 'attivo');
  const other = await subject('Comune di Vasto', '{lead}');
  assert.equal((await F('POST', '/api/crm/obiettivi', { subject_id: other, kind: 'cliente', owner_id: eId })).status, 403);
  const rules = (await D('GET', '/api/crm/commerciale')).body.settings.rules;
  assert.equal(rules.obj_max_clienti, 10);
  assert.equal((await D('PUT', '/api/crm/commerciale/rules', { value: { ...rules, obj_max_clienti: 1 } })).status, 200);
  const res = await E('POST', '/api/crm/obiettivi', { subject_id: other, kind: 'cliente' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Al massimo 1/);
  assert.equal((await D('PUT', '/api/crm/commerciale/rules', { value: { ...rules, obj_max_clienti: 10 } })).status, 200);
});

test('riunione: portafoglio per persona e obiettivi fermi; togliere col motivo', async () => {
  const sid = await subject('ATER Pescara', '{lead}');
  const o = (await D('POST', '/api/crm/obiettivi', { subject_id: sid, kind: 'cliente', owner_id: eId })).body;
  const r = (await D('GET', '/api/crm/riunione?bu=edilizia')).body;
  const me = r.portfolio.people.find(p => p.owner_id === eId);
  assert.ok(me.cli >= 2 && me.pro === 1);
  assert.ok(r.portfolio.stuck.some(s => s.id === o.id), 'mai sentito: fermo');
  // il responsabile della BU cambia chi lo segue; un altro no
  assert.equal((await F('PATCH', `/api/crm/obiettivi/${o.id}`, { owner_id: fId })).status, 403);
  assert.equal((await E('PATCH', `/api/crm/obiettivi/${o.id}`, { owner_id: fId, rhythm_days: 60 })).body.rhythm_days, 60);
  assert.equal((await F('POST', `/api/crm/obiettivi/${o.id}/togli`, {})).status, 400, 'serve il motivo');
  assert.equal((await F('POST', `/api/crm/obiettivi/${o.id}/togli`, { reason: 'Non interessa più' })).status, 200);
  const { rows: [x] } = await db.query('SELECT status, removed_reason FROM crm_objectives WHERE id = $1', [o.id]);
  assert.deepEqual(x, { status: 'tolto', removed_reason: 'Non interessa più' });
  // tolto: si può segnare di nuovo
  assert.equal((await E('POST', '/api/crm/obiettivi', { subject_id: sid, kind: 'cliente' })).status, 201);
});

test('avviso del lunedì: una volta a settimana a chi ha obiettivi fuori ritmo', async () => {
  const notifs = [];
  const fake = { notify: async n => { notifs.push(n); } };
  const { registerCrmObiettivi } = require('../routes/crm-obiettivi');
  const express = require('express');
  const mini = registerCrmObiettivi(express(), { db, notifier: fake });
  const monday = new Date('2026-12-07T09:00:00Z');
  const sent = await mini.remindSilent(monday);
  assert.ok(sent.some(s => s.user_id === eId));
  assert.ok(notifs[0].body.startsWith('Obiettivi da sentire'));
  assert.equal((await mini.remindSilent(monday)).length, 0, 'una volta sola a settimana');
  assert.equal((await mini.remindSilent(new Date('2026-12-08T09:00:00Z'))).length, 0, 'solo il lunedì');
});

test('ALM2-186: opportunità scelte dal Radar nella pagina, con il prossimo passo del piano', async () => {
  const sid = await subject('Comune di Ortona', '{cliente}');
  const { rows: [g] } = await db.query("INSERT INTO crm_signals (source, bu, title, region, status, subject_id, decided_by, decided_at, stage, amount) VALUES ('manuale', 'edilizia', 'Scuola media Ortona', 'Abruzzo', 'interessa', $1, $2, now(), 'finanziata', 1200000) RETURNING id", [sid, eId]);
  await db.query("INSERT INTO crm_signals (source, bu, title, region, status) VALUES ('manuale', 'edilizia', 'Ancora da valutare', 'Abruzzo', 'nuovo')");
  const { rows: [p] } = await db.query("INSERT INTO crm_plans (subject_id, signal_id, title, status, owner_id) VALUES ($1, $2, 'Piano scuola', 'accettato', $3) RETURNING id", [sid, g.id, eId]);
  await db.query("INSERT INTO crm_steps (subject_id, title, due_date, owner_id, plan_id) VALUES ($1, 'Incontro con il RUP', CURRENT_DATE - 3, $2, $3)", [sid, eId, p.id]);
  let r = (await E('GET', '/api/crm/obiettivi')).body.radar;
  assert.equal(r.list.length, 1, 'solo «Interessa», solo le mie');
  assert.equal(r.list[0].phase, 'Finanziata');
  assert.equal(r.list[0].who, 'Comune di Ortona');
  assert.equal(r.list[0].next_step.title, 'Incontro con il RUP');
  assert.equal(r.list[0].next_step.late, true);
  assert.equal(r.late, 1);
  assert.equal((await F('GET', '/api/crm/obiettivi')).body.radar.list.length, 0, 'gli altri non la vedono tra le proprie');
  r = (await D('GET', '/api/crm/obiettivi?scope=all')).body.radar;
  assert.ok(r.list.some(x => x.id === g.id), 'la direzione la vede in Tutte le BU');
});

test('ALM2-195: «Sposta nel cestino» e «Rimetti» (segnale e progetto tornano com\'erano), col numero; solo responsabile o direzione', async () => {
  const sid = await subject('Vessa srl', '{lead}');
  const { rows: [g] } = await db.query("INSERT INTO crm_signals (source, bu, title, region, status, subject_id, decided_by, decided_at) VALUES ('manuale', 'edilizia', 'Riqualificazione sede Vessa', 'Abruzzo', 'interessa', $1, $2, now()) RETURNING id", [sid, eId]);
  const { rows: [pr] } = await db.query("INSERT INTO projects (name, owner_id, status) VALUES ('Riqualificazione sede Vessa', $1, 'active') RETURNING id", [eId]);
  await db.query('UPDATE crm_signals SET project_id = $2 WHERE id = $1', [g.id, pr.id]);
  await db.query("INSERT INTO tickets (project_id, title, status, due_date, created_by) VALUES ($1, 'Chiama Pasquale Vessa', 'todo', CURRENT_DATE + 2, $2)", [pr.id, eId]);
  let r = (await E('GET', '/api/crm/obiettivi')).body.radar;
  const row = r.list.find(x => x.id === g.id);
  assert.equal(row.next_step.title, 'Chiama Pasquale Vessa', 'il prossimo passo è il primo compito aperto del progetto');
  assert.equal(row.can_trash, true);
  assert.equal(r.trashed, 0);
  assert.equal((await F('POST', `/api/crm/obiettivi/radar/${g.id}/cestino`)).status, 403, 'un collega non responsabile no');
  assert.equal((await E('POST', `/api/crm/obiettivi/radar/${g.id}/cestino`)).status, 200);
  r = (await E('GET', '/api/crm/obiettivi')).body.radar;
  assert.ok(!r.list.some(x => x.id === g.id), 'tolta dalle opportunità');
  assert.equal(r.trashed, 1, 'il numero sul cestino');
  const { rows: [after1] } = await db.query('SELECT g.status, p.status AS pstatus FROM crm_signals g JOIN projects p ON p.id = g.project_id WHERE g.id = $1', [g.id]);
  assert.deepEqual([after1.status, after1.pstatus], ['scartato', 'archived'], 'non conta più da nessuna parte, ma niente è cancellato');
  const bin = (await E('GET', '/api/crm/obiettivi/cestino')).body;
  assert.equal(bin.length, 1);
  assert.equal(bin[0].title, 'Riqualificazione sede Vessa');
  assert.ok(bin[0].trashed_by && bin[0].trashed_at && bin[0].can_restore);
  assert.equal((await E('POST', `/api/crm/obiettivi/radar/${g.id}/rimetti`)).status, 200);
  const { rows: [after2] } = await db.query('SELECT g.status, g.trashed_at, p.status AS pstatus FROM crm_signals g JOIN projects p ON p.id = g.project_id WHERE g.id = $1', [g.id]);
  assert.deepEqual([after2.status, after2.trashed_at, after2.pstatus], ['interessa', null, 'active']);
  r = (await E('GET', '/api/crm/obiettivi')).body.radar;
  assert.ok(r.list.some(x => x.id === g.id));
  assert.equal(r.trashed, 0);
});
