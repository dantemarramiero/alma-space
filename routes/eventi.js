// Alma Agorà · Eventi interni (ALM2-102, tavole F3/F4 approvate da Dante il 30/11/2026; funzioni nuove dalle tavole
// p-evento e p-evento-edit approvate il 01/12/2026).
// Chiunque crea un evento e ne diventa l'organizzatore; lo modifica o lo toglie chi organizza o un amministratore.
// Ognuno risponde «Vengo / Non vengo» (+ ospiti) fino alla chiusura delle adesioni; quando i posti sono finiti «Vengo»
// mette in lista d'attesa e, appena si libera un posto, entra il primo della lista (con un avviso). I numeri li vedono
// tutti, l'elenco completo (chi viene, chi no, chi non ha risposto, in attesa, esportabile) solo chi organizza.
// Novità: copertina, dove (posto con indirizzo, Teams, sede), programma, domande a chi aderisce con i totali, domande e
// messaggi sotto l'evento, biglietto con QR che chi organizza inquadra all'ingresso (check-in).
// Le foto si aprono il giorno dell'evento: ognuno carica le sue, le toglie chi le ha caricate o chi organizza.
const crypto = require('crypto');
const QRCode = require('qrcode');
const { HttpError, v } = require('../lib/http');
const { checkOwnMedia } = require('../lib/media');
const { romeNow } = require('../lib/workdays');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const today = () => romeNow(new Date()).day;
const DAY = col => `to_char(${col}, 'YYYY-MM-DD')`;
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newToken = () => crypto.randomBytes(12).toString('base64url');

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
         e.remind_noreply_days, e.remind_going_days, e.cover_media_id, e.place_kind, e.address, e.online_url,
         (SELECT COUNT(*)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'si') AS going,
         (SELECT COUNT(*)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'no') AS not_going,
         (SELECT COUNT(*)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'attesa') AS waiting,
         (SELECT COALESCE(SUM(r.guests), 0)::int FROM company_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'si') AS guests,
         (SELECT COUNT(*)::int FROM company_event_photos p WHERE p.event_id = e.id) AS photo_count,
         COALESCE(e.cover_media_id, (SELECT p.media_id FROM company_event_photos p WHERE p.event_id = e.id ORDER BY p.id LIMIT 1)) AS cover_id,
         my.answer AS my_answer, COALESCE(my.guests, 0) AS my_guests
    FROM company_events e
    LEFT JOIN company_event_rsvps my ON my.event_id = e.id AND my.user_id = $1`;

function registerEventi(app, deps) {
  const { db, isAdmin, baseUrl = '' } = deps;
  const canEdit = (req, e) => Boolean(isAdmin(req) || e.organizer_id === req.user.id);
  const rsvpOpen = (e, day = today()) => day <= e.starts_on && (!e.rsvp_by || day <= e.rsvp_by);
  const photosOpen = (e, day = today()) => e.starts_on <= day;
  const shape = (req, e) => ({ ...e, can_edit: canEdit(req, e), rsvp_open: rsvpOpen(e), photos_open: photosOpen(e) });
  const ticketUrl = (id, token) => `${baseUrl}/app#/eventi/${id}/checkin/${token}`;

  async function eventById(req, id) {
    const { rows: [e] } = await db.query(`${EVENT_SELECT} WHERE e.id = $2`, [req.user.id, id]);
    if (!e) throw new HttpError(404, 'Evento non trovato');
    return e;
  }
  const activeIds = async () => (await db.query('SELECT id FROM users WHERE suspended_at IS NULL')).rows.map(r => r.id);
  const idParam = req => v.int(req.params.id, 'evento', { min: 1 });

  // Si è liberato un posto: entra chi aspetta da più tempo (con i suoi ospiti), finché ci stanno. Avviso a chi entra.
  async function promote(e, actorId) {
    if (!e.capacity) {
      const { rows } = await db.query(`UPDATE company_event_rsvps SET answer = 'si', ticket_token = COALESCE(ticket_token, md5(random()::text || clock_timestamp()::text)), updated_at = now()
        WHERE event_id = $1 AND answer = 'attesa' RETURNING user_id`, [e.id]);
      return notifyPromoted(e, rows.map(r => r.user_id), actorId);
    }
    const { rows: [{ used }] } = await db.query("SELECT COALESCE(SUM(1 + guests), 0)::int AS used FROM company_event_rsvps WHERE event_id = $1 AND answer = 'si'", [e.id]);
    const { rows: queue } = await db.query("SELECT user_id, guests FROM company_event_rsvps WHERE event_id = $1 AND answer = 'attesa' ORDER BY updated_at, user_id", [e.id]);
    let free = e.capacity - used;
    const ids = [];
    for (const r of queue) {
      if (1 + r.guests > free) break; // si rispetta l'ordine: chi è primo resta primo
      free -= 1 + r.guests;
      await db.query("UPDATE company_event_rsvps SET answer = 'si', ticket_token = COALESCE(ticket_token, $3), updated_at = now() WHERE event_id = $1 AND user_id = $2", [e.id, r.user_id, newToken()]);
      ids.push(r.user_id);
    }
    return notifyPromoted(e, ids, actorId);
  }
  async function notifyPromoted(e, ids, actorId) {
    if (!ids.length) return 0;
    const when = `${whenText(e)}${e.place ? ` · ${e.place}` : ''}`;
    return sendEvento(deps, { ids, actorId: actorId || e.organizer_id, e, bell: `ti ha fatto entrare a «${e.title}»: si è liberato un posto, ci vediamo il ${when}.`,
      plain: `Si è liberato un posto: sei dentro per «${e.title}» del ${when}.` }).catch(err => { console.warn('[eventi] avviso lista d\'attesa non inviato', err.message); return 0; });
  }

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

  // domande con la mia risposta e i totali (fra chi viene) per le scelte e i sì/no
  async function questionsOf(e, userId) {
    const { rows: qs } = await db.query('SELECT id, kind, label, options FROM company_event_questions WHERE event_id = $1 ORDER BY position, id', [e.id]);
    if (!qs.length) return [];
    const { rows: ans } = await db.query(`SELECT a.question_id, a.user_id, a.value FROM company_event_answers a
      JOIN company_event_rsvps r ON r.event_id = $1 AND r.user_id = a.user_id AND r.answer IN ('si', 'attesa')
      WHERE a.question_id = ANY($2::int[])`, [e.id, qs.map(q => q.id)]);
    return qs.map(q => {
      const mine = ans.find(a => a.question_id === q.id && a.user_id === userId);
      const totals = {};
      if (q.kind !== 'testo') for (const a of ans) if (a.question_id === q.id) totals[a.value] = (totals[a.value] || 0) + 1;
      return { ...q, my_value: mine ? mine.value : null, totals: q.kind === 'testo' ? undefined : totals,
        answered: ans.filter(a => a.question_id === q.id).length };
    });
  }

  // ── scheda: numeri e nomi di chi viene per tutti (ALM2-188); chi non viene, chi non risponde ed export per chi organizza ──
  app.get('/api/eventi/:id', async (req, res) => {
    const e = shape(req, await eventById(req, idParam(req)));
    const { rows: rsvps } = await db.query(`SELECT r.user_id, r.answer, r.guests, r.updated_at, r.ticket_token, r.checked_in_at FROM company_event_rsvps r
      JOIN users u ON u.id = r.user_id WHERE r.event_id = $1 ORDER BY r.updated_at, r.user_id`, [e.id]);
    const goingIds = rsvps.filter(r => r.answer === 'si').map(r => r.user_id);
    const waitList = rsvps.filter(r => r.answer === 'attesa');
    const answered = new Set(rsvps.map(r => r.user_id));
    const noReply = (await activeIds()).filter(id => !answered.has(id));
    const { rows: photos } = await db.query(`SELECT p.id, p.media_id, p.user_id, m.width, m.height FROM company_event_photos p
      JOIN media m ON m.id = p.media_id WHERE p.event_id = $1 ORDER BY p.id DESC`, [e.id]);
    const { rows: program } = await db.query('SELECT id, time, title, note FROM company_event_program WHERE event_id = $1 ORDER BY position, id', [e.id]);
    const { rows: comments } = await db.query(`SELECT id, user_id, parent_id, body, created_at FROM company_event_comments WHERE event_id = $1 ORDER BY id`, [e.id]);
    const me = rsvps.find(r => r.user_id === req.user.id);
    let ticket = null;
    if (me && me.answer === 'si') {
      let token = me.ticket_token;
      if (!token) { // adesioni di prima del biglietto: il biglietto nasce alla prima apertura
        token = newToken();
        await db.query('UPDATE company_event_rsvps SET ticket_token = $3 WHERE event_id = $1 AND user_id = $2 AND ticket_token IS NULL', [e.id, req.user.id, token]);
      }
      ticket = { qr: await QRCode.toString(ticketUrl(e.id, token), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 180 }), guests: me.guests, checked_in_at: me.checked_in_at };
    }
    res.json({
      ...e,
      no_reply: noReply.length,
      going_preview: goingIds.slice(0, 8),
      attendees: rsvps.filter(r => r.answer === 'si').map(r => ({ user_id: r.user_id, guests: r.guests })),
      waiting_position: me && me.answer === 'attesa' ? waitList.findIndex(r => r.user_id === req.user.id) + 1 : null,
      checked_in: e.can_edit ? rsvps.filter(r => r.answer === 'si' && r.checked_in_at).length : undefined,
      people: e.can_edit ? {
        going: rsvps.filter(r => r.answer === 'si').map(r => ({ user_id: r.user_id, guests: r.guests, checked_in_at: r.checked_in_at })),
        waiting: waitList.map(r => ({ user_id: r.user_id, guests: r.guests })),
        not_going: rsvps.filter(r => r.answer === 'no').map(r => r.user_id),
        no_reply: noReply,
      } : undefined,
      ticket,
      program,
      questions: await questionsOf(e, req.user.id),
      comments: comments.map(c => ({ ...c, can_delete: e.can_edit || c.user_id === req.user.id })),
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
    if (b.cover_media_id !== undefined) f.cover_media_id = v.int(b.cover_media_id, 'Copertina', { min: 1, nullable: true });
    if (b.place_kind !== undefined) f.place_kind = v.oneOf(b.place_kind, 'Dove', ['posto', 'online', 'sede']);
    if (b.address !== undefined) f.address = v.text(b.address, 'Indirizzo', { max: 200 }) || '';
    if (b.online_url !== undefined) {
      f.online_url = v.text(b.online_url, 'Link di Teams', { max: 1000 }) || '';
      if (f.online_url && !/^https:\/\/\S+$/.test(f.online_url)) throw new HttpError(400, 'Il link di Teams deve cominciare con https://');
    }
    return f;
  }
  function readProgram(list) {
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.length > 20) throw new HttpError(400, 'Il programma ha al massimo 20 tappe');
    return list.map(p => {
      const time = v.text(p?.time ?? '', 'Ora della tappa', { max: 5 }) || '';
      if (time && !TIME_RE.test(time)) throw new HttpError(400, `L'ora «${time}» del programma non è valida (es. 19:00)`);
      return { time, title: v.text(p?.title, 'Tappa del programma', { max: 120, required: true }), note: v.text(p?.note ?? '', 'Nota della tappa', { max: 200 }) || '' };
    });
  }
  function readQuestions(list) {
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.length > 8) throw new HttpError(400, 'Al massimo 8 domande');
    return list.map(q => {
      const kind = v.oneOf(q?.kind, 'Tipo di domanda', ['scelta', 'si_no', 'testo']);
      if (!kind) throw new HttpError(400, 'Scegli il tipo di domanda');
      const label = v.text(q?.label, 'Domanda', { max: 80, required: true });
      let options = [];
      if (kind === 'scelta') {
        options = [...new Set((Array.isArray(q.options) ? q.options : []).map(o => v.text(o, 'Risposta', { max: 40 })).filter(Boolean))];
        if (options.length < 2 || options.length > 8) throw new HttpError(400, `«${label}»: servono da 2 a 8 risposte`);
      }
      return { id: q.id ? v.int(q.id, 'domanda', { min: 1 }) : null, kind, label, options };
    });
  }
  async function saveProgram(eventId, program) {
    if (!program) return;
    await db.query('DELETE FROM company_event_program WHERE event_id = $1', [eventId]);
    for (const [i, p] of program.entries()) await db.query('INSERT INTO company_event_program (event_id, position, time, title, note) VALUES ($1, $2, $3, $4, $5)', [eventId, i, p.time, p.title, p.note]);
  }
  // le domande che restano tengono le risposte già date; quelle tolte se le portano via
  async function saveQuestions(eventId, questions) {
    if (!questions) return;
    const keep = questions.filter(q => q.id).map(q => q.id);
    await db.query('DELETE FROM company_event_questions WHERE event_id = $1 AND NOT (id = ANY($2::int[]))', [eventId, keep]);
    for (const [i, q] of questions.entries()) {
      const { rowCount } = q.id ? await db.query('UPDATE company_event_questions SET position = $3, kind = $4, label = $5, options = $6 WHERE id = $1 AND event_id = $2',
        [q.id, eventId, i, q.kind, q.label, JSON.stringify(q.options)]) : { rowCount: 0 };
      if (!rowCount) await db.query('INSERT INTO company_event_questions (event_id, position, kind, label, options) VALUES ($1, $2, $3, $4, $5)', [eventId, i, q.kind, q.label, JSON.stringify(q.options)]);
    }
  }
  const checkDates = e => {
    if (e.rsvp_by && e.rsvp_by > e.starts_on) throw new HttpError(400, 'Le adesioni devono chiudere entro il giorno dell\'evento');
    if (e.starts_time && e.ends_time && e.ends_time <= e.starts_time) throw new HttpError(400, 'L\'orario di fine viene prima di quello di inizio');
  };

  app.post('/api/eventi', async (req, res) => {
    const b = req.body || {};
    const f = { remind_noreply_days: 3, remind_going_days: 1, ...fields(b, { create: true }) };
    const program = readProgram(b.program), questions = readQuestions(b.questions);
    checkDates(f);
    if (f.cover_media_id) await checkOwnMedia(db, [f.cover_media_id], req.user.id);
    const keys = Object.keys(f);
    const { rows: [row] } = await db.query(
      `INSERT INTO company_events (${keys.join(', ')}, organizer_id, created_by) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}, $${keys.length + 1}) RETURNING id`,
      [...keys.map(k => f[k]), req.user.id]);
    await saveProgram(row.id, program);
    await saveQuestions(row.id, questions?.map(q => ({ ...q, id: null })));
    res.status(201).json(shape(req, await eventById(req, row.id)));
  });

  app.patch('/api/eventi/:id', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'evento lo modifica chi lo organizza');
    const b = req.body || {};
    const f = fields(b, { create: false });
    const program = readProgram(b.program), questions = readQuestions(b.questions);
    checkDates({ ...e, ...f });
    if (f.cover_media_id && f.cover_media_id !== e.cover_media_id) await checkOwnMedia(db, [f.cover_media_id], req.user.id);
    const keys = Object.keys(f);
    await saveProgram(e.id, program);
    await saveQuestions(e.id, questions);
    if (keys.length) {
      await db.query(`UPDATE company_events SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [e.id, ...keys.map(k => f[k])]);
      const n = await eventById(req, e.id);
      // più posti (o nessun limite): entra chi era in lista d'attesa
      if (f.capacity !== undefined && (f.capacity === null || f.capacity > (e.capacity || 0))) await promote(n, req.user.id);
      // data, orario o luogo cambiati: lo sanno subito quelli che hanno detto «Vengo»
      const moved = ['starts_on', 'starts_time', 'place'].filter(k => f[k] !== undefined && f[k] !== e[k]);
      if (moved.length) {
        const { rows } = await db.query("SELECT user_id FROM company_event_rsvps WHERE event_id = $1 AND answer = 'si'", [e.id]);
        const where = `${whenText(n)}${n.place ? ` · ${n.place}` : ''}`;
        await sendEvento(deps, { ids: rows.map(r => r.user_id).filter(id => id !== req.user.id), actorId: req.user.id, e: n,
          bell: `ha cambiato «${n.title}»: ora è il ${where}`, plain: `«${n.title}» è cambiato: ora è il ${where}.` })
          .catch(err => console.warn('[eventi] avviso del cambio non inviato', err.message));
      }
    }
    res.json(shape(req, await eventById(req, e.id)));
  });

  app.delete('/api/eventi/:id', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'evento lo toglie chi lo organizza');
    await db.query('DELETE FROM company_events WHERE id = $1', [e.id]);
    res.json({ ok: true });
  });

  // ── «Vengo / Non vengo» (+ ospiti); a posti finiti «Vengo» mette in lista d'attesa ──
  app.put('/api/eventi/:id/risposta', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!rsvpOpen(e)) throw new HttpError(409, 'Le adesioni sono chiuse');
    const b = req.body || {};
    if (b.answer === null) {
      await db.query('DELETE FROM company_event_rsvps WHERE event_id = $1 AND user_id = $2', [e.id, req.user.id]);
      if (e.my_answer === 'si') await promote(e);
      return res.json(shape(req, await eventById(req, e.id)));
    }
    const asked = v.oneOf(b.answer, 'Risposta', ['si', 'no']);
    if (!asked) throw new HttpError(400, 'Rispondi «Vengo» o «Non vengo»');
    const guests = asked === 'si' ? v.int(b.guests ?? 0, 'Ospiti', { min: 0, max: 5 }) : 0;
    if (guests && !e.guests_allowed) throw new HttpError(400, 'Per questo evento non si portano ospiti');
    let answer = asked;
    if (asked === 'si' && e.capacity) {
      const mine = e.my_answer === 'si' ? 1 + e.my_guests : 0;
      if (e.going + e.guests - mine + 1 + guests > e.capacity) {
        // chi è già dentro e chiede un ospite in più non perde il suo posto
        if (e.my_answer === 'si') throw new HttpError(409, 'Non ci sono abbastanza posti per i tuoi ospiti');
        answer = 'attesa';
      }
    }
    // in lista d'attesa si resta al proprio posto in fila se si cambiano solo gli ospiti
    await db.query(`INSERT INTO company_event_rsvps (event_id, user_id, answer, guests, ticket_token) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (event_id, user_id) DO UPDATE SET answer = EXCLUDED.answer, guests = EXCLUDED.guests,
        ticket_token = COALESCE(company_event_rsvps.ticket_token, EXCLUDED.ticket_token),
        updated_at = CASE WHEN company_event_rsvps.answer = 'attesa' AND EXCLUDED.answer = 'attesa' THEN company_event_rsvps.updated_at ELSE now() END`,
    [e.id, req.user.id, answer, guests, answer === 'si' ? newToken() : null]);
    if (e.my_answer === 'si' && (answer !== 'si' || guests < e.my_guests)) await promote(e);
    res.json(shape(req, await eventById(req, e.id)));
  });

  // ── le mie scelte alle domande di chi organizza ──
  app.put('/api/eventi/:id/scelte', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!['si', 'attesa'].includes(e.my_answer)) throw new HttpError(409, 'Le scelte si fanno dopo aver detto «Vengo»');
    if (!rsvpOpen(e)) throw new HttpError(409, 'Le adesioni sono chiuse');
    const answers = (req.body || {}).answers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new HttpError(400, 'Risposte non valide');
    const { rows: qs } = await db.query('SELECT id, kind, label, options FROM company_event_questions WHERE event_id = $1', [e.id]);
    for (const [qid, raw] of Object.entries(answers)) {
      const q = qs.find(x => x.id === Number(qid));
      if (!q) throw new HttpError(400, 'Domanda non trovata');
      const value = raw === null ? '' : v.text(raw, q.label, { max: 300 });
      if (value && q.kind === 'scelta' && !q.options.includes(value)) throw new HttpError(400, `«${value}» non è fra le risposte di «${q.label}»`);
      if (value && q.kind === 'si_no' && !['si', 'no'].includes(value)) throw new HttpError(400, `Rispondi sì o no a «${q.label}»`);
      if (!value) await db.query('DELETE FROM company_event_answers WHERE question_id = $1 AND user_id = $2', [q.id, req.user.id]);
      else await db.query(`INSERT INTO company_event_answers (question_id, user_id, value) VALUES ($1, $2, $3)
        ON CONFLICT (question_id, user_id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [q.id, req.user.id, value]);
    }
    res.json({ questions: await questionsOf(e, req.user.id) });
  });

  // ── domande e messaggi sotto l'evento ──
  app.post('/api/eventi/:id/messaggi', async (req, res) => {
    const e = await eventById(req, idParam(req));
    const b = req.body || {};
    const body = v.text(b.body, 'Messaggio', { max: 2000, required: true });
    let parent = null;
    if (b.parent_id) {
      ({ rows: [parent] } = await db.query('SELECT id, user_id, parent_id FROM company_event_comments WHERE id = $1 AND event_id = $2', [v.int(b.parent_id, 'messaggio', { min: 1 }), e.id]));
      if (!parent) throw new HttpError(404, 'Messaggio non trovato');
    }
    const parentId = parent ? (parent.parent_id || parent.id) : null; // si risponde sempre sotto il messaggio principale
    const { rows: [c] } = await db.query('INSERT INTO company_event_comments (event_id, user_id, parent_id, body) VALUES ($1, $2, $3, $4) RETURNING id, user_id, parent_id, body, created_at',
      [e.id, req.user.id, parentId, body]);
    // chi organizza sa dei messaggi nuovi; chi ha scritto il messaggio sa delle risposte
    const ids = new Set();
    if (e.organizer_id && e.organizer_id !== req.user.id) ids.add(e.organizer_id);
    if (parentId) {
      const { rows: [root] } = await db.query('SELECT user_id FROM company_event_comments WHERE id = $1', [parentId]);
      if (root?.user_id && root.user_id !== req.user.id) ids.add(root.user_id);
    }
    const short = body.length > 90 ? `${body.slice(0, 90)}…` : body;
    await sendEvento(deps, { ids: [...ids], actorId: req.user.id, e,
      bell: `${parentId ? 'ha risposto' : 'ha scritto'} in «${e.title}»: ${short}`, plain: `${req.user.name || 'Un collega'} in «${e.title}»: ${short}` })
      .catch(err => console.warn('[eventi] avviso del messaggio non inviato', err.message));
    res.status(201).json({ ...c, can_delete: true });
  });

  app.delete('/api/eventi/:id/messaggi/:cid', async (req, res) => {
    const e = await eventById(req, idParam(req));
    const { rows: [c] } = await db.query('SELECT id, user_id FROM company_event_comments WHERE id = $1 AND event_id = $2', [v.int(req.params.cid, 'messaggio', { min: 1 }), e.id]);
    if (!c) throw new HttpError(404, 'Messaggio non trovato');
    if (!canEdit(req, e) && c.user_id !== req.user.id) throw new HttpError(403, 'Il messaggio lo toglie chi l\'ha scritto o chi organizza');
    await db.query('DELETE FROM company_event_comments WHERE id = $1', [c.id]);
    res.json({ ok: true });
  });

  // ── check-in all'ingresso: chi organizza inquadra il QR del biglietto ──
  app.post('/api/eventi/:id/checkin', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!canEdit(req, e)) throw new HttpError(403, 'Il check-in lo fa chi organizza');
    const token = v.text((req.body || {}).token, 'biglietto', { max: 64, required: true });
    const { rows: [r] } = await db.query(`SELECT r.user_id, r.answer, r.guests, r.checked_in_at, u.name FROM company_event_rsvps r JOIN users u ON u.id = r.user_id
      WHERE r.event_id = $1 AND r.ticket_token = $2`, [e.id, token]);
    if (!r) throw new HttpError(404, 'Biglietto non valido per questo evento');
    if (r.answer !== 'si') throw new HttpError(409, `${r.name} non risulta fra chi viene`);
    const already = Boolean(r.checked_in_at);
    const at = already ? r.checked_in_at : (await db.query('UPDATE company_event_rsvps SET checked_in_at = now() WHERE event_id = $1 AND user_id = $2 RETURNING checked_in_at', [e.id, r.user_id])).rows[0].checked_in_at;
    const { rows: [{ n }] } = await db.query("SELECT COUNT(*)::int AS n FROM company_event_rsvps WHERE event_id = $1 AND answer = 'si' AND checked_in_at IS NOT NULL", [e.id]);
    res.json({ user_id: r.user_id, name: r.name, guests: r.guests, checked_in_at: at, already, checked_in: n, going: e.going });
  });

  // ── nel calendario: file .ics (Outlook, telefono) ──
  app.get('/api/eventi/:id/ics', async (req, res) => {
    const e = await eventById(req, idParam(req));
    const ics = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const d = e.starts_on.replace(/-/g, '');
    const t = x => `${x.replace(':', '')}00`;
    const next = new Date(`${e.starts_on}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    const when = e.starts_time
      ? [`DTSTART;TZID=Europe/Rome:${d}T${t(e.starts_time)}`, `DTEND;TZID=Europe/Rome:${d}T${t(e.ends_time || addHours(e.starts_time, 2))}`]
      : [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`];
    const where = placeText(e);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Almacis//Alma Space//IT', 'BEGIN:VEVENT',
      `UID:evento-${e.id}@alma-space`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, ...when,
      `SUMMARY:${ics(e.title)}`, where ? `LOCATION:${ics(where)}` : null,
      `DESCRIPTION:${ics(`${e.description ? `${e.description}\n\n` : ''}${baseUrl}/app#/eventi/${e.id}`)}`, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean);
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="evento-${e.id}.ics"` });
    res.send(`${lines.join('\r\n')}\r\n`);
  });

  // ── elenco per chi organizza, in Excel (CSV con il punto e virgola), con le risposte alle domande ──
  app.get('/api/eventi/:id/export', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!canEdit(req, e)) throw new HttpError(403, 'L\'elenco completo lo vede chi organizza');
    const { rows } = await db.query(`SELECT u.id, u.name, u.email, r.answer, r.guests, r.updated_at, r.checked_in_at FROM company_event_rsvps r JOIN users u ON u.id = r.user_id
      WHERE r.event_id = $1 ORDER BY CASE r.answer WHEN 'si' THEN 0 WHEN 'attesa' THEN 1 ELSE 2 END, u.name`, [e.id]);
    const { rows: qs } = await db.query('SELECT id, label FROM company_event_questions WHERE event_id = $1 ORDER BY position, id', [e.id]);
    const { rows: ans } = qs.length ? await db.query('SELECT question_id, user_id, value FROM company_event_answers WHERE question_id = ANY($1::int[])', [qs.map(q => q.id)]) : { rows: [] };
    const val = (q, u) => { const a = ans.find(x => x.question_id === q.id && x.user_id === u); return a ? (a.value === 'si' ? 'Sì' : a.value === 'no' ? 'No' : a.value) : ''; };
    const cell = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const fmt = d => (d ? new Date(d).toLocaleString('it-IT', { timeZone: 'Europe/Rome' }) : '');
    const ANS = { si: 'Viene', no: 'Non viene', attesa: 'In lista d\'attesa' };
    const lines = [['Nome', 'Email', 'Risposta', 'Ospiti', ...qs.map(q => q.label), 'Entrato', 'Risposto il'].map(cell).join(';'),
      ...rows.map(r => [r.name, r.email, ANS[r.answer], r.guests, ...qs.map(q => val(q, r.id)), fmt(r.checked_in_at), fmt(r.updated_at)].map(cell).join(';'))];
    const name = `adesioni-${e.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || e.id}.csv`;
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
    res.send(`﻿${lines.join('\r\n')}\r\n`);
  });

  // ── foto: dal giorno dell'evento ──
  app.post('/api/eventi/:id/foto', async (req, res) => {
    const e = await eventById(req, idParam(req));
    if (!photosOpen(e)) throw new HttpError(409, 'Le foto si caricano dal giorno dell\'evento');
    const ids = v.ids((req.body || {}).media_ids, 'foto') || [];
    if (!ids.length) throw new HttpError(400, 'Scegli almeno una foto');
    if (ids.length > 30) throw new HttpError(400, 'Al massimo 30 foto per volta');
    await checkOwnMedia(db, ids, req.user.id);
    for (const m of ids) await db.query('INSERT INTO company_event_photos (event_id, media_id, user_id) VALUES ($1, $2, $3)', [e.id, m, req.user.id]);
    res.status(201).json({ added: ids.length });
  });

  app.delete('/api/eventi/:id/foto/:photoId', async (req, res) => {
    const e = await eventById(req, idParam(req));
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
const addHours = (hhmm, n) => { const m = Math.min(23 * 60 + 59, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + n * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const placeText = e => (e.place_kind === 'online' ? `Online su Teams${e.online_url ? ` · ${e.online_url}` : ''}` : [e.place, e.address].filter(Boolean).join(', '));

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
