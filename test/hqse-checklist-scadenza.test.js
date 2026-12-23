// HQSE · scadenza associazione delle checklist e modelli dei documenti (canvas approvato il 23/12/2026).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, sid, cl1, doc;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const PDF = Buffer.from('%PDF-1.4\n% modello\n').toString('base64');
const plus = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function api(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  const json = res.headers.get('content-type')?.includes('json');
  return { status: res.status, headers: res.headers, buf, body: json ? JSON.parse(buf.toString()) : buf.toString() };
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
  const cfg = (await D('GET', `${B}/config`)).body;
  cl1 = cfg.checklists.find(c => c.code === 'CL1');
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, vat) VALUES ('Scadenza Esempio S.r.l.', '01234567891') RETURNING id");
  sid = (await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'materiali' })).body.id;
  await D('POST', `${B}/fornitori/${sid}/checklists`, { checklist_ids: [cl1.id], checklist_id: cl1.id });
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

const sup = async () => (await D('GET', `${B}/fornitori/${sid}`)).body;

test('di base la checklist è valida e conta nei totali', async () => {
  const s = await sup();
  assert.ok(s.checklists.some(c => c.id === cl1.id));
  assert.equal(s.inactive.length, 0);
  assert.ok(s.docs.total >= 4);
  doc = s.checklists.find(c => c.id === cl1.id).docs[0];
});

test('scadenza passata: va tra le non valide, fuori da totali e dai documenti caricabili', async () => {
  const before = (await sup()).docs.total;
  const r = await D('PUT', `${B}/fornitori/${sid}/checklists/${cl1.id}/scadenza`, { date_to: plus(-30) });
  assert.equal(r.status, 200); assert.equal(r.body.valid, false);
  const s = await sup();
  assert.ok(!s.checklists.some(c => c.id === cl1.id));
  const i = s.inactive.find(c => c.id === cl1.id);
  assert.ok(i && i.valid_to === plus(-30) && i.docs.length >= 4);
  assert.ok(s.docs.total < before);
  const car = (await D('GET', `${B}/fornitori/${sid}/caricabili`)).body;
  assert.ok(!car.docs.some(d => d.type_id === doc.type_id));
  const up = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: doc.type_id, issued_on: plus(-1), file: { nome: 'a.pdf', mime: 'application/pdf', base64: PDF } });
  assert.equal(up.status, 400);
  const ev = (await sup()).history.map(e => e.text).join('|');
  assert.match(ev, /non valida dal/);
});

test('data futura = ancora valida; data vuota = riattivata', async () => {
  assert.equal((await D('PUT', `${B}/fornitori/${sid}/checklists/${cl1.id}/scadenza`, { date_to: plus(10) })).body.valid, true);
  assert.ok((await sup()).checklists.some(c => c.id === cl1.id));
  await D('PUT', `${B}/fornitori/${sid}/checklists/${cl1.id}/scadenza`, { date_to: plus(-1) });
  const r = await D('PUT', `${B}/fornitori/${sid}/checklists/${cl1.id}/scadenza`, { date_to: null });
  assert.equal(r.body.valid, true);
  const s = await sup();
  assert.ok(s.checklists.some(c => c.id === cl1.id)); assert.equal(s.inactive.length, 0);
  assert.match(s.history.map(e => e.text).join('|'), /Riattivata/);
  assert.equal((await D('PUT', `${B}/fornitori/${sid}/checklists/99999/scadenza`, { date_to: null })).status, 404);
  assert.equal((await D('PUT', `${B}/fornitori/${sid}/checklists/${cl1.id}/scadenza`, { date_to: 'ieri' })).status, 400);
});

test('modello: carica, scarica, appare nella checklist, si toglie', async () => {
  assert.equal((await D('GET', `${B}/doc-types/${doc.type_id}/modello`)).status, 404);
  assert.equal((await sup()).checklists.find(c => c.id === cl1.id).docs.find(d => d.type_id === doc.type_id).has_template, false);
  const up = await D('PUT', `${B}/doc-types/${doc.type_id}/modello`, { file: { nome: 'CK1-3 Modello.pdf', mime: 'application/pdf', base64: PDF } });
  assert.equal(up.status, 200);
  const dl = await D('GET', `${B}/doc-types/${doc.type_id}/modello`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.equal(dl.buf.toString().slice(0, 8), '%PDF-1.4');
  assert.equal((await sup()).checklists.find(c => c.id === cl1.id).docs.find(d => d.type_id === doc.type_id).has_template, true);
  assert.equal((await D('GET', `${B}/doc-types/${doc.type_id}`)).body.template_file.name, 'CK1-3 Modello.pdf');
  assert.equal((await D('PUT', `${B}/doc-types/${doc.type_id}/modello`, { file: { nome: 'x.exe', mime: 'application/x-msdownload', base64: PDF } })).status, 400);
  await D('DELETE', `${B}/doc-types/${doc.type_id}/modello`);
  assert.equal((await D('GET', `${B}/doc-types/${doc.type_id}/modello`)).status, 404);
});

test('storico del documento: le versioni caricate, dalla più recente', async () => {
  const s = await sup();
  const d = s.checklists.find(c => c.id === cl1.id).docs.find(x => x.type_id === doc.type_id);
  assert.equal((await D('GET', `${B}/fornitori/${sid}/documenti-storico/${d.type_id}`)).body.rows.length, 0);
  const up = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: d.type_id, issued_on: plus(-1), file: { nome: 'a.pdf', mime: 'application/pdf', base64: PDF } });
  assert.equal(up.status, 201);
  const h = (await D('GET', `${B}/fornitori/${sid}/documenti-storico/${d.type_id}`)).body.rows;
  assert.equal(h.length, 1); assert.equal(h[0].has_file, true);
  assert.equal((await D('GET', `${B}/fornitori/99999/documenti-storico/${d.type_id}`)).status, 404);
});
