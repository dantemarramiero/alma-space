// Obiettivi del responsabile (ALM2-148, canvas «ALM2-148/149», tavole A–D approvate da Dante il 09/12/2026):
// clienti (anche lead) e progettisti su cui ognuno punta, con il ritmo di contatto e gli sforzi presi dal CRM.
// A · pagina «Obiettivi» · B · riquadro nella scheda dell'azienda · C · «Segna come obiettivo» e approvazione · D · riunione.
import { h, fill, toast, fmtDate, loading, debounce } from './ui.js';
import { get, post, patch } from './api.js';
import { store } from './store.js';
import { ic, pill, title, pageTop, card, emptyState, cvModal, choiceChips, link, listRow } from './crm-v2.js';
import { peopleOptions } from './persone-cerca.js'; // ALM2-212: persone dell'organigramma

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
// ALM2-195 (tavola F): il cestino delle opportunità dal Radar, col numero; «Rimetti» le riporta com'erano
async function openTrash(scope, again) {
  const body = h('div', loading());
  const m = cvModal({ size: 'sm', title: h('h2', 'Cestino'), body });
  const draw = async () => {
    const list = await get(`/api/crm/obiettivi/cestino?scope=${encodeURIComponent(scope)}`).catch(() => []);
    m.head.querySelector('h2').textContent = `Cestino · ${list.length}`;
    fill(body,
      h('p.cv-small.cv-muted', 'Le opportunità tolte, con chi e quando. «Rimetti» le riporta com\'erano, con compiti, email e note.'),
      list.length ? h('div.ob-trash', list.map(g => h('div.ob-trash-row',
        h('div.cv-grow', h('b', g.title), h('div.cv-small.cv-muted', [g.who, g.bu_label, `tolta da ${g.trashed_by || 'qualcuno'} il ${fmtDate(String(g.trashed_at).slice(0, 10))}`].filter(Boolean).join(' · '))),
        g.can_restore ? h('button.btn.btn-sm', { type: 'button', on: { click: async e => {
          e.target.disabled = true;
          await post(`/api/crm/obiettivi/radar/${g.id}/rimetti`, {});
          toast(`«${g.title}» è di nuovo tra le opportunità`);
          await draw();
          again();
        } } }, 'Rimetti') : null)))
        : emptyState('trash', 'Il cestino è vuoto.'),
      h('p.cv-small.cv-muted', 'Niente si cancella da solo. Nel cestino non contano in obiettivi, dashboard e riunione del mese.'));
  };
  draw();
  return m;
}

function radarRows(list, again) {
  if (!list.length) return h('div.cv-rdt-empty', emptyState('radar', 'Nessuna opportunità scelta dal Radar. Quando su un segnale dici «Mi interessa», compare qui.'));
  return h('div.cv-tblwrap', h('table.cv-tbl.ob-tbl',
    h('thead', h('tr', h('th', 'Opportunità'), h('th', 'Fase verso la gara'), h('th', 'Valore'), h('th', 'Prossimo passo'), h('th', 'Stato'), h('th', { 'aria-label': 'Cestino' }))),
    h('tbody', list.map(g => {
      const st = g.next_step;
      const when = g.deadline ? `gara entro il ${fmtDate(g.deadline)}` : g.expected_on ? `bando atteso il ${fmtDate(g.expected_on)}` : null;
      return h('tr.cv-click', { on: { click: async () => { const { openSignal } = await import('./crm-radar.js'); openSignal(g.id, again, null, list); } } },
        h('td', h('b', g.title), h('div.cv-muted', [g.who, g.bu_label].filter(Boolean).join(' · '))),
        h('td', g.phase, when ? h('div.cv-small.cv-muted', when) : null),
        h('td', g.amount ? EUR(g.amount) : h('span.cv-muted', 'non indicato')),
        h('td', st ? [h('div', st.title), h('div.cv-muted', { class: st.late ? 'ob-rd' : '' }, st.due_date ? `${st.late ? 'scaduto il' : 'entro il'} ${fmtDate(st.due_date)}` : 'senza data')] : h('span.cv-muted', 'nessun passo nel piano')),
        h('td', st?.late ? pill('Da fare', 'rd') : st ? pill('Nel piano', 'gr') : pill('Senza piano', 'line')),
        h('td.ob-trash-c', g.can_trash ? h('button.ob-trash-btn', { type: 'button', title: 'Sposta nel cestino', 'aria-label': `Sposta «${g.title}» nel cestino`, on: { click: async e => {
          e.stopPropagation();
          const { trashOpportunity } = await import('./crm-progetti.js');
          await trashOpportunity(g.id, g.title, () => again());
        } } }, ic('trash', 15)) : null));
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
      desc: 'Le occasioni che abbiamo scelto dal Radar («Mi interessa»): ognuna è già un progetto, la seguiamo fino alla gara.',
      action: ['Apri il Radar', () => { location.hash = '#/crm/radar'; }], body: () => radarRows(rad.list, again),
      extra: () => h('button.ob-trash-open', { type: 'button', title: 'Le opportunità tolte', on: { click: () => openTrash(r.scope, again) } }, ic('trash', 14), 'Cestino', rad.trashed ? h('b.ob-trash-n', String(rad.trashed)) : null) }, // ALM2-195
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
      h('div.ob-sec-top', btn, h('div.ob-sec-act', a.extra ? a.extra() : null, a.more ? h('a.ob-sec-more', { href: a.more[1] }, a.more[0]) : null,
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
}

// ── C · Segna come obiettivo ────────────────────────────────────────────────────────────────────
// subject: { id, name, roles } dalla scheda, oppure niente (si cerca l'azienda); kind preimpostato
// ALM2-187 (canvas «Segna come obiettivo · finestra nuova», approvato da Dante il 14/12/2026): testata con icona, ricerca
// grande con risultati a righe, «Che cos'è» a due riquadri, ritmo in un selettore a tre parti, niente riquadro grigio.
const OB_RHYTHM = [['15', '15 giorni', 'ogni 2 settimane'], ['30', '30 giorni', 'una volta al mese'], ['60', '60 giorni', 'ogni 2 mesi']];
const OB_KINDS = [['cliente', 'Cliente o lead', 'Ente o azienda che compra, o che vogliamo conquistare', 'building'], ['progettista', 'Progettista', 'Studio che progetta le opere: conoscerlo prima della gara', 'ruler']];
const obIni = name => String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length > 2 || /^\p{Lu}/u.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const obRole = roles => ((roles || []).includes('progettista') ? 'Progettista' : (roles || []).includes('cliente') ? 'Cliente' : (roles || []).includes('lead') ? 'Lead' : (roles || [])[0] || '');
export function objectiveDialog({ subject = null, kind = null } = {}, done) {
  let chosen = subject;
  let k = kind || (subject?.roles?.includes('progettista') ? 'progettista' : 'cliente');
  let rhythm = '30';
  const admin = Boolean(store.me?.is_admin);
  const q = h('input', { type: 'search', placeholder: 'Scrivi il nome: almeno due lettere', 'aria-label': 'Azienda, ente o studio', autocomplete: 'off' });
  const found = h('div.ob-dlg-hits');
  const picked = h('div');
  const okBtn = h('button.btn.btn-primary', { type: 'button' }, ic('target', 15), admin ? 'Segna come obiettivo' : 'Proponi come obiettivo');
  const drawOk = () => { okBtn.disabled = !chosen; };
  const drawPicked = () => {
    fill(picked, chosen
      ? h('div.ob-dlg-chosen', h('span.ob-dlg-av', obIni(chosen.name)),
        h('span.cv-grow', h('b', chosen.name), h('span', [chosen.city, obRole(chosen.roles)].filter(Boolean).join(' · '))),
        subject ? null : h('button.ob-link', { type: 'button', on: { click: () => { chosen = null; q.value = ''; fill(found, null); drawPicked(); setTimeout(() => q.focus(), 0); } } }, 'Cambia'))
      : h('div', h('label.ob-dlg-search', ic('search', 18), q), found));
    drawOk();
  };
  const pick = s => {
    chosen = s;
    if (!kind) { k = (s.roles || []).includes('progettista') ? 'progettista' : 'cliente'; drawKinds(); }
    drawPicked();
  };
  const search = debounce(async () => {
    const t = q.value.trim();
    if (t.length < 2) return fill(found, null);
    const res = await get(`/api/crm/subjects?q=${encodeURIComponent(t)}`);
    const list = (Array.isArray(res) ? res : res.subjects || res.rows || []).slice(0, 8);
    fill(found, list.length
      ? list.map(s => h('button.ob-dlg-hit', { type: 'button', on: { click: () => pick(s) } }, h('span.ob-dlg-av.soft', obIni(s.name)),
        h('span.cv-grow', h('b', s.name), s.city ? h('span', s.city) : null), obRole(s.roles) ? h('span.ob-dlg-tag', obRole(s.roles)) : null))
      : h('div.cv-small.cv-muted.ob-dlg-none', 'Nessuna azienda con questo nome.'));
  }, 250);
  q.addEventListener('input', search);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); found.querySelector('button')?.click(); } });

  const kindsEl = h('div.ob-dlg-kinds', { role: 'radiogroup', 'aria-label': 'Che cos\'è' });
  const drawKinds = () => fill(kindsEl, OB_KINDS.map(([key, label, sub, icon]) => h('button.ob-dlg-kind', { type: 'button', role: 'radio', 'aria-checked': String(k === key), class: k === key ? 'on' : '',
    on: { click: () => { k = key; drawKinds(); } } }, h('span.ob-dlg-kh', h('span.ob-dlg-ki', ic(icon, 17)), h('b', label), h('i')), h('span.ob-dlg-ks', sub))));
  const rhythmEl = h('div.ob-dlg-seg', { role: 'radiogroup', 'aria-label': 'Ritmo di contatto' });
  const preview = h('span');
  const drawRhythm = () => {
    fill(rhythmEl, OB_RHYTHM.map(([v, label, sub]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(rhythm === v), class: rhythm === v ? 'on' : '',
      on: { click: () => { rhythm = v; drawRhythm(); } } }, h('b', label), h('span', sub))));
    fill(preview, ['Se nessuno lo sente per ', h('b', `${rhythm} giorni`), ' compare nella Dashboard commerciale e nell\'avviso del lunedì.',
      admin ? ' Lo segni tu dalla direzione: è subito attivo.' : ' Va alla direzione per l\'approvazione.']);
  };
  const why = h('textarea', { rows: 3, maxlength: 600, placeholder: 'Due righe: cosa progetta o cosa compra, e perché adesso', 'aria-label': 'Perché ci puntiamo' });
  const count = h('span.ob-dlg-count', '0 / 600');
  why.addEventListener('input', () => { count.textContent = `${why.value.length} / 600`; });
  drawPicked(); drawKinds(); drawRhythm();

  const m = cvModal({
    title: h('div.ob-dlg-h', h('span.ob-dlg-hi', ic('target', 22)),
      h('div', h('h2', 'Segna come ', h('b', 'obiettivo')), h('p', subject ? subject.name : 'Un\'azienda su cui puntare, con un ritmo di contatto.'))),
    body: h('div.ob-dlg-body',
      h('div.ob-dlg-f', h('span.ob-dlg-l', 'Azienda, ente o studio'), picked),
      h('div.ob-dlg-f', h('span.ob-dlg-l', 'Che cos\'è'), kindsEl),
      h('div.ob-dlg-f', h('span.ob-dlg-l', 'Ogni quanto sentirlo'), rhythmEl),
      h('label.ob-dlg-f', h('span.ob-dlg-l', 'Perché ci puntiamo', h('em', 'facoltativo')), why, count),
      h('p.ob-dlg-note', ic('clock', 17), preview)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), okBtn],
  });
  m.box.classList.add('ob-dlg');
  okBtn.addEventListener('click', async () => {
    if (!chosen) return toast('Scegli l\'azienda');
    okBtn.disabled = true;
    try {
      await post('/api/crm/obiettivi', { subject_id: chosen.id, kind: k, rhythm_days: Number(rhythm), why: why.value.trim() });
    } catch (e) { okBtn.disabled = false; throw e; }
    toast(admin ? 'Obiettivo attivo' : 'Proposto alla direzione');
    m.close();
    done?.();
  });
  if (!chosen) setTimeout(() => q.focus(), 50);
}

function removeDialog(o, reasons, done) {
  const why = choiceChips(reasons.map(x => [x, x]), reasons[0], { label: 'Motivo' });
  const note = h('input', { type: 'text', maxlength: 200, placeholder: 'Due parole in più (facoltativo)', 'aria-label': 'Nota' });
  const m = cvModal({
    size: 'sm', title: h('div', h('h2', 'Togli l\'obiettivo'), h('div.cv-subh', o.subject_name || o.name)),
    body: h('div.en-form', h('div.cv-fld', h('span', 'Perché'), why.el), note, h('p.cv-small.cv-muted', 'Resta nella storia, con il motivo.')),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        await post(`/api/crm/obiettivi/${o.id}/togli`, { reason: [why.value, note.value.trim()].filter(Boolean).join(' · ') });
        toast('Obiettivo tolto'); m.close(); done?.();
      } } }, 'Togli')],
  });
}

function rhythmDialog(o, done) {
  const cur = String(o.rhythm_days);
  const rhythm = choiceChips([['15', '15 gg'], ['30', '30 gg'], ['60', '60 gg'], ...(['15', '30', '60'].includes(cur) ? [] : [[cur, `${cur} gg`]])], cur, { label: 'Ritmo' });
  const m = cvModal({
    size: 'sm', title: h('div', h('h2', 'Ritmo di contatto'), h('div.cv-subh', o.subject_name)),
    body: h('div.en-form', h('div.cv-fld', h('span', 'Sentirlo almeno ogni'), rhythm.el)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await patch(`/api/crm/obiettivi/${o.id}`, { rhythm_days: Number(rhythm.value) }); m.close(); done?.(); } } }, 'Salva')],
  });
}

// pillola nell'intestazione della scheda (al posto di «Key account»): arancione se è obiettivo, tratteggiata se no
export function objectivePill(s, refresh) {
  const el = h('span');
  get(`/api/crm/obiettivi/azienda/${s.id}`).then(r => {
    const o = r.objective;
    fill(el, o
      ? h('a.cv-pill', { class: o.status === 'proposto' ? 'line' : 'or', href: '#/crm/obiettivi', title: 'Obiettivo: azienda su cui puntiamo, con un ritmo di contatto' },
        ic('target', 11), o.status === 'proposto' ? 'Obiettivo proposto' : `Obiettivo · ogni ${o.rhythm_days} gg`)
      : h('button.cv-pill', { type: 'button', class: 'line', style: { borderStyle: 'dashed', color: 'var(--cv-muted)' }, title: 'Segna come obiettivo',
        on: { click: () => objectiveDialog({ subject: s }, refresh) } }, ic('target', 11), 'Obiettivo?'));
  }).catch(() => {});
  return el;
}

// ── B · il riquadro dell'obiettivo nella scheda (sforzi per mese, cosa abbiamo fatto, chi lo conosce) ─────
export async function objectiveCard(s, refresh) {
  let r;
  try { r = await get(`/api/crm/obiettivi/azienda/${s.id}`); } catch { return null; }
  const o = r.objective;
  if (!o) return null;
  const max = Math.max(1, ...o.months.map(m => m.n));
  const [st, tone] = STATE[o.state];
  const KIND = { incontro: ['Incontro', 'or'], email: ['Email', 'bl'], nota: ['Nota', 'line'], passo: ['Passo', 'gr'] };
  return card({ title: 'Sforzi commerciali', icon: 'target', cls: 'pad ob-card',
    right: h('div.cv-row', { style: { gap: '8px' } }, pill(st, tone), o.can_manage ? [
      link('Ritmo', { on: { click: () => rhythmDialog(o, refresh) } }), link('Togli', { on: { click: () => removeDialog(o, r.remove_reasons, refresh) } })] : null) },
    h('p.cv-small.cv-muted', [`Obiettivo di ${o.owner_name || '—'} · ogni ${o.rhythm_days} giorni · `, o.days == null ? 'mai sentito' : `sentito ${ago(o.days)}`,
      o.status === 'proposto' ? ' · in attesa della direzione' : null, o.why ? ` · «${o.why}»` : null]),
    h('div.ob-chart', { role: 'img', 'aria-label': `Contatti per mese: ${o.months.map(m => `${m.month} ${m.n}`).join(', ')}` },
      o.months.map((m, i) => h('div.ob-col', h('span.ob-n', String(m.n)), h('i', { class: i === o.months.length - 1 ? 'now' : '', style: { height: `${Math.max(3, Math.round(m.n / max * 72))}px` } }),
        h('span.ob-m', MONTHS[Number(m.month.slice(5, 7)) - 1])))),
    h('div.cv-small', 'Rapporto: ', relBars(o.level), ' ', LEVEL_TEXT[o.level || ''], trend(o) ? [' · ', trend(o)] : null),
    r.log.length ? [h('div.cv-lbl', { style: { marginTop: '14px' } }, 'Cosa abbiamo fatto'),
      r.log.map(e => h('div.ob-ev', h('span.ob-d', short(e.day)), pill(KIND[e.kind][0], KIND[e.kind][1]), h('span.cv-grow.cv-ell', e.title || '—'), e.who_name ? h('span.cv-muted.cv-small', e.who_name) : null))]
      : h('p.cv-small.cv-muted', 'Nessun contatto negli ultimi sei mesi.'),
    whyNowBox(r.why_now),
    o.people.length ? [h('div.cv-lbl', { style: { marginTop: '14px' } }, 'Chi lo conosce'),
      h('div.cv-row.cv-wrap', { style: { gap: '6px' } }, o.people.map(p => pill(`${p.us.name} · ${p.name} (${LEVEL_TEXT[p.level || '']})`, 'line')))] : null);
}

// «Perché sentirlo adesso» del progettista: opere che progetta (ANAC) e segnali del Radar progettati da lui
const EUR = n => (n >= 1e6 ? `${(n / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} M€` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString('it-IT')} k€` : `${Math.round(n)} €`);
const SIGNAL = { nuovo: 'da decidere', interessa: 'preso in carico', scartato: 'scartato', progetto: 'in un progetto' };
function whyNowBox(w) {
  if (!w) return null;
  const stato = o => (o.stato === 'da_bandire' ? pill(`da mandare in gara${o.year ? ` · ${o.year}` : ''}`, 'or') : o.stato === 'aggiudicata' ? pill(o.impresa ? `lavori a ${o.impresa}` : 'lavori aggiudicati', 'line') : pill('lavori da capire', 'line'));
  return h('div.ob-why',
    h('div.cv-lbl', { style: { marginTop: '14px' } }, 'Perché sentirlo adesso'),
    h('p.cv-small.cv-muted', w.total ? `Opere che sta progettando (incarichi ANAC degli ultimi 24 mesi: ${w.total}${w.to_tender ? `, ${w.to_tender} ancora da mandare in gara` : ''}) e segnali del Radar progettati da lui.`
      : w.has_cf ? 'Nessun incarico di progettazione su ANAC negli ultimi 24 mesi.' : 'Senza P.IVA o codice fiscale non si trovano i suoi incarichi su ANAC: aggiungili nei dati dell’azienda.'),
    w.works.map(o => h('div.ob-work', h('div.cv-grow', h('b', o.object || 'Incarico di progettazione'), h('div.cv-small.cv-muted', [o.sa_name, o.tipo, o.awarded_on ? `incarico del ${fmtDate(String(o.awarded_on).slice(0, 10))}` : null].filter(Boolean).join(' · '))),
      o.amount ? h('span.ob-eur', { title: 'Importo dei lavori' }, EUR(Number(o.amount))) : o.fee ? h('span.ob-eur.cv-muted', { title: 'Onorario di progettazione' }, `onorario ${EUR(Number(o.fee))}`) : null, stato(o))),
    w.signals.length ? h('div.ob-sig', ic('radar', 14), h('span', `${w.signals.length === 1 ? 'Un segnale' : `${w.signals.length} segnali`} nel Radar progettati da lui: `,
      w.signals.map((g, i) => [i ? ', ' : '', h('a', { href: `#/crm/radar${g.bu ? `/bu-${g.bu}` : ''}` }, g.title), h('span.cv-muted', ` (${[g.bu_label, SIGNAL[g.status] || g.status].filter(Boolean).join(', ')})`)]))) : null);
}

// ── «La mia settimana»: da sentire (tutti) e da approvare (direzione) ──────────────────────────────
export function weekObjectiveCards(w, again) {
  const ob = w.objectives || { silent: [], pending: [] };
  const out = [];
  if (ob.pending.length) {
    out.push(card({ title: 'Obiettivi da approvare', icon: 'target', count: ob.pending.length, attrs: { id: 'cv-wk-obapp' } },
      ob.pending.map(p => h('div.ob-app',
        h('div.cv-grow', h('div', h('b', p.subject_name), ` · ${p.kind}`), p.why ? h('div.cv-small', `«${p.why}»`) : null,
          h('div.cv-small.cv-muted', `Proposto da ${p.proposed_by_name || '—'}${p.owner_id !== p.proposed_by ? ` per ${p.owner_name}` : ''} · ogni ${p.rhythm_days} gg`)),
        h('div.cv-acts',
          h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/crm/obiettivi/${p.id}/decidi`, { ok: true }); toast('Approvato'); again(); } } }, 'Approva'),
          h('button.btn.btn-sm', { type: 'button', on: { click: () => noDialog(p, again) } }, 'No, perché…'))))));
  }
  out.push(card({ title: 'Obiettivi da sentire', icon: 'target', count: ob.silent.length || null, attrs: { id: 'cv-wk-keys' }, right: link('Tutti', { href: '#/crm/obiettivi' }) },
    ob.silent.length ? ob.silent.map(k => listRow({ icon: k.kind === 'progettista' ? 'ruler' : 'building', tone: 'or', title: k.subject_name, href: `#/crm/scheda/${k.subject_id}`,
      meta: k.last_contact ? `ultimo contatto ${fmtDate(k.last_contact)} · ${k.days} giorni fa` : 'nessun contatto nell’ultimo anno', actions: [h('span.cv-date.late', `ritmo ${k.rhythm_days} gg`)] }))
      : emptyState('target', ob.total ? 'Tutti sentiti nel loro ritmo.' : 'Nessun obiettivo. Scegli clienti e progettisti su cui puntare.', link('Obiettivi', { href: '#/crm/obiettivi' }))));
  return out;
}
function noDialog(p, again) {
  const why = h('textarea', { rows: 3, maxlength: 600, 'aria-label': 'Perché no', placeholder: 'Perché no' });
  const m = cvModal({
    size: 'sm', title: h('div', h('h2', 'Non approvato'), h('div.cv-subh', p.subject_name)),
    body: h('div.en-form', why),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        if (!why.value.trim()) return toast('Scrivi il perché');
        await post(`/api/crm/obiettivi/${p.id}/decidi`, { ok: false, note: why.value.trim() }); m.close(); again();
      } } }, 'Salva')],
  });
}

// ── D · riunione commerciale: portafoglio per persona e obiettivi fermi ──────────────────────────────
export function riunionePortfolio(r, again) {
  const pf = r.portfolio;
  if (!pf) return null;
  const buName = r.bu ? r.bu_label : 'tutte le BU';
  const prevName = monthLong(r.prev);
  const delta = (n, p) => { const d = n - p; return d ? h('span', { class: d > 0 ? 'ob-up' : 'ob-down' }, ` ${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d)} su ${prevName}`) : h('span.cv-muted', ` = ${prevName}`); };
  const line = (p, tot) => h(tot ? 'tr.ob-tot' : 'tr',
    h('td', tot ? h('b', r.bu ? r.bu_label : 'Totale') : p.name),
    h('td', `${p.cli} · ${p.cli_ok} in ritmo`), h('td', `${p.pro} · ${p.pro_ok} in ritmo`),
    h('td', { class: p.late ? 'ob-rd' : 'ob-gr' }, String(p.late)),
    h('td', String(p.eff), delta(p.eff, p.eff_prev)), h('td', String(p.up)));
  const stuckRow = s => h('div.cv-rm-dec',
    h('div.cv-grow', h('b', h('a', { href: `#/crm/scheda/${s.subject_id}` }, s.name)), ` · ${s.kind} · ${s.owner_name || '—'}`,
      h('div.cv-muted', [s.days == null ? 'nessun contatto nell’ultimo anno' : `nessun contatto da ${s.days} giorni (ritmo ${s.rhythm_days})`, s.next_overdue ? `passo scaduto il ${fmtDate(s.next_step_date)}` : null].filter(Boolean).join(' · '))),
    h('a.btn.btn-primary', { href: `#/crm/scheda/${s.subject_id}` }, 'Continua con un passo'),
    h('button.btn', { type: 'button', on: { click: () => ownerDialog(s, again) } }, 'Cambia chi lo segue'),
    h('button.btn', { type: 'button', on: { click: () => removeDialog({ id: s.id, name: s.name }, r.remove_reasons || ['Conquistato', 'Non interessa più', 'Ha cambiato studio o azienda', 'Altro'], again) } }, 'Togli'));
  return [
    h('section.cv-card.cv-rm-card', { 'aria-labelledby': 'cv-rm-ob' },
      h('div.cv-rm-head', h('h2.cv-rdt-h', { id: 'cv-rm-ob' }, title('Portafoglio', 'obiettivi', `· ${buName}`)),
        h('p.cv-muted', `Clienti e progettisti su cui punta ogni persona, e gli sforzi del mese. Confronto con ${prevName}.`)),
      pf.people.length ? h('div.cv-tblwrap', h('table.cv-tbl.ob-tbl',
        h('thead', h('tr', h('th', 'Chi'), h('th', 'Clienti obiettivo'), h('th', 'Progettisti obiettivo'), h('th', 'Da sentire'), h('th', 'Sforzi nel mese'), h('th', 'Rapporti saliti'))),
        h('tbody', pf.people.map(p => line(p)), pf.people.length > 1 ? line(pf.total, true) : null)))
        : h('div.cv-rdt-empty', emptyState('target', `Nessun obiettivo attivo per ${buName}.`, link('Obiettivi', { href: '#/crm/obiettivi' })))),
    h('section.cv-card.pad', { 'aria-labelledby': 'cv-rm-obf' },
      h('div', h('h2.cv-rdt-h', { id: 'cv-rm-obf' }, title('Obiettivi fermi:', 'da decidere')),
        h('p.cv-muted', 'Non sentiti da più del loro ritmo. Si continua con un passo, si cambia chi lo segue, o si toglie con il motivo.')),
      pf.stuck.length ? pf.stuck.map(stuckRow) : emptyState('check', 'Nessun obiettivo fermo: tutti sentiti nel loro ritmo.')),
  ];
}
function ownerDialog(s, again) {
  const sel = h('select', { 'aria-label': 'Chi lo segue' }, peopleOptions(s.owner_id, { noOperai: true }));
  const m = cvModal({
    size: 'sm', title: h('div', h('h2', 'Cambia chi lo segue'), h('div.cv-subh', s.name)),
    body: h('div.en-form', sel),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await patch(`/api/crm/obiettivi/${s.id}`, { owner_id: Number(sel.value) }); m.close(); again(); } } }, 'Salva')],
  });
}
