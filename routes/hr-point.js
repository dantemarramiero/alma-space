// ALM2-128 · HR Point (canvas U6MsMxiifbj2WDANpMCdXY, tavole H1–H3, approvato da Dante il 03/12/2026 con il commento:
// «aggiungi punto di ascolto; le disponibilità dalle persone dell'HR; dalle impostazioni chi è l'incaricato per quale
// appuntamento»).
// - Ogni tipo di appuntamento ha un incaricato HR (hr_point_types.hr_user_id), una durata, «riservato» (punto di ascolto).
// - Ogni incaricato ha le sue ore di HR Point (hr_point_hours); dentro quelle, gli orari liberi del suo calendario Outlook
//   (getSchedule con il token di chi prenota) meno gli appuntamenti già presi.
// - «Prenota» crea l'evento nel calendario di chi prenota con l'incaricato invitato (invito Outlook a tutti e due) e avvisa
//   l'incaricato nella campanella. Se il punto di ascolto, l'oggetto dell'invito non dice il motivo.
// - Chi segue cosa e le ore dei colleghi: amministratori e ruolo «Team HR» (ALM2-146). Le proprie ore: l'incaricato.
//   GET  /api/hr-point                          tipi, i miei appuntamenti, se sono HR o amministratore
//   GET  /api/hr-point/slots?type=&week=        orari della settimana (lunedì) per quel tipo
//   POST /api/hr-point/bookings                 { type_id, start, teams, note }
//   DELETE /api/hr-point/bookings/:id           annulla (chi ha prenotato, l'incaricato, un amministratore)
//   GET  /api/hr-point/hr?week=                 per l'HR: appuntamenti della settimana, le mie ore, chi segue cosa
//   PUT  /api/hr-point/types                    [{ id?, name, hr_user_id, minutes, private, place, active }] (amministratori)
//   PUT  /api/hr-point/hours                    { user_id?, hours: [{ weekday, start, end }] }
const { HttpError, v } = require('../lib/http');
const { graph, TIMEZONE } = require('../lib/graph');
const { isWorkday } = require('../lib/workdays');

const HM = /^\d{2}:\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = n => String(n).padStart(2, '0');
const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const toHm = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nowRome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T').slice(0, 16);
const mondayOf = day => { const wd = new Date(`${day}T12:00:00Z`).getUTCDay(); return addDays(day, wd === 0 ? 1 : wd === 6 ? 2 : 1 - wd); };
const local = s => String(s || '').slice(0, 16);
const itWhen = s => `${new Date(`${s.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })} alle ${s.slice(11, 16)}`;

// orari possibili di un giorno: dentro le ore di HR Point, a passi della durata, senza sovrapporsi agli occupati
function daySlots(day, hours, minutes, busy, now) {
  const out = [];
  const taken = busy.filter(b => b.start.slice(0, 10) <= day && b.end.slice(0, 10) >= day)
    .map(b => [b.start.slice(0, 10) < day ? 0 : toMin(b.start.slice(11, 16)), b.end.slice(0, 10) > day ? 1440 : toMin(b.end.slice(11, 16))]);
  for (const h of hours) {
    for (let s = toMin(h.start_hm); s + minutes <= toMin(h.end_hm); s += minutes) {
      const start = `${day}T${toHm(s)}`;
      const free = start > now && !taken.some(([a, b]) => s < b && s + minutes > a);
      out.push({ start, end: `${day}T${toHm(s + minutes)}`, free });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

function registerHrPoint(app, { db, auth, isAdmin: isAdminOnly, gov, notifier, calFake }) {
  // ALM2-146: chi gestisce HR Point = amministratori e chi ha il ruolo «Team HR» (Impostazioni › Organigramma e ruoli)
  const isAdmin = req => Boolean(isAdminOnly(req)) || Boolean(gov && req?.user?.email && gov.roleOf(req.user.email).key === 'hr');
  const token = async uid => (calFake ? 'fake' : auth.graphToken(uid));
  // ALM2-221: chi è entrato col PIN non ha Microsoft: orari e invito passano dal calendario dell'incaricato HR
  async function cal(t, method, path, opts = {}) {
    try { return await (calFake ? calFake.graph(t, method, path, opts) : graph(t, method, path, { ...opts, headers: { Prefer: `outlook.timezone="${TIMEZONE}"`, ...(opts.headers || {}) } })); } catch (err) {
      if (err.status === 403) throw new HttpError(403, 'Per HR Point serve il permesso di Microsoft sul calendario: esci e rientra in Alma Space', 'calendar');
      throw err;
    }
  }
  const typeOf = async id => {
    const { rows: [t] } = await db.query(`SELECT t.*, u.name AS hr_name, u.email AS hr_email FROM hr_point_types t LEFT JOIN users u ON u.id = t.hr_user_id WHERE t.id = $1`, [id]);
    if (!t || !t.active) throw new HttpError(404, 'Tipo di appuntamento non trovato');
    if (!t.hr_user_id) throw new HttpError(409, 'Per questo appuntamento non c\'è ancora un incaricato HR');
    return t;
  };
  const isHr = async uid => (await db.query('SELECT 1 FROM hr_point_types WHERE hr_user_id = $1 AND active LIMIT 1', [uid])).rowCount > 0;
  const hoursOf = async uid => (await db.query('SELECT weekday, start_hm, end_hm FROM hr_point_hours WHERE user_id = $1 ORDER BY weekday, start_hm', [uid])).rows;

  // occupati dell'incaricato nella settimana: Outlook (libero/occupato) + appuntamenti HR Point già presi
  async function busyOf(req, t, from, to) {
    const busy = [];
    if (t.hr_email) {
      const leggi = async uid => cal(await token(uid), 'POST', '/me/calendar/getSchedule', { body: { schedules: [t.hr_email], startTime: { dateTime: `${from}T00:00:00`, timeZone: TIMEZONE }, endTime: { dateTime: `${to}T00:00:00`, timeZone: TIMEZONE }, availabilityViewInterval: 15 } });
      // col PIN, se il calendario dell'incaricato non risponde restano le sue ore di HR Point e gli appuntamenti già presi
      const r = req.user.via_pin ? await leggi(t.hr_user_id).catch(err => { console.warn('[hr point] calendario', err.message); return {}; }) : await leggi(req.user.id);
      for (const s of r.value || []) for (const i of s.scheduleItems || []) if (i.status !== 'free') busy.push({ start: local(i.start?.dateTime), end: local(i.end?.dateTime) });
    }
    const { rows } = await db.query(`SELECT to_char(start_at, 'YYYY-MM-DD"T"HH24:MI') AS s, to_char(end_at, 'YYYY-MM-DD"T"HH24:MI') AS e FROM hr_point_bookings WHERE hr_user_id = $1 AND status = 'prenotato' AND start_at >= $2 AND start_at < $3`, [t.hr_user_id, from, to]);
    for (const b of rows) busy.push({ start: b.s, end: b.e });
    return busy;
  }

  async function weekSlots(req, t, monday) {
    const hours = await hoursOf(t.hr_user_id);
    const busy = await busyOf(req, t, monday, addDays(monday, 5));
    const now = nowRome();
    return [0, 1, 2, 3, 4].map(i => {
      const day = addDays(monday, i);
      const wd = i + 1;
      if (!isWorkday(day)) return { date: day, holiday: true, slots: [] }; // festivi (8 dicembre, Natale…): niente HR Point
      return { date: day, slots: daySlots(day, hours.filter(x => x.weekday === wd), t.minutes, busy, now) };
    });
  }

  const bookingRow = b => ({ id: b.id, type_id: b.type_id, type_name: b.type_name, private: b.private, start: b.start_s, end: b.end_s, teams: b.teams, note: b.note,
    place: b.place, user: { id: b.user_id, name: b.user_name }, hr: { id: b.hr_user_id, name: b.hr_name } });
  const BOOKINGS = `SELECT b.*, to_char(b.start_at, 'YYYY-MM-DD"T"HH24:MI') AS start_s, to_char(b.end_at, 'YYYY-MM-DD"T"HH24:MI') AS end_s, t.name AS type_name, t.private, t.place, u.name AS user_name, h.name AS hr_name FROM hr_point_bookings b
    JOIN hr_point_types t ON t.id = b.type_id JOIN users u ON u.id = b.user_id LEFT JOIN users h ON h.id = b.hr_user_id`;

  app.get('/api/hr-point', async (req, res) => {
    const { rows: types } = await db.query(`SELECT t.id, t.name, t.minutes, t.private, t.place, t.hr_user_id, u.name AS hr_name FROM hr_point_types t
      LEFT JOIN users u ON u.id = t.hr_user_id WHERE t.active ORDER BY t.sort, t.id`);
    const { rows: mine } = await db.query(`${BOOKINGS} WHERE b.user_id = $1 AND b.status = 'prenotato' AND b.end_at >= $2 ORDER BY b.start_at`, [req.user.id, nowRome()]);
    res.json({ types: types.map(t => ({ id: t.id, name: t.name, minutes: t.minutes, private: t.private, place: t.place, hr: t.hr_user_id ? { id: t.hr_user_id, name: t.hr_name } : null })),
      mine: mine.map(bookingRow), is_hr: await isHr(req.user.id), can_admin: Boolean(isAdmin(req)) });
  });

  app.get('/api/hr-point/slots', async (req, res) => {
    const t = await typeOf(v.int(req.query.type, 'tipo', { min: 1 }));
    const week = DAY.test(String(req.query.week || '')) ? mondayOf(String(req.query.week)) : mondayOf(nowRome().slice(0, 10));
    res.json({ week, hr: { id: t.hr_user_id, name: t.hr_name }, minutes: t.minutes, place: t.place, days: await weekSlots(req, t, week) });
  });

  app.post('/api/hr-point/bookings', async (req, res) => {
    const b = req.body || {};
    const t = await typeOf(v.int(b.type_id, 'tipo', { min: 1 }));
    const start = String(b.start || '').slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)) throw new HttpError(400, 'Scegli un orario');
    if (t.hr_user_id === req.user.id) throw new HttpError(400, 'Sei tu l\'incaricato di questo appuntamento');
    const days = await weekSlots(req, t, mondayOf(start.slice(0, 10)));
    const slot = days.flatMap(d => d.slots).find(s => s.start === start);
    if (!slot) throw new HttpError(400, 'Questo orario non è tra quelli di HR Point');
    if (!slot.free) throw new HttpError(409, 'Questo orario non è più libero: scegline un altro');
    const note = v.text(b.note, 'note', { max: 500 }) || '';
    const teams = b.teams === true;
    let booking;
    try {
      ({ rows: [booking] } = await db.query(`INSERT INTO hr_point_bookings (type_id, user_id, hr_user_id, start_at, end_at, teams, note) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [t.id, req.user.id, t.hr_user_id, `${slot.start}:00`, `${slot.end}:00`, teams, note]));
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'Questo orario è appena stato preso: scegline un altro');
      throw err;
    }
    // invito Outlook a tutti e due (dal calendario di chi prenota)
    let warning = '';
    try {
      const pin = Boolean(req.user.via_pin);
      const tk = await token(pin ? t.hr_user_id : req.user.id);
      const subject = t.private ? 'Appuntamento HR Point' : `HR Point · ${t.name}`;
      const event = await cal(tk, 'POST', '/me/events', { body: {
        subject, start: { dateTime: `${slot.start}:00`, timeZone: TIMEZONE }, end: { dateTime: `${slot.end}:00`, timeZone: TIMEZONE },
        location: { displayName: teams ? 'Microsoft Teams' : (t.place || 'HR Point') },
        body: { contentType: 'text', content: t.private ? 'Appuntamento riservato preso da Alma Space › HR Point.' : `Preso da Alma Space › HR Point.${note ? `\n\n${note}` : ''}` },
        attendees: pin ? [{ type: 'required', emailAddress: { address: req.user.email, name: req.user.name || '' } }] : t.hr_email ? [{ type: 'required', emailAddress: { address: t.hr_email, name: t.hr_name || '' } }] : [],
        isReminderOn: true, reminderMinutesBeforeStart: 60, categories: ['Alma Planet'],
        ...(teams ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
      } });
      await db.query('UPDATE hr_point_bookings SET event_id = $2 WHERE id = $1', [booking.id, event?.id ? `${pin ? 'hr:' : ''}${event.id}` : '']);
    } catch (err) {
      warning = 'Appuntamento preso, ma l\'invito Outlook non è partito: l\'HR lo vede comunque in Alma Space.';
      console.warn('[hr point] invito', err.message);
    }
    await notifier.notify({ userIds: [t.hr_user_id], actorId: req.user.id, kind: 'hr',
      body: `ha preso un appuntamento HR Point${t.private ? '' : ` (${t.name})`} per ${itWhen(slot.start)}.`, link: '/hr-point/hr' }).catch(() => {});
    res.status(201).json({ id: booking.id, start: slot.start, end: slot.end, warning });
  });

  app.delete('/api/hr-point/bookings/:id', async (req, res) => {
    const { rows: [b] } = await db.query(`${BOOKINGS} WHERE b.id = $1`, [v.int(req.params.id, 'id', { min: 1 })]);
    if (!b || b.status !== 'prenotato') throw new HttpError(404, 'Appuntamento non trovato');
    const mine = b.user_id === req.user.id;
    if (!mine && b.hr_user_id !== req.user.id && !isAdmin(req)) throw new HttpError(403, 'Lo annulla chi l\'ha preso o l\'incaricato HR');
    await db.query("UPDATE hr_point_bookings SET status = 'annullato' WHERE id = $1", [b.id]);
    const suHr = String(b.event_id || '').startsWith('hr:'); // evento nel calendario dell'incaricato (prenotato col PIN)
    if (suHr) { const tk = await token(b.hr_user_id).catch(() => null); if (tk) await cal(tk, 'DELETE', `/me/events/${encodeURIComponent(b.event_id.slice(3))}`).catch(() => {}); }
    else if (mine && b.event_id) { const tk = await token(req.user.id).catch(() => null); if (tk) await cal(tk, 'DELETE', `/me/events/${encodeURIComponent(b.event_id)}`).catch(() => {}); }
    const other = mine ? b.hr_user_id : b.user_id;
    await notifier.notify({ userIds: [other], actorId: req.user.id, kind: 'hr',
      body: `ha annullato l'appuntamento HR Point di ${itWhen(b.start_s)}${!mine && b.event_id && !suHr ? ': togli l\'evento dal tuo calendario Outlook' : ''}.`, link: mine ? '/hr-point/hr' : '/hr-point' }).catch(() => {});
    res.json({ ok: true });
  });

  // ── per l'HR ────────────────────────────────────────────────────────────────────────────────────────
  app.get('/api/hr-point/hr', async (req, res) => {
    const admin = Boolean(isAdmin(req));
    if (!admin && !(await isHr(req.user.id))) throw new HttpError(403, 'Questa pagina è per chi segue HR Point');
    const week = DAY.test(String(req.query.week || '')) ? mondayOf(String(req.query.week)) : mondayOf(nowRome().slice(0, 10));
    const { rows } = await db.query(`${BOOKINGS} WHERE b.status = 'prenotato' AND b.start_at >= $1 AND b.start_at < $2 ${admin ? '' : 'AND b.hr_user_id = $3'} ORDER BY b.start_at`,
      admin ? [week, addDays(week, 7)] : [week, addDays(week, 7), req.user.id]);
    const { rows: types } = await db.query(`SELECT t.*, u.name AS hr_name FROM hr_point_types t LEFT JOIN users u ON u.id = t.hr_user_id ORDER BY t.sort, t.id`);
    const { rows: hrs } = await db.query(`SELECT DISTINCT u.id, u.name FROM hr_point_types t JOIN users u ON u.id = t.hr_user_id WHERE t.active ORDER BY u.name`);
    const hours = {};
    for (const p of [{ id: req.user.id }, ...hrs]) hours[p.id] = await hoursOf(p.id);
    res.json({ week, bookings: rows.map(b => ({ ...bookingRow(b), private_note: b.private && b.hr_user_id !== req.user.id ? '' : b.note })), can_admin: admin,
      types: types.map(t => ({ id: t.id, name: t.name, hr_user_id: t.hr_user_id, hr_name: t.hr_name, minutes: t.minutes, private: t.private, place: t.place, active: t.active })),
      people: hrs, hours });
  });

  app.put('/api/hr-point/types', async (req, res) => {
    if (!isAdmin(req)) throw new HttpError(403, 'Chi segue cosa lo decidono gli amministratori e il team HR');
    const list = Array.isArray(req.body?.types) ? req.body.types.slice(0, 40) : null;
    if (!list) throw new HttpError(400, 'Elenco non valido');
    for (const [i, x] of list.entries()) {
      const name = v.text(x.name, 'nome', { max: 80, required: true });
      const hr = x.hr_user_id ? v.int(x.hr_user_id, 'incaricato', { min: 1 }) : null;
      if (hr && !(await db.query('SELECT 1 FROM users WHERE id = $1', [hr])).rowCount) throw new HttpError(400, 'Incaricato non trovato');
      const minutes = [15, 30, 45, 60].includes(Number(x.minutes)) ? Number(x.minutes) : 30;
      const vals = [name, hr, minutes, x.private === true, v.text(x.place, 'luogo', { max: 200 }) || '', i + 1, x.active !== false];
      if (x.id) await db.query('UPDATE hr_point_types SET name = $2, hr_user_id = $3, minutes = $4, private = $5, place = $6, sort = $7, active = $8 WHERE id = $1', [v.int(x.id, 'id', { min: 1 }), ...vals]);
      else await db.query('INSERT INTO hr_point_types (name, hr_user_id, minutes, private, place, sort, active) VALUES ($1, $2, $3, $4, $5, $6, $7)', vals);
    }
    res.json({ ok: true });
  });

  app.put('/api/hr-point/hours', async (req, res) => {
    const uid = req.body?.user_id ? v.int(req.body.user_id, 'persona', { min: 1 }) : req.user.id;
    if (uid !== req.user.id && !isAdmin(req)) throw new HttpError(403, 'Le ore di un collega le cambiano gli amministratori e il team HR');
    if (uid === req.user.id && !isAdmin(req) && !(await isHr(uid))) throw new HttpError(403, 'Le ore di HR Point le mettono gli incaricati HR');
    const list = Array.isArray(req.body?.hours) ? req.body.hours.slice(0, 30) : null;
    if (!list) throw new HttpError(400, 'Elenco non valido');
    const clean = list.map(x => {
      const weekday = v.int(x.weekday, 'giorno', { min: 1, max: 5 });
      if (!HM.test(String(x.start)) || !HM.test(String(x.end)) || x.start >= x.end) throw new HttpError(400, 'Orario non valido');
      return [weekday, x.start, x.end];
    });
    await db.query('DELETE FROM hr_point_hours WHERE user_id = $1', [uid]);
    for (const [weekday, start, end] of clean) await db.query('INSERT INTO hr_point_hours (user_id, weekday, start_hm, end_hm) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [uid, weekday, start, end]);
    res.json({ hours: await hoursOf(uid) });
  });

  // per la Home: il mio prossimo appuntamento
  app.locals.hrPointNext = async uid => {
    const { rows: [b] } = await db.query(`${BOOKINGS} WHERE b.user_id = $1 AND b.status = 'prenotato' AND b.end_at >= $2 ORDER BY b.start_at LIMIT 1`, [uid, nowRome()]);
    return b ? bookingRow(b) : null;
  };
}

module.exports = { registerHrPoint, daySlots, mondayOf };
