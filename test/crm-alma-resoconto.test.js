// ALM2-151/155: «Porta nel CRM con Alma». Alma legge un incontro (crm_incontro) o un'email (crm_email) del CRM e
// propone la nota: per un incontro la nota va sull'incontro (proponi_nota_crm con incontro=ID). Claude è finto.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');

let server, base, db, D;
const ADMIN = 'direzione@almacis.it';
const queue = [];
async function fakeClaude(params) {
  const next = queue.shift();
  if (!next) throw new Error('coda del Claude finto vuota');
  return { role: 'assistant', usage: { input_tokens: 100, output_tokens: 10 }, ...next(params) };
}
const toolUse = (name, input) => () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `toolu_${name}_${queue.length}`, name, input }] });
const say = text => () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const lastResult = params => JSON.parse(params.messages[params.messages.length - 1].content.find(b => b.type === 'tool_result').content);

before(async () => {
  db = await createDb({});
  const out = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: ADMIN }), { db, crmFetchEvents: async () => [], assistantClient: fakeClaude });
  server = out.app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/auth/dev-login?email=${ADMIN}`, { redirect: 'manual' });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  D = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
});
after(async () => { server?.close(); await db?.close(); });

test('incontro: Alma lo legge, propone la nota sull\'incontro, conferma e annulla', async () => {
  const asa = (await D('GET', '/api/crm/asa')).body;
  const s = await D('POST', '/api/crm/subjects', { name: 'Poseidongroup', roles: ['cliente'], asa: [(asa.asa || asa)[0].key] });
  assert.equal(s.status, 201);
  const m = await D('POST', `/api/crm/subjects/${s.body.id}/meetings/registra`, { title: 'Sopralluogo Ortona', start: '2026-12-12T10:00', note: 'Prima nota' });
  assert.equal(m.status, 201);
  const mid = m.body.id || m.body.meeting_id;
  queue.push(toolUse('crm_incontro', { incontro: mid }), params => {
    const r = lastResult(params);
    assert.equal(r.titolo, 'Sopralluogo Ortona');
    assert.deepEqual(r.aziende.map(a => a.nome), ['Poseidongroup']);
    assert.match(r.note_salvate[0].testo, /Prima nota/); // testo scritto da persone: tra ⟪ ⟫
    return toolUse('proponi_nota_crm', { azienda: 'Poseidongroup', incontro: mid, testo: 'Offerta FV entro gennaio.' })();
  }, say('Ecco cosa propongo.'));
  const r = await D('POST', '/api/alma/chat', { text: `Porta nel CRM l'incontro «Sopralluogo Ortona» (incontro ${mid}).` });
  assert.equal(r.status, 200);
  const p = r.body.proposals?.[0];
  assert.match(p.title, /^Nota sull'incontro · Poseidongroup/);
  const ok = await D('POST', `/api/alma/azioni/${p.id}/conferma`);
  assert.equal(ok.status, 200);
  assert.match(ok.body.reply, /nota salvata sull'incontro «Sopralluogo Ortona»/);
  const notes = (await D('GET', `/api/crm/meetings/${mid}`)).body.notes.map(n => n.body);
  assert.ok(notes.includes('Offerta FV entro gennaio.'));
  assert.equal((await D('POST', `/api/alma/azioni/${p.id}/disfa`)).status, 200);
  assert.ok(!(await D('GET', `/api/crm/meetings/${mid}`)).body.notes.some(n => n.body === 'Offerta FV entro gennaio.'));
});

test('email: Alma la legge con mittente, collegamenti e testo', async () => {
  const sid = (await db.query("SELECT id FROM crm_subjects WHERE name = 'Poseidongroup'")).rows[0].id;
  const { rows: [e] } = await db.query(`INSERT INTO crm_emails (internet_message_id, subject, from_name, from_address, to_list, sent_at, body_text)
    VALUES ('<m1@x>', 'Fotovoltaico capannone B', 'Luca Ferri', 'luca.ferri@poseidongroup.it', '[{"name":"Enrico","address":"e@almacis.it"}]', '2026-12-11T09:00:00Z', 'Vi chiediamo un''offerta entro il 30 gennaio.') RETURNING id`);
  await db.query('INSERT INTO crm_email_links (email_id, subject_id) VALUES ($1, $2)', [e.id, sid]);
  assert.deepEqual((await D('GET', `/api/crm/emails/${e.id}`)).body.links.map(l => l.subject_name), ['Poseidongroup']);
  queue.push(toolUse('crm_email', { email: e.id }), params => {
    const r = lastResult(params);
    assert.match(r.oggetto, /Fotovoltaico capannone B/);
    assert.match(r.da, /Luca Ferri/);
    assert.equal(r.aziende[0].id, sid);
    assert.match(r.testo, /30 gennaio/);
    return say('Ok.')();
  });
  assert.equal((await D('POST', '/api/alma/chat', { text: `Porta nel CRM l'email (email ${e.id}).` })).status, 200);
});
