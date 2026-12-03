// Consumi di Claude dalla Usage and Cost Analytics API di Anthropic (beta, ALM2-132).
// GET /v1/organizations/analytics/cost e /usage con l'intestazione anthropic-beta: analytics-usage-cost-2026-08-24.
// Chiave: ANTHROPIC_ANALYTICS_KEY (Claude Enterprise: chiave con read:analytics creata in claude.ai) oppure
// ANTHROPIC_ADMIN_KEY (organizzazione Console: Admin API key). Sola lettura; Alma Space non la mostra mai.
// Importi: stringhe decimali in centesimi di USD («41280.000000» = 412,80 $). I dati arrivano con 4-24 ore di ritardo
// (data_refreshed_at). Un intervallo copre al massimo 31 giorni e parte non prima del 01/01/2026.
const BASE = 'https://api.anthropic.com/v1/organizations/analytics';
const BETA = 'analytics-usage-cost-2026-08-24';
const CACHE_MS = 60 * 60 * 1000;

const keyOf = () => process.env.ANTHROPIC_ANALYTICS_KEY || process.env.ANTHROPIC_ADMIN_KEY || '';
const configured = () => Boolean(keyOf());

function qs(params) {
  const out = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    for (const x of Array.isArray(v) ? v : [v]) out.push(`${encodeURIComponent(k)}${Array.isArray(v) ? '[]' : ''}=${encodeURIComponent(x)}`);
  }
  return out.join('&');
}

async function list(endpoint, params, { doFetch = fetch, key = keyOf(), maxPages = 20 } = {}) {
  if (!key) throw new Error('Manca la chiave dei consumi di Anthropic');
  const rows = [];
  let page = null, refreshed = null;
  for (let i = 0; i < maxPages; i++) {
    const url = `${BASE}/${endpoint}?${qs({ ...params, limit: 1000, page })}`;
    const res = await doFetch(url, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-beta': BETA, 'User-Agent': 'AlmaSpace/1.0' } });
    if (res.status === 401 || res.status === 403) throw new Error('Anthropic rifiuta la chiave: serve una Admin API key (Console) o una chiave con read:analytics (Enterprise)');
    if (res.status === 404) throw new Error('Anthropic non dà questi dati a questa organizzazione (il piano Team non ha le API di amministrazione)');
    if (!res.ok) throw new Error(`Anthropic non risponde (HTTP ${res.status})`);
    const d = await res.json();
    rows.push(...(d.data || []));
    refreshed = d.data_refreshed_at || refreshed;
    if (!d.has_more || !d.next_page) break;
    page = d.next_page;
  }
  return { rows, refreshed };
}

const cents = c => (c && c.amount != null ? Number(c.amount) / 100 : 0); // → USD
const actorName = a => (!a ? 'senza persona' : a.email_address || a.email || a.name || a.user_id || a.service_account_id || a.api_key_id || a.type || 'altro');

let cache = { at: 0, data: null, key: '' };

// Il riepilogo per il cruscotto: ultimi 30 giorni per giorno e modello, il mese in corso per persona, prodotto e
// modello, token del mese, Claude Code per persona. Valori in USD; la conversione in euro la fa il cruscotto.
async function summary({ doFetch, now = new Date(), force = false } = {}) {
  const key = keyOf();
  if (!force && cache.data && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.data;
  const day = d => d.toISOString().slice(0, 10);
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const floor = new Date(Date.UTC(2026, 0, 1));
  const from30 = new Date(Math.max(floor, today - 30 * 864e5));
  const monthStart = new Date(Math.max(floor, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const end = new Date(today.getTime() + 864e5); // domani a mezzanotte UTC: include oggi
  const opt = { doFetch, key };
  const iso = d => `${day(d)}T00:00:00Z`;
  const [daily, byActor, byProduct, byModel, usage, code] = await Promise.all([
    list('cost', { starting_at: iso(from30), ending_at: iso(end), time_bucket_width: '1d', group_by: ['model'], order_by: 'time', order: 'asc' }, opt),
    list('cost', { starting_at: iso(monthStart), ending_at: iso(end), group_by: ['actor'] }, opt),
    list('cost', { starting_at: iso(monthStart), ending_at: iso(end), group_by: ['product'] }, opt),
    list('cost', { starting_at: iso(monthStart), ending_at: iso(end), group_by: ['model'] }, opt),
    list('usage', { starting_at: iso(monthStart), ending_at: iso(end) }, opt),
    list('usage', { starting_at: iso(monthStart), ending_at: iso(end), products: ['claude_code'], group_by: ['actor'] }, opt),
  ]);
  const days = new Map();
  for (const r of daily.rows) {
    const k = String(r.starting_at).slice(0, 10);
    const x = days.get(k) || {};
    const m = r.group?.model || 'altro';
    x[m] = (x[m] || 0) + cents(r.cost);
    days.set(k, x);
  }
  const giorni = [];
  for (let t = from30.getTime(); t < end.getTime(); t += 864e5) {
    const k = day(new Date(t));
    const per = days.get(k) || {};
    giorni.push({ day: k, per_modello: per, totale: Object.values(per).reduce((a, b) => a + b, 0) });
  }
  const u = usage.rows[0]?.usage || {};
  const data = {
    giorni,
    mese_usd: Math.round(byModel.rows.reduce((a, r) => a + cents(r.cost), 0) * 1e4) / 1e4,
    oggi_usd: giorni.length ? giorni[giorni.length - 1].totale : 0,
    per_modello: byModel.rows.map(r => ({ modello: r.group?.model || 'altro', usd: cents(r.cost), richieste: r.cost?.requests ?? null })),
    per_persona: byActor.rows.map(r => ({ nome: actorName(r.group?.actor), usd: cents(r.cost) })),
    per_prodotto: byProduct.rows.map(r => ({ prodotto: r.group?.product || 'API', usd: cents(r.cost) })),
    token: { totali: u.total_tokens ?? null, uscita: u.output_tokens ?? null, richieste: u.requests ?? null },
    claude_code: code.rows.map(r => ({ nome: actorName(r.group?.actor), token: r.usage?.total_tokens ?? 0, richieste: r.usage?.requests ?? 0 })),
    aggiornato: daily.refreshed || byModel.refreshed || null,
  };
  cache = { at: Date.now(), data, key };
  return data;
}

module.exports = { configured, summary, list, _reset: () => { cache = { at: 0, data: null, key: '' }; } };
