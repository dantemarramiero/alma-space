// Organigramma letto da Microsoft 365: persone del tenant con ruolo, reparto, sede e responsabile diretto.
// La lettura da Graph (permesso delegato User.Read.All) si fa con «Aggiorna da Microsoft», da Impostazioni →
// Organigramma e ogni notte alle 3 (routes/impostazioni.js); si salva in org_people, così la pagina si apre subito e
// funziona anche se Graph è lento.
const { HttpError } = require('../lib/http');
const { graphAll } = require('../lib/graph');
const { proposeFor } = require('../lib/software-proposals');

const SELECT = 'id,displayName,mail,userPrincipalName,jobTitle,department,officeLocation,accountEnabled,userType';

// Solo persone: account attivi, membri del tenant (non ospiti), con una casella di posta.
function isPerson(u) {
  return u.accountEnabled !== false && u.userType !== 'Guest' && Boolean(u.mail);
}

// Legge l'organigramma con il token Microsoft di actorId e lo salva (chi non c'è più esce). Poi ricarica i ruoli.
async function syncOrg({ db, auth, notifier, gov, actorId }) {
  const token = await auth.graphToken(actorId);
  let list;
  try {
    list = await graphAll(token, `/users?$select=${SELECT}&$expand=manager($select=id)&$top=999`, { max: 20000 });
  } catch (err) {
    if (err.status === 403) {
      throw new HttpError(403, 'Microsoft non concede la lettura dell\'organigramma: serve il permesso User.Read.All con consenso amministratore', 'org_permission');
    }
    throw err;
  }
  const people = list.filter(isPerson);
  const ids = new Set(people.map(u => u.id));
  // persone nuove: a chi ha un pacchetto per il suo ruolo nasce una proposta di software per il team IT
  // (al primo aggiornamento, con l'organigramma vuoto, nessuno è «nuovo»)
  const before = new Set((await db.query('SELECT oid FROM org_people')).rows.map(r => r.oid));
  const fresh = before.size ? [...ids].filter(id => !before.has(id)) : [];
  const withManager = people.filter(u => u.manager?.id && ids.has(u.manager.id)).length;
  await db.tx(async q => {
    for (const u of people) {
      const manager = u.manager?.id && ids.has(u.manager.id) ? u.manager.id : null;
      await q.query(
        `INSERT INTO org_people (oid, name, email, job_title, department, office, manager_oid, synced_at)
         VALUES ($1, $2, lower($3), $4, $5, $6, $7, now())
         ON CONFLICT (oid) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, job_title = EXCLUDED.job_title,
                department = EXCLUDED.department, office = EXCLUDED.office, manager_oid = EXCLUDED.manager_oid, synced_at = now()`,
        [u.id, u.displayName || u.mail, u.mail, u.jobTitle || null, u.department || null, u.officeLocation || null, manager]);
    }
    // chi non c'è più (uscito, disattivato) esce dall'organigramma
    await q.query('DELETE FROM org_people WHERE NOT (oid = ANY($1::text[]))', [[...ids]]);
    await q.query(
      `INSERT INTO org_sync (id, synced_at, synced_by, people, with_manager) VALUES (1, now(), $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET synced_at = now(), synced_by = $1, people = $2, with_manager = $3`,
      [actorId, people.length, withManager]);
  });
  const proposals = await proposeFor(db, notifier, fresh, { actorId });
  await gov?.reload(); // i ruoli che dipendono da qualifica, reparto e responsabile
  return { people: people.length, with_manager: withManager, new_people: fresh.length, proposals };
}

// Da dove si aggiorna (ALM2-124): da BOSS dopo il primo passaggio confermato in Impostazioni, altrimenti da Microsoft
// come prima. Se BOSS non è più collegato dopo il passaggio, si tiene l'ultima lettura: niente ritorno a Microsoft.
async function syncOrgAuto({ db, auth, notifier, gov, actorId }) {
  const ob = require('../lib/org-boss');
  const src = (await db.query('SELECT source FROM org_sync WHERE id = 1')).rows[0]?.source;
  if (src === 'boss') {
    if (!ob.bossConfigured()) throw new HttpError(409, 'BOSS non è collegato: resta l\'ultima lettura. Servono BOSS_PERSONALE_URL e BOSS_ORG_TOKEN', 'boss_off');
    return ob.syncOrgFromBoss({ db, auth, gov, notifier, actorId, applyBoss: require('./hr').applyBossData });
  }
  return syncOrg({ db, auth, notifier, gov, actorId });
}

function registerOrg(app, { db, auth, notifier, gov }) {
  // Persone (ALM2-157): tutti i colleghi; chi è entrato in Alma Space (has_profile) porta foto e presentazione del suo profilo
  app.get('/api/org', async (_req, res) => {
    const [people, sync] = await Promise.all([
      db.query(
        `SELECT o.oid, o.name, o.email, o.job_title, o.department, o.office, o.manager_oid, o.boss_url, o.qualifica,
                u.id AS user_id, COALESCE(u.avatar_id, o.photo_id) AS photo_id,
                COALESCE(u.entered, false) AS has_profile, COALESCE(u.suspended, false) AS suspended, CASE WHEN u.entered THEN NULLIF(btrim(u.bio), '') END AS bio,
                (SELECT COUNT(*)::int FROM ticket_assignees a JOIN tickets t ON t.id = a.ticket_id
                  WHERE a.user_id = u.id AND t.status <> 'done') AS open_tickets
           FROM org_people o
           LEFT JOIN LATERAL (
             SELECT x.id, x.avatar_id, x.bio, x.last_login IS NOT NULL AS entered, x.suspended_at IS NOT NULL AS suspended FROM users x WHERE x.oid = o.oid OR lower(x.email) = lower(o.email)
              ORDER BY (x.oid = o.oid) DESC NULLS LAST LIMIT 1
           ) u ON true
          ORDER BY o.name`),
      db.query('SELECT s.*, u.name AS synced_by_name FROM org_sync s LEFT JOIN users u ON u.id = s.synced_by'),
    ]);
    // ALM2-214: chi è operaio (stessa regola dell'app operai, con le correzioni a mano) resta fuori dalle tendine del CRM
    const op = require('../lib/operai');
    const o = await op.overrides(db);
    for (const p of people.rows) p.operaio = op.operaioDi(o, p);
    res.json({ people: people.rows, sync: sync.rows[0] || null });
  });

  // ALM2-232: le persone da scegliere (ticket, tag, tendine) per chi, per la privacy, non legge l'organigramma: solo nome
  // ed email, senza ruolo, reparto, sede e responsabile. Chi è sospeso non c'è.
  app.get('/api/org/scelta', async (_req, res) => {
    const op = require('../lib/operai');
    const [{ rows }, mano] = await Promise.all([db.query(
      `SELECT o.oid, o.name, o.email, o.job_title, o.department, o.qualifica, u.id AS user_id, COALESCE(u.avatar_id, o.photo_id) AS photo_id
         FROM org_people o
         LEFT JOIN LATERAL (SELECT x.id, x.avatar_id, x.suspended_at FROM users x WHERE x.oid = o.oid OR lower(x.email) = lower(o.email)
                             ORDER BY (x.oid = o.oid) DESC NULLS LAST LIMIT 1) u ON true
        WHERE u.suspended_at IS NULL AND (u.id IS NOT NULL OR o.email IS NOT NULL)
        ORDER BY o.name`), op.overrides(db)]);
    res.json({ people: rows.map(p => ({ oid: p.oid, name: p.name, email: p.email, user_id: p.user_id, photo_id: p.photo_id, operaio: op.operaioDi(mano, p) })) });
  });

  // ALM2-210: scegliendo dall'organigramma chi non è mai entrato (autori, compiti, ticket) gli si apre l'account,
  // dai dati dell'organigramma e non da quelli mandati dal telefono; l'oid «boss:…» non è quello di Microsoft e non si salva.
  app.post('/api/org/persona', async (req, res) => {
    const oid = String(req.body?.oid || '').slice(0, 200);
    const { rows: [p] } = await db.query('SELECT oid, name, lower(email) AS email, job_title FROM org_people WHERE oid = $1', [oid]);
    if (!p) throw new HttpError(404, 'Persona non trovata nell\'organigramma');
    const { rows: [gia] } = await db.query(
      'SELECT id, suspended_at IS NOT NULL AS suspended FROM users WHERE oid = $1 OR lower(email) = $2 ORDER BY (oid = $1) DESC NULLS LAST LIMIT 1', [p.oid, p.email]);
    if (gia?.suspended) throw new HttpError(409, 'Questa persona è sospesa');
    if (gia) return res.json({ id: gia.id });
    if (!p.email) throw new HttpError(409, 'Questa persona non ha un\'email aziendale');
    const { rows } = await db.query(
      `INSERT INTO users (oid, email, name, job_title) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET oid = COALESCE(users.oid, EXCLUDED.oid) RETURNING id, suspended_at IS NOT NULL AS suspended`,
      [p.oid.startsWith('boss:') ? null : p.oid, p.email, p.name, p.job_title || null]);
    if (rows[0].suspended) throw new HttpError(409, 'Questa persona è sospesa');
    res.status(201).json({ id: rows[0].id });
  });

  app.post('/api/org/sync', async (req, res) => {
    res.json(await syncOrgAuto({ db, auth, notifier, gov, actorId: req.user.id }));
  });
}

module.exports = { registerOrg, syncOrg, syncOrgAuto, isPerson };
