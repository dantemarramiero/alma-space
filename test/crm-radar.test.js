// Radar commerciale: segnali con punteggio, «Mi interessa» → progetto subito (ALM2-189), Passa a un'altra BU, Scarta, export di Infordat all'ufficio gare.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, E, F, app;
const aiCalls = [];
// OpenAI finto: due notizie (una senza link, da scartare) e il costo dai token
async function fakeOpenAI(url, opts) {
  aiCalls.push(JSON.parse(opts.body));
  const items = [
    { title: 'Nuovo stabilimento con capannone da 20.000 mq a Ortona', entity: 'Ortona Logistica Srl', kind: 'investimento', amount: 9000000, region: 'Abruzzo', place: 'Ortona', url: 'https://example.com/ortona', published_on: '2026-11-12', deadline: null, summary: 'Investimento annunciato.', why: 'Capannone industriale' },
    { title: 'Senza fonte', entity: 'X', kind: 'notizia', url: '' },
    { title: 'Nuovo stabilimento con capannone da 20.000 mq a Ortona', entity: 'Ortona Logistica Srl', kind: 'investimento', url: 'https://example.com/ortona-bis' },
  ];
  return { ok: true, json: async () => ({ output_text: 'Ecco:\n```json\n' + JSON.stringify(items) + '\n```', output: [{ type: 'web_search_call' }], usage: { input_tokens: 20000, output_tokens: 2000 } }) };
}
const cookies = {};
const ADMIN = 'direzione@almacis.it';
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plus = n => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const upload = (cookie, path, text) => fetch(base + path, { method: 'POST', headers: { cookie, 'X-Alma': '1', 'Content-Type': 'text/csv' }, body: text })
  .then(async r => ({ status: r.status, body: await r.json() }));
const meId = async who => { const b = (await who('GET', '/api/me')).body; return b.id ?? b.user?.id; };

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, crmFetchEvents: async () => [], radarFetch: fakeOpenAI });
  app = out.app;
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  cookies.D = await login(ADMIN);
  cookies.E = await login('edile@almacis.it');
  D = as(cookies.D);
  E = as(cookies.E);
  F = as(await login('facility@almacis.it'));
  // edile@ è il responsabile di Edilizia; parola chiave «capannone»
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  const r = await D('PUT', '/api/crm/commerciale/profiles', { value: { edilizia: { ...s.profiles.edilizia, manager_id: await meId(E), keywords: ['capannone'] } } });
  assert.equal(r.status, 200);
  assert.equal((await E('POST', '/api/crm/subjects', { name: 'Logistica Sud', roles: ['lead'], asa: ['edilizia'] })).status, 201);
});
after(async () => { server?.close(); await db?.close(); });

test('segnalazione con punteggio, «Mi interessa» → progetto subito con un solo compito, niente piano (ALM2-189)', async () => {
  const g = await E('POST', '/api/crm/radar/signals', { title: 'Nuovo capannone logistico a San Salvo', entity: 'Logistica Sud', kind: 'investimento', amount: '5.000.000', deadline: plus(60), url: 'https://example.com/notizia' });
  assert.equal(g.status, 201);
  assert.equal(g.body.bu, 'edilizia'); // BU scelta dal profilo
  assert.ok(g.body.subject_id); // agganciato all'azienda del CRM con lo stesso nome
  const p = g.body.score_parts;
  assert.equal(g.body.score, p.fit + p.concreteness + p.timing + p.relationship + p.value);
  assert.equal(p.relationship, 8); // già nel CRM, non cliente
  assert.equal(p.concreteness, 10); // investimento = notizia
  assert.ok(g.body.score >= 50);
  assert.ok((await E('GET', '/api/crm/radar/signals')).body.signals.some(x => x.id === g.body.id));
  assert.equal((await F('POST', `/api/crm/radar/signals/${g.body.id}/interessa`, {})).status, 403); // decide il responsabile della BU
  const i = await E('POST', `/api/crm/radar/signals/${g.body.id}/interessa`, {});
  assert.equal(i.status, 200, JSON.stringify(i.body));
  assert.equal(i.body.subject_id, g.body.subject_id);
  assert.equal(i.body.plan, undefined); // niente piano automatico
  const pid = i.body.project_id;
  assert.ok(pid);
  assert.equal((await E('POST', `/api/crm/radar/signals/${g.body.id}/scarta`, { reason: 'Altro' })).status, 409); // già deciso
  assert.equal((await E('POST', `/api/crm/radar/signals/${g.body.id}/interessa`, {})).status, 409);
  const { rows: plans } = await db.query('SELECT id FROM crm_plans WHERE signal_id = $1', [g.body.id]).catch(() => db.query('SELECT 1 WHERE false'));
  assert.equal(plans.length, 0);
  const { rows: tks } = await db.query('SELECT id, title, description, due_date FROM tickets WHERE project_id = $1', [pid]);
  assert.equal(tks.length, 1); // solo il primo passo
  const pr = (await E('GET', `/api/crm/progetti/${pid}`)).body;
  assert.equal(pr.crm_kind || pr.kind, 'gara');
  assert.equal(Number(pr.goal?.probability ?? pr.crm_goal?.probability ?? 0), 0); // probabilità vuota
  assert.ok((await E('GET', `/api/crm/progetti/${pid}/cronologia`)).body.items.some(x => /Mi interessa/.test(x.body || '')));
  const sg = (await E('GET', `/api/crm/radar/signals/${g.body.id}`)).body;
  assert.equal(sg.status, 'interessa');
  assert.equal(sg.project_id, pid);
  // «Proponi il piano» solo su richiesta: Alma propone, diventano compiti quelli scelti
  const pp = (await E('GET', `/api/crm/progetti/${pid}/piano-proposto`)).body;
  assert.ok(pp.phases.length >= 2);
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/piano`, { phases: [] })).status, 400);
  const add = await E('POST', `/api/crm/progetti/${pid}/piano`, { phases: [{ title: pp.phases[1].title, tasks: pp.phases[1].tasks.slice(0, 2) }] });
  assert.equal(add.status, 201);
  assert.equal(add.body.created, 2);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tickets WHERE project_id = $1', [pid])).rows[0].n, 3);
  // piano a mano da un playbook, poi cancellato perché non serve
  const manual = await E('POST', `/api/crm/subjects/${g.body.subject_id}/plans`, { playbook_id: 'cliente' });
  assert.equal(manual.status, 201);
  assert.equal((await E('DELETE', `/api/crm/plans/${manual.body.id}`)).status, 200);
});

test('Scarta con motivo; azienda nuova → nuovo lead della BU; «Manda a un\'altra BU»; sotto soglia', async () => {
  const a = (await E('POST', '/api/crm/radar/signals', { title: 'Ampliamento capannone industriale', entity: 'Capannoni Nuovi Spa', kind: 'permesso', bu: 'edilizia' })).body;
  assert.equal((await E('POST', `/api/crm/radar/signals/${a.id}/scarta`, {})).status, 400);
  assert.equal((await E('POST', `/api/crm/radar/signals/${a.id}/scarta`, { reason: 'Importo troppo piccolo' })).status, 200);
  const b = (await E('POST', '/api/crm/radar/signals', { title: 'Nuovo capannone per la logistica', entity: 'Capannoni Nuovi Spa', kind: 'permesso', bu: 'edilizia' })).body;
  const i = await E('POST', `/api/crm/radar/signals/${b.id}/interessa`, {});
  assert.equal(i.status, 200);
  const s = (await E('GET', `/api/crm/subjects/${i.body.subject_id}`)).body;
  assert.equal(s.name, 'Capannoni Nuovi Spa');
  assert.deepEqual(s.roles, ['lead']);
  assert.deepEqual(s.asa, ['edilizia']);
  assert.equal(s.origin, 'Radar');
  assert.ok(i.body.project_id); // progetto subito (ALM2-189)
  // un segnale che non c'entra: sotto soglia, non arriva ma si vede in «Sotto soglia»; poi va a Facility
  const c = (await E('POST', '/api/crm/radar/signals', { title: 'Fornitura di cancelleria', bu: 'edilizia', kind: 'indiscrezione' })).body;
  assert.ok(c.score < 50);
  assert.ok(!(await E('GET', '/api/crm/radar/signals')).body.signals.some(x => x.id === c.id));
  assert.ok((await E('GET', '/api/crm/radar/signals?view=sotto')).body.signals.some(x => x.id === c.id));
  const moved = await E('POST', `/api/crm/radar/signals/${c.id}/bu`, { bu: 'facility' });
  assert.equal(moved.body.bu, 'facility');
  assert.equal((await E('POST', `/api/crm/radar/signals/${c.id}/scarta`, { reason: 'Altro' })).status, 403); // ora è di Facility
});

test('«Passa a un\'altra BU» (ALM2-189): stesso progetto, BU e responsabile nuovi, chi lo seguiva resta, riga in cronologia', async () => {
  const b = (await E('POST', '/api/crm/radar/signals', { title: 'Manutenzione impianti ospedale', entity: 'ASL Pescara Prova', kind: 'permesso', bu: 'edilizia' })).body;
  const pid = (await E('POST', `/api/crm/radar/signals/${b.id}/interessa`, {})).body.project_id;
  const eId = await meId(E);
  assert.equal((await F('POST', `/api/crm/progetti/${pid}/bu`, { bu: 'facility' })).status, 403); // non è suo né della sua BU
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/bu`, { bu: 'edilizia' })).status, 409);
  assert.equal((await E('POST', `/api/crm/progetti/${pid}/bu`, { bu: 'boh' })).status, 400);
  const fId = await meId(F);
  const mv = await E('POST', `/api/crm/progetti/${pid}/bu`, { bu: 'facility', owner_id: fId, note: 'È manutenzione' });
  assert.equal(mv.status, 200, JSON.stringify(mv.body));
  assert.equal(mv.body.bu, 'facility');
  const { rows: [p] } = await db.query('SELECT owner_id FROM projects WHERE id = $1', [pid]);
  assert.equal(p.owner_id, fId);
  assert.ok((await db.query('SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2', [pid, eId])).rows.length); // resta in squadra
  assert.equal((await db.query('SELECT bu FROM crm_signals WHERE id = $1', [b.id])).rows[0].bu, 'facility');
  const { rows: [s] } = await db.query('SELECT asa FROM crm_subjects WHERE id = (SELECT subject_id FROM crm_signals WHERE id = $1)', [b.id]);
  assert.ok(s.asa.includes('facility') && s.asa.includes('edilizia'));
  assert.ok((await F('GET', `/api/crm/progetti/${pid}/cronologia`)).body.items.some(x => /da .* a Facility/i.test(x.title || '') && /È manutenzione/.test(x.body || '')));
  // i compiti restano
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tickets WHERE project_id = $1', [pid])).rows[0].n, 1);
});

test('una volta sola al deploy: i segnali già in «Interessa» senza progetto diventano progetti (ALM2-189)', async () => {
  const c = (await E('POST', '/api/crm/radar/signals', { title: 'Vecchio segnale interessante', entity: 'Ente Vecchio', kind: 'permesso', bu: 'edilizia' })).body;
  const eId = await meId(E);
  await db.query(`UPDATE crm_signals SET status = 'interessa', decided_by = $2, decided_at = now() WHERE id = $1`, [c.id, eId]);
  const out = await app.locals.crmLaunch.convertOld();
  assert.ok(out.converted >= 1, JSON.stringify(out));
  const { rows: [g] } = await db.query('SELECT project_id FROM crm_signals WHERE id = $1', [c.id]);
  assert.ok(g.project_id);
  assert.equal((await db.query('SELECT owner_id FROM projects WHERE id = $1', [g.project_id])).rows[0].owner_id, eId);
  assert.deepEqual(await app.locals.crmLaunch.convertOld(), { skipped: true });
});

test('export di Infordat all\'ufficio gare (CSV con ;), niente doppioni, «Porta su BOSS» o «Scarta»', async () => {
  // gare ancora aperte: quelle scadute il Radar le toglie da solo
  const due = plus(13), due2 = plus(18), it = iso => iso.split('-').reverse().join('/');
  const csv = `Export Infordat del ${it(today())}\n`
    + 'Codice;Oggetto;Stazione appaltante;Importo a base d\'asta;Scadenza;CIG;Categoria prevalente;Regione\n'
    + '1001;Restauro e miglioramento sismico della chiesa di San Pietro;Comune di Teramo;1.250.000,00;' + it(due) + ';B123456789;OG 2 classifica III;Abruzzo\n'
    + '1002;Manutenzione impianti termici edifici comunali;Comune di Chieti;180.000,00;' + it(due2) + ';C987654321;OG11;Abruzzo\n'
    + ';;;;;;;\n';
  assert.equal((await upload(cookies.E, '/api/crm/radar/infordat/anteprima', csv)).status, 403); // solo ufficio gare o direzione
  const pre = await upload(cookies.D, '/api/crm/radar/infordat/anteprima', csv);
  assert.equal(pre.status, 200);
  assert.equal(pre.body.total, 2);
  assert.equal(pre.body.sample[0].amount, 1250000);
  assert.equal(pre.body.sample[0].deadline, due);
  assert.deepEqual(pre.body.sample[0].soa, ['OG2']);
  const up = await upload(cookies.D, '/api/crm/radar/infordat', csv);
  assert.deepEqual([up.body.added, up.body.skipped], [2, 0]);
  assert.equal((await upload(cookies.D, '/api/crm/radar/infordat', csv)).body.added, 0); // stesso export: niente doppioni
  assert.equal((await upload(cookies.D, '/api/crm/radar/infordat', 'a;b;c\n1;2;3\n')).status, 400); // senza la colonna dell'oggetto
  assert.equal((await E('GET', '/api/crm/radar/signals?view=gare')).status, 403);
  const q = (await D('GET', '/api/crm/radar/signals?view=gare')).body.signals;
  assert.equal(q.length, 2);
  const chiesa = q.find(x => x.cig === 'B123456789');
  assert.equal(chiesa.bu, 'restauro');
  assert.equal(chiesa.to_gare, true);
  assert.ok(!(await E('GET', '/api/crm/radar/signals?view=sotto')).body.signals.some(x => x.to_gare)); // le gare non vanno alle BU
  assert.equal((await D('POST', `/api/crm/radar/signals/${chiesa.id}/interessa`, {})).status, 409);
  assert.equal((await D('POST', `/api/crm/radar/signals/${chiesa.id}/gare`, { action: 'boss' })).status, 200);
  const other = q.find(x => x.cig === 'C987654321');
  assert.equal((await D('POST', `/api/crm/radar/signals/${other.id}/gare`, { action: 'scarta' })).status, 400);
  assert.equal((await D('POST', `/api/crm/radar/signals/${other.id}/gare`, { action: 'scarta', reason: 'Fuori dai nostri lavori' })).status, 200);
  assert.equal((await D('GET', '/api/crm/radar/signals?view=gare')).body.signals.length, 0);
  // chi è dell'ufficio gare lo decide la direzione nelle impostazioni
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  assert.equal((await D('PUT', '/api/crm/commerciale/radar', { value: { ...s.radar, gare_users: [await meId(F)] } })).status, 200);
  assert.equal((await F('GET', '/api/crm/radar/signals?view=gare')).status, 200);
  assert.equal((await F('GET', '/api/crm')).body.gare, true);
  assert.equal((await E('GET', '/api/crm')).body.gare, false);
});

test('giro AI (OpenAI finto): notizie → segnali della BU, spesa per BU, quota finita → avviso alla direzione, «Aumenta»', async () => {
  assert.equal((await E('POST', '/api/crm/radar/run', {})).status, 403);
  const r = await D('POST', '/api/crm/radar/run', { bu: 'edilizia' });
  assert.equal(r.status, 200);
  assert.equal(r.body.runs[0].found, 2); // la notizia senza link non passa; la stessa da un altro sito sì, ma non si aggiunge
  assert.equal(r.body.runs[0].added, 1);
  assert.ok(r.body.runs[0].cost > 0);
  assert.match(aiCalls[0].input, /Edilizia/);
  assert.match(aiCalls[0].input, /capannone/);
  assert.equal(aiCalls[0].tools[0].type, 'web_search_preview');
  const sig = (await E('GET', '/api/crm/radar/signals?all=1')).body.signals.concat((await E('GET', '/api/crm/radar/signals?view=sotto')).body.signals).find(x => x.url === 'https://example.com/ortona');
  assert.ok(sig);
  assert.equal(sig.source, 'stampa');
  assert.equal(sig.bu, 'edilizia');
  assert.equal((await D('POST', '/api/crm/radar/run', { bu: 'edilizia' })).body.runs[0].added, 0); // stessa notizia: niente doppioni
  // quota di Edilizia a 0 €: niente giro e avviso agli amministratori, una volta sola
  const s = (await D('GET', '/api/crm/commerciale')).body.settings;
  const radar = structuredClone(s.radar);
  radar.bu.edilizia = { on: true, quota_eur: 0 };
  assert.equal((await D('PUT', '/api/crm/commerciale/radar', { value: radar })).status, 200);
  const calls = aiCalls.length;
  assert.equal((await D('POST', '/api/crm/radar/run', { bu: 'edilizia' })).body.runs[0].skipped, 'budget finito');
  assert.equal(aiCalls.length, calls);
  await D('POST', '/api/crm/radar/run', { bu: 'edilizia' });
  const { rows } = await db.query("SELECT n.body, n.link FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 AND n.kind = 'crm' AND n.body LIKE '%budget del radar%'", [ADMIN]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link, '/crm/impostazioni/radar');
  const up = await D('POST', '/api/crm/radar/budget/edilizia', { eur: 10 });
  assert.equal(up.body.quota_eur, 10);
  const st = (await D('GET', '/api/crm/radar/status')).body;
  assert.equal(st.ai, true);
  assert.ok(st.runs.length >= 2);
  assert.ok(Number(st.spend.find(x => x.bu === 'edilizia').eur) > 0);
});

test('risposta dell\'AI: link presi dalle citazioni della ricerca web; testo non JSON → nessun segnale', () => {
  const { parseSignals } = require('../lib/crm-radar-ai');
  const items = JSON.stringify([{ title: 'Snam avvia il metanodotto Sulmona-Foligno', entity: 'Snam', kind: 'opera_finanziata' }, { title: 'Notizia senza fonte', entity: 'Nessuno', kind: 'notizia' }]);
  const out = parseSignals(items, [{ url: 'https://example.com/altro', title: 'Altro' }, { url: 'https://example.com/snam-sulmona', title: 'Metanodotto Sulmona-Foligno, via ai lavori' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://example.com/snam-sulmona');
  assert.deepEqual(parseSignals('Non ho trovato notizie utili.'), []);
});

test('risposta dell\'AI con le citazioni dopo il JSON: si legge solo l\'array', () => {
  const { parseSignals } = require('../lib/crm-radar-ai');
  const text = '```json\n[{"title":"Piano da 440 milioni per opere pubbliche [Marche]","entity":"Regione Marche","kind":"opera_finanziata","amount":440300000,"place":null,"url":"https://www.ansa.it/x"}]\n```\n([ansa.it](https://www.ansa.it/x))';
  const out = parseSignals(text);
  assert.equal(out.length, 1);
  assert.equal(out[0].amount, 440300000);
  assert.equal(parseSignals('[{"title":"A","url":"https://a.it"}] e poi ([a.it](https://a.it))').length, 1);
});

test('pagina Radar: tutti gli stati, filtro per stato; la direzione vede tutte le BU', async () => {
  const all = (await D('GET', '/api/crm/radar/signals?view=tutti')).body.signals;
  assert.ok(all.some(g => g.status === 'interessa') && all.some(g => g.status === 'scartato'));
  assert.ok(all.every(g => !g.to_gare));
  const scartati = (await D('GET', '/api/crm/radar/signals?view=tutti&status=scartato')).body.signals;
  assert.ok(scartati.length && scartati.every(g => g.status === 'scartato'));
  assert.ok(new Set(all.map(g => g.bu)).size >= 2); // edilizia e facility: la direzione le vede tutte
  const mine = (await E('GET', '/api/crm/radar/signals?view=tutti')).body.signals;
  assert.ok(mine.every(g => g.bu === 'edilizia'));
});

test('Radar per tutti (19/11): tutte le BU anche per chi non ne è responsabile, colonne, «chi ci conosce», filtri preferiti', async () => {
  const fin = (await E('POST', '/api/crm/radar/signals', { title: 'Polo scolastico finanziato', entity: 'Comune di Lanciano', bu: 'edilizia', kind: 'opera_finanziata', amount: 3000000, region: 'Abruzzo' })).body;
  const moved = await F('POST', `/api/crm/radar/signals/${fin.id}/fase`, { column: 'finanziata' });
  assert.deepEqual([moved.status, moved.body.stage], [200, 'finanziata']);
  assert.equal((await F('POST', `/api/crm/radar/signals/${fin.id}/fase`, { column: 'boh' })).status, 400);
  const b = (await F('GET', '/api/crm/radar/board')).body; // facility@ non è responsabile di Edilizia ma la vede
  assert.ok(b.signals.some(g => g.bu === 'edilizia') && b.signals.some(g => g.bu !== 'edilizia'));
  assert.equal(b.signals.find(g => g.id === fin.id).column, 'finanziata');
  assert.ok(b.signals.every(g => ['programmata', 'finanziata', 'approvato', 'arrivo'].includes(g.column)));
  assert.equal(b.decideDays, 7); // ALM2-161: i giorni per decidere danno il «!» sui riquadri delle BU
  // v17: quarta colonna «Gara in arrivo» = determina (e gare già bandite, o bando atteso entro 60 giorni)
  const arr = await F('POST', `/api/crm/radar/signals/${fin.id}/fase`, { column: 'arrivo' });
  assert.deepEqual([arr.body.stage, arr.body.column], ['determina', 'arrivo']);
  assert.equal((await F('POST', `/api/crm/radar/signals/${fin.id}/fase`, { column: 'approvato' })).body.column, 'approvato');
  await F('POST', `/api/crm/radar/signals/${fin.id}/fase`, { column: 'finanziata' });
  assert.ok(b.signals.every(g => g.status !== 'scartato'));
  assert.ok((await F('GET', '/api/crm/radar/board?scartate=1')).body.signals.some(g => g.status === 'scartato'));
  assert.ok(b.signals.every(g => 'warm' in g && Array.isArray(g.warm_us)));
  assert.deepEqual(b.filtri, []);
  const saved = await F('PUT', '/api/crm/radar/filtri', { filtri: [{ nome: ' Abruzzo  grandi ', filtri: { region: 'Abruzzo', min: '1000000' }, predefinito: true }, { nome: 'Tutte', filtri: {}, predefinito: true }, { nome: '' }] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.filtri.map(x => [x.nome, x.predefinito]), [['Abruzzo grandi', true], ['Tutte', false]]);
  assert.equal((await F('GET', '/api/crm/radar/board')).body.filtri[0].filtri.region, 'Abruzzo');
  assert.deepEqual((await E('GET', '/api/crm/radar/board')).body.filtri, []); // sono di ognuno
});

test('scadute tolte da sole (Dante 22/11): gara scaduta o bando atteso da più di 3 mesi → scartata «scaduta»; interessa resta', async () => {
  const past = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
  const longAgo = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  const a = (await E('POST', '/api/crm/radar/signals', { title: 'Gara scaduta di prova', entity: 'Comune di Prova', bu: 'edilizia', kind: 'notizia', deadline: past })).body;
  const b = (await E('POST', '/api/crm/radar/signals', { title: 'Bando atteso tempo fa', entity: 'Comune di Prova', bu: 'edilizia', kind: 'notizia', expected_on: longAgo, stage: 'progetto' })).body;
  const c = (await E('POST', '/api/crm/radar/signals', { title: 'Scaduta ma interessa', entity: 'Comune di Prova', bu: 'edilizia', kind: 'notizia', deadline: past })).body;
  await db.query(`UPDATE crm_signals SET status = 'interessa' WHERE id = $1`, [c.id]);
  const board = (await F('GET', '/api/crm/radar/board')).body;
  assert.ok(!board.signals.some(g => [a.id, b.id].includes(g.id)));
  const { rows } = await db.query('SELECT id, status, discard_reason FROM crm_signals WHERE id = ANY($1::int[]) ORDER BY id', [[a.id, b.id, c.id]]);
  assert.deepEqual(rows.map(r => [r.status, r.discard_reason]), [['scartato', 'scaduta'], ['scartato', 'scaduta'], ['interessa', '']]);
  assert.ok((await F('GET', '/api/crm/radar/board?scartate=1')).body.signals.some(g => g.id === a.id));
});

test('ricerca mirata sul web (Alma): risultati con «già nel radar», aggiunta a mano e «Annulla»', async () => {
  aiCalls.length = 0;
  const r = await E('GET', `/api/crm/radar/cerca-web?q=${encodeURIComponent('capannone Ortona')}`);
  assert.equal(r.status, 200);
  assert.match(aiCalls[0].input, /capannone Ortona/);
  assert.equal(r.body.found.length, 2); // quella senza link scartata
  assert.ok(r.body.cost_usd > 0);
  const nuovo = r.body.found.find(x => x.url === 'https://example.com/ortona-bis');
  assert.match(nuovo.already.title, /Ortona/); // stesso titolo di una notizia già nel radar
  const g = await E('POST', '/api/crm/radar/signals', { title: 'Gara per il magazzino di Ortona', entity: 'Ortona Logistica Srl', kind: 'gara', url: nuovo.url, cig: 'b12345', to_gare: true, place: 'Ortona' });
  assert.equal(g.status, 201);
  assert.equal(g.body.place, 'Ortona');
  assert.equal((await E('GET', `/api/crm/radar/doppione?cig=B12345`)).body.signal.id, g.body.id);
  const again = await E('GET', `/api/crm/radar/cerca-web?q=x`);
  assert.equal(again.body.found.find(x => x.url === nuovo.url).already.id, g.body.id);
  assert.equal((await F('DELETE', `/api/crm/radar/signals/${g.body.id}`)).status, 409); // solo chi l'ha aggiunto
  assert.equal((await E('DELETE', `/api/crm/radar/signals/${g.body.id}`)).status, 200);
  assert.equal((await E('GET', `/api/crm/radar/doppione?cig=B12345`)).body.signal, null);
});

test('dalla progettazione ai lavori (ALM2-76): opportunità seguita, progettista da ANAC nel CRM, passo e persona', async () => {
  const gara = await E('POST', '/api/crm/radar/signals', { title: 'Servizi di architettura e ingegneria per il progetto esecutivo del capannone di Vasto', entity: 'Comune di Vasto', kind: 'gara', to_gare: true, cig: 'Z99PROG001', url: 'https://example.com/vasto-prog', amount: 300000 });
  assert.equal(gara.status, 201);
  const w = await E('POST', '/api/crm/radar/signals', { title: 'Lavori del capannone di Vasto', entity: 'Comune di Vasto', kind: 'opera_finanziata', stage: 'progetto', amount: 5000000, url: 'https://example.com/vasto-prog', design_signal_id: gara.body.id, watch_designer: true, watch_cig: 'Z99PROG001' });
  assert.equal(w.status, 201);
  assert.equal(w.body.design_signal_id, gara.body.id);
  assert.equal(w.body.watch_designer, true);
  const g1 = (await E('GET', `/api/crm/radar/signals/${w.body.id}`)).body;
  assert.equal(g1.design.id, gara.body.id);
  assert.equal((await E('GET', `/api/crm/radar/signals/${gara.body.id}`)).body.works[0].id, w.body.id);
  // ancora niente in ANAC
  let r = await E('POST', `/api/crm/radar/signals/${w.body.id}/progettista/controlla`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.found, false);
  // ANAC pubblica l'aggiudicazione: RTP di due studi
  await db.query(`INSERT INTO crm_anac_design (cig, object, winners, amount, awarded_on) VALUES ('Z99PROG001', 'progettazione', $1, 250000, '2026-12-20')`,
    [JSON.stringify([{ cf: '01234567890', name: 'STUDIO ALFA INGEGNERIA SRL', role: 'MANDANTE' }, { cf: '09876543210', name: 'BETA ARCHITETTI ASSOCIATI', role: 'MANDATARIA' }])]);
  r = await E('POST', `/api/crm/radar/signals/${w.body.id}/progettista/controlla`, {});
  assert.equal(r.body.found, true);
  const d = r.body.signal.designer;
  assert.equal(d.confirmed, true);
  assert.equal(d.team.length, 2);
  assert.equal(d.team[0].role, 'capogruppo');
  assert.match(d.team[0].name, /Beta Architetti/);
  const capo = (await E('GET', `/api/crm/subjects/${d.team[0].subject_id}`)).body;
  assert.ok((capo.roles || capo.subject?.roles).includes('progettista'));
  assert.equal(d.step.kind, 'contatta'); // nessuno lo conosce
  const opp = (await E('GET', `/api/crm/progettisti/opportunita/${d.team[0].subject_id}`)).body.opportunita;
  assert.equal(opp[0].id, w.body.id);
  // La mia settimana: il responsabile di Edilizia lo vede
  const wk = (await E('GET', '/api/crm/settimana')).body;
  assert.ok(wk.designers.some(x => x.id === w.body.id && x.capo.subject_id === d.team[0].subject_id));
  const st = await E('POST', `/api/crm/radar/signals/${w.body.id}/progettista/passo`, {});
  assert.equal(st.status, 201);
  assert.ok(!(await E('GET', '/api/crm/settimana')).body.designers.some(x => x.id === w.body.id));
  // persona da conoscere → contatto nello studio giusto
  await db.query(`UPDATE crm_signals SET designer = jsonb_set(designer, '{people}', $2::jsonb) WHERE id = $1`, [w.body.id, JSON.stringify([{ name: 'Ing. Mario Verdi', role: 'progettista strutturale', company: 'Studio Alfa Ingegneria', source: 'https://example.com/alfa' }])]);
  const p = await E('POST', `/api/crm/radar/signals/${w.body.id}/progettista/persona`, { n: 0 });
  assert.equal(p.status, 201);
  assert.equal(p.body.subject_id, d.team.find(x => /Alfa/.test(x.name)).subject_id);
  // smetti di seguirla
  assert.equal((await E('POST', `/api/crm/radar/signals/${w.body.id}/progettista/segui`, { on: false })).body.watch_designer, false);
});

test('gara di progettazione riconosciuta', () => {
  const { isDesignTender, teamOf } = require('../lib/crm-segui-progettista');
  assert.ok(isDesignTender({ title: 'Affidamento dei servizi di architettura e ingegneria per il progetto EASSITECH' }));
  assert.ok(isDesignTender({ title: 'Progettazione esecutiva della nuova scuola' }));
  assert.ok(!isDesignTender({ title: 'Lavori di riqualificazione della scuola' }));
  assert.equal(teamOf([{ name: 'X SRL', role: '' }])[0].role, 'capogruppo');
});

test('i «sì» di Alma (Dante 24/11: chiedeva la conferma più volte): si senza accento, s, dai, yes', () => {
  const { asksAction } = require('../lib/assistente-difesa');
  for (const t of ['si', 'Si.', 'sì', 'S', 's.', 'dai', 'yes', 'esatto', 'si aggiungilo', 'ok']) assert.equal(asksAction(t), true, t);
  for (const t of ['lo trovi?', 'leggimi le note', 'Rossi S.p.A. note', 'sicuro?', 'sindaco di pescara']) assert.equal(asksAction(t), false, t);
});
