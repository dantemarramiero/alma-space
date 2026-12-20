// ALM2-127 · Agorà: iniziative solidali e Cantiere solidale (canvas U6MsMxiifbj2WDANpMCdXY, tavole A1–A3, approvate da
// Dante il 03/12/2026).
// Iniziative (dentro «Eventi e iniziative»): raccolte con un obiettivo (kg, €, ore…) che si riempie con chi partecipa, o
// volontariato a turni con i posti. Le crea chiunque; le cambia chi le ha create, il referente o un amministratore.
// Cantiere solidale: oggetti usati e resi di cantiere tra colleghi. «Lo prendo» prenota e avvisa chi l'ha messo; chi
// l'ha messo segna «Ritirato» (o lo toglie). Il ricavato va all'iniziativa solidale in euro aperta più recente.
//   GET  /api/iniziative                    { open, closed }
//   POST /api/iniziative                    { title, body, kind, goal, unit, ends_on, owner_id, photo_id, shifts }
//   PATCH /api/iniziative/:id               gli stessi campi + closed
//   POST /api/iniziative/:id/partecipo      { amount?, note?, shift? }     DELETE: non partecipo più
//   GET  /api/solidale?cat=&origin=&free=1  { items, mine, initiative }
//   POST /api/solidale                      { title, origin, category, commessa, pickup, price, pickup_by, photo_ids }
//   POST /api/solidale/:id/prendo · /lascio · /stato { status: disponibile|ritirato|tolto }
const { HttpError, v } = require('../lib/http');

const CATS = ['materiali', 'attrezzi', 'arredi', 'elettronica', 'altro'];
const ORIGINS = ['cantiere', 'ufficio', 'mio'];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const num = x => (x === null || x === undefined || x === '' ? null : Number(x));

function registerAgoraSolidale(app, { db, isAdmin, notifier }) {
  const notify = (userIds, actorId, body, link) => notifier.notify({ userIds: userIds.filter(Boolean), actorId, kind: 'evento', body, link }).catch(() => {});

  // ── iniziative ────────────────────────────────────────────────────────────────────────────────────
  const initiativeOf = async id => {
    const { rows: [i] } = await db.query('SELECT * FROM agora_initiatives WHERE id = $1', [id]);
    if (!i) throw new HttpError(404, 'Iniziativa non trovata');
    return i;
  };
  const canEdit = (req, i) => Boolean(isAdmin(req)) || i.created_by === req.user.id || i.owner_id === req.user.id;
  function fields(b, { partial = false } = {}) {
    const f = {};
    if (!partial || b.title !== undefined) f.title = v.text(b.title, 'titolo', { max: 160, required: true });
    if (!partial || b.body !== undefined) f.body = v.text(b.body, 'descrizione', { max: 4000 }) || '';
    if (!partial || b.kind !== undefined) f.kind = v.oneOf(b.kind || 'raccolta', 'tipo', ['raccolta', 'volontariato']);
    if (!partial || b.goal !== undefined) { f.goal = num(b.goal); if (f.goal !== null && !(f.goal > 0)) throw new HttpError(400, 'L\'obiettivo deve essere un numero più grande di zero'); }
    if (!partial || b.unit !== undefined) f.unit = v.text(b.unit, 'unità', { max: 20 }) || '';
    if (!partial || b.ends_on !== undefined) f.ends_on = v.date(b.ends_on, 'fino al') ?? null;
    if (!partial || b.owner_id !== undefined) f.owner_id = b.owner_id ? v.int(b.owner_id, 'referente', { min: 1 }) : null;
    if (!partial || b.photo_id !== undefined) f.photo_id = b.photo_id ? v.int(b.photo_id, 'foto', { min: 1 }) : null;
    if (!partial || b.shifts !== undefined) {
      const list = Array.isArray(b.shifts) ? b.shifts.slice(0, 40) : [];
      f.shifts = JSON.stringify(list.map((s, i) => {
        const day = v.date(s.day, 'giorno del turno');
        if (!day) throw new HttpError(400, 'Ogni turno vuole il giorno');
        return { key: String(s.key || `t${i + 1}`).slice(0, 20), day, from: String(s.from || '').slice(0, 5), to: String(s.to || '').slice(0, 5), seats: Math.max(1, Math.min(500, Number(s.seats) || 1)) };
      }));
    }
    if (partial && b.closed !== undefined) f.closed = b.closed === true;
    return f;
  }

  async function listInitiatives(req) {
    const { rows } = await db.query(`SELECT i.*, o.name AS owner_name,
        COALESCE((SELECT sum(j.amount) FROM agora_initiative_joins j WHERE j.initiative_id = i.id), 0)::float AS reached,
        (SELECT count(*)::int FROM agora_initiative_joins j WHERE j.initiative_id = i.id) AS people,
        (SELECT row_to_json(j) FROM (SELECT amount::float, shift, note FROM agora_initiative_joins WHERE initiative_id = i.id AND user_id = $1) j) AS mine,
        (SELECT json_object_agg(s.shift, s.n) FROM (SELECT shift, count(*)::int AS n FROM agora_initiative_joins WHERE initiative_id = i.id AND shift <> '' GROUP BY shift) s) AS taken
      FROM agora_initiatives i LEFT JOIN users o ON o.id = i.owner_id ORDER BY i.closed, i.ends_on NULLS LAST, i.id DESC`, [req.user.id]);
    return rows.map(i => ({ id: i.id, title: i.title, body: i.body, kind: i.kind, goal: i.goal === null ? null : Number(i.goal), unit: i.unit, ends_on: i.ends_on ? String(i.ends_on instanceof Date ? i.ends_on.toISOString() : i.ends_on).slice(0, 10) : null,
      owner: i.owner_id ? { id: i.owner_id, name: i.owner_name } : null, photo_id: i.photo_id, closed: i.closed || Boolean(i.ends_on && String(i.ends_on instanceof Date ? i.ends_on.toISOString() : i.ends_on).slice(0, 10) < today()),
      shifts: (i.shifts || []).map(s => ({ ...s, taken: (i.taken || {})[s.key] || 0 })), reached: i.reached, people: i.people, mine: i.mine, can_edit: canEdit(req, i) }));
  }
  app.get('/api/iniziative', async (req, res) => {
    const all = await listInitiatives(req);
    res.json({ open: all.filter(i => !i.closed), closed: all.filter(i => i.closed) });
  });
  app.post('/api/iniziative', async (req, res) => {
    const f = fields(req.body || {});
    const { rows: [i] } = await db.query(`INSERT INTO agora_initiatives (title, body, kind, goal, unit, ends_on, owner_id, photo_id, shifts, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [f.title, f.body, f.kind, f.goal, f.unit, f.ends_on, f.owner_id || req.user.id, f.photo_id, f.shifts, req.user.id]);
    res.status(201).json({ id: i.id });
  });
  app.patch('/api/iniziative/:id', async (req, res) => {
    const i = await initiativeOf(v.int(req.params.id, 'id', { min: 1 }));
    if (!canEdit(req, i)) throw new HttpError(403, 'La cambia chi l\'ha creata o il referente');
    const f = fields(req.body || {}, { partial: true });
    const keys = Object.keys(f);
    if (keys.length) await db.query(`UPDATE agora_initiatives SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1`, [i.id, ...keys.map(k => f[k])]);
    res.json({ ok: true });
  });
  app.post('/api/iniziative/:id/partecipo', async (req, res) => {
    const i = await initiativeOf(v.int(req.params.id, 'id', { min: 1 }));
    if (i.closed) throw new HttpError(409, 'L\'iniziativa è chiusa');
    const b = req.body || {};
    const amount = num(b.amount) ?? 0;
    if (amount < 0 || amount > 100000) throw new HttpError(400, 'Quantità non valida');
    let shift = '';
    if (i.kind === 'volontariato') {
      shift = String(b.shift || '');
      const s = (i.shifts || []).find(x => x.key === shift);
      if (!s) throw new HttpError(400, 'Scegli un turno');
      const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM agora_initiative_joins WHERE initiative_id = $1 AND shift = $2 AND user_id <> $3', [i.id, shift, req.user.id]);
      if (n >= s.seats) throw new HttpError(409, 'Questo turno è pieno: scegline un altro');
    }
    await db.query(`INSERT INTO agora_initiative_joins (initiative_id, user_id, amount, note, shift) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (initiative_id, user_id) DO UPDATE SET amount = EXCLUDED.amount, note = EXCLUDED.note, shift = EXCLUDED.shift`,
    [i.id, req.user.id, i.kind === 'volontariato' ? 0 : amount, v.text(b.note, 'nota', { max: 300 }) || '', shift]);
    res.json({ ok: true });
  });
  app.delete('/api/iniziative/:id/partecipo', async (req, res) => {
    await db.query('DELETE FROM agora_initiative_joins WHERE initiative_id = $1 AND user_id = $2', [v.int(req.params.id, 'id', { min: 1 }), req.user.id]);
    res.json({ ok: true });
  });

  // ── Cantiere solidale ────────────────────────────────────────────────────────────────────────────
  const itemOf = async id => {
    const { rows: [x] } = await db.query('SELECT * FROM solidale_items WHERE id = $1', [id]);
    if (!x || x.status === 'tolto') throw new HttpError(404, 'Oggetto non trovato');
    return x;
  };
  app.get('/api/solidale', async (req, res) => {
    // i ritirati degli ultimi 14 giorni restano in fondo, sbiaditi (tavola A2)
    const where = ["(s.status IN ('disponibile', 'prenotato') OR (s.status = 'ritirato' AND COALESCE(s.taken_at, s.created_at) > now() - interval '14 days'))"];
    const params = [];
    if (CATS.includes(req.query.cat)) { params.push(req.query.cat); where.push(`s.category = $${params.length}`); }
    if (ORIGINS.includes(req.query.origin)) { params.push(req.query.origin); where.push(`s.origin = $${params.length}`); }
    if (req.query.free === '1') where.push('(s.price IS NULL OR s.price = 0)');
    if (req.query.ritirati === '1') where[0] = "s.status = 'ritirato'";
    const { rows } = await db.query(`SELECT s.*, u.name AS owner_name, t.name AS taker_name,
        (SELECT array_agg(p.media_id ORDER BY p.sort, p.id) FROM solidale_photos p WHERE p.item_id = s.id) AS photos
      FROM solidale_items s LEFT JOIN users u ON u.id = s.created_by LEFT JOIN users t ON t.id = s.taken_by
      WHERE ${where.join(' AND ')} ORDER BY (s.status = 'ritirato'), s.created_at DESC LIMIT 300`, params);
    const { rows: counts } = await db.query("SELECT origin, category, count(*)::int AS n FROM solidale_items WHERE status IN ('disponibile', 'prenotato') GROUP BY origin, category");
    const { rows: [ini] } = await db.query("SELECT id, title FROM agora_initiatives WHERE NOT closed AND (ends_on IS NULL OR ends_on >= $1) AND unit IN ('€', 'euro', 'EUR') ORDER BY id DESC LIMIT 1", [today()]);
    const { rows: [{ eur }] } = await db.query("SELECT COALESCE(sum(price), 0)::float AS eur FROM solidale_items WHERE status = 'ritirato'");
    const day = d => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : null);
    res.json({
      items: rows.map(s => ({ id: s.id, title: s.title, origin: s.origin, category: s.category, commessa: s.commessa, pickup: s.pickup, price: s.price === null ? null : Number(s.price),
        pickup_by: day(s.pickup_by), status: s.status, photos: s.photos || [], owner: { id: s.created_by, name: s.owner_name }, taker: s.taken_by ? { id: s.taken_by, name: s.taker_name } : null,
        mine: s.created_by === req.user.id, taken_by_me: s.taken_by === req.user.id, can_manage: s.created_by === req.user.id || Boolean(isAdmin(req)) })),
      counts, initiative: ini || null, raised: eur,
    });
  });
  app.post('/api/solidale', async (req, res) => {
    const b = req.body || {};
    const title = v.text(b.title, 'cos\'è', { max: 160, required: true });
    const origin = v.oneOf(b.origin || 'mio', 'da dove arriva', ORIGINS);
    const category = v.oneOf(b.category || 'altro', 'categoria', CATS);
    const price = num(b.price);
    if (price !== null && !(price >= 0 && price <= 100000)) throw new HttpError(400, 'Prezzo non valido');
    const photos = (Array.isArray(b.photo_ids) ? b.photo_ids : []).slice(0, 4).map(x => v.int(x, 'foto', { min: 1 }));
    const { rows: [s] } = await db.query(`INSERT INTO solidale_items (title, origin, category, commessa, pickup, price, pickup_by, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [title, origin, category, v.text(b.commessa, 'commessa', { max: 120 }) || '', v.text(b.pickup, 'dove si ritira', { max: 160 }) || '',
      price === 0 ? null : price, v.date(b.pickup_by, 'ritiro entro') ?? null, req.user.id]);
    for (const [n, m] of photos.entries()) await db.query('INSERT INTO solidale_photos (item_id, media_id, sort) VALUES ($1, $2, $3)', [s.id, m, n]);
    res.status(201).json({ id: s.id });
  });
  app.post('/api/solidale/:id/prendo', async (req, res) => {
    const x = await itemOf(v.int(req.params.id, 'id', { min: 1 }));
    if (x.created_by === req.user.id) throw new HttpError(400, 'È un tuo oggetto');
    const { rowCount } = await db.query("UPDATE solidale_items SET status = 'prenotato', taken_by = $2, taken_at = now() WHERE id = $1 AND status = 'disponibile'", [x.id, req.user.id]);
    if (!rowCount) throw new HttpError(409, 'L\'ha appena preso un collega');
    await notify([x.created_by], req.user.id, `vuole «${x.title}» dal Mercatino solidale${x.price ? ` (${Number(x.price)} €)` : ''}: accordatevi per il ritiro.`, '/solidale');
    res.json({ ok: true });
  });
  app.post('/api/solidale/:id/lascio', async (req, res) => {
    const x = await itemOf(v.int(req.params.id, 'id', { min: 1 }));
    if (x.taken_by !== req.user.id || x.status !== 'prenotato') throw new HttpError(400, 'Non l\'hai prenotato tu');
    await db.query("UPDATE solidale_items SET status = 'disponibile', taken_by = NULL, taken_at = NULL WHERE id = $1", [x.id]);
    await notify([x.created_by], req.user.id, `non prende più «${x.title}»: è di nuovo disponibile.`, '/solidale');
    res.json({ ok: true });
  });
  app.post('/api/solidale/:id/stato', async (req, res) => {
    const x = await itemOf(v.int(req.params.id, 'id', { min: 1 }));
    if (x.created_by !== req.user.id && !isAdmin(req)) throw new HttpError(403, 'Lo cambia chi l\'ha messo');
    const status = v.oneOf(req.body?.status, 'stato', ['disponibile', 'ritirato', 'tolto']);
    await db.query(`UPDATE solidale_items SET status = $2${status === 'disponibile' ? ', taken_by = NULL, taken_at = NULL' : ''} WHERE id = $1`, [x.id, status]);
    if (status === 'disponibile' && x.taken_by) await notify([x.taken_by], req.user.id, `ha rimesso disponibile «${x.title}»: la tua prenotazione è annullata.`, '/solidale');
    res.json({ ok: true });
  });
}

module.exports = { registerAgoraSolidale, CATS, ORIGINS };
