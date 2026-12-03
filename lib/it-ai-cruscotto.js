// Alma IT · cruscotto di un'AI del registro (ALM2-132, tavole 9 e 10 del canvas approvate il 02/12/2026).
// Tre fonti dei numeri:
// - 'alma': quello che Alma Space registra già in assistant_usage (Alma, voce, HQSE, posta a voce, procurement, ricerca
//   bandi) e in assistant_traces (risposte, voti, errori, tempi); tetto del mese e modello sono le impostazioni di Alma
//   (settings «alma.settings», le stesse di Impostazioni › Costi AI).
// - 'anthropic': posti e costo dal censimento; i consumi veri richiedono una chiave Admin dei costi (non collegata).
// - 'manuale': costo del mese e tetto scritti nella scheda.
const { getSetting, saveSetting, markSent } = require('./settings');
const { itUserIds } = require('./software-proposals');
const analytics = require('./anthropic-analytics');

let OPENAI = {};
try { OPENAI = require('./assistente-openai'); } catch { OPENAI = {}; }
const MODE_LABELS = OPENAI.MODE_LABELS || { auto: 'Automatico', sonnet: 'Sempre il modello grande', haiku: 'Sempre il modello piccolo' };
const MODEL_LABELS = OPENAI.LABELS || {};
// come in routes/assistente.js (DEFAULTS): se le impostazioni non sono mai state salvate valgono questi
const ALMA_DEFAULTS = { monthly_eur: 150, daily_eur: 1, usd_eur: 0.92, model_mode: 'auto' };

const r2 = n => Math.round(Number(n || 0) * 100) / 100;
const romeDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const monthStart = (d = new Date()) => `${romeDay(d).slice(0, 7)}-01`;

async function almaSettings(db) {
  const s = (await getSetting(db, 'alma.settings', {})) || {};
  return {
    raw: s,
    monthly_eur: Number(s.monthly_eur) > 0 ? Number(s.monthly_eur) : ALMA_DEFAULTS.monthly_eur,
    daily_eur: Number(s.daily_eur) > 0 ? Number(s.daily_eur) : ALMA_DEFAULTS.daily_eur,
    usd_eur: Number(s.usd_eur) > 0 ? Number(s.usd_eur) : ALMA_DEFAULTS.usd_eur,
    model_mode: MODE_LABELS[s.model_mode] ? s.model_mode : 'auto',
  };
}

async function almaMonthEur(db) {
  const s = await almaSettings(db);
  const { rows: [r] } = await db.query('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM assistant_usage WHERE day >= $1', [monthStart()]);
  return { eur: r2(Number(r.c) * s.usd_eur), tetto: s.monthly_eur };
}

async function almaDashboard(db, { canEdit }) {
  const s = await almaSettings(db);
  const eur = usd => r2(Number(usd || 0) * s.usd_eur);
  const from = monthStart(), today = romeDay();
  const [{ rows: [m] }, { rows: [t] }, { rows: days }, { rows: months }, { rows: people }, { rows: models }, { rows: [q] }] = await Promise.all([
    db.query('SELECT COALESCE(SUM(cost_usd), 0) AS c, COUNT(DISTINCT user_id)::int AS users FROM assistant_usage WHERE day >= $1', [from]),
    db.query('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM assistant_usage WHERE day = $1', [today]),
    db.query(`SELECT day::text AS day, model, SUM(cost_usd) AS c FROM assistant_usage WHERE day > $1::date - 30 GROUP BY day, model ORDER BY day`, [today]),
    db.query(`SELECT to_char(day, 'YYYY-MM') AS month, SUM(cost_usd) AS c FROM assistant_usage WHERE day >= ($1::date - interval '11 months')::date GROUP BY 1 ORDER BY 1`, [from]),
    db.query(`SELECT u.id, u.name, SUM(a.cost_usd) AS c, COUNT(*)::int AS calls FROM assistant_usage a JOIN users u ON u.id = a.user_id
               WHERE a.day >= $1 GROUP BY u.id, u.name ORDER BY SUM(a.cost_usd) DESC LIMIT 8`, [from]),
    db.query('SELECT model, COUNT(*)::int AS calls, SUM(cost_usd) AS c FROM assistant_usage WHERE day >= $1 GROUP BY model ORDER BY SUM(cost_usd) DESC', [from]),
    db.query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE rating = 1)::int AS up, COUNT(*) FILTER (WHERE rating = -1)::int AS down,
               COUNT(*) FILTER (WHERE status = 'errore')::int AS errors, AVG(latency_ms) AS ms FROM assistant_traces WHERE created_at >= $1::date`, [from]),
  ]);
  const month = eur(m.c);
  // giorni: tutti gli ultimi 30, anche quelli a zero, con la spesa per modello
  const byDay = new Map();
  for (const d of days) { const x = byDay.get(d.day) || {}; x[d.model] = eur(d.c); byDay.set(d.day, x); }
  const giorni = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5);
    const k = romeDay(d);
    const per = byDay.get(k) || {};
    giorni.push({ day: k, totale: r2(Object.values(per).reduce((a, b) => a + b, 0)), per_modello: per });
  }
  return {
    fonte: 'alma',
    mese: { da: from, costo_eur: month, tetto_eur: s.monthly_eur, pct: s.monthly_eur ? Math.round((month / s.monthly_eur) * 100) : null },
    oggi: { costo_eur: eur(t.c), tetto_persona_eur: s.daily_eur },
    risposte: q.n, costo_medio_cent: q.n ? r2((month * 100) / q.n) : null, persone: m.users,
    giorni, mesi: months.map(x => ({ month: x.month, costo_eur: eur(x.c) })),
    per_persona: people.map(p => ({ id: p.id, nome: p.name, chiamate: p.calls, costo_eur: eur(p.c) })),
    per_modello: models.map(x => ({ modello: x.model, nome: MODEL_LABELS[x.model] || x.model, chiamate: x.calls, costo_eur: eur(x.c) })),
    qualita: { positivi: q.up, negativi: q.down, errori: q.errors, secondi: q.ms ? Math.round(Number(q.ms) / 100) / 10 : null },
    modello: { scelto: s.model_mode, scelte: Object.entries(MODE_LABELS).map(([k, l]) => ({ k, label: l })), can_edit: Boolean(canEdit), dove: 'Alma Space' },
  };
}

async function anthropicDashboard(db, row, { anthropicFetch } = {}) {
  // posti e costo dal censimento (software collegato o con lo stesso nome)
  const { rows: [sw] } = await db.query(
    `SELECT id FROM software WHERE ($1::int IS NOT NULL AND id = $1) OR lower(name) = lower($2) OR lower(vendor) = 'anthropic' ORDER BY (id = $1) DESC NULLS LAST LIMIT 1`,
    [row.software_id || null, row.prodotto]);
  let posti = null, assegnati = null, costo = null;
  let persone = [];
  if (sw) {
    const { rows: plans } = await db.query(
      `SELECT p.id, p.seats, p.unit_cost, p.billing, p.source_assigned, (SELECT COUNT(*)::int FROM software_assignments a WHERE a.plan_id = p.id) AS n
         FROM software_plans p WHERE p.software_id = $1`, [sw.id]);
    if (plans.length) {
      posti = plans.reduce((a, p) => (p.seats == null || a == null ? null : a + p.seats), 0);
      assegnati = plans.reduce((a, p) => a + (p.source_assigned ?? p.n), 0);
      const monthly = p => (p.unit_cost == null ? null : p.billing === 'anno' ? Number(p.unit_cost) / 12 : p.billing === 'una_tantum' ? 0 : Number(p.unit_cost));
      costo = plans.every(p => monthly(p) !== null) ? r2(plans.reduce((a, p) => a + monthly(p) * (p.seats ?? (p.source_assigned ?? p.n)), 0)) : null;
    }
    ({ rows: persone } = await db.query(
      `SELECT DISTINCT COALESCE(o.name, a.person_oid) AS nome FROM software_assignments a JOIN software_plans p ON p.id = a.plan_id
         LEFT JOIN org_people o ON o.oid = a.person_oid WHERE p.software_id = $1 ORDER BY 1 LIMIT 50`, [sw.id]));
  }
  const tetto = row.ai_tetto_mese_eur == null ? null : Number(row.ai_tetto_mese_eur);
  // consumi veri dalla Usage and Cost Analytics API, se c'è la chiave
  let consumi = { collegati: false, perche: 'Serve la chiave dei consumi di Anthropic (Admin API key o chiave con read:analytics).' };
  let spesa = null;
  if (analytics.configured() || anthropicFetch) {
    try {
      const { usd_eur: fx } = await almaSettings(db);
      const a = await analytics.summary({ doFetch: anthropicFetch || undefined });
      const e = usd => r2(usd * fx);
      spesa = e(a.mese_usd);
      consumi = { collegati: true, aggiornato: a.aggiornato, oggi_eur: e(a.oggi_usd), mese_eur: spesa,
        giorni: a.giorni.map(g => ({ day: g.day, totale: e(g.totale), per_modello: Object.fromEntries(Object.entries(g.per_modello).map(([k, v]) => [k, e(v)])) })),
        per_modello: a.per_modello.map(m => ({ modello: m.modello, nome: m.modello, costo_eur: e(m.usd), chiamate: m.richieste })),
        per_persona: a.per_persona.map(p => ({ nome: p.nome, costo_eur: e(p.usd) })),
        per_prodotto: a.per_prodotto.map(p => ({ prodotto: p.prodotto, costo_eur: e(p.usd) })),
        token: a.token, claude_code: a.claude_code };
    } catch (err) {
      consumi = { collegati: false, perche: err.message };
    }
  }
  const totale = costo == null && spesa == null ? null : r2((costo || 0) + (spesa || 0));
  return {
    fonte: 'anthropic',
    censimento: Boolean(sw),
    posti: { totali: posti, assegnati, liberi: posti == null || assegnati == null ? null : Math.max(0, posti - assegnati), costo_eur: costo },
    mese: { costo_eur: totale, tetto_eur: tetto, pct: totale != null && tetto ? Math.round((totale / tetto) * 100) : null },
    consumi,
    persone: persone.map(p => p.nome),
    modello: { scelto: null, scelte: [], can_edit: false, dove: 'claude.ai (lo sceglie ogni persona)' },
  };
}

function manualDashboard(row) {
  const costo = row.ai_costo_mese_eur == null ? null : Number(row.ai_costo_mese_eur);
  const tetto = row.ai_tetto_mese_eur == null ? null : Number(row.ai_tetto_mese_eur);
  return { fonte: 'manuale', mese: { costo_eur: costo, tetto_eur: tetto, pct: costo != null && tetto ? Math.round((costo / tetto) * 100) : null },
    modello: { scelto: row.ai_modello || null, scelte: [], can_edit: false, dove: 'nello strumento del fornitore' } };
}

// Le voci di «Sotto controllo»: ok, attenzione, manca.
function controls(row, d) {
  const out = [];
  out.push(row.ai_registro === 'registrata' ? ['ok', 'Registrata e approvata nel registro delle AI'] : ['no', 'Non ancora approvata dal team IT']);
  if (d.mese?.tetto_eur) out.push([d.mese.pct >= 100 ? 'no' : d.mese.pct >= 80 ? 'warn' : 'ok', `Tetto del mese di ${d.mese.tetto_eur} €, avviso al team IT all'80% e al 100%`]);
  else out.push(['warn', 'Nessun tetto del mese']);
  if (d.oggi?.tetto_persona_eur) out.push(['ok', `Tetto di ${d.oggi.tetto_persona_eur} € al giorno a persona`]);
  if (d.qualita) out.push([d.qualita.errori ? 'warn' : 'ok', `Qualità del mese: ${d.qualita.positivi} voti positivi, ${d.qualita.negativi} negativi, ${d.qualita.errori} errori${d.qualita.secondi ? `, risposta in ${d.qualita.secondi} s` : ''}`]);
  out.push(row.ai_dati || row.ai_database ? [row.ai_dove_gira && row.ai_conserva_dati ? 'ok' : 'warn', `Dati che riceve: ${row.ai_dati || row.ai_database}${row.ai_dove_gira ? '' : ' · dove gira: da scrivere'}${row.ai_conserva_dati ? '' : ' · conservazione: da scrivere'}`]
    : ['warn', 'Dati che riceve: da scrivere']);
  out.push(row.owner ? ['ok', `Responsabile: ${row.owner}`] : ['no', 'Responsabile: manca']);
  return out.map(([stato, testo]) => ({ stato, testo }));
}

async function dashboard(db, row, { canEdit = false, anthropicFetch } = {}) {
  const fonte = row.ai_fonte_consumi || 'manuale';
  const d = fonte === 'alma' ? await almaDashboard(db, { canEdit }) : fonte === 'anthropic' ? await anthropicDashboard(db, row, { anthropicFetch }) : manualDashboard(row);
  return { ...d, controlli: controls(row, d) };
}

// Cambia il modello dove Alma Space lo governa (oggi: le AI con fonte 'alma'). Ritorna la scelta nuova.
async function setModel(db, row, mode, userId) {
  if (row.ai_fonte_consumi !== 'alma') throw Object.assign(new Error('Per questa AI il modello si sceglie nel suo strumento, non da Alma Space'), { status: 400 });
  if (!MODE_LABELS[mode]) throw Object.assign(new Error(`Modello: ${Object.keys(MODE_LABELS).join(', ')}`), { status: 400 });
  const s = await almaSettings(db);
  if (s.model_mode === mode) return mode;
  await saveSetting(db, 'alma.settings', { ...s.raw, model_mode: mode }, userId);
  await db.query('INSERT INTO it_storico (user_id, tabella, codice, azione, prima, dopo) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId || null, 'it_applicativi_licenze', row.codice, 'modificata', JSON.stringify({ modello: MODE_LABELS[s.model_mode] }), JSON.stringify({ modello: MODE_LABELS[mode] })]);
  return mode;
}

// Avvisi al team IT quando un'AI passa l'80% e il 100% del tetto del mese (una volta per soglia e per mese).
async function capAlerts(db, notifier) {
  const { rows } = await db.query(`SELECT codice, prodotto, ai_fonte_consumi, ai_tetto_mese_eur, ai_costo_mese_eur FROM it_applicativi_licenze WHERE is_ai AND stato <> 'Obsoleto'`);
  let sent = 0;
  const month = monthStart().slice(0, 7);
  for (const r of rows) {
    let costo = null, tetto = null;
    if (r.ai_fonte_consumi === 'alma') ({ eur: costo, tetto } = await almaMonthEur(db));
    else if (r.ai_fonte_consumi === 'manuale') { costo = r.ai_costo_mese_eur == null ? null : Number(r.ai_costo_mese_eur); tetto = r.ai_tetto_mese_eur == null ? null : Number(r.ai_tetto_mese_eur); }
    if (costo == null || !tetto) continue;
    const pct = (costo / tetto) * 100;
    const soglia = pct >= 100 ? 100 : pct >= 80 ? 80 : null;
    if (!soglia || !(await markSent(db, `it-ai:${r.codice}:${month}:${soglia}`))) continue;
    const userIds = await itUserIds(db);
    if (!userIds.length) continue;
    await notifier?.notify({ userIds, actorId: null, kind: 'it',
      body: `${r.prodotto}: spesa del mese a ${Math.round(pct)}% del tetto (${r2(costo)} € su ${tetto} €)`, link: `/it/ai/${r.codice}` }).catch(() => {});
    sent++;
  }
  return sent;
}

module.exports = { dashboard, setModel, capAlerts, almaSettings };
