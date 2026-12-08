// «I miei feedback» (ALM2-144): scheda completa con le foto, Modifica e Ritira finché è «Da valutare», poi solo note.
// Su Linear: descrizione/titolo/etichetta del tipo aggiornati + commento, ritiro = «Motivo: ritirato dall'autore» + Canceled,
// note = commenti. Se Linear non risponde resta in coda per il giro. Linear è simulato.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { createNotifier } = require('../lib/notifier');
const linear = require('../lib/linear');
const { outcomeOf, syncFeedback } = require('../lib/feedback');

let server, base, db, notifier;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex').toString('base64');

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, 'X-Alma': '1', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type, body: type.includes('json') ? JSON.parse(buf.toString()) : buf };
};

before(async () => {
  delete process.env.LINEAR_API_KEY;
  delete process.env.LINEAR_FEEDBACK_TEAM;
  linear._reset();
  db = await createDb({});
  const { app, live } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0' }), { db });
  notifier = createNotifier({ db, live });
  server = app.listen(0);
  server.keepAliveTimeout = 60000;
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await db?.close();
  delete process.env.LINEAR_API_KEY;
  linear._reset();
});

test('esito «ritirato» dal motivo dell\'autore', () => {
  const c = (...bodies) => ({ nodes: bodies.map((body, i) => ({ body, createdAt: `2026-12-0${i + 1}T10:00:00Z` })) });
  assert.deepEqual(outcomeOf({ state: { type: 'canceled' }, comments: c('Motivo: ritirato dall\'autore') }), { outcome: 'ritirato', reason: null });
  assert.deepEqual(outcomeOf({ state: { type: 'canceled' }, comments: c('Motivo: Ritirato dall\'autore — si è risolto da solo') }), { outcome: 'ritirato', reason: 'si è risolto da solo' });
  assert.deepEqual(outcomeOf({ state: { type: 'canceled' }, comments: c('Motivo: non serve') }), { outcome: 'non_accolto', reason: 'non serve' });
});

test('senza Linear: scheda, foto, modifica, ritiro e note', async () => {
  const ANNA = as(await login('anna@almacis.it'));
  const BRUNO = as(await login('bruno@almacis.it'));
  const r = await ANNA('POST', '/api/feedback', { kind: 'tecnico', body: 'La pagina dei mezzi non si apre dal telefono', page: 'Mezzi · #/mezzi',
    images: [{ name: 'uno.png', mime: 'image/png', base64: PNG }, { name: 'due.png', mime: 'image/png', base64: PNG }] });
  assert.equal(r.status, 201);
  const id = r.body.id;

  // elenco: conta le foto, ticket vuoto
  const row = (await ANNA('GET', '/api/feedback/mine')).body.feedback.find(f => f.id === id);
  assert.deepEqual([row.images, row.photos_on_ticket, row.linear_url], [2, false, null]);

  // scheda completa
  const d = (await ANNA('GET', `/api/feedback/${id}`)).body.feedback;
  assert.equal(d.body, 'La pagina dei mezzi non si apre dal telefono');
  assert.equal(d.page, 'Mezzi · #/mezzi');
  assert.equal(d.device, 'Edge su Windows');
  assert.deepEqual(d.images.map(i => i.name), ['uno.png', 'due.png']);
  assert.deepEqual(d.notes, []);
  const img = await ANNA('GET', `/api/feedback/${id}/images/${d.images[0].id}`);
  assert.equal(img.status, 200);
  assert.equal(img.type, 'image/png');
  assert.equal(img.body.toString('base64'), PNG);

  // gli altri non vedono né cambiano
  assert.equal((await BRUNO('GET', `/api/feedback/${id}`)).status, 404);
  assert.equal((await BRUNO('GET', `/api/feedback/${id}/images/${d.images[0].id}`)).status, 404);
  assert.equal((await BRUNO('PATCH', `/api/feedback/${id}`, { kind: 'tecnico', body: 'Ci provo io' })).status, 404);
  assert.equal((await BRUNO('POST', `/api/feedback/${id}/withdraw`, {})).status, 404);
  assert.equal((await ANNA('GET', '/api/feedback/abc')).status, 404);

  // nota non ancora: finché è da valutare si modifica
  assert.equal((await ANNA('POST', `/api/feedback/${id}/notes`, { body: 'Una nota' })).status, 409);

  // modifica: controlli, poi tipo + testo + una foto tolta e una nuova
  assert.equal((await ANNA('PATCH', `/api/feedback/${id}`, { kind: 'tecnico', body: 'poco' })).status, 400);
  const tooMany = await ANNA('PATCH', `/api/feedback/${id}`, { kind: 'tecnico', body: 'Quattro foto in tutto',
    keep: d.images.map(i => i.id), images: [{ mime: 'image/png', base64: PNG }, { mime: 'image/png', base64: PNG }] });
  assert.equal(tooMany.status, 400);
  const ed = await ANNA('PATCH', `/api/feedback/${id}`, { kind: 'procedura', body: 'La pagina dei mezzi dal telefono dovrebbe aprire la lista',
    keep: [d.images[1].id], images: [{ name: 'tre.jpg', mime: 'image/jpeg', base64: JPG }] });
  assert.equal(ed.status, 200);
  assert.equal(ed.body.synced, false);
  const d2 = (await ANNA('GET', `/api/feedback/${id}`)).body.feedback;
  assert.deepEqual([d2.kind, d2.body, d2.images.map(i => i.name)], ['procedura', 'La pagina dei mezzi dal telefono dovrebbe aprire la lista', ['due.png', 'tre.jpg']]);
  assert.ok(d2.edited_at);
  // mai andato su Linear: niente da riallineare, partirà già modificato
  assert.equal((await db.query('SELECT linear_stale FROM feedback WHERE id = $1', [id])).rows[0].linear_stale, false);

  // ritiro con motivo
  const w = await ANNA('POST', `/api/feedback/${id}/withdraw`, { reason: '  si è risolto   da solo ' });
  assert.equal(w.status, 200);
  const d3 = (await ANNA('GET', `/api/feedback/${id}`)).body.feedback;
  assert.deepEqual([d3.outcome, d3.outcome_reason, Boolean(d3.withdrawn_at)], ['ritirato', 'si è risolto da solo', true]);
  // dopo: niente più modifiche né ritiri; ritirato prima di arrivare su Linear: nemmeno note (non c'è il ticket)
  assert.equal((await ANNA('PATCH', `/api/feedback/${id}`, { kind: 'tecnico', body: 'Cambio ancora idea' })).status, 409);
  assert.equal((await ANNA('POST', `/api/feedback/${id}/withdraw`, {})).status, 409);
  assert.equal((await ANNA('POST', `/api/feedback/${id}/notes`, { body: 'Tutto a posto, grazie' })).status, 409);
  // valutato (qui segnato a mano come non accolto, con il ticket): la nota si salva
  await db.query("UPDATE feedback SET outcome = 'non_accolto', linear_id = 'iss-x', linear_identifier = 'ALM2-9' WHERE id = $1", [id]);
  const n = await ANNA('POST', `/api/feedback/${id}/notes`, { body: 'Tutto a posto, grazie' });
  assert.deepEqual([n.status, n.body.synced], [201, false]);
  assert.deepEqual((await ANNA('GET', `/api/feedback/${id}`)).body.feedback.notes.map(x => x.body), ['Tutto a posto, grazie']);
  await db.query("UPDATE feedback SET linear_id = NULL, outcome = 'ritirato' WHERE id = $1", [id]); // non disturba il test con Linear
});

test('con Linear: modifica, foto di prima, ritiro, note, Linear giù e valutazione appena fatta', async () => {
  const CARLA = as(await login('carla@almacis.it'));
  const DARIO = as(await login('dario@almacis.it'));
  const carla = (await CARLA('GET', '/api/me')).body;
  process.env.LINEAR_API_KEY = 'lin_api_prova';
  linear._reset();
  const sent = [];
  const issues = new Map();
  let n = 70, down = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://uploads.linear.app/')) return new Response('', { status: 200 });
    if (String(url) !== 'https://api.linear.app/graphql') return realFetch(url, opts);
    if (down) return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
    const { query, variables } = JSON.parse(opts.body);
    sent.push({ query, variables });
    const json = data => new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (query.includes('teams(')) return json({ teams: { nodes: [{ id: 'team-alm2', key: 'ALM2', name: 'Alma Space' }] } });
    if (query.includes('issueLabels(')) return json({ issueLabels: { nodes: ['Feedback', 'Feedback: tecnico', 'Feedback: procedura', 'Da valutare'].map(name => ({ id: `lab-${name}`, name })) } });
    if (query.includes('workflowStates(') && variables && query.includes('"canceled"')) return json({ workflowStates: { nodes: [{ id: 'st-dup', name: 'Duplicate', position: 1 }, { id: 'st-canc', name: 'Canceled', position: 2 }] } });
    if (query.includes('workflowStates(')) return json({ workflowStates: { nodes: [{ id: 'st-backlog', name: 'Backlog', position: 1 }] } });
    if (query.includes('fileUpload(')) return json({ fileUpload: { success: true, uploadFile: { uploadUrl: `https://uploads.linear.app/put/${variables.filename}`,
      assetUrl: `https://uploads.linear.app/asset/${variables.filename}`, headers: [] } } });
    if (query.includes('issueCreate')) {
      const issue = { id: `iss-${++n}`, identifier: `ALM2-${n}`, url: `https://linear.app/almacis/issue/ALM2-${n}`, description: variables.input.description,
        state: { type: 'backlog', name: 'Backlog' }, labels: { nodes: [{ name: 'Feedback' }, { name: 'Da valutare' }] }, comments: { nodes: [] }, relations: { nodes: [] } };
      issues.set(issue.id, issue);
      return json({ issueCreate: { success: true, issue: { id: issue.id, identifier: issue.identifier, url: issue.url } } });
    }
    if (query.includes('issueUpdate')) {
      const i = issues.get(variables.id);
      if (variables.input.description) i.description = variables.input.description;
      if (variables.input.stateId === 'st-canc') i.state = { type: 'canceled', name: 'Canceled' };
      return json({ issueUpdate: { success: true } });
    }
    if (query.includes('commentCreate')) {
      const i = issues.get(variables.input.issueId);
      i.comments.nodes.push({ body: variables.input.body, createdAt: new Date().toISOString() });
      return json({ commentCreate: { success: true, comment: { id: `c-${i.comments.nodes.length}` } } });
    }
    if (query.includes('issue(id:')) return json({ issue: { id: variables.id, description: issues.get(variables.id)?.description || '' } });
    if (query.includes('relations')) return json({ issues: { nodes: variables.ids.map(id => issues.get(id)).filter(Boolean) } });
    return json({});
  };
  const comments = id => issues.get(id).comments.nodes.map(c => c.body);
  try {
    // modifica: issueUpdate con titolo, descrizione (foto nuova caricata), etichetta del tipo scambiata + commento
    const r = await CARLA('POST', '/api/feedback', { kind: 'tecnico', body: 'Il calendario non mostra le ferie', images: [{ name: 'a.png', mime: 'image/png', base64: PNG }] });
    assert.equal(r.body.identifier, 'ALM2-71');
    const d = (await CARLA('GET', `/api/feedback/${r.body.id}`)).body.feedback;
    assert.equal(d.linear_url, 'https://linear.app/almacis/issue/ALM2-71');
    const ed = await CARLA('PATCH', `/api/feedback/${r.body.id}`, { kind: 'procedura', body: 'Nel calendario vorrei vedere anche le ferie dei colleghi',
      keep: d.images.map(i => i.id), images: [{ name: 'b.jpg', mime: 'image/jpeg', base64: JPG }] });
    assert.deepEqual([ed.status, ed.body.synced], [200, true]);
    const upd = sent.filter(s => s.query.includes('issueUpdate')).at(-1).variables;
    assert.equal(upd.id, 'iss-71');
    assert.equal(upd.input.title, '[Feedback] Nel calendario vorrei vedere anche le ferie dei colleghi');
    assert.match(upd.input.description, /^Nel calendario vorrei vedere anche le ferie dei colleghi\n/);
    assert.match(upd.input.description, /asset\/a\.png\)/);
    assert.match(upd.input.description, /asset\/b\.jpg\)/);
    assert.match(upd.input.description, /\*\*Tipo:\*\* Suggerimento sulla procedura/);
    assert.deepEqual([upd.input.addedLabelIds, upd.input.removedLabelIds], [['lab-Feedback: procedura'], ['lab-Feedback: tecnico']]);
    assert.match(comments('iss-71').at(-1), /^Modificato dall'autore il \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    // a.png non si ricarica: una sola fileUpload per a.png
    assert.equal(sent.filter(s => s.query.includes('fileUpload(') && s.variables.filename === 'a.png').length, 1);

    // feedback di prima (foto solo su Linear): si tengono nella descrizione nuova
    const old = await CARLA('POST', '/api/feedback', { kind: 'tecnico', body: 'Il vecchio feedback con la foto' });
    await db.query('UPDATE feedback SET photos_on_ticket = true WHERE id = $1', [old.body.id]);
    issues.get('iss-72').description = 'Il vecchio feedback con la foto\n\n![foto dello schermo](https://uploads.linear.app/asset/vecchia.png)\n\n---\n\n**Da:** Carla';
    assert.equal((await CARLA('PATCH', `/api/feedback/${old.body.id}`, { kind: 'tecnico', body: 'Il vecchio feedback, riscritto meglio' })).body.synced, true);
    assert.match(issues.get('iss-72').description, /^Il vecchio feedback, riscritto meglio\n\n!\[foto dello schermo\]\(https:\/\/uploads\.linear\.app\/asset\/vecchia\.png\)/);

    // ritiro: commento «Motivo: ritirato dall'autore — …» e Canceled; il giro lo legge come ritirato, senza notifica
    const w = await CARLA('POST', `/api/feedback/${r.body.id}/withdraw`, { reason: 'ho trovato il filtro' });
    assert.deepEqual([w.status, w.body.synced], [200, true]);
    assert.equal(comments('iss-71').at(-1), 'Motivo: ritirato dall\'autore — ho trovato il filtro');
    assert.equal(issues.get('iss-71').state.type, 'canceled');
    assert.equal(sent.filter(s => s.query.includes('issueUpdate')).at(-1).variables.input.stateId, 'st-canc');
    await syncFeedback(db, notifier);
    const f71 = (await db.query('SELECT outcome, outcome_reason FROM feedback WHERE id = $1', [r.body.id])).rows[0];
    assert.deepEqual([f71.outcome, f71.outcome_reason], ['ritirato', 'ho trovato il filtro']);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'feedback'", [carla.id])).rows[0].n, 0);

    // nota dopo il ritiro: commento sull'issue
    const nt = await CARLA('POST', `/api/feedback/${r.body.id}/notes`, { body: 'Il filtro è in alto a destra' });
    assert.deepEqual([nt.status, nt.body.synced], [201, true]);
    assert.equal(comments('iss-71').at(-1), 'Nota dell\'autore: Il filtro è in alto a destra');

    // Linear giù: modifica e ritiro restano in coda e partono al giro
    const r2 = await DARIO('POST', '/api/feedback', { kind: 'tecnico', body: 'Le notifiche arrivano doppie' });
    assert.equal(r2.body.identifier, 'ALM2-73');
    down = true;
    const ed2 = await DARIO('PATCH', `/api/feedback/${r2.body.id}`, { kind: 'tecnico', body: 'Le notifiche arrivano doppie sul telefono' });
    assert.deepEqual([ed2.status, ed2.body.synced], [200, false]);
    const w2 = await DARIO('POST', `/api/feedback/${r2.body.id}/withdraw`, {});
    assert.deepEqual([w2.status, w2.body.synced], [200, false]);
    assert.equal((await DARIO('GET', `/api/feedback/${r2.body.id}`)).body.feedback.outcome, 'ritirato');
    down = false;
    await syncFeedback(db, notifier);
    assert.match(issues.get('iss-73').description, /^Le notifiche arrivano doppie sul telefono/);
    assert.deepEqual(comments('iss-73').map(c => c.replace(/il \d\d\/\d\d\/\d{4} \d\d:\d\d:/, 'il …:')), ['Modificato dall\'autore il …: testo, tipo e foto aggiornati nella descrizione.', 'Motivo: ritirato dall\'autore']);
    assert.equal(issues.get('iss-73').state.type, 'canceled');
    const q = (await db.query('SELECT linear_stale, withdraw_sent FROM feedback WHERE id = $1', [r2.body.id])).rows[0];
    assert.deepEqual([q.linear_stale, q.withdraw_sent], [false, true]);
    // un altro giro non ripete nulla
    const before = sent.length;
    await syncFeedback(db, notifier);
    assert.equal(sent.filter((s, i) => i >= before && /commentCreate|issueUpdate/.test(s.query)).length, 0);

    // ritirato prima di arrivare su Linear: non parte più
    down = true;
    const r3 = await DARIO('POST', '/api/feedback', { kind: 'procedura', body: 'Mandato mentre Linear è giù' });
    assert.equal(r3.body.sent, false);
    await DARIO('POST', `/api/feedback/${r3.body.id}/withdraw`, {});
    down = false;
    await syncFeedback(db, notifier);
    assert.equal((await db.query('SELECT linear_id FROM feedback WHERE id = $1', [r3.body.id])).rows[0].linear_id, null);

    // Dante l'ha appena approvato su Linear: la modifica si ferma con 409 e l'esito si aggiorna
    const r4 = await DARIO('POST', '/api/feedback', { kind: 'tecnico', body: 'Il Gantt è lento con tanti compiti' });
    issues.get(`iss-${n}`).labels = { nodes: [{ name: 'Feedback' }] };
    const late = await DARIO('PATCH', `/api/feedback/${r4.body.id}`, { kind: 'tecnico', body: 'Il Gantt è molto lento' });
    assert.equal(late.status, 409);
    assert.match(late.body.error, /già stato valutato/);
    assert.equal((await DARIO('GET', `/api/feedback/${r4.body.id}`)).body.feedback.outcome, 'approvato');
    assert.equal((await DARIO('POST', `/api/feedback/${r4.body.id}/withdraw`, {})).status, 409);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.LINEAR_API_KEY;
    linear._reset();
  }
});
