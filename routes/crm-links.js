// CRM: email, incontri, note e progetti su aziende e contatti, come negli A3 (canvas del 12–13/11/2026).
// - Email: si collegano dalla propria casella (mai in automatico); la scheda propone quelle scambiate con i contatti.
// - Incontri: dal proprio calendario con un clic, «Fissa un incontro», oppure da soli (lib/crm-sync.js) quando un
//   invitato ha un'email del CRM. «Togli» li stacca e non tornano più.
// - Note: come negli A3 (tipo, data, fissa in alto, @menzioni, file), anche sugli incontri.
// - Tutto quello che è collegato a un contatto ricade sulle aziende dove lavora alla data dell'email, dell'incontro
//   o della nota; sull'azienda si vede con «tramite <contatto>».
// Vede tutto chi vede l'azienda o il contatto (regole delle ASA in routes/crm.js).
const express = require('express');
const { HttpError, v } = require('../lib/http');
const { graph, graphAll, TIMEZONE } = require('../lib/graph');
const { history } = require('./condividi');
const proposte = require('../lib/proposte-persone');

const GRAPH = 'https://graph.microsoft.com/v1.0';
const NOTE_KINDS = ['nota', 'telefonata', 'riunione', 'decisione'];
const FILE_MAX = 20 * 1024 * 1024;
const MAX_ATTACHMENT = 20 * 1024 * 1024;
const MAX_EMAIL_ATTACHMENTS = 50 * 1024 * 1024;
const EVENT_SELECT = 'id,subject,start,end,isAllDay,location,organizer,attendees,webLink,onlineMeeting,iCalUId,isCancelled,categories';
const tz = { Prefer: `outlook.timezone="${TIMEZONE}"` };
const ISO_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const person = r => ({ name: r?.emailAddress?.name || '', address: (r?.emailAddress?.address || '').toLowerCase() });
const local = s => String(s || '').slice(0, 19);
const isAlma = e => (e.categories || []).some(c => c === 'Alma Planet' || c === 'Alma Planner');
const ts = col => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS')`;
const toBuffer = d => (Buffer.isBuffer(d) ? d : Buffer.from(d.buffer, d.byteOffset, d.byteLength));
const safeFilename = s => String(s || 'file').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
const nowRome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T').slice(0, 19);
function readWhen(value, field) {
  if (typeof value !== 'string' || !ISO_RE.test(value)) throw new HttpError(400, `Data «${field}» non valida`);
  return value.length === 10 ? `${value}T00:00:00` : value.length === 16 ? `${value}:00` : value.slice(0, 19);
}
async function msGraph(token, method, path, opts, what) {
  try { return await graph(token, method, path, opts); } catch (err) {
    if (err.status === 403) throw new HttpError(403, `Per ${what} serve il permesso di Microsoft: chiedi all'amministratore di approvarlo`);
    throw err;
  }
}

// Condizione «collegato a questa scheda» su una tabella di collegamenti (alias L) con la data D dell'elemento.
// Per un'azienda: collegato direttamente o a un contatto che ci lavorava a quella data. Per un contatto: solo diretto.
function linkCond(target, p, D) {
  if (target === 'contacts') return `L.contact_id = ${p}`;
  return `(L.subject_id = ${p} OR L.contact_id IN (SELECT cl.contact_id FROM crm_contact_links cl WHERE cl.subject_id = ${p}
            AND (cl.date_from IS NULL OR cl.date_from <= ${D}) AND (cl.date_to IS NULL OR cl.date_to >= ${D})))`;
}
const VIA = `CASE WHEN L.contact_id IS NOT NULL THEN (SELECT trim(concat_ws(' ', c.title, c.first_name, c.last_name)) FROM crm_contacts c WHERE c.id = L.contact_id) END`;

const NOTE_SELECT = `
  SELECT n.id, n.subject_id, n.contact_id, n.meeting_id, n.kind, n.title, n.body, n.note_date, n.pinned, n.author_id, n.created_at, n.updated_at,
         n.call_time, n.call_minutes, n.call_direction,
         COALESCE((SELECT json_agg(json_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
                     FROM crm_note_projects np JOIN projects p ON p.id = np.project_id WHERE np.note_id = n.id), '[]') AS projects,
         m.subject AS meeting_subject, ${ts('m.start_at')} AS meeting_start, m.all_day AS meeting_all_day,
         COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'size', f.size, 'added_by', f.added_by) ORDER BY f.id)
                     FROM crm_note_files f WHERE f.note_id = n.id), '[]') AS files,
         COALESCE((SELECT json_agg(json_build_object('type', CASE WHEN r.subject_id IS NOT NULL THEN 's' ELSE 'c' END, 'id', COALESCE(r.subject_id, r.contact_id),
                                                     'name', COALESCE(rs.name, trim(concat_ws(' ', rc.first_name, rc.last_name)))) ORDER BY r.id)
                     FROM crm_note_refs r LEFT JOIN crm_subjects rs ON rs.id = r.subject_id LEFT JOIN crm_contacts rc ON rc.id = r.contact_id
                    WHERE r.note_id = n.id), '[]') AS refs,
         CASE WHEN n.subject_id IS NOT NULL THEN (SELECT hs.name FROM crm_subjects hs WHERE hs.id = n.subject_id)
              WHEN n.contact_id IS NOT NULL THEN (SELECT trim(concat_ws(' ', hc.first_name, hc.last_name)) FROM crm_contacts hc WHERE hc.id = n.contact_id)
              ELSE m.subject END AS home_name
    FROM crm_notes n LEFT JOIN crm_meetings m ON m.id = n.meeting_id`;
const MEETING_COLS = `m.id, m.ical_uid, m.subject, ${ts('m.start_at')} AS start_at, ${ts('m.end_at')} AS end_at, m.all_day, m.location,
  m.organizer_name, m.organizer_address, m.attendees, m.online_url, m.linked_by`;

function readNote(body, { partial, allowEmpty = false }) {
  const out = {
    kind: v.oneOf(body.kind, 'tipo', NOTE_KINDS),
    title: v.text(body.title, 'titolo', { max: 200 }),
    body: v.text(body.body, 'testo', { max: 20000, required: !partial && !allowEmpty }),
    note_date: v.date(body.note_date, 'data'),
    pinned: body.pinned === undefined ? undefined : Boolean(body.pinned),
  };
  if (out.body === '' && !allowEmpty) throw new HttpError(400, 'Scrivi il testo della nota');
  if (out.note_date === null) throw new HttpError(400, 'La data della nota è obbligatoria');
  return Object.fromEntries(Object.entries(out).filter(([, val]) => val !== undefined));
}

function registerCrmLinks(app, { db, auth, notifier, alerts, crmSync, subjectById, contactById, seeSql, contactSeeSql, access }) {
  const TARGETS = ['subjects', 'contacts'];
  // la scheda (azienda o contatto) da :target/:id, controllando che si veda
  async function target(req, { write = false } = {}) {
    const t = v.oneOf(req.params.target, 'scheda', TARGETS);
    const id = v.int(req.params.id, 'id', { min: 1 });
    if (t === 'subjects') await subjectById(req, id, { forWrite: write }); else await contactById(req, id);
    return { t, id, col: t === 'subjects' ? 'subject_id' : 'contact_id' };
  }
  // un'email o un incontro si vede se almeno una delle schede collegate si vede (o, per un'azienda, tramite i suoi contatti)
  async function canSeeLinked(req, table, fk, itemId) {
    if (req.crm.admin) return true;
    const params = [itemId];
    const seeS = seeSql(req, 's', params);
    const seeC = contactSeeSql(req, 'c', params);
    const { rows: [r] } = await db.query(
      `SELECT EXISTS (SELECT 1 FROM ${table} L LEFT JOIN crm_subjects s ON s.id = L.subject_id LEFT JOIN crm_contacts c ON c.id = L.contact_id
                       WHERE L.${fk} = $1 AND ((L.subject_id IS NOT NULL AND ${seeS}) OR (L.contact_id IS NOT NULL AND ${seeC}))) AS ok`, params);
    return r.ok;
  }
  async function getMeeting(req, id) {
    const { rows: [m] } = await db.query(`SELECT ${MEETING_COLS}, m.body_text, m.web_link FROM crm_meetings m WHERE m.id = $1`, [id]);
    if (!m || !(await canSeeLinked(req, 'crm_meeting_links', 'meeting_id', id))) throw new HttpError(404, 'Incontro non trovato');
    return m;
  }
  async function getEmail(req, id) {
    const { rows: [e] } = await db.query('SELECT * FROM crm_emails WHERE id = $1', [id]);
    if (!e || !(await canSeeLinked(req, 'crm_email_links', 'email_id', id))) throw new HttpError(404, 'Email non trovata');
    return e;
  }
  async function getNote(req, id) {
    const { rows: [n] } = await db.query(`${NOTE_SELECT} WHERE n.id = $1`, [id]);
    if (!n) throw new HttpError(404, 'Nota non trovata');
    if (n.subject_id) await subjectById(req, n.subject_id);
    else if (n.contact_id) await contactById(req, n.contact_id);
    else await getMeeting(req, n.meeting_id);
    return n;
  }
  const canEditNote = (req, n) => n.author_id === req.user.id || req.crm.admin;

  // ── panoramica: ultimi aggiornamenti (email, incontri, note) ────────────────────────────────
  app.get('/api/crm/:target/:id/timeline', async (req, res) => {
    const { t, id } = await target(req);
    const [emails, meetings, notes] = await Promise.all([listEmails(t, id, req.user.id, 15), listMeetings(t, id, req.user, 15), listNotes(t, id, req.user, 15)]);
    // ALM2-71: anche le condivisioni con i colleghi e i compiti dati ad altri
    const col = t === 'subjects' ? 'subject_id' : 'contact_id';
    const [shares, { rows: tasks }] = await Promise.all([
      history(db, t, id, 15).catch(() => []),
      db.query(`SELECT st.id, st.title, st.created_at, st.due_date, cb.name AS by_name, u.name AS owner_name,
                       (SELECT count(*)::int FROM crm_step_people sp WHERE sp.step_id = st.id) AS more
                  FROM crm_steps st LEFT JOIN users cb ON cb.id = st.created_by LEFT JOIN users u ON u.id = st.owner_id
                 WHERE st.${col} = $1 AND st.created_by IS NOT NULL AND st.owner_id IS DISTINCT FROM st.created_by
                 ORDER BY st.created_at DESC LIMIT 15`, [id]).catch(() => ({ rows: [] })),
    ]);
    const items = [
      ...shares.map(x => ({ type: 'share', id: x.id, date: x.date, title: `${x.from_name || 'Qualcuno'} ha condiviso la scheda con ${x.to.map(p => p.name).join(', ')}`, body: x.message, opened: x.to.every(p => p.opened) ? x.to[0].opened : null, to: x.to })),
      ...tasks.map(x => ({ type: 'task', id: x.id, date: x.created_at, title: `${x.by_name} ha dato un compito a ${x.owner_name || 'un collega'}${x.more ? ` e ${x.more === 1 ? 'un altro' : `altri ${x.more}`}` : ''}: «${x.title}»`, due: x.due_date })),
      ...emails.map(e => ({ type: 'email', id: e.id, date: e.sent_at, title: e.subject, meta: e.from_name || e.from_address, via: e.via, attachments: e.attachment_count })),
      ...meetings.map(m => ({ type: 'meeting', id: m.id, date: m.start_at, end: m.end_at, title: m.subject, meta: m.location, via: m.via, auto: m.auto, registrato: m.registrato, notes: m.note_count, missing: m.missing_notes })),
      ...notes.map(n => ({ type: 'note', id: n.id, date: n.note_date, title: n.title || n.body.slice(0, 120), body: n.body, kind: n.kind, author_id: n.author_id, via: n.via, meeting: n.meeting_subject })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 25);
    res.json({ items });
  });

  // ── email ──────────────────────────────────────────────────────────────────────────────
  // Le email arrivate alla scheda dell'azienda «tramite» un contatto le vede solo chi le ha portate nel CRM (il proprietario):
  // collegate al contatto restano visibili sulla scheda del contatto, ma non salgono da sole sull'azienda per tutti.
  async function listEmails(t, id, viewerId, limit = 500) {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (e.id) e.id, e.subject, e.from_name, e.from_address, e.to_list, e.sent_at, e.assigned_by, e.internet_message_id,
              left(regexp_replace(e.body_text, '\\s+', ' ', 'g'), 200) AS preview,
              (SELECT COUNT(*)::int FROM crm_email_attachments a WHERE a.email_id = e.id) AS attachment_count,
              L.id AS link_id, L.contact_id IS NOT NULL AND ${t === 'subjects' ? 'true' : 'false'} AS indirect, ${VIA} AS via
         FROM crm_email_links L JOIN crm_emails e ON e.id = L.email_id
        WHERE ${linkCond(t, '$1', 'COALESCE(e.sent_at::date, CURRENT_DATE)')}
          AND (${t === 'subjects' ? 'L.subject_id IS NOT NULL OR ' : ''}L.contact_id IS NOT NULL AND ${t === 'subjects' ? 'e.assigned_by = $2' : 'true'})
        ORDER BY e.id, (L.contact_id IS NULL) DESC`, t === 'subjects' ? [id, viewerId] : [id]);
    return rows.map(r => ({ ...r, via: r.indirect ? r.via : null }))
      .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at))).slice(0, limit);
  }
  app.get('/api/crm/:target/:id/emails', async (req, res) => {
    const { t, id } = await target(req);
    res.json(await listEmails(t, id, req.user.id));
  });

  // Proposte: email della propria casella scambiate con i contatti della scheda e non ancora collegate.
  app.get('/api/crm/:target/:id/email-proposals', async (req, res) => {
    const { t, id } = await target(req);
    const people = await proposte.crmPeople(db, t, id, req.user);
    if (!people.length) return res.json({ messages: [], addresses: [], people });
    const token = await auth.graphToken(req.user.id);
    let items;
    try { items = await proposte.mailWith(token, people); } catch (err) {
      if (err.status === 403) throw new HttpError(403, 'Per leggere la posta serve il permesso di Microsoft', 'mail_read');
      throw err;
    }
    const { rows: done } = await db.query(
      `SELECT e.internet_message_id FROM crm_emails e JOIN crm_email_links L ON L.email_id = e.id
        WHERE e.internet_message_id = ANY($2::text[]) AND L.${t === 'subjects' ? 'subject_id' : 'contact_id'} = $1`,
      [id, items.map(m => m.internet_message_id)]);
    const linked = new Set(done.map(r => r.internet_message_id));
    res.json({ addresses: people.map(p => p.address), people, messages: items.filter(m => !linked.has(m.internet_message_id)) });
  });

  // Proposte (ALM2-84): incontri del proprio calendario con i contatti della scheda, non ancora collegati
  app.get('/api/crm/:target/:id/meeting-proposals', async (req, res) => {
    const { t, id, col } = await target(req);
    const people = await proposte.crmPeople(db, t, id, req.user);
    if (!people.length) return res.json({ people, events: [] });
    const token = await auth.graphToken(req.user.id);
    let list;
    try { list = await proposte.meetingsWith(token, people); } catch (err) {
      if (err.status === 403) throw new HttpError(403, 'Per leggere il calendario serve il permesso di Microsoft sul calendario', 'calendar_read');
      throw err;
    }
    const { rows } = list.length ? await db.query(
      `SELECT m.ical_uid || '|' || ${ts('m.start_at')} AS k FROM crm_meeting_links L JOIN crm_meetings m ON m.id = L.meeting_id
        WHERE L.${col} = $1 AND NOT L.removed AND m.ical_uid = ANY($2::text[])`, [id, [...new Set(list.map(e => e.ical_uid))]]) : { rows: [] };
    const done = new Set(rows.map(r => r.k));
    res.json({ people, events: list.filter(e => !done.has(`${e.ical_uid}|${e.start}`)) });
  });

  // Collega email della propria casella (stessa logica dei progetti: testo e allegati copiati una volta).
  app.post('/api/crm/:target/:id/emails', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const ids = req.body?.message_ids;
    if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'Scegli almeno una email');
    if (ids.length > 50) throw new HttpError(400, 'Al massimo 50 email alla volta');
    const token = await auth.graphToken(req.user.id);
    let added = 0, already = 0;
    for (const mid of [...new Set(ids.map(x => v.text(x, 'email', { max: 500, required: true })))]) {
      const enc = encodeURIComponent(mid);
      const m = await msGraph(token, 'GET', `/me/messages/${enc}?$select=subject,from,toRecipients,ccRecipients,sentDateTime,receivedDateTime,body,internetMessageId,hasAttachments,webLink`,
        { headers: { Prefer: 'outlook.body-content-type="text"' } }, 'leggere la posta');
      const imid = m.internetMessageId || `outlook:${mid}`;
      let { rows: [e] } = await db.query('SELECT id FROM crm_emails WHERE internet_message_id = $1', [imid]);
      if (!e) {
        const files = [];
        if (m.hasAttachments) {
          const list = await msGraph(token, 'GET', `/me/messages/${enc}/attachments?$select=id,name,contentType,size,isInline`, undefined, 'leggere la posta');
          let total = 0;
          for (const a of list.value || []) {
            if (a['@odata.type'] !== '#microsoft.graph.fileAttachment' || a.isInline || a.size > MAX_ATTACHMENT || total + a.size > MAX_EMAIL_ATTACHMENTS) continue;
            const r = await fetch(`${GRAPH}/me/messages/${enc}/attachments/${encodeURIComponent(a.id)}/$value`, { headers: { Authorization: `Bearer ${token}` } });
            if (!r.ok) continue;
            const data = Buffer.from(await r.arrayBuffer());
            total += data.length;
            files.push({ name: a.name || 'allegato', type: a.contentType || 'application/octet-stream', data });
          }
        }
        e = await db.tx(async q => {
          const { rows: [row] } = await q.query(
            `INSERT INTO crm_emails (internet_message_id, subject, from_name, from_address, to_list, cc_list, sent_at, body_text, assigned_by, outlook_id, web_link)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (internet_message_id) DO UPDATE SET subject = crm_emails.subject RETURNING id`,
            [imid, (m.subject || '(senza oggetto)').slice(0, 1000), person(m.from).name || null, person(m.from).address || null,
              JSON.stringify((m.toRecipients || []).map(person)), JSON.stringify((m.ccRecipients || []).map(person)),
              m.sentDateTime || m.receivedDateTime || null, (m.body?.content || '').slice(0, 500000), req.user.id, mid, m.webLink || null]);
          for (const f of files) {
            await q.query('INSERT INTO crm_email_attachments (email_id, name, content_type, size, data) VALUES ($1, $2, $3, $4, $5)',
              [row.id, f.name.slice(0, 300), f.type.slice(0, 200), f.data.length, f.data]);
          }
          return row;
        });
      }
      const { rowCount } = await db.query(`INSERT INTO crm_email_links (email_id, ${col}, linked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [e.id, id, req.user.id]);
      if (rowCount) added++; else already++;
    }
    res.status(201).json({ added, already });
  });

  app.get('/api/crm/emails/:id', async (req, res) => {
    const e = await getEmail(req, v.int(req.params.id, 'email', { min: 1 }));
    const params = [e.id];
    const seeS = seeSql(req, 's', params);
    const seeC = contactSeeSql(req, 'c', params);
    const [{ rows }, { rows: links }] = await Promise.all([
      db.query('SELECT id, name, content_type, size FROM crm_email_attachments WHERE email_id = $1 ORDER BY id', [e.id]),
      // ALM2-155: a chi è collegata (solo le schede che chi chiede vede), per «Porta nel CRM con Alma»
      db.query(`SELECT L.subject_id, L.contact_id, s.name AS subject_name, trim(concat_ws(' ', c.title, c.first_name, c.last_name)) AS contact_name
                  FROM crm_email_links L LEFT JOIN crm_subjects s ON s.id = L.subject_id LEFT JOIN crm_contacts c ON c.id = L.contact_id
                 WHERE L.email_id = $1 AND ((L.subject_id IS NOT NULL AND ${seeS}) OR (L.contact_id IS NOT NULL AND ${seeC}))`, params),
    ]);
    const { outlook_id: _o, web_link, ...rest } = e;
    res.json({ ...rest, web_link: e.assigned_by === req.user.id ? web_link : null, attachments: rows, links });
  });
  app.get('/api/crm/emails/:id/attachments/:aid', async (req, res) => {
    const e = await getEmail(req, v.int(req.params.id, 'email', { min: 1 }));
    const { rows: [a] } = await db.query('SELECT name, data FROM crm_email_attachments WHERE id = $1 AND email_id = $2', [v.int(req.params.aid, 'allegato', { min: 1 }), e.id]);
    if (!a) throw new HttpError(404, 'Allegato non trovato');
    const name = safeFilename(a.name);
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
    res.send(toBuffer(a.data));
  });
  // toglie l'email da questa scheda (se non resta collegata a niente, sparisce)
  app.delete('/api/crm/:target/:id/emails/:emailId', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const emailId = v.int(req.params.emailId, 'email', { min: 1 });
    const { rowCount } = await db.query(`DELETE FROM crm_email_links WHERE email_id = $1 AND ${col} = $2`, [emailId, id]);
    if (!rowCount) throw new HttpError(400, 'Questa email arriva da un contatto: si toglie dalla scheda del contatto');
    await db.query('DELETE FROM crm_emails e WHERE e.id = $1 AND NOT EXISTS (SELECT 1 FROM crm_email_links L WHERE L.email_id = e.id)', [emailId]);
    res.json({ ok: true });
  });

  // ── incontri ───────────────────────────────────────────────────────────────────────────
  // Come per le email: un incontro collegato a mano alla scheda (da chiunque) lo vedono tutti; quelli collegati da soli dal
  // calendario o arrivati «tramite» un contatto li vede solo chi c'era (organizzatore o invitato) o chi li ha collegati.
  async function listMeetings(t, id, viewer, limit = 500) {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (m.id) ${MEETING_COLS}, L.auto, L.id AS link_id, (m.ical_uid LIKE 'alma-%') AS registrato,
              L.contact_id IS NOT NULL AND ${t === 'subjects' ? 'true' : 'false'} AS indirect, ${VIA} AS via,
              (SELECT COUNT(*)::int FROM crm_notes n WHERE n.meeting_id = m.id AND n.deleted_at IS NULL) AS note_count
         FROM crm_meeting_links L JOIN crm_meetings m ON m.id = L.meeting_id
        WHERE NOT L.removed AND ${linkCond(t, '$1', 'm.start_at::date')}
          AND ((NOT L.auto AND ${t === 'subjects' ? 'L.subject_id IS NOT NULL' : 'true'})
            OR m.linked_by = $2 OR L.linked_by = $2 OR lower(m.organizer_address) = $3
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.attendees) a WHERE lower(a->>'address') = $3))
        ORDER BY m.id, (L.contact_id IS NULL) DESC`, [id, viewer.id, String(viewer.email || '').toLowerCase()]);
    const now = nowRome();
    return rows.map(r => ({ ...r, via: r.indirect ? r.via : null, missing_notes: Boolean(r.end_at && r.end_at <= now && !r.note_count) }))
      .sort((a, b) => String(b.start_at).localeCompare(String(a.start_at))).slice(0, limit);
  }
  app.get('/api/crm/:target/:id/meetings', async (req, res) => {
    const { t, id } = await target(req);
    res.json(await listMeetings(t, id, req.user));
  });

  // il proprio calendario per la settimana dell'A3: con gli incontri già collegati a questa scheda
  app.get('/api/crm/:target/:id/calendar', async (req, res) => {
    const { t, id } = await target(req);
    const start = readWhen(req.query.start, 'inizio');
    const end = readWhen(req.query.end, 'fine');
    if (end <= start || (Date.parse(end) - Date.parse(start)) / 86400000 > 42) throw new HttpError(400, 'Settimana non valida');
    const token = await auth.graphToken(req.user.id);
    let list;
    try {
      list = await graphAll(token, `/me/calendarView?startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}&$select=${EVENT_SELECT}&$top=200&$orderby=start/dateTime`,
        { max: 500, headers: tz });
    } catch (err) {
      if (err.status === 403) throw new HttpError(403, 'Per leggere il calendario serve il permesso di Microsoft sul calendario');
      throw err;
    }
    const linked = new Map((await listMeetings(t, id, req.user)).map(m => [`${m.ical_uid}|${m.start_at}`, m]));
    res.json(list.filter(e => !isAlma(e) && !e.isCancelled).map(e => {
      const m = linked.get(`${e.iCalUId}|${local(e.start?.dateTime)}`);
      return { id: e.id, subject: e.subject || '(senza titolo)', start: local(e.start?.dateTime), end: local(e.end?.dateTime), all_day: Boolean(e.isAllDay),
        location: e.location?.displayName || '', organizer: person(e.organizer), linked: Boolean(m), meeting_id: m?.id || null, missing_notes: Boolean(m?.missing_notes) };
    }));
  });

  // Copia un evento del calendario di chi collega (ritrova l'incontro se c'è già) e lo collega alla scheda.
  async function linkEvent(token, col, id, eid, userId) {
    const e = await msGraph(token, 'GET', `/me/events/${encodeURIComponent(eid)}?$select=${EVENT_SELECT},body`,
      { headers: { ...tz, Prefer: `${tz.Prefer}, outlook.body-content-type="text"` } }, 'leggere il calendario');
    if (isAlma(e)) throw new HttpError(400, `«${e.subject}» è un ticket di Alma Space`);
    const meetingId = await crmSync.upsertMeeting(e, { userId, withBody: true, eventId: eid });
    await db.query(`INSERT INTO crm_meeting_links (meeting_id, ${col}, linked_by) VALUES ($1, $2, $3)
                    ON CONFLICT (meeting_id, ${col}) WHERE ${col} IS NOT NULL DO UPDATE SET removed = false, auto = false`, [meetingId, id, userId]);
    return meetingId;
  }
  app.post('/api/crm/:target/:id/meetings', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const ids = req.body?.event_ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20) throw new HttpError(400, 'Scegli da 1 a 20 incontri');
    const token = await auth.graphToken(req.user.id);
    const out = [];
    for (const eid of [...new Set(ids.map(x => v.text(x, 'incontro', { max: 500, required: true })))]) out.push(await linkEvent(token, col, id, eid, req.user.id));
    res.status(201).json({ ids: out });
  });
  // «Fissa un incontro» come in Outlook: nel calendario di chi lo fissa, con gli invitati, già collegato
  app.post('/api/crm/:target/:id/meetings/new', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const b = req.body || {};
    const subject = v.text(b.title, 'titolo', { max: 255, required: true });
    const startAt = readWhen(b.start, 'inizio'), endAt = readWhen(b.end, 'fine');
    if (endAt <= startAt) throw new HttpError(400, 'La fine è prima dell\'inizio');
    const attendees = (Array.isArray(b.attendees) ? b.attendees : []).slice(0, 50).map(a => v.text(a, 'invitato', { max: 300 })).filter(a => a && /^[^@\s]+@[^@\s]+$/.test(a));
    const event = {
      subject, start: { dateTime: startAt, timeZone: TIMEZONE }, end: { dateTime: endAt, timeZone: TIMEZONE },
      location: { displayName: v.text(b.location, 'luogo', { max: 255 }) || '' },
      body: { contentType: 'text', content: v.text(b.body, 'descrizione', { max: 10000 }) || '' },
      attendees: attendees.map(address => ({ type: 'required', emailAddress: { address } })),
    };
    if (b.online) { event.isOnlineMeeting = true; event.onlineMeetingProvider = 'teamsForBusiness'; }
    const token = await auth.graphToken(req.user.id);
    const created = await msGraph(token, 'POST', '/me/events', { body: event, headers: tz }, 'scrivere nel calendario');
    res.status(201).json({ id: await linkEvent(token, col, id, created.id, req.user.id) });
  });
  // «Togli»: stacca l'incontro da questa scheda e non torna più (anche se era automatico)
  app.delete('/api/crm/:target/:id/meetings/:meetingId', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const { rowCount } = await db.query(`UPDATE crm_meeting_links SET removed = true WHERE meeting_id = $1 AND ${col} = $2`, [v.int(req.params.meetingId, 'incontro', { min: 1 }), id]);
    if (!rowCount) throw new HttpError(400, 'Questo incontro arriva da un contatto: si toglie dalla scheda del contatto');
    res.json({ ok: true });
  });

  // «Registra un incontro» a posteriori (ALM2-112, da Alma): un incontro che non era in calendario. Non passa da Outlook:
  // ical_uid «alma-…», chi registra è l'organizzatore (così lo vede sempre). Si collega alla scheda (persona o azienda)
  // e, se detta, anche all'azienda della persona; la nota «riunione» con quello che ci si è detti va sull'incontro.
  app.post('/api/crm/:target/:id/meetings/registra', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const b = req.body || {};
    const subject = v.text(b.title, 'titolo', { max: 255, required: true });
    const allDay = b.all_day === true;
    const startAt = readWhen(b.start, 'inizio');
    const endAt = allDay ? null : (b.end ? readWhen(b.end, 'fine') : null);
    if (endAt && endAt <= startAt) throw new HttpError(400, 'La fine è prima dell\'inizio');
    const location = v.text(b.location, 'luogo', { max: 255 }) || null;
    const note = v.text(b.note, 'nota', { max: 20000 }) || '';
    let alsoSubject = null;
    if (b.subject_id != null && col === 'contact_id') {
      alsoSubject = v.int(b.subject_id, 'azienda', { min: 1 });
      const { rows: [s] } = await db.query('SELECT id FROM crm_subjects WHERE id = $1', [alsoSubject]);
      if (!s) throw new HttpError(400, 'Azienda non trovata');
    }
    const uid = `alma-${require('crypto').randomUUID()}`;
    const { rows: [m] } = await db.query(
      `INSERT INTO crm_meetings (ical_uid, start_at, end_at, all_day, subject, location, organizer_name, organizer_address, attendees, body_text, linked_by)
       VALUES ($1, $2::timestamp, $3::timestamp, $4, $5, $6, $7, $8, '[]', '', $9) RETURNING id`,
      [uid, startAt, endAt, allDay, subject, location, req.user.name || '', String(req.user.email || '').toLowerCase(), req.user.id]);
    await db.query(`INSERT INTO crm_meeting_links (meeting_id, ${col}, linked_by) VALUES ($1, $2, $3)`, [m.id, id, req.user.id]);
    if (alsoSubject) await db.query('INSERT INTO crm_meeting_links (meeting_id, subject_id, linked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [m.id, alsoSubject, req.user.id]);
    let noteId = null;
    if (note) {
      const { rows: [n] } = await db.query(
        'INSERT INTO crm_notes (meeting_id, kind, title, body, note_date, author_id) VALUES ($1, \'riunione\', \'\', $2, $3, $4) RETURNING id',
        [m.id, note, startAt.slice(0, 10), req.user.id]);
      noteId = n.id;
      await afterSave(req, n.id); // @menzioni anche nella nota scritta con l'incontro (ALM2-119)
    }
    res.status(201).json({ id: m.id, note_id: noteId });
  });
  // «Annulla» di Alma: toglie l'incontro registrato a mano (con nota e collegamenti). Solo chi l'ha registrato.
  app.delete('/api/crm/meetings/:id/registrato', async (req, res) => {
    const id = v.int(req.params.id, 'incontro', { min: 1 });
    const { rowCount } = await db.query("DELETE FROM crm_meetings WHERE id = $1 AND ical_uid LIKE 'alma-%' AND linked_by = $2", [id, req.user.id]);
    if (!rowCount) throw new HttpError(404, 'Incontro non trovato');
    res.json({ ok: true });
  });

  app.get('/api/crm/meetings/:id', async (req, res) => {
    const m = await getMeeting(req, v.int(req.params.id, 'incontro', { min: 1 }));
    const params = [m.id];
    const seeS = seeSql(req, 's', params);
    const seeC = contactSeeSql(req, 'c', params);
    const [{ rows: notes }, { rows: links }] = await Promise.all([
      db.query(`${NOTE_SELECT} WHERE n.deleted_at IS NULL AND n.meeting_id = $1 ORDER BY n.pinned DESC, n.note_date DESC, n.id DESC`, [m.id]),
      db.query(`SELECT L.id, L.subject_id, L.contact_id, L.auto, s.name AS subject_name, trim(concat_ws(' ', c.title, c.first_name, c.last_name)) AS contact_name
                  FROM crm_meeting_links L LEFT JOIN crm_subjects s ON s.id = L.subject_id LEFT JOIN crm_contacts c ON c.id = L.contact_id
                 WHERE L.meeting_id = $1 AND NOT L.removed AND ((L.subject_id IS NOT NULL AND ${seeS}) OR (L.contact_id IS NOT NULL AND ${seeC}))`, params),
    ]);
    const { web_link, ...rest } = m;
    res.json({ ...rest, web_link: m.linked_by === req.user.id ? web_link : null, notes, links,
      missing_notes: Boolean(m.end_at && m.end_at <= nowRome() && !notes.length) });
  });
  app.post('/api/crm/meetings/:id/notes', async (req, res) => {
    const m = await getMeeting(req, v.int(req.params.id, 'incontro', { min: 1 }));
    const f = readNote({ kind: 'riunione', note_date: m.start_at.slice(0, 10), ...req.body }, { partial: false, allowEmpty: Boolean(req.body?.with_files) });
    const { rows: [n] } = await db.query(
      'INSERT INTO crm_notes (meeting_id, kind, title, body, note_date, pinned, author_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [m.id, f.kind || 'riunione', f.title || '', f.body || '', f.note_date, Boolean(f.pinned), req.user.id]);
    await saveRefs(req, n.id, req.body?.refs, f);
    res.status(201).json(await afterSave(req, n.id));
  });

  // ── note ───────────────────────────────────────────────────────────────────────────────
  // di un'azienda: le sue, quelle dei contatti che ci lavoravano a quella data e quelle degli incontri che si vedono qui
  async function listNotes(t, id, viewer, limit = 1000) {
    const col = t === 'subjects' ? 'subject_id' : 'contact_id';
    // ALM2-154: anche le note che citano questa scheda con @, scritte altrove
    const cited = `n.id IN (SELECT r.note_id FROM crm_note_refs r WHERE r.${col} = $1)`;
    const own = t === 'subjects'
      ? `(n.subject_id = $1 OR ${cited} OR n.contact_id IN (SELECT cl.contact_id FROM crm_contact_links cl WHERE cl.subject_id = $1
            AND (cl.date_from IS NULL OR cl.date_from <= n.note_date) AND (cl.date_to IS NULL OR cl.date_to >= n.note_date)))`
      : `(n.contact_id = $1 OR ${cited})`;
    const meetingIds = (await listMeetings(t, id, viewer)).map(m => m.id);
    const { rows } = await db.query(
      `${NOTE_SELECT.replace('SELECT n.id,', `SELECT CASE WHEN n.contact_id IS NOT NULL AND ${t === 'subjects' ? 'true' : 'false'}
             THEN (SELECT trim(concat_ws(' ', c.title, c.first_name, c.last_name)) FROM crm_contacts c WHERE c.id = n.contact_id) END AS via, n.id,`)}
        WHERE n.deleted_at IS NULL AND (${own} OR n.meeting_id = ANY($2::int[]))
        ORDER BY n.pinned DESC, n.note_date DESC, n.id DESC LIMIT ${Number(limit)}`, [id, meetingIds]);
    // «Citata nella nota di …»: la nota non è di questa scheda, ma la cita (una nota fissata altrove qui non sta in cima)
    const type = t === 'subjects' ? 's' : 'c';
    for (const n of rows) {
      n.cited = n[col] !== id && !n.via && !meetingIds.includes(n.meeting_id) && (n.refs || []).some(r => r.type === type && r.id === id);
      if (n.cited) n.pinned = false;
    }
    return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned)); // stabile: per il resto resta l'ordine della query
  }
  // ALM2-154: le schede citate con @ nella nota. refs = [{ type: 's'|'c', id }] dal client; senza refs (modifica) restano
  // quelle di prima. Si tiene solo chi ha ancora «@Nome» nel testo, così togliere la citazione la toglie anche dall'altra scheda.
  async function saveRefs(req, noteId, refs, f, before = null) {
    if (before?.call_direction) return; // ALM2-190: le schede di una chiamata le sceglie la sua finestra, non le @ nel testo
    const text = `${f.title ?? before?.title ?? ''}\n${f.body ?? before?.body ?? ''}`;
    const wanted = Array.isArray(refs) ? refs.slice(0, 30) : (before?.refs || []);
    const keep = [];
    for (const r of wanted) {
      const type = r?.type === 's' || r?.type === 'c' ? r.type : null;
      const rid = Number(r?.id);
      if (!type || !Number.isInteger(rid) || rid < 1 || keep.some(k => k.type === type && k.id === rid)) continue;
      let name;
      try {
        if (type === 's') name = (await subjectById(req, rid)).name;
        else { const c = await contactById(req, rid); name = [c.first_name, c.last_name].filter(Boolean).join(' ').trim(); }
      } catch { continue; } // una scheda che non si vede non si cita
      if (name && text.includes(`@${name}`)) keep.push({ type, id: rid });
    }
    if (!Array.isArray(refs) && keep.length === (before?.refs || []).length) return;
    await db.query('DELETE FROM crm_note_refs WHERE note_id = $1', [noteId]);
    for (const k of keep) {
      await db.query(`INSERT INTO crm_note_refs (note_id, ${k.type === 's' ? 'subject_id' : 'contact_id'}) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [noteId, k.id]);
    }
  }
  async function afterSave(req, noteId, before = null) {
    const n = (await db.query(`${NOTE_SELECT} WHERE n.id = $1`, [noteId])).rows[0];
    // @menzioni: avvisa chi è menzionato (e non lo era prima); chi non vede la scheda non riceve niente
    const text = `${n.title}\n${n.body}`;
    const ids = (await notifier.mentionedIds(text)).filter(uid => uid !== req.user.id);
    const prev = before ? await notifier.mentionedIds(`${before.title}\n${before.body}`) : [];
    const fresh = ids.filter(uid => !prev.includes(uid));
    let notified = [];
    if (fresh.length) {
      const link = n.subject_id ? `/crm/scheda/${n.subject_id}/note` : n.contact_id ? `/crm/contatti/${n.contact_id}` : `/crm/incontro/${n.meeting_id}`;
      const body = `ti ha menzionato in una nota del CRM: «${(n.title || n.body).slice(0, 140)}»`;
      // ALM2-119: campanella come prima, più telefono ed email (Profilo → Notifiche → «Mi menzionano con @»)
      if (alerts) { await alerts.mention({ userIds: fresh, actor: req.user, bellKind: 'crm', bell: { body, link }, where: 'in una nota del CRM', preview: `${n.title ? `${n.title} · ` : ''}${n.body}`, link }); notified = fresh; }
      else notified = await notifier.notify({ userIds: fresh, actorId: req.user.id, kind: 'crm', body, link });
    }
    return { ...n, mentions: { notified, cannot_see: [] } };
  }
  app.locals.crmNoteMentions = (req, noteId) => afterSave(req, noteId); // note degli incontri dal Calendario (ALM2-119)
  app.get('/api/crm/:target/:id/notes', async (req, res) => {
    const { t, id } = await target(req);
    res.json(await listNotes(t, id, req.user));
  });
  app.post('/api/crm/:target/:id/notes', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const f = readNote(req.body || {}, { partial: false, allowEmpty: Boolean(req.body?.with_files) });
    const { rows: [n] } = await db.query(
      `INSERT INTO crm_notes (${col}, kind, title, body, note_date, pinned, author_id) VALUES ($1, $2, $3, $4, COALESCE($5, CURRENT_DATE), $6, $7) RETURNING id`,
      [id, f.kind || 'nota', f.title || '', f.body || '', f.note_date || null, Boolean(f.pinned), req.user.id]);
    await saveRefs(req, n.id, req.body?.refs, f);
    res.status(201).json(await afterSave(req, n.id));
  });
  // ── chiamate (ALM2-190, canvas EDW2ETkmHk3npPKPXyXkgg) ──────────────────────────────────────
  // Una chiamata è una nota «telefonata» con ora, durata e chi ha chiamato. Sta sulla prima persona (o sull'azienda, se
  // non c'è una persona) e da lì ricade sulle aziende dove lavora, come ogni nota; le altre persone e aziende scelte sono
  // in crm_note_refs, i progetti di Alma Project in crm_note_projects. La nota è obbligatoria.
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const idList = (x, max = 10) => [...new Set((Array.isArray(x) ? x : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, max);
  async function readCall(req) {
    const b = req.body || {};
    const body = v.text(b.body, 'nota', { max: 20000 }) || '';
    if (!body.trim()) throw new HttpError(400, 'Scrivi com\'è andata: senza nota la chiamata non si salva');
    const noteDate = v.date(b.date, 'data');
    if (!noteDate) throw new HttpError(400, 'La data della chiamata è obbligatoria');
    const time = b.time == null || b.time === '' ? null : String(b.time);
    if (time && !HHMM.test(time)) throw new HttpError(400, 'Ora della chiamata non valida');
    const minutes = b.minutes == null || b.minutes === '' ? null : v.int(b.minutes, 'durata', { min: 0, max: 600 });
    const direction = v.oneOf(b.direction, 'chi ha chiamato', ['out', 'in']) || 'out';
    const contacts = idList(b.contact_ids), subjects = idList(b.subject_ids), projects = idList(b.project_ids);
    if (!contacts.length && !subjects.length) throw new HttpError(400, 'Scegli con chi hai parlato: una persona o un\'azienda del CRM');
    for (const id of contacts) await contactById(req, id);
    for (const [i, id] of subjects.entries()) await subjectById(req, id, { forWrite: !contacts.length && i === 0 });
    // basta vedere il progetto (anche in sola lettura) per collegarci una chiamata
    const asReader = Object.assign(Object.create(req), { method: 'GET' });
    for (const id of projects) await access.assertProject(asReader, id);
    const home = contacts.length ? { col: 'contact_id', id: contacts[0] } : { col: 'subject_id', id: subjects[0] };
    return { body: body.trim(), noteDate, time, minutes, direction, contacts, subjects, projects, home };
  }
  async function saveCallLinks(noteId, c) {
    await db.query('DELETE FROM crm_note_refs WHERE note_id = $1', [noteId]);
    await db.query('DELETE FROM crm_note_projects WHERE note_id = $1', [noteId]);
    for (const id of c.contacts) if (!(c.home.col === 'contact_id' && c.home.id === id)) await db.query('INSERT INTO crm_note_refs (note_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [noteId, id]);
    for (const id of c.subjects) if (!(c.home.col === 'subject_id' && c.home.id === id)) await db.query('INSERT INTO crm_note_refs (note_id, subject_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [noteId, id]);
    for (const id of c.projects) await db.query('INSERT INTO crm_note_projects (note_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [noteId, id]);
  }
  app.post('/api/crm/calls', async (req, res) => {
    const c = await readCall(req);
    const { rows: [n] } = await db.query(
      `INSERT INTO crm_notes (${c.home.col}, kind, title, body, note_date, author_id, call_time, call_minutes, call_direction)
       VALUES ($1, 'telefonata', '', $2, $3, $4, $5, $6, $7) RETURNING id`,
      [c.home.id, c.body, c.noteDate, req.user.id, c.time, c.minutes, c.direction]);
    await saveCallLinks(n.id, c);
    // prossimo passo facoltativo: un compito per chi registra, sull'azienda (scelta o quella dove lavora la persona)
    const step = req.body?.step;
    let stepId = null;
    if (step && String(step.title || '').trim()) {
      const title = v.text(step.title, 'prossimo passo', { max: 300 });
      const due = v.date(step.due_date, 'entro il') || new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      let subjectId = c.subjects[0] || null;
      if (!subjectId && c.contacts.length) {
        const { rows: [l] } = await db.query(
          `SELECT subject_id FROM crm_contact_links WHERE contact_id = $1 AND (date_to IS NULL OR date_to >= CURRENT_DATE)
            ORDER BY is_primary DESC, id LIMIT 1`, [c.contacts[0]]);
        subjectId = l?.subject_id || null;
      }
      if (subjectId) {
        const { rows: [st] } = await db.query(
          `INSERT INTO crm_steps (subject_id, contact_id, title, channel, due_date, owner_id, created_by)
           VALUES ($1, $2, $3, 'telefonata', $4, $5, $5) RETURNING id`, [subjectId, c.contacts[0] || null, title, due, req.user.id]);
        stepId = st.id;
      }
    }
    res.status(201).json({ ...(await afterSave(req, n.id)), step_id: stepId });
  });
  app.put('/api/crm/calls/:id', async (req, res) => {
    const before = await getNote(req, v.int(req.params.id, 'chiamata', { min: 1 }));
    if (!before.call_direction) throw new HttpError(400, 'Questa nota non è una chiamata');
    if (!canEditNote(req, before)) throw new HttpError(403, 'La modifica chi l\'ha registrata o la direzione');
    const c = await readCall(req);
    await db.query(
      `UPDATE crm_notes SET subject_id = $2, contact_id = $3, body = $4, note_date = $5, call_time = $6, call_minutes = $7, call_direction = $8,
              updated_at = now() WHERE id = $1`,
      [before.id, c.home.col === 'subject_id' ? c.home.id : null, c.home.col === 'contact_id' ? c.home.id : null, c.body, c.noteDate, c.time, c.minutes, c.direction]);
    await saveCallLinks(before.id, c);
    res.json(await afterSave(req, before.id, before));
  });

  app.patch('/api/crm/notes/:id', async (req, res) => {
    const n = await getNote(req, v.int(req.params.id, 'nota', { min: 1 }));
    if (!canEditNote(req, n)) throw new HttpError(403, 'La modifica chi l\'ha scritta o la direzione');
    const f = readNote(req.body || {}, { partial: true });
    const textChanged = ['kind', 'title', 'body', 'note_date'].some(k => k in f && String(f[k]) !== String(n[k]));
    const keys = Object.keys(f);
    if (keys.length) {
      await db.query(`UPDATE crm_notes SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}${textChanged ? ', updated_at = now()' : ''} WHERE id = $1`, [n.id, ...keys.map(k => f[k])]);
    }
    if (textChanged || Array.isArray(req.body?.refs)) await saveRefs(req, n.id, req.body?.refs, f, n);
    res.json(await afterSave(req, n.id, n));
  });
  app.delete('/api/crm/notes/:id', async (req, res) => {
    const n = await getNote(req, v.int(req.params.id, 'nota', { min: 1 }));
    if (!canEditNote(req, n)) throw new HttpError(403, 'La elimina chi l\'ha scritta o la direzione');
    await db.query('UPDATE crm_notes SET deleted_at = now() WHERE id = $1', [n.id]);
    res.json({ ok: true });
  });
  app.post('/api/crm/notes/:id/restore', async (req, res) => {
    const id = v.int(req.params.id, 'nota', { min: 1 });
    const { rows: [raw] } = await db.query('SELECT author_id FROM crm_notes WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
    if (!raw) throw new HttpError(404, 'Nota non trovata');
    await db.query('UPDATE crm_notes SET deleted_at = NULL WHERE id = $1', [id]);
    try {
      const n = await getNote(req, id);
      if (!canEditNote(req, n)) throw new HttpError(403, 'La ripristina chi l\'ha scritta');
      res.json(n);
    } catch (err) {
      await db.query('UPDATE crm_notes SET deleted_at = now() WHERE id = $1', [id]);
      throw err;
    }
  });
  app.post('/api/crm/notes/:id/files', express.raw({ type: () => true, limit: FILE_MAX }), async (req, res) => {
    const n = await getNote(req, v.int(req.params.id, 'nota', { min: 1 }));
    if (!canEditNote(req, n)) throw new HttpError(403, 'I file li aggiunge chi ha scritto la nota');
    const name = v.text(String(req.query.name || ''), 'nome del file', { max: 200, required: true });
    const type = String(req.query.type || 'application/octet-stream').slice(0, 200);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'File vuoto');
    const { rows: [f] } = await db.query('INSERT INTO crm_note_files (note_id, name, content_type, size, data, added_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, size',
      [n.id, name, type, req.body.length, req.body, req.user.id]);
    res.status(201).json(f);
  });
  app.get('/api/crm/note-files/:id', async (req, res) => {
    const { rows: [f] } = await db.query('SELECT note_id, name, data FROM crm_note_files WHERE id = $1', [v.int(req.params.id, 'file', { min: 1 })]);
    if (!f) throw new HttpError(404, 'File non trovato');
    await getNote(req, f.note_id);
    const name = safeFilename(f.name);
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
    res.send(toBuffer(f.data));
  });
  app.delete('/api/crm/note-files/:id', async (req, res) => {
    const { rows: [f] } = await db.query('SELECT note_id, added_by FROM crm_note_files WHERE id = $1', [v.int(req.params.id, 'file', { min: 1 })]);
    if (!f) throw new HttpError(404, 'File non trovato');
    const n = await getNote(req, f.note_id);
    if (f.added_by !== req.user.id && !canEditNote(req, n)) throw new HttpError(403, 'Lo toglie chi l\'ha aggiunto');
    await db.query('DELETE FROM crm_note_files WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  });

  // ── progetti di Alma Project ───────────────────────────────────────────────────────────
  app.get('/api/crm/:target/:id/projects', async (req, res) => {
    const { id, col } = await target(req);
    const { rows } = await db.query(
      `SELECT p.id, p.name, p.color, p.status, p.owner_id, u.name AS owner_name, L.linked_by,
              (SELECT COUNT(*)::int FROM tickets t WHERE t.project_id = p.id AND t.status <> 'done') AS open_tickets,
              (SELECT COUNT(*)::int FROM tickets t WHERE t.project_id = p.id) AS total_tickets,
              (SELECT MAX(t.due_date) FROM tickets t WHERE t.project_id = p.id) AS due_date,
              p.crm_kind, p.crm_step, -- ALM2-164: riquadro Opportunità della scheda (fase e prossimo passo)
              (SELECT json_build_object('title', t.title, 'due_date', to_char(t.due_date, 'YYYY-MM-DD')) FROM tickets t
                WHERE t.project_id = p.id AND t.status <> 'done' ORDER BY t.due_date NULLS LAST, t.id LIMIT 1) AS next
         FROM crm_project_links L JOIN projects p ON p.id = L.project_id LEFT JOIN users u ON u.id = p.owner_id
        WHERE L.${col} = $1 ORDER BY p.name`, [id]);
    res.json(rows);
  });
  app.post('/api/crm/:target/:id/projects', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    const projectId = v.int(req.body?.project_id, 'progetto', { min: 1 });
    const { rowCount } = await db.query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
    if (!rowCount) throw new HttpError(404, 'Progetto non trovato');
    await db.query(`INSERT INTO crm_project_links (project_id, ${col}, linked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [projectId, id, req.user.id]);
    res.status(201).json({ ok: true });
  });
  app.delete('/api/crm/:target/:id/projects/:projectId', async (req, res) => {
    const { id, col } = await target(req, { write: true });
    await db.query(`DELETE FROM crm_project_links WHERE project_id = $1 AND ${col} = $2`, [v.int(req.params.projectId, 'progetto', { min: 1 }), id]);
    res.json({ ok: true });
  });

  // ── contatti proposti dagli incontri (indirizzo del dominio dell'azienda, non ancora nel CRM) ─────────────
  app.get('/api/crm/subjects/:id/proposals', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await subjectById(req, id);
    const { rows } = await db.query(
      `SELECT p.id, p.email, p.name, p.meeting_id, m.subject AS meeting_subject, ${ts('m.start_at')} AS meeting_start
         FROM crm_contact_proposals p LEFT JOIN crm_meetings m ON m.id = p.meeting_id
        WHERE p.subject_id = $1 AND NOT p.dismissed AND NOT EXISTS (SELECT 1 FROM crm_contacts c WHERE lower(c.email) = p.email)
        ORDER BY p.created_at DESC`, [id]);
    res.json(rows);
  });
  app.post('/api/crm/proposals/:id/dismiss', async (req, res) => {
    const { rows: [p] } = await db.query('SELECT subject_id FROM crm_contact_proposals WHERE id = $1', [v.int(req.params.id, 'proposta', { min: 1 })]);
    if (!p) throw new HttpError(404, 'Proposta non trovata');
    await subjectById(req, p.subject_id);
    await db.query('UPDATE crm_contact_proposals SET dismissed = true WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  });
}

module.exports = { registerCrmLinks };
