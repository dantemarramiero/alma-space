// Fiere nel CRM (ALM2-109, canvas CRM v19 approvato da Dante il 27/11/2026).
//   GET    /api/crm/fiere                      in corso, prossime, passate (con i numeri)
//   GET    /api/crm/fiere/oggi                 la mia fiera di oggi (per il modulo del contatto e «Il mio biglietto»)
//   POST   /api/crm/fiere                      nuova fiera { name, date_from, date_to, place, stand, bu, website, notes, people: [{ user_id, day_from, day_to }], outlook }
//   GET    /api/crm/fiere/:id                  scheda: partecipanti, biglietti, chi abbiamo conosciuto, numeri, evento di Outlook
//   PATCH  /api/crm/fiere/:id · DELETE /api/crm/fiere/:id (l'evento di Outlook si aggiorna o si annulla)
//   POST   /api/crm/fiere/:id/biglietti?user_id=&name=&type=   biglietto d'ingresso (file) · GET/DELETE /api/crm/fiere/biglietti/:tid
//   POST   /api/crm/fiere/:id/contatti { subject_id | contact_id } · DELETE /api/crm/fiere/:id/contatti/:cid
//   GET    /api/crm/fiere/:id/da-collegare?prima=&dopo=   le mie schede nuove di quei giorni, non ancora della fiera
//   POST   /api/crm/fiere/:id/collega-giorni { subject_ids, contact_ids, prima, dopo }   le collega in blocco
//   GET    /api/crm/fiere/proposte · POST /api/crm/fiere/proposte/cerca · POST /api/crm/fiere/proposte/:id { status: 'scartata' }
// Nei giorni della fiera le aziende e i contatti nuovi di un partecipante si segnano da soli (hook.tag, usato da routes/crm.js),
// e così chi lascia i suoi dati dal QR del biglietto (routes/biglietti.js).
const express = require('express');
const { HttpError, v } = require('../lib/http');
const { graph, TIMEZONE } = require('../lib/graph');
const { toBuffer } = require('../lib/media');
const { loadSettings } = require('../lib/crm-commerciale');
const F = require('../lib/crm-fiere');

const FILE_MAX = 10 * 1024 * 1024;
const SOURCES = ['mano', 'biglietto', 'alma', 'posta'];

function registerCrmFiere(app, { db, auth, config = {}, calFake, radarFetch, notifier, fiereHook = {} }) {
  const apiKey = () => process.env.OPENAI_API_KEY || (radarFetch ? 'test' : '');
  const tokenOf = async uid => (calFake ? 'fake' : auth.graphToken(uid));
  const cal = (t, method, path, opts = {}) => (calFake ? calFake.graph(t, method, path, opts)
    : graph(t, method, path, { ...opts, headers: { Prefer: `outlook.timezone="${TIMEZONE}"`, ...(opts.headers || {}) } }));

  // ── aggancio per le schede nuove ──────────────────────────────────────────────────────────
  // fonte: X-Alma-Fonte (Alma, biglietto, posta) o «a mano»; { fiera: false } nel corpo = non c'entra
  const sourceOf = req => (SOURCES.includes(String(req.get?.('x-alma-fonte') || '').toLowerCase()) ? String(req.get('x-alma-fonte')).toLowerCase() : 'mano');
  fiereHook.current = async req => (req.body?.fiera === false ? null : F.currentFair(db, req.user?.id));
  fiereHook.tag = async (req, { subject_id = null, contact_id = null, fair = undefined, source } = {}) => {
    const f = fair === undefined ? await fiereHook.current(req) : fair;
    if (!f) return null;
    const src = source || sourceOf(req);
    await db.query(`INSERT INTO crm_fair_contacts (fair_id, subject_id, contact_id, source, user_id) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT DO NOTHING`, [f.id, subject_id, contact_id, src, req.user.id]).catch(err => console.warn('[fiere] contatto non segnato', err.message));
    return f;
  };
  fiereHook.forUser = userId => F.currentFair(db, userId);
  // contatto confermato dal QR: è della fiera del biglietto, con fonte «biglietto»
  fiereHook.fromCard = async ({ fairId, contactId, userId }) => {
    if (!fairId || !contactId) return;
    await db.query(`INSERT INTO crm_fair_contacts (fair_id, contact_id, source, user_id) VALUES ($1, $2, 'biglietto', $3)
      ON CONFLICT (fair_id, contact_id) WHERE contact_id IS NOT NULL DO UPDATE SET source = 'biglietto'`, [fairId, contactId, userId]);
  };

  // ── lettura ───────────────────────────────────────────────────────────────────────────────
  async function peopleOf(ids) {
    if (!ids.length) return new Map();
    const { rows } = await db.query(`SELECT p.fair_id, p.user_id, p.day_from, p.day_to, u.name, u.email,
        EXISTS (SELECT 1 FROM crm_fair_tickets t WHERE t.fair_id = p.fair_id AND t.user_id = p.user_id) AS ticket
       FROM crm_fair_people p JOIN users u ON u.id = p.user_id WHERE p.fair_id = ANY($1::int[]) ORDER BY u.name`, [ids]);
    const out = new Map();
    for (const r of rows) {
      if (!out.has(r.fair_id)) out.set(r.fair_id, []);
      out.get(r.fair_id).push({ user_id: r.user_id, name: r.name, email: r.email, day_from: F.day(r.day_from), day_to: F.day(r.day_to), ticket: r.ticket });
    }
    return out;
  }
  async function numbersOf(ids) {
    if (!ids.length) return new Map();
    const { rows } = await db.query(`SELECT f.id,
        (SELECT count(*)::int FROM crm_fair_contacts c WHERE c.fair_id = f.id AND c.contact_id IS NOT NULL) AS contacts,
        (SELECT count(*)::int FROM crm_fair_contacts c WHERE c.fair_id = f.id AND c.subject_id IS NOT NULL) AS subjects,
        (SELECT count(*)::int FROM crm_fair_contacts c WHERE c.fair_id = f.id AND c.source = 'biglietto')
          + (SELECT count(*)::int FROM business_card_leads l WHERE l.fair_id = f.id AND l.status = 'nuovo') AS from_card,
        (SELECT count(*)::int FROM business_card_leads l WHERE l.fair_id = f.id AND l.status = 'nuovo') AS to_confirm
       FROM crm_fairs f WHERE f.id = ANY($1::int[])`, [ids]);
    return new Map(rows.map(r => [r.id, r]));
  }
  const out = (f, people, nums) => ({
    id: f.id, name: f.name, date_from: F.day(f.date_from), date_to: F.day(f.date_to), place: f.place, stand: f.stand, bu: f.bu, website: f.website, notes: f.notes,
    outlook: f.outlook, in_outlook: Boolean(f.outlook_event_id), outlook_link: f.outlook_link, outlook_error: f.outlook_error, created_by: f.created_by,
    phase: F.phaseOf(f), range: F.rangeText(f.date_from, f.date_to), people: people || [],
    numbers: nums ? { contacts: nums.contacts, subjects: nums.subjects, from_card: nums.from_card, to_confirm: nums.to_confirm } : null,
  });
  async function fairById(id) {
    const { rows: [f] } = await db.query('SELECT * FROM crm_fairs WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!f) throw new HttpError(404, 'Fiera non trovata');
    return f;
  }
  const canEdit = async (req, f) => req.crm.admin || f.created_by === req.user.id
    || (await db.query('SELECT 1 FROM crm_fair_people WHERE fair_id = $1 AND user_id = $2', [f.id, req.user.id])).rowCount > 0;

  app.get('/api/crm/fiere', async (req, res) => {
    const { rows } = await db.query('SELECT * FROM crm_fairs WHERE deleted_at IS NULL ORDER BY date_from DESC, id DESC LIMIT 300');
    const ids = rows.map(f => f.id);
    const [people, nums] = await Promise.all([peopleOf(ids), numbersOf(ids)]);
    const all = rows.map(f => out(f, people.get(f.id), nums.get(f.id)));
    const { rows: [s] } = await db.query("SELECT count(*)::int AS n FROM crm_fair_suggestions WHERE status = 'nuova' AND (date_from IS NULL OR date_to >= CURRENT_DATE)");
    res.json({
      in_corso: all.filter(f => f.phase === 'in_corso'),
      prossime: all.filter(f => f.phase === 'prossima').sort((a, b) => a.date_from.localeCompare(b.date_from)),
      passate: all.filter(f => f.phase === 'passata'),
      proposte: s.n, today: F.todayRome(),
    });
  });

  app.get('/api/crm/fiere/oggi', async (req, res) => {
    const f = await F.currentFair(db, req.user.id);
    if (!f) return res.json({ fair: null });
    const { rows: [t] } = await db.query('SELECT id, name FROM crm_fair_tickets WHERE fair_id = $1 AND (user_id = $2 OR user_id IS NULL) ORDER BY user_id NULLS LAST, id DESC LIMIT 1', [f.id, req.user.id]);
    res.json({ fair: { ...f, range: F.rangeText(f.date_from, f.date_to) }, ticket: t || null });
  });

  // ── scrittura ─────────────────────────────────────────────────────────────────────────────
  async function fields(b, { partial }) {
    const f = {};
    if (!partial || b.name !== undefined) f.name = v.text(b.name, 'Nome della fiera', { max: 200, required: true });
    if (!partial || b.date_from !== undefined) { f.date_from = v.date(b.date_from, 'Dal'); if (!f.date_from) throw new HttpError(400, 'Scegli il primo giorno della fiera'); }
    if (!partial || b.date_to !== undefined) f.date_to = v.date(b.date_to, 'Al') || f.date_from;
    for (const [k, label, max] of [['place', 'Dove', 300], ['stand', 'Stand', 200], ['bu', 'BU', 60], ['website', 'Sito', 500], ['notes', 'Note', 3000]]) {
      if (b[k] !== undefined) f[k] = v.text(b[k], label, { max }) || '';
    }
    if (b.outlook !== undefined) f.outlook = Boolean(b.outlook);
    return f;
  }
  async function cleanPeople(list, f) {
    if (!Array.isArray(list)) return null;
    const out = [];
    const seen = new Set();
    for (const p of list.slice(0, 60)) {
      const user_id = v.int(p?.user_id, 'Partecipante', { min: 1 });
      if (seen.has(user_id)) continue;
      seen.add(user_id);
      const day_from = p.day_from ? v.date(p.day_from, 'Dal') : null, day_to = p.day_to ? v.date(p.day_to, 'Al') : null;
      if (day_from && day_to && day_to < day_from) throw new HttpError(400, 'I giorni di un partecipante sono al contrario');
      if ((day_from && (day_from < F.day(f.date_from) || day_from > F.day(f.date_to))) || (day_to && (day_to < F.day(f.date_from) || day_to > F.day(f.date_to)))) {
        throw new HttpError(400, 'I giorni di un partecipante devono stare dentro le date della fiera');
      }
      out.push({ user_id, day_from, day_to });
    }
    if (out.length) {
      const { rows } = await db.query('SELECT id FROM users WHERE id = ANY($1::int[])', [out.map(p => p.user_id)]);
      if (rows.length !== out.length) throw new HttpError(400, 'Partecipante non trovato');
    }
    return out;
  }
  async function savePeople(fairId, people) {
    await db.query('DELETE FROM crm_fair_people WHERE fair_id = $1', [fairId]);
    for (const p of people) await db.query('INSERT INTO crm_fair_people (fair_id, user_id, day_from, day_to) VALUES ($1, $2, $3, $4)', [fairId, p.user_id, p.day_from, p.day_to]);
  }

  // evento in Outlook: lo crea, lo aggiorna o lo annulla l'organizzatore (chi ha creato la fiera, o chi la sta salvando)
  async function syncOutlook(fairId, req, { remove = false } = {}) {
    const f = (await db.query('SELECT * FROM crm_fairs WHERE id = $1', [fairId])).rows[0];
    if (!f) return;
    const owner = f.outlook_owner || req.user.id;
    try {
      const t = await tokenOf(owner);
      if (remove || !f.outlook) {
        if (f.outlook_event_id) await cal(t, 'DELETE', `/me/events/${encodeURIComponent(f.outlook_event_id)}`).catch(err => { if (err.status !== 404) throw err; });
        await db.query("UPDATE crm_fairs SET outlook_event_id = NULL, outlook_link = '', outlook_error = '' WHERE id = $1", [fairId]);
        return;
      }
      const people = (await peopleOf([fairId])).get(fairId) || [];
      const { rows: [o] } = await db.query('SELECT email FROM users WHERE id = $1', [owner]);
      const body = F.eventBody(f, people, { baseUrl: config.baseUrl, organizerEmail: o?.email });
      let ev;
      if (f.outlook_event_id) ev = await cal(t, 'PATCH', `/me/events/${encodeURIComponent(f.outlook_event_id)}`, { body });
      else ev = await cal(t, 'POST', '/me/events', { body });
      await db.query("UPDATE crm_fairs SET outlook_event_id = $2, outlook_owner = $3, outlook_link = $4, outlook_error = '' WHERE id = $1",
        [fairId, ev?.id || f.outlook_event_id, owner, ev?.webLink || f.outlook_link || '']);
    } catch (err) {
      const msg = err.status === 401 ? 'Per l\'evento in Outlook chi organizza deve rientrare con Microsoft' : String(err.message || 'Outlook non ha risposto').slice(0, 300);
      console.warn(`[fiere] Outlook per la fiera ${fairId}: ${err.message}`);
      await db.query('UPDATE crm_fairs SET outlook_error = $2 WHERE id = $1', [fairId, msg]);
    }
  }

  app.post('/api/crm/fiere', async (req, res) => {
    const f = await fields(req.body || {}, { partial: false });
    if (f.date_to < f.date_from) throw new HttpError(400, 'L\'ultimo giorno è prima del primo');
    const people = (await cleanPeople(req.body?.people, f)) || [];
    const keys = Object.keys(f);
    const { rows: [row] } = await db.query(`INSERT INTO crm_fairs (${keys.join(', ')}, created_by) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING *`,
      [...keys.map(k => f[k]), req.user.id]);
    await savePeople(row.id, people);
    const sid = req.body?.suggestion_id ? Number(req.body.suggestion_id) : null;
    if (sid) await db.query("UPDATE crm_fair_suggestions SET status = 'creata', fair_id = $2, decided_by = $3 WHERE id = $1", [sid, row.id, req.user.id]);
    if (row.outlook && people.length) await syncOutlook(row.id, req);
    const fresh = await fairById(row.id);
    res.status(201).json(out(fresh, (await peopleOf([row.id])).get(row.id)));
    const others = people.map(p => p.user_id).filter(u => u !== req.user.id);
    if (notifier && others.length) {
      notifier.notify({ userIds: others, actorId: req.user.id, kind: 'crm', body: `ti ha messo tra chi va a ${row.name} (${F.rangeText(row.date_from, row.date_to)}): carica il tuo biglietto d'ingresso nella fiera`, link: `/crm/fiere/${row.id}` })
        .catch(err => console.warn('[fiere] avviso non inviato', err.message));
    }
  });

  app.get('/api/crm/fiere/proposte', async (req, res) => {
    const settings = await loadSettings(db);
    const { rows: asa } = await db.query('SELECT key, label FROM crm_asa ORDER BY sort, label');
    const { rows } = await db.query(`SELECT g.*, (SELECT f.id FROM crm_fairs f WHERE f.deleted_at IS NULL AND (f.id = g.fair_id OR lower(f.name) LIKE lower(split_part(g.name, ' 20', 1)) || '%') ORDER BY f.date_from DESC LIMIT 1) AS have_id
       FROM crm_fair_suggestions g WHERE g.status <> 'scartata' AND (g.date_to IS NULL OR g.date_to >= CURRENT_DATE)
       ORDER BY g.date_from NULLS LAST, g.name`);
    const { rows: [last] } = await db.query('SELECT at, found, error FROM crm_fair_searches ORDER BY id DESC LIMIT 1');
    const bus = asa.filter(a => settings.profiles?.[a.key]?.description).map(a => ({ key: a.key, label: a.label }));
    res.json({ proposte: rows.map(g => ({ id: g.id, bu: g.bu, name: g.name, date_from: F.day(g.date_from), date_to: F.day(g.date_to), place: g.place, website: g.website,
      why: g.why, source_url: g.source_url, status: g.status, fair_id: g.fair_id || g.have_id || null,
      range: g.date_from ? F.rangeText(g.date_from, g.date_to || g.date_from) : '' })), bus, last_search: last || null, can_search: Boolean(apiKey()), running: searching });
  });

  let searching = false;
  async function runSearch(userId, onlyBu = '') {
    if (searching) throw new HttpError(409, 'Alma sta già cercando le fiere');
    searching = true;
    let found = 0, cost = 0, error = '';
    try {
      const settings = await loadSettings(db);
      const { rows: asa } = await db.query('SELECT key, label FROM crm_asa ORDER BY sort, label');
      const from = F.todayRome(), to = F.addDays(from, 365);
      for (const a of asa) {
        const p = settings.profiles?.[a.key];
        if (!p?.description || (onlyBu && a.key !== onlyBu)) continue;
        const { rows: known } = await db.query("SELECT name FROM crm_fair_suggestions WHERE bu = $1 UNION SELECT name FROM crm_fairs WHERE deleted_at IS NULL AND date_to >= CURRENT_DATE", [a.key]);
        try {
          const r = await F.searchFairs({ apiKey: apiKey(), fetchImpl: radarFetch || fetch, from, to, known: known.map(k => k.name), bu: { label: a.label, description: p.description, works: p.works || [] } });
          cost += r.costEur;
          for (const x of r.fairs) {
            const ins = await db.query(`INSERT INTO crm_fair_suggestions (bu, name, date_from, date_to, place, website, why, source_url) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
              ON CONFLICT DO NOTHING`, [a.key, x.name, x.date_from, x.date_to, x.place, x.website, x.why, x.source_url]);
            found += ins.rowCount;
          }
        } catch (err) { error = String(err.message).slice(0, 300); console.warn(`[fiere] proposte ${a.key}: ${err.message}`); }
      }
    } finally {
      searching = false;
      await db.query('INSERT INTO crm_fair_searches (user_id, found, cost_eur, error) VALUES ($1, $2, $3, $4)', [userId, found, cost, error]).catch(() => {});
    }
    return { found, cost_eur: Math.round(cost * 100) / 100, error };
  }
  app.post('/api/crm/fiere/proposte/cerca', async (req, res) => {
    if (!apiKey()) throw new HttpError(503, 'La ricerca su internet non è attiva: manca la chiave di OpenAI');
    res.json(await runSearch(req.user.id, String(req.body?.bu || '')));
  });
  app.post('/api/crm/fiere/proposte/:id', async (req, res) => {
    const id = v.int(req.params.id, 'proposta', { min: 1 });
    const status = v.oneOf(req.body?.status, 'Stato', ['scartata', 'nuova']);
    const r = await db.query('UPDATE crm_fair_suggestions SET status = $2, decided_by = $3 WHERE id = $1', [id, status, req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Proposta non trovata');
    res.json({ ok: true });
  });

  app.get('/api/crm/fiere/biglietti/:tid', async (req, res) => {
    const { rows: [t] } = await db.query('SELECT t.*, f.deleted_at FROM crm_fair_tickets t JOIN crm_fairs f ON f.id = t.fair_id WHERE t.id = $1', [v.int(req.params.tid, 'biglietto', { min: 1 })]);
    if (!t || t.deleted_at) throw new HttpError(404, 'Biglietto non trovato');
    const safe = String(t.name).replace(/[^\w.\- ]/g, '_');
    const inline = /^(image\/|application\/pdf$)/.test(t.content_type);
    res.set({ 'Content-Type': inline ? t.content_type : 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safe}"` });
    res.send(toBuffer(t.data));
  });
  app.delete('/api/crm/fiere/biglietti/:tid', async (req, res) => {
    const { rows: [t] } = await db.query('SELECT * FROM crm_fair_tickets WHERE id = $1', [v.int(req.params.tid, 'biglietto', { min: 1 })]);
    if (!t) throw new HttpError(404, 'Biglietto non trovato');
    const f = await fairById(t.fair_id);
    if (t.user_id !== req.user.id && t.added_by !== req.user.id && !(await canEdit(req, f))) throw new HttpError(403, 'Lo toglie chi l\'ha caricato o chi organizza la fiera');
    await db.query('DELETE FROM crm_fair_tickets WHERE id = $1', [t.id]);
    res.json({ ok: true });
  });

  app.get('/api/crm/fiere/:id', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    const [people, nums] = await Promise.all([peopleOf([f.id]), numbersOf([f.id])]);
    const { rows: contacts } = await db.query(`SELECT c.id, c.source, c.created_at, c.subject_id, c.contact_id, u.name AS user_name,
        s.name AS subject_name, s.created_at >= (f.date_from::timestamp - interval '1 day') AS subject_new,
        NULLIF(trim(concat_ws(' ', ct.title, ct.first_name, ct.last_name)), '') AS contact_name,
        (SELECT s2.name FROM crm_contact_links l JOIN crm_subjects s2 ON s2.id = l.subject_id WHERE l.contact_id = c.contact_id AND l.date_to IS NULL ORDER BY l.is_primary DESC, l.id LIMIT 1) AS contact_company,
        (SELECT l.subject_id FROM crm_contact_links l WHERE l.contact_id = c.contact_id AND l.date_to IS NULL ORDER BY l.is_primary DESC, l.id LIMIT 1) AS contact_subject_id,
        (SELECT count(*)::int FROM crm_steps st WHERE st.done_at IS NULL AND (st.subject_id = c.subject_id OR st.contact_id = c.contact_id)) AS open_tasks
       FROM crm_fair_contacts c JOIN crm_fairs f ON f.id = c.fair_id LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN crm_subjects s ON s.id = c.subject_id LEFT JOIN crm_contacts ct ON ct.id = c.contact_id
      WHERE c.fair_id = $1 ORDER BY c.created_at DESC`, [f.id]);
    const { rows: leads } = await db.query(`SELECT l.id, l.first_name, l.last_name, l.company, l.email, l.created_at, u.name AS user_name, l.user_id
       FROM business_card_leads l JOIN users u ON u.id = l.user_id WHERE l.fair_id = $1 AND l.status = 'nuovo' ORDER BY l.created_at DESC`, [f.id]);
    const { rows: tickets } = await db.query('SELECT t.id, t.user_id, t.name, t.size, t.content_type, u.name AS user_name FROM crm_fair_tickets t LEFT JOIN users u ON u.id = t.user_id WHERE t.fair_id = $1 ORDER BY t.id', [f.id]);
    const perPerson = {};
    for (const c of contacts) if (c.user_name) perPerson[c.user_name] = (perPerson[c.user_name] || 0) + 1;
    for (const l of leads) perPerson[l.user_name] = (perPerson[l.user_name] || 0) + 1;
    // risposte all'invito di Outlook (se l'organizzatore ha il token)
    let replies = null;
    if (f.outlook_event_id) {
      try {
        const ev = await cal(await tokenOf(f.outlook_owner), 'GET', `/me/events/${encodeURIComponent(f.outlook_event_id)}?$select=attendees,webLink`);
        replies = (ev?.attendees || []).map(a => ({ email: a.emailAddress?.address, name: a.emailAddress?.name, response: a.status?.response || 'none' }));
      } catch { replies = null; }
    }
    const tasks = contacts.reduce((n, c) => n + (c.open_tasks || 0), 0);
    res.json({ ...out(f, people.get(f.id), nums.get(f.id)), contacts, leads, tickets, per_person: perPerson, replies, open_tasks: tasks, can_edit: await canEdit(req, f) });
  });

  app.patch('/api/crm/fiere/:id', async (req, res) => {
    const f0 = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    if (!(await canEdit(req, f0))) throw new HttpError(403, 'La modifica chi l\'ha creata, chi ci va o la direzione');
    const f = await fields(req.body || {}, { partial: true });
    const merged = { ...f0, ...f };
    if (F.day(merged.date_to) < F.day(merged.date_from)) throw new HttpError(400, 'L\'ultimo giorno è prima del primo');
    const people = await cleanPeople(req.body?.people, merged);
    const before = new Set(((await peopleOf([f0.id])).get(f0.id) || []).map(p => p.user_id));
    const keys = Object.keys(f);
    if (keys.length) await db.query(`UPDATE crm_fairs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [f0.id, ...keys.map(k => f[k])]);
    if (people) await savePeople(f0.id, people);
    const nowF = await fairById(f0.id);
    const n = ((await peopleOf([f0.id])).get(f0.id) || []).length;
    if (nowF.outlook && n) await syncOutlook(f0.id, req);
    else if (nowF.outlook_event_id) await syncOutlook(f0.id, req, { remove: true });
    res.json(out(await fairById(f0.id), (await peopleOf([f0.id])).get(f0.id)));
    const added = (people || []).map(p => p.user_id).filter(u => !before.has(u) && u !== req.user.id);
    if (notifier && added.length) {
      notifier.notify({ userIds: added, actorId: req.user.id, kind: 'crm', body: `ti ha messo tra chi va a ${nowF.name} (${F.rangeText(nowF.date_from, nowF.date_to)})`, link: `/crm/fiere/${f0.id}` }).catch(() => {});
    }
  });

  app.delete('/api/crm/fiere/:id', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    if (!(await canEdit(req, f))) throw new HttpError(403, 'La cancella chi l\'ha creata, chi ci va o la direzione');
    if (f.outlook_event_id) await syncOutlook(f.id, req, { remove: true });
    await db.query('UPDATE crm_fairs SET deleted_at = now() WHERE id = $1', [f.id]);
    res.json({ ok: true });
  });

  app.post('/api/crm/fiere/:id/biglietti', express.raw({ type: () => true, limit: FILE_MAX }), async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    const forAll = !req.query.user_id;
    const userId = forAll ? null : v.int(req.query.user_id, 'Partecipante', { min: 1 });
    const mine = userId === req.user.id;
    if (!mine && !(await canEdit(req, f))) throw new HttpError(403, 'Il biglietto lo carica chi ci va o chi organizza la fiera');
    if (userId && !(await db.query('SELECT 1 FROM crm_fair_people WHERE fair_id = $1 AND user_id = $2', [f.id, userId])).rowCount) throw new HttpError(400, 'Non è tra i partecipanti');
    const name = v.text(String(req.query.name || ''), 'nome del file', { max: 200, required: true });
    const type = String(req.query.type || 'application/octet-stream').slice(0, 120);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'File vuoto');
    if (userId) await db.query('DELETE FROM crm_fair_tickets WHERE fair_id = $1 AND user_id = $2', [f.id, userId]);
    else await db.query('DELETE FROM crm_fair_tickets WHERE fair_id = $1 AND user_id IS NULL', [f.id]);
    const { rows: [t] } = await db.query('INSERT INTO crm_fair_tickets (fair_id, user_id, name, content_type, size, data, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, user_id, name, size',
      [f.id, userId, name, type, req.body.length, req.body, req.user.id]);
    res.status(201).json(t);
  });

  app.post('/api/crm/fiere/:id/contatti', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    const subject_id = req.body?.subject_id ? v.int(req.body.subject_id, 'azienda', { min: 1 }) : null;
    const contact_id = !subject_id && req.body?.contact_id ? v.int(req.body.contact_id, 'contatto', { min: 1 }) : null;
    if (!subject_id && !contact_id) throw new HttpError(400, 'Scegli un\'azienda o un contatto');
    const r = await db.query(`INSERT INTO crm_fair_contacts (fair_id, subject_id, contact_id, source, user_id) VALUES ($1, $2, $3, 'mano', $4) ON CONFLICT DO NOTHING`,
      [f.id, subject_id, contact_id, req.user.id]);
    res.status(r.rowCount ? 201 : 200).json({ ok: true, added: r.rowCount });
  });
  // Collega dopo (Dante 29/11, Madonna di Campiglio): le aziende e i contatti che ho messo nel CRM nei giorni della fiera
  // (più i giorni prima e dopo che scelgo, al massimo 7) e che non sono ancora della fiera. Prima si guarda l'elenco, poi si conferma.
  async function myDays(req, f) {
    const extra = n => Math.max(0, Math.min(7, Number.parseInt(n, 10) || 0));
    const prima = extra(req.query.prima ?? req.body?.prima);
    const dopo = extra(req.query.dopo ?? req.body?.dopo ?? 1);
    const args = [f.id, req.user.id, F.day(f.date_from), F.day(f.date_to), prima, dopo];
    const range = `(x.created_at AT TIME ZONE 'Europe/Rome')::date BETWEEN $3::date - $5::int AND $4::date + $6::int`;
    const { rows: subjects } = await db.query(`SELECT x.id, x.name, x.city, x.roles, x.created_at FROM crm_subjects x
      WHERE x.created_by = $2 AND x.merged_into IS NULL AND ${range}
        AND NOT EXISTS (SELECT 1 FROM crm_fair_contacts c WHERE c.fair_id = $1 AND c.subject_id = x.id)
      ORDER BY x.created_at`, args);
    const { rows: contacts } = await db.query(`SELECT x.id, NULLIF(trim(concat_ws(' ', x.title, x.first_name, x.last_name)), '') AS name, x.created_at,
        (SELECT s.name FROM crm_contact_links l JOIN crm_subjects s ON s.id = l.subject_id WHERE l.contact_id = x.id AND l.date_to IS NULL ORDER BY l.is_primary DESC, l.id LIMIT 1) AS company
       FROM crm_contacts x
      WHERE x.created_by = $2 AND ${range}
        AND NOT EXISTS (SELECT 1 FROM crm_fair_contacts c WHERE c.fair_id = $1 AND c.contact_id = x.id)
      ORDER BY x.created_at`, args);
    return { prima, dopo, subjects, contacts };
  }
  app.get('/api/crm/fiere/:id/da-collegare', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    res.json(await myDays(req, f));
  });
  app.post('/api/crm/fiere/:id/collega-giorni', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    const ids = k => [...new Set((Array.isArray(req.body?.[k]) ? req.body[k] : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    const found = await myDays(req, f); // si collegano solo schede mie di quei giorni, non id qualsiasi
    const okS = new Set(found.subjects.map(s => s.id));
    const okC = new Set(found.contacts.map(c => c.id));
    const subjects = ids('subject_ids').filter(id => okS.has(id));
    const contacts = ids('contact_ids').filter(id => okC.has(id));
    let added = 0;
    for (const id of subjects) added += (await db.query(`INSERT INTO crm_fair_contacts (fair_id, subject_id, source, user_id, created_at) VALUES ($1, $2, 'mano', $3, (SELECT created_at FROM crm_subjects WHERE id = $2)) ON CONFLICT DO NOTHING`, [f.id, id, req.user.id])).rowCount;
    for (const id of contacts) added += (await db.query(`INSERT INTO crm_fair_contacts (fair_id, contact_id, source, user_id, created_at) VALUES ($1, $2, 'mano', $3, (SELECT created_at FROM crm_contacts WHERE id = $2)) ON CONFLICT DO NOTHING`, [f.id, id, req.user.id])).rowCount;
    res.json({ ok: true, added });
  });
  app.delete('/api/crm/fiere/:id/contatti/:cid', async (req, res) => {
    const f = await fairById(v.int(req.params.id, 'fiera', { min: 1 }));
    const r = await db.query('DELETE FROM crm_fair_contacts WHERE id = $1 AND fair_id = $2', [v.int(req.params.cid, 'contatto', { min: 1 }), f.id]);
    if (!r.rowCount) throw new HttpError(404, 'Non è tra i contatti della fiera');
    res.json({ ok: true });
  });

  // le proposte si rinnovano da sole il primo di ogni mese, alle 7
  if (!process.env.NODE_TEST_CONTEXT) {
    let lastMonth = '';
    const t = setInterval(() => {
      const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Rome' }));
      const key = now.toISOString().slice(0, 7);
      if (now.getDate() === 1 && now.getHours() === 7 && lastMonth !== key && apiKey()) { lastMonth = key; runSearch(null).catch(err => console.warn('[fiere] proposte:', err.message)); }
    }, 10 * 60000);
    t.unref?.();
  }
  return fiereHook;
}

module.exports = { registerCrmFiere };
