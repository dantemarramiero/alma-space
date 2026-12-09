// Obiettivi del responsabile (ALM2-148, canvas «ALM2-148/149», tavole A–D approvate da Dante il 09/12/2026).
// Clienti (anche lead) e progettisti su cui punta ognuno, con il ritmo di contatto. Gli sforzi si contano da quello che
// è già nel CRM: incontri, email collegate, note (anche telefonate) e passi fatti, sull'azienda o sulle sue persone.
const { relationsFor } = require('./crm-relazioni');

const KINDS = { cliente: 'Clienti', progettista: 'Progettisti' };
const OBJ_DEFAULTS = { obj_max_clienti: 10, obj_max_progettisti: 10, obj_rhythm_days: 30 };
const RANK = { '': 0, debole: 1, media: 2, forte: 3 };

const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const nowRome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T').slice(0, 19);
const monthOf = day => day.slice(0, 7);
const prevMonth = m => { const [y, mm] = m.split('-').map(Number); return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`; };
const lastDay = m => { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const rulesOf = settings => ({ ...OBJ_DEFAULTS, ...Object.fromEntries(Object.keys(OBJ_DEFAULTS).filter(k => settings?.rules?.[k] != null).map(k => [k, settings.rules[k]])) });

// gli sforzi di una o più aziende dal giorno «since»: { subject_id, kind, id, day, title, who }
async function effortEvents(db, subjectIds, since) {
  const ids = [...new Set(subjectIds.map(Number).filter(Boolean))];
  if (!ids.length) return [];
  const { rows } = await db.query(
    `WITH cont AS (SELECT subject_id AS sid, contact_id FROM crm_contact_links WHERE subject_id = ANY($1::int[]))
     SELECT DISTINCT ON (x.sid, x.kind, x.id) x.sid AS subject_id, x.kind, x.id, to_char(x.at, 'YYYY-MM-DD') AS day, x.title, x.who
       FROM (
         SELECT s.sid, 'incontro' AS kind, m.id, m.start_at::timestamp AS at, m.subject AS title, m.linked_by AS who
           FROM unnest($1::int[]) AS s(sid)
           JOIN crm_meeting_links ml ON NOT ml.removed AND (ml.subject_id = s.sid OR ml.contact_id IN (SELECT contact_id FROM cont WHERE cont.sid = s.sid))
           JOIN crm_meetings m ON m.id = ml.meeting_id
          WHERE m.start_at >= $2::date AND m.start_at <= $3::timestamp
         UNION ALL
         SELECT s.sid, 'email', e.id, (e.sent_at AT TIME ZONE 'Europe/Rome'), e.subject, e.assigned_by
           FROM unnest($1::int[]) AS s(sid)
           JOIN crm_email_links el ON (el.subject_id = s.sid OR el.contact_id IN (SELECT contact_id FROM cont WHERE cont.sid = s.sid))
           JOIN crm_emails e ON e.id = el.email_id
          WHERE e.sent_at >= $2::date
         UNION ALL
         SELECT s.sid, 'nota', n.id, n.note_date::timestamp, COALESCE(NULLIF(n.title, ''), left(n.body, 140)), n.author_id
           FROM unnest($1::int[]) AS s(sid)
           JOIN crm_notes n ON n.deleted_at IS NULL AND (n.subject_id = s.sid OR n.contact_id IN (SELECT contact_id FROM cont WHERE cont.sid = s.sid))
          WHERE n.note_date >= $2::date AND n.note_date <= $3::date
         UNION ALL
         SELECT s.sid, 'passo', st.id, (st.done_at AT TIME ZONE 'Europe/Rome'), st.title, st.owner_id
           FROM unnest($1::int[]) AS s(sid) JOIN crm_steps st ON st.subject_id = s.sid
          WHERE st.done_at >= $2::date
       ) x
      ORDER BY x.sid, x.kind, x.id`, [ids, since, nowRome()]);
  return rows;
}

const countBy = list => ({ incontri: list.filter(e => e.kind === 'incontro').length, email: list.filter(e => e.kind === 'email').length,
  note: list.filter(e => e.kind === 'nota').length, passi: list.filter(e => e.kind === 'passo').length, total: list.length });

// gli obiettivi con lo stato di oggi e del mese prima: ultimo contatto, sforzi, rapporto, prossimo passo
async function enrich(db, objectives, { today = todayRome(), months = 6 } = {}) {
  if (!objectives.length) return [];
  const month = monthOf(today);
  const prev = prevMonth(month);
  const prevEnd = lastDay(prev);
  let first = month;
  for (let i = 1; i < months; i++) first = prevMonth(first);
  // un mese in più per sapere se era «in ritmo» a fine mese prima, e almeno 400 giorni per trovare l'ultimo contatto
  const back = new Date(Date.parse(`${today}T12:00:00Z`) - 400 * 864e5).toISOString().slice(0, 10);
  const since = [`${prevMonth(first)}-01`, back].sort()[0];
  const ids = objectives.map(o => o.subject_id);
  const [events, relNow, relPrev] = await Promise.all([
    effortEvents(db, ids, since),
    relationsFor(db, ids),
    relationsFor(db, ids, { until: `${prevEnd}T23:59:59` }),
  ]);
  const series = [];
  for (let m = first, i = 0; i < months; i++, m = (() => { const [y, mm] = m.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; })()) series.push(m);
  return objectives.map(o => {
    const ev = events.filter(e => e.subject_id === o.subject_id);
    const last = ev.map(e => e.day).filter(d => d <= today).sort().pop() || null;
    const lastPrev = ev.map(e => e.day).filter(d => d <= prevEnd).sort().pop() || null;
    const days = last ? daysBetween(last, today) : null;
    const daysPrev = lastPrev ? daysBetween(lastPrev, prevEnd) : null;
    const late = o.status === 'attivo' && (days === null || days > o.rhythm_days);
    // a fine mese prima era già obiettivo e fuori ritmo?
    const existedPrev = String(o.decided_at || o.created_at || '').slice(0, 10) <= prevEnd;
    const latePrev = o.status === 'attivo' && existedPrev && (daysPrev === null || daysPrev > o.rhythm_days);
    const levelNow = relNow[o.subject_id]?.level || '';
    const levelPrev = relPrev[o.subject_id]?.level || '';
    const hasStep = Boolean(o.next_step_date);
    const state = o.status === 'proposto' ? 'proposto' : late ? 'late' : !hasStep ? 'step' : 'ok';
    return {
      ...o,
      last_contact: last, days, late, late_prev: latePrev, existed_prev: existedPrev,
      level: levelNow, level_prev: levelPrev, rel_up: RANK[levelNow] > RANK[levelPrev], rel_down: RANK[levelNow] < RANK[levelPrev],
      effort: countBy(ev.filter(e => monthOf(e.day) === month)),
      effort_prev: countBy(ev.filter(e => monthOf(e.day) === prev)),
      months: series.map(m => ({ month: m, n: ev.filter(e => monthOf(e.day) === m).length })),
      state,
      next_overdue: hasStep && String(o.next_step_date).slice(0, 10) < today,
      people: (relNow[o.subject_id]?.people || []).filter(p => p.us && p.points > 0).slice(0, 4).map(p => ({ us: p.us, level: p.level, name: p.name })),
    };
  });
}

// le righe degli obiettivi aperti (proposti e attivi) con i dati dell'azienda e di chi li segue
const OPEN_SELECT = `SELECT o.*, s.name AS subject_name, s.short_name, s.roles, s.next_step, s.next_step_date, s.asa,
    u.name AS owner_name, p.name AS proposed_by_name
  FROM crm_objectives o JOIN crm_subjects s ON s.id = o.subject_id
  LEFT JOIN users u ON u.id = o.owner_id LEFT JOIN users p ON p.id = o.proposed_by
 WHERE o.status IN ('proposto', 'attivo') AND s.merged_into IS NULL`;

module.exports = { KINDS, OBJ_DEFAULTS, OPEN_SELECT, rulesOf, effortEvents, enrich, todayRome, prevMonth, monthOf };
