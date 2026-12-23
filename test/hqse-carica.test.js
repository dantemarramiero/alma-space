// HQSE «Carica» (canvas approvato il 18/12/2026): HQSE carica un documento al posto del fornitore.
// Solo documenti richiesti, date secondo la regola, il documento entra in «Da verificare», storico, email facoltativa.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, sid, wid, types;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const PDF = Buffer.from('%PDF-1.4\n% prova\n').toString('base64');
const file = (base64 = PDF) => ({ nome: 'documento.pdf', mime: 'application/pdf', base64 });
const plus = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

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
  await D('GET', `${B}/config`); // catalogo
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, vat) VALUES ('Carica Esempio S.r.l.', '01234567891') RETURNING id");
  sid = (await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'lavori' })).body.id;
  const { rows: [c] } = await db.query("INSERT INTO crm_contacts (first_name, last_name) VALUES ('Luca', 'Ferri') RETURNING id");
  ({ rows: [{ id: wid }] } = await db.query('INSERT INTO hqse_workers (supplier_id, contact_id) VALUES ($1, $2) RETURNING id', [sid, c.id]));
  const { rows: [cl] } = await db.query("SELECT id FROM hqse_checklists WHERE kind = 'risorsa' AND NOT archived ORDER BY id LIMIT 1");
  await db.query("INSERT INTO hqse_assignments (supplier_id, worker_id, checklist_id, origin) VALUES ($1, $2, $3, 'manuale')", [sid, wid, cl.id]);
  types = Object.fromEntries((await db.query('SELECT code, id, validity_rule FROM hqse_doc_types')).rows.map(r => [r.code, r]));
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

test('documenti caricabili: quelli dell\'azienda e quelli dei dipendenti attivi', async () => {
  const r = await D('GET', `${B}/fornitori/${sid}/caricabili`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.workers.map(w => w.name), ['Luca Ferri']);
  assert.ok(r.body.docs.some(d => d.worker_id === null && d.type_id === types.durc.id), 'il DURC è richiesto all\'azienda');
  assert.ok(r.body.docs.some(d => d.worker_id === wid), 'ci sono documenti del dipendente');
  assert.ok(r.body.docs.every(d => d.validity), 'con la regola di validità in chiaro');
});

test('carica: entra in «Da verificare», con lo storico e chi l\'ha caricato', async () => {
  const durc = types.durc;
  assert.equal(durc.validity_rule, 'documento');
  const noDate = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: durc.id, file: file() });
  assert.equal(noDate.status, 400, 'per il DURC serve la scadenza scritta sul documento');
  const ok = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: durc.id, valid_to: plus(100), file: file() });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'in_verifica');
  const q = (await D('GET', `${B}/verifica`)).body.rows;
  assert.ok(q.some(r => r.id === ok.body.id), 'è nella coda di verifica');
  const { rows: [d] } = await db.query('SELECT uploaded_by, portal_user_id FROM hqse_documents WHERE id = $1', [ok.body.id]);
  assert.equal(d.uploaded_by, ADMIN);
  assert.equal(d.portal_user_id, null);
  const sk = await D('GET', `${B}/fornitori/${sid}`);
  assert.match(sk.body.history[0].text, /HQSE ha caricato «DURC/);
  // un secondo caricamento sostituisce quello ancora da guardare
  const again = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: durc.id, valid_to: plus(120), file: file() });
  const { rows: [old] } = await db.query('SELECT status FROM hqse_documents WHERE id = $1', [ok.body.id]);
  assert.equal(old.status, 'superato');
  assert.equal(again.status, 201);
});

test('carica: solo documenti richiesti, file ammessi, niente scaduti; anche per un dipendente', async () => {
  const notRequired = (await db.query("SELECT id FROM hqse_doc_types WHERE scope = 'risorsa' ORDER BY id LIMIT 1")).rows[0].id;
  assert.equal((await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: notRequired, file: file() })).status, 400, 'documento del dipendente chiesto all\'azienda');
  assert.equal((await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: types.durc.id, valid_to: plus(30), file: { nome: 'x.exe', mime: 'application/x-msdownload', base64: PDF } })).status, 400);
  assert.equal((await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: types.durc.id, valid_to: plus(-3), file: file() })).status, 400, 'già scaduto');
  const wDoc = (await D('GET', `${B}/fornitori/${sid}/caricabili`)).body.docs.find(d => d.worker_id === wid);
  const body = { worker_id: wid, doc_type_id: wDoc.type_id, file: file() };
  if (wDoc.validity_rule === 'documento') body.valid_to = plus(200);
  else if (wDoc.validity_rule !== 'nessuna') body.issued_on = plus(-10);
  const r = await D('POST', `${B}/fornitori/${sid}/documenti`, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { rows: [d] } = await db.query('SELECT worker_id FROM hqse_documents WHERE id = $1', [r.body.id]);
  assert.equal(d.worker_id, wid);
});

test('carica: un file di qualche MB passa; email al fornitore solo se richiesta', async () => {
  await db.query("INSERT INTO hqse_portal_users (supplier_id, email, name, role) VALUES ($1, 'referente@carica.it', 'Referente', 'referente')", [sid]);
  const big = Buffer.alloc(3 * 1024 * 1024, 1).toString('base64');
  const before = app.locals.hqseMailer.outbox.length;
  const quiet = await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: types.durc.id, valid_to: plus(90), file: file(big) });
  assert.equal(quiet.status, 201, JSON.stringify(quiet.body));
  assert.equal(app.locals.hqseMailer.outbox.length, before, 'senza «avvisa» nessuna email');
  await D('POST', `${B}/fornitori/${sid}/documenti`, { doc_type_id: types.durc.id, valid_to: plus(90), avvisa: true, file: file() });
  const mail = app.locals.hqseMailer.outbox.at(-1);
  assert.equal(mail.to, 'referente@carica.it');
  assert.match(mail.subject, /Abbiamo caricato noi: DURC/);
});

test('la checklist del fornitore dà type_id di ogni documento da caricare (serve al pulsante «Da caricare»)', async () => {
  const s = (await D('GET', `${B}/fornitori/${sid}`)).body;
  const docs = s.checklists.flatMap(c => c.docs).filter(d => d.state === 'da_caricare');
  assert.ok(docs.length > 0);
  const { body: opts } = await D('GET', `${B}/fornitori/${sid}/caricabili`);
  for (const d of docs) assert.ok(opts.docs.some(o => o.type_id === d.type_id && !o.worker_id), `manca ${d.name}`);
});
