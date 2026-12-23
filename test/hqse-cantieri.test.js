// HQSE · creare e modificare i cantieri (canvas approvato il 23/12/2026).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, cliente;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const ok = { code: 'AE735', lavori: 'Ristrutturazione edilizia', starts_on: '2026-01-10', ends_on: '2026-12-31', name: 'Ristrutturazione Via Roma', address: 'Via Roma 1, Pescara', resp1_email: 'Capo@Almacis.it', cse_email: 'cse@studio.it', cse_lang: 'en', a_terra: true, reminder_days: 15 };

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
  ({ rows: [cliente] } = await db.query("INSERT INTO crm_subjects (name, vat, roles) VALUES ('Condominio Via Roma', '01234567891', '{cliente}') RETURNING id"));
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

let id;
test('crea un cantiere: campi di Vittoria, committente, capocommessa', async () => {
  const r = await D('POST', `${B}/cantieri`, { ...ok, committenti: [{ subject_id: cliente.id, date_from: '2026-01-10', date_to: '2026-12-31' }] });
  assert.equal(r.status, 201);
  id = r.body.id;
  const { rows: [c] } = await db.query('SELECT * FROM cantieri WHERE id = $1', [id]);
  assert.equal(c.code, 'AE735');
  assert.equal(c.chief_email, 'capo@almacis.it');   // Responsabile 1 = capocommessa
  assert.equal(c.client, 'Condominio Via Roma');
  assert.equal(c.source, 'manuale');
  assert.equal(r.body.a_terra, true);
  assert.equal(r.body.cse_lang, 'en');
  assert.equal(r.body.reg_visitatori, true);        // di base attivo, come in Vittoria
  assert.equal(r.body.committenti.length, 1);
  const list = (await D('GET', `${B}/cantieri`)).body.find(k => k.id === id);
  assert.equal(String(list.starts_on).slice(0, 10), '2026-01-10');
});

test('obbligatori e controlli', async () => {
  for (const [patch, msg] of [[{ code: '' }, /Codice/], [{ lavori: '' }, /Lavori/], [{ starts_on: null }, /inizio/], [{ ends_on: null }, /fine/]]) {
    const r = await D('POST', `${B}/cantieri`, { ...ok, code: 'X1', ...patch });
    assert.equal(r.status, 400); assert.match(r.body.error || r.body.message || JSON.stringify(r.body), msg);
  }
  assert.equal((await D('POST', `${B}/cantieri`, { ...ok, code: 'X2', ends_on: '2025-01-01' })).status, 400);
  assert.equal((await D('POST', `${B}/cantieri`, { ...ok, code: 'X3', cse_email: 'no' })).status, 400);
  assert.equal((await D('POST', `${B}/cantieri`, { ...ok, code: 'X4', committenti: [{ subject_id: cliente.id, date_from: '2026-01-01' }] })).status, 400);
  assert.equal((await D('POST', `${B}/cantieri`, ok)).status, 409);   // codice già usato
});

test('modifica: tutto si aggiorna, committenti sostituiti; nome ricavato dai lavori se manca', async () => {
  const r = await D('PUT', `${B}/cantieri/${id}`, { ...ok, name: '', lavori: 'Demolizione e ricostruzione', ends_on: '2027-03-31', a_terra: false, committenti: [] });
  assert.equal(r.status, 200);
  assert.equal(r.body.name, 'Demolizione e ricostruzione');
  assert.equal(r.body.ends_on, '2027-03-31');
  assert.equal(r.body.a_terra, false);
  assert.equal(r.body.committenti.length, 0);
  assert.equal((await D('PUT', `${B}/cantieri/99999`, ok)).status, 404);
});

test('cantiere di BOSS: codice, nome e date non cambiano', async () => {
  const { rows: [k] } = await db.query("INSERT INTO cantieri (code, name, source, starts_on, ends_on) VALUES ('BOSS1', 'Da BOSS', 'boss', '2026-02-01', '2026-06-01') RETURNING id");
  const r = await D('PUT', `${B}/cantieri/${k.id}`, { ...ok, code: 'CAMBIATO', name: 'Altro', address: 'Nuova via', destinazione: 'Industriale' });
  assert.equal(r.status, 200);
  assert.equal(r.body.code, 'BOSS1'); assert.equal(r.body.name, 'Da BOSS'); assert.equal(r.body.starts_on, '2026-02-01');
  assert.equal(r.body.address, 'Nuova via'); assert.equal(r.body.destinazione, 'Industriale');
});

test('committenti: ricerca nel CRM e «nuovo committente» senza doppioni', async () => {
  assert.ok((await D('GET', `${B}/committenti?q=Via%20Roma`)).body.some(c => c.id === cliente.id));
  const a = await D('POST', `${B}/committenti`, { name: 'Condominio Via Roma bis', vat: 'IT01234567891' });
  assert.equal(a.status, 201); assert.equal(a.body.id, cliente.id);     // stessa P.IVA: riprende quello che c'è
  const n = await D('POST', `${B}/committenti`, { name: 'Nuovo Cliente S.r.l.', vat: '02345678901' });
  assert.equal(n.status, 201);
  assert.ok((await db.query('SELECT roles FROM crm_subjects WHERE id = $1', [n.body.id])).rows[0].roles.includes('cliente'));
  assert.equal((await D('POST', `${B}/committenti`, { name: 'X', vat: '123' })).status, 400);
});
