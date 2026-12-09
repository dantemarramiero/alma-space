// Procedura commerciale (ALM2-147, canvas approvato da Dante il 09/12/2026): i numeri del Radar per BU.
// - «Radar da trattare»: segnali ancora «nuovi» (le gare già bandite no: le decide l'ufficio gare), quanti oltre il
//   limite PC-08 (Impostazioni → Regole, «Decisione sul segnale», 7 giorni), il più vecchio, le prese in carico
//   («Interessa») che dopo lo stesso limite non hanno ancora un progetto.
// - I quattro numeri della riunione commerciale, anche per un mese passato: si ricostruiscono da created_at/decided_at.
// Un segnale scaduto senza decisione è quello che il giro notturno ha scartato da solo: motivo «scaduta», nessuno in decided_by.

const decideDays = settings => Number(settings?.rules?.signal_decide_days) || 7;

// «Radar da trattare» adesso, per le BU date
async function untreated(db, bus, days) {
  if (!bus.length) return [];
  const { rows } = await db.query(
    `SELECT bu, count(*)::int AS n,
            count(*) FILTER (WHERE created_at < now() - make_interval(days => $2))::int AS late,
            min(created_at) AS oldest
       FROM crm_signals WHERE status = 'nuovo' AND NOT to_gare AND bu = ANY($1::text[]) GROUP BY bu`, [bus, days]);
  const { rows: taken } = await db.query(
    `SELECT bu, count(*)::int AS n FROM crm_signals
      WHERE status = 'interessa' AND project_id IS NULL AND decided_at < now() - make_interval(days => $2) AND bu = ANY($1::text[]) GROUP BY bu`, [bus, days]);
  const now = Date.now();
  return bus.map(bu => {
    const r = rows.find(x => x.bu === bu);
    return {
      bu, n: r?.n || 0, late: r?.late || 0,
      oldest_days: r?.oldest ? Math.floor((now - new Date(r.oldest).getTime()) / 864e5) : null,
      taken_no_project: taken.find(x => x.bu === bu)?.n || 0,
    };
  });
}

// prese in carico da questa persona ancora senza progetto, oltre il limite
async function myTakenWithoutProject(db, userId, days) {
  const { rows } = await db.query(
    `SELECT g.id, g.title, g.entity, g.bu, a.label AS bu_label, g.decided_at FROM crm_signals g LEFT JOIN crm_asa a ON a.key = g.bu
      WHERE g.status = 'interessa' AND g.project_id IS NULL AND g.decided_by = $1 AND g.decided_at < now() - make_interval(days => $2)
      ORDER BY g.decided_at LIMIT 20`, [userId, days]);
  return rows.map(r => ({ ...r, days: Math.floor((Date.now() - new Date(r.decided_at).getTime()) / 864e5) }));
}

// segnali scaduti senza decisione nel mese, per le BU date
async function expiredCount(db, bus, from, to) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM crm_signals WHERE status = 'scartato' AND discard_reason = 'scaduta' AND decided_by IS NULL
        AND decided_at >= $2::date AND decided_at < $3::date AND bu = ANY($1::text[])`, [bus, from, to]);
  return r.n;
}

// a una data (fine mese o adesso): segnali non trattati oltre il limite e prese in carico senza progetto
async function lateAt(db, bus, at, days) {
  const { rows: [r] } = await db.query(
    `SELECT
       (SELECT count(*)::int FROM crm_signals WHERE bu = ANY($1::text[]) AND NOT to_gare AND created_at < $2::timestamptz - make_interval(days => $3)
          AND (status = 'nuovo' OR decided_at > $2::timestamptz)) AS late,
       (SELECT count(*)::int FROM crm_signals g WHERE g.bu = ANY($1::text[]) AND g.status = 'interessa' AND g.decided_at < $2::timestamptz - make_interval(days => $3)
          AND (g.project_id IS NULL OR (SELECT p.created_at FROM projects p WHERE p.id = g.project_id) > $2::timestamptz)) AS taken`, [bus, at, days]);
  return r;
}

// «2026-12» → primo giorno del mese, primo del mese dopo, mese prima
function monthRange(month) {
  const [y, m] = String(month).split('-').map(Number);
  const pad = n => String(n).padStart(2, '0');
  const from = `${y}-${pad(m)}-01`;
  const to = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  return { from, to, prev };
}

// i tre numeri che si ricostruiscono anche per un mese passato (il quarto, prossimo passo con data, è solo di adesso)
async function monthKpis(db, bus, month, days) {
  const { from, to } = monthRange(month);
  const end = new Date(`${to}T00:00:00+01:00`);
  const at = (end.getTime() < Date.now() ? end : new Date()).toISOString();
  const [{ late, taken }, expired] = await Promise.all([lateAt(db, bus, at, days), expiredCount(db, bus, from, to)]);
  return { late, expired, taken };
}

module.exports = { decideDays, untreated, myTakenWithoutProject, expiredCount, monthKpis, monthRange };
