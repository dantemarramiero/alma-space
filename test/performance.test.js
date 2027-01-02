// Alma Strategy · performance management: chi vede e modifica cosa (persona, responsabile, amministratore),
// valutazione in tre passi, obiettivi con approvazione del responsabile, mansionario proposta → conferma.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D, L, X, ids = {};
const ADMIN = 'admin@almacis.it';

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
async function api(cookie, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}
const as = cookie => (method, path, body) => api(cookie, method, path, body);

before(async () => {
  db = await createDb({});
  const { app } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db });
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  D = as(await login('dante.marramiero@almacis.it'));
  L = as(await login('luca.bianchi@almacis.it'));
  X = as(await login(ADMIN));
  for (const [k, who] of [['dante', D], ['luca', L], ['admin', X]]) ids[k] = (await who('GET', '/api/me')).body.id;
});

after(async () => {
  server?.close();
  await db?.close();
});

test('la scheda di Dante viene dal file: ruolo da CIO, 12 obiettivi con pesi a 100, valutazione in corso', async () => {
  const { body } = await D('GET', '/api/pm/person?year=2026'); // il file è del 2026
  assert.equal(body.role.title, 'CIO');
  assert.equal(body.role.responsibilities.length, 5);
  assert.equal(body.role.status, 'review'); // c'è una proposta da confermare
  assert.equal(body.objectives.length, 12);
  assert.equal(body.objectives.reduce((s, o) => s + o.weight, 0), 100);
  assert.ok(body.objectives.find(o => o.source === 'Hoshin Kanri').hk_kpi_id, 'collegato al KPI N di livello 0');
  assert.equal(body.review.status, 'manager');
  assert.equal(body.soft_skills.length, 8);
});

test('ognuno vede solo la sua scheda; il responsabile e l’amministratore anche quella degli altri', async () => {
  assert.equal((await L('GET', `/api/pm/person?user=${ids.dante}`)).status, 403);
  assert.equal((await X('GET', `/api/pm/person?user=${ids.dante}`)).status, 200);
  assert.equal((await L('GET', '/api/pm/admin/roles')).status, 403);
  assert.equal((await L('GET', '/api/pm/admin/team')).status, 403);
  // l'amministratore mette Dante responsabile di Luca: ora Dante vede Luca
  assert.equal((await X('PUT', `/api/pm/admin/profiles/${ids.luca}`, { manager_id: ids.dante, team: 'ICT' })).status, 200);
  assert.equal((await D('GET', `/api/pm/person?user=${ids.luca}`)).status, 200);
  assert.equal((await L('GET', `/api/pm/person?user=${ids.dante}`)).status, 403);
});

test('valutazione: la persona si autovaluta e invia, il responsabile valuta e chiude', async () => {
  // Luca si autovaluta; il voto del responsabile non lo può dare
  assert.equal((await L('PATCH', `/api/pm/reviews/${ids.luca}`, { self_scores: { 'Gestione dello stress': 4 } })).status, 200);
  assert.equal((await L('PATCH', `/api/pm/reviews/${ids.luca}`, { manager_scores: { 'Gestione dello stress': 5 } })).status, 403);
  assert.equal((await L('PATCH', `/api/pm/reviews/${ids.luca}`, { self_scores: { 'Gestione dello stress': 9 } })).status, 400);
  // il responsabile non può chiudere prima dell'invio
  assert.equal((await D('PATCH', `/api/pm/reviews/${ids.luca}`, { status: 'closed' })).status, 403);
  assert.equal((await L('PATCH', `/api/pm/reviews/${ids.luca}`, { status: 'manager' })).status, 200);
  // dopo l'invio l'autovalutazione non si cambia più
  assert.equal((await L('PATCH', `/api/pm/reviews/${ids.luca}`, { self_scores: { 'Gestione dello stress': 2 } })).status, 403);
  assert.equal((await D('PATCH', `/api/pm/reviews/${ids.luca}`, { manager_scores: { 'Gestione dello stress': 5 } })).status, 200);
  assert.equal((await D('PATCH', `/api/pm/reviews/${ids.luca}`, { status: 'closed' })).status, 200);
  const { body } = await D('GET', `/api/pm/person?user=${ids.luca}`);
  assert.equal(body.review.status, 'closed');
  assert.equal(body.review.self_scores['Gestione dello stress'], 4);
  assert.equal(body.review.manager_scores['Gestione dello stress'], 5);
});

test('obiettivi: la persona li scrive, solo il responsabile li approva', async () => {
  const o = await L('POST', '/api/pm/objectives', { objective: 'Ridurre i ticket aperti', weight: 30, target: '≤ 10' });
  assert.equal(o.status, 201);
  assert.equal((await L('PATCH', `/api/pm/objectives/${o.body.id}`, { achievement: 70, last_value: '13' })).body.achievement, 70);
  assert.equal((await L('PATCH', `/api/pm/objectives/${o.body.id}`, { approved: true })).status, 403);
  assert.equal((await D('PATCH', `/api/pm/objectives/${o.body.id}`, { approved: true })).body.approved, true);
  // chi non è né la persona né il responsabile non tocca
  assert.equal((await X('PATCH', `/api/pm/objectives/${o.body.id}`, { weight: 40 })).status, 200); // l'amministratore sì
  const stranger = as(await login('paolo.verdi@almacis.it'));
  assert.equal((await stranger('PATCH', `/api/pm/objectives/${o.body.id}`, { weight: 50 })).status, 403);
  assert.equal((await stranger('DELETE', `/api/pm/objectives/${o.body.id}`)).status, 403);
});

test('mansionario: la persona propone, l’amministratore conferma e la scheda mostra la versione confermata', async () => {
  const roles = (await X('GET', '/api/pm/admin/roles')).body;
  const cio = roles.find(r => r.title === 'CIO');
  assert.ok(roles.some(r => r.title === 'Responsabile Engineering' && r.status === 'missing'));
  // Luca non ha il ruolo di CIO: non può proporre
  assert.equal((await L('POST', `/api/pm/roles/${cio.id}/proposal`, { description: 'x' })).status, 403);
  assert.equal((await D('POST', `/api/pm/roles/${cio.id}/proposal`, { description: 'Guido l’IT di Almacis.', responsibilities: ['Strategia IT', 'Sicurezza'] })).status, 200);
  // finché non è confermata, la scheda mostra la versione in vigore
  let me = (await D('GET', '/api/pm/person')).body;
  assert.equal(me.role.status, 'review');
  assert.match(me.role.description, /^Come IT Manager/);
  assert.equal((await D('POST', `/api/pm/admin/roles/${cio.id}/confirm`, {})).status, 403);
  assert.equal((await X('POST', `/api/pm/admin/roles/${cio.id}/confirm`, { description: 'Guido l’IT di Almacis e la sua sicurezza.', responsibilities: ['Strategia IT', 'Sicurezza informatica', 'Crescita del team'] })).status, 200);
  me = (await D('GET', '/api/pm/person')).body;
  assert.equal(me.role.status, 'confirmed');
  assert.equal(me.role.description, 'Guido l’IT di Almacis e la sua sicurezza.');
  assert.deepEqual(me.role.responsibilities, ['Strategia IT', 'Sicurezza informatica', 'Crescita del team']);
  assert.equal(me.role.proposal, null);
  // al massimo 5 responsabilità
  assert.equal((await X('POST', `/api/pm/admin/roles/${cio.id}/confirm`, { responsibilities: ['1', '2', '3', '4', '5', '6'] })).status, 400);
});

test('la dashboard dei team: chi ha un profilo o degli obiettivi', async () => {
  const { body } = await X('GET', '/api/pm/admin/team?year=2026');
  const names = body.people.map(p => p.name);
  assert.ok(names.includes('Dante Marramiero'));
  assert.ok(names.includes('Luca Bianchi'));
  assert.equal(body.people.find(p => p.name === 'Dante Marramiero').objectives.length, 12);
});

test('scheda modificabile: la persona invia, il responsabile decide modifica per modifica, le accettate vanno nel ruolo', async () => {
  // a Luca serve un ruolo: lo crea e assegna l'amministratore (Dante resta il suo responsabile)
  const role = (await X('POST', '/api/pm/admin/roles', { title: 'Sistemista', description: 'Gestisco i server.', responsibilities: ['Server', 'Backup'] })).body;
  await X('PUT', `/api/pm/admin/profiles/${ids.luca}`, { role_id: role.id, manager_id: ids.dante, team: 'ICT' });
  // senza modifiche vere niente richiesta
  assert.equal((await L('POST', '/api/pm/requests', { changes: [{ field: 'title', after: 'Sistemista' }] })).status, 400);
  assert.equal((await L('POST', '/api/pm/requests', { changes: [{ field: 'stipendio', after: 'x' }] })).status, 400);
  // ALM2-141: ruolo, area e «a chi rispondo» non si scrivono più nella scheda
  for (const field of ['title', 'area', 'reports_to']) assert.equal((await L('POST', '/api/pm/requests', { changes: [{ field, after: 'Capo sistemista' }] })).status, 400, field);
  const sent = await L('POST', '/api/pm/requests', { changes: [
    { field: 'description', after: 'Gestisco server, rete e backup.' },
    { field: 'resp', index: 1, after: 'Backup e ripristino' },
    { field: 'resp', index: 0, after: 'Solo server' },
  ] });
  assert.equal(sent.status, 201);
  // la scheda mostra ancora la versione in vigore, con la richiesta in attesa
  let luca = (await L('GET', '/api/pm/person')).body;
  assert.equal(luca.role.description, 'Gestisco i server.');
  assert.equal(luca.request.status, 'pending');
  assert.equal(luca.request.approver_name, 'Dante Marramiero');
  // Dante la trova da approvare (e ha la notifica); un estraneo no
  assert.equal((await D('GET', '/api/pm/requests')).body.length, 1);
  const stranger = as(await login('marco.neri@almacis.it'));
  assert.equal((await stranger('POST', `/api/pm/requests/${sent.body.id}/decide`, { decisions: [] })).status, 403);
  assert.equal((await D('POST', `/api/pm/requests/${sent.body.id}/decide`, { decisions: [{ decision: 'ok' }] })).status, 400); // vanno decise tutte
  assert.equal((await D('POST', `/api/pm/requests/${sent.body.id}/decide`, { decisions: [{ decision: 'ok' }, { decision: 'ok' }, { decision: 'no', reason: 'La prima resta Server' }] })).status, 200);
  luca = (await L('GET', '/api/pm/person')).body;
  assert.equal(luca.role.description, 'Gestisco server, rete e backup.');
  assert.deepEqual(luca.role.responsibilities, ['Server', 'Backup e ripristino']);
  assert.equal(luca.role.title, 'Sistemista');
  assert.equal(luca.request.status, 'decided');
  assert.equal(luca.request.changes[2].reason, 'La prima resta Server');
  const notes = (await L('GET', '/api/notifications')).body;
  assert.ok(JSON.stringify(notes).includes('ha deciso le modifiche alla tua scheda'));
  // una nuova richiesta si può ritirare
  const again = await L('POST', '/api/pm/requests', { changes: [{ field: 'coordinates', after: 2 }] });
  assert.equal((await L('POST', `/api/pm/requests/${again.body.id}/withdraw`)).status, 200);
  assert.equal((await D('GET', '/api/pm/requests')).body.length, 0);
});

test('revisione trimestrale: la fa il responsabile, si chiude, la riapre un amministratore', async () => {
  // Dante vede nella dashboard solo i suoi collaboratori; l'amministratore tutti
  assert.equal((await D('GET', '/api/pm/flags')).body.manager, true);
  assert.equal((await L('GET', '/api/pm/flags')).body.manager, false);
  const mine = (await D('GET', '/api/pm/team')).body.people.map(p => p.name);
  assert.deepEqual(mine, ['Luca Bianchi']);
  assert.ok((await X('GET', '/api/pm/team')).body.people.length >= 2);
  assert.equal((await L('GET', '/api/pm/team')).body.people.length, 0);
  const obj = (await L('GET', '/api/pm/person')).body.objectives[0];
  // la persona non si fa la revisione da sola
  assert.equal((await L('PUT', `/api/pm/quarters/${ids.luca}/4`, { values: {} })).status, 403);
  assert.equal((await D('PUT', `/api/pm/quarters/${ids.luca}/4`, { values: { [obj.id]: { value: '12', achievement: 80 } }, note: 'Buon trimestre', actions: 'Formazione sul backup' })).status, 200);
  assert.equal((await D('POST', `/api/pm/quarters/${ids.luca}/4/close`)).status, 200);
  // chiusa: non si cambia più, finché un amministratore non la riapre
  assert.equal((await D('PUT', `/api/pm/quarters/${ids.luca}/4`, { values: {} })).status, 400);
  assert.equal((await D('POST', `/api/pm/quarters/${ids.luca}/4/reopen`)).status, 403);
  const q4 = (await X('GET', '/api/pm/team')).body.people.find(p => p.name === 'Luca Bianchi').quarters.find(q => q.quarter === 4);
  assert.equal(q4.status, 'closed');
  assert.equal(q4.values[obj.id].achievement, 80);
  assert.equal(q4.note, 'Buon trimestre');
  assert.equal((await X('POST', `/api/pm/quarters/${ids.luca}/4/reopen`)).status, 200);
  assert.equal((await D('PUT', `/api/pm/quarters/${ids.luca}/4`, { values: {} })).status, 200);
  assert.equal((await D('PUT', `/api/pm/quarters/${ids.luca}/5`, { values: {} })).status, 400);
  // la revisione va nell'anno giusto: quello in corso se non detto; l'anno chiuso lo tocca solo un amministratore
  const year = (await D('GET', '/api/pm/team')).body.current;
  const years = async () => (await db.query('SELECT year FROM pm_quarter_reviews WHERE user_id = $1 ORDER BY year', [ids.luca])).rows.map(r => r.year);
  assert.deepEqual(await years(), [year]);
  const past = q => `/api/pm/quarters/${ids.luca}/4${q}?year=${year - 1}`;
  assert.equal((await D('PUT', past(''), { values: {} })).status, 403);
  assert.equal((await D('POST', past('/close'))).status, 403);
  assert.equal((await X('PUT', past(''), { values: {} })).status, 200);
  assert.deepEqual(await years(), [year - 1, year]);
});

test('HR vede le schede di tutti senza modificarle; il responsabile vede tutta la catena sotto di sé', async () => {
  const H = as(await login('giulia.hr@almacis.it'));
  const M = as(await login('marta.sotto@almacis.it'));
  const hrId = (await H('GET', '/api/me')).body.id;
  const mId = (await M('GET', '/api/me')).body.id;
  // prima di entrare nel team HR non vede nulla
  assert.equal((await H('GET', `/api/pm/person?user=${ids.dante}`)).status, 403);
  assert.equal((await X('PUT', `/api/pm/admin/profiles/${hrId}`, { team: 'HR' })).status, 200);
  assert.equal((await H('GET', '/api/pm/flags')).body.hr, true);
  assert.equal((await H('GET', `/api/pm/person?user=${ids.dante}`)).status, 200);
  assert.equal((await H('GET', `/api/pm/person?user=${ids.luca}`)).status, 200);
  const all = (await H('GET', '/api/pm/team')).body.people;
  assert.ok(all.length >= 2);
  assert.ok(all.every(p => p.can_review === false), 'HR vede ma non fa le revisioni');
  // HR non valuta, non approva obiettivi, non fa revisioni
  assert.equal((await H('PUT', `/api/pm/quarters/${ids.luca}/4`, { values: {} })).status, 403);
  const obj = (await L('GET', '/api/pm/person')).body.objectives[0];
  assert.equal((await H('PATCH', `/api/pm/objectives/${obj.id}`, { approved: true })).status, 403);
  // Marta risponde a Luca, che risponde a Dante: Dante vede anche Marta (solo lettura), Luca la valuta
  assert.equal((await X('PUT', `/api/pm/admin/profiles/${mId}`, { manager_id: ids.luca, team: 'ICT' })).status, 200);
  assert.equal((await L('GET', `/api/pm/person?user=${mId}`)).status, 200);
  assert.equal((await D('GET', `/api/pm/person?user=${mId}`)).status, 200);
  const team = (await D('GET', '/api/pm/team')).body.people;
  assert.deepEqual(team.map(p => p.id).sort((a, b) => a - b), [ids.luca, mId].sort((a, b) => a - b));
  assert.equal(team.find(p => p.id === mId).can_review, false);
  assert.equal(team.find(p => p.id === ids.luca).can_review, true);
  assert.equal((await D('PUT', `/api/pm/quarters/${mId}/4`, { values: {} })).status, 403);
  assert.equal((await L('PUT', `/api/pm/quarters/${mId}/4`, { values: {} })).status, 200);
  // chi sta sotto non vede chi sta sopra
  assert.equal((await M('GET', `/api/pm/person?user=${ids.dante}`)).status, 403);
});

test('chi non ha un ruolo trova la sua scheda vuota, la compila e la manda in approvazione', async () => {
  const N = as(await login('nuova.persona@almacis.it'));
  const nId = (await N('GET', '/api/me')).body.id;
  const first = (await N('GET', '/api/pm/person')).body;
  assert.ok(first.role, 'la scheda vuota c’è');
  assert.equal(first.role.status, 'missing');
  assert.equal(first.role.title, '');
  // riaprirla non crea un’altra scheda
  assert.equal((await N('GET', '/api/pm/person')).body.role.id, first.role.id);
  // le schede vuote non compaiono nel mansionario
  assert.ok(!(await X('GET', '/api/pm/admin/roles')).body.some(r => r.id === first.role.id));
  // il titolo non si scrive più (ALM2-141): la scheda vuota scrive responsabilità, il ruolo si sceglie dal mansionario
  assert.equal((await N('POST', '/api/pm/requests', { changes: [{ field: 'title', after: 'Project manager' }] })).status, 400);
  const sent = await N('POST', '/api/pm/requests', { changes: [{ field: 'resp', index: 0, after: 'Consegnare le commesse in tempo' }] });
  assert.equal(sent.status, 201);
  // senza responsabile la decide un amministratore
  const pending = (await X('GET', '/api/pm/requests')).body.find(r => r.user_id === nId);
  assert.ok(pending);
  assert.equal((await X('POST', `/api/pm/requests/${pending.id}/decide`, { decisions: [{ decision: 'ok' }] })).status, 200);
  const after = (await N('GET', '/api/pm/person')).body.role;
  assert.deepEqual(after.responsibilities, ['Consegnare le commesse in tempo']);
  assert.equal(after.status, 'confirmed');
});

test('ALM2-141: il ruolo si sceglie dal mansionario, da solo, e sposta la persona senza creare ruoli', async () => {
  const P = as(await login('pia.rossi@almacis.it'));
  const pId = (await P('GET', '/api/me')).body.id;
  const own = (await P('GET', '/api/pm/person')).body;
  assert.equal(own.org.in_org, false, 'non è su nessun incarico: la scheda lo dice');
  assert.equal(own.role_locked, false);
  // un ruolo confermato del mansionario compare nella tendina; una scheda vuota o in revisione no
  const pm = (await X('POST', '/api/pm/admin/roles', { title: 'Project manager', description: 'Seguo le commesse.', responsibilities: ['Tempi', 'Costi'] })).body;
  assert.equal((await X('POST', `/api/pm/admin/roles/${pm.id}/confirm`, {})).status, 200);
  const cio = (await X('POST', '/api/pm/admin/roles', { title: 'Ruolo in prova' })).body; // non confermato
  const person = (await P('GET', '/api/pm/person')).body;
  assert.ok(person.role_options.some(o => o.id === pm.id && o.label === 'Project manager'));
  assert.ok(!person.role_options.some(o => o.id === own.role.id), 'la propria scheda vuota non è una voce');
  assert.ok(!person.role_options.some(o => o.id === cio.id), 'un ruolo non confermato non si sceglie');
  // non si sceglie un ruolo fuori dal mansionario né insieme ad altre modifiche
  assert.equal((await P('POST', '/api/pm/requests', { changes: [{ field: 'role_id', after: cio.id }] })).status, 400);
  assert.equal((await P('POST', '/api/pm/requests', { changes: [{ field: 'role_id', after: pm.id }, { field: 'resp', index: 0, after: 'x' }] })).status, 400);
  const roles = (await db.query('SELECT count(*)::int AS n FROM pm_roles')).rows[0].n;
  const sent = await P('POST', '/api/pm/requests', { changes: [{ field: 'role_id', after: pm.id }] });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.changes[0].after_label, 'Project manager');
  // nella scheda resta la versione di oggi finché non si decide
  assert.equal((await P('GET', '/api/pm/person')).body.role.id, own.role.id);
  const pending = (await X('GET', '/api/pm/requests')).body.find(r => r.user_id === pId);
  assert.equal((await X('POST', `/api/pm/requests/${pending.id}/decide`, { decisions: [{ decision: 'ok' }] })).status, 200);
  const now = (await P('GET', '/api/pm/person')).body.role;
  assert.equal(now.id, pm.id);
  assert.deepEqual(now.responsibilities, ['Tempi', 'Costi'], 'la scheda prende responsabilità del ruolo scelto');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pm_roles')).rows[0].n, roles, 'nessun ruolo nuovo');
});

test('ALM2-141: le vecchie richieste con ruolo, area o «a chi rispondo» scritti a mano non si applicano più', async () => {
  const Q = as(await login('quinto.bruni@almacis.it'));
  const qId = (await Q('GET', '/api/me')).body.id;
  const own = (await Q('GET', '/api/pm/person')).body.role;
  await db.query(`INSERT INTO pm_change_requests (user_id, role_id, changes) VALUES ($1, $2, $3)`, [qId, own.id, JSON.stringify([
    { field: 'area', label: 'Area', before: '', after: 'UT', decision: null, reason: '' },
    { field: 'description', label: 'Io sono responsabile di…', before: '', after: 'Progetti', decision: null, reason: '' },
  ])]);
  const pending = (await X('GET', '/api/pm/requests')).body.find(r => r.user_id === qId);
  assert.equal((await X('POST', `/api/pm/requests/${pending.id}/decide`, { decisions: [{ decision: 'ok' }, { decision: 'ok' }] })).status, 200);
  const role = (await Q('GET', '/api/pm/person')).body.role;
  assert.equal(role.area, '', 'l\'area scritta a mano non entra');
  assert.equal(role.description, 'Progetti');
});
