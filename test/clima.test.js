// ALM2-201 · «Come stai oggi?» e Alma HR › Clima: una risposta al giorno che si cambia, nota facoltativa, nessuna email
// in tabella, statistiche solo al team HR e mai per gruppi sotto le 5 risposte.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const C = require('../lib/clima');

let server, base, db, gov;
const cookies = {};
async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${encodeURIComponent(email)}`, { redirect: 'manual' });
  cookies[email] = res.headers.get('set-cookie')?.split(';')[0];
}
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie: cookies[who] || '', 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}
const HRP = 'giulia.hr@almacis.it';
const SARA = 'sara.colonna@almacis.it';

before(async () => {
  db = await createDb({});
  const made = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: 'dante@almacis.it' }), { db });
  gov = made.gov;
  server = made.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.query("INSERT INTO role_assignments (email, role_key) VALUES ($1, 'hr')", [HRP]);
  await gov.reload();
  for (const e of [HRP, SARA]) await login(e);
});
after(async () => { server?.close(); await db?.close(); });

test('la mia faccina: una al giorno, si cambia, nota facoltativa, nessuna email salvata', async () => {
  assert.equal((await api(SARA, 'GET', '/api/clima/oggi')).body.voto, null);
  assert.equal((await api(SARA, 'PUT', '/api/clima/oggi', { nota: 'prima della faccina' })).status, 400);
  assert.equal((await api(SARA, 'PUT', '/api/clima/oggi', { voto: 7 })).status, 400);
  assert.equal((await api(SARA, 'PUT', '/api/clima/oggi', { voto: 2 })).body.voto, 2);
  assert.equal((await api(SARA, 'PUT', '/api/clima/oggi', { voto: 4 })).body.voto, 4);
  const r = await api(SARA, 'PUT', '/api/clima/oggi', { nota: '  settimana piena  ' });
  assert.deepEqual([r.body.voto, r.body.nota], [4, 'settimana piena']);
  const { rows } = await db.query('SELECT * FROM clima_risposte');
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes('sara'), 'in tabella non c\'è l\'email');
  assert.equal((await api(SARA, 'GET', '/api/clima/oggi')).body.voto, 4);
});

test('statistiche: solo al team HR, niente numeri sotto le 5 risposte', async () => {
  assert.equal((await api(SARA, 'GET', '/api/hr/clima')).status, 403);
  const few = await api(HRP, 'GET', '/api/hr/clima?periodo=4s');
  assert.equal(few.status, 200);
  assert.equal(few.body.mostrato, false);
  assert.equal(few.body.media, null);
  assert.deepEqual(few.body.note, []);
});

test('calcolo: medie, confronto, settimane, aree nascoste sotto 5, area della nota solo se visibile', () => {
  const today = '2026-12-18';
  const p = C.periodo('4s', today);
  const aree = [{ id: 1, nome: 'Energy', tipo: 'operativa' }, { id: 2, nome: 'Ufficio gare', tipo: 'funzionale' }];
  const rows = [];
  const add = (giorno, voto, area, nota) => rows.push({ giorno, voto, area_id: area?.id ?? null, area_tipo: area?.tipo ?? null, nota: nota || null });
  for (let i = 0; i < 6; i++) add(C.addDays(today, -i), 4, aree[0], i === 0 ? 'bene' : null); // Energy: 6 risposte
  for (let i = 0; i < 2; i++) add(C.addDays(today, -i), 1, aree[1], i === 0 ? 'da sola' : null); // Ufficio gare: 2 risposte
  for (let i = 0; i < 6; i++) add(C.addDays(p.prevTo, -i), 3, aree[0]); // periodo prima
  const people = [...Array(10)].map(() => ({ area: { id: 1, tipo: 'operativa' } })).concat([{ area: { id: 2, tipo: 'funzionale' } }, { area: { id: 2, tipo: 'funzionale' } }]);
  const s = C.stats({ rows, people, aree, periodo: p });
  assert.equal(s.mostrato, true);
  assert.equal(s.risposte, 8);
  assert.equal(s.media, 3.3); // (6×4 + 2×1) / 8
  assert.equal(s.delta_media, 0.3); // contro 3,0
  assert.equal(s.bassi, 25);
  const gare = s.aree.find(a => a.nome === 'Ufficio gare');
  assert.equal(gare.nascosta, true);
  assert.equal(gare.media, null);
  assert.equal(s.aree.find(a => a.nome === 'Energy').delta, 1);
  assert.deepEqual(s.note.map(n => [n.testo, n.area]).sort(), [['bene', 'Energy'], ['da sola', null]]);
  assert.equal(s.settimane.at(-1).media, 3.1); // settimana dal 14/12: 5 di Energy (la domenica 13 è nella precedente) e 2 dell'Ufficio gare
  assert.equal(s.settimane.at(-2).media, null); // la settimana prima ha 1 risposta sola: vuota
  // ambito «solo funzioni»: 2 risposte, niente numeri
  const f = C.stats({ rows, people, aree, ambito: 'funzioni', periodo: p });
  assert.equal(f.mostrato, false);
  assert.deepEqual(f.note, []);
});

test('partecipazione: risposte sui giorni lavorativi per le persone dell\'ambito', () => {
  assert.equal(C.workdays('2026-12-14', '2026-12-20'), 5);
  const p = { ...C.periodo('4s', '2026-12-18') };
  const rows = [...Array(20)].map((_, i) => ({ giorno: C.addDays('2026-12-18', -(i % 20)), voto: 3 }));
  const s = C.stats({ rows, people: [...Array(10)].map(() => ({ area: null })), periodo: p });
  assert.equal(s.partecipazione, 10); // 20 risposte / (20 giorni lavorativi × 10 persone)
});
