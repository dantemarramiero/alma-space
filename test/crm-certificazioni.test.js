// ALM2-135 · Certificazioni nelle schede del CRM (canvas 1ZCkJY9ZN7iwL7uXvXubk8, approvato da Dante il 03/12/2026):
// a mano (dichiarata / con documento), dalla qualifica HQSE (verificata), filtro degli elenchi, avviso 30 giorni prima.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const C = require('../lib/crm-certificazioni');

let server, base, db, app, D, E, F, dId, eId, subj, other;
const ADMIN = 'direzione@almacis.it';
const PDF = Buffer.from('%PDF-1.4\n%prova\n');

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
let cookies = {};
const upload = (cookie, path, buf) => fetch(base + path, { method: 'POST', headers: { cookie, 'X-Alma': '1', 'Content-Type': 'application/octet-stream' }, body: buf }).then(r => r.status);
const day = n => C.addDays(C.romeDay(), n);

before(async () => {
  db = await createDb({});
  ({ app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN, API_WRITE_MAX: '2000' }), { db, crmFetchEvents: async () => [] }));
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  cookies = { D: await login(ADMIN), E: await login('edile@almacis.it'), F: await login('facility@almacis.it') };
  D = as(cookies.D); E = as(cookies.E); F = as(cookies.F);
  const me = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };
  dId = await me(D); eId = await me(E);
  await me(F);
  const asa = (await D('GET', '/api/crm')).body.asa[0].key;
  subj = (await D('POST', '/api/crm/subjects', { name: 'Innovation Srl', roles: ['fornitore'], asa: [asa], owner_id: dId })).body;
  other = (await D('POST', '/api/crm/subjects', { name: 'Elettro Sangro', roles: ['fornitore'], asa: [asa], owner_id: dId })).body;
  assert.ok(subj.id && other.id);
});
after(() => server?.close());

test('a mano: dichiarata, con documento dopo il PDF, scaduta e in scadenza; solo voci del catalogo', async () => {
  assert.equal((await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, {})).status, 400);
  assert.equal((await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'iso99999' })).status, 400);
  assert.equal((await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'altra' })).status, 400, 'altra vuole il nome');
  const a = await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'iso14001', issuer: 'Bureau Veritas', valid_until: day(400) });
  assert.equal(a.status, 201);
  await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'iso45001', valid_until: day(20) });
  await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'sa8000', valid_until: day(-5) });
  await E('POST', `/api/crm/subjects/${subj.id}/certificazioni`, { code: 'altra', name: 'Certificazione SOA privata' });
  assert.equal(await upload(cookies.E, `/api/crm/certificazioni/${a.body.id}/file?name=iso.pdf&type=application/pdf`, PDF), 200);
  assert.equal(await upload(cookies.E, `/api/crm/certificazioni/${a.body.id}/file?name=x.html&type=text/html`, Buffer.from('<b>')), 400);
  const list = (await F('GET', `/api/crm/subjects/${subj.id}/certificazioni`)).body.certificazioni;
  const by = Object.fromEntries(list.map(c => [c.label, c]));
  assert.equal(by['ISO 14001'].state, 'con_documento');
  assert.equal(by['ISO 14001'].issuer, 'Bureau Veritas');
  assert.equal(by['ISO 45001'].state, 'dichiarata');
  assert.equal(by['ISO 45001'].soon, true);
  assert.equal(by.SA8000.state, 'scaduta');
  assert.equal(by['Certificazione SOA privata'].state, 'dichiarata');
  assert.equal(list.at(-1).label, 'SA8000', 'le scadute in fondo');
  assert.equal(by['ISO 14001'].can_delete, false, 'F non l\'ha aggiunta e non segue la scheda');
  const file = await fetch(`${base}/api/crm/certificazioni/${a.body.id}/file`, { headers: { cookie: cookies.F } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  // in testata solo le valide
  const s = (await F('GET', `/api/crm/subjects/${subj.id}`)).body;
  assert.ok(s.certs.some(c => c.label === 'ISO 14001'));
});

test('toglie chi l\'ha aggiunta, chi segue la scheda o la direzione', async () => {
  const c = (await E('POST', `/api/crm/subjects/${other.id}/certificazioni`, { code: 'iso27001' })).body;
  assert.equal((await F('DELETE', `/api/crm/certificazioni/${c.id}`)).status, 403);
  assert.equal(await upload(cookies.F, `/api/crm/certificazioni/${c.id}/file?name=a.pdf&type=application/pdf`, PDF), 403);
  assert.equal((await D('DELETE', `/api/crm/certificazioni/${c.id}`)).status, 200, 'D è owner e direzione');
  const c2 = (await E('POST', `/api/crm/subjects/${other.id}/certificazioni`, { code: 'iso27001' })).body;
  assert.equal((await E('DELETE', `/api/crm/certificazioni/${c2.id}`)).status, 200);
});

test('dalla qualifica HQSE: verificata, nasconde quella a mano dello stesso tipo; il PDF si scarica dal CRM', async () => {
  await E('POST', `/api/crm/subjects/${other.id}/certificazioni`, { code: 'iso9001' });
  let t = (await db.query("SELECT id FROM hqse_doc_types WHERE code = 'iso9001'")).rows[0];
  if (!t) t = (await db.query("INSERT INTO hqse_doc_types (code, name, scope) VALUES ('iso9001', 'Certificazione ISO 9001', 'fornitore') RETURNING id")).rows[0];
  const { rows: [sup] } = await db.query('INSERT INTO hqse_suppliers (subject_id) VALUES ($1) RETURNING id', [other.id]);
  const { rows: [f] } = await db.query("INSERT INTO hqse_files (supplier_id, name, mime, size, sha256, data) VALUES ($1, 'iso9001.pdf', 'application/pdf', $2, 'x', $3) RETURNING id", [sup.id, PDF.length, PDF]);
  const { rows: [doc] } = await db.query("INSERT INTO hqse_documents (supplier_id, doc_type_id, status, file_id, valid_to) VALUES ($1, $2, 'approvato', $3, $4) RETURNING id", [sup.id, t.id, f.id, day(25)]);
  await db.query("INSERT INTO hqse_documents (supplier_id, doc_type_id, status, valid_to) VALUES ($1, $2, 'in_verifica', $3)", [sup.id, t.id, day(900)]);
  const list = (await F('GET', `/api/crm/subjects/${other.id}/certificazioni`)).body.certificazioni;
  const iso = list.filter(c => c.code === 'iso9001');
  assert.equal(iso.length, 1, 'quella a mano non si ripete, quella in verifica non conta');
  assert.equal(iso[0].source, 'hqse');
  assert.equal(iso[0].state, 'verificata');
  assert.equal(iso[0].can_delete, false);
  const file = await fetch(`${base}/api/crm/certificazioni/hqse/${doc.id}/file`, { headers: { cookie: cookies.F } });
  assert.equal(file.status, 200);
  // filtro degli elenchi
  const both = (await F('GET', '/api/crm/subjects?role=fornitore&cert=iso9001')).body.subjects.map(s => s.name);
  assert.deepEqual(both, ['Elettro Sangro']);
  const sa = (await F('GET', '/api/crm/subjects?role=fornitore&cert=sa8000')).body.subjects.map(s => s.name);
  assert.deepEqual(sa, [], 'la SA8000 di Innovation è scaduta');
  const saAll = (await F('GET', '/api/crm/subjects?role=fornitore&cert=sa8000&cert_tutte=1')).body.subjects.map(s => s.name);
  assert.deepEqual(saAll, ['Innovation Srl']);
  const two = (await F('GET', '/api/crm/subjects?role=fornitore&cert=iso14001,iso45001')).body.subjects;
  assert.deepEqual(two.map(s => s.name), ['Innovation Srl']);
  assert.ok(two[0].certs.some(c => c.label === 'ISO 45001' && c.soon));
});

test('avviso 30 giorni prima a chi segue la scheda, una volta sola per scadenza', async () => {
  const before = (await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1', [dId])).rows[0].n;
  const r = await app.locals.crmCertAlerts();
  assert.ok(r.sent >= 2, `ISO 45001 di Innovation e ISO 9001 HQSE di Elettro Sangro (${r.sent})`);
  const { rows } = await db.query('SELECT body, link FROM notifications WHERE user_id = $1 ORDER BY id OFFSET $2', [dId, before]);
  assert.ok(rows.some(n => /ISO 45001 di «Innovation Srl» scade/.test(n.body) && n.link === `/crm/scheda/${subj.id}`));
  assert.ok(rows.some(n => /ISO 9001 di «Elettro Sangro»/.test(n.body)));
  assert.ok(!rows.some(n => /ISO 14001/.test(n.body)), 'quella fra 400 giorni no');
  assert.equal((await app.locals.crmCertAlerts()).sent, 0, 'la seconda volta niente');
});
