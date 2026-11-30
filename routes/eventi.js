// Alma Agorà · Eventi interni (ALM2-102, tavole F3/F4 approvate da Dante il 30/11/2026).
// Chiunque crea un evento e ne diventa l'organizzatore; lo modifica o lo toglie chi organizza o un amministratore.
// Ognuno risponde «Vengo / Non vengo» (+ ospiti) fino alla chiusura delle adesioni; i numeri li vedono tutti,
// l'elenco completo (chi viene, chi no, chi non ha risposto, esportabile) solo chi organizza.
// Le foto si aprono il giorno dell'evento: ognuno carica le sue, le toglie chi le ha caricate o chi organizza.
const { HttpError, v } = require('../lib/http');
const { checkOwnMedia } = require('../lib/media');
const { romeNow } = require('../lib/workdays');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const today = () => romeNow(new Date()).day;
const DAY = col => `to_char(${col}, 'YYYY-MM-DD')`;
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Avviso «evento»: campanella, telefono ed email secondo le preferenze di ognuno (Profilo → Notifiche → Eventi di
// Alma Agorà); l'email parte dalla casella di chi organizza. bell: la frase dopo il nome di chi organizza.
async function sendEvento({ alerts, notifier, push }, { ids, actorId, e, bell, plain }) {
  const link = `/eventi/${e.id}`;
  if (!ids.length) return 0;
  if (alerts) {
    await alerts.dispatch({ kind: 'evento', userIds: ids, actorId, bell: { body: bell, link },
      pushMsg: { title: e.title, body: plain, url: `/app#${link}`, tag: `evento-${e.id}` },
      email: { subject: `Alma Space · ${e.title}`, text: esc(plain), link: `/app#${link}`, button: 'Apri l\'evento' } });
  } else if (notifier) {
    await notifier.notify({ userIds: ids, actorId, kind: 'evento', body: bell, link });
    if (push) await push.send(ids, { title: e.title, body: plain, url: `/app#${link}`, tag: `evento-${e.id}` }).catch(() => 0);
  }
  return ids.length;
}

const EVENT_SELECT = `
  SELECT e.id, e.title, ${DAY('e.starts_on')} AS starts_on, e.starts_time, e.ends_time, e.place, e.description,
         COALESCE(e.organizer_id, e.created_by) AS organizer_id, ${DAY('e.rsvp_by')} AS rsvp_by, e.capacity, e.guests_allowed,
         e.remind_noreply_days, e.remind_going_days,
         (SELECT COUNT(*)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'si') AS going,
         (SELECT COUNT(*)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'no') AS not_going,
         (SELECT COALESCE(SUM(r.guests), 0)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'si') AS guests,
         (SELECT COUNT(*)::int FROM company_event_photos p WHERE p.event_id = e.id) AS photo_count,
         (SELECT p.media_id FROM company_event_photos p WHERE p.event_id = e.id ORDER BY p.id LIMIT 1) AS cover_id,
         my.answer AS my_answer, COALESCE(my.guests, 0) AS my_guests
    FROM company_events e
    LEFT JOIN company_event_rsvps my ON my.event_id = e.id AND my.user_id = $1`;

function registerEventi(app, deps) {
  const { db, isAdmin } = deps;
  const canEdit = (req, e) => Boolean(isAdmin(req) || e.organizer_id === req.user.id);
  const rsvpOpen = (e, day = today()) => day <= e.starts_on && (!e.rsvp_by || day <= e.rsvp_by);
  const photosOpen = (e, day = today()) => e.starts_on <= day;
  const shape = (req, e) => ({ ...e, can_edit: canEdit(req, e), rsvp_open: rsvpOpen(e), photos_open: photosOpen(e) });

  async function eventById(req, id) {
    const { rows: [e] } = await db.query(`${EVENT_SELECT} WHERE e.id = $2`, [req.user.id, id]);
    if (!e) throw new HttpError(404, 'Evento non trovato');
    return e;
  }
  const activeIds = async () => (await db.query('SELECT id FROM users WHERE suspended_at IS NULL')).rows.map(r => r.id);

  // ── elenco: prossimi (dal più vicino) e passati (dal più recente) ──
  app.get('/api/eventi', async (req, res) => {
    const day = today();
    const { rows } = await db.query(`${EVENT_SELECT} ORDER BY e.starts_on, e.starts_time, e.id`, [req.user.id]);
    const all = rows.map(e => shape(req, e));
    res.json({
      today: day,
      upcoming: all.filter(e => e.starts_on >= day),
      past: all.filter(e => e.starts_on < day).reverse().slice(0, 30),
    });
  });

  // ── scheda: numeri per tutti, elenco completo per chi organizza ──
  app.get('/api/eventi/:id', async (req, res) => {
    const e = shape(req, await eventById(req, v.int(req.params.id, 'evento', { min: 1 })));
    const { rows: rsvps } = await db.query(`SELECT r.user_id, r.answer, r.guests, r.updated_at FROM company_event_rsvps r
      JOIN users u ON u.id = r.user_id WHERE r.event_id = $1 ORDER BY r.updated_at`, [e.id]);
    const goingIds = rsvps.filter(r => r.answer === 'si').map(r => r.user_id);
    const answered = new Set(rsvps.map(r => r.user_id));
    const noReply = (await activeIds()).filter(id => !answered.has(id));
    const { rows: photos } = await db.query(`SELECT p.id, p.media_id, p.user_id, m.width, m.height FROM company_event_photos p
      JOIN media m ON m.id = p.media_id WHERE p.event_id = $1 ORDER BY p.id DESC`, [e.id]);
    res.json({
      ...e,
      no_reply: noReply.length,
      going_preview: goingIds.slice(0, 8),
      people: e.can_edit ? { going: rsvps.filter(r => r.answer === 'si'), not_going: rsvps.filter(r => r.answer === 'no').map(r => r.user_id), no_reply: noReply } : undefined,
      photos: photos.map(p => ({ ...p, can_delete: e.can_edit || p.user_id === req.user.id })),
    });
  });

  // ── creare e modificare ──
  function fields(b, { create }) {
    const f = {};
    if (create || b.title !== undefined) f.title = v.text(b.title, 'Titolo', { max: 160, required: true });
    if (create || b.starts_on !== undefined) {
      f.starts_on = v.date(b.starts_on, 'Data');
      if (!f.starts_on) throw new HttpError(400, 'Il campo «Data» è obbligatorio');
    }
    for (const [k, label] of [['starts_time', 'Dalle'], ['ends_time', 'Alle']]) {
      if (b[k] === undefined) continue;
      f[k] = v.text(b[k], label, { max: 5 }) || '';
      if (f[k] && !TIME_RE.test(f[k])) throw new HttpError(400, `L'orario «${label}» non è valido (es. 20:30)`);
    }
    if (b.place !== undefined) f.place = v.text(b.place, 'Luogo', { max: 160 }) || '';
    if (b.description !== undefined) f.description = v.text(b.description, 'Descrizione', { max: 4000 }) || '';
    if (b.rsvp_by !== undefined) f.rsvp_by = v.date(b.rsvp_by, 'Adesioni entro');
    if (b.capacity !== undefined) f.capacity = v.int(b.capacity, 'Posti', { min: 1, max: 5000, nullable: true });
    if (b.guests_allowed !== undefined) f.guests_allowed = Boolean(b.guests_allowed);
    if (b.remind_noreply_days !== undefined) f.remind_noreply_days = v.int(b.remind_noreply_days, 'Promemoria a chi non ha risposto', { min: 0, max: 60, nullable: true });
    if (b.remind_going_days !== undefined) f.remind_going_days = v.int(b.remind_going_days, 'Promemoria a chi viene', { min: 0, max: 60, nullable: true });
    return f;
  }
  const checkDates = e => {
    if (e.rsvp_by && e.rsvp_by > e.starts_on) throw new HttpError(400, 'Le adesioni devono chiudere entro il giorno dell\'evento');
    if (e.starts_time && e.ends_time && e.ends_time <= e.starts_time) throw new HttpError(400, 'L\'orario di fine viene prima di quello di inizio');
  };

  app.post('/api/eventi', async (req, res) => {
    const b = req.body || {};
    const f = { remind_noreply_days: 3, remind_going_days: 1, ...fields(b, { create: true }) };
    checkDates(f);
    const keys = Object.keys(f);
    const { rows: [row] } = await db.query(
      `INSERT INTO company_events (${keys.join(', ')}, organizer_id, created_by) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}, $${keys.length + 1}) RETURNING id`,
      [...keys.map(k => f[k]), req.user.id]);
    res.status(201).json(shape(req, await eventById(req, row.id)));
  });

  app.patch('/api/eventi/:id', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'evento lo modifica chi lo organizza');
    const f = fields(req.body || {}, { create: false });
    checkDates({ ...e, ...f });
    const keys = Object.keys(f);
    if (keys.length) {
      await db.query(`UPDATE company_events SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [e.id, ...keys.map(k => f[k])]);
      // data, orario o luogo cambiati: lo sanno subito quelli che hanno detto «Vengo»
      const moved = ['starts_on', 'starts_time', 'place'].filter(k => f[k] !== undefined && f[k] !== e[k]);
      if (moved.length) {
        const { rows } = await db.query("SELECT user_id FROM company_event_rsvps WHERE event_id = $1 AND answer = 'si'", [e.id]);
        const n = await eventById(req, e.id);
        const where = `${whenText(n)}${n.place ? ` · ${n.place}` : ''}`;
        await sendEvento(deps, { ids: rows.map(r => r.user_id).filter(id => id !== req.user.id), actorId: req.user.id, e: n,
          bell: `ha cambiato «${n.title}»: ora è il ${where}`, plain: `«${n.title}» è cambiato: ora è il ${where}.` })
          .catch(err => console.warn('[eventi] avviso del cambio non inviato', err.message));
      }
    }
    res.json(shape(req, await eventById(req, e.id)));
  });

  app.delete('/api/eventi/:id', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'evento lo toglie chi lo organizza');
    await db.query('DELETE FROM company_events WHERE id = $1', [e.id]);
    res.json({ ok: true });
  });

  // ── «Vengo / Non vengo» (+ ospiti) ──
  app.put('/api/eventi/:id/risposta', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    if (!rsvpOpen(e)) throw new HttpError(409, 'Le adesioni sono chiuse');
    const b = req.body || {};
    if (b.answer === null) {
      await db.query('DELETE FROM company_event_rsvps WHERE event_id = $1 AND user_id = $2', [e.id, req.user.id]);
      return res.json(shape(req, await eventById(req, e.id)));
    }
    const answer = v.oneOf(b.answer, 'Risposta', ['si', 'no']);
    if (!answer) throw new HttpError(400, 'Rispondi «Vengo» o «Non vengo»');
    let guests = answer === 'si' ? v.int(b.guests ?? 0, 'Ospiti', { min: 0, max: 5 }) : 0;
    if (guests && !e.guests_allowed) throw new HttpError(400, 'Per questo evento non si portano ospiti');
    if (answer === 'si' && e.capacity) {
      const mine = e.my_answer === 'si' ? 1 + e.my_guests : 0;
      if (e.going + e.guests - mine + 1 + guests > e.capacity) throw new HttpError(409, guests ? 'Non ci sono abbastanza posti per te e i tuoi ospiti' : 'I posti sono finiti');
    }
    await db.query(`INSERT INTO company_event_rsvps (event_id, user_id, answer, guests) VALUES ($1, $2, $3, $4)
      ON CONFLICT (event_id, user_id) DO UPDATE SET answer = EXCLUDED.answer, guests = EXCLUDED.guests, updated_at = now()`, [e.id, req.user.id, answer, guests]);
    res.json(shape(req, await eventById(req, e.id)));
  });

  // ── elenco per chi organizza, in Excel (CSV con il punto e virgola) ──
  app.get('/api/eventi/:id/export', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'elenco completo lo vede chi organizza');
    const { rows } = await db.query(`SELECT u.name, u.email, r.answer, r.guests, r.updated_at FROM company_event_rsvps r JOIN users u ON u.id = r.user_id
      WHERE r.event_id = $1 ORDER BY r.answer DESC, u.name`, [e.id]);
    const cell = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [['Nome', 'Email', 'Risposta', 'Ospiti', 'Risposto il'].map(cell).join(';'),
      ...rows.map(r => [r.name, r.email, r.answer === 'si' ? 'Viene' : 'Non viene', r.guests, new Date(r.updated_at).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })].map(cell).join(';'))];
    const name = `adesioni-${e.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || e.id}.csv`;
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
    res.send(`﻿${lines.join('\r\n')}\r\n`);
  });

  // ── foto: dal giorno dell'evento ──
  app.post('/api/eventi/:id/foto', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    if (!photosOpen(e)) throw new HttpError(409, 'Le foto si caricano dal giorno dell\'evento');
    const ids = v.ids((req.body || {}).media_ids, 'foto') || [];
    if (!ids.length) throw new HttpError(400, 'Scegli almeno una foto');
    if (ids.length > 30) throw new HttpError(400, 'Al massimo 30 foto per volta');
    await checkOwnMedia(db, ids, req.user.id);
    for (const m of ids) await db.query('INSERT INTO company_event_photos (event_id, media_id, user_id) VALUES ($1, $2, $3)', [e.id, m, req.user.id]);
    res.status(201).json({ added: ids.length });
  });

  app.delete('/api/eventi/:id/foto/:photoId', async (req, res) => {
    const e = await eventById(req, v.int(req.params.id, 'evento', { min: 1 }));
    const { rows: [p] } = await db.query('SELECT id, user_id FROM company_event_photos WHERE id = $1 AND event_id = $2', [v.int(req.params.photoId, 'foto', { min: 1 }), e.id]);
    if (!p) throw new HttpError(404, 'Foto non trovata');
    if (!canEdit(req, e) && p.user_id !== req.user.id) throw new HttpError(403, 'La foto la toglie chi l\'ha caricata o chi organizza');
    await db.query('DELETE FROM company_event_photos WHERE id = $1', [p.id]);
    res.json({ ok: true });
  });
}

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const itDay = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const whenText = e => `${itDay(e.starts_on)}${e.starts_time ? `, ${e.starts_time}` : ''}`;

// ── promemoria automatici ──────────────────────────────────────────────────────────────────────────────────────────
// A chi non ha ancora risposto N giorni prima della chiusura delle adesioni (o dell'evento, se non c'è una
// chiusura); a chi viene M giorni prima dell'evento. Ognuno una volta sola (send_log); se chi organizza sposta le
// date, i promemoria ripartono. Avviso in Alma (campanella) e sul telefono. Solo di giorno, dalle 8 alle 20.
function createEventReminders(deps) {
  const { db } = deps;
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
  async function once(key) {
    const { rows } = await db.query('INSERT INTO send_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key', [`evento:${key}`]);
    return Boolean(rows[0]);
  }
  const send = (ids, e, bell, plain) => sendEvento(deps, { ids, actorId: e.organizer_id, e, bell, plain });

  async function run(now = new Date()) {
    const day = romeNow(now).day;
    const { rows: events } = await db.query(`SELECT id, title, ${DAY('starts_on')} AS starts_on, starts_time, place, ${DAY('rsvp_by')} AS rsvp_by,
      remind_noreply_days, remind_going_days, COALESCE(organizer_id, created_by) AS organizer_id FROM company_events WHERE starts_on >= $1`, [day]);
    let sent = 0;
    for (const e of events) {
      const deadline = e.rsvp_by || e.starts_on;
      const toDeadline = daysBetween(day, deadline);
      if (e.remind_noreply_days !== null && toDeadline >= 0 && toDeadline <= e.remind_noreply_days
          && await once(`${e.id}:nr:${deadline}:${e.remind_noreply_days}`)) {
        const { rows } = await db.query(`SELECT u.id FROM users u WHERE u.suspended_at IS NULL AND u.id IS DISTINCT FROM $2
          AND NOT EXISTS (SELECT 1 FROM company_event_rsvps r WHERE r.event_id = $1 AND r.user_id = u.id)`, [e.id, e.organizer_id]);
        const when = toDeadline === 0 ? 'oggi' : toDeadline === 1 ? 'domani' : `il ${itDay(deadline)}`;
        sent += await send(rows.map(r => r.id), e, `ti ricorda «${e.title}» del ${whenText(e)}: non hai ancora detto se vieni. Le adesioni chiudono ${when}.`,
          `«${e.title}» del ${whenText(e)}: non hai ancora detto se vieni. Le adesioni chiudono ${when}.`);
      }
      const toEvent = daysBetween(day, e.starts_on);
      if (e.remind_going_days !== null && toEvent >= 0 && toEvent <= e.remind_going_days
          && await once(`${e.id}:go:${e.starts_on}:${e.starts_time}:${e.remind_going_days}`)) {
        const { rows } = await db.query("SELECT user_id FROM company_event_rsvps WHERE event_id = $1 AND answer = 'si'", [e.id]);
        const when = toEvent === 0 ? 'oggi' : toEvent === 1 ? 'domani' : `il ${itDay(e.starts_on)}`;
        const tail = `${when}${e.starts_time ? ` alle ${e.starts_time}` : ''}${e.place ? ` · ${e.place}` : ''}`;
        sent += await send(rows.map(r => r.user_id), e, `ti ricorda «${e.title}»: ci vediamo ${tail}.`, `Ci vediamo ${tail}: «${e.title}».`);
      }
    }
    return sent;
  }

  let running = false;
  async function tick(now = new Date()) {
    if (running) return 0;
    running = true;
    try {
      const { minute } = romeNow(now);
      return minute >= 8 * 60 && minute < 20 * 60 ? await run(now) : 0;
    } catch (err) {
      console.warn('[eventi] promemoria non riusciti', err.message);
      return 0;
    } finally {
      running = false;
    }
  }
  function start(intervalMs = 15 * 60 * 1000) {
    setTimeout(() => tick(), 90 * 1000).unref();
    return setInterval(() => tick(), intervalMs).unref();
  }
  return { run, tick, start };
}

module.exports = { registerEventi, createEventReminders };
