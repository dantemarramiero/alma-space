// Persone del team: chi ha già fatto accesso, più i colleghi aggiunti dalla rubrica Microsoft.
// Ognuno ha un profilo dell'intranet: foto, presentazione e i suoi post.
const { HttpError, v } = require('../lib/http');
const { graph } = require('../lib/graph');
const { checkOwnMedia } = require('../lib/media');

// handle = parte dell'email prima della chiocciola, usata per le @menzioni.
const USER_COLS = "u.id, u.email, u.name, u.job_title, split_part(u.email, '@', 1) AS handle, u.avatar_id, u.bio, u.last_login IS NOT NULL AS active";

function registerUsers(app, { db, auth, isAdmin, softwareAccess, fleet, energyAccess, crmAccess, gov, postaVoce, build }) {
  const getUser = async id => (await db.query(`SELECT ${USER_COLS} FROM users u WHERE u.id = $1`, [id])).rows[0];

  app.get('/api/me', async (req, res) => {
    res.json({ ...(await getUser(req.user.id)), microsoft: auth.msConfigured, is_admin: isAdmin(req), privacy: req.privacy || null,
      build: build || null, // ALM2-222: la versione pubblicata, per accorgersi di una pagina rimasta di un deploy vecchio
      software: softwareAccess ? await softwareAccess.canUse(req) : isAdmin(req),
      fleet_manager: fleet ? await fleet.isManager(req) : false,
      energy: energyAccess ? await energyAccess.canUse(req) : false,
      crm: crmAccess ? await crmAccess.canUse(req) : false,
      procurement: (crmAccess ? await crmAccess.canUse(req) : false) && require('../lib/procurement').canSee(req.user.email), // Acquisti: per ora solo Dante (ALM2-81)
      hqse: require('../lib/hqse').canSee(req.user.email, isAdmin(req)), // HQSE (ALM2-98): gli amministratori e chi sta in HQSE_UTENTI (per ora Dante)
      occhi: require('../lib/occhi-aperti').gestisce(req, { gov, isAdmin }), // ALM2-225: chi riceve le segnalazioni di Occhi aperti
      hr: gov ? gov.roleOf(req.user.email).key === 'hr' : false,
      ruolo_hr: gov ? gov.roleOf(req.user.email).key : null, // direzione e cfo vedono revisione e avanzamento (Fase 5)
      qhse: gov ? gov.roleOf(req.user.email).key === 'qhse' : false,
      onboarding: Boolean((await db.query("SELECT 1 FROM hr_onboardings WHERE email = $1 AND stato = 'aperto' LIMIT 1", [req.user.email.toLowerCase()]).catch(() => ({ rows: [] }))).rows.length),
      onb_team: Boolean((await db.query("SELECT 1 FROM hr_onboardings WHERE (resp_email = $1 OR buddy_email = $1) AND stato = 'aperto' LIMIT 1", [req.user.email.toLowerCase()]).catch(() => ({ rows: [] }))).rows.length),
      hr_on: require('../lib/moduli').visible('hr', isAdmin(req)), // HR acceso da Impostazioni › Moduli (prima HR_ATTIVO)
      moduli: require('../lib/moduli').states(), // ALM2-171: { chiave: 'on' | 'adm' | 'off' }
      // ALM2-160: Agorà operai sul telefono; ALM2-221: chi entra col PIN vede sempre la versione operai
      operai: Boolean(req.user.via_pin) || await require('../lib/operai').isOperaio(db, gov, req.user.email).catch(() => false),
      via_pin: Boolean(req.user.via_pin),
      consenso: await require('./foto-anno').haConsenso(db, req.user.id), // ALM2-202: termini e privacy accettati al primo accesso
      posta_voce: postaVoce ? postaVoce.canUse(req) : false });
  });

  app.patch('/api/me', async (req, res) => {
    const b = req.body || {};
    const bio = v.text(b.bio, 'presentazione', { max: 300 });
    const avatarId = v.int(b.avatar_id, 'foto', { min: 1, nullable: true });
    if (avatarId) await checkOwnMedia(db, [avatarId], req.user.id);
    if (bio !== undefined) await db.query('UPDATE users SET bio = $2 WHERE id = $1', [req.user.id, bio]);
    if (avatarId !== undefined) await db.query('UPDATE users SET avatar_id = $2 WHERE id = $1', [req.user.id, avatarId]);
    res.json({ ...(await getUser(req.user.id)), microsoft: auth.msConfigured, is_admin: isAdmin(req) });
  });

  app.get('/api/users', async (_req, res) => {
    // ALM2-228: `in_org` (persona dell'organigramma, non sospesa) e `operaio` servono per scegliere i colleghi a chi,
    // per la privacy, non legge /api/org. Dell'organigramma non esce altro (niente reparto, responsabile o qualifica).
    const { rows } = await db.query(
      `SELECT ${USER_COLS}, u.suspended_at IS NOT NULL AS sospeso, row_to_json(o) AS org
         FROM users u
         LEFT JOIN LATERAL (SELECT x.email, x.job_title, x.department, x.qualifica FROM org_people x
                             WHERE x.oid = u.oid OR lower(x.email) = lower(u.email) ORDER BY (x.oid = u.oid) DESC NULLS LAST LIMIT 1) o ON true
        ORDER BY u.name`);
    const operai = require('../lib/operai');
    const mano = await operai.overrides(db);
    res.json(rows.map(({ sospeso, org, ...u }) => ({ ...u, in_org: Boolean(org) && !sospeso, operaio: Boolean(org) && operai.operaioDi(mano, org) })));
  });

  // Profilo: dati della persona, numeri e griglia dei post.
  app.get('/api/profiles/:id', async (req, res) => {
    const id = v.int(req.params.id, 'persona', { min: 1 });
    const { rows } = await db.query(
      `SELECT ${USER_COLS},
              (SELECT COUNT(*)::int FROM posts p WHERE p.author_id = u.id) AS post_count,
              (SELECT COUNT(*)::int FROM post_likes l JOIN posts p ON p.id = l.post_id WHERE p.author_id = u.id) AS likes_received,
              (SELECT COUNT(*)::int FROM ticket_assignees a JOIN tickets t ON t.id = a.ticket_id WHERE a.user_id = u.id AND t.status <> 'done') AS open_tickets
         FROM users u WHERE u.id = $1`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Persona non trovata');
    const posts = await db.query(
      `SELECT p.id, left(p.body, 200) AS body, p.pinned_at,
              (SELECT json_build_object('id', m.id, 'w', m.width, 'h', m.height) FROM post_media pm JOIN media m ON m.id = pm.media_id
                WHERE pm.post_id = p.id ORDER BY pm.position LIMIT 1) AS cover,
              (SELECT COUNT(*)::int FROM post_media pm WHERE pm.post_id = p.id) AS media_count,
              (SELECT COUNT(*)::int FROM post_likes l WHERE l.post_id = p.id) AS like_count,
              (SELECT COUNT(*)::int FROM post_comments c WHERE c.post_id = p.id) AS comment_count
         FROM posts p WHERE p.author_id = $1 ORDER BY p.id DESC LIMIT 90`, [id]);
    // medaglie del cantiere vinte come autore (anche sulle foto pubblicate da un collega)
    const foto = require('../lib/foto-anno');
    const premi = await foto.medagliePerPost(db);
    for (const x of posts.rows) x.medaglia = premi.get(x.id)?.cantiere || null;
    const medaglie = [...premi].filter(([, m]) => m.autori.includes(id)).map(([post_id, m]) => ({ post_id, cantiere: m.cantiere }));
    res.json({ ...rows[0], posts: posts.rows, medaglie });
  });

  // Cerca nella rubrica del tenant (per assegnare ticket a chi non è ancora entrato).
  app.get('/api/users/directory', async (req, res) => {
    const q = v.text(req.query.q, 'ricerca', { max: 100 }) || '';
    if (q.length < 2) return res.json([]);
    const token = await auth.graphToken(req.user.id);
    const term = q.replace(/"/g, '');
    const data = await graph(token, 'GET',
      `/users?$search=${encodeURIComponent(`"displayName:${term}" OR "mail:${term}"`)}&$select=id,displayName,mail,userPrincipalName,jobTitle&$top=15`,
      { headers: { ConsistencyLevel: 'eventual' } });
    res.json((data.value || [])
      .filter(u => u.mail || u.userPrincipalName)
      .map(u => ({ oid: u.id, name: u.displayName, email: (u.mail || u.userPrincipalName).toLowerCase(), job_title: u.jobTitle })));
  });

  app.post('/api/users', async (req, res) => {
    const b = req.body || {};
    const email = v.text(b.email, 'email', { max: 300, required: true }).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(400, 'Email non valida');
    const name = v.text(b.name, 'nome', { max: 200, required: true });
    const { rows } = await db.query(
      `INSERT INTO users (oid, email, name, job_title) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET oid = COALESCE(users.oid, EXCLUDED.oid) RETURNING id`,
      [v.text(b.oid, 'oid', { max: 100 }) || null, email, name, v.text(b.job_title, 'ruolo', { max: 200 }) || null]);
    res.status(201).json({ id: rows[0].id });
  });
}

module.exports = { registerUsers };
