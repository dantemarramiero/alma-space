// Persone e organigramma da BOSS (ALM2-124): dall'export di BOSS a org_people (incarico principale, area, responsabile
// che salta i vacanti), anteprima di chi cambia ruolo, primo passaggio solo confermato, Direzione dal livello, chi non è
// in BOSS diventa ospite, BOSS che non risponde o manda un elenco sospetto (si tiene l'ultima lettura), viste per tutti.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const OB = require('../lib/org-boss');

let server, base, db, gov, boss, bossData, bossStatus = 200;
const cookies = {};
async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${encodeURIComponent(email)}`, { redirect: 'manual' });
  cookies[email] = res.headers.get('set-cookie')?.split(';')[0];
}
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { cookie: cookies[who] || '', 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}
const ADMIN = 'dante@almacis.it';
const OP = 'elisa@almacis.it';

const DATA = () => ({
  personale: [
    { id: 'p1', nome: 'Giulia', cognome: 'Ferri', email: 'giulia@almacis.it', attivo: true, bossUrl: 'https://boss.test/p1' },
    { id: 'p2', nome: 'Marco', cognome: 'Rinaldi', email: 'marco@almacis.it', attivo: true },
    { id: 'p3', nome: 'Luca', cognome: 'Moretti', email: 'Luca@Almacis.it', attivo: true },
    { id: 'p4', nome: 'Elisa', cognome: 'Bruno', email: 'elisa@almacis.it', attivo: true, qualifica: 'Tecnico' },
    { id: 'p5', nome: 'Sara', cognome: 'Conti', email: 'sara@almacis.it', attivo: true },
    { id: 'p6', nome: 'Ex', cognome: 'Collega', email: 'ex@almacis.it', attivo: false },
    { id: 'p7', nome: 'Senza', cognome: 'Email', email: null, attivo: true },
  ],
  businessUnits: [{ id: 'b1', nome: 'Impianti', tipo: 'operativa', ordine: 10, attiva: true }, { id: 'b2', nome: 'Amministrazione', tipo: 'funzionale', ordine: 20, attiva: true }],
  livelli: [{ id: 'l1', nome: 'Vertice', ordine: 1, approva: true }, { id: 'l2', nome: 'Direzione', ordine: 2, approva: true }, { id: 'l3', nome: 'Responsabili', ordine: 3, approva: true }, { id: 'l4', nome: 'Project manager', ordine: 4, approva: true }],
  incarichi: [
    { id: 'i1', nome: 'Amministratore Delegato', livelloOrganigrammaId: 'l1', ricopertoDaPersonaleId: 'p1', attivo: true, bossUrl: 'https://boss.test/aree' },
    { id: 'i2', nome: 'Direttore Generale', livelloOrganigrammaId: 'l2', riportaAIncaricoId: 'i1', ricopertoDaPersonaleId: 'p2', attivo: true },
    { id: 'i3', nome: 'Responsabile BU Impianti', businessUnitId: 'b1', livelloOrganigrammaId: 'l3', riportaAIncaricoId: 'i2', ricopertoDaPersonaleId: 'p3', attivo: true },
    { id: 'i4', nome: 'Project Manager Impianti', businessUnitId: 'b1', livelloOrganigrammaId: 'l4', riportaAIncaricoId: 'i3', ricopertoDaPersonaleId: null, attivo: true },
    { id: 'i5', nome: 'Tecnico Impianti', businessUnitId: 'b1', livelloOrganigrammaId: 'l4', riportaAIncaricoId: 'i4', ricopertoDaPersonaleId: 'p4', attivo: true },
    { id: 'i6', nome: 'Responsabile Paghe', businessUnitId: 'b2', livelloOrganigrammaId: 'l3', riportaAIncaricoId: 'i2', ricopertoDaPersonaleId: 'p5', attivo: true },
    { id: 'i7', nome: 'Vecchio incarico', attivo: false, ricopertoDaPersonaleId: 'p5' },
  ],
});

before(async () => {
  bossData = DATA();
  boss = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer segreto') { res.writeHead(401); return res.end(); }
    res.writeHead(bossStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(bossData));
  }).listen(0);
  await new Promise(r => boss.once('listening', r));
  db = await createDb({});
  const made = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db });
  gov = made.gov;
  server = made.app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  // com'è oggi: organigramma da Microsoft, con un esterno che in BOSS non c'è e un «Direttore» per qualifica
  await db.query(`INSERT INTO org_people (oid, name, email, job_title, department, manager_oid) VALUES
    ('m1', 'Giulia Ferri', 'giulia@almacis.it', 'CEO', 'Direzione', NULL),
    ('m2', 'Marco Rinaldi', 'marco@almacis.it', 'Direttore generale', 'Direzione', 'm1'),
    ('m3', 'Luca Moretti', 'luca@almacis.it', 'Responsabile', 'Impianti', 'm2'),
    ('m4', 'Elisa Bruno', 'elisa@almacis.it', 'Tecnico', 'Impianti', 'm3'),
    ('m9', 'Consulente Esterno', 'consulente@almacis.it', 'Direttore tecnico', 'Consulenza', NULL)`);
  await db.query(`INSERT INTO org_sync (id, synced_at, people, with_manager) VALUES (1, now() - interval '1 day', 5, 3)`);
  await gov.reload();
  for (const e of [ADMIN, OP]) await login(e);
});
after(async () => {
  delete process.env.BOSS_PERSONALE_URL; delete process.env.BOSS_ORG_TOKEN;
  server?.close(); boss?.close(); await db?.close();
});
const connect = () => { process.env.BOSS_PERSONALE_URL = `http://127.0.0.1:${boss.address().port}/export`; process.env.BOSS_ORG_TOKEN = 'segreto'; };

test('puro: incarico principale, area, responsabile che salta i vacanti; inattivi e senza email fuori', () => {
  const rows = OB.peopleFromBoss(DATA());
  assert.deepEqual(rows.map(r => r.email).sort(), ['elisa@almacis.it', 'giulia@almacis.it', 'luca@almacis.it', 'marco@almacis.it', 'sara@almacis.it']);
  const by = Object.fromEntries(rows.map(r => [r.email, r]));
  assert.equal(by['giulia@almacis.it'].manager_email, null);
  assert.equal(by['giulia@almacis.it'].livello_ordine, 1);
  assert.equal(by['luca@almacis.it'].department, 'Impianti');
  assert.equal(by['luca@almacis.it'].manager_email, 'marco@almacis.it');
  assert.equal(by['elisa@almacis.it'].manager_email, 'luca@almacis.it', 'il Project Manager vacante si salta');
  assert.equal(by['elisa@almacis.it'].job_title, 'Tecnico Impianti');
  assert.equal(by['sara@almacis.it'].job_title, 'Responsabile Paghe', 'l\'incarico disattivato non conta');
  assert.equal(OB.suspicious(4, 10), true);
  assert.equal(OB.suspicious(6, 10), false);
  assert.equal(OB.suspicious(1, 5), false);
});

test('BOSS non collegato: niente cambia, lo stato lo dice', async () => {
  const s = await api(ADMIN, 'GET', '/api/impostazioni/organigramma/boss');
  assert.equal(s.status, 200);
  assert.equal(s.body.configured, false);
  assert.equal(s.body.sync.source, 'microsoft');
  assert.equal((await api(ADMIN, 'POST', '/api/impostazioni/organigramma/boss/anteprima')).status, 409);
  assert.equal((await api(OP, 'GET', '/api/impostazioni/organigramma/boss')).status, 403);
});

test('anteprima: chi cambia ruolo, chi esce, nessuna scrittura; il primo passaggio non parte da solo', async () => {
  connect();
  assert.equal(gov.roleOf('consulente@almacis.it').key, 'direzione', 'oggi «Direttore» nella qualifica di Microsoft');
  const a = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/boss/anteprima');
  assert.equal(a.status, 200);
  assert.equal(a.body.persone, 5);
  assert.equal(a.body.prima, 5);
  assert.deepEqual(a.body.escono.map(x => x.email), ['consulente@almacis.it']);
  assert.deepEqual(a.body.entrano.map(x => x.email), ['sara@almacis.it']);
  const c = Object.fromEntries(a.body.cambiano.map(x => [x.email, x]));
  assert.equal(c['consulente@almacis.it'].dopo, 'Ospite');
  assert.equal(c['giulia@almacis.it'].dopo, 'Direzione', 'Vertice → Direzione dal livello');
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM org_people WHERE oid LIKE 'boss:%'")).rows[0].n, 0, 'l\'anteprima non scrive');
  // «Aggiorna» prima della conferma resta su Microsoft (nessun token: errore di Microsoft, non di BOSS)
  const r = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync');
  assert.notEqual(r.body?.source, 'boss');
  assert.equal((await db.query('SELECT source FROM org_sync WHERE id = 1')).rows[0].source, 'microsoft');
});

test('conferma: org_people da BOSS, id Microsoft tenuti, ruoli dal livello, Alma HR e incarichi aggiornati', async () => {
  const r = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/boss/applica');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.people, 5);
  assert.equal(r.body.first, true);
  const rows = (await db.query('SELECT oid, email, job_title, department, manager_oid, livello_ordine, boss_url FROM org_people ORDER BY email')).rows;
  const by = Object.fromEntries(rows.map(x => [x.email, x]));
  assert.equal(by['luca@almacis.it'].oid, 'm3', 'l\'id dell\'account Microsoft resta (Teams)');
  assert.equal(by['sara@almacis.it'].oid, 'boss:p5', 'senza account Microsoft noto: id di BOSS');
  assert.equal(by['elisa@almacis.it'].manager_oid, 'm3');
  assert.equal(by['giulia@almacis.it'].boss_url, 'https://boss.test/p1');
  assert.ok(!by['consulente@almacis.it'], 'chi non è in BOSS esce dall\'organigramma');
  const s = (await db.query('SELECT source, people, last_error FROM org_sync WHERE id = 1')).rows[0];
  assert.deepEqual([s.source, s.people, s.last_error], ['boss', 5, null]);
  const dir = (await db.query("SELECT rule, rule_value FROM roles WHERE key = 'direzione'")).rows[0];
  assert.deepEqual([dir.rule, dir.rule_value], ['level', '2']);
  assert.equal(gov.roleOf('giulia@almacis.it').key, 'direzione');
  assert.equal(gov.roleOf('marco@almacis.it').key, 'direzione');
  assert.equal(gov.roleOf('luca@almacis.it').key, 'responsabile');
  assert.equal(gov.roleOf('sara@almacis.it').key, 'amministrazione');
  assert.equal(gov.roleOf('consulente@almacis.it').key, 'ospite');
  assert.equal(gov.roleOf('elisa@almacis.it').key, 'collaboratore');
  const inc = (await db.query('SELECT nome, ricoperto_da, boss_url FROM org_incarichi WHERE attivo AND boss_id IS NOT NULL ORDER BY nome')).rows;
  assert.equal(inc.length, 6);
  assert.equal(inc.find(i => i.nome === 'Project Manager Impianti').ricoperto_da, null);
  // l'organigramma non crea più persone in Alma HR (contratto, CCNL e date non arrivano da questo export): le persone di HR vengono solo dalla lettura HR
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM hr_people WHERE source = \'boss\'')).rows[0].n, 0);
  // il codice qualifica di BOSS resta nella sua colonna (in job_title, per chi ha un incarico, c'è il nome dell'incarico)
  const q = Object.fromEntries((await db.query("SELECT lower(email) AS email, qualifica, job_title FROM org_people WHERE email IS NOT NULL")).rows.map(r => [r.email, r]));
  assert.equal(q['elisa@almacis.it'].qualifica, 'Tecnico');
  assert.equal(q['giulia@almacis.it'].qualifica, null);
  assert.equal(q['giulia@almacis.it'].job_title, 'Amministratore Delegato');
});

test('dopo il passaggio: aggiorna da BOSS; elenco sospetto e BOSS giù non toccano l\'ultima lettura', async () => {
  bossData.personale.push({ id: 'p8', nome: 'Nuova', cognome: 'Collega', email: 'nuova@almacis.it', attivo: true });
  for (let n = 0; n < 6; n++) bossData.personale.push({ id: `x${n}`, nome: 'Operaio', cognome: String(n), email: `operaio${n}@almacis.it`, attivo: true });
  const ok = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.source, 'boss');
  assert.equal(ok.body.new_people, 7);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM org_people')).rows[0].n, 12);

  const saved = bossData;
  bossData = { ...DATA(), personale: DATA().personale.slice(0, 2) };
  const sus = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync');
  assert.equal(sus.status, 502);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM org_people')).rows[0].n, 12, 'si tiene l\'ultima lettura');
  assert.match((await db.query('SELECT last_error FROM org_sync WHERE id = 1')).rows[0].last_error, /2 persone invece di 12/);

  bossData = saved;
  bossStatus = 500;
  assert.equal((await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync')).status, 502);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM org_people')).rows[0].n, 12);
  const st = await api(ADMIN, 'GET', '/api/impostazioni/organigramma/boss');
  assert.match(st.body.sync.last_error, /500/);
  bossStatus = 200;
  assert.equal((await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync')).status, 200);
  assert.equal((await api(ADMIN, 'GET', '/api/impostazioni/organigramma/boss')).body.sync.last_error, null);
});

test('viste per tutti: modello in sola lettura con foto e link a BOSS; «da sistemare» solo ad amministratori e HR', async () => {
  const m = await api(OP, 'GET', '/api/org/modello');
  assert.equal(m.status, 200);
  assert.equal(m.body.readonly, true);
  assert.equal(m.body.fonte.source, 'boss');
  assert.equal(m.body.puoSistemare, false);
  assert.deepEqual(m.body.daSistemare, []);
  assert.equal(m.body.incarichi.find(i => i.nome === 'Amministratore Delegato').bossUrl, 'https://boss.test/aree');
  const g = m.body.persone.find(p => p.email === 'giulia@almacis.it');
  assert.equal(g.bossUrl, 'https://boss.test/p1');
  assert.equal(g.oid, 'm1');
  assert.equal(m.body.persone.find(p => p.email === 'sara@almacis.it').oid, null, 'nessun id finto di BOSS verso Teams');
  const a = await api(ADMIN, 'GET', '/api/org/modello');
  assert.equal(a.body.puoSistemare, true);
  assert.ok(a.body.daSistemare.some(d => d.motivo === 'senza_account' && d.email === 'sara@almacis.it'), 'in BOSS ma senza account Microsoft');
  assert.equal(m.body.persone.find(p => p.email === 'luca@almacis.it').ruolo, 'Responsabile di BU');
  // la foto: quella del profilo letta di notte, se la persona non ne ha una in Alma
  const { rows: [img] } = await db.query("INSERT INTO media (mime, data) VALUES ('image/png', '\\x89504e470d0a1a0a') RETURNING id");
  await db.query("UPDATE org_people SET photo_id = $1 WHERE email = 'luca@almacis.it'", [img.id]);
  const m2 = await api(OP, 'GET', '/api/org/modello');
  assert.equal(m2.body.persone.find(p => p.email === 'luca@almacis.it').foto, img.id);
  const list = await api(OP, 'GET', '/api/org');
  assert.equal(list.body.people.find(p => p.email === 'luca@almacis.it').photo_id, img.id);
});

test('regola «Livello in BOSS» si crea e si valida da Impostazioni', async () => {
  const bad = await api(ADMIN, 'POST', '/api/impostazioni/ruoli', { label: 'Responsabili', rule: 'level', rule_value: 'tre', position: 15 });
  assert.equal(bad.status, 400);
  const ok = await api(ADMIN, 'POST', '/api/impostazioni/ruoli', { label: 'Responsabili BOSS', rule: 'level', rule_value: '3', position: 15 });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  await gov.reload();
  assert.equal(gov.roleOf('luca@almacis.it').key, ok.body.key, 'livello 3 ≤ 3, prima di «Responsabile di BU»');
  assert.equal(gov.roleOf('elisa@almacis.it').key, 'collaboratore', 'livello 4');
});

test('puro: operai senza incarico, conteggi per Business Unit e nessun responsabile inventato', () => {
  const data = {
    businessUnits: [{ id: 1, nome: 'Reti BP/MP', tipo: 'operativa', attiva: true }, { id: 2, nome: 'Fibra', tipo: 'operativa', attiva: true }, { id: 3, nome: 'Vecchia', tipo: 'operativa', attiva: false }],
    livelli: [{ id: 1, nome: 'Direzione', ordine: 1 }],
    incarichi: [{ id: 10, nome: 'Responsabile Reti', businessUnitId: 1, livelloOrganigrammaId: 1, ricopertoDaPersonaleId: 1, attivo: true }],
    personale: [
      { id: 1, nome: 'A', cognome: 'Capo', email: 'a@almacis.it', businessUnit: 'Reti BP/MP', attivo: true },
      { id: 2, nome: 'B', cognome: 'Op', email: 'b@almacis.it', businessUnit: 'Reti BP/MP', qualifica: 'Worker', attivo: true },
      { id: 3, nome: 'C', cognome: 'Op', email: 'c@almacis.it', businessUnit: 'Fibra', qualifica: 'Worker', attivo: true },
      { id: 4, nome: 'D', cognome: 'Op', email: 'd@almacis.it', businessUnit: null, qualifica: 'Worker', attivo: true },
      { id: 5, nome: 'E', cognome: 'Op', email: 'e@almacis.it', businessUnit: 'Vecchia', qualifica: 'Worker', attivo: true },
      { id: 6, nome: 'F', cognome: 'Op', email: null, businessUnit: 'Fibra', qualifica: 'Worker', attivo: true },
    ],
  };
  const rows = OB.peopleFromBoss(data);
  assert.equal(rows.length, 5, 'senza email non compare');
  const by = Object.fromEntries(rows.map(r => [r.email, r]));
  assert.equal(by['b@almacis.it'].manager_email, null);
  assert.equal(by['b@almacis.it'].department, 'Reti BP/MP');
  assert.equal(by['b@almacis.it'].con_incarico, false);
  assert.equal(by['a@almacis.it'].con_incarico, true);
  assert.deepEqual(OB.riepilogoBu(rows, data.businessUnits), { perBu: { 'Reti BP/MP': 1, Fibra: 1 }, senzaBu: 1, buNonRiconosciuta: 1, sottoBu: 2, conPiuBu: 0, conIncarico: 1 });
});

test('puro: BOSS manda tutte le BU unite da «, »: la principale è la prima, nessuna parte riconosciuta = non riconosciuta', () => {
  const businessUnits = ['Facility Management', 'ISA', 'Impianti', 'Reti AP', 'Reti BP/MP'].map((nome, i) => ({ id: i + 1, nome, tipo: 'operativa', attiva: true }));
  const bu = ['Facility Management, Impianti', 'Facility Management, Impianti', 'ISA, Impianti', 'Reti AP, Reti BP/MP', 'Impianti', 'facility  management ,IMPIANTI', 'Altro, Impianti', 'Sconosciuta, Altra', null];
  const rows = bu.map((x, i) => ({ email: `p${i}@example.test`, department: x, con_incarico: false, manager_email: null }));
  const r = OB.riepilogoBu(rows, businessUnits);
  assert.deepEqual(r.perBu, { 'Facility Management': 3, ISA: 1, 'Reti AP': 1, Impianti: 2 });
  assert.equal(r.buNonRiconosciuta, 1, 'solo quando nessuna parte combacia');
  assert.equal(r.senzaBu, 1);
  assert.equal(r.sottoBu, 7);
  assert.equal(r.conPiuBu, 5, 'con almeno due BU riconosciute; «Altro, Impianti» ne ha una sola');
});

// L'export dell'organigramma non ha contratto, CCNL, date, sesso né RAL, e chi non ha l'email aziendale non c'è:
// la lettura dell'organigramma non deve riscrivere né disattivare le persone di Alma HR.
test('la lettura dell\'organigramma non tocca i dati di Alma HR (contratto, CCNL, date, attivo)', async () => {
  connect(); bossStatus = 200; // bossData resta quello del test precedente: con meno di metà delle persone la lettura verrebbe rifiutata (boss_suspicious)
  await db.query(`INSERT INTO hr_people (key, boss_id, nome, cognome, email, societa, bu, qualifica, ccnl, livello, contratto, part_time_pct, data_assunzione, scadenza, sesso, attivo, source)
    VALUES ('boss:p1', 'p1', 'Giulia', 'Ferri', 'giulia@almacis.it', 'Soc', 'Impianti', 'CEO', 'COMMERCIO', '1', 'indeterminato', 80, '2020-01-15', NULL, 'F', true, 'import'),
           ('boss:zz', 'zz', 'Senza', 'Mail', NULL, 'Soc', 'Impianti', 'Operaio', 'EDILE', '3', 'determinato', 100, '2024-03-01', '2026-12-31', 'M', true, 'import')`);
  const prima = (await db.query("SELECT key, ccnl, livello, contratto, part_time_pct::text AS pt, data_assunzione::text AS dal, scadenza::text AS al, sesso, attivo, bu, qualifica FROM hr_people ORDER BY key")).rows;
  const r = await api(ADMIN, 'POST', '/api/impostazioni/organigramma/sync');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const dopo = (await db.query("SELECT key, ccnl, livello, contratto, part_time_pct::text AS pt, data_assunzione::text AS dal, scadenza::text AS al, sesso, attivo, bu, qualifica FROM hr_people ORDER BY key")).rows;
  assert.deepEqual(dopo, prima, 'nessuna persona di HR riscritta, creata o disattivata');
  // l'organigramma invece è aggiornato (incarichi e aree da BOSS)
  assert.ok((await db.query('SELECT 1 FROM org_incarichi WHERE boss_id IS NOT NULL AND attivo')).rows.length > 0);
});

test('puro: il codice qualifica di BOSS resta com\'è anche per chi ha un incarico', () => {
  const rows = OB.peopleFromBoss({
    personale: [
      { id: 1, nome: 'A', cognome: 'Dir', email: 'a@almacis.it', businessUnit: 'Generali', qualifica: 'D', attivo: true },
      { id: 2, nome: 'B', cognome: 'Op', email: 'b@almacis.it', businessUnit: 'Impianti', qualifica: ' Oq ', attivo: true },
      { id: 3, nome: 'C', cognome: 'Senza', email: 'c@almacis.it', businessUnit: 'Impianti', attivo: true },
    ],
    businessUnits: [{ id: 'b1', nome: 'Generali', tipo: 'funzionale', attiva: true }],
    livelli: [], incarichi: [{ id: 'i1', nome: 'Direttore Generale', businessUnitId: 'b1', ricopertoDaPersonaleId: 1, attivo: true }],
  });
  const by = Object.fromEntries(rows.map(r => [r.email, r]));
  assert.equal(by['a@almacis.it'].job_title, 'Direttore Generale');
  assert.equal(by['a@almacis.it'].qualifica, 'D', 'il codice non si perde dietro il nome dell\'incarico');
  assert.equal(by['b@almacis.it'].qualifica, 'Oq', 'senza spazi attorno');
  assert.equal(by['c@almacis.it'].qualifica, null);
});
