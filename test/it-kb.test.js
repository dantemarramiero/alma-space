// Alma IT · base di conoscenza (ALM2-131): schema senza segreti, permessi del gruppo IT, dati iniziali, schede con
// storico e verifica, collegamenti e dipendenze, registro delle AI, import idempotente del censimento Excel,
// scadenze con avvisi a 60 e 30 giorni, dispositivi da Atera.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('./orologio').oggiE('2026-12-02T10:00:00+01:00'); // le scadenze vere di partenza sono del 5 e 12/12/2026
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { writeXlsx } = require('../lib/xlsx');
const { SEGRETI } = require('../lib/it-kb');
const { importFile } = require('../scripts/it-import');

let server, base, db, app, A, B, C;
const ADMIN = 'dante@almacis.it';

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, p, body) => {
  const res = await fetch(base + p, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};

const agents = [
  { AgentID: 11, MachineName: 'PC-ESTER', OS: 'Windows 11 Pro', OSType: 'Work Station', CurrentLoggedUsers: 'ALMACIS\\ester.dandrea', VendorSerialNumber: 'SN1', LastSeen: '2026-12-01T08:00:00Z', VendorBrandModel: 'Latitude laptop' },
  { AgentID: 12, MachineName: 'W2K22FILE', OS: 'Windows Server 2022', OSType: 'Server', CurrentLoggedUsers: '', VendorSerialNumber: 'SN2' },
];
const ateraFetch = async url => ({ ok: true, status: 200, json: async () => ({ items: url.includes('page=1') ? agents : [], totalPages: 1 }) });

before(async () => {
  db = await createDb({});
  ({ app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, ateraFetch }));
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = as(await login(ADMIN));
  B = as(await login('marco@almacis.it'));
  C = as(await login('ester.dandrea@almacis.it'));
  await db.exec(`INSERT INTO org_people (oid, name, email, job_title, department) VALUES
    ('o-dante', 'Dante Marramiero', 'dante@almacis.it', 'CEO', 'Direzione'),
    ('o-ester', 'Ester D''Andrea', 'ester.dandrea@almacis.it', 'IT', 'Acquisti'),
    ('o-marco', 'Marco Rossi', 'marco@almacis.it', 'Tecnico', 'Cantieri')`);
});

after(async () => { server?.close(); await db?.close(); });

test('le credenziali non hanno e non devono mai avere campi per password, segreti, token o chiavi', async () => {
  const { rows } = await db.query(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_name IN ('it_credenziali', 'it_collegamenti', 'it_applicativi_licenze', 'it_infrastruttura')`);
  const cred = rows.filter(r => r.table_name === 'it_credenziali').map(r => r.column_name);
  assert.ok(cred.includes('voce_vault') && cred.includes('titolare'));
  const bad = rows.filter(r => SEGRETI.test(r.column_name));
  assert.deepEqual(bad, [], `campi segreti: ${bad.map(r => `${r.table_name}.${r.column_name}`).join(', ')}`);
  for (const w of ['password', 'pwd', 'secret', 'token', 'chiave', 'api_key']) assert.ok(SEGRETI.test(w), w);
});

test('solo il gruppo IT vede Alma IT del team; il gruppo si sceglie da Impostazioni, senza nomi nel codice', async () => {
  for (const p of ['/api/it/kb/applicativi', '/api/it/mappa', '/api/it/cerca?q=vpn', '/api/it/scadenze', '/api/it/scheda/APP01', '/api/it/dispositivi']) {
    assert.equal((await B('GET', p)).status, 403, p);
    assert.equal((await A('GET', p)).status, 200, p);
  }
  assert.equal((await C('GET', '/api/it/kb/applicativi')).status, 403);
  assert.equal((await C('PUT', '/api/it/team', { emails: ['ester.dandrea@almacis.it'] })).status, 403); // solo gli amministratori
  assert.deepEqual((await A('PUT', '/api/it/team', { emails: ['Ester.DAndrea@almacis.it', 'non-una-email'] })).body.emails, ['ester.dandrea@almacis.it']);
  assert.equal((await C('GET', '/api/it/kb/applicativi')).status, 200);
  assert.equal((await C('GET', '/api/me')).body.software, true); // il menu del team IT si accende
  assert.equal((await B('GET', '/api/me')).body.software, false);
});

test('dati iniziali: i software di Dante, OpenAI da registrare, le scadenze vere', async () => {
  const apps = (await A('GET', '/api/it/kb/applicativi')).body.rows;
  assert.deepEqual(apps.map(a => a.prodotto).slice(0, 7), ['Claude', 'Microsoft 365', 'Suite Autodesk', 'Scops', 'Inaz', 'BOSS', 'Alma Space']);
  const openai = apps.find(a => a.prodotto === 'OpenAI');
  assert.equal(openai.is_ai, true);
  assert.equal(openai.ai_registro, 'non_registrata');
  const sc = (await A('GET', '/api/it/scadenze?giorni=3650')).body.scadenze;
  assert.deepEqual(sc.map(s => [s.codice, String(s.scadenza).slice(0, 10)]), [['APP02', '2026-12-05'], ['INF01', '2026-12-12']]);
  assert.equal(typeof sc[0].giorni, 'number');
  const ai = (await A('GET', '/api/it/kb/applicativi?ai=1')).body.rows.map(a => a.codice);
  assert.deepEqual(ai, ['APP01', 'APP09']);
});

test('scheda: ricerca, filtri, modifica con storico, «Segna come verificato»', async () => {
  const found = (await A('GET', '/api/it/cerca?q=fortinet%20cantina')).body.risultati.map(r => r.codice);
  assert.ok(found.includes('INF02') && found.includes('CRD01'));
  assert.deepEqual((await A('GET', '/api/it/kb/domande?assegnatario=Tiziana%20Crisante')).body.rows.map(r => r.codice), ['Q03', 'Q04']);
  assert.ok((await A('GET', '/api/it/kb/credenziali?stato=Da%20completare')).body.rows.length >= 5);

  const up = await A('PATCH', '/api/it/scheda/FOR01', { telefono: '085 000000', canale_ticket: 'email assistenza', codice: 'FOR99', verificato_da: 1 });
  assert.equal(up.status, 200);
  assert.equal(up.body.codice, 'FOR01'); // codice e verifica non si scrivono così
  assert.equal(up.body.verificato_da, null);
  assert.equal((await A('PATCH', '/api/it/scheda/FOR01', { stato: 'Bellissimo' })).status, 400);
  const v = (await A('POST', '/api/it/scheda/FOR01/verifica')).body;
  assert.equal(v.stato, 'Verificato');
  assert.ok(v.verificato_da && v.verificato_il);
  const s = (await A('GET', '/api/it/scheda/FOR01')).body;
  assert.deepEqual(s.storico.map(x => x.azione), ['verificata', 'modificata']);
  assert.deepEqual(s.storico[1].dopo, { telefono: '085 000000', canale_ticket: 'email assistenza' });
  assert.ok(s.row.verificato_da_nome);

  const q = (await A('PATCH', '/api/it/scheda/Q01', { risposta: 'Rivenditore X' })).body;
  assert.ok(q.risposta_il); // la data della risposta si scrive da sola
});

test('collegamenti: tipo lettura/scrittura/entrambe, dipendenze a cascata, mappa con posizioni', async () => {
  assert.equal((await A('POST', '/api/it/kb/collegamenti', { da_codice: 'APP03', a_codice: 'APP07', tipo: 'boh' })).status, 400);
  assert.equal((await A('POST', '/api/it/kb/collegamenti', { da_codice: 'APP03', a_codice: 'APP99', tipo: 'lettura' })).status, 400);
  const l = (await A('POST', '/api/it/kb/collegamenti', { da_codice: 'APP03', a_codice: 'INF04', tipo: 'scrittura', etichetta: 'progetti', voce_vault: 'Autodesk / file server' })).body;
  assert.equal(l.codice, 'LNK09');
  const d = (await A('GET', '/api/it/dipendenze/APP07')).body;
  assert.ok(['APP06', 'APP02', 'APP01', 'APP08', 'APP09', 'APP10'].every(c => d.collegamenti.some(x => x.da === c || x.a === c)));
  assert.ok(d.a_cascata.length >= 6);
  assert.equal((await A('GET', '/api/it/dipendenze/INF04')).body.a_cascata.find(x => x.codice === 'APP03').passi, 1);
  assert.equal((await A('DELETE', '/api/it/scheda/INF04')).status, 409); // prima si tolgono i collegamenti

  await A('PUT', '/api/it/mappa/posizioni', { posizioni: [{ codice: 'APP07', x: 400.4, y: 200 }, { codice: 'drop table', x: 1, y: 1 }] });
  const m = (await A('GET', '/api/it/mappa')).body;
  assert.deepEqual(m.nodes.find(n => n.codice === 'APP07').pos, { x: 400, y: 200 });
  assert.equal(m.nodes.find(n => n.codice === 'INF02').livello, 'infrastruttura');
  assert.ok(m.links.some(x => x.codice === 'LNK07' && x.tipo === 'entrambe'));
});

test('registro delle AI: chiunque registra, il team IT approva, chi l\'ha chiesta lo sa', async () => {
  assert.equal((await B('POST', '/api/it/ai', { prodotto: 'Lettore fatture' })).status, 400); // serve a cosa serve
  const r = await B('POST', '/api/it/ai', { prodotto: 'Lettore fatture', ai_scopo: 'Legge le fatture passive', fornitore: 'Anthropic',
    ai_database: 'BOSS · fatture passive', ai_dati_personali: 'Di fornitori', ai_dove_gira: 'UE', ai_registro: 'registrata',
    collegamenti: [{ con: 'APP06', tipo: 'lettura', etichetta: 'fatture' }] });
  assert.equal(r.status, 201);
  assert.equal(r.body.ai_registro, 'in_attesa'); // chi non è del team IT non si auto-approva
  assert.deepEqual([r.body.collegamenti[0].da_codice, r.body.collegamenti[0].a_codice], ['APP06', r.body.codice]);
  const notif = await db.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE kind = 'it' AND body LIKE '%Lettore fatture%'`);
  assert.ok(notif.rows[0].n >= 1); // al team IT
  assert.equal((await B('POST', `/api/it/scheda/${r.body.codice}/ai`, { esito: 'approva' })).status, 403);
  assert.equal((await A('POST', `/api/it/scheda/${r.body.codice}/ai`, { esito: 'approva' })).body.ai_registro, 'registrata');
  const back = await db.query(`SELECT COUNT(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = 'marco@almacis.it' AND n.kind = 'it'`);
  assert.equal(back.rows[0].n, 1);
});

test('import del censimento Excel: fogli giusti, intestazione delle credenziali alla riga 2, idempotente, niente password', async () => {
  const file = path.join(os.tmpdir(), `it-censimento-${process.pid}.xlsx`);
  fs.writeFileSync(file, writeXlsx({
    Leggimi: [['Questo file è il censimento']],
    'Referenti interni': [['ID', 'Area', 'Referente', 'Backup', 'Telefono interno'], ['INT05', 'Telefonia', 'Tiziana Crisante', 'Ester D\'Andrea', '201'], ['', 'riga vuota', '', '', '']],
    'Applicativi e licenze': [['Codice', 'Prodotto', 'Licenze acquistate', 'Scadenza', 'Rinnovo automatico'], ['APP02', 'Microsoft 365', 18, '05/12/2026', 'Sì'], ['APP20', 'Vittoria', 'a richiesta', 46400, 'no']],
    Credenziali: [['Nota: qui solo dove stanno le credenziali, mai le password'], ['Codice', 'Sistema', 'Voce nel vault', 'Password'], ['CRD10', 'Router', 'IT / Router', 'segreta123']],
    Scadenze: [['Codice', 'Data'], ['APP02', '05/12/2026']],
  }));
  const first = await importFile(db, file);
  assert.deepEqual(first['Referenti interni'], { create: 1, aggiornate: 0, saltate: 1 });
  assert.deepEqual(first['Applicativi e licenze'], { create: 1, aggiornate: 0, saltate: 0 }); // APP02 era già uguale
  assert.deepEqual(first.Credenziali, { create: 1, aggiornate: 0, saltate: 0 });
  assert.equal(first.Scadenze, undefined);
  const again = await importFile(db, file);
  assert.deepEqual(again['Applicativi e licenze'], { create: 0, aggiornate: 0, saltate: 0 });
  assert.deepEqual(again.Credenziali, { create: 0, aggiornate: 0, saltate: 0 });

  const crd = (await db.query(`SELECT * FROM it_credenziali WHERE codice = 'CRD10'`)).rows[0];
  assert.equal(crd.voce_vault, 'IT / Router');
  assert.ok(!JSON.stringify(crd).includes('segreta123'));
  const app20 = (await db.query(`SELECT * FROM it_applicativi_licenze WHERE codice = 'APP20'`)).rows[0];
  assert.equal(app20.licenze_acquistate, null); // «a richiesta» non è un numero: resta nelle note
  assert.match(app20.note, /licenze acquistate: a richiesta/);
  assert.equal(String(app20.scadenza).slice(0, 10), '2027-01-13'); // data seriale di Excel
  assert.equal(app20.rinnovo_automatico, false);
  assert.match((await db.query(`SELECT note FROM it_referenti_interni WHERE codice = 'INT05'`)).rows[0].note, /telefono interno: 201/);
  fs.unlinkSync(file);
});

test('avvisi delle scadenze al team IT a 60 e 30 giorni, una volta sola', async () => {
  const sched = app.locals.itScadenze;
  const count = async () => (await db.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE kind = 'it' AND body LIKE '%scade il%'`)).rows[0].n;
  const ten = new Date('2026-12-02T10:00:00+01:00');
  assert.equal(await sched.tick({ now: new Date('2026-12-02T03:00:00+01:00') }), 0); // di notte no
  const sent = await sched.tick({ now: ten });
  assert.ok(sent >= 2);
  const n = await count();
  assert.equal(await sched.tick({ now: ten }), 0);
  assert.equal(await count(), n);
});

test('dispositivi: computer da Atera legati alla persona, accessori a mano', async () => {
  const r = (await A('POST', '/api/it/dispositivi/atera')).body;
  assert.deepEqual([r.letti, r.nuovi, r.legati], [2, 2, 1]);
  assert.deepEqual((await A('POST', '/api/it/dispositivi/atera')).body.aggiornati, 2); // la seconda volta aggiorna
  const acc = (await A('POST', '/api/it/dispositivi', { nome: 'Monitor 27"', tipo: 'accessorio', persona_email: 'ester.dandrea@almacis.it', consegnato_il: '2026-11-01' })).body;
  const list = (await A('GET', '/api/it/dispositivi')).body.dispositivi;
  const ester = list.filter(d => d.persona_email === 'ester.dandrea@almacis.it');
  assert.deepEqual(ester.map(d => d.nome).sort(), ['Monitor 27"', 'PC-ESTER']);
  assert.equal(list.find(d => d.nome === 'W2K22FILE').persona_email, '');
  const pc = list.find(d => d.nome === 'PC-ESTER');
  assert.equal((await A('PATCH', `/api/it/dispositivi/${pc.id}`, { nome: 'rinominato', note: 'scrivania 3' })).body.nome, 'PC-ESTER'); // il nome lo scrive Atera
  assert.equal((await A('DELETE', `/api/it/dispositivi/${pc.id}`)).status, 404);
  assert.equal((await A('DELETE', `/api/it/dispositivi/${acc.id}`)).status, 200);
});

test('strumenti di Alma per l\'IT: solo gruppo IT, citano codice e stato, niente password, domanda aperta con conferma', async () => {
  const TOOLS = require('../lib/assistente-strumenti');
  const ACTIONS = require('../lib/assistente-azioni');
  const deps = app.locals.itDeps;
  const tool = n => TOOLS.find(t => t.name === n);
  const getA = async p => { const r = await A('GET', p); if (r.status >= 400) throw new Error(r.body.error || r.status); return r.body; };
  const reqTeam = { user: { email: 'ester.dandrea@almacis.it' } }, reqOther = { user: { email: 'marco@almacis.it' } };
  for (const n of ['it_cerca', 'it_scheda', 'it_referente', 'it_scadenze', 'it_dipendenze', 'it_procedura']) {
    assert.equal(await tool(n).allowed(reqTeam, deps), true, n);
    assert.equal(await tool(n).allowed(reqOther, deps), false, n);
  }
  assert.equal(await ACTIONS.find(a => a.name === 'it_crea_domanda').allowed(reqOther, deps), false);

  // 1. Chi chiamo se la Cantina non raggiunge i server Almacis?
  const ref = await tool('it_referente').run({ tema: 'Cantina' }, getA, {});
  assert.ok(ref.fornitori.some(f => f.fornitore === 'Micso/Wifiber' && f.codice === 'FOR01' && f.stato));
  // 2. Cosa scade nei prossimi 30 giorni?
  const sc = await tool('it_scadenze').run({ giorni: 30 }, getA, {});
  assert.ok(sc.scadenze.some(s => s.codice === 'APP02'));
  // 3. Licenze: la scheda porta il censimento collegato (qui vuoto: nessun software nel censimento di test)
  const m365 = await tool('it_scheda').run({ codice: 'app02' }, getA, {});
  assert.equal(m365.codice, 'APP02');
  assert.equal(m365.campi.licenze_acquistate, 18);
  // 4. La password del Fortinet: solo dove sta, mai il segreto
  const crd = await tool('it_scheda').run({ codice: 'CRD01' }, getA, {});
  assert.ok(Object.keys(crd.campi).every(k => !require('../lib/it-kb').SEGRETI.test(k)));
  assert.equal(crd.stato, 'Da completare');
  // dipendenze e procedura
  assert.ok((await tool('it_dipendenze').run({ codice: 'APP07' }, getA, {})).a_cascata.length >= 6);
  assert.equal((await tool('it_procedura').run({ testo: 'registrare nuova AI' }, getA, {})).procedure[0].codice, 'PRC01');
  // 5. Chi è il rivenditore Microsoft? → dato mancante, domanda aperta da confermare (Q01 esiste: lo dice)
  const act = ACTIONS.find(a => a.name === 'it_crea_domanda');
  const pv = await act.preview({ domanda: 'Chi è il rivenditore Microsoft?', area: 'Fornitori e contratti', scheda: 'APP02' }, getA);
  assert.equal(pv.data.assegnatario, 'Ester D\'Andrea');
  assert.ok(pv.warnings[0].includes('Q01'));
  const call = async (method, p, body) => (await A(method, p, body)).body;
  const done = await act.execute(pv.data, call);
  assert.match(done.message, /Q1\d/);
  await act.undo(done.undo, call);
});

test('cruscotto di un\'AI: consumi di Alma dai dati registrati, modello solo per gli amministratori, avvisi a 80% e 100%', async () => {
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
  const { rows: [u] } = await db.query(`SELECT id FROM users WHERE email = 'marco@almacis.it'`);
  await db.query(`INSERT INTO assistant_usage (user_id, model, cost_usd, day) VALUES ($1, 'gpt-4.1', 1.0, $2), ($1, 'gpt-4.1-mini', 0.5, $2)`, [u.id, day]);
  const r = await A('GET', '/api/it/ai/APP09/cruscotto');
  assert.equal(r.status, 200);
  const d = r.body.cruscotto;
  assert.equal(d.fonte, 'alma');
  assert.equal(d.mese.costo_eur, 1.38); // 1,5 $ × 0,92
  assert.equal(d.giorni.length, 30);
  assert.equal(d.giorni[29].totale, 1.38);
  assert.deepEqual(d.per_modello.map(m => m.modello), ['gpt-4.1', 'gpt-4.1-mini']);
  assert.equal(d.per_persona[0].costo_eur, 1.38);
  assert.equal(d.modello.scelto, 'auto');
  assert.ok(d.controlli.some(c => c.stato === 'no' && /Responsabile/.test(c.testo)));
  assert.equal((await B('GET', '/api/it/ai/APP09/cruscotto')).status, 403);
  assert.equal((await A('GET', '/api/it/ai/APP02/cruscotto')).status, 404); // non è un'AI

  const claude = (await A('GET', '/api/it/ai/APP01/cruscotto')).body.cruscotto;
  assert.equal(claude.fonte, 'anthropic');
  assert.equal(claude.consumi.collegati, false);
  assert.equal(claude.modello.can_edit, false);

  // modello: solo dove Alma Space lo governa, solo amministratori, nello storico
  assert.equal((await C('PUT', '/api/it/ai/APP09/modello', { modello: 'haiku' })).status, 403);
  assert.equal((await A('PUT', '/api/it/ai/APP01/modello', { modello: 'haiku' })).status, 400);
  assert.equal((await A('PUT', '/api/it/ai/APP09/modello', { modello: 'boh' })).status, 400);
  assert.equal((await A('PUT', '/api/it/ai/APP09/modello', { modello: 'haiku' })).body.modello, 'haiku');
  assert.equal((await db.query(`SELECT value FROM settings WHERE key = 'alma.settings'`)).rows[0].value.model_mode, 'haiku');
  assert.ok((await A('GET', '/api/it/scheda/APP09')).body.storico.some(s => s.dopo?.modello));

  // tetto: a 1,38 € su un tetto di 1,5 € → 92% → un avviso «80», una volta sola
  await db.query(`UPDATE settings SET value = jsonb_set(value::jsonb, '{monthly_eur}', '1.5')::json WHERE key = 'alma.settings'`).catch(async () =>
    db.query(`UPDATE settings SET value = jsonb_set(value, '{monthly_eur}', '1.5') WHERE key = 'alma.settings'`));
  const { capAlerts } = require('../lib/it-ai-cruscotto');
  const notifier = { calls: [], notify: async x => { notifier.calls.push(x); } };
  assert.equal(await capAlerts(db, notifier), 1);
  assert.match(notifier.calls[0].body, /92% del tetto/);
  assert.equal(await capAlerts(db, notifier), 0);
});
