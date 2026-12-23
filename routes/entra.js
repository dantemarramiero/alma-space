// ALM2-221: gli operai entrano senza la password di Microsoft (canvas operai, tavole 27–33, via di Dante 21/12/2026).
//
// - /entra?c=<codice>: il QR unico della presentazione. Senza il codice giusto «Chi sei?» non mostra nessuno.
// - «Chi sei?»: la persona si sceglie dall'organigramma (solo operai), sceglie un PIN di 4 numeri e aspetta.
// - Un amministratore o l'HR conferma da «Richieste di accesso» (/api/accessi): il telefono che aspettava entra da solo.
//   Il collegamento con la persona è forzato: l'utente prende l'email dell'organigramma (users.email = org_people.email).
// - Poi il telefono resta collegato (sessione via_pin di 180 giorni); se esce, rientra con nome + PIN.
// - Chi entra col PIN usa solo le API della versione operai (pinGuard).
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const { HttpError, v } = require('../lib/http');
const settings = require('../lib/settings');
const operai = require('../lib/operai');
const { rateLimit } = require('../lib/security');
const { givenName } = require('../lib/nome');

const KEY = 'accesso.operai';
const REQ_COOKIE = 'alma_req';
const QR_COOKIE = 'alma_qr'; // il codice del QR inquadrato: resta sul telefono anche se la pagina si riapre senza
const PIN_TRIES = 5;
const OP_COOKIE_DAYS = 365;
const PIN_RE = /^\d{4}$/;

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// PIN: scrypt con sale, «s1$sale$hash»
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `s1$${salt.toString('base64url')}$${crypto.scryptSync(pin, salt, 32).toString('base64url')}`;
}
function checkPin(pin, stored) {
  const [ver, salt, hash] = String(stored || '').split('$');
  if (ver !== 's1' || !salt || !hash) return false;
  const a = crypto.scryptSync(pin, Buffer.from(salt, 'base64url'), 32);
  const b = Buffer.from(hash, 'base64url');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function validPin(pin) {
  const p = String(pin ?? '');
  if (!PIN_RE.test(p)) throw new HttpError(400, 'Il PIN è di 4 numeri');
  return p;
}
// un PIN nuovo non può essere tra i primi che uno prova: 0000, 1111…, 1234, 4321…
const pinFacile = p => /^(\d)\1{3}$/.test(p) || '0123456789012'.includes(p) || '9876543210987'.includes(p);

const deviceOf = ua => {
  const s = String(ua || '');
  if (/iPhone/i.test(s)) return 'iPhone';
  if (/iPad/i.test(s)) return 'iPad';
  if (/Android/i.test(s)) return 'Android';
  return /Mobi/i.test(s) ? 'Telefono' : 'Computer';
};

// Le API che usa la versione operai dell'app. Chi entra col PIN non arriva ad altro (CRM, progetti, HR, impostazioni…).
const PIN_ALLOWED = [
  /^\/me(\/|$)/, /^\/users(\/|$)/, /^\/profiles\//, /^\/badges$/, /^\/welcome(\/|$)/, /^\/agora(\/|$)/,
  /^\/feed(\/|$)/, /^\/posts(\/|$)/, /^\/comments(\/|$)/, /^\/stories(\/|$)/, /^\/media(\/|$)/, /^\/cantieri(\/|$)/,
  /^\/foto-anno(\/|$)/, /^\/consenso$/, /^\/notifications(\/|$)/, /^\/push(\/|$)/, /^\/ideas(\/|$)/, /^\/idee(\/|$)/,
  /^\/hr-point(\/|$)/, /^\/eventi(\/|$)/, /^\/iniziative(\/|$)/, /^\/solidale(\/|$)/, /^\/agora-solidale(\/|$)/,
  /^\/occhi-aperti(\/|$)/, /^\/notifiche\/preferenze$/, /^\/strategy$/, /^\/feedback(\/|$)/, /^\/clima(\/|$)/, /^\/stream$/,
];
function pinGuard(req, _res, next) {
  if (!req.user?.via_pin) return next();
  if (PIN_ALLOWED.some(re => re.test(req.path))) return next();
  if (req.method === 'GET' && req.path === '/org') return next(); // nomi dei colleghi (menzioni, bacheca), come per gli operai con Microsoft
  next(new HttpError(403, 'Questa parte di Alma Space non è nella versione operai', 'operai'));
}

function registerEntra(app, { db, auth, gov, audit, isAdmin, baseUrl, express }) {
  const { sign, unsign, readCookie, setCookie, startSession, OPERAIO_COOKIE } = auth;
  const canManage = req => Boolean(req.user) && (isAdmin(req) || gov?.roleOf(req.user.email)?.key === 'hr');
  const mustManage = req => { if (!canManage(req)) throw new HttpError(403, 'Lo possono fare solo gli amministratori e l\'HR'); };

  // ── il codice del QR ──
  async function codice() {
    const s = await settings.getSetting(db, KEY, null);
    if (s?.codice) return s.codice;
    const c = crypto.randomBytes(6).toString('base64url');
    await settings.saveSetting(db, KEY, { ...(s || {}), codice: c }, null);
    return c;
  }
  const codiceOk = async c => typeof c === 'string' && c.length > 0 && c === await codice();
  const qrUrl = c => `${baseUrl}/entra?c=${encodeURIComponent(c)}`;

  // ── le persone: operai dell'organigramma con email ──
  async function persone() {
    const { rows } = await db.query(`SELECT oid, name, lower(email) AS email, job_title, department, office, qualifica
                                       FROM org_people WHERE email IS NOT NULL AND email <> '' ORDER BY name`);
    const o = await operai.overrides(db);
    return rows.filter(p => !o.no.includes(p.email) && (o.si.includes(p.email) || operai.byRule(p)));
  }
  // chi è già entrato: col PIN (pin_hash) o con Microsoft (oid, che arriva solo dal login Microsoft)
  async function statoUtenti(emails) {
    if (!emails.length) return new Map();
    const { rows } = await db.query(
      `SELECT id, lower(email) AS email, pin_hash IS NOT NULL AS pin, oid IS NOT NULL AS ms, suspended_at IS NOT NULL AS sospeso, pin_bloccato_at IS NOT NULL AS bloccato
         FROM users WHERE lower(email) = ANY($1::text[])`, [emails]);
    return new Map(rows.map(r => [r.email, r]));
  }
  const sub = p => p.department || p.office || '';
  async function personaDa(id) {
    const p = (await persone()).find(x => x.oid === String(id || ''));
    if (!p) throw new HttpError(404, 'Persona non trovata', 'persona');
    return p;
  }

  async function entraConPin(req, res, user) {
    await db.query('UPDATE users SET pin_errori = 0, last_login = now() WHERE id = $1', [user.id]);
    await db.query('UPDATE users SET first_login = now() WHERE id = $1 AND first_login IS NULL', [user.id]);
    await startSession(res, user.id, { viaPin: true });
    setCookie(res, OPERAIO_COOKIE, sign(`u:${user.id}`), OP_COOKIE_DAYS * 86400);
    audit?.log(user.id, 'login', { ip: req.ip, detail: { label: 'PIN' } });
  }
  const operaioDelTelefono = req => {
    const raw = unsign(readCookie(req, OPERAIO_COOKIE));
    const id = /^u:(\d+)$/.exec(raw || '')?.[1];
    return id ? Number(id) : null;
  };

  // ── pagina ──
  const pub = path.join(__dirname, '..', 'orbita');
  // Il codice va nel manifest già nell'HTML: l'iPhone legge il manifest al caricamento, e se lo aggiunge dopo il JavaScript
  // l'icona sulla Home si apre senza codice («Inquadra il QR»).
  app.get('/entra', async (req, res) => {
    if (req.user) return res.redirect('/app');
    const c = String(req.query.c || '');
    if (!c) {
      const visto = readCookie(req, QR_COOKIE);
      if (visto && await codiceOk(visto)) return res.redirect(`/entra?c=${encodeURIComponent(visto)}`);
    }
    const ok = c && await codiceOk(c);
    if (ok) setCookie(res, QR_COOKIE, c, 90 * 86400);
    let html = require('fs').readFileSync(path.join(pub, 'entra.html'), 'utf8');
    if (ok) html = html.replace('href="/entra/manifest.webmanifest"', `href="/entra/manifest.webmanifest?c=${encodeURIComponent(c)}"`);
    res.set('Cache-Control', 'no-store').type('html').send(html);
  });
  // l'app messa sulla Home da qui si apre su /entra con il codice del QR (poi, se c'è la sessione, va da sola a /app)
  app.get('/entra/manifest.webmanifest', (req, res) => {
    const m = JSON.parse(require('fs').readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
    const c = String(req.query.c || '').replace(/[^\w-]/g, '').slice(0, 40);
    m.start_url = c ? `/entra?c=${c}` : '/entra';
    res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify(m));
  });

  // ── API pubbliche della pagina /entra (niente sessione). Tutti in sala dalla stessa rete: limiti larghi per IP ──
  const perMinute = 60 * 1000;
  app.use('/entra/api', rateLimit({ windowMs: perMinute, max: 6000, key: req => req.ip })); // 200 telefoni in attesa sulla stessa rete chiedono lo stato ogni 4-6 secondi
  app.use('/entra/api', (req, _res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Alma') !== '1') return next(new HttpError(403, 'Richiesta non valida'));
    next();
  });
  app.use('/entra/api', express.json({ limit: '10kb' }));
  const pinLimit = rateLimit({ windowMs: perMinute, max: 300, key: req => req.ip, message: 'Troppi tentativi, riprova tra un minuto' });

  // dove siamo: telefono di un operaio già entrato, richiesta in attesa, codice del QR valido
  app.get('/entra/api/stato', async (req, res) => {
    const out = { codice_ok: await codiceOk(req.query.c), persona: null, richiesta: null };
    const uid = operaioDelTelefono(req);
    if (uid) {
      const { rows: [u] } = await db.query('SELECT id, name, lower(email) AS email FROM users WHERE id = $1 AND pin_hash IS NOT NULL AND suspended_at IS NULL', [uid]);
      if (u) {
        const { rows: [p] } = await db.query('SELECT department, office FROM org_people WHERE lower(email) = $1 LIMIT 1', [u.email]);
        out.persona = { name: u.name, nome: givenName(u.name, u.email), sub: p ? sub(p) : '' };
      }
    }
    const tok = unsign(readCookie(req, REQ_COOKIE));
    if (tok) {
      const { rows: [r] } = await db.query('SELECT id, name, email, stato, created_at FROM accesso_richieste WHERE token_hash = $1', [sha(tok)]);
      if (r?.stato === 'confermata') {
        const { rows: [u] } = await db.query('SELECT id FROM users WHERE lower(email) = $1 AND suspended_at IS NULL', [r.email]);
        if (u) {
          await db.query("UPDATE accesso_richieste SET stato = 'usata' WHERE id = $1", [r.id]);
          setCookie(res, REQ_COOKIE, '', 0);
          await entraConPin(req, res, u);
          return res.json({ ...out, entrato: true });
        }
      }
      if (r && ['attesa', 'rifiutata'].includes(r.stato)) out.richiesta = { stato: r.stato, name: r.name, created_at: r.created_at };
    }
    res.json(out);
  });

  // «Chi sei?»: solo con il codice del QR, solo operai, almeno 2 lettere, al massimo 8 nomi
  app.get('/entra/api/cerca', async (req, res) => {
    if (!(await codiceOk(req.query.c))) throw new HttpError(403, 'Inquadra di nuovo il QR', 'codice');
    const q = norm(req.query.q).slice(0, 60);
    if (q.length < 2) return res.json([]);
    const parts = q.split(' ');
    const found = (await persone()).filter(p => { const n = norm(p.name); return parts.every(w => n.split(' ').some(x => x.startsWith(w))); }).slice(0, 8);
    const st = await statoUtenti(found.map(p => p.email));
    res.json(found.filter(p => !st.get(p.email)?.sospeso).map(p => {
      const u = st.get(p.email);
      return { id: p.oid, name: p.name, nome: givenName(p.name, p.email), sub: sub(p), entrato: u?.pin ? 'pin' : u?.ms ? 'microsoft' : null };
    }));
  });

  // la richiesta: persona + PIN; il telefono tiene un segreto nel cookie e aspetta la conferma
  app.post('/entra/api/richiesta', async (req, res) => {
    if (!(await codiceOk(req.body?.c))) throw new HttpError(403, 'Inquadra di nuovo il QR', 'codice');
    const p = await personaDa(req.body?.id);
    const pin = validPin(req.body?.pin);
    if (pinFacile(pin)) throw new HttpError(400, 'PIN troppo facile da indovinare: scegline un altro', 'facile');
    const u = (await statoUtenti([p.email])).get(p.email);
    if (u?.sospeso) throw new HttpError(403, 'Il tuo accesso è sospeso: parla con l\'HR');
    if (u?.pin) throw new HttpError(409, 'Sei già entrato: usa il tuo PIN', 'entrato');
    const tok = crypto.randomBytes(24).toString('base64url');
    // un telefono, una richiesta: quella vecchia dello stesso telefono si annulla
    const old = unsign(readCookie(req, REQ_COOKIE));
    if (old) await db.query("UPDATE accesso_richieste SET stato = 'annullata' WHERE token_hash = $1 AND stato = 'attesa'", [sha(old)]);
    await db.query('INSERT INTO accesso_richieste (email, name, token_hash, pin_hash, device) VALUES ($1, $2, $3, $4, $5)',
      [p.email, p.name, sha(tok), hashPin(pin), deviceOf(req.get('user-agent'))]);
    setCookie(res, REQ_COOKIE, sign(tok), 30 * 86400);
    audit?.log(null, 'accesso_richiesta', { ip: req.ip, detail: { target: p.email } });
    res.status(201).json({ ok: true, name: p.name });
  });

  // «Ho sbagliato nome»
  app.delete('/entra/api/richiesta', async (req, res) => {
    const tok = unsign(readCookie(req, REQ_COOKIE));
    if (tok) await db.query("UPDATE accesso_richieste SET stato = 'annullata' WHERE token_hash = $1 AND stato IN ('attesa', 'rifiutata')", [sha(tok)]);
    setCookie(res, REQ_COOKIE, '', 0);
    res.json({ ok: true });
  });

  // rientro: la persona di questo telefono (cookie) oppure quella scelta in «Chi sei?» (con il codice del QR)
  app.post('/entra/api/pin', pinLimit, async (req, res) => {
    const pin = validPin(req.body?.pin);
    let email;
    if (req.body?.id) {
      if (!(await codiceOk(req.body?.c))) throw new HttpError(403, 'Inquadra di nuovo il QR', 'codice');
      email = (await personaDa(req.body.id)).email;
    } else {
      const uid = operaioDelTelefono(req);
      if (!uid) throw new HttpError(400, 'Scegli prima chi sei', 'persona');
      email = (await db.query('SELECT lower(email) AS email FROM users WHERE id = $1', [uid])).rows[0]?.email;
    }
    const { rows: [u] } = await db.query(
      `SELECT id, pin_hash, pin_errori, pin_bloccato_at IS NOT NULL AS bloccato, suspended_at IS NOT NULL AS sospeso
         FROM users WHERE lower(email) = $1`, [email || '']);
    if (!u?.pin_hash) throw new HttpError(404, 'Non hai ancora un PIN: rifai «Chi sei?»', 'nopin');
    if (u.sospeso) throw new HttpError(403, 'Il tuo accesso è sospeso: parla con l\'HR');
    if (u.bloccato) throw new HttpError(423, 'PIN bloccato dopo 5 tentativi: chiedi all\'HR di azzerarlo', 'bloccato');
    // il tentativo si conta prima di guardare il PIN, in un colpo solo: tentativi contemporanei non ne guadagnano altri
    const { rows: [t] } = await db.query(
      `UPDATE users SET pin_errori = pin_errori + 1, pin_bloccato_at = CASE WHEN pin_errori + 1 > ${PIN_TRIES} THEN now() ELSE NULL END
        WHERE id = $1 AND pin_bloccato_at IS NULL RETURNING pin_errori`, [u.id]);
    const errori = t ? t.pin_errori : PIN_TRIES + 1;
    if (errori > PIN_TRIES) throw new HttpError(423, 'PIN bloccato dopo 5 tentativi: chiedi all\'HR di azzerarlo', 'bloccato');
    if (!checkPin(pin, u.pin_hash)) {
      if (errori >= PIN_TRIES) await db.query('UPDATE users SET pin_bloccato_at = now() WHERE id = $1', [u.id]);
      audit?.log(u.id, 'login_refused', { ip: req.ip, detail: { label: 'PIN sbagliato' } });
      if (errori >= PIN_TRIES) throw new HttpError(423, 'PIN bloccato dopo 5 tentativi: chiedi all\'HR di azzerarlo', 'bloccato');
      const left = PIN_TRIES - errori;
      throw new HttpError(401, `PIN sbagliato: ${left === 1 ? 'ti resta 1 tentativo' : `ti restano ${left} tentativi`}`, 'pin');
    }
    await entraConPin(req, res, u);
    res.json({ ok: true });
  });

  // «Non sei tu?»: il telefono dimentica la persona
  app.post('/entra/api/dimentica', (_req, res) => {
    setCookie(res, OPERAIO_COOKIE, '', 0);
    res.json({ ok: true });
  });

  // ── Richieste di accesso: amministratori e HR (tavola 32) ──
  app.get('/api/accessi', async (req, res) => {
    mustManage(req);
    const c = await codice();
    const { rows } = await db.query(
      `SELECT r.id, r.name, r.email, r.device, r.created_at, o.department, o.office, o.job_title, o.qualifica
         FROM accesso_richieste r LEFT JOIN LATERAL (SELECT * FROM org_people p WHERE lower(p.email) = r.email LIMIT 1) o ON true
        WHERE r.stato = 'attesa' ORDER BY r.created_at`);
    const per = new Map();
    for (const r of rows) per.set(r.email, (per.get(r.email) || 0) + 1);
    const { rows: [n] } = await db.query(
      `SELECT count(*)::int AS oggi FROM accesso_richieste WHERE stato IN ('confermata', 'usata') AND decided_at >= date_trunc('day', now())`);
    const { rows: pinUsers } = await db.query(
      `SELECT u.id, u.name, lower(u.email) AS email, u.pin_bloccato_at IS NOT NULL AS bloccato,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.via_pin AND s.expires_at > now()) AS telefoni
         FROM users u WHERE u.pin_hash IS NOT NULL ORDER BY u.name`);
    res.json({
      richieste: rows.map(r => ({ id: r.id, name: r.name, email: r.email, device: r.device, created_at: r.created_at,
        sub: r.department || r.office || '', ruolo: r.job_title || '', doppia: per.get(r.email) > 1 })),
      attesa: rows.length, entrati_oggi: n.oggi, con_pin: pinUsers,
      qr: { url: qrUrl(c), svg: await QRCode.toString(qrUrl(c), { type: 'svg', margin: 1, color: { dark: '#2C2C2C', light: '#FFFFFF' } }) },
    });
  });

  async function conferma(req, id, { scelta = false } = {}) {
    const { rows: [r] } = await db.query("SELECT * FROM accesso_richieste WHERE id = $1 AND stato = 'attesa'", [id]);
    if (!r) throw new HttpError(404, 'Richiesta non trovata o già decisa');
    const { rows: altre } = await db.query("SELECT id FROM accesso_richieste WHERE email = $1 AND stato = 'attesa' AND id <> $2", [r.email, r.id]);
    if (altre.length && !scelta) throw new HttpError(409, `Ci sono ${altre.length + 1} richieste per ${r.name}: scegli quale telefono è il suo`, 'doppia');
    const { rows: [p] } = await db.query('SELECT name, job_title FROM org_people WHERE lower(email) = $1 LIMIT 1', [r.email]);
    const { rows: [u] } = await db.query(
      `INSERT INTO users (email, name, job_title, pin_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, pin_errori = 0, pin_bloccato_at = NULL
       RETURNING id, suspended_at IS NOT NULL AS sospeso`, [r.email, p?.name || r.name, p?.job_title || null, r.pin_hash]);
    if (u.sospeso) throw new HttpError(409, `${r.name} è sospeso: riattivalo prima in Impostazioni › Utenti`);
    await db.query("UPDATE accesso_richieste SET stato = 'confermata', decided_at = now(), decided_by = $2 WHERE id = $1", [r.id, req.user.id]);
    if (altre.length) await db.query("UPDATE accesso_richieste SET stato = 'rifiutata', decided_at = now(), decided_by = $2 WHERE id = ANY($1::int[])", [altre.map(a => a.id), req.user.id]);
    audit?.log(req.user.id, 'accesso_confermato', { ip: req.ip, detail: { target: r.email } });
    return r;
  }

  app.post('/api/accessi/:id/conferma', async (req, res) => {
    mustManage(req);
    const r = await conferma(req, v.int(req.params.id, 'richiesta', { min: 1 }), { scelta: req.body?.scelta === true });
    res.json({ ok: true, name: r.name });
  });

  app.post('/api/accessi/:id/rifiuta', async (req, res) => {
    mustManage(req);
    const id = v.int(req.params.id, 'richiesta', { min: 1 });
    const { rowCount } = await db.query("UPDATE accesso_richieste SET stato = 'rifiutata', decided_at = now(), decided_by = $2 WHERE id = $1 AND stato = 'attesa'", [id, req.user.id]);
    if (!rowCount) throw new HttpError(404, 'Richiesta non trovata o già decisa');
    res.json({ ok: true });
  });

  // «Conferma tutti quelli in sala»: salta le richieste doppie
  app.post('/api/accessi/conferma-tutti', async (req, res) => {
    mustManage(req);
    const { rows } = await db.query("SELECT id, email FROM accesso_richieste WHERE stato = 'attesa' ORDER BY created_at");
    const per = new Map();
    for (const r of rows) per.set(r.email, (per.get(r.email) || 0) + 1);
    let confermate = 0, saltate = 0;
    for (const r of rows) {
      if (per.get(r.email) > 1) { saltate++; continue; }
      try { await conferma(req, r.id); confermate++; } catch { saltate++; }
    }
    res.json({ confermate, saltate });
  });

  // nuovo codice del QR: il vecchio QR non funziona più
  app.post('/api/accessi/codice', async (req, res) => {
    mustManage(req);
    const s = await settings.getSetting(db, KEY, null);
    await settings.saveSetting(db, KEY, { ...(s || {}), codice: crypto.randomBytes(6).toString('base64url') }, req.user.id);
    res.json({ url: qrUrl(await codice()) });
  });

  // «Azzera PIN»: PIN dimenticato, bloccato o telefono cambiato. Scollega anche i telefoni entrati col PIN.
  app.post('/api/accessi/pin/:userId/azzera', async (req, res) => {
    mustManage(req);
    const id = v.int(req.params.userId, 'persona', { min: 1 });
    const { rows: [u] } = await db.query('UPDATE users SET pin_hash = NULL, pin_errori = 0, pin_bloccato_at = NULL WHERE id = $1 RETURNING name, email', [id]);
    if (!u) throw new HttpError(404, 'Persona non trovata');
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND via_pin', [id]);
    audit?.log(req.user.id, 'pin_azzerato', { ip: req.ip, detail: { target: u.email } });
    res.json({ ok: true });
  });
}

module.exports = { registerEntra, pinGuard, hashPin, checkPin, PIN_ALLOWED };
