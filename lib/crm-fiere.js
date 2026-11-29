// Fiere nel CRM (ALM2-109, canvas CRM v19): date della fiera e dei partecipanti, l'evento di Outlook, la fiera in corso
// per una persona (quella che segna da sola i contatti nuovi) e le fiere proposte da Alma per ogni BU.
const { MODEL } = require('./crm-web');

const PRICE = { in: Number(process.env.OPENAI_PRICE_IN || 0.4), out: Number(process.env.OPENAI_PRICE_OUT || 1.6), search: Number(process.env.OPENAI_PRICE_SEARCH || 0.03) };
const USD_EUR = 0.95;
const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const day = x => (x ? (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10) : null);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// la fiera in corso per una persona: è tra i partecipanti e oggi è uno dei suoi giorni
async function currentFair(db, userId, on = todayRome()) {
  if (!userId) return null;
  const { rows: [f] } = await db.query(
    `SELECT f.id, f.name, f.date_from, f.date_to, f.place, f.stand FROM crm_fairs f
       JOIN crm_fair_people p ON p.fair_id = f.id AND p.user_id = $1
      WHERE f.deleted_at IS NULL AND $2::date BETWEEN COALESCE(p.day_from, f.date_from) AND COALESCE(p.day_to, f.date_to)
      ORDER BY f.date_from DESC, f.id DESC LIMIT 1`, [userId, on]);
  return f ? { ...f, date_from: day(f.date_from), date_to: day(f.date_to) } : null;
}

// stato della fiera rispetto a oggi
function phaseOf(f, today = todayRome()) {
  const a = day(f.date_from), b = day(f.date_to);
  if (today < a) return 'prossima';
  if (today > b) return 'passata';
  return 'in_corso';
}

// l'evento di tutto il giorno in Outlook: dal primo all'ultimo giorno, con luogo, stand e chi ci va (invitati)
function eventBody(f, people, { baseUrl = '', organizerEmail = '' } = {}) {
  const from = day(f.date_from), to = day(f.date_to);
  const link = baseUrl ? `${String(baseUrl).replace(/\/$/, '')}/app#/crm/fiere/${f.id}` : '';
  const who = people.map(p => `${esc(p.name)}${p.day_from || p.day_to ? ` (${esc(rangeText(p.day_from || from, p.day_to || to))})` : ''}`).join(', ');
  return {
    subject: `${f.name} · Almacis`,
    isAllDay: true,
    start: { dateTime: `${from}T00:00:00`, timeZone: 'Europe/Rome' },
    end: { dateTime: `${addDays(to, 1)}T00:00:00`, timeZone: 'Europe/Rome' },
    location: { displayName: f.place || '' },
    showAs: 'busy',
    isReminderOn: false,
    body: { contentType: 'html', content: [
      f.stand ? `<p><b>Stand:</b> ${esc(f.stand)}</p>` : '',
      who ? `<p><b>Ci vanno:</b> ${who}</p>` : '',
      f.website ? `<p><a href="${esc(f.website)}">Sito della fiera</a></p>` : '',
      link ? `<p>I contatti conosciuti in fiera finiscono da soli in Alma Space: <a href="${esc(link)}">apri la fiera</a></p>` : '',
    ].join('') },
    attendees: people.filter(p => p.email && p.email.toLowerCase() !== String(organizerEmail).toLowerCase())
      .map(p => ({ type: 'required', emailAddress: { address: p.email, name: p.name } })),
  };
}

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
function rangeText(a, b) {
  const [ya, ma, da] = day(a).split('-').map(Number), [yb, mb, db] = day(b).split('-').map(Number);
  if (day(a) === day(b)) return `${da} ${MONTHS[ma - 1]}`;
  if (ya === yb && ma === mb) return `${da}–${db} ${MONTHS[ma - 1]}`;
  return `${da} ${MONTHS[ma - 1]} – ${db} ${MONTHS[mb - 1]}`;
}

// ── fiere proposte da Alma ───────────────────────────────────────────────────────────────────
function suggestPrompt({ label, description, works = [] }, { from, to, known = [] }) {
  return `Cerca le fiere di settore, in Italia e le grandi fiere europee, che si tengono tra il ${from} e il ${to} e che interessano a un'impresa italiana di costruzioni e impianti per la sua linea di business «${label}»${description ? `: ${description}` : ''}${works.length ? ` (lavori: ${works.slice(0, 8).join(', ')})` : ''}.
Servono fiere dove si incontrano committenti, stazioni appaltanti, gestori di servizi, progettisti o partner per questi lavori; niente fiere per il pubblico.
Usa la ricerca web e il sito ufficiale della fiera per date e luogo.
${known.length ? `Queste le conosciamo già, non rimetterle: ${known.slice(0, 40).join(', ')}.\n` : ''}Rispondi solo con
{"fiere": [{"nome": "...", "data_inizio": "AAAA-MM-GG", "data_fine": "AAAA-MM-GG", "luogo": "quartiere fieristico e città", "sito": "url del sito della fiera", "perche": "perché interessa a questa linea, in una frase", "fonte": "url della pagina con le date"}]}
al massimo 5, dalle più utili. Metti solo fiere e date che hai visto davvero in una pagina; se le date della prossima edizione non sono ancora uscite, lascia le date vuote.
Rispondi solo con il JSON, senza altro testo.`;
}

function firstObject(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, escp = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i];
    if (inStr) { if (escp) escp = false; else if (ch === '\\') escp = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (!depth) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } } }
  }
  return null;
}
const clean = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
const url = s => (/^https?:\/\/\S+$/i.test(clean(s, 500)) ? clean(s, 500) : '');

function parseSuggestions(text, citations = [], { from, to } = {}) {
  const o = firstObject(text) || {};
  const seen = new Set();
  return (Array.isArray(o.fiere) ? o.fiere : []).map(x => {
    let a = isDate(x?.data_inizio) ? x.data_inizio : null, b = isDate(x?.data_fine) ? x.data_fine : a;
    if (a && b && b < a) b = a;
    if (a && ((from && b < from) || (to && a > to))) { a = null; b = null; } // fuori dal periodo: date non credibili
    return { name: clean(x?.nome, 160), date_from: a, date_to: a ? b : null, place: clean(x?.luogo, 200), website: url(x?.sito), why: clean(x?.perche, 400),
      source_url: url(x?.fonte) || url(x?.sito) || citations[0]?.url || '' };
  }).filter(x => x.name.length > 2 && (x.website || x.source_url) && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase())).slice(0, 5);
}

async function searchFairs({ apiKey, bu, from, to, known = [], fetchImpl = fetch }) {
  const res = await fetchImpl('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, tools: [{ type: 'web_search_preview', search_context_size: 'medium' }], input: suggestPrompt(bu, { from, to, known }) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${data?.error?.message || 'errore'}`);
  const parts = (data.output || []).flatMap(o => o.content || []);
  const text = data.output_text || parts.map(c => c.text || '').join('\n');
  const citations = parts.flatMap(c => c.annotations || []).filter(a => a.type === 'url_citation' && a.url).map(a => ({ url: a.url }));
  const searches = (data.output || []).filter(o => o.type === 'web_search_call').length || 1;
  const u = data.usage || {};
  const usd = ((u.input_tokens || 0) * PRICE.in + (u.output_tokens || 0) * PRICE.out) / 1e6 + searches * PRICE.search;
  return { fairs: parseSuggestions(text, citations, { from, to }), costEur: Math.round(usd * USD_EUR * 10000) / 10000 };
}

module.exports = { todayRome, addDays, day, currentFair, phaseOf, eventBody, rangeText, suggestPrompt, parseSuggestions, searchFairs };
