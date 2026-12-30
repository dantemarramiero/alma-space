// HQSE «Documenti in Vittoria»: scatto di sola lettura del file DocumentStatus, abbinato ai fornitori per P.IVA (o nome).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, app, D, supA, supB;
const ADMIN = 'direzione@almacis.it';
const B = '/api/hqse';
const HEAD = 'Codice Fornitore;Stato Fornitore;Ragione Sociale;Responsabile;Codice Fiscale;Partita IVA;Email;Cantiere;Nome Documento;Stato Documento;Valido dal;Data Scadenza;Stato CheckList;Data Creazione';
const row = (name, vat, site, doc, state, from, to, cl = 'Non valido') => `;Attivo;${name};;;${vat};x@y.it;${site};${doc};${state};${from};${to};${cl};01/02/2026`;
const CSV = [HEAD,
  row('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'DURC', 'Approvato', '10/01/2026', '10/05/2027'),
  row('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'DVR', 'Da inserire', '', ''),
  row('Alfa Costruzioni S.r.l.', '01234567891', 'AL 1507', 'Visura camerale', 'Rifiutato', '', ''),
  row('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'Attestazione SOA', 'Scaduto', '01/01/2020', '01/01/2025'),
  row('Beta Impianti S.r.l.', '', 'Tutti', 'DURC', 'In scadenza', '01/03/2026', '15/01/2027'),   // senza P.IVA: per nome
  row('Sconosciuta S.p.A.', '09999999999', 'Tutti', 'DURC', 'Approvato', '01/01/2026', '01/01/2027'), // non è un fornitore in Alma
].join('\r\n');

async function api(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}
const one = async sql => (await db.query(sql)).rows[0];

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
  for (const [name, vat] of [['Alfa Costruzioni S.r.l.', '01234567891'], ['Beta Impianti S.r.l.', '']]) {
    const { rows: [s] } = await db.query('INSERT INTO crm_subjects (name, vat) VALUES ($1, $2) RETURNING id', [name, vat]);
    const f = await D('POST', `${B}/fornitori`, { subject_id: s.id, tipo_appalto: 'lavori' });
    if (name.startsWith('Alfa')) supA = f.body.id; else supB = f.body.id;
  }
});
after(async () => { app?.locals.procurementFake?.stop(); server?.close(); await db?.close(); });

test('un file che non è quello dei documenti: errore chiaro', async () => {
  const r = await D('POST', `${B}/vittoria-documenti/aggiorna`, { csv: 'Codice;Denominazione;Piva\n1;X;01234567891' });
  assert.equal(r.status, 400);
  assert.match(r.body.error || r.body.message || JSON.stringify(r.body), /documenti dei fornitori/);
});

test('l\'anteprima conta (abbinate, fornitori, senza fornitore, stati) e non scrive niente', async () => {
  const r = await D('POST', `${B}/vittoria-documenti/aggiorna`, { csv: CSV });
  assert.equal(r.status, 200);
  assert.equal(r.body.applicato, false);
  assert.equal(r.body.righe, 6);
  assert.equal(r.body.righe_abbinate, 5);
  assert.equal(r.body.fornitori_trovati, 2);
  assert.equal(r.body.senza_fornitore_n, 1);
  assert.deepEqual(r.body.senza_fornitore, ['Sconosciuta S.p.A.']);
  assert.equal(r.body.stati.Approvato, 1);
  assert.equal((await one('SELECT COUNT(*)::int AS n FROM hqse_vittoria_docs')).n, 0);
});

test('applica: i documenti stanno accanto al fornitore, i più urgenti per primi; niente fornitori nuovi', async () => {
  const before = (await one('SELECT COUNT(*)::int AS n FROM hqse_suppliers')).n;
  const r = await D('POST', `${B}/vittoria-documenti/aggiorna`, { csv: CSV, applica: true });
  assert.equal(r.body.applicato, true);
  assert.equal((await one('SELECT COUNT(*)::int AS n FROM hqse_suppliers')).n, before);
  const a = await D('GET', `${B}/fornitori/${supA}/documenti-vittoria`);
  assert.equal(a.body.totale, 4);
  assert.deepEqual(a.body.righe.map(x => x.state), ['Rifiutato', 'Scaduto', 'Da inserire', 'Approvato']);
  assert.deepEqual(a.body.stati, { Rifiutato: 1, Scaduto: 1, 'Da inserire': 1, Approvato: 1 });
  const durc = a.body.righe.find(x => x.doc_name === 'DURC');
  assert.equal(String(durc.valid_from).slice(0, 10), '2026-01-10');
  assert.equal(String(durc.valid_to).slice(0, 10), '2027-05-10');
  assert.equal(a.body.righe.find(x => x.doc_name === 'Visura camerale').site, 'AL 1507');
  const b = await D('GET', `${B}/fornitori/${supB}/documenti-vittoria`);   // abbinato per nome (senza P.IVA nel file)
  assert.equal(b.body.totale, 1);
  assert.ok(a.body.caricato_il);
});

test('non cambia checklist, documenti e conteggi di Alma', async () => {
  const s = await D('GET', `${B}/fornitori/${supA}`);
  assert.equal(s.body.docs.ok || 0, 0);
  assert.equal((await one('SELECT COUNT(*)::int AS n FROM hqse_documents')).n, 0);
});

test('ogni caricamento sostituisce il precedente', async () => {
  const csv = [HEAD, row('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'DURC', 'Approvato', '10/01/2026', '10/05/2027')].join('\r\n');
  await D('POST', `${B}/vittoria-documenti/aggiorna`, { csv, applica: true });
  assert.equal((await D('GET', `${B}/fornitori/${supA}/documenti-vittoria`)).body.totale, 1);
  assert.equal((await D('GET', `${B}/fornitori/${supB}/documenti-vittoria`)).body.totale, 0);
});

// ── il file Excel «DocumentStatus» così com'è (scritto da .NET: ogni tag ha il prefisso «x:», le date sono numeri) ──
const { zipStored } = require('../lib/xlsx');
const serial = iso => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
function dotnetXlsx(sheetName, table) {
  const strings = [];
  const si = t => { let i = strings.indexOf(t); if (i < 0) { strings.push(t); i = strings.length - 1; } return i; };
  const col = i => String.fromCharCode(65 + i);
  const rows = table.map((r, ri) => `<x:row r="${ri + 1}">${r.map((v, ci) => (v === null || v === ''
    ? '' : typeof v === 'number' ? `<x:c r="${col(ci)}${ri + 1}" s="3"><x:v>${v}</x:v></x:c>` : `<x:c r="${col(ci)}${ri + 1}" t="s"><x:v>${si(v)}</x:v></x:c>`)).join('')}</x:row>`).join('');
  const NS = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return zipStored({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<?xml version="1.0"?><x:workbook ${NS}><x:sheets><x:sheet name="${sheetName}" sheetId="1" r:id="R1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" /></x:sheets></x:workbook>`,
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="x/worksheet" Target="/xl/worksheets/sheet1.xml" Id="R1" /></Relationships>',
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><x:worksheet ${NS}><x:sheetData>${rows}</x:sheetData></x:worksheet>`,
    'xl/sharedStrings.xml': `<?xml version="1.0"?><x:sst ${NS}>${strings.map(t => `<x:si><x:t>${t.replace(/&/g, '&amp;')}</x:t></x:si>`).join('')}</x:sst>`,
  });
}
const xrow = (name, vat, site, doc, state, from, to) => ['', 'Attivo', name, '', '', vat, 'x@y.it', site, doc, state, from ? serial(from) : null, to ? serial(to) : null, 'Non valido', serial('2026-02-01')];
const XTABLE = [HEAD.split(';'),
  xrow('Alfa Costruzioni S.r.l.', '01234567891', 'Tutti', 'DURC', 'Approvato', '2026-01-10', '2027-05-10'),
  xrow('Alfa Costruzioni S.r.l.', '01234567891', 'AL 1507', 'Visura camerale', 'Rifiutato', '', ''),
  xrow('Beta Impianti S.r.l.', '', 'Tutti', 'DURC', 'In scadenza', '2026-03-01', '2027-01-15'),
  xrow('Sconosciuta S.p.A.', '09999999999', 'Tutti', 'DURC', 'Approvato', '2026-01-01', '2027-01-01')];

test('il file Excel così com\'è: anteprima e applica danno gli stessi risultati del CSV, con le date giuste', async () => {
  const xlsx = dotnetXlsx('Documenti Fornitori', XTABLE).toString('base64');
  const prev = await D('POST', `${B}/vittoria-documenti/aggiorna`, { xlsx });
  assert.equal(prev.status, 200);
  assert.equal(prev.body.applicato, false);
  assert.deepEqual([prev.body.righe, prev.body.righe_abbinate, prev.body.fornitori_trovati, prev.body.senza_fornitore_n], [4, 3, 2, 1]);
  assert.equal(prev.body.stati.Approvato, 1);                                          // solo le righe abbinate; «Sconosciuta» non è un fornitore
  const ap = await D('POST', `${B}/vittoria-documenti/aggiorna`, { xlsx, applica: true });
  assert.equal(ap.body.applicato, true);
  const a = await D('GET', `${B}/fornitori/${supA}/documenti-vittoria`);
  const durc = a.body.righe.find(x => x.doc_name === 'DURC');
  assert.equal(String(durc.valid_from).slice(0, 10), '2026-01-10');            // data Excel (numero) → GG/MM/AAAA → data
  assert.equal(String(durc.valid_to).slice(0, 10), '2027-05-10');
  assert.equal(a.body.righe.find(x => x.doc_name === 'Visura camerale').site, 'AL 1507');
  assert.equal((await D('GET', `${B}/fornitori/${supB}/documenti-vittoria`)).body.totale, 1);
});

test('un file Excel senza il foglio «Documenti Fornitori», o che non è un Excel: errore chiaro, non 500', async () => {
  const altro = dotnetXlsx('Documenti Risorse', XTABLE).toString('base64');
  const r1 = await D('POST', `${B}/vittoria-documenti/aggiorna`, { xlsx: altro });
  assert.equal(r1.status, 400);
  assert.match(JSON.stringify(r1.body), /Documenti Fornitori/);
  const r2 = await D('POST', `${B}/vittoria-documenti/aggiorna`, { xlsx: Buffer.from('non sono un excel').toString('base64') });
  assert.equal(r2.status, 400);
});
