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
import { radarToTreatCard } from './crm-procedura.js';

const DAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const longDay = iso => { const d = new Date(`${iso}T12:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const day = d => (d ? fmtDate(String(d).slice(0, 10)) : '');
const n1 = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const eur = x => (x ? `${(Number(x) / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} mln €` : '');
const ago = d => (d === 0 ? 'oggi' : d === 1 ? 'ieri' : `${d} giorni fa`);
const STATE = { ok: ['In regola', 'ok'], todo: ['Da fare', 'todo'], late: ['In ritardo', 'late'] };
const statePill = s => (STATE[s] ? h('span.cd-state', { class: STATE[s][1] }, STATE[s][0]) : null);
const userOptions = () => [['', store.me.name], ...store.users.filter(u => u.active !== false && u.id !== store.me.id).map(u => [u.id, u.name])];

// barra a segmenti + legenda (colori come nel canvas: grafite, grigio, arancione, rosso)
function bar(parts) {
  const tot = parts.reduce((a, p) => a + p.n, 0) || 1;
  return [
    h('div.cd-bar', { 'aria-hidden': 'true' }, parts.filter(p => p.n).map(p => h('span', { class: p.tone, style: { flexGrow: String(p.n / tot) } }))),
    h('div.cd-legend', parts.map(p => h('span', h('i', { class: p.tone }), h('b', String(p.n)), ` ${p.label}`))),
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
function radarPanel(d, data, again) {
  const r = d.radar;
  let m;
  const done = () => { m?.close(); again(); };
  const row = g => h('div.cd-row',
    scoreRing(g.score ?? 0, { size: 'sm' }),
    h('div.cd-rt', h('b', g.title), h('small', [g.entity, eur(g.amount), g.bu_label].filter(Boolean).join(' · ')),
      h('small', { class: g.late ? 'rd' : '' }, `arrivato ${ago(g.days)}`)),
    h('div.cd-acts',
      h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: async e => { e.currentTarget.disabled = true; m.close(); await interessa({ id: g.id }, again); } } }, 'Prendo in carico'),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => discardDialog({ id: g.id, title: g.title }, data.discardReasons || DISCARD, done) } }, 'Scarto'),
      h('button.cv-lnk', { type: 'button', on: { click: () => { m.close(); openSignal(g.id, again, data); } } }, 'Apri la scheda')));
  m = panel(title('Radar ·', 'da decidere'), `${n1(r.pending, 'pre-opportunità', 'pre-opportunità')} delle tue BU (${r.bus.map(b => b.label).join(', ')}) · regola: decidere entro ${r.days} giorni`,
    r.list.length ? [group(`Oltre i ${r.days} giorni`, r.list.filter(g => g.late).map(row), true), group('Da decidere', r.list.filter(g => !g.late).map(row))]
      : emptyState('check', 'Hai deciso su tutte le pre-opportunità del radar.'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/crm/radar', on: { click: () => m.close() } }, 'Tutto il Radar →')));
}
const DISCARD = ['Fuori dai nostri lavori', 'Importo troppo piccolo', 'Importo troppo grande', 'Zona non servita', 'Notizia vecchia o già nota', 'Committente non affidabile', 'Già seguito da un\'altra BU', 'Altro'];

// ── Obiettivi: dettaglio in breve, il resto nella pagina Obiettivi ───────────────────────────────────────────
function objectivesPanel(d) {
  const o = d.objectives;
  let m;
  const KIND = { cliente: 'Cliente', progettista: 'Progettista' };
  const row = x => h('a.cd-row', { href: `#/crm/scheda/${x.subject_id}`, on: { click: () => m.close() } },
    av(x.name, x.kind === 'cliente' ? 'or' : 'bl'),
    h('div.cd-rt', h('b', x.name), h('small', [KIND[x.kind], x.days != null ? `sentito ${ago(x.days)}` : 'mai sentito', x.rhythm_days ? `ritmo ${x.rhythm_days} giorni` : ''].filter(Boolean).join(' · ')),
      x.state === 'step' ? h('small.rd', 'senza un prossimo passo') : x.next_step ? h('small', `Prossimo passo: ${x.next_step}${x.next_step_date ? ` · ${day(x.next_step_date)}` : ''}`) : null),
    h('span.cd-go', ic('chevron-right', 16)));
  m = panel(title('I tuoi', 'obiettivi'), `${o.ok} di ${o.total} sentiti nel loro ritmo · Clienti ${o.cli.ok} di ${o.cli.n} · Progettisti ${o.pro.ok} di ${o.pro.n}`,
    o.list.length ? [group('Da sentire', o.list.filter(x => x.state === 'late').map(row), true), group('Senza passo', o.list.filter(x => x.state === 'step').map(row)), group('Nel ritmo', o.list.filter(x => x.state === 'ok').map(row))]
      : emptyState('target', 'Nessun obiettivo attivo. Scegli clienti e progettisti su cui puntare.'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/crm/obiettivi', on: { click: () => m.close() } }, 'Tutti gli obiettivi →')));
}

// ── tavola C · Opportunità ───────────────────────────────────────────────────────────────────────────
function opportunitiesPanel(d) {
  const o = d.opportunities;
  let m;
  const close = () => m.close();
  const row = p => h('div.cd-row',
    h('span.cd-dot', { class: p.state }),
    h('div.cd-rt', h('b', p.name), h('small', [p.entity, eur(p.amount)].filter(Boolean).join(' · ')),
      p.next?.title ? h('small', { class: p.state === 'late' ? 'rd' : '' }, `${p.state === 'late' ? 'Passo scaduto' : 'Prossimo passo'}: ${p.next.title}${p.next.due_date ? ` · ${day(p.next.due_date)}` : ''}`)
        : h('small.rd', 'Nessun passo in agenda')),
    h('div.cd-acts', h('a.btn.btn-sm', { class: p.state === 'moving' ? '' : 'btn-primary', href: `#/crm/progetto/${p.id}`, on: { click: close } }, p.state === 'moving' ? 'Apri' : 'Dai un passo')));
  const taken = t => h('div.cd-row',
    h('span.cd-dot', { class: 'nostep' }),
    h('div.cd-rt', h('b', t.title), h('small', [t.entity, t.decided_at ? `presa in carico il ${day(t.decided_at)}` : ''].filter(Boolean).join(' · '))),
    h('div.cd-acts', h('a.btn.btn-sm.btn-primary', { href: `#/crm/lancio/s/${t.id}`, on: { click: close } }, 'Crea il progetto')));
  m = panel(title('Le tue', 'opportunità'), `${o.moving} di ${o.total} con un passo in agenda`,
    o.list.length || o.taken_no_project.length ? [
      group('Ferme', o.list.filter(p => p.state !== 'moving').map(row), true),
      group('In movimento', o.list.filter(p => p.state === 'moving').map(row)),
      group('Prese dal radar, senza progetto', o.taken_no_project.map(taken)),
    ] : emptyState('briefcase', 'Non segui ancora opportunità: nascono dal Radar con «Prendo in carico».'),
    h('div.cd-pfoot', h('a.cv-lnk', { href: '#/crm/progetti', on: { click: close } }, 'Tutti i miei progetti →')));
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

// ── la pagina ──────────────────────────────────────────────────────────────────────────────────────
export async function dashboardTab(box, data, { userId = null } = {}) {
  fill(box, loading());
  const q = userId ? `?user=${userId}` : '';
  const [d, w] = await Promise.all([get(`/api/crm/dashboard${q}`), get(`/api/crm/settimana${q}`)]);
  const self = d.user.id === store.me.id;
  const again = () => dashboardTab(box, data, { userId });
  const [todoOut, toTreat, sig] = self ? await Promise.all([
    get('/api/crm/esiti/da-registrare?mine=1', { quiet: true }).catch(() => ({ items: [] })),
    data.admin ? get('/api/crm/radar/da-trattare', { quiet: true }).catch(() => null) : null,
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
    h('select', { 'aria-label': 'Dashboard di', on: { change: e => dashboardTab(box, data, { userId: Number(e.target.value) || null }) } },
      userOptions().map(([k, l]) => h('option', { value: k, selected: String(k) === String(userId || '') }, l)))) : null;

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
    meetings.length > 3 ? h('div.cd-more', h('a.cv-lnk', { href: '#/crm/calendario' }, `Tutti e ${meetings.length} nell'Agenda →`)) : null);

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

  fill(box, h('div.cd',
    pageTop({ eyebrow: ['Alma CRM', pill(longDay(d.today), 'line')], heading: title('Dashboard', 'commerciale'), sub: h('span', sentence),
      actions: [who, h('button.btn.btn-primary', { type: 'button', on: { click: () => newSignalDialog(data, again) } }, ic('plus', 15), 'Segnala un\'opportunità')] }),
    toTreat?.scope === 'admin' ? radarToTreatCard(toTreat) : null, // la direzione vede anche tutte le BU, finché non c'è la sua dashboard (tappa 2)
    h('div.cd-grid3', radarCard, objCard, oppCard),
    h('div.cd-grid2', meetCard, addCard),
    altro.length ? h('div.cd-altro', h('b', 'Altro da fare'), altro, h('span.cd-right', 'ognuno apre la sua pagina')) : null));
}

// ── telefono (tavola E): i cinque riquadri in piccolo, ognuno apre lo stesso dettaglio ───────────────────────────
export async function dashboardCompact(box, data = {}) {
  fill(box, loading());
  const [d, w] = await Promise.all([get('/api/crm/dashboard'), get('/api/crm/settimana', { quiet: true }).catch(() => ({ missingNotes: [] }))]);
  const again = () => dashboardCompact(box, data);
  const { radar: r, objectives: o, opportunities: op, adds } = d;
  const meetings = w.missingNotes || [];
  const tile = ({ icon, label, state, n, text, onOpen, bang }) => h('button.cd-tile', { type: 'button', on: { click: onOpen } },
    h('span.cd-ib', ic(icon, 18)),
    h('span.cd-rt', h('small', label), h('b', text)),
    bang ? h('span.cd-bang', '!') : null,
    h('span.cd-tn', { class: state }, String(n)), statePill(state));
  fill(box, h('div.cd-tiles',
    r.state !== 'none' ? tile({ icon: 'radar', label: 'Radar', state: r.state, n: r.pending, text: 'pre-opportunità da decidere', onOpen: () => radarPanel(d, data, again) }) : null,
    tile({ icon: 'target', label: 'Obiettivi', state: o.state === 'none' ? 'ok' : o.state, n: o.late + o.step, text: `da sentire · ${o.ok} di ${o.total} nel ritmo`, onOpen: () => objectivesPanel(d) }),
    tile({ icon: 'briefcase', label: 'Opportunità', state: op.state === 'none' ? 'ok' : op.state, n: op.late + op.nostep, text: `ferme · ${op.moving} di ${op.total} in movimento`, onOpen: () => opportunitiesPanel(d) }),
    tile({ icon: 'calendar', label: 'Incontri', state: meetings.length ? 'todo' : 'ok', n: meetings.length, text: 'senza note', onOpen: () => (meetings[0] ? openCrmMeeting(meetings[0].id, again) : null) }),
    tile({ icon: 'user-plus', label: 'Da aggiungere al CRM', state: adds.state, n: adds.n, text: 'persone e aziende nuove', bang: adds.n > 0, onOpen: () => addsPanel(d, again) })));
}
