// Obiettivi del responsabile (ALM2-148, canvas «ALM2-148/149», tavole A–D approvate da Dante il 09/12/2026):
// clienti (anche lead) e progettisti su cui ognuno punta, con il ritmo di contatto e gli sforzi presi dal CRM.
// A · pagina «Obiettivi» · B · riquadro nella scheda dell'azienda · C · «Segna come obiettivo» e approvazione · D · riunione.
import { h, fill, toast, fmtDate, loading, debounce } from './ui.js';
import { get, post, patch } from './api.js';
import { store } from './store.js';
import { ic, pill, title, pageTop, card, emptyState, cvModal, choiceChips, link, listRow } from './crm-v2.js';

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const LEVEL = { '': 0, debole: 1, media: 2, forte: 3 };
const LEVEL_TEXT = { '': 'nessuno', debole: 'debole', media: 'medio', forte: 'forte' };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const monthLong = m => MONTHS_LONG[Number(String(m).slice(5, 7)) - 1] || '';
const ago = d => (d == null ? 'mai' : d === 0 ? 'oggi' : d === 1 ? 'ieri' : `${d} giorni fa`);
const short = d => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}` : '');
const roleText = o => (o.kind === 'progettista' ? 'Progettista' : (o.roles || []).includes('cliente') ? 'Cliente' : (o.roles || []).includes('lead') ? 'Lead' : 'Azienda');
const STATE = { ok: ['In ritmo', 'gr'], late: ['Da sentire', 'rd'], step: ['Manca il passo', 'am'], proposto: ['Proposto', 'line'] };

let pageState = { scope: 'mine' };

// ALM2-186: sezioni raccolte, ricordate sul dispositivo
const OB_KEY = 'ob.sezioni.chiuse';
const obClosed = () => { try { return new Set(JSON.parse(localStorage.getItem(OB_KEY) || '[]')); } catch { return new Set(); } };
const obSaveClosed = set => { try { localStorage.setItem(OB_KEY, JSON.stringify([...set])); } catch { /* niente */ } };
const EUR = n => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: n >= 1e6 ? 1 : 0, notation: n >= 1e6 ? 'compact' : 'standard' }).format(n);
const NB_PHASE = { esplorazione: 'Esplorazione', analisi: 'Analisi', piano: 'Piano', ingresso: 'Ingresso', consolidamento: 'Consolidamento' };
const NB_LIGHT = { g: ['Verde', 'gr'], y: ['Giallo', 'am'], r: ['Rosso', 'rd'], n: ['Spento', 'line'] };
function businessRows(list) {
  if (!list.length) return h('div.cv-rdt-empty', emptyState('sprout', 'Nessuna iniziativa aperta.'));
  return h('div.cv-tblwrap', h('table.cv-tbl.ob-tbl',
    h('thead', h('tr', h('th', 'Iniziativa'), h('th', 'Fase'), h('th', 'Clienti contattati'), h('th', 'Prossima decisione'), h('th', 'Stato'))),
    h('tbody', list.map(i => {
      const g = i.gate;
      const [lt, tone] = NB_LIGHT[i.light?.color] || NB_LIGHT.n;
      return h('tr.cv-click', { on: { click: () => { location.hash = `#/crm/business/${i.id}`; } } },
        h('td', h('b', i.name), h('div.cv-muted', [i.owner_name, i.lastActivity ? `ultima attività ${fmtDate(String(i.lastActivity).slice(0, 10))}` : null].filter(Boolean).join(' · '))),
        h('td', NB_PHASE[i.phase] || i.phase),
        h('td', `${i.funnel?.contattati ?? 0} / ${i.funnel?.individuati ?? 0}`),
        h('td', g ? [h('div', `Gate G${g.n} «${g.question}»`), h('div.cv-muted', { class: g.late ? 'ob-rd' : '' }, g.due_date ? `${g.late ? 'scaduto il' : 'entro il'} ${fmtDate(String(g.due_date).slice(0, 10))}` : 'da fissare')] : h('span.cv-muted', 'nessuna')),
        h('td', pill(lt, tone)));
    }))));
}
function radarRows(list, again) {
  if (!list.length) return h('div.cv-rdt-empty', emptyState('radar', 'Nessuna opportunità scelta dal Radar. Quando su un segnale dici «Interessa», compare qui.'));
  return h('div.cv-tblwrap', h('table.cv-tbl.ob-tbl',
    h('thead', h('tr', h('th', 'Opportunità'), h('th', 'Fase verso la gara'), h('th', 'Valore'), h('th', 'Prossimo passo'), h('th', 'Stato'))),
    h('tbody', list.map(g => {
      const st = g.next_step;
      const when = g.deadline ? `gara entro il ${fmtDate(g.deadline)}` : g.expected_on ? `bando atteso il ${fmtDate(g.expected_on)}` : null;
      return h('tr.cv-click', { on: { click: async () => { const { openSignal } = await import('./crm-radar.js'); openSignal(g.id, again, null, list); } } },
        h('td', h('b', g.title), h('div.cv-muted', [g.who, g.bu_label].filter(Boolean).join(' · '))),
        h('td', g.phase, when ? h('div.cv-small.cv-muted', when) : null),
        h('td', g.amount ? EUR(g.amount) : h('span.cv-muted', 'non indicato')),
        h('td', st ? [h('div', st.title), h('div.cv-muted', { class: st.late ? 'ob-rd' : '' }, st.due_date ? `${st.late ? 'scaduto il' : 'entro il'} ${fmtDate(st.due_date)}` : 'senza data')] : h('span.cv-muted', 'nessun passo nel piano')),
        h('td', st?.late ? pill('Da fare', 'rd') : st ? pill('Nel piano', 'gr') : pill('Senza piano', 'line')));
    }))));
}

// tre tacche arancioni per il rapporto (nessuno, debole, medio, forte)
function relBars(level) {
  const n = LEVEL[level || ''];
  return h('span.ob-bars', { role: 'img', 'aria-label': `Rapporto ${LEVEL_TEXT[level || '']}` }, [1, 2, 3].map(i => h('i', { class: i <= n ? 'on' : '' })));
}
function effortText(e) {
  const bits = [e.incontri ? plural(e.incontri, 'incontro', 'incontri') : null, e.email ? plural(e.email, 'email', 'email') : null,
    e.note ? plural(e.note, 'nota', 'note') : null, e.passi ? plural(e.passi, 'passo', 'passi') : null].filter(Boolean);
  return bits.length ? bits.join(' · ') : null;
}
function trend(o) {
  if (o.rel_up) return h('span.ob-up', `▲ da ${LEVEL_TEXT[o.level_prev || '']}`);
  if (o.rel_down) return h('span.ob-down', `▼ da ${LEVEL_TEXT[o.level_prev || '']}`);
  return null; // uguale al mese prima: basta la riga sopra
}

// ── A · I miei obiettivi ────────────────────────────────────────────────────────────────────────
export async function obiettiviPage(container) {
  fill(container, h('div.cv', loading()));
  let r;
  try { r = await get(`/api/crm/obiettivi?scope=${encodeURIComponent(pageState.scope)}`); } catch (e) {
    if (pageState.scope !== 'mine') { pageState.scope = 'mine'; return obiettiviPage(container); }
    throw e;
  }
  const nb = await get('/api/crm/business').catch(() => null); // ALM2-186: Nuovi business nella stessa pagina
  const again = () => obiettiviPage(container);
  const prevName = monthLong(r.prev);
  const mine = r.scope === 'mine';
  const k = r.kpis;
  const cmp = (n, prev, good) => {
    if (prev == null) return h('div.cv-rm-cmp', '');
    const d = n - prev;
    if (!d) return h('div.cv-rm-cmp', `= come ${prevName}`);
    const better = good === 'up' ? d > 0 : d < 0;
    return h('div.cv-rm-cmp', { class: better ? 'down' : 'up' }, `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} rispetto a ${prevName}`);
  };
  const kpi = (label, n, extra, rd) => h('div.cv-rm-kpi', h('div.cv-rm-kl', label), h('div.cv-rm-kn', { class: rd && n ? 'rd' : '' }, String(n)), extra);
  const all = r.blocks.flatMap(b => b.rows);
  const late = all.filter(o => o.state === 'late').length;
  const noStep = all.filter(o => o.state === 'step').length;
  const sentence = all.length
    ? [mine ? 'Segui ' : 'Si seguono ', h('b', plural(r.blocks[0].rows.length, 'cliente', 'clienti')), ' e ', h('b', plural(r.blocks[1].rows.length, 'progettista', 'progettisti')), ' su cui la BU punta: ',
      plural(k.in_ritmo.n, 'sentito', 'sentiti') + ' nel loro ritmo', late ? [', ', h('b.ob-rd', `${late} da sentire`)] : null, noStep ? `, ${noStep} senza prossimo passo` : null, '.']
    : 'Nessun obiettivo ancora: scegli i clienti e i progettisti su cui puntare.';

  const scopes = [['mine', 'Miei'], ...r.me.bus.map(b => [b.key, `BU ${b.label}`]), ...(r.me.admin ? [['all', 'Tutte le BU']] : [])];
  const row = o => {
    const [st, tone] = STATE[o.state];
    const eff = effortText(o.effort);
    return h('tr.cv-click', { on: { click: () => { location.hash = `#/crm/scheda/${o.subject_id}`; } } },
      h('td', h('b', o.short_name || o.subject_name), h('div.cv-muted', [roleText(o), `ogni ${o.rhythm_days} giorni`, mine ? null : o.owner_name].filter(Boolean).join(' · '))),
      h('td', h('div.cv-row', { style: { gap: '8px' } }, relBars(o.level), h('span', LEVEL_TEXT[o.level || ''])), h('div.cv-small', trend(o))),
      h('td', { class: o.late ? 'ob-rd' : '' }, ago(o.days)),
      h('td', eff || h('span.ob-rd', 'nessuno')),
      h('td', o.next_step ? [h('div', o.next_step), h('div.cv-muted', { class: o.next_overdue ? 'ob-rd' : '' }, o.next_step_date ? `${o.next_overdue ? 'scaduto il' : 'entro il'} ${fmtDate(o.next_step_date)}` : 'senza data')]
        : h('span.cv-muted', 'nessun passo con data')),
      h('td', pill(st, tone)));
  };
  // ALM2-186 (canvas approvato da Dante il 14/12/2026): una pagina sola con le quattro aree, una sotto l'altra e richiudibili
  const table = b => b.rows.length ? h('div.cv-tblwrap', h('table.cv-tbl.ob-tbl',
    h('thead', h('tr', h('th', b.kind === 'cliente' ? 'Cliente o lead' : 'Progettista'), h('th', 'Rapporto'), h('th', 'Ultimo contatto'), h('th', `Sforzi a ${monthLong(r.month)}`), h('th', 'Prossimo passo'), h('th', 'Stato'))),
    h('tbody', b.rows.map(row))))
    : h('div.cv-rdt-empty', emptyState(b.kind === 'cliente' ? 'building' : 'ruler', b.kind === 'cliente' ? 'Nessun cliente obiettivo. Aggiungilo da qui o dalla scheda dell\'azienda.' : 'Nessun progettista obiettivo. Aggiungilo da qui o dalla scheda dello studio.'));
  const [cli, pro] = [r.blocks.find(b => b.kind === 'cliente') || { kind: 'cliente', rows: [] }, r.blocks.find(b => b.kind === 'progettista') || { kind: 'progettista', rows: [] }];
  const lateOf = b => b.rows.filter(o => o.state === 'late').length;
  const nbOpen = nb ? nb.initiatives.filter(i => i.phase !== 'abbandonata') : [];
  const nbLate = nbOpen.filter(i => i.gate?.late).length;
  const rad = r.radar || { list: [], late: 0 };
  const AREAS = [
    { key: 'clienti', label: 'Clienti', icon: 'building', n: cli.rows.length, hot: lateOf(cli) ? `${lateOf(cli)} da sentire` : '', calm: cli.rows.length ? 'tutti nel loro ritmo' : 'nessuno ancora',
      desc: `Enti e aziende su cui puntiamo: clienti di oggi o lead da conquistare. Almeno un contatto vero ogni ${r.rules.obj_rhythm_days} giorni.`,
      action: ['+ Aggiungi', () => objectiveDialog({ kind: 'cliente' }, again)], body: () => table(cli) },
    { key: 'progettisti', label: 'Progettisti', icon: 'ruler', n: pro.rows.length, hot: lateOf(pro) ? `${lateOf(pro)} da sentire` : '', calm: pro.rows.length ? 'tutti nel loro ritmo' : 'nessuno ancora',
      desc: 'Chi progetta le opere che ci interessano: conoscerli prima della gara.',
      action: ['+ Aggiungi', () => objectiveDialog({ kind: 'progettista' }, again)], body: () => table(pro) },
    { key: 'business', label: 'Nuovi business', icon: 'sprout', n: nbOpen.length, hot: nbLate ? (nbLate === 1 ? '1 gate da decidere' : `${nbLate} gate da decidere`) : '', calm: nbOpen.length ? 'nessuna decisione in ritardo' : 'nessuna iniziativa aperta',
      desc: 'Le aree d\'affari in cui stiamo provando a entrare.',
      action: ['+ Nuova iniziativa', () => { location.hash = '#/crm/business/nuova'; }], more: ['Tutte le iniziative', '#/crm/business'], body: () => businessRows(nbOpen) },
    { key: 'radar', label: 'Opportunità dal Radar', icon: 'radar', n: rad.list.length, hot: rad.late ? (rad.late === 1 ? '1 passo scaduto' : `${rad.late} passi scaduti`) : '', calm: rad.list.length ? 'passi in regola' : 'nessuna ancora',
      desc: 'Le occasioni che abbiamo scelto dal Radar («Interessa»): le seguiamo fino alla gara con il loro piano.',
      action: ['Apri il Radar', () => { location.hash = '#/crm/radar'; }], body: () => radarRows(rad.list, again) },
  ];
  const closed = obClosed();
  const secs = {};
  const setOpen = (k, open) => { const x = secs[k]; if (!x) return; x.el.classList.toggle('on', open); x.btn.setAttribute('aria-expanded', String(open)); open ? closed.delete(k) : closed.add(k); obSaveClosed(closed); };
  const sections = AREAS.map(a => {
    const btn = h('button.ob-sec-h', { type: 'button', 'aria-expanded': String(!closed.has(a.key)), on: { click: () => setOpen(a.key, !secs[a.key].el.classList.contains('on')) } },
      h('span.ob-sec-i', { class: `ob-a-${a.key}` }, ic(a.icon, 18)),
      h('span.ob-sec-t', h('b', a.label, h('span', ` · ${a.n}`)), h('span.cv-small.cv-muted', a.desc)),
      a.hot ? h('span.ob-sec-alert', h('i', '!'), a.hot) : null,
      h('span.ob-sec-chev', ic('chevron-down', 16)));
    const el = h('section.ob-sec', { id: `ob-${a.key}`, class: closed.has(a.key) ? '' : 'on' },
      h('div.ob-sec-top', btn, h('div.ob-sec-act', a.more ? h('a.ob-sec-more', { href: a.more[1] }, a.more[0]) : null,
        h('button.btn.btn-sm', { type: 'button', on: { click: a.action[1] } }, a.action[0]))),
      h('div.ob-sec-b', a.body()));
    secs[a.key] = { el, btn };
    return el;
  });
  const tiles = h('nav.ob-areas', { 'aria-label': 'Le quattro aree' }, AREAS.map(a => h('button.ob-area', { type: 'button', class: `ob-a-${a.key}`,
    on: { click: () => { setOpen(a.key, true); secs[a.key].el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } },
    h('span.ob-area-h', h('span.ob-sec-i', ic(a.icon, 16)), h('b', a.label)), h('span.ob-area-n', String(a.n)),
    h('span.cv-small', { class: a.hot ? 'ob-rd' : 'cv-muted' }, a.hot || a.calm))));
  const addMenu = () => {
    const m = cvModal({ size: 'sm', title: h('h2', 'Cosa aggiungi?'), body: h('div.ob-add', [
      ['building', 'Un cliente o un lead', () => objectiveDialog({ kind: 'cliente' }, again)],
      ['ruler', 'Un progettista', () => objectiveDialog({ kind: 'progettista' }, again)],
      ['sprout', 'Una nuova iniziativa', () => { location.hash = '#/crm/business/nuova'; }],
      ['radar', 'Un\'opportunità dal Radar', () => { location.hash = '#/crm/radar'; }]].map(([i, l, go]) =>
      h('button.ob-hit', { type: 'button', on: { click: () => { m.close(); go(); } } }, ic(i, 16), h('b', l)))) });
  };

  fill(container, h('div.cv.ob',
    pageTop({ eyebrow: ['Alma CRM · Lavoro commerciale'], heading: mine ? title('I miei', 'obiettivi') : title('Obiettivi', r.scope === 'all' ? 'di tutte le BU' : `BU ${r.me.bus.find(b => b.key === r.scope)?.label || r.scope}`), sub: h('span', sentence),
      actions: [h('div.cv-rm-bus', { role: 'tablist', 'aria-label': 'Di chi' }, scopes.length > 1 ? scopes.map(([key, l]) =>
        h('button.cv-rm-pill', { type: 'button', role: 'tab', 'aria-selected': String(key === r.scope), class: key === r.scope ? 'on' : '', on: { click: () => { pageState.scope = key; again(); } } }, l)) : null),
      h('a.btn', { href: '#/crm/obiettivi/riunione' }, ic('users', 15), 'Riunione del mese'),
      h('button.btn.btn-primary', { type: 'button', on: { click: addMenu } }, ic('plus', 15), 'Aggiungi')] }),
    tiles,
    h('div.ob-fold', h('span.cv-grow', 'Tocca il titolo di una sezione per raccoglierla o aprirla: Alma Space si ricorda come l\'hai lasciata.'),
      h('button.ob-link', { type: 'button', on: { click: () => AREAS.forEach(a => setOpen(a.key, false)) } }, 'Raccogli tutto'),
      h('button.ob-link', { type: 'button', on: { click: () => AREAS.forEach(a => setOpen(a.key, true)) } }, 'Apri tutto')),
    sections,
    h('p.cv-small.cv-muted', 'Gli sforzi si contano da quello che è già nel CRM: incontri, email collegate, note e passi fatti sulla scheda o con le sue persone. Non c\'è niente in più da compilare. Il rapporto (debole, medio, forte) è quello che il CRM già calcola.')));
