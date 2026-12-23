// ALM2-221: operai senza password Microsoft. QR unico → «Chi sei?» → PIN → conferma di amministratori/HR → telefono collegato.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, readConfig } = require('../server');
const { createDb } = require('../lib/db');
const { hashPin, checkPin } = require('../routes/entra');

let server, base, db, gov, DANTE, ANNA, codice;

async function login(email) {
  const res = await fetch(`${base}/auth/dev-login?email=${email}`, { redirect: 'manual' });
  return res.headers.get('set-cookie').split(';')[0];
}
const as = cookie => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, 'X-Alma': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
// un telefono: tiene i suoi cookie tra una chiamata e l'altra
function phone(ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)') {
  const jar = new Map();
  const call = async (method, path, body, { redirect = 'follow' } = {}) => {
    const res = await fetch(base + path, {
      method, redirect,
      headers: { 'user-agent': ua, cookie: [...jar].map(([k, x]) => `${k}=${x}`).join('; '), ...(method === 'GET' ? {} : { 'X-Alma': '1' }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i), x = kv.slice(i + 1);
      if (!x || /Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, x);
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
  return { call, jar };
}

before(async () => {
  db = await createDb({});
  ({ gov } = await createApp(readConfig({ DEV_LOGIN: '1', PORT: '0', ADMIN_EMAILS: 'dante@almacis.it' }), { db, pushSender: async () => {} }).then(r => { const { app } = r; server = app.listen(0); return r; }));
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.query(`INSERT INTO org_people (oid, name, email, job_title, department, qualifica) VALUES
    ('boss:1', 'Rossi Mario', 'mario.rossi@almacis.it', 'Operaio', 'Cantiere Ferentino', 'Oq'),
    ('boss:2', 'Rossi Marco', 'marco.rossi@almacis.it', 'Operaio specializzato', 'Squadra reti', 'Os'),
    ('boss:3', 'Rossini Giulia', 'giulia.rossini@almacis.it', 'Impiegata', 'Amministrazione', 'It'),
    ('boss:4', 'Bianchi Luca', 'luca.bianchi@almacis.it', 'Operaio', 'Squadra reti', 'Oq'),
    ('boss:5', 'Verdi Anna', 'anna@almacis.it', 'HR', 'Personale', 'It')`);
  await gov.reload();
  DANTE = as(await login('dante@almacis.it'));
  ANNA = as(await login('anna@almacis.it'));
  const r = await DANTE('GET', '/api/accessi');
  assert.equal(r.status, 200);
  codice = new URL(r.body.qr.url).searchParams.get('c');
  assert.ok(codice);
  assert.match(r.body.qr.svg, /<svg/);
});
after(async () => { server?.close(); await db?.close(); });

test('PIN: si salva solo con scrypt e si controlla', () => {
  const h = hashPin('1234');
  assert.match(h, /^s1\$/);
  assert.equal(checkPin('1234', h), true);
  assert.equal(checkPin('1235', h), false);
  assert.equal(checkPin('1234', 'rotto'), false);
});

test('«Chi sei?»: serve il codice del QR e si vedono solo gli operai', async () => {
  const p = phone();
  assert.equal((await p.call('GET', '/entra/api/cerca?q=ross')).status, 403);
  assert.equal((await p.call('GET', '/entra/api/cerca?c=sbagliato&q=ross')).status, 403);
  const r = await p.call('GET', `/entra/api/cerca?c=${codice}&q=ross`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map(x => x.name).sort(), ['Rossi Marco', 'Rossi Mario']); // Giulia è impiegata
  assert.equal(r.body[0].entrato, null);
  assert.equal((await p.call('GET', `/entra/api/cerca?c=${codice}&q=r`)).body.length, 0); // almeno 2 lettere
  const st = await p.call('GET', `/entra/api/stato?c=${codice}`);
  assert.equal(st.body.codice_ok, true);
  assert.equal(st.body.persona, null);
});

test('la pagina /entra, il manifest con il codice e /app senza sessione', async () => {
  const p = phone();
  const pg = await p.call('GET', '/entra');
  assert.equal(pg.status, 200);
  assert.match(pg.body, /entra\.js/);
  assert.doesNotMatch(pg.body, /webmanifest\?c=/);
  const conCodice = await p.call('GET', `/entra?c=${codice}`);
  assert.ok(conCodice.body.includes(`/entra/manifest.webmanifest?c=${codice}`)); // già nell'HTML: l'icona sulla Home tiene il codice
  assert.equal((await p.call('GET', '/entra', undefined, { redirect: 'manual' })).headers.get('location'), `/entra?c=${codice}`);
  assert.equal((await phone().call('GET', '/entra?c=sbagliato')).status, 200);
  const m = await p.call('GET', `/entra/manifest.webmanifest?c=${codice}`);
  assert.equal((typeof m.body === 'string' ? JSON.parse(m.body) : m.body).start_url, `/entra?c=${codice}`);
  const app = await p.call('GET', '/app', undefined, { redirect: 'manual' });
  assert.match(app.headers.get('location'), /auth\/login/); // telefono mai entrato: come oggi
});

test('richiesta, conferma dell\'HR e il telefono entra da solo, solo nella versione operai', async () => {
  const p = phone();
  assert.equal((await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:1', pin: '12a4' })).status, 400);
  assert.equal((await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:3', pin: '1234' })).status, 404); // non è operaia
  const r = await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:1', pin: '2580' });
  assert.equal(r.status, 201);
  let st = await p.call('GET', '/entra/api/stato');
  assert.equal(st.body.richiesta.stato, 'attesa');

  // Anna non è amministratrice né HR
  assert.equal((await ANNA('GET', '/api/accessi')).status, 403);
  const list = await DANTE('GET', '/api/accessi');
  const req = list.body.richieste.find(x => x.email === 'mario.rossi@almacis.it');
  assert.equal(req.device, 'iPhone');
  assert.equal(req.sub, 'Cantiere Ferentino');
  assert.equal((await DANTE('POST', `/api/accessi/${req.id}/conferma`)).status, 200);

  st = await p.call('GET', '/entra/api/stato');
  assert.equal(st.body.entrato, true);
  assert.ok(p.jar.has('alma_sid'));
  assert.ok(p.jar.has('alma_op'));
  const me = await p.call('GET', '/api/me');
  assert.equal(me.body.email, 'mario.rossi@almacis.it'); // collegato per forza alla persona dell'organigramma
  assert.equal(me.body.via_pin, true);
  assert.equal(me.body.operai, true);
  assert.equal((await p.call('GET', '/api/agora/home')).status, 200);
  assert.equal((await p.call('GET', '/api/projects?all=1')).status, 403); // niente progetti, CRM, HR…
  assert.equal((await p.call('GET', '/api/crm/contatti')).status, 403);
  assert.equal((await p.call('GET', '/api/accessi')).status, 403);

  // esce: il telefono si ricorda di lui e torna a /entra, non a Microsoft
  await p.call('POST', '/auth/logout');
  assert.equal((await p.call('GET', '/app', undefined, { redirect: 'manual' })).headers.get('location'), '/entra');
  assert.equal((await p.call('GET', '/auth/login', undefined, { redirect: 'manual' })).headers.get('location'), '/entra');
  st = await p.call('GET', '/entra/api/stato');
  assert.equal(st.body.persona.name, 'Rossi Mario');
  assert.equal(st.body.persona.nome, 'Mario');

  // rientro con il PIN
  const bad = await p.call('POST', '/entra/api/pin', { pin: '0000' });
  assert.equal(bad.status, 401);
  assert.match(bad.body.error, /4 tentativi/);
  assert.equal((await p.call('POST', '/entra/api/pin', { pin: '2580' })).status, 200);
  assert.equal((await p.call('GET', '/api/me')).body.email, 'mario.rossi@almacis.it');

  // in «Chi sei?» ora risulta entrato; una nuova richiesta per lui non si fa
  const found = await p.call('GET', `/entra/api/cerca?c=${codice}&q=rossi mar`);
  assert.equal(found.body.find(x => x.id === 'boss:1').entrato, 'pin');
  assert.equal((await phone().call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:1', pin: '1402' })).status, 409);
  // da un altro telefono, scegliendosi in «Chi sei?», entra con il PIN
  const altro = phone('Mozilla/5.0 (Linux; Android 14)');
  assert.equal((await altro.call('POST', '/entra/api/pin', { c: codice, id: 'boss:1', pin: '2580' })).status, 200);
});

test('5 PIN sbagliati bloccano; «Azzera PIN» scollega i telefoni e si ricomincia', async () => {
  const p = phone();
  await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:2', pin: '1357' });
  const id = (await DANTE('GET', '/api/accessi')).body.richieste.find(x => x.email === 'marco.rossi@almacis.it').id;
  await DANTE('POST', `/api/accessi/${id}/conferma`);
  await p.call('GET', '/entra/api/stato');
  await p.call('POST', '/auth/logout');
  for (let i = 0; i < 4; i++) assert.equal((await p.call('POST', '/entra/api/pin', { pin: '9999' })).status, 401);
  assert.equal((await p.call('POST', '/entra/api/pin', { pin: '9999' })).status, 423);
  assert.equal((await p.call('POST', '/entra/api/pin', { pin: '1357' })).status, 423); // bloccato anche col PIN giusto

  const u = (await DANTE('GET', '/api/accessi')).body.con_pin.find(x => x.email === 'marco.rossi@almacis.it');
  assert.equal(u.bloccato, true);
  assert.equal((await DANTE('POST', `/api/accessi/pin/${u.id}/azzera`)).status, 200);
  assert.equal((await p.call('POST', '/entra/api/pin', { pin: '1357' })).status, 404); // niente PIN: rifà «Chi sei?»
  assert.equal((await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:2', pin: '2468' })).status, 201);
});

test('due richieste per la stessa persona: si sceglie il telefono; «Conferma tutti» le salta', async () => {
  const a = phone(), b = phone('Mozilla/5.0 (Linux; Android 14)'), c = phone();
  await a.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:4', pin: '1402' });
  await b.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:4', pin: '2806' });
  const list = (await DANTE('GET', '/api/accessi')).body.richieste;
  const luca = list.filter(x => x.email === 'luca.bianchi@almacis.it');
  assert.equal(luca.length, 2);
  assert.ok(luca.every(x => x.doppia));
  const tutti = await DANTE('POST', '/api/accessi/conferma-tutti');
  assert.ok(tutti.body.saltate >= 2);
  assert.equal((await DANTE('POST', `/api/accessi/${luca[0].id}/conferma`)).status, 409);
  const lucaB = luca.find(x => x.device === 'Android');
  assert.equal((await DANTE('POST', `/api/accessi/${lucaB.id}/conferma`, { scelta: true })).status, 200);
  assert.equal((await b.call('GET', '/entra/api/stato')).body.entrato, true);
  const sa = await a.call('GET', '/entra/api/stato');
  assert.equal(sa.body.richiesta.stato, 'rifiutata');
  assert.equal(sa.body.entrato, undefined);
  // «Ho sbagliato nome»
  assert.equal((await a.call('DELETE', '/entra/api/richiesta')).status, 200);
  assert.equal((await a.call('GET', '/entra/api/stato')).body.richiesta, null);
  void c;
});

test('l\'HR conferma come gli amministratori; un QR nuovo spegne il vecchio', async () => {
  // Anna con il ruolo HR dato a mano (Impostazioni › Ruoli)
  await db.query("INSERT INTO role_assignments (email, role_key) VALUES ('anna@almacis.it', 'hr')");
  await gov.reload();
  assert.equal((await ANNA('GET', '/api/accessi')).status, 200);
  const old = codice;
  const r = await ANNA('POST', '/api/accessi/codice');
  codice = new URL(r.body.url).searchParams.get('c');
  assert.notEqual(codice, old);
  assert.equal((await phone().call('GET', `/entra/api/cerca?c=${old}&q=ross`)).status, 403);
  assert.equal((await phone().call('GET', `/entra/api/cerca?c=${codice}&q=ross`)).status, 200);
});

test('PIN banali rifiutati; tentativi contemporanei non superano i 5', async () => {
  const p = phone();
  for (const pin of ['0000', '1234', '4321', '7890']) {
    const r = await p.call('POST', '/entra/api/richiesta', { c: codice, id: 'boss:2', pin });
    assert.equal(r.status, 400, pin);
    assert.equal(r.body.code, 'facile');
  }
  // Mario (PIN 2580): 12 PIN sbagliati insieme da telefoni diversi
  const rs = await Promise.all([...Array(12)].map((_, i) => phone().call('POST', '/entra/api/pin', { c: codice, id: 'boss:1', pin: String(6100 + i) })));
  assert.equal(rs.filter(r => r.status === 401).length, 4);
  assert.equal(rs.filter(r => r.status === 423).length, 8);
  assert.equal((await phone().call('POST', '/entra/api/pin', { c: codice, id: 'boss:1', pin: '2580' })).status, 423);
});

test('in sala sulla stessa rete: 200 telefoni in attesa e 60 accessi Microsoft non si bloccano', async () => {
  const st = [];
  for (let i = 0; i < 14; i++) st.push(...await Promise.all([...Array(50)].map(() => phone().call('GET', `/entra/api/stato?c=${codice}`))));
  assert.ok(st.every(r => r.status === 200));
  const ms = await Promise.all([...Array(60)].map(() => phone().call('GET', '/auth/login?returnTo=/app', undefined, { redirect: 'manual' })));
  assert.ok(ms.every(r => r.status !== 429));
});

test('col PIN si aprono Occhi aperti e le preferenze degli avvisi, e HR Point senza Microsoft', async () => {
  const p = phone();
  const luca = (await DANTE('GET', '/api/accessi')).body.con_pin.find(x => x.email === 'luca.bianchi@almacis.it');
  assert.equal((await p.call('POST', '/entra/api/pin', { c: codice, id: 'boss:4', pin: '2806' })).status, 200);
  assert.notEqual((await p.call('GET', '/api/occhi-aperti')).body?.code, 'operai');
  assert.equal((await p.call('GET', '/api/notifiche/preferenze')).status, 200);
  const { rows: [anna] } = await db.query("SELECT id FROM users WHERE email = 'anna@almacis.it'");
  const { rows: [t] } = await db.query("INSERT INTO hr_point_types (name, hr_user_id, minutes) VALUES ('Busta paga', $1, 30) RETURNING id", [anna.id]);
  for (let d = 1; d <= 5; d++) await db.query("INSERT INTO hr_point_hours (user_id, weekday, start_hm, end_hm) VALUES ($1, $2, '09:00', '11:00')", [anna.id, d]);
  let slot, week = new Date();
  for (let i = 0; i < 6 && !slot; i++, week = new Date(+week + 7 * 864e5)) {
    const r = await p.call('GET', `/api/hr-point/slots?type=${t.id}&week=${week.toISOString().slice(0, 10)}`);
    assert.equal(r.status, 200); // il calendario dell'incaricato non risponde (niente Microsoft nei test): restano le sue ore
    slot = r.body.days.flatMap(x => x.slots).find(x => x.free);
  }
  const b = await p.call('POST', '/api/hr-point/bookings', { type_id: t.id, start: slot.start });
  assert.equal(b.status, 201);
  assert.equal((await p.call('DELETE', `/api/hr-point/bookings/${b.body.id}`)).status, 200);
  assert.ok(luca);
});
