// HQSE «Cantieri in Vittoria» (ALM2-233): fornitori per cantiere e cantieri per fornitore, dalla colonna «Cantiere» del file dei documenti.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, supA, supB, supC, cantA, cantB;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const HEAD = 'Codice Fornitore;Stato Fornitore;Ragione Sociale;Responsabile;Codice Fiscale;Partita IVA;Email;Cantiere;Nome Documento;Stato Documento;Valido dal;Data Scadenza;Stato CheckList;Data Creazione';
const row = (name, vat, site, doc, state) => `;Attivo;${name};;;${vat};x@y.it;${site};${doc};${state};;;Non valido;01/02/2026`;
const CSV = [HEAD,
  row('Alfa Costruzioni S.r.l.', '01234567891', 'AL 1001', 'DURC', 'Approvato'),
  row('Alfa Costruzioni S.r.l.', '01234567891', 'AL 1001', 'DVR', 'Da inserire'),
  row('Alfa Costruzioni S.r.l.', '01234567891', 'AL1002', 'DURC', 'Scaduto'),         // senza lo spazio: stesso cantiere «AL 1002»
  row('Alfa Costruzioni S.r.l.', '01234567891', 'AX 777', 'DURC', 'Approvato'),       // codice che in Alma non c'è
  row('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'Visura', 'Approvato'),
  row('Beta Impianti S.r.l.', '02345678912', 'al 1001', 'DURC', 'In scadenza'),       // minuscole
  row('Gamma Scavi S.r.l.', '03456789123', 'Tutti', 'DURC', 'Approvato'),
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
  const ids = [];
  for (const [name, vat] of [['Alfa Costruzioni S.r.l.', '01234567891'], ['Beta Impianti S.r.l.', '02345678912'], ['Gamma Scavi S.r.l.', '03456789123']]) {
    const { rows: [s] } = await db.query('INSERT INTO crm_subjects (name, vat) VALUES ($1, $2) RETURNING id', [name, vat]);
    ids.push((await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'lavori' })).body.id);
  }
  [supA, supB, supC] = ids;
  cantA = (await db.query("INSERT INTO cantieri (code, name) VALUES ('AL 1001', 'Scuola via Roma') RETURNING id")).rows[0].id;
  cantB = (await db.query("INSERT INTO cantieri (code, name, status) VALUES ('AL 1002', 'Ponte sul Pescara', 'chiuso') RETURNING id")).rows[0].id;
  await D('POST', `${B}/vittoria-documenti/aggiorna`, { csv: CSV, applica: true });
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

test('un fornitore: un cantiere per riga, documenti per stato, «Tutti» a parte, codici abbinati senza badare a spazi e maiuscole', async () => {
  const r = await D('GET', `${B}/fornitori/${supA}/cantieri-vittoria`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.cantieri.map(c => c.site), ['AL 1001', 'AL1002', 'AX 777']);
  const [c1, c2, c3] = r.body.cantieri;
  assert.deepEqual([c1.docs, c1.stati, c1.cantiere_id, c1.cantiere], [2, { Approvato: 1, 'Da inserire': 1 }, cantA, 'Scuola via Roma']);
  assert.equal(c2.cantiere_id, cantB);              // «AL1002» = «AL 1002»
  assert.equal(c2.stato, 'chiuso');
  assert.equal(c3.cantiere_id, null);               // nessun cantiere con questo codice in Alma
  assert.deepEqual(r.body.tutti.stati, { Approvato: 1 });
  assert.equal(r.body.totale, 5);
});

test('un fornitore solo su «Tutti» non ha cantieri propri; uno senza dati di Vittoria risponde vuoto', async () => {
  const c = await D('GET', `${B}/fornitori/${supC}/cantieri-vittoria`);
  assert.deepEqual(c.body.cantieri, []);
  assert.equal(c.body.tutti.docs, 1);
  await db.query('DELETE FROM hqse_vittoria_docs WHERE supplier_id = $1', [supC]);
  const e = await D('GET', `${B}/fornitori/${supC}/cantieri-vittoria`);
  assert.deepEqual(e.body, { totale: 0, caricato_il: null, tutti: null, cantieri: [], senza_cantiere: 0 });
});

test('un cantiere: i suoi fornitori (con minuscole), chi è su «Tutti» solo contato', async () => {
  await db.query("INSERT INTO hqse_vittoria_docs (supplier_id, doc_name, state, site) VALUES ($1, 'DURC', 'Approvato', 'Tutti')", [supC]); // Gamma di nuovo su «Tutti»
  const r = await D('GET', `${B}/cantieri/${cantA}/fornitori-vittoria`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.fornitori.map(f => [f.name, f.docs]), [['Alfa Costruzioni S.r.l.', 2], ['Beta Impianti S.r.l.', 1]]);
  assert.equal(r.body.fornitori_su_tutti, 1);       // solo Gamma: Alfa è anche su «Tutti» ma ha già la sua riga
});

test('un cantiere che non c\'è: 404; id non valido: 400', async () => {
  assert.equal((await D('GET', `${B}/cantieri/99999/fornitori-vittoria`)).status, 404);
  assert.equal((await D('GET', `${B}/cantieri/abc/fornitori-vittoria`)).status, 400);
  assert.equal((await D('GET', `${B}/fornitori/abc/cantieri-vittoria`)).status, 400);
});

test('panoramica: quanti codici di Vittoria hanno un cantiere in Alma, e quali no', async () => {
  const r = await D('GET', `${B}/vittoria-cantieri`);
  assert.equal(r.status, 200);
  assert.equal(r.body.codici, 3);                    // AL 1001, AL 1002, AX 777 (Tutti non conta)
  assert.equal(r.body.abbinati, 2);
  assert.deepEqual(r.body.senza_cantiere, [{ code: 'AX 777', fornitori: 1 }]);
  assert.equal(r.body.fornitori_su_tutti, 2);        // Alfa e Gamma
});

test('non scrive niente: le associazioni di Alma e i documenti restano come erano', async () => {
  const n = async t => (await db.query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;
  const before = [await n('hqse_site_links'), await n('hqse_documents'), await n('hqse_vittoria_docs')];
  await D('GET', `${B}/fornitori/${supA}/cantieri-vittoria`); await D('GET', `${B}/cantieri/${cantA}/fornitori-vittoria`); await D('GET', `${B}/vittoria-cantieri`);
  assert.deepEqual([await n('hqse_site_links'), await n('hqse_documents'), await n('hqse_vittoria_docs')], before);
});

test('elenco Cantieri: ogni riga dice quanti fornitori ha in Vittoria (chi è solo su «Tutti» non conta), a parte quelli associati in Alma', async () => {
  await db.query("INSERT INTO cantieri (code, name) VALUES ('ZZ 9', 'Senza dati')");
  const r = await D('GET', `${B}/cantieri`);
  assert.equal(r.status, 200);
  const a = r.body.find(k => k.id === cantA), z = r.body.find(k => k.code === 'ZZ 9');
  assert.equal(a.in_vittoria, 2);                    // Alfa e Beta; Gamma è solo su «Tutti»
  assert.equal(a.fornitori, 0);                      // associati in Alma: nessuno
  assert.equal(z.in_vittoria, 0);
});

test('i codici di BOSS finiscono con «.0» (AL1003.0): in Vittoria «AL 1003» è la stessa commessa; le sotto-commesse (AL3014.01) sono uguali nei due', async () => {
  const c0 = (await db.query("INSERT INTO cantieri (code, name) VALUES ('AL1003.0', 'Rete gas Aprilia') RETURNING id")).rows[0].id;
  const c1 = (await db.query("INSERT INTO cantieri (code, name) VALUES ('AL3014.01', 'Revamping') RETURNING id")).rows[0].id;
  await db.query(`INSERT INTO hqse_vittoria_docs (supplier_id, doc_name, state, site) VALUES
    ($1, 'DURC', 'Approvato', 'AL 1003'), ($1, 'DVR', 'Scaduto', 'AL 1003'), ($2, 'DURC', 'Approvato', 'AL 3014.01'), ($2, 'DURC', 'Approvato', 'AL 3014')`, [supA, supB]);
  const f = await D('GET', `${B}/fornitori/${supA}/cantieri-vittoria`);
  const r = f.body.cantieri.find(c => c.site === 'AL 1003');
  assert.equal(r.cantiere_id, c0);                                                     // «AL 1003» → «AL1003.0»
  const g = (await D('GET', `${B}/fornitori/${supB}/cantieri-vittoria`)).body.cantieri;
  assert.equal(g.find(c => c.site === 'AL 3014.01').cantiere_id, c1);                  // sotto-commessa: uguale
  assert.equal(g.find(c => c.site === 'AL 3014').cantiere_id, null);                   // «AL3014.0» non c'è in Alma: non si inventa
  const k = (await D('GET', `${B}/cantieri/${c0}/fornitori-vittoria`)).body;
  assert.deepEqual(k.fornitori.map(x => [x.name, x.docs]), [['Alfa Costruzioni S.r.l.', 2]]);
  const list = (await D('GET', `${B}/cantieri`)).body;
  assert.equal(list.find(x => x.id === c0).in_vittoria, 1);
  assert.equal(list.find(x => x.id === c1).in_vittoria, 1);
  const p = (await D('GET', `${B}/vittoria-cantieri`)).body;
  assert.ok(!p.senza_cantiere.some(x => x.code === 'AL 1003'));                       // abbinato
  assert.ok(p.senza_cantiere.some(x => x.code === 'AL 3014'));
});
