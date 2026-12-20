// «Dashboard commerciale» del responsabile (ALM2-159, canvas YRYX2NFkvSV8CF83HDnMmh approvato da Dante il 12/12/2026).
// Prende il posto di «La mia settimana»: una frase («sei in regola su N punti su 5»), tre domande grandi (Radar,
// Obiettivi, Opportunità) con numero, barra e «il primo da guardare», due riquadri (Incontri senza note, Da aggiungere
// al CRM) e la riga «Altro da fare». Ogni riquadro apre il dettaglio a destra (tavole B, C, D).
import { h, fill, toast, fmtDate, loading } from './ui.js';
import { get, post } from './api.js';
import { store } from './store.js';
import { openCrmMeeting } from './crm-tabs.js';
import { newSignalDialog, openSignal, discardDialog, interessa } from './crm-radar.js';
import { ic, av, pill, pageTop, title, cvModal, emptyState, scoreRing } from './crm-v2.js';
import { agendaCard } from './crm-agenda.js';
import { peoplePairs, keepPair } from './persone-cerca.js';

const DAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const longDay = iso => { const d = new Date(`${iso}T12:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const day = d => (d ? fmtDate(String(d).slice(0, 10)) : '');
const n1 = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const eur = x => (x ? `${(Number(x) / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} mln €` : '');
const ago = d => (d === 0 ? 'oggi' : d === 1 ? 'ieri' : `${d} giorni fa`);
const STATE = { ok: ['In regola', 'ok'], todo: ['Da fare', 'todo'], late: ['In ritardo', 'late'] };
const statePill = s => (STATE[s] ? h('span.cd-state', { class: STATE[s][1] }, STATE[s][0]) : null);
const userOptions = () => [['', store.me.name], ...peoplePairs({ noOperai: true, accounts: true, exclude: [store.me.id] })]; // ALM2-212

// barra a segmenti + legenda (colori come nel canvas: grafite, grigio, arancione, rosso)
// onPick (squadra, ALM2-163): ogni voce della legenda è un pulsante che apre il dettaglio già filtrato su quella voce
function bar(parts, onPick = null) {
  const tot = parts.reduce((a, p) => a + p.n, 0) || 1;
  const item = p => (onPick
    ? h('button.cd-lg', { type: 'button', on: { click: e => { e.stopPropagation(); onPick(p.f); } } }, h('i', { class: p.tone }), h('b', String(p.n)), ` ${p.label}`)
    : h('span', h('i', { class: p.tone }), h('b', String(p.n)), ` ${p.label}`));
  return [
    h('div.cd-bar', { 'aria-hidden': 'true' }, parts.filter(p => p.n).map(p => h('span', { class: p.tone, style: { flexGrow: String(p.n / tot) } }))),
    h('div.cd-legend', parts.map(item)),
  ];
}

// le tre domande grandi: tutta la card apre il dettaglio
function bigCard({ icon, label, state, q, n, nLabel, parts, extra, firstLabel, first, firstMeta, cta, onOpen, top = false }) {
  return h('button.cd-big', { type: 'button', class: [top ? 'top' : '', state].join(' '), on: { click: onOpen } },
    h('div.cd-head', h('span.cd-ib', ic(icon, 18)), h('span.cd-label', label), statePill(state)),
    h('h2.cd-q', q),
    h('div.cd-num', h('span', { class: state === 'late' ? 'late' : state === 'ok' ? 'ok' : '' }, String(n)), h('small', nLabel)),
    parts ? bar(parts) : null,
    extra ? h('div.cd-extra', extra) : null,
    h('div.cd-foot',
      h('div.cd-first', first ? [h('small', firstLabel), h('b', first), firstMeta ? h('small.rd', firstMeta) : null] : h('small', 'Niente in sospeso')),
      h('span.cd-cta', `${cta} →`)));
}

function panel(heading, sub, body, footer) {
  const m = cvModal({ title: h('div', h('h2', heading), sub ? h('div.cv-subh', sub) : null), body: h('div.cd-panel', body, footer || null), drawer: true });
  return m;
}
const group = (label, rows, red = false) => (rows.length ? [h('div.cd-gl', { class: red ? 'rd' : '' }, `${label} · ${rows.length}`), rows] : null);

// ── tavola B · Radar ─────────────────────────────────────────────────────────────────────────────────
// una riga del radar; decide = false nella squadra: la direzione apre la scheda ma non decide al posto del responsabile (ALM2-163)
function radarRow(g, { data, again, close, decide = true }) {
  const done = () => { close(); again(); };
  return h('div.cd-row',
    scoreRing(g.score ?? 0, { size: 'sm' }),
    h('div.cd-rt', h('b', g.title), h('small', [g.entity, eur(g.amount), g.bu_label].filter(Boolean).join(' · ')),
      h('small', { class: g.late ? 'rd' : '' }, `arrivato ${ago(g.days)}`)),
    h('div.cd-acts',
      decide ? h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: async e => { e.currentTarget.disabled = true; close(); await interessa({ id: g.id }, again); } } }, 'Prendo in carico') : null,
      decide ? h('button.btn.btn-sm', { type: 'button', on: { click: () => discardDialog({ id: g.id, title: g.title }, data.discardReasons || DISCARD, done) } }, 'Scarto') : null,
      h('button.cv-lnk', { type: 'button', on: { click: () => { close(); openSignal(g.id, again, data); } } }, 'Apri la scheda')));
}
const radarGroups = (r, ctx) => [group(`Oltre i ${r.days} giorni`, r.list.filter(g => g.late).map(g => radarRow(g, ctx)), true), group('Da decidere', r.list.filter(g => !g.late).map(g => radarRow(g, ctx)))];
function radarPanel(d, data, again) {
  const r = d.radar;
  let m;
  const ctx = { data, again, close: () => m?.close() };
  m = panel(title('Radar ·', 'da decidere'), `${n1(r.pending, 'pre-opportunità', 'pre-opportunità')} delle tue BU (${r.bus.map(b => b.label).join(', ')}) · regola: decidere entro ${r.days} giorni`,
    r.list.length ? radarGroups(r, ctx) : emptyState('check', 'Hai deciso su tutte le pre-opportunità del radar.'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/crm/radar', on: { click: () => m.close() } }, 'Tutto il Radar →')));
}
const DISCARD = ['Fuori dai nostri lavori', 'Importo troppo piccolo', 'Importo troppo grande', 'Zona non servita', 'Notizia vecchia o già nota', 'Committente non affidabile', 'Già seguito da un\'altra BU', 'Altro'];

// ── Obiettivi: dettaglio in breve, il resto nella pagina Obiettivi ───────────────────────────────────────────
const OBJ_KIND = { cliente: 'Cliente', progettista: 'Progettista' };
const objRow = (x, close) => h('a.cd-row', { href: `#/crm/scheda/${x.subject_id}`, on: { click: close } },
  av(x.name, x.kind === 'cliente' ? 'or' : 'bl'),
  h('div.cd-rt', h('b', x.name), h('small', [OBJ_KIND[x.kind], x.days != null ? `sentito ${ago(x.days)}` : 'mai sentito', x.rhythm_days ? `ritmo ${x.rhythm_days} giorni` : ''].filter(Boolean).join(' · ')),
    x.state === 'step' ? h('small.rd', 'senza un prossimo passo') : x.next_step ? h('small', `Prossimo passo: ${x.next_step}${x.next_step_date ? ` · ${day(x.next_step_date)}` : ''}`) : null),
  h('span.cd-go', ic('chevron-right', 16)));
const objGroups = (o, close) => [group('Da sentire', o.list.filter(x => x.state === 'late').map(x => objRow(x, close)), true),
  group('Senza passo', o.list.filter(x => x.state === 'step').map(x => objRow(x, close))), group('Nel ritmo', o.list.filter(x => x.state === 'ok').map(x => objRow(x, close)))];
function objectivesPanel(d) {
  const o = d.objectives;
  let m;
  const close = () => m.close();
  m = panel(title('I tuoi', 'obiettivi'), `${o.ok} di ${o.total} sentiti nel loro ritmo · Clienti ${o.cli.ok} di ${o.cli.n} · Progettisti ${o.pro.ok} di ${o.pro.n}`,
    o.list.length ? objGroups(o, close) : emptyState('target', 'Nessun obiettivo attivo. Scegli clienti e progettisti su cui puntare.'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/crm/obiettivi', on: { click: close } }, 'Tutti gli obiettivi →')));
}

// ── tavola C · Opportunità ───────────────────────────────────────────────────────────────────────────
const oppRow = (p, close) => h('div.cd-row',
  h('span.cd-dot', { class: p.state }),
  h('div.cd-rt', h('b', p.name), h('small', [p.entity, eur(p.amount)].filter(Boolean).join(' · ')),
    p.next?.title ? h('small', { class: p.state === 'late' ? 'rd' : '' }, `${p.state === 'late' ? 'Passo scaduto' : 'Prossimo passo'}: ${p.next.title}${p.next.due_date ? ` · ${day(p.next.due_date)}` : ''}`)
      : h('small.rd', 'Nessun passo in agenda')),
  h('div.cd-acts', h('a.btn.btn-sm', { class: p.state === 'moving' ? '' : 'btn-primary', href: `#/crm/progetto/${p.id}`, on: { click: close } }, p.state === 'moving' ? 'Apri' : 'Dai un passo')));
const takenRow = (t, close) => h('div.cd-row',
  h('span.cd-dot', { class: 'nostep' }),
  h('div.cd-rt', h('b', t.title), h('small', [t.entity, t.decided_at ? `presa in carico il ${day(t.decided_at)}` : ''].filter(Boolean).join(' · '))),
  h('div.cd-acts', h('a.btn.btn-sm.btn-primary', { href: `#/crm/lancio/s/${t.id}`, on: { click: close } }, 'Crea il progetto')));
const oppGroups = (o, close) => [
  group('Ferme', o.list.filter(p => p.state !== 'moving').map(p => oppRow(p, close)), true),
  group('In movimento', o.list.filter(p => p.state === 'moving').map(p => oppRow(p, close))),
  group('Prese dal radar, senza progetto', o.taken_no_project.map(t => takenRow(t, close))),
];
function opportunitiesPanel(d) {
  const o = d.opportunities;
  let m;
  const close = () => m.close();
  m = panel(title('Le tue', 'opportunità'), `${o.moving} di ${o.total} con un passo in agenda`,
    o.list.length || o.taken_no_project.length ? oppGroups(o, close) : emptyState('briefcase', 'Non segui ancora opportunità: nascono dal Radar con «Prendo in carico».'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/projects?tipo=opportunita', on: { click: close } }, 'Tutte in Alma Project →')));
}

// ── tavola D · Da aggiungere al CRM ───────────────────────────────────────────────────────────────────
const SOURCE = { posta: 'Dalla tua posta', incontri: 'Dagli incontri' };
function addMeta(p) {
  if (p.type === 'azienda') return [`@${p.domain}`, n1(p.people, 'persona con cui lavori', 'persone con cui lavori')].join(' · ');
  const co = p.company?.kind === 'crm' ? `di ${p.company.name}, già nel CRM` : p.company?.kind === 'nuova' ? `di ${p.company.name}, nuova` : '';
  const how = p.source === 'posta' ? n1(p.emails, 'email', 'email') : p.meeting ? `«${p.meeting}»` : n1(p.meetings || 1, 'incontro', 'incontri');
  return [p.email, co, how].filter(Boolean).join(' · ');
}
async function addOne(p, again) {
  if (p.type === 'azienda') {
    // il nome viene dal dominio: si corregge prima di crearla
    const name = h('input.input', { value: p.name || p.domain, 'aria-label': 'Nome dell\'azienda' });
    const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      if (!name.value.trim()) { name.focus(); return; }
      save.disabled = true;
      try {
        const s = await post('/api/crm/subjects/rapida', { name: name.value.trim(), website: p.domain, roles: ['lead'], origin: p.source === 'posta' ? 'Posta Outlook' : 'Incontri' });
        m.close();
        toast(s.existing ? `«${s.name}» era già nel CRM` : `«${s.name}» è nel CRM come lead`);
        again();
      } catch { save.disabled = false; }
    } } }, 'Crea come lead');
    const m = cvModal({ size: 'sm', title: h('div', h('h2', 'Nuova azienda'), h('div.cv-subh', `@${p.domain} · ${n1(p.people, 'persona con cui lavori', 'persone con cui lavori')}`)),
      body: h('div.en-form', h('label.cv-fld', h('span', 'Nome'), name), h('p.cv-hint', 'Il nome viene dall\'indirizzo email: correggilo se serve. Le persone le aggiungi poi una alla volta.')),
      actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save] });
    setTimeout(() => name.select(), 50);
    return;
  }
  const { openContactFromMail } = await import('./crm-scrivo.js');
  const out = await openContactFromMail({ email: p.email, name: p.name, received: p.received || 0, sent: p.sent || 0 });
  if (out === 'ok') again();
}
async function ignoreOne(p, again) {
  await post('/api/crm/dashboard/ignora', p.type === 'azienda' ? { domain: p.domain } : { email: p.email, name: p.name });
  toast(p.type === 'azienda' ? `Le persone di ${p.domain} non te le propongo più` : 'Non te la propongo più');
  again();
}
function addRow(p, again, { before } = {}) {
  return h('div.cd-row',
    p.type === 'azienda' ? h('span.cd-ib.sq', ic('building', 16)) : av(p.name || p.email, p.source === 'posta' ? 'or' : 'bl'),
    h('div.cd-rt', h('b', p.name || p.email), h('small', addMeta(p)), h('span.cd-src', SOURCE[p.source] || '')),
    h('div.cd-acts',
      h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: async () => { before?.(); await addOne(p, again); } } }, 'Aggiungi'),
      h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: async () => { before?.(); await ignoreOne(p, again); } } }, 'Ignora')));
}
function addsPanel(d, again) {
  let m;
  let kind = 'tutti';
  const box = h('div');
  const draw = () => {
    const list = d.adds.list.filter(p => kind === 'tutti' || (kind === 'persone' ? p.type === 'persona' : p.type === 'azienda'));
    fill(box, list.length ? list.map(p => addRow(p, again, { before: () => m.close() })) : emptyState('check', 'Niente da aggiungere.'));
  };
  const pills = h('div.cd-pills', [['tutti', 'Tutti', d.adds.n], ['persone', 'Persone', d.adds.people], ['aziende', 'Aziende', d.adds.companies]].map(([k, l, n]) =>
    h('button.cv-pill.big', { type: 'button', class: k === kind ? 'dark' : 'line', on: { click: e => { kind = k; [...pills.children].forEach(b => { b.className = `cv-pill big ${b === e.currentTarget ? 'dark' : 'line'}`; }); draw(); } } }, `${l} · ${n}`)));
  draw();
  m = panel(title('Da aggiungere', 'al CRM'), 'Persone e aziende con cui lavori che nel CRM non ci sono ancora', [pills, box],
    h('div.cd-pfoot', h('small.cv-muted', 'La tua posta la vedi solo tu: gli altri non vedono questi suggerimenti.'), h('a.cv-lnk', { href: '#/crm/contatti/scrivo', on: { click: () => m.close() } }, 'Persone con cui mi scrivo →')));
}

// ── ALM2-162 · la vista della direzione (tavole F e G, approvate da Dante il 12/12/2026) ────────────────────────────
const KIND = { radar: 'Radar', obiettivo: 'Obiettivo', opportunita: 'Opportunità', incontro: 'Incontri' };
const monthName = ym => MONTHS[Number(String(ym).slice(5, 7)) - 1];
// confronto col mese prima: freccia e segno (regola delle dashboard)
function cmp(now, prev, prevMonth) {
  if (now == null || prev == null) return h('div.cs-cmp', h('span', `nessun confronto con ${prevMonth}`));
  const d = now - prev;
  return h('div.cs-cmp', h('b', { class: d > 0 ? 'up' : d < 0 ? 'down' : '' }, d > 0 ? `▲ +${d} punti` : d < 0 ? `▼ −${-d} punti` : '= stessi punti'), h('span', ` rispetto a ${prevMonth}`));
}
const pctTxt = p => (p == null ? '—' : `${p}%`);
// la toppa «La squadra · La mia»
function viewSwitch(active, go) {
  return h('div.cs-switch', { role: 'group', 'aria-label': 'Vista' },
    [['squadra', 'La squadra'], ['mia', 'La mia']].map(([k, l]) => h('button', { type: 'button', class: k === active ? 'on' : '', 'aria-pressed': String(k === active), on: { click: () => (k === active ? null : go(k)) } }, l)));
}
// dove è più indietro, in parole: «sul Radar (9 da decidere, 4 in ritardo)»
function weakest(p) {
  const opts = [
    [p.radar.state, () => `sul Radar (${p.radar.pending} da decidere${p.radar.late ? `, ${p.radar.late} in ritardo` : ''})`],
    [p.objectives.state, () => `sugli obiettivi (${p.objectives.late + p.objectives.step} da sentire)`],
    [p.opportunities.state, () => `sulle opportunità (${n1(p.opportunities.stalled, 'ferma', 'ferme')})`],
    [p.meetings.state, () => `sugli incontri (${p.meetings.n} senza note)`],
  ];
  return (opts.find(([s]) => s === 'late') || opts.find(([s]) => s === 'todo' || s === 'step'))?.[1]() || '';
}
function teamSentence(s, short = false) {
  const ok = s.people.filter(p => p.state === 'ok').length;
  const behind = s.people.filter(p => p.state !== 'ok').slice(0, 2);
  const hour = Number(new Date().toLocaleString('it-IT', { hour: 'numeric', hour12: false, timeZone: 'Europe/Rome' }));
  const hello = hour < 13 ? 'Buongiorno' : hour < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const who = p => (short ? p.name.split(' ')[0] : p.name);
  return [short ? null : `${hello} ${(store.me.name || '').split(' ')[0]}: `,
    h('b', `${ok} ${ok === 1 ? 'responsabile' : 'responsabili'} su ${s.people.length}`), ` ${ok === 1 ? 'è' : 'sono'} in regola.`,
    ...(behind.length ? [' Più indietro: ', ...behind.flatMap((p, i) => [i ? ' e ' : '', h('b.rd', `${who(p)} ${weakest(p)}`)]), '.'] : [' Nessuno è indietro.'])].filter(x => x !== null);
}
// ALM2-163: tutta la scheda apre il dettaglio dell'azienda; le voci della legenda lo aprono già filtrato
function kpiCard({ icon, label, q, pct, detail, now, prev, prevMonth, parts, extra, top, onOpen }) {
  return h('section.cd-big.cs-kpi.cs-open', { class: top ? 'top' : '', on: { click: () => onOpen(null) } },
    h('div.cd-head', h('span.cd-ib', ic(icon, 18)), h('span.cd-label', label),
      h('button.cv-lnk.cd-right', { type: 'button', on: { click: e => { e.stopPropagation(); onOpen(null); } } }, 'Vedi →')),
    h('h2.cd-q', q),
    h('div.cd-num', h('span', pctTxt(pct)), h('small', detail)),
    cmp(now, prev, prevMonth),
    bar(parts, onOpen),
    extra ? h('div.cd-extra', extra) : null);
}

// ── ALM2-163 · il dettaglio nella squadra (tavole H, I, J, approvate da Dante il 13/12/2026) ─────────────────────────
const pillRow = (items, active, pick) => h('div.cd-pills', items.map(([k, l]) =>
  h('button.cv-pill.big', { type: 'button', class: k === active ? 'dark' : 'line', 'aria-pressed': String(k === active), on: { click: () => pick(k) } }, l)));
const meetRow = (x, close, again) => h('div.cd-row',
  h('span.cd-ib.sq', ic('calendar', 16)),
  h('div.cd-rt', h('b', x.subject || 'Incontro'), h('small', [day(x.start_at || x.end_at), x.who].filter(Boolean).join(' · '))),
  h('div.cd-acts', h('button.btn.btn-sm', { type: 'button', on: { click: () => { close(); openCrmMeeting(x.id, again); } } }, 'Apri l\'incontro')));

// tavola I · il riquadro di una persona della squadra, con le quattro voci a pillola
async function personPanel(p, tab, { data, again, openDash }) {
  let m;
  const close = () => m?.close();
  const first = p.name.split(' ')[0];
  const box = h('div', loading());
  const tabsBox = h('div');
  const foot = h('div.cd-pfoot');
  m = panel(h('span', h('span.cs-pwho', av(p.name, 'or'), `La squadra · ${p.name}`)), p.bus.join(', '), [tabsBox, box], foot);
  const q = p.id === store.me.id ? '' : `?user=${p.id}`;
  let d, w;
  try {
    [d, w] = await Promise.all([get(`/api/crm/dashboard${q}`), get(`/api/crm/settimana${q}`, { quiet: true }).catch(() => ({ missingNotes: [] }))]);
  } catch { close(); return; }
  const meetings = w.missingNotes || [];
  const ctx = { data, again, close, decide: false };
  const TABS = [
    d.radar.state !== 'none' ? ['radar', `Radar · ${d.radar.pending}`] : null,
    ['obiettivi', `Obiettivi · ${d.objectives.ok} di ${d.objectives.total}`],
    ['opportunita', `Opportunità ferme · ${d.opportunities.late + d.opportunities.nostep}`],
    ['incontri', `Incontri senza note · ${meetings.length}`],
  ].filter(Boolean);
  // «In regola»: la prima voce che non è in regola
  if (tab === 'regola') {
    const bad = { radar: d.radar.state !== 'ok' && d.radar.state !== 'none', obiettivi: ['late', 'todo'].includes(d.objectives.state), opportunita: d.opportunities.state === 'todo', incontri: meetings.length > 0 };
    tab = TABS.map(([k]) => k).find(k => bad[k]) || TABS[0][0];
  }
  if (!TABS.some(([k]) => k === tab)) tab = TABS[0][0];
  const dash = h('button.cv-lnk', { type: 'button', on: { click: () => { close(); openDash(p); } } }, `La dashboard di ${first} →`);
  const draw = k => {
    tab = k;
    fill(tabsBox, pillRow(TABS, k, draw));
    const r = d.radar, o = d.objectives, op = d.opportunities;
    const body = {
      radar: () => [h('p.cd-hint', `${n1(r.pending, 'pre-opportunità da decidere', 'pre-opportunità da decidere')} per ${r.bus.map(b => b.label).join(', ')} · regola: entro ${r.days} giorni${r.late ? ` · ${r.late} in ritardo` : ''}`),
        r.list.length ? radarGroups(r, ctx) : emptyState('check', `${first} ha deciso su tutte le pre-opportunità.`)],
      obiettivi: () => [h('p.cd-hint', `${o.ok} di ${o.total} sentiti nel loro ritmo · Clienti ${o.cli.ok} di ${o.cli.n} · Progettisti ${o.pro.ok} di ${o.pro.n}`),
        o.list.length ? objGroups(o, close) : emptyState('target', `${first} non ha obiettivi attivi.`)],
      opportunita: () => [h('p.cd-hint', `${op.moving} di ${op.total} con un passo in agenda`),
        op.list.length || op.taken_no_project.length ? oppGroups(op, close) : emptyState('briefcase', `${first} non segue opportunità.`)],
      incontri: () => [h('p.cd-hint', 'Incontri degli ultimi 30 giorni collegati al CRM, ancora senza nota.'),
        meetings.length ? meetings.map(x => meetRow(x, close, again)) : emptyState('check', 'Tutti gli incontri hanno le note.')],
    }[k]();
    fill(box, body);
    const all = { radar: ['#/crm/radar', 'Tutto il Radar →'], obiettivi: ['#/crm/obiettivi', 'Tutti gli obiettivi →'], opportunita: ['#/projects?tipo=opportunita', 'Tutte in Alma Project →'], incontri: ['#/crm/calendario', 'L\'Agenda →'] }[k];
    fill(foot, dash, h('a.cv-lnk', { href: all[0], on: { click: close } }, all[1]));
  };
  draw(tab);
}

// tavola J · una scheda in alto (o una sua voce): tutta l'azienda, per responsabile, già filtrata
const VOCE = {
  radar: { head: ['Radar ·', 'tutte le BU'], sub: 'Le pre-opportunità arrivate questo mese, per responsabile di BU',
    filters: [['pending', 'Da decidere'], ['taken', 'Prese in carico'], ['discarded', 'Scartate']], all: ['#/crm/radar', 'Tutto il Radar →'] },
  obiettivi: { head: ['Obiettivi ·', 'tutti'], sub: 'Clienti e progettisti da seguire, per chi li segue',
    filters: [['late', 'Da sentire'], ['step', 'Senza passo'], ['ok', 'In ritmo']], all: ['#/crm/obiettivi', 'Tutti gli obiettivi →'] },
  opportunita: { head: ['Opportunità ·', 'tutte'], sub: 'I progetti del CRM, per chi li segue',
    filters: [['late', 'Passo scaduto'], ['nostep', 'Senza passo'], ['moving', 'In movimento'], ['taken', 'Prese dal radar, senza progetto']], all: ['#/projects?tipo=opportunita', 'Tutte in Alma Project →'] },
};
const PER_GROUP = 25;
async function companyPanel(k, f, { data, again, openDash, team }) {
  const V = VOCE[k];
  let m;
  const close = () => m?.close();
  const pillsBox = h('div');
  const box = h('div', loading());
  m = panel(title(...V.head), V.sub, [pillsBox, box], h('div.cd-pfoot', h('span'), h('a.cv-lnk', { href: V.all[0], on: { click: close } }, V.all[1])));
  let s;
  try { s = await get(`/api/crm/dashboard/squadra/voce?k=${k}`); } catch { close(); return; }
  const count = key => s.groups.reduce((a, g) => a + g.items.filter(x => x.f === key).length, 0);
  // senza voce: la prima che non va e ha qualcosa, altrimenti la prima
  if (!f) f = V.filters.find(([key]) => count(key) && key !== 'ok' && key !== 'moving' && key !== 'taken' && key !== 'discarded')?.[0] || V.filters[0][0];
  const row = x => (k === 'radar' ? radarRow(x, { data, again, close, decide: false })
    : k === 'obiettivi' ? objRow({ ...x, state: x.f }, close)
      : x.f === 'taken' ? takenRow(x, close) : oppRow({ ...x, state: x.f }, close));
  const draw = key => {
    f = key;
    fill(pillsBox, pillRow(V.filters.map(([fk, l]) => [fk, `${l} · ${count(fk)}`]), key, draw));
    const groups = s.groups.map(g => ({ ...g, list: g.items.filter(x => x.f === key) })).filter(g => g.list.length)
      .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name, 'it'));
    fill(box, groups.length ? groups.map(g => h('section.cs-pg',
      h('div.cs-pgh', av(g.name, 'or'), h('div.cd-rt', h('b', g.name), h('small', [g.bus?.join(', '), n1(g.list.length, 'voce', 'voci')].filter(Boolean).join(' · '))),
        g.id && team.some(p => p.id === g.id) ? h('button.cv-lnk', { type: 'button', on: { click: () => { close(); openDash(team.find(p => p.id === g.id)); } } }, 'La sua dashboard →') : null),
      g.list.slice(0, PER_GROUP).map(row),
      g.list.length > PER_GROUP ? h('div.cd-more', h('a.cv-lnk', { href: V.all[0], on: { click: close } }, `e altre ${g.list.length - PER_GROUP} →`)) : null))
      : emptyState('check', 'Niente in questa voce.'));
  };
  draw(f);
}
const dots = p => h('span.cs-dots', { 'aria-hidden': 'true' }, Array.from({ length: p.of }, (_, i) => h('i', { class: i < p.points ? p.state : '' })));
const tone = s => (s === 'late' ? 'rd' : s === 'todo' || s === 'step' ? 'or' : '');

function openCase(c, again) {
  if (c.kind === 'radar') return openSignal(c.signal_id, again, {});
  if (c.kind === 'incontro') return openCrmMeeting(c.meeting_id, again);
  location.hash = c.kind === 'obiettivo' ? `#/crm/scheda/${c.subject_id}` : `#/crm/progetto/${c.project_id}`;
}

async function squadraTab(box, data) {
  fill(box, loading());
  const s = await get('/api/crm/dashboard/squadra');
  const again = () => squadraTab(box, data);
  const open = p => dashboardTab(box, data, { userId: p.id === store.me.id ? null : p.id, view: 'mia' });
  const c = s.company;
  const pm = monthName(c.prev);
  // ALM2-163: clic sui numeri → il dettaglio a destra; clic sul resto della riga → la sua dashboard
  const ctx = { data, again, openDash: open, team: s.people };
  const openVoce = k => f => companyPanel(k, f, ctx);
  const kpis = h('div.cd-grid3',
    kpiCard({ icon: 'radar', label: 'Radar · tutte le BU', q: 'Le pre-opportunità vengono decise?', top: true,
      pct: c.radar.pct, detail: `decise (${c.radar.taken + c.radar.discarded} di ${c.radar.arrived} arrivate a ${monthName(c.month)})`, now: c.radar.pct, prev: c.radar.prev_pct, prevMonth: pm,
      parts: [{ n: c.radar.taken, label: 'prese in carico', tone: 'ink', f: 'taken' }, { n: c.radar.discarded, label: 'scartate', tone: 'grey', f: 'discarded' }, { n: c.radar.pending, label: 'da decidere', tone: 'or', f: 'pending' }], onOpen: openVoce('radar'),
      extra: c.radar.late ? `Oltre i ${c.radar.days} giorni: ${c.radar.late}, ${c.radar.late_bus.join(', ')}` : `Nessuna oltre i ${c.radar.days} giorni` }),
    kpiCard({ icon: 'target', label: 'Obiettivi · tutti', q: 'Clienti e progettisti sono seguiti?',
      pct: c.objectives.pct, detail: `nel loro ritmo (${c.objectives.ok} di ${c.objectives.total})`, now: c.objectives.pct, prev: c.objectives.prev_pct, prevMonth: pm,
      parts: [{ n: c.objectives.ok, label: 'in ritmo', tone: 'ink', f: 'ok' }, { n: c.objectives.late, label: 'da sentire', tone: 'or', f: 'late' }, { n: c.objectives.step, label: 'senza passo', tone: 'rd', f: 'step' }], onOpen: openVoce('obiettivi'),
      extra: `Clienti ${c.objectives.cli.ok} di ${c.objectives.cli.n} · Progettisti ${c.objectives.pro.ok} di ${c.objectives.pro.n}` }),
    kpiCard({ icon: 'briefcase', label: 'Opportunità · tutte', q: 'Le opportunità vanno avanti?',
      pct: c.opportunities.pct, detail: `in movimento (${c.opportunities.moving} di ${c.opportunities.total})`, now: c.opportunities.pct, prev: c.opportunities.prev_pct, prevMonth: pm,
      parts: [{ n: c.opportunities.moving, label: 'in movimento', tone: 'ink', f: 'moving' }, { n: c.opportunities.late, label: 'passo scaduto', tone: 'rd', f: 'late' }, { n: c.opportunities.nostep, label: 'senza passo', tone: 'or', f: 'nostep' }], onOpen: openVoce('opportunita'),
      extra: c.opportunities.taken_no_project ? `In più: ${n1(c.opportunities.taken_no_project, 'presa dal radar e ancora senza progetto', 'prese dal radar e ancora senza progetto')}` : null }));

  // ogni numero è un pulsante: apre il riquadro della persona su quella voce (tavola I)
  const pick = (p, tab, label) => ({ type: 'button', 'aria-label': `${label} di ${p.name}: il dettaglio`, on: { click: e => { e.stopPropagation(); personPanel(p, tab, ctx); } } });
  const cell = (p, tab, label, n, sub, t) => h('td', h('button.cs-cell', pick(p, tab, label), h('b', { class: t }, String(n)), sub ? h('small', { class: t === 'rd' ? 'rd' : '' }, sub) : null));
  const rows = s.people.map(p => h('tr', { class: p.state === 'late' ? 'late' : '', tabindex: '0', on: { click: () => open(p), keydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) open(p); } } },
    h('td', h('div.cs-who', av(p.name, 'or'), h('div', h('b', p.name), h('small', p.bus.join(', '))))),
    p.radar.state === 'none' ? h('td', '—') : cell(p, 'radar', 'Radar', p.radar.pending, p.radar.pending ? (p.radar.late ? `${p.radar.late} in ritardo` : 'nei tempi') : null, tone(p.radar.state)),
    p.objectives.total ? cell(p, 'obiettivi', 'Obiettivi', `${p.objectives.ok} di ${p.objectives.total}`, p.objectives.late + p.objectives.step ? `${p.objectives.late + p.objectives.step} da sentire` : null, tone(p.objectives.state)) : cell(p, 'obiettivi', 'Obiettivi', '—', 'nessun obiettivo', ''),
    p.opportunities.total ? cell(p, 'opportunita', 'Opportunità ferme', p.opportunities.stalled, `di ${p.opportunities.total}`, tone(p.opportunities.state)) : cell(p, 'opportunita', 'Opportunità ferme', '—', 'nessuna', ''),
    cell(p, 'incontri', 'Incontri senza note', p.meetings.n, null, p.meetings.n ? 'or' : ''),
    h('td', h('button.cs-cell.cs-ok', pick(p, 'regola', 'In regola'), dots(p), h('span.cd-state', { class: p.state }, `${p.points} su ${p.of}`))),
    h('td.cs-go', h('span.cv-lnk', 'Apri →'))));
  const team = h('section.cd-card.cs-team',
    h('div.cd-ch', h('span.cd-ib', ic('users', 18)), h('h2', 'La squadra'), h('span.cd-right.cs-note', 'prima chi è più indietro · clic su un numero: il dettaglio · clic sul nome: la sua dashboard')),
    s.people.length ? h('div.cs-scroll', h('table.cs-table',
      h('thead', h('tr', ['Responsabile', 'Radar da decidere', 'Obiettivi nel ritmo', 'Opportunità ferme', 'Incontri senza note', 'In regola', ''].map(t => h('th', t)))),
      h('tbody', rows)))
      : emptyState('users', 'Nessun responsabile di BU: si sceglie in Impostazioni › Profili BU.'));

  const first = h('section.cd-card.cs-first',
    h('div.cd-ch', h('span.cd-ib', ic('flag', 18)), h('h2', title('Da guardare', 'per primi')), h('span.cd-right.cs-note', 'i casi più vecchi di tutta l\'azienda')),
    s.first.length ? s.first.map(x => h('div.cs-case',
      h('span.cs-kind', KIND[x.kind]),
      h('div.cd-rt', h('b', x.title), h('small', { class: x.late ? 'rd' : '' }, x.meta)),
      h('span.cs-by', av(x.who, 'or'), x.who),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => openCase(x, again) } }, 'Apri')))
      : emptyState('check', 'Niente di fermo: tutto va avanti.'));

  fill(box, h('div.cd',
    pageTop({ eyebrow: ['Alma CRM', pill(longDay(s.today), 'line')], heading: title('Dashboard', 'commerciale'), sub: h('span', teamSentence(s)),
      actions: [viewSwitch('squadra', () => dashboardTab(box, data, { view: 'mia' })), h('button.btn.btn-primary', { type: 'button', on: { click: () => newSignalDialog(data, again) } }, ic('plus', 15), 'Segnala un\'opportunità')] }),
    kpis, team, first));
}

// telefono (tavola G): frase, toppa, tre numeri e la squadra in elenco
async function squadraCompact(box, data) {
  fill(box, loading());
  const s = await get('/api/crm/dashboard/squadra');
  const c = s.company;
  const pm = monthName(c.prev);
  const kpi = (label, pct, text, prev) => h('div.cs-tk', h('div.cd-rt', h('small', label), h('b', text)),
    h('div.cs-tn', h('span', pctTxt(pct)), cmp(pct, prev, pm)));
  fill(box, h('div.cd-tiles',
    h('p.cs-sent', teamSentence(s, true)),
    viewSwitch('squadra', () => dashboardCompact(box, data, { view: 'mia' })),
    kpi('Radar · decise', c.radar.pct, `${c.radar.taken + c.radar.discarded} di ${c.radar.arrived} arrivate a ${monthName(c.month)}`, c.radar.prev_pct),
    kpi('Obiettivi · nel ritmo', c.objectives.pct, `${c.objectives.ok} di ${c.objectives.total}, clienti e progettisti`, c.objectives.prev_pct),
    kpi('Opportunità · in movimento', c.opportunities.pct, `${c.opportunities.moving} di ${c.opportunities.total}`, c.opportunities.prev_pct),
    h('section.cs-tlist', h('div.cs-tl-h', 'La squadra · tocca per la sua dashboard'),
      s.people.map(p => h('button.cs-tp', { type: 'button', on: { click: () => dashboardCompact(box, data, { userId: p.id === store.me.id ? null : p.id, view: 'mia' }) } },
        av(p.name, 'or'),
        h('div.cd-rt', h('b', p.name, h('span', ` · ${p.bus.join(', ')}`)),
          h('small', 'Radar ', h('b', { class: tone(p.radar.state) }, String(p.radar.pending)), '  Obiettivi ', h('b', { class: tone(p.objectives.state) }, p.objectives.total ? `${p.objectives.ok} di ${p.objectives.total}` : '—'),
            '  Ferme ', h('b', { class: tone(p.opportunities.state) }, String(p.opportunities.stalled)))),
        h('span.cd-state', { class: p.state }, `${p.points} su ${p.of}`))))));
}

// ── la pagina ──────────────────────────────────────────────────────────────────────────────────────
export async function dashboardTab(box, data, { userId = null, view = null } = {}) {
  // la direzione parte da «La squadra» (ALM2-162); «La mia» e la dashboard di un altro hanno view 'mia'
  if (data.admin && !userId && view !== 'mia') return squadraTab(box, data);
  fill(box, loading());
  const q = userId ? `?user=${userId}` : '';
  const [d, w] = await Promise.all([get(`/api/crm/dashboard${q}`), get(`/api/crm/settimana${q}`)]);
  const self = d.user.id === store.me.id;
  const again = () => dashboardTab(box, data, { userId, view: 'mia' });
  const [todoOut, toTreat, sig] = self ? await Promise.all([
    get('/api/crm/esiti/da-registrare?mine=1', { quiet: true }).catch(() => ({ items: [] })),
    null, // la direzione vede le BU in «La squadra» (ALM2-162)
    d.radar.pending ? get('/api/crm/radar/signals', { quiet: true }).catch(() => null) : null,
  ]) : [{ items: [] }, null, null];
  if (sig?.discardReasons) data = { ...data, discardReasons: sig.discardReasons };
  const { radar: r, objectives: o, opportunities: op, adds } = d;
  const meetings = w.missingNotes || [];
  const meetState = meetings.length ? 'todo' : 'ok';

  // la frase: in regola su N punti su 5, poi cosa manca
  const points = [r.state, o.state, op.state, meetState, adds.state].filter(s => STATE[s]);
  const okN = points.filter(s => s === 'ok').length;
  const miss = [r.pending ? h('b.rd', n1(r.pending, 'segnale del radar', 'segnali del radar')) : null,
    o.late + o.step ? h('b', n1(o.late + o.step, 'obiettivo da sentire', 'obiettivi da sentire')) : null,
    op.late + op.nostep ? h('b', n1(op.late + op.nostep, 'opportunità ferma', 'opportunità ferme')) : null].filter(Boolean);
  const hour = Number(new Date().toLocaleString('it-IT', { hour: 'numeric', hour12: false, timeZone: 'Europe/Rome' }));
  const hello = hour < 13 ? 'Buongiorno' : hour < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const firstName = (d.user.name || '').split(' ')[0];
  const sentence = [self ? `${hello} ${firstName}: sei in regola su ` : `${d.user.name} è in regola su `, h('b', `${okN} ${okN === 1 ? 'punto' : 'punti'} su ${points.length}`), '.',
    ...(miss.length ? [self ? ' Ti mancano ' : ' Mancano ', ...miss.flatMap((b, i) => (i ? [i === miss.length - 1 ? ' e ' : ', ', b] : [b])), '.'] : [])];

  const who = data.admin ? h('label.btn.cd-who', av(d.user.name, 'or'), h('span.cv-sr', 'Dashboard di'),
    h('select', { 'aria-label': 'Dashboard di', on: { change: e => dashboardTab(box, data, { userId: Number(e.target.value) || null, view: 'mia' }) } },
      keepPair(userId || '', userOptions()).map(([k, l]) => h('option', { value: k, selected: String(k) === String(userId || '') }, l)))) : null;

  const radarCard = r.state === 'none'
    ? h('div.cd-big.none', h('div.cd-head', h('span.cd-ib', ic('radar', 18)), h('span.cd-label', 'Radar')), h('h2.cd-q', 'Le pre-opportunità del radar arrivano ai responsabili di BU.'), h('div.cd-extra', 'Non sei responsabile di una BU: questo riquadro resta vuoto.'))
    : bigCard({ icon: 'radar', label: 'Radar', state: r.state, top: true, q: 'Hai deciso su tutte le pre-opportunità?',
      n: r.pending, nLabel: 'da decidere',
      parts: [{ n: r.taken, label: 'prese in carico', tone: 'ink' }, { n: r.discarded, label: 'scartate', tone: 'grey' }, { n: r.pending, label: 'da decidere', tone: 'or' }],
      extra: `${r.arrived} arrivate a ${MONTHS[Number(d.today.slice(5, 7)) - 1]} per ${r.bus.map(b => b.label).join(', ')} · regola: decidere entro ${r.days} giorni`,
      firstLabel: 'Il più vecchio', first: r.first?.title, firstMeta: r.first ? `arrivato ${ago(r.first.days)}` : '', cta: 'Decidi', onOpen: () => radarPanel(d, data, again) });
  const objCard = bigCard({ icon: 'target', label: 'Obiettivi', state: o.state === 'none' ? 'ok' : o.state, q: 'Stai seguendo clienti e progettisti?',
    n: `${o.ok} di ${o.total}`, nLabel: 'sentiti nel loro ritmo',
    parts: [{ n: o.ok, label: 'in ritmo', tone: 'ink' }, { n: o.late, label: 'da sentire', tone: 'or' }, { n: o.step, label: 'senza passo', tone: 'rd' }],
    extra: `Clienti ${o.cli.ok} di ${o.cli.n} · Progettisti ${o.pro.ok} di ${o.pro.n}`,
    firstLabel: o.first?.state === 'step' ? 'Senza passo' : 'Da sentire per primo', first: o.first?.name,
    firstMeta: o.first ? (o.first.days != null ? `sentito ${ago(o.first.days)}` : 'mai sentito') : '', cta: 'Vedi', onOpen: () => objectivesPanel(d) });
  const oppCard = bigCard({ icon: 'briefcase', label: 'Opportunità', state: op.state === 'none' ? 'ok' : op.state, q: 'Stai seguendo le opportunità che hai scelto?',
    n: `${op.moving} di ${op.total}`, nLabel: 'con un passo in agenda',
    parts: [{ n: op.moving, label: 'in movimento', tone: 'ink' }, { n: op.late, label: 'passo scaduto', tone: 'rd' }, { n: op.nostep, label: 'senza passo', tone: 'or' }],
    extra: op.taken_no_project.length ? `In più: ${n1(op.taken_no_project.length, 'presa dal radar e ancora senza progetto', 'prese dal radar e ancora senza progetto')}` : null,
    firstLabel: 'Ferma da più tempo', first: op.first?.name, firstMeta: op.first ? (op.first.state === 'late' ? `passo scaduto il ${day(op.first.next?.due_date)}` : 'nessun passo in agenda') : '',
    cta: 'Vedi', onOpen: () => opportunitiesPanel(d) });

  const meetCard = h('section.cd-card',
    h('div.cd-ch', h('span.cd-ib', ic('calendar', 18)), h('h2', title('Incontri', 'senza note')), meetings.length ? h('span.cd-state.todo', `${meetings.length} da scrivere`) : statePill('ok')),
    h('p.cd-hint', 'Due righe bastano: com\'è andata e il passo dopo.'),
    meetings.length ? meetings.slice(0, 3).map(m => h('div.cd-line',
      h('div.cd-rt', h('b', m.subject || 'Incontro'), h('small', [day(m.start_at), m.who].filter(Boolean).join(' · '))),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => openCrmMeeting(m.id, again) } }, 'Scrivi la nota')))
      : emptyState('check', 'Tutti gli incontri hanno le note.'),
    meetings.length > 3 ? h('div.cd-more', h('a.cv-lnk', { href: '#/crm/calendario' }, `Tutti e ${meetings.length} nel calendario →`)) : null);

  const addCard = h('section.cd-card',
    h('div.cd-ch', h('span.cd-ib', ic('user-plus', 18)), h('h2', title('Da aggiungere', 'al CRM')),
      adds.n ? h('span.cd-bang', { role: 'img', 'aria-label': 'Ci sono suggerimenti' }, '!') : null,
      adds.n ? h('button.cv-lnk.cd-right', { type: 'button', on: { click: () => addsPanel(d, again) } }, `Tutti e ${adds.n} →`) : null),
    h('p.cd-hint', adds.state === 'private' ? 'I suggerimenti vengono dalla posta di ognuno: li vede solo chi la riceve.' : 'Persone e aziende con cui lavori che nel CRM non ci sono ancora.'),
    adds.list.length ? adds.list.slice(0, 3).map(p => addRow(p, again)) : adds.state === 'private' ? null : emptyState('check', 'Niente da aggiungere: chi ti scrive è già nel CRM.'));

  const altro = [
    todoOut.items.length ? h('a', { href: '#/crm/esiti' }, n1(todoOut.items.length, 'esito da registrare', 'esiti da registrare')) : null,
    w.designers?.length ? h('a', { href: `#/crm/scheda/${w.designers[0].capo.subject_id}` }, n1(w.designers.length, 'progettista nuovo da conoscere', 'progettisti nuovi da conoscere')) : null,
    w.leadsWithoutStep?.total ? h('a', { href: '#/crm/lead/riordina' }, n1(w.leadsWithoutStep.total, 'lead senza prossimo passo', 'lead senza prossimo passo')) : null,
    w.business?.length ? h('a', { href: `#/crm/business/${w.business[0].initiative_id}` }, n1(w.business.length, 'compito di Nuovi business', 'compiti di Nuovi business')) : null,
    w.objectives?.pending?.length && data.admin ? h('a', { href: '#/crm/obiettivi' }, n1(w.objectives.pending.length, 'obiettivo da approvare', 'obiettivi da approvare')) : null,
  ].filter(Boolean);

  const agendaBox = self ? h('div.cda-wrap') : null;
  if (agendaBox) agendaCard(agendaBox, { again, data });
  fill(box, h('div.cd',
    pageTop({ eyebrow: ['Alma CRM', pill(longDay(d.today), 'line')], heading: title('Dashboard', 'commerciale'), sub: h('span', sentence),
      actions: [data.admin ? viewSwitch(self ? 'mia' : null, () => dashboardTab(box, data)) : null, who, h('button.btn.btn-primary', { type: 'button', on: { click: () => newSignalDialog(data, again) } }, ic('plus', 15), 'Segnala un\'opportunità')] }),
    h('div.cd-grid3', radarCard, objCard, oppCard),
    h('div.cd-grid2', meetCard, addCard),
    agendaBox, // ALM2-164: «Dalla tua agenda», solo nella propria dashboard
    altro.length ? h('div.cd-altro', h('b', 'Altro da fare'), altro, h('span.cd-right', 'ognuno apre la sua pagina')) : null));
}

// ── telefono (tavola E): i cinque riquadri in piccolo, ognuno apre lo stesso dettaglio ───────────────────────────
export async function dashboardCompact(box, data = {}, { userId = null, view = null } = {}) {
  fill(box, loading());
  const q = userId ? `?user=${userId}` : '';
  const [d, w] = await Promise.all([get(`/api/crm/dashboard${q}`), get(`/api/crm/settimana${q}`, { quiet: true }).catch(() => ({ missingNotes: [] }))]);
  data = { ...data, admin: d.admin };
  if (d.admin && !userId && view !== 'mia') return squadraCompact(box, data);
  const again = () => dashboardCompact(box, data, { userId, view: 'mia' });
  const { radar: r, objectives: o, opportunities: op, adds } = d;
  const meetings = w.missingNotes || [];
  const tile = ({ icon, label, state, n, text, onOpen, bang }) => h('button.cd-tile', { type: 'button', on: { click: onOpen } },
    h('span.cd-ib', ic(icon, 18)),
    h('span.cd-rt', h('small', label), h('b', text)),
    bang ? h('span.cd-bang', '!') : null,
    h('span.cd-tn', { class: state }, String(n)), statePill(state));
  fill(box, h('div.cd-tiles',
    d.admin ? viewSwitch(userId ? null : 'mia', () => dashboardCompact(box, data)) : null,
    userId ? h('p.cs-sent', 'Dashboard di ', h('b', d.user.name)) : null,
    r.state !== 'none' ? tile({ icon: 'radar', label: 'Radar', state: r.state, n: r.pending, text: 'pre-opportunità da decidere', onOpen: () => radarPanel(d, data, again) }) : null,
    tile({ icon: 'target', label: 'Obiettivi', state: o.state === 'none' ? 'ok' : o.state, n: o.late + o.step, text: `da sentire · ${o.ok} di ${o.total} nel ritmo`, onOpen: () => objectivesPanel(d) }),
    tile({ icon: 'briefcase', label: 'Opportunità', state: op.state === 'none' ? 'ok' : op.state, n: op.late + op.nostep, text: `ferme · ${op.moving} di ${op.total} in movimento`, onOpen: () => opportunitiesPanel(d) }),
    tile({ icon: 'calendar', label: 'Incontri', state: meetings.length ? 'todo' : 'ok', n: meetings.length, text: 'senza note', onOpen: () => (meetings[0] ? openCrmMeeting(meetings[0].id, again) : null) }),
    adds.state === 'private' ? null : tile({ icon: 'user-plus', label: 'Da aggiungere al CRM', state: adds.state, n: adds.n, text: 'persone e aziende nuove', bang: adds.n > 0, onOpen: () => addsPanel(d, again) })));
}
