// HQSE · checklist del fornitore come tabella: «Obbligatorio» per documento, «Note allegato», «Valido dal».
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const S = require('../lib/hqse-stato');

let server, base, db, app, D, sup, supId;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const today = () => new Date().toISOString().slice(0, 10);

async function api(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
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
  await D('GET', `${B}/config`);
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, vat) VALUES ('Gamma Lavori S.r.l.', '01234567891') RETURNING id");
  sup = (await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'lavori' })).body;
  supId = sup.id;
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

const scheda = async () => (await D('GET', `${B}/fornitori/${supId}`)).body;
const firstDoc = async () => { const c = (await scheda()).checklists.find(x => !x.optional && x.docs.length); return { cl: c, doc: c.docs[0] }; };

test('ogni documento porta obbligatorio, valido dal e nota; di base tutti obbligatori', async () => {
  const s = await scheda();
  const docs = s.checklists.flatMap(c => c.docs);
  assert.ok(docs.length > 3);
  assert.ok(docs.every(d => d.required === true && d.issued_on === null && d.note === ''));
});

test('«Obbligatorio» si cambia per documento e solo dentro quella checklist', async () => {
  const { cl, doc } = await firstDoc();
  assert.equal((await D('PUT', `${B}/checklists/${cl.id}/docs/${doc.type_id}`, { required: 'no' })).status, 400);
  assert.equal((await D('PUT', `${B}/checklists/${cl.id}/docs/999999`, { required: false })).status, 404);
  const before = (await scheda()).docs;
  const r = await D('PUT', `${B}/checklists/${cl.id}/docs/${doc.type_id}`, { required: false });
  assert.equal(r.status, 200);
  const rules = (await D('GET', `${B}/checklists/${cl.id}`)).body;
  assert.equal(rules.docs.find(d => d.id === doc.type_id).required, false);
  assert.ok(rules.docs.filter(d => d.id !== doc.type_id).every(d => d.required === true));
  const after = await scheda();
  const same = after.checklists.find(c => c.id === cl.id).docs.find(d => d.type_id === doc.type_id);
  assert.equal(same.required, false);
  // finché manca, non conta nei documenti in regola e non blocca
  assert.equal(after.docs.total, before.total - 1);
  assert.equal(after.docs.mancanti, before.mancanti - 1);
  assert.ok(after.docs.bloccanti <= before.bloccanti);
});

test('un documento non obbligatorio, una volta caricato, conta come gli altri', async () => {
  const { cl, doc } = await firstDoc();
  const base0 = (await scheda()).docs;
  await db.query(`INSERT INTO hqse_documents (supplier_id, doc_type_id, status, file_name, issued_on, valid_to, reason) VALUES ($1, $2, 'approvato', 'x.pdf', '2026-01-10', '2099-01-01', '')`, [supId, doc.type_id]);
  const s = await scheda();
  assert.equal(s.docs.total, base0.total + 1);
  assert.equal(s.docs.ok, base0.ok + 1);
  const d = s.checklists.find(c => c.id === cl.id).docs.find(x => x.type_id === doc.type_id);
  assert.equal(d.state, 'approvato');
  assert.equal(d.issued_on, '2026-01-10');
});

test('la nota sul documento: si salva, si legge sulla scheda, ma il portale del fornitore non la vede', async () => {
  const { doc } = await firstDoc();
  const { rows: [{ id: docId }] } = await db.query('SELECT id FROM hqse_documents WHERE supplier_id = $1 AND doc_type_id = $2', [supId, doc.type_id]);
  assert.equal((await D('PUT', `${B}/documenti/999999/nota`, { note: 'x' })).status, 404);
  assert.equal((await D('PUT', `${B}/documenti/${docId}/nota`, { note: 'x'.repeat(501) })).status, 400);
  const r = await D('PUT', `${B}/documenti/${docId}/nota`, { note: '  Firma da ricontrollare  ' });
  assert.equal(r.status, 200);
  const d = (await scheda()).checklists.flatMap(c => c.docs).find(x => x.document_id === docId);
  assert.equal(d.note, 'Firma da ricontrollare');
  const portale = (await S.computeStates(db, [supId], today()))[supId].checklists.flatMap(c => c.docs).find(x => x.document_id === docId);
  assert.equal(portale.note, undefined);
  assert.equal((await D('PUT', `${B}/documenti/${docId}/nota`, { note: '' })).status, 200);
  assert.equal((await scheda()).checklists.flatMap(c => c.docs).find(x => x.document_id === docId).note, '');
});
