// HQSE · dashboard documenti ed estrazioni Excel (manuale Vittoria, canvas del 23/12/2026).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { readXlsx } = require('../lib/xlsx');
const { buildXlsx } = require('../lib/xlsx-write');
const { checklistColor } = require('../lib/hqse-dashboard');

let server, base, db, app, D, sid, cl1;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const PDF = Buffer.from('%PDF-1.4\n').toString('base64');

async function api(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  const json = res.headers.get('content-type')?.includes('json');
  return { status: res.status, headers: res.headers, buf, body: json ? JSON.parse(buf.toString()) : null };
}
before(async () => {
  db = await createDb({});
  ({ app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db }));
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/auth/dev-login?email=${ADMIN}`, { redirect: 'manual' });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  D = (method, path, body) => api(cookie, method, path, body);
  cl1 = (await D('GET', `${B}/config`)).body.checklists.find(c => c.code === 'CL1');
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, vat, email) VALUES ('Dashboard Esempio S.r.l.', '01234567891', 'info@esempio.it') RETURNING id");
  sid = (await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'materiali' })).body.id;
  await D('POST', `${B}/fornitori/${sid}/checklists`, { checklist_id: cl1.id });
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

test('il file Excel scritto si rilegge: testi, numeri e righe', () => {
  const sheets = readXlsx(buildXlsx([{ name: 'Prova', rows: [['A', 'B'], ['uno & due <3>', 5], [{ v: ' ', s: 'g' }, null]] }]));
  const rows = Object.values(sheets)[0].rows || Object.values(sheets)[0];
  assert.equal(rows[0][0], 'A'); assert.equal(rows[1][0], 'uno & due <3>'); assert.equal(Number(rows[1][1]), 5);
});

test('dashboard: senza documenti i grafici sono a zero e i «da caricare» a parte', async () => {
  const r = (await D('GET', `${B}/dashboard`)).body;
  for (const k of ['fornitori', 'risorse', 'attrezzature']) assert.equal(r[k].total, 0);
  assert.ok(r.fornitori.da_caricare >= 4);
  assert.equal(r.stato_fornitori.total, 1);
  assert.equal(r.stato_fornitori.stati.find(x => x.key === 'in_qualifica').n >= 0, true);
});

test('dashboard: un documento caricato va «in attesa di convalida»; i filtri cambiano il conteggio', async () => {
  const d = (await D('GET', `${B}/fornitori/${sid}`)).body.checklists[0].docs[0];
  assert.equal((await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: d.type_id, issued_on: '2026-12-01', file: { nome: 'a.pdf', mime: 'application/pdf', base64: PDF } })).status, 201);
  assert.equal((await D('GET', `${B}/dashboard`)).body.fornitori.attesa, 1);
  assert.equal((await D('GET', `${B}/dashboard?dal=2026-12-15`)).body.fornitori.attesa, 0);
  assert.equal((await D('GET', `${B}/dashboard?fornitore=99999`)).body.fornitori.total, 0);
  assert.equal((await D('GET', `${B}/dashboard?attivi=1&obbligatori=si`)).body.fornitori.attesa, 1);
});

test('Excel dei documenti: una riga per documento con anagrafica, stato e intestazione', async () => {
  const r = await D('GET', `${B}/dashboard/documenti.xlsx`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /documenti-fornitori-\d{4}-\d{2}-\d{2}\.xlsx/);
  const sheet = Object.values(readXlsx(r.buf))[0];
  const rows = sheet.rows || sheet;
  assert.equal(rows[0][0], 'Ragione sociale');
  assert.ok(rows.length >= 5);
  const mine = rows.slice(1).filter(x => x[0] === 'Dashboard Esempio S.r.l.');
  assert.ok(mine.length >= 4 && mine.every(x => x[5] === '01234567891' && x[6] === 'info@esempio.it'));
  assert.ok(mine.some(x => x[23] === 'In verifica'));
});

test('Excel dei fornitori: una colonna per ogni checklist, colorata; cella vuota se non associata', async () => {
  const r = await D('GET', `${B}/fornitori.xlsx?status=in_qualifica`);
  assert.equal(r.status, 200);
  const rows = (Object.values(readXlsx(r.buf))[0].rows) || Object.values(readXlsx(r.buf))[0];
  assert.ok(rows[0].some(h => String(h).startsWith('CL1 ')) && rows[0].some(h => String(h).startsWith('CL3 ')));
  assert.ok(rows.some(x => x[1] === 'Dashboard Esempio S.r.l.'));
  const none = await D('GET', `${B}/fornitori.xlsx?q=nessunoqui`);
  assert.equal(((Object.values(readXlsx(none.buf))[0].rows) || Object.values(readXlsx(none.buf))[0]).length, 1);
});

test('colore della checklist: verde, arancione, rosso', () => {
  const c = states => ({ docs: states.map(state => ({ state, required: true })) });
  assert.equal(checklistColor(c(['approvato', 'approvato'])), 'g');
  assert.equal(checklistColor(c(['approvato', 'in_verifica'])), 'o');
  assert.equal(checklistColor(c(['approvato', 'in_scadenza'])), 'o');
  assert.equal(checklistColor(c(['approvato', 'da_caricare'])), 'o');
  assert.equal(checklistColor(c(['da_caricare', 'da_caricare'])), 'r');
  assert.equal(checklistColor(c(['approvato', 'scaduto'])), 'r');
  assert.equal(checklistColor(c(['respinto'])), 'r');
});
