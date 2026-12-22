// HQSE «Anagrafica» (canvas approvato il 21/12/2026): aggiorna da CSV solo i campi vuoti, crea i mancanti, anteprima che non scrive.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, subj;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const HEAD = 'Codice;Denominazione;P.IVA;Codice Fiscale;Indirizzo;Città;Prov;CAP;Attività;Responsabile;Telefono;Email;PEC;Sito Web;Banca;IBAN;Note;Cliente;Fornitore;Stato;Data Creazione';
const CSV = [HEAD,
  '3333;Esistente S.r.l.;1234567891;;Via Nuova 1;Roma;rm;187;Impermeabilizzazioni;Mario Rossi;0611122;nuova@esistente.it;pec@esistente.it;WWW.ESISTENTE.IT;;;;Sì;Sì;Attivo;05/08/2026',
  ';Nuova Ditta S.r.l.;02345678901;;Via Roma 2;Pescara;PE;65100;;Anna Verdi;;info@nuova.it;;;;;;No;Sì;In valutazione;01/02/2026',
  ';Vecchia Ditta;xxxxxxxxxxx34;;;;;;;;;vecchia@x.it;;;;;;No;Sì;Terminato;',
  ';Solo Cliente;03456789012;;;;;;;;;;;;;;;Sì;No;Attivo;',
].join('\r\n');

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
  // esiste già, con città e telefono scritti a mano: non devono cambiare
  const { rows: [s] } = await db.query("INSERT INTO crm_subjects (name, vat, city, phone) VALUES ('Esistente S.r.l.', '01234567891', 'Milano', '999') RETURNING id");
  subj = s.id;
  await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'lavori' });
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

const one = async sql => (await db.query(sql)).rows[0];

test('l\'anteprima conta ma non scrive niente', async () => {
  const r = await D('POST', `${B}/anagrafica/aggiorna`, { csv: CSV });
  assert.equal(r.status, 200);
  assert.equal(r.body.applicato, false);
  assert.equal(r.body.nuovi, 2);          // Nuova Ditta + Vecchia Ditta
  assert.equal(r.body.aggiornati, 1);     // Esistente
  assert.equal(r.body.esclusi, 1);        // solo cliente
  assert.equal((await one("SELECT COUNT(*)::int AS n FROM crm_subjects WHERE name = 'Nuova Ditta S.r.l.'")).n, 0);
  assert.equal((await one('SELECT phone FROM crm_subjects WHERE id = ' + subj)).phone, '999');
});

test('applica: riempie solo i campi vuoti, crea i mancanti', async () => {
  const r = await D('POST', `${B}/anagrafica/aggiorna`, { csv: CSV, applica: true });
  assert.equal(r.body.applicato, true);
  const c = await one('SELECT * FROM crm_subjects WHERE id = ' + subj);
  assert.equal(c.city, 'Milano');           // già scritta: resta
  assert.equal(c.phone, '999');
  assert.equal(c.address, 'Via Nuova 1');   // vuoto: riempito
  assert.equal(c.province, 'RM');
  assert.equal(c.zip, '00187');             // CAP completato
  assert.equal(c.pec, 'pec@esistente.it');
  assert.equal(c.website, 'https://www.esistente.it');
  const h = await one('SELECT * FROM hqse_suppliers WHERE subject_id = ' + subj);
  assert.equal(h.manager, 'Mario Rossi');
  assert.equal(h.activity, 'Impermeabilizzazioni');
  assert.equal(h.vittoria_code, '3333');
  assert.equal(h.is_client, true);
  assert.equal(String(h.vittoria_created_on.toISOString?.().slice(0, 10) || h.vittoria_created_on), '2026-08-05');
  assert.equal(h.tipo_appalto, 'lavori');
  const n = await one("SELECT s.*, c.vat, c.roles FROM hqse_suppliers s JOIN crm_subjects c ON c.id = s.subject_id WHERE c.name = 'Nuova Ditta S.r.l.'");
  assert.equal(n.status, 'in_qualifica');
  assert.equal(n.is_client, false);
  assert.ok(n.roles.includes('fornitore'));
  const t = await one("SELECT s.status FROM hqse_suppliers s JOIN crm_subjects c ON c.id = s.subject_id WHERE c.name = 'Vecchia Ditta'");
  assert.equal(t.status, 'terminato');
});

test('rifarlo non cambia niente e non duplica', async () => {
  const r = await D('POST', `${B}/anagrafica/aggiorna`, { csv: CSV, applica: true });
  assert.equal(r.body.nuovi, 0);
  assert.equal(r.body.aggiornati, 0);
  assert.equal((await one("SELECT COUNT(*)::int AS n FROM crm_subjects WHERE name = 'Nuova Ditta S.r.l.'")).n, 1);
});

test('l\'elenco ha tutte le informazioni; file senza Denominazione = errore chiaro', async () => {
  const l = await D('GET', `${B}/anagrafica`);
  const e = l.body.find(x => x.name === 'Esistente S.r.l.');
  assert.equal(e.manager, 'Mario Rossi');
  assert.equal(e.zip, '00187');
  const bad = await D('POST', `${B}/anagrafica/aggiorna`, { csv: 'A;B\n1;2' });
  assert.equal(bad.status, 400);
});

test('scheda del fornitore: dati anagrafici e «Modifica» (CRM + HQSE)', async () => {
  const id = (await one('SELECT id FROM hqse_suppliers WHERE subject_id = ' + subj)).id;
  const g = await D('GET', `${B}/fornitori/${id}`);
  assert.equal(g.body.address, 'Via Nuova 1');
  assert.equal(g.body.pec, 'pec@esistente.it');
  assert.equal(g.body.manager, 'Mario Rossi');
  const p = await D('PATCH', `${B}/fornitori/${id}/anagrafica`, { phone: '0612345', manager: 'Luca Bianchi', pec: 'NUOVA@PEC.IT', website: 'esistente.it', is_client: false, vat: 'IT 01234567891' });
  assert.equal(p.status, 200);
  const c = await one('SELECT phone, pec, website, vat FROM crm_subjects WHERE id = ' + subj);
  assert.deepEqual([c.phone, c.pec, c.website, c.vat], ['0612345', 'nuova@pec.it', 'https://esistente.it', '01234567891']);
  const h = await one('SELECT manager, is_client FROM hqse_suppliers WHERE id = ' + id);
  assert.deepEqual([h.manager, h.is_client], ['Luca Bianchi', false]);
  assert.equal((await D('PATCH', `${B}/fornitori/${id}/anagrafica`, { vat: '123' })).status, 400);
  assert.equal((await D('PATCH', `${B}/fornitori/${id}/anagrafica`, { email: 'non-una-mail' })).status, 400);
  assert.equal((await D('PATCH', `${B}/fornitori/${id}/anagrafica`, { vat: '02345678901' })).status, 409); // è di Nuova Ditta
  assert.equal((await D('PATCH', `${B}/fornitori/${id}/anagrafica`, {})).status, 400);
});

// L'esportazione di Vittoria del 22/12/2026 ha altri nomi di colonna, codici scritti come ="…" e date /Date(ms)/.
test('file di Vittoria (Piva, StatusLabel, Supplier…): i terminati entrano come Terminato', async () => {
  const H2 = 'Codice;Denominazione;Piva;CF;StatusLabel;Supplier;Customer;Indirizzo;Cap;Localita;Prov;Telefono;Email;EmailPec;Website;Responsabile;ID;Attivita;Note;Status;CreationTime';
  const csv = [H2,
    ';Edilizia Chiusa S.r.l.;="04567890123";;Terminato;true;false;Via Mare 5;="65100";Pescara;PE;085123;info@chiusa.it;pec@chiusa.it;www.chiusa.it;Paolo Neri;1001;Edilizia;;3;/Date(1773619200000)/',
    ';Impianti Attivi S.r.l.;="05678901234 ";;Attivo;true;true;;;Chieti;CH;;;;;;1002;;;1;/Date(1773619200000)/',
    ';Solo Cliente Vittoria;="06789012345";;Attivo;false;true;;;;;;;;;;1003;;;1;',
  ].join('\r\n');
  const rows = require('../lib/hqse-anagrafica').parseRows(csv);
  assert.equal(rows[0].vat, '04567890123');   // ="…" tolto
  assert.equal(rows[0].zip, '65100');
  assert.equal(rows[0].stato, 'Terminato');   // StatusLabel, non il numero di «Status»
  const pre = await D('POST', `${B}/anagrafica/aggiorna`, { csv });
  assert.equal(pre.body.nuovi, 2);
  assert.equal(pre.body.terminati, 1);
  assert.equal(pre.body.esclusi, 1);          // solo cliente
  const r = await D('POST', `${B}/anagrafica/aggiorna`, { csv, applica: true });
  assert.equal(r.body.applicato, true);
  const t = await one("SELECT s.status, s.is_client, s.vittoria_created_on, c.vat, c.city, c.pec, c.website FROM hqse_suppliers s JOIN crm_subjects c ON c.id = s.subject_id WHERE c.name = 'Edilizia Chiusa S.r.l.'");
  assert.equal(t.status, 'terminato');
  assert.equal(t.is_client, false);
  assert.equal(String(t.vittoria_created_on.toISOString?.().slice(0, 10) || t.vittoria_created_on), '2026-03-16');
  assert.deepEqual([t.vat, t.city, t.pec, t.website], ['04567890123', 'Pescara', 'pec@chiusa.it', 'https://www.chiusa.it']);
  const a = await one("SELECT s.status FROM hqse_suppliers s JOIN crm_subjects c ON c.id = s.subject_id WHERE c.name = 'Impianti Attivi S.r.l.'");
  assert.equal(a.status, 'attivo');
  // il filtro «Terminato» dell'elenco Fornitori li mostra
  const l = await D('GET', `${B}/fornitori?status=terminato`);
  assert.ok(l.body.some(x => x.name === 'Edilizia Chiusa S.r.l.'));
});
