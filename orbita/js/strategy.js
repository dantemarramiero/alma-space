// Alma Strategy: Hoshin Kanri. Tre pagine:
// - Hoshin Kanri (la vista d'insieme, a forma di X-Matrix): solo da guardare (fasce a L per area, pillar a L verso i KPI di livello 0, mesi calcolati dalle contromisure);
// - Contenuti (ALM2-168): Struttura, Progetti e Valori dei KPI, da scrivere dove si leggono; si salva campo per campo;
// - A3: la scheda del progetto con il format Almacis e le contromisure che fanno l'avanzamento.
import { a3Calendar } from './a3-calendar.js';
import { h, fill, toast, confirmDialog, promptDialog, modal, loading, avatar, isMobile } from './ui.js';
import { popMenu } from './social.js';
import { a3QuickBox } from './app2.js';
import { get, post, patch, del } from './api.js';
import { store, userById } from './store.js';
import { icon } from './icons.js';
import { projectDetail } from './projects.js';
import { openTicket } from './tickets.js';
import { performanceView } from './performance.js';

// l'anno dell'Hoshin Kanri che si guarda: si sceglie in testata e resta ricordato su questo computer
const YEAR_KEY = 'alma.hkYear';
let YEAR = (() => { try { return Number(localStorage.getItem(YEAR_KEY)) || new Date().getFullYear(); } catch { return new Date().getFullYear(); } })();
let YEARS = null;
let D = null; // tutto l'anno, da GET /api/strategy

const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const CATEGORIES = [['macchine', 'Macchine / Strumenti'], ['persone', 'Persone'], ['ambiente', 'Ambiente'], ['materiali', 'Materiali'], ['metodo', 'Metodo'], ['misurazioni', 'Misurazioni']];
const STATUSES = [['attivo', 'Attivo'], ['in pausa', 'In pausa'], ['concluso', 'Concluso']];

async function load() {
  if (!YEARS) YEARS = await get('/api/strategy/years', { quiet: true }).then(r => r.years).catch(() => [{ year: 2026 }]);
  if (!YEARS.some(y => y.year === YEAR)) YEAR = (YEARS.filter(y => y.year <= new Date().getFullYear()).pop() || YEARS[YEARS.length - 1]).year;
  D = await get(`/api/strategy?year=${YEAR}`);
}
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
function yearPicker() {
  const list = YEARS || [{ year: YEAR }];
  const max = Math.max(...list.map(y => y.year));
  return h('select.hk-year', { 'aria-label': 'Anno dell’Hoshin Kanri', on: { change: async e => {
    if (e.target.value === 'new') { e.target.value = String(YEAR); return newYear(max + 1); }
    YEAR = Number(e.target.value);
    try { localStorage.setItem(YEAR_KEY, String(YEAR)); } catch { /* niente */ }
    rerender();
  } } },
  list.map(y => h('option', { value: String(y.year), selected: y.year === YEAR }, y.undecided && (y.year < new Date().getFullYear() || new Date().getMonth() === 11 || list.some(z => z.year === y.year + 1)) ? `${y.year} · ${y.undecided} da decidere` : String(y.year))),
  D?.can_admin ? h('option', { value: 'new' }, `+ Crea il ${max + 1}`) : null);
}
async function newYear(next) {
  if (!await confirmDialog(`Creare l’Hoshin Kanri ${next}? Si copiano dal ${next - 1} True North, pillar, BU e funzioni con le aree e i KPI (senza i valori mensili). Gli A3 entrano solo con la decisione di fine anno di ognuno.`, { ok: `Crea il ${next}` })) return;
  await post('/api/strategy/years', { year: next, from: next - 1 });
  YEARS = null; YEAR = next;
  try { localStorage.setItem(YEAR_KEY, String(YEAR)); } catch { /* niente */ }
  toast(`Hoshin Kanri ${next} creato`);
  rerender();
}
// fine anno: da dicembre, o quando l'anno dopo c'è già, ogni A3 aperto decide come prosegue
const yearEnding = () => D.next_year_exists || D.today >= `${YEAR}-12-01` || Number(D.today.slice(0, 4)) > YEAR;
const undecided = p => !p.carry && p.status !== 'concluso';
const svgEl = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, val] of Object.entries(attrs)) el.setAttribute(k, val);
  el.append(...kids);
  return el;
};
const monthEnd = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const itDate = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const mix = (c, t) => `#${hex(c).map(x => Math.round(x + (255 - x) * t).toString(16).padStart(2, '0')).join('')}`;
const inkOn = c => { const [r, g, b] = hex(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55 ? 'var(--ink, #2C2C2C)' : '#FFFFFF'; };

// Avanzamento a una data: reale = pesi delle contromisure chiuse entro quella data, atteso = pesi con scadenza entro quella data.
function progressAt(p, iso) {
  let act = 0, exp = 0;
  for (const t of p.tasks) {
    if (t.closed_date && t.closed_date <= iso) act += t.weight;
    if (t.due_date && t.due_date <= iso) exp += t.weight;
  }
  return { act, exp, ok: act >= exp };
}
const pillarOf = k => D.pillars.find(p => p.id === k.pillar_id);
const kpiById = id => D.kpis.find(k => k.id === id);
const areaById = id => D.areas.find(a => a.id === id);
const funcById = id => D.functions.find(f => f.id === id);
// Macro aree e sotto aree (11/11/2026): un'area senza parent_id è una macro area. Le colonne dell'Hoshin Kanri e le
// aree a cui si assegna un progetto sono le aree «finali»: le sotto aree, o la macro area quando non ne ha.
const byPos = (a, b) => a.position - b.position || a.id - b.id;
const childrenOf = id => D.areas.filter(x => x.parent_id === id).sort(byPos);
const macroOf = a => (a?.parent_id ? areaById(a.parent_id) : a);
const areaLabel = a => (!a ? '' : a.parent_id ? `${macroOf(a)?.name || ''} › ${a.name}` : a.name);
const hasSubAreas = () => D.areas.some(a => a.parent_id);
// macro aree nell'ordine delle fasce: prima le funzioni di staff, poi le BU
function orderedMacros() {
  const fpos = f => (f ? (f.kind === 'staff' ? 0 : 1000) + f.position : 9999);
  return D.areas.filter(a => !a.parent_id).sort((a, b) => fpos(funcById(a.function_id)) - fpos(funcById(b.function_id)) || byPos(a, b));
}
// Aree finali nell'ordine delle fasce: macro area per macro area, le sue sotto aree (o lei stessa).
function orderedAreas() {
  return orderedMacros().flatMap(m => { const kids = childrenOf(m.id); return kids.length ? kids : [m]; });
}
// tutti i progetti di un'area: di una macro area anche quelli delle sue sotto aree
const inArea = (p, id) => p.area_id === id || areaById(p.area_id)?.parent_id === id;
function areaColors() {
  const out = {}, byFunc = {};
  for (const a of orderedAreas()) (byFunc[a.function_id] ||= []).push(a);
  for (const [fid, list] of Object.entries(byFunc)) {
    const base = funcById(Number(fid)).color;
    list.forEach((a, j) => { out[a.id] = mix(base, list.length === 1 ? 0.25 : 0.62 - 0.62 * (j / (list.length - 1))); });
  }
  return out;
}
const projectsOf = areaId => D.projects.filter(p => p.area_id === areaId).sort((a, b) => a.position - b.position || a.id - b.id);
const surname = s => String(s || '').trim().split(/\s+/).pop().toLowerCase();
const isMine = p => surname(p.owner) && surname(p.owner) === surname(store.me?.name);

// Salvataggio di un campo, con l'aggiornamento della copia locale.
async function save(entity, row, changes, { quiet = true } = {}) {
  const updated = await patch(`/api/strategy/${entity}/${row.id}`, changes);
  Object.assign(row, updated);
  if (!quiet) toast('Salvato');
  flashSaved();
  return row;
}
function flashSaved() {
  const el = document.getElementById('hk-saved');
  if (!el) return;
  el.textContent = `Salvato alle ${new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  el.classList.add('on');
  setTimeout(() => el.classList.remove('on'), 1200);
}

export async function strategyView(container, parts = []) {
  // performance management: pagine a parte (performance.js)
  if (['scheda', 'obiettivi', 'team', 'mansionario'].includes(parts[1])) return performanceView(container, parts[1], parts[2]);
  if (parts[1] === 'competenze') return (await import('./pm-skills.js')).competenzePage(container); // ALM2-143: catalogo delle competenze
  const page = parts[1] === 'matrix' ? 'hoshin' : ['hoshin', 'contenuti', 'a3', 'dashboard'].includes(parts[1]) ? parts[1] : 'hoshin';
  if (parts[1] === 'gestione') return location.replace(`#/strategy/contenuti${parts[2] ? `/${parts[2]}` : ''}`); // vecchio indirizzo
  if (parts[1] === 'invito') return invitePage(container, Number(parts[2]));
  fill(container, loading());
  const qy = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('y'));
  if (qy) YEAR = qy; // un link a un A3 di un altro anno
  await load();
  if (page === 'hoshin') return matrixPage(container);
  if (page === 'contenuti') return contenutiPage(container, parts[2]);
  if (page === 'a3') return Number(parts[2]) ? a3Page(container, Number(parts[2])) : a3List(container);
  if (page === 'dashboard') return dashboardPage(container);
}

const head = (title, right) => h('div.page-head.hk-head', h('div', h('div.hk-eyebrow', 'Alma Strategy · Hoshin Kanri ', yearPicker()), h('h1', title)), right || null);

// ═══ Hoshin Kanri: due viste dello stesso anno (ALM2-167, canvas approvato il 13/12/2026) ══════════════
// «Mappa completa» (la vista iniziale): la X-Matrix con i blocchi al loro posto. Aree di staff e BU a sinistra, con le fasce a L
// che arrivano ai loro progetti; progetti e mesi a destra; True North al centro; pilastri e KPI di livello 0 sotto.
// «Focus progetti»: una fascia per funzione con i progetti come barre sul calendario, pilastri e KPI a destra.
// Le misure sono fisse: lo zoom (− / +, rotella, pizzico, trascinamento, Adatta, Schermo intero) ingrandisce la stessa vista.
const VIEW_KEY = 'alma.hoshinView';
const ZOOM_KEY = 'alma.hoshinZoom.';
const GM = { CW: 22, GAP: 3, X0: 0, RH: 30, KH: 28, LABEL_H: 120, EMPTY_H: 10, name: 250, owner: 110, month: 34, prog: 100, kpi: 80 };
const FOCUS_W = 1320;

// colori delle aree sulla mappa: tinte chiare della funzione, dalla più scura alla più chiara (scritte sempre grafite)
function areaTints() {
  const out = {}, byFunc = {};
  for (const a of orderedAreas()) (byFunc[a.function_id] ||= []).push(a);
  for (const [fid, list] of Object.entries(byFunc)) {
    const base = funcById(Number(fid))?.color || '#8A8A8A';
    list.forEach((a, j) => { out[a.id] = mix(base, list.length === 1 ? 0.5 : 0.42 + 0.3 * (j / (list.length - 1))); });
  }
  return out;
}
const funcOfProject = p => { const a = areaById(p.area_id); return funcById(a?.function_id ?? macroOf(a)?.function_id); };
const lastValue = k => [...(k.monthly || [])].reverse().find(v => String(v ?? '').trim() !== '') || '—';
const kpiNums = k => (k.monthly || []).map(s => Number(String(s || '').replace(',', '.'))).filter(Number.isFinite);

// Lo zoom: una finestra (vp) con dentro il disegno (stage) a misure fisse, spostato e ingrandito con transform.
function zoomer(box) {
  const stage = h('div.hk-stage');
  const miniRect = h('span');
  const mini = h('div.hk-mini', { 'aria-hidden': 'true' }, miniRect);
  const vp = h('div.hk-vp', { tabindex: 0, 'aria-label': 'Mappa dell’Hoshin Kanri: trascina per spostarti, Ctrl e rotella o pizzico per ingrandire' }, stage, mini);
  const label = h('span.hk-zv', '100%');
  let z = 1, x = 16, y = 16, natW = 1, natH = 1, key = null;
  const M = 16;
  // lo zoom si ricorda per vista, a parte sul telefono
  const zoomKey = () => `${ZOOM_KEY}${key}${window.matchMedia('(max-width: 760px)').matches ? '.tel' : ''}`;
  function clamp() {
    const W = vp.clientWidth, H = vp.clientHeight, w = natW * z, hh = natH * z;
    x = w + 2 * M <= W ? M : Math.min(M, Math.max(W - w - M, x));
    y = hh + 2 * M <= H ? M : Math.min(M, Math.max(H - hh - M, y));
  }
  function apply() {
    stage.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${z})`;
    label.textContent = `${Math.round(z * 100)}%`;
    const W = vp.clientWidth, H = vp.clientHeight, big = natW * z > W + 1 || natH * z > H + 1;
    mini.hidden = !big;
    if (big) Object.assign(miniRect.style, {
      left: `${Math.max(0, -x / z / natW * 100)}%`, top: `${Math.max(0, -y / z / natH * 100)}%`,
      width: `${Math.min(100, W / z / natW * 100)}%`, height: `${Math.min(100, H / z / natH * 100)}%`,
    });
    vp.classList.toggle('can-pan', big);
  }
  const remember = () => { try { localStorage.setItem(zoomKey(), String(Math.round(z * 100))); } catch { /* niente */ } };
  function setZ(nz, cx = vp.clientWidth / 2, cy = vp.clientHeight / 2) {
    nz = Math.min(2, Math.max(0.3, nz));
    x = cx - (cx - x) * nz / z; y = cy - (cy - y) * nz / z; z = nz;
    clamp(); apply(); remember();
  }
  // «Adatta»: tutta la larghezza nella finestra (in altezza si trascina)
  function fit() {
    z = Math.max(0.3, Math.min(1, (vp.clientWidth - 2 * M) / natW));
    x = M; y = M; clamp(); apply(); remember();
  }
  // altezza della finestra: fino in fondo allo schermo (a schermo intero tutto lo schermo)
  function size() {
    const top = vp.getBoundingClientRect().top;
    const full = document.fullscreenElement === box;
    vp.style.height = `${Math.max(full ? 300 : 460, window.innerHeight - Math.max(0, top) - (full ? 12 : 24))}px`;
  }
  function show(content, viewKey) {
    const same = key === viewKey;
    key = viewKey;
    fill(stage, content);
    if (!vp.isConnected) box.append(vp);
    size();
    natW = content.offsetWidth || 1; natH = content.offsetHeight || 1;
    if (same) { clamp(); apply(); return; }
    let saved = 0;
    try { saved = Number(localStorage.getItem(zoomKey())) || 0; } catch { /* niente */ }
    if (saved) { z = Math.min(2, Math.max(0.3, saved / 100)); x = M; y = M; clamp(); apply(); } else fit();
  }
  // doppio clic su un blocco: lo ingrandisce fino a riempire la larghezza
  function zoomTo(el) {
    const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
    const rx = (r.left - s.left) / z, ry = (r.top - s.top) / z, rw = r.width / z;
    z = Math.min(2, Math.max(0.3, (vp.clientWidth - 2 * M) / rw));
    x = M - rx * z; y = M - ry * z; clamp(); apply(); remember();
  }
  // rotella del mouse = zoom; due dita sul trackpad = spostamento, pizzico (Ctrl) = zoom
  vp.addEventListener('wheel', e => {
    const r = vp.getBoundingClientRect();
    const mouseWheel = e.deltaMode === 1 || (Math.abs(e.deltaY) >= 50 && e.deltaX === 0 && Number.isInteger(e.deltaY));
    if (e.ctrlKey || e.metaKey || mouseWheel) {
      e.preventDefault();
      setZ(z * Math.exp(-e.deltaY * (e.ctrlKey && !mouseWheel ? 0.01 : 0.0012)), e.clientX - r.left, e.clientY - r.top);
    } else if (vp.classList.contains('can-pan')) {
      e.preventDefault();
      x -= e.deltaX; y -= e.deltaY; clamp(); apply();
    }
  }, { passive: false });
  // trascinamento (un dito o il mouse) e pizzico (due dita)
  const pts = new Map();
  let moved = false, pinch = null;
  vp.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('input, textarea, select')) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z }; }
  });
  vp.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()], r = vp.getBoundingClientRect();
      setZ(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      moved = true; return;
    }
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!moved) { moved = true; try { vp.setPointerCapture(e.pointerId); } catch { /* niente */ } vp.classList.add('grabbing'); }
    x += dx; y += dy; clamp(); apply();
  });
  const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; vp.classList.remove('grabbing'); };
  vp.addEventListener('pointerup', up);
  vp.addEventListener('pointercancel', up);
  // dopo un trascinamento il clic non apre il progetto sotto il mouse
  vp.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  vp.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); setZ(z + 0.1); }
    else if (e.key === '-') { e.preventDefault(); setZ(z - 0.1); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
  });
  const onResize = () => { if (!vp.isConnected) return; size(); clamp(); apply(); };
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', () => setTimeout(onResize, 50));
  const btn = (ic, lab, fn) => h('button', { type: 'button', 'aria-label': lab, title: lab, on: { click: fn } }, icon(ic, { size: 16 }));
  const controls = h('div.row.hk-zoom',
    h('div.hk-zb', btn('minus', 'Rimpicciolisci (−)', () => setZ(Math.round(z * 10 - 1) / 10)), label, btn('plus', 'Ingrandisci (+)', () => setZ(Math.round(z * 10 + 1) / 10))),
    h('button.btn', { type: 'button', title: 'Tutta la larghezza nello schermo (0)', on: { click: fit } }, 'Adatta'),
    document.fullscreenEnabled ? h('button.btn', { type: 'button', on: { click: () => (document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen()).catch(() => {}) } }, icon('expand', { size: 16 }), 'Schermo intero') : null);
  return { show, controls, zoomTo, detach: () => vp.remove(), dispose: () => window.removeEventListener('resize', onResize) };
}

function matrixPage(container) {
  let sel = null, filter = 'all', showMatrix = false;
  let view = 'matrice';
  try { if (localStorage.getItem(VIEW_KEY) === 'focus') view = 'focus'; } catch { /* niente */ }
  const today = D.today;
  const status = new Map(D.projects.map(p => [p.id, progressAt(p, today)]));
  const thisMonth = Number(today.slice(0, 4)) === YEAR ? Number(today.slice(5, 7)) - 1 : -1;
  const strip = h('div.hk-strip');
  const bar = h('div.hk-toolbar');
  const box = h('div.hk-mapbox', bar);
  const zoom = zoomer(box);
  fill(container,
    head('Hoshin Kanri', h('div.row', h('span.hk-saved#hk-saved'), h('a.btn', { href: '#/strategy/contenuti' }, icon('pencil'), D.can_admin ? 'Modifica i contenuti' : 'Contenuti'))),
    strip, box);

  const phone = () => window.matchMedia('(max-width: 760px)').matches;
  function hot() {
    if (!sel && filter === 'all') return { P: null, K: null };
    const P = new Set(), K = new Set();
    if (sel?.t === 'p') { P.add(sel.id); D.projects.find(p => p.id === sel.id)?.kpi_ids.forEach(k => K.add(k)); }
    else if (sel?.t === 'k') { K.add(sel.id); D.projects.filter(p => p.kpi_ids.includes(sel.id)).forEach(p => P.add(p.id)); }
    else for (const p of D.projects) {
      if ((filter === 'late' && !status.get(p.id).ok) || (filter === 'mine' && isMine(p))) { P.add(p.id); p.kpi_ids.forEach(k => K.add(k)); }
    }
    return { P, K };
  }
  const pickP = p => () => { sel = sel?.t === 'p' && sel.id === p.id ? null : { t: 'p', id: p.id }; draw(); if (sel) openPanel(p); };
  const pickK = k => () => { sel = sel?.t === 'k' && sel.id === k.id ? null : { t: 'k', id: k.id }; draw(); if (sel) openKpiPanel(k); };

  function drawStrip() {
    const ids = D.projects.map(p => p.id);
    const ok = ids.filter(id => status.get(id).ok).length;
    const covered = D.kpis.filter(k => D.projects.some(p => p.kpi_ids.includes(k.id))).length;
    const empty = orderedAreas().filter(a => !projectsOf(a.id).length);
    const stat = (label, value, cls) => h('div.hk-stat', h('span', label), h('strong', { class: cls || '' }, value));
    fill(strip, h('div.hk-stats', stat('Progetti', ids.length), stat('In linea', ok, 'ok'), stat('In ritardo', ids.length - ok, 'ko'),
      stat('KPI spinti da progetti', `${covered} su ${D.kpis.length}`), stat('Aree senza progetti', `${empty.length} su ${orderedAreas().length}`)));
  }
  function drawBar() {
    const setView = v => () => { if (view === v) return; view = v; sel = null; try { localStorage.setItem(VIEW_KEY, v); } catch { /* niente */ } draw(); };
    const onPhoneList = phone() && !showMatrix;
    fill(bar,
      h('div.row.hk-bar-l',
        onPhoneList ? null : h('div.hk-seg', { role: 'group', 'aria-label': 'Vista' },
          [['matrice', 'Mappa completa'], ['focus', 'Focus progetti']].map(([k, l]) => h('button', { type: 'button', class: view === k ? 'on' : '', 'aria-pressed': String(view === k), on: { click: setView(k) } }, l))),
        h('div.hk-filters', [['all', 'Tutto'], ['late', 'Solo in ritardo'], ['mine', 'I miei']].map(([k, l]) =>
          h('button.hk-chip', { type: 'button', class: filter === k ? 'on' : '', 'aria-pressed': String(filter === k), on: { click: () => { filter = k; sel = null; draw(); } } }, l)))),
      onPhoneList ? null : zoom.controls);
  }

  // sul telefono: elenco per funzione (canvas B), con la mappa intera a richiesta
  function phoneList() {
    const keep = p => filter === 'all' || (filter === 'late' && !status.get(p.id).ok) || (filter === 'mine' && isMine(p));
    const groups = [...D.functions].sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'staff' ? -1 : 1))
      .map(f => ({ f, ps: D.projects.filter(p => funcOfProject(p)?.id === f.id && keep(p)) })).filter(g => g.ps.length);
    fill(box, bar, h('div.hk-phone',
      h('div.hk-card.hk-phone-tn', h('span.hk-eyebrow', 'True North'), h('p', D.true_north ? `“${D.true_north}”` : 'Ancora da scrivere.')),
      groups.length ? groups.map(({ f, ps }) => {
        const late = ps.filter(p => !status.get(p.id).ok).length;
        return h('section.hk-card.hk-phone-g',
          h('div.hk-phone-h', h('span.hkf-dot', { style: { background: f.color } }), h('strong', f.name), h('span.muted', `${ps.length === 1 ? '1 progetto' : `${ps.length} progetti`}${late ? ` · ${late} in ritardo` : ''}`)),
          ps.map(p => {
            const st = status.get(p.id), a = areaById(p.area_id);
            return h('a.hk-phone-p', { href: `#/strategy/a3/${p.id}` },
              h('span.hk-phone-t', h('strong', p.name), h('small', `${a ? `${a.name} · ` : ''}${p.owner || '—'} · atteso ${st.exp}%`)),
              h('span.hk-phone-r', h('b', { class: st.ok ? 'ok' : 'ko' }, `${st.act}%`), h('span.hk-bar', h('span', { style: { width: `${st.act}%`, background: f.color } }), h('i', { style: { left: `${Math.min(99, st.exp)}%` } }))));
          }));
      }) : h('div.card.empty', 'Nessun progetto con questo filtro.'),
      h('button.btn.hk-phone-m', { type: 'button', on: { click: () => { showMatrix = true; draw(); } } }, icon('grid-3x3'), 'Apri la mappa intera (pizzica per ingrandire)')));
  }

  function draw() {
    drawStrip();
    drawBar();
    if (phone() && !showMatrix) { zoom.detach(); return phoneList(); }
    box.querySelector(':scope > .hk-phone')?.remove();
    zoom.show(view === 'focus' ? focusContent() : matrixContent(), view);
  }

  // ── Mappa completa: la X-Matrix ──
  function matrixContent() {
    const { CW, GAP, X0, RH, KH, LABEL_H, EMPTY_H } = GM;
    const areas = orderedAreas();
    const staff = areas.filter(a => funcById(a.function_id)?.kind === 'staff');
    const bu = areas.filter(a => funcById(a.function_id)?.kind !== 'staff');
    const colors = areaTints();
    const BUX = X0 + staff.length * (CW + GAP) + 12;
    const PX = Math.max(BUX + bu.length * (CW + GAP) - GAP + 8, 420);
    const monthsX = PX + GM.name + GM.owner;
    const width = monthsX + 12 * GM.month + GM.prog + GM.kpi;
    const hOf = a => { const n = projectsOf(a.id).length; return n ? n * RH : EMPTY_H; };
    const heightOf = list => list.reduce((s, a) => s + hOf(a), 0);
    const staffY = 30, buY = staffY + heightOf(staff) + 26, labelY = buY + heightOf(bu) + 8;
    const MACRO_H = hasSubAreas() ? 24 : 0;
    const fY = labelY + LABEL_H + 4 + MACRO_H;
    const pTop = Math.max(fY + 56, labelY + LABEL_H + 60);
    const { P: hotP, K: hotK } = hot();
    const dim = on => (hotP && !on ? 'hk-dim' : '');
    const els = [];
    const abs = (x, y, w, hh, extra = {}, ...kids) => h('div', { ...extra, style: { position: 'absolute', left: `${x}px`, top: `${y}px`, width: `${w}px`, ...(hh === null ? {} : { height: `${hh}px` }), ...(extra.style || {}) } }, ...kids);
    const col = (w, extra = {}, ...kids) => h('span', { ...extra, style: { width: `${w}px`, ...(extra.style || {}) } }, ...kids);

    els.push(abs(PX, 0, width - PX, 26, { class: 'hk-colhead' },
      col(GM.name, { style: { paddingLeft: '10px' } }, 'Progetto'), col(GM.owner, {}, 'Owner'),
      MONTHS.map((m, i) => col(GM.month, { class: `c ${i === thisMonth ? 'now' : ''}` }, m.slice(0, 1))),
      col(GM.prog, { style: { paddingLeft: '8px' } }, 'Avanzamento'), col(GM.kpi, {}, 'KPI')));
    els.push(abs(X0, 6, 300, 18, { class: 'hk-blocklabel' }, 'Funzioni di staff'));
    els.push(abs(BUX, buY - 20, 300, 18, { class: 'hk-blocklabel' }, 'Business unit'));

    const prow = (p, y) => {
      const st = status.get(p.id);
      const on = !hotP || hotP.has(p.id);
      const area = areaById(p.area_id);
      const cells = MONTHS.map((_, m) => {
        const end = monthEnd(YEAR, m), start = `${YEAR}-${String(m + 1).padStart(2, '0')}-01`;
        const tappa = p.tasks.some(t => t.due_date && t.due_date >= start && t.due_date <= end);
        const future = start > today;
        const at = progressAt(p, end > today ? today : end);
        const expEnd = progressAt(p, end).exp;
        let cls = '', txt = '', tip = '';
        if (!expEnd && !tappa) { cls = 'none'; txt = '·'; }
        else if (future) { cls = tappa ? 'fut tappa' : 'fut'; txt = expEnd; tip = `atteso ${expEnd}%`; }
        else { cls = (at.act >= at.exp ? 'ok' : 'ko') + (tappa ? ' tappa' : ''); txt = at.act; tip = `${at.act}% su ${at.exp}%`; }
        return col(GM.month, { class: 'hk-mc' }, h('span.hk-pill', { class: cls, title: `${MONTHS[m]}: ${tip || 'nessuna tappa'}` }, String(txt)));
      });
      return abs(PX, y, width - PX, RH, { class: `hk-prow ${dim(on)} ${sel?.t === 'p' && sel.id === p.id ? 'sel' : ''}` },
        h('button.hk-pname', { type: 'button', title: `${p.name}${area ? ` · ${areaLabel(area)}` : ''}${p.target ? ` · ${p.target}` : ''}`, style: { width: `${GM.name}px` }, on: { click: pickP(p) } }, p.name),
        col(GM.owner, { class: 'hk-cell muted', title: p.owner || '' }, p.owner || '—'),
        cells,
        col(GM.prog, { class: 'hk-prog', title: st.ok ? 'In linea con il piano' : `Sotto l’atteso di ${st.exp - st.act} punti` },
          h('span.hk-bar', h('span', { class: st.ok ? 'ok' : 'ko', style: { width: `${st.act}%` } }), h('i', { style: { left: `${Math.min(99, st.exp)}%` } })),
          h('span', { class: st.ok ? 'ok' : 'ko' }, `${st.act}%`)),
        col(GM.kpi, { class: 'hk-refs' }, p.kpi_ids.map(kid => {
          const k = kpiById(kid); if (!k) return null; const pc = pillarOf(k)?.color || '#BEBEBC';
          return h('span.hk-ref', { tabindex: 0, 'aria-label': `${k.letter} · ${k.name}`, style: { background: mix(pc, 0.72), borderColor: pc },
            on: { mouseenter: e => showKpiTip(e.currentTarget, k), mouseleave: hideKpiTip, focus: e => showKpiTip(e.currentTarget, k), blur: hideKpiTip } }, k.letter);
        })));
    };

    const layout = (list, x0, y0) => {
      let y = y0;
      list.forEach((a, i) => {
        const x = x0 + i * (CW + GAP), ps = projectsOf(a.id), hh = hOf(a), c = colors[a.id];
        const on = !hotP || ps.some(p => hotP.has(p.id));
        els.push(abs(x, y, CW, labelY + LABEL_H - y, { class: `hk-band ${dim(on)}`, style: { background: c } }));
        els.push(abs(x, y, PX - x, hh - GAP, { class: `hk-band ${dim(on)}`, style: { background: c }, title: ps.length ? areaLabel(a) : `${areaLabel(a)}: nessun progetto` }));
        els.push(abs(x, labelY, CW, LABEL_H, { class: `hk-alabel ${dim(on)}`, style: { background: c }, title: `${areaLabel(a)} · sponsor ${a.sponsor || '—'}` }, h('span', a.name)));
        ps.forEach((p, j) => els.push(prow(p, y + j * RH)));
        y += hh;
      });
    };
    layout(staff, X0, staffY);
    layout(bu, BUX, buY);
    const fspan = (list, x0) => {
      const groups = [];
      list.forEach((a, i) => { const last = groups[groups.length - 1]; if (last && last.f === a.function_id) last.to = i; else groups.push({ f: a.function_id, from: i, to: i }); });
      for (const g of groups) {
        const f = funcById(g.f); if (!f) continue;
        const x = x0 + g.from * (CW + GAP), w = (g.to - g.from + 1) * (CW + GAP) - GAP;
        els.push(abs(x, fY, w, 4, { class: 'hk-fbar', style: { background: f.color }, title: `${f.name} · sponsor ${f.sponsor || '—'}` }));
        els.push(abs(x, fY + 7, Math.max(w, 22), null, { class: 'hk-flabel', title: `${f.name} · sponsor ${f.sponsor || '—'}` }, h('strong', w >= 44 ? f.name : f.name.slice(0, 3)), w >= 56 && f.sponsor ? h('small', f.sponsor) : null));
      }
    };
    fspan(staff, X0); fspan(bu, BUX);
    const mspan = (list, x0) => {
      const groups = [];
      list.forEach((a, i) => { const m = macroOf(a), last = groups[groups.length - 1]; if (last && last.m === m.id) last.to = i; else groups.push({ m: m.id, from: i, to: i }); });
      for (const g of groups.filter(x => childrenOf(x.m).length)) {
        const m = areaById(g.m), x = x0 + g.from * (CW + GAP), w = (g.to - g.from + 1) * (CW + GAP) - GAP;
        const c = mix(funcById(m.function_id)?.color || '#8A8A8A', 0.3);
        els.push(abs(x, labelY + LABEL_H + 4, w, MACRO_H - 4, { class: 'hk-mbar', style: { background: c, color: inkOn(c) }, title: `Macro area ${m.name}${m.sponsor ? ` · sponsor ${m.sponsor}` : ''}` },
          w >= 24 ? h('span', m.name) : null));
      }
    };
    if (MACRO_H) { mspan(staff, X0); mspan(bu, BUX); }

    els.push(abs(PX, labelY, GM.name + GM.owner + 12 * GM.month, LABEL_H + 30, { class: 'hk-tn' }, trueNorth()));

    // pilastri: una fascia chiara dal bordo sinistro con il nome, e a destra i suoi KPI con i valori mensili
    let y = pTop;
    els.push(abs(PX, pTop - 22, width - PX, 20, { class: 'hk-colhead small' },
      col(GM.name + GM.owner, { style: { paddingLeft: '10px' } }, 'KPI di livello 0'), col(12 * GM.month, { class: 'c' }, 'Valori mensili'),
      col(GM.prog, { style: { paddingLeft: '8px' } }, 'Andamento'), col(GM.kpi, {}, 'Target')));
    for (const pl of D.pillars) {
      const ks = D.kpis.filter(k => k.pillar_id === pl.id);
      const n = Math.max(1, ks.length);
      const on = !hotK || ks.some(k => hotK.has(k.id));
      els.push(abs(X0, y, PX - X0 - 6, n * KH - 2, { class: `hk-pstrip ${hotK && !on ? 'hk-dim' : ''}`, style: { background: mix(pl.color, 0.8) }, title: pl.description || pl.name },
        h('span.hkf-dot', { style: { background: pl.color } }), h('strong', pl.name), pl.description ? h('small', pl.description) : null));
      ks.forEach((k, j) => {
        const kon = !hotK || hotK.has(k.id), dep = D.projects.filter(pr => pr.kpi_ids.includes(k.id)).length;
        els.push(abs(PX, y + j * KH, width - PX, KH, { class: `hk-krow ${hotK && !kon ? 'hk-dim' : ''} ${sel?.t === 'k' && sel.id === k.id ? 'sel' : ''}`, style: { background: mix(pl.color, 0.93) } },
          h('button.hk-kname', { type: 'button', title: `${k.name} · owner ${k.owner || '—'}`, style: { width: `${GM.name + GM.owner}px` }, on: { click: pickK(k) } },
            h('span.hk-ref', { style: { background: mix(pl.color, 0.72), borderColor: pl.color } }, k.letter), h('span.t', k.name), h('small.muted', dep ? ` · ${dep} pr.` : ' · ordinaria')),
          MONTHS.map((_, m) => col(GM.month, { class: 'hk-kv' }, (k.monthly || [])[m] || '')),
          col(GM.prog, { style: { paddingLeft: '8px', color: pl.color } }, spark(kpiNums(k))),
          col(GM.kpi, { class: 'hk-cell', title: `Target ${k.target}` }, k.target)));
      });
      y += n * KH + 10;
    }
    const yEnd = y;
    if (thisMonth >= 0) {
      const tx = monthsX + (thisMonth + Number(today.slice(8, 10)) / 31) * GM.month;
      els.push(abs(tx, 26, 2, yEnd - 26, { class: 'hk-today' }), abs(tx - 22, -14, 46, 16, { class: 'hk-today-l' }, 'OGGI'));
    }
    els.push(abs(monthsX + 12 * GM.month, 26, 0, yEnd - 26, { class: 'hk-yearend' }));
    return h('div.hk-matrix', { style: { width: `${width}px`, height: `${yEnd + 12}px` } }, els);
  }

  // ── Focus progetti: progetti per funzione sul calendario, pilastri e KPI a destra ──
  function focusContent() {
    const { P: hotP, K: hotK } = hot();
    const funcs = [...D.functions].sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'staff' ? -1 : 1));
    const todayLeft = thisMonth >= 0 ? `${((thisMonth + Number(today.slice(8, 10)) / 31) / 12 * 100).toFixed(2)}%` : null;
    const span = p => {
      const ms = p.tasks.filter(t => t.due_date && t.due_date.slice(0, 4) === String(YEAR)).map(t => Number(t.due_date.slice(5, 7)) - 1);
      if (!ms.length) return null;
      const m0 = Math.min(...ms), m1 = Math.max(...ms);
      return { l: m0 / 12 * 100, w: (m1 + 1 - m0) / 12 * 100 };
    };
    const lane = f => {
      const ps = D.projects.filter(p => funcOfProject(p)?.id === f.id).sort((a, b) => a.position - b.position || a.id - b.id);
      const late = ps.filter(p => !status.get(p.id).ok).length;
      const el = h('section.hkf-lane',
        h('div.hkf-lh', { title: 'Doppio clic per ingrandire', on: { dblclick: () => zoom.zoomTo(el) } },
          h('span.hkf-dot', { style: { background: f.color } }), h('strong', f.name),
          h('span.muted', `${f.kind === 'staff' ? 'Staff' : 'Business unit'}${f.sponsor ? ` · sponsor ${f.sponsor}` : ''}`),
          h('span.muted.hkf-cnt', `${ps.length} ${ps.length === 1 ? 'progetto' : 'progetti'}${late ? ` · ${late} in ritardo` : ' · in linea'}`)),
        ps.map(p => {
          const st = status.get(p.id), a = areaById(p.area_id), sp = span(p), on = !hotP || hotP.has(p.id);
          return h('div.hkf-row', { class: hotP ? (on ? (sel?.t === 'p' && sel.id === p.id ? 'sel' : '') : 'hk-dim') : '' },
            h('button.hkf-name', { type: 'button', title: `${p.name}${p.target ? ` · ${p.target}` : ''}`, on: { click: pickP(p) } },
              h('strong', p.name), h('small', `${a ? `${a.name} · ` : ''}${p.owner || '—'}`)),
            h('div.hkf-tl',
              sp ? h('span.hkf-bar', { style: { left: `${sp.l}%`, width: `${sp.w}%`, background: mix(f.color, 0.8) }, title: `Reale ${st.act}% · atteso a oggi ${st.exp}%` },
                h('i', { style: { width: `${Math.min(100, st.act)}%`, background: f.color } }), h('u', { style: { left: `${Math.min(99, st.exp)}%` } })) : h('span.muted.hkf-none', 'Nessuna tappa quest’anno'),
              todayLeft ? h('span.hkf-today', { style: { left: todayLeft } }) : null),
            h('div.hkf-pct', h('b', { class: st.ok ? 'ok' : 'ko' }, `${st.act}%`), h('small.muted', ` / ${st.exp}`)),
            h('div.hk-refs', p.kpi_ids.map(kid => { const k = kpiById(kid); if (!k) return null; const pc = pillarOf(k)?.color || '#BEBEBC'; return h('span.hk-ref', { title: `${k.letter} · ${k.name}`, style: { background: mix(pc, 0.72), borderColor: pc } }, k.letter); })));
        }));
      return el;
    };
    const withP = funcs.filter(f => D.projects.some(p => funcOfProject(p)?.id === f.id));
    const without = funcs.filter(f => !withP.includes(f));
    const pillarCard = pl => {
      const ks = D.kpis.filter(k => k.pillar_id === pl.id);
      return h('section.hkf-pcard',
        h('div.hkf-ph', { style: { background: mix(pl.color, 0.85) } }, h('span.hkf-dot', { style: { background: pl.color } }), h('strong', pl.name)),
        ks.map(k => {
          const dep = D.projects.filter(p => p.kpi_ids.includes(k.id)).length;
          return h('button.hkf-k', { type: 'button', class: hotK ? (hotK.has(k.id) ? 'sel' : 'hk-dim') : '', title: `${k.name} · owner ${k.owner || '—'}`, on: { click: pickK(k) } },
            h('span.hk-ref', { style: { background: mix(pl.color, 0.72), borderColor: pl.color } }, k.letter),
            h('span.hkf-kt', h('span', k.name), h('small.muted', `target ${k.target} · ${dep ? `${dep} pr.` : 'ordinaria'}`)),
            h('span.hkf-spark', { style: { color: pl.color } }, spark(kpiNums(k))),
            h('span.hkf-last', lastValue(k)));
        }));
    };
    return h('div.hkf', { style: { width: `${FOCUS_W}px` } },
      h('div.hkf-tn', h('div', h('div.hk-eyebrow', 'True North'), h('small.muted', `Ambition ${YEAR}`)), h('p', D.true_north ? `“${D.true_north}”` : 'Ancora da scrivere.')),
      h('div.hkf-grid',
        h('div.hkf-main',
          h('div.hkf-row.hkf-head', h('span', 'Progetti per funzione'), h('div.hkf-months', MONTHS.map((m, i) => h('span', { class: i === thisMonth ? 'now' : '' }, m.slice(0, 1)))), h('span', 'Reale'), h('span', 'KPI')),
          withP.map(lane),
          without.length ? h('div.hkf-empty', h('strong', 'Senza progetti quest’anno:'), without.map(f => h('span.hkf-chip', h('span.hkf-dot', { style: { background: f.color } }), f.name))) : null),
        h('div.hkf-side', D.pillars.map(pillarCard))));
  }

  // True North: gli amministratori lo cambiano qui con la matita (Salva o Invio, Esc annulla)
  function trueNorth() {
    const tbox = h('div.hk-tn-box');
    const show = () => fill(tbox,
      h('div.hk-tn-k', h('span', 'Ambition'), h('strong', 'True North'),
        D.can_admin ? h('button.hk-tn-edit', { type: 'button', title: 'Modifica il True North', 'aria-label': 'Modifica il True North', on: { click: edit } }, icon('pencil', { size: 14 }), 'Modifica') : null),
      h('p', D.true_north ? `“${D.true_north}”` : 'Ancora da scrivere.'));
    function edit() {
      const ta = h('textarea.hk-tn-ta', { rows: 3, 'aria-label': 'True North' }, D.true_north || '');
      const saveIt = async () => {
        const val = ta.value.trim();
        await patch('/api/strategy/year', { year: YEAR, true_north: val });
        D.true_north = val;
        flashSaved();
        show();
      };
      ta.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); show(); }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveIt(); }
      });
      fill(tbox,
        h('div.hk-tn-k', h('span', 'Ambition'), h('strong', 'True North')),
        h('div.hk-tn-form', ta, h('div.row', h('button.btn.btn-primary', { type: 'button', on: { click: saveIt } }, 'Salva'), h('button.btn', { type: 'button', on: { click: show } }, 'Annulla'), h('span.muted.small', 'Invio salva · Maiusc+Invio va a capo · Esc annulla'))));
      setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
    }
    show();
    return tbox;
  }

  function openPanel(p) {
    const st = status.get(p.id);
    const area = areaById(p.area_id);
    modal({
      drawer: true,
      title: h('div', h('div.hk-eyebrow', `A3 · ${areaLabel(area)}`), h('h2', p.name)),
      body: h('div.hk-panel',
        h('p.muted', `Owner ${p.owner || '—'} · ${p.target || ''}`),
        h('div.hk-two', h('div.hk-box', h('span', 'Avanzamento reale'), h('strong', { class: st.ok ? 'ok' : 'ko' }, `${st.act}%`)), h('div.hk-box', h('span', 'Atteso a oggi'), h('strong', `${st.exp}%`))),
        h('h3', 'KPI che muove'),
        p.kpi_ids.length ? p.kpi_ids.map(id => { const k = kpiById(id); return k ? h('div.hk-line', h('span', `${k.letter} · ${k.name}`), h('span.muted', `target ${k.target}`)) : null; }) : h('p.muted', 'Nessun KPI collegato'),
        h('h3', 'Prossime contromisure'),
        p.tasks.filter(t => !t.closed_date).slice(0, 4).map(t => h('div.hk-line', h('span', t.activity), h('span.muted', itDate(t.due_date))))),
      actions: [h('a.btn', { href: '#/strategy/contenuti/progetti' }, 'Vedi nei Contenuti'), h('a.btn.btn-primary', { href: `#/strategy/a3/${p.id}` }, 'Apri l’A3')],
      onClose: () => { sel = null; draw(); },
    });
  }
  function openKpiPanel(k) {
    const ps = D.projects.filter(p => p.kpi_ids.includes(k.id));
    modal({
      drawer: true,
      title: h('div', h('div.hk-eyebrow', `KPI di livello 0 · ${pillarOf(k)?.name || ''}`), h('h2', `${k.letter} · ${k.name}`)),
      body: h('div.hk-panel', h('p.muted', `Owner ${k.owner || '—'} · target ${k.target}`),
        h('h3', ps.length ? 'Progetti a supporto' : 'Nessun progetto: gestione ordinaria'),
        ps.map(p => { const st = status.get(p.id); return h('a.hk-line', { href: `#/strategy/a3/${p.id}` }, h('span', p.name), h('span', { class: st.ok ? 'ok' : 'ko' }, `${st.act}% / ${st.exp}%`)); })),
      actions: [h('a.btn', { href: '#/strategy/contenuti/valori' }, 'Valori del mese')],
      onClose: () => { sel = null; draw(); },
    });
  }
  draw();
  // telefono ↔ computer: si ridisegna quando cambia la forma della finestra
  let wasPhone = phone();
  const onR = () => { if (!box.isConnected) { window.removeEventListener('resize', onR); zoom.dispose(); return; } if (phone() !== wasPhone) { wasPhone = phone(); showMatrix = false; draw(); } };
  window.addEventListener('resize', onR);
}

// ═══ KPI di livello 0 riconoscibili: etichetta con colore del pillar, lettera, nome e target ═════════
const projectsOnKpi = k => D.projects.filter(p => p.kpi_ids.includes(k.id)).length;
function kpiChip(k, { small = false, onRemove = null } = {}) {
  if (!k) return null;
  const p = pillarOf(k), edge = p?.color || '#8A8A8A';
  return h('span.kp-chip', { class: small ? 'small' : '', style: { background: mix(edge, 0.8), borderColor: edge }, title: `${k.letter} · ${k.name} · target ${k.target}${p ? ` · ${p.name}` : ''}` },
    h('b.kp-letter', { style: { background: edge, color: inkOn(edge) } }, k.letter),
    h('span.kp-text', h('span.kp-name', k.name), small ? null : h('span.kp-target', `target ${k.target}`)),
    onRemove ? h('button.kp-x', { type: 'button', 'aria-label': `Scollega ${k.name}`, on: { click: e => { e.stopPropagation(); onRemove(); } } }, '×') : null);
}
// Il campo «KPI collegati»: etichette (compatto = le prime due + «+N») e «Collega un KPI», che apre l'elenco.
function kpiField(p, { compact = false, editable = false, onChange } = {}) {
  const box = h('div.kp-field', { class: compact ? 'compact' : '' });
  const setIds = async ids => { await save('projects', p, { kpi_ids: ids }); draw(); onChange?.(); };
  function draw() {
    const ks = p.kpi_ids.map(kpiById).filter(Boolean);
    const shown = compact ? ks.slice(0, 2) : ks;
    fill(box,
      shown.map(k => kpiChip(k, { small: compact, onRemove: editable && !compact ? () => setIds(p.kpi_ids.filter(x => x !== k.id)) : null })),
      compact && ks.length > 2 ? h('span.kp-more', { title: ks.slice(2).map(k => `${k.letter} · ${k.name}`).join('\n') }, `+${ks.length - 2}`) : null,
      !ks.length && !editable ? h('span.muted.small', 'Nessun KPI collegato') : null,
      editable ? h('button.kp-add', { type: 'button', on: { click: () => openKpiPicker(p, setIds) } }, icon('plus', { size: 14 }), compact ? 'collega' : 'Collega un KPI') : null);
  }
  draw();
  return box;
}
// Elenco per scegliere: raggruppato per pillar, con ricerca per nome, lettera o owner.
function openKpiPicker(p, setIds) {
  let ids = [...p.kpi_ids];
  const search = h('input.kp-search', { type: 'search', placeholder: 'Cerca per nome, lettera o owner', 'aria-label': 'Cerca un KPI' });
  const list = h('div.kp-list');
  const count = h('span.muted.small');
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    count.textContent = `${ids.length} ${ids.length === 1 ? 'scelto' : 'scelti'}`;
    const groups = D.pillars.map(pl => ({ pl, ks: D.kpis.filter(k => k.pillar_id === pl.id && (!q || `${k.letter} ${k.name} ${k.owner}`.toLowerCase().includes(q))) }))
      .concat([{ pl: null, ks: D.kpis.filter(k => !pillarOf(k) && (!q || `${k.letter} ${k.name} ${k.owner}`.toLowerCase().includes(q))) }]).filter(g => g.ks.length);
    fill(list, groups.length ? groups.map(({ pl, ks }) => [
      h('div.kp-group', h('i', { style: { background: pl?.color || '#BEBEBC' } }), pl?.name || 'Senza pillar'),
      ks.map(k => {
        const on = ids.includes(k.id), dep = projectsOnKpi(k), edge = pl?.color || '#BEBEBC';
        return h('button.kp-row', { type: 'button', 'aria-pressed': String(on), class: on ? 'on' : '', on: { click: async () => { ids = on ? ids.filter(x => x !== k.id) : [...ids, k.id]; draw(); await setIds(ids); } } },
          h('span.kp-box', on ? icon('check', { size: 12 }) : null),
          h('b.kp-letter', { style: { background: mix(edge, 0.8), borderColor: edge, color: '#2C2C2C' } }, k.letter),
          h('span.kp-rname', k.name), h('span.kp-rtarget', `target ${k.target}`), h('span.kp-rowner', k.owner || '—'),
          h('span.kp-rdep', { class: dep ? '' : 'muted' }, dep ? `${dep} ${dep === 1 ? 'progetto' : 'progetti'}` : 'ordinaria'));
      })]) : h('p.muted', { style: { padding: '16px' } }, `Nessun KPI con «${search.value}».`));
  };
  search.addEventListener('input', draw);
  const m = modal({
    title: 'Su quali KPI di livello 0 lavora questo progetto?', wide: true,
    body: h('div.kp-picker', h('div.row.spread', search, count), list),
    left: [h('span.muted.small', 'Il colore è quello del pillar. «ordinaria» = nessun progetto ci lavora ancora.')],
    actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Fatto')],
  });
  draw();
  setTimeout(() => search.focus(), 0);
}
// Scheda del KPI al passaggio del mouse sulle letterine della vista Hoshin Kanri
let kpiTip = null;
function showKpiTip(el, k) {
  hideKpiTip();
  const pl = pillarOf(k), dep = projectsOnKpi(k), r = el.getBoundingClientRect();
  kpiTip = h('div.kp-tip', { role: 'tooltip' }, h('span.kp-tip-p', { style: { color: pl ? mix(pl.color, 0.45) : '#DCDCDA' } }, pl?.name || 'Senza pillar'),
    h('strong', `${k.letter} · ${k.name}`), h('span', `target ${k.target} · owner ${k.owner || '—'} · ${dep ? `${dep} ${dep === 1 ? 'progetto' : 'progetti'}` : 'gestione ordinaria'}`));
  document.body.append(kpiTip);
  const w = kpiTip.offsetWidth;
  kpiTip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  kpiTip.style.top = `${r.bottom + 8 + window.scrollY}px`;
}
function hideKpiTip() { kpiTip?.remove(); kpiTip = null; }

function spark(nums) {
  if (nums.length < 2) return h('span.muted', '—');
  const mx = Math.max(...nums), mn = Math.min(...nums);
  const d = nums.map((x, i) => `${i ? 'L' : 'M'}${(2 + i * 96 / 11).toFixed(1)},${(17 - (x - mn) / ((mx - mn) || 1) * 14).toFixed(1)}`).join(' ');
  return svgEl('svg', { width: 100, height: 20, viewBox: '0 0 100 20', 'aria-hidden': 'true' }, svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }));
}

// ═══ Contenuti (ALM2-168, tavole S2 · A2 · B2 del canvas approvate il 13/12/2026) ═══════════════════════════
// Tre schede al posto della Gestione a tabelle: Struttura (True North, pilastri con i KPI, funzioni con le aree), Progetti
// (le aree di ogni funzione, che si aprono sui loro progetti) e Valori dei KPI (il mese da scrivere per chi è owner).
// Si scrive dove si legge: clic sul testo e si scrive, «+» aggiunge, ⋮⋮ trascina, «…» altre azioni; ogni campo si salva
// quando lo lasci. La struttura la cambiano gli amministratori; i progetti chi lavora sull'A3; i valori l'owner del KPI.
const CTABS = [['struttura', 'Struttura'], ['progetti', 'Progetti'], ['valori', 'Valori dei KPI']];
const OLD_TABS = { kpi: 'valori', aree: 'struttura' }; // i vecchi indirizzi della Gestione

function contenutiPage(container, tabKey) {
  let tab = CTABS.some(([k]) => k === tabKey) ? tabKey : OLD_TABS[tabKey] || 'struttura';
  const body = h('div.ct-body');
  const tabs = h('div.hk-seg.ct-tabs', { role: 'tablist', 'aria-label': 'Contenuti' });
  const hint = h('div.ct-hint');
  fill(container,
    head(h('span', 'Contenuti ', h('b', 'dell’Hoshin')), h('div.row', h('span.hk-saved#hk-saved'), h('a.btn', { href: '#/strategy/hoshin' }, icon('grid-3x3'), 'Vedi la mappa'))),
    h('div.ct-bar', tabs, hint), body,
    h('datalist#ct-people', store.users.filter(u => u.name && u.active !== false).map(u => h('option', { value: u.name }))));
  const reload = async () => { await load(); draw(); };
  const go = k => { tab = k; history.replaceState(null, '', `#/strategy/contenuti/${k}`); draw(); };
  function draw() {
    fill(tabs, CTABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), class: tab === k ? 'on' : '', on: { click: () => go(k) } }, l)));
    const canEdit = tab === 'struttura' ? D.can_admin : tab === 'progetti' ? D.projects.some(p => p.can_edit) : false;
    fill(hint, canEdit
      ? [h('span', h('b', 'Clic su un testo'), ' e scrivi'), h('span', h('b', '+'), ' aggiunge'), h('span', h('b', '⋮⋮'), ' trascina per spostare'), h('span', h('b', '…'), ' altre azioni'), h('span', 'Si salva da solo')]
      : tab === 'struttura' ? h('span', icon('key-round', { size: 14 }), ' Sola lettura: la struttura la modificano gli amministratori') : null);
    if (tab === 'struttura') strutturaTab(body, reload);
    else if (tab === 'progetti') progettiTab(body);
    else valoriTab(body);
  }
  draw();
}

// ── pezzi comuni: testo che si scrive dove si legge, pastiglie, menu «…», trascinamento ──
function edText(value, onSave, { ro = false, multi = false, cls = '', label = '', list = null, placeholder = '', max = 300 } = {}) {
  if (ro) return h('span.ct-txt', { class: cls }, value || h('span.muted', placeholder || '—'));
  const attrs = { class: cls, 'aria-label': label, placeholder, maxlength: max, spellcheck: 'false' };
  if (list) attrs.list = list;
  const el = multi ? h('textarea.ct-ed', { ...attrs, rows: 1 }, value || '') : h('input.ct-ed', { ...attrs, value: value || '' });
  const fit = () => { if (multi) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } else if (cls.includes('ct-fit')) el.size = Math.max(4, el.value.length + 1); };
  el.addEventListener('input', fit);
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !(multi && e.shiftKey)) { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') { el.value = value || ''; fit(); el.blur(); }
  });
  el.addEventListener('change', async () => {
    const v = el.value.trim();
    if (v === (value || '')) return;
    try { await onSave(v); value = v; } catch { el.value = value || ''; fit(); }
  });
  requestAnimationFrame(fit);
  if (!multi && cls.includes('ct-fit')) el.size = Math.max(4, (value || '').length + 1);
  return el;
}
const edTag = (prefix, value, onSave, opts = {}) => h('label.ct-tag', { class: opts.ro ? 'ro' : '' }, prefix ? h('span', prefix) : null,
  edText(value, onSave, { ...opts, cls: 'ct-fit' }), opts.list && !opts.ro ? icon('chevron-down', { size: 12 }) : null);
function more(label, items) {
  const b = h('button.ct-more', { type: 'button', 'aria-label': label, title: 'Altre azioni', on: { click: e => { e.stopPropagation(); popMenu(b, items.filter(Boolean)); } } }, icon('more', { size: 16 }));
  return b;
}
async function renumber(entity, list) {
  await Promise.all(list.map((x, i) => (x.position === i ? null : patch(`/api/strategy/${entity}/${x.id}`, { position: i }).then(r => Object.assign(x, r)))));
  flashSaved();
}
// Trascinamento: si prende dalla maniglia ⋮⋮; la lista che riceve mostra dove cade e chiama onDrop(id, posizione).
let ctDrag = null;
function draggable(item, group, id) {
  item.dataset.id = String(id);
  item.addEventListener('dragstart', e => { ctDrag = { group, id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); setTimeout(() => item.classList.add('ct-dragging'), 0); });
  item.addEventListener('dragend', () => { item.draggable = false; item.classList.remove('ct-dragging'); ctDrag = null; document.querySelectorAll('.ct-drop').forEach(x => x.remove()); });
  return h('span.ct-grip', { title: 'Trascina per spostare', 'aria-hidden': 'true', on: { mousedown: () => { item.draggable = true; }, mouseup: () => { item.draggable = false; } } }, icon('grip-vertical', { size: 14 }));
}
function dropList(list, group, onDrop) {
  const kids = () => [...list.children].filter(c => c.dataset.id && !c.classList.contains('ct-dragging'));
  list.addEventListener('dragover', e => {
    if (ctDrag?.group !== group) return;
    e.preventDefault();
    e.stopPropagation();
    const before = kids().find(c => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    document.querySelectorAll('.ct-drop').forEach(x => x.remove());
    list.insertBefore(h('div.ct-drop'), before || list.querySelector(':scope > .ct-end') || null);
  });
  list.addEventListener('dragleave', e => { if (!list.contains(e.relatedTarget)) list.querySelector(':scope > .ct-drop')?.remove(); });
  list.addEventListener('drop', e => {
    if (ctDrag?.group !== group) return;
    e.preventDefault();
    e.stopPropagation();
    const mark = list.querySelector(':scope > .ct-drop');
    const idx = mark ? [...list.children].filter(c => c === mark || (c.dataset.id && !c.classList.contains('ct-dragging'))).indexOf(mark) : kids().length;
    mark?.remove();
    const id = ctDrag.id;
    ctDrag = null;
    onDrop(id, idx);
  });
}

// ── Struttura (tavola S2) ──
function strutturaTab(body, reload) {
  const ro = !D.can_admin;
  const pillars = () => [...D.pillars].sort(byPos);
  const kpisOf = pl => D.kpis.filter(k => (pl ? k.pillar_id === pl.id : !pillarOf(k))).sort(byPos);
  const funcs = () => [...D.functions].sort((a, b) => (a.kind === b.kind ? byPos(a, b) : a.kind === 'staff' ? -1 : 1));
  const remove = async (entity, row, what, extra = '') => {
    if (!await confirmDialog(`Eliminare ${what}?${extra}`, { ok: 'Elimina', danger: true })) return false;
    await del(`/api/strategy/${entity}/${row.id}`);
    await reload();
    return true;
  };
  const swap = async (entity, list, row, dir) => {
    const i = list.indexOf(row), j = i + dir;
    if (j < 0 || j >= list.length) return;
    const order = [...list];
    [order[i], order[j]] = [order[j], order[i]];
    await renumber(entity, order);
    draw();
  };
  const moveKpi = async (id, pl, idx) => {
    const k = kpiById(id);
    if (!k) return;
    if (k.pillar_id !== (pl?.id ?? null)) await save('kpis', k, { pillar_id: pl?.id ?? null });
    const target = kpisOf(pl).filter(x => x !== k);
    target.splice(idx, 0, k);
    const all = pillars().flatMap(p => (p === pl ? target : kpisOf(p).filter(x => x !== k)));
    await renumber('kpis', all.concat(kpisOf(null).filter(x => x !== k && !all.includes(x))));
    draw();
  };
  const moveArea = async (id, f, parent, idx) => {
    const a = areaById(id);
    if (!a) return;
    if (!parent && a.function_id !== f.id) await save('areas', a, { function_id: f.id });
    const sibs = (parent ? childrenOf(parent.id) : orderedMacros().filter(m => m.function_id === f.id)).filter(x => x !== a);
    sibs.splice(idx, 0, a);
    await renumber('areas', sibs);
    draw();
  };

  function pillarCol(pl, i, all) {
    const ks = kpisOf(pl);
    const color = pl?.color || '#BEBEBC';
    const colorIn = pl && !ro ? h('input.ct-color', { type: 'color', value: pl.color, 'aria-label': `Colore di ${pl.name}`, on: { change: async e => { await save('pillars', pl, { color: e.target.value }); draw(); } } }) : null;
    const list = h('div.ct-klist', ks.map(k => kpiCard(k, pl)),
      ro || !pl ? null : h('button.ct-addl.ct-end', { type: 'button', on: { click: async () => {
        const r = await post('/api/strategy/kpis', { year: YEAR, pillar_id: pl.id, letter: nextLetter() });
        await reload();
        document.querySelector(`[data-id="${r.id}"] .ct-kname`)?.focus();
      } } }, icon('plus', { size: 14 }), 'Aggiungi KPI a questo pilastro'));
    if (!ro) dropList(list, 'kpi', (id, idx) => moveKpi(id, pl, idx));
    return h('section.ct-pl',
      h('div.ct-plh', { style: { background: mix(color, 0.85) } },
        h('label.ct-dot', { style: { background: color }, title: colorIn ? 'Cambia colore' : null }, colorIn),
        pl ? edText(pl.name, v => save('pillars', pl, { name: v || pl.name }), { ro, cls: 'strong', label: 'Nome del pilastro' }) : h('span.strong', 'Senza pilastro'),
        h('span.ct-n', `${ks.length} KPI`),
        ro || !pl ? null : more(`Altre azioni sul pilastro ${pl.name}`, [
          { label: 'Descrizione', onClick: async () => { const v = await promptDialog('Descrizione del pilastro', { label: pl.name, value: pl.description || '' }); if (v != null) await save('pillars', pl, { description: v.trim() }); } },
          { label: 'Cambia colore', onClick: () => colorIn.click() },
          i > 0 ? { label: 'Sposta a sinistra', onClick: () => swap('pillars', all, pl, -1) } : null,
          i < all.length - 1 ? { label: 'Sposta a destra', onClick: () => swap('pillars', all, pl, 1) } : null,
          { label: 'Elimina il pilastro…', danger: true, onClick: () => deletePillar(pl) },
        ])),
      pl?.description ? h('p.ct-pdesc', pl.description) : null,
      list);
  }
  async function deletePillar(pl) {
    const ks = kpisOf(pl), others = pillars().filter(p => p !== pl);
    if (!ks.length) return remove('pillars', pl, `il pilastro «${pl.name}»`);
    const sel = h('select.select', { 'aria-label': 'Pilastro dove spostare i KPI' }, others.map(p => h('option', { value: String(p.id) }, p.name)), h('option', { value: '' }, 'Nessuno (restano senza pilastro)'));
    const m = modal({
      title: `Eliminare il pilastro «${pl.name}»?`,
      body: h('div.ct-form', h('p', `Ha ${ks.length === 1 ? '1 KPI' : `${ks.length} KPI`}: ${ks.map(k => k.letter).join(', ')}. Dove li sposto?`), sel),
      actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
        h('button.btn.btn-danger', { type: 'button', on: { click: async () => {
          const to = Number(sel.value) || null;
          for (const k of ks) await save('kpis', k, { pillar_id: to });
          await del(`/api/strategy/pillars/${pl.id}`);
          m.close();
          await reload();
        } } }, 'Sposta i KPI ed elimina')],
    });
  }
  function kpiCard(k, pl) {
    const dep = projectsOnKpi(k), color = pl?.color || '#BEBEBC';
    const item = h('div.ct-kc');
    const others = pillars().filter(p => p !== pl);
    item.append(
      ro ? h('span') : draggable(item, 'kpi', k.id),
      h('span.ct-kl', { style: { background: mix(color, 0.72), borderColor: color } }, ro ? k.letter : edText(k.letter, v => save('kpis', k, { letter: v.toUpperCase() }), { cls: 'ct-letter', label: 'Lettera del KPI', max: 4 })),
      h('div.ct-kb',
        h('div.ct-kt', edText(k.name, v => save('kpis', k, { name: v || k.name }), { ro, multi: true, cls: 'ct-kname', label: 'Nome del KPI' }),
          ro ? null : more(`Altre azioni sul KPI ${k.letter}`, [
            ...others.map(p => ({ label: `Sposta in «${p.name}»`, onClick: () => moveKpi(k.id, p, kpisOf(p).length) })),
            { label: 'Elimina il KPI…', danger: true, onClick: () => remove('kpis', k, `il KPI «${k.letter} · ${k.name}»`, dep ? ` È collegato a ${dep === 1 ? '1 progetto' : `${dep} progetti`}: lo perderanno.` : '') },
          ])),
        h('div.ct-tags',
          edTag('target', k.target, v => save('kpis', k, { target: v }), { ro, label: 'Target', max: 120 }),
          edTag('', k.owner, v => save('kpis', k, { owner: v }), { ro, list: 'ct-people', label: 'Owner', placeholder: 'owner', max: 120 }),
          h('span.ct-tag.ghost', dep ? `${dep} pr.` : 'ordinaria'))));
    return item;
  }
  function funcCard(f, i, list) {
    const macros = orderedMacros().filter(m => m.function_id === f.id);
    const colorIn = ro ? null : h('input.ct-color', { type: 'color', value: f.color, 'aria-label': `Colore di ${f.name}`, on: { change: async e => { await save('functions', f, { color: e.target.value }); draw(); } } });
    const alist = h('div.ct-alist', macros.map(m => areaItem(m, f)),
      ro ? null : h('button.ct-adda.ct-end', { type: 'button', on: { click: async () => { const r = await post('/api/strategy/areas', { year: YEAR, function_id: f.id, name: 'Nuova area' }); await reload(); document.querySelector(`[data-id="${r.id}"] input`)?.select(); } } }, '+ area'));
    if (!ro) dropList(alist, 'area', (id, idx) => moveArea(id, f, null, idx));
    return h('section.ct-fc', { style: { borderTopColor: f.color } },
      h('div.ct-fh', colorIn ? h('label.ct-dot.small', { style: { background: f.color }, title: 'Cambia colore' }, colorIn) : null,
        edText(f.name, v => save('functions', f, { name: v || f.name }), { ro, cls: 'strong', label: 'Nome della funzione' }),
        ro ? null : more(`Altre azioni su ${f.name}`, [
          { label: 'Cambia colore', onClick: () => colorIn.click() },
          { label: f.kind === 'staff' ? 'Diventa business unit' : 'Diventa funzione di staff', onClick: async () => { await save('functions', f, { kind: f.kind === 'staff' ? 'bu' : 'staff' }); draw(); } },
          i > 0 ? { label: 'Sposta a sinistra', onClick: () => swap('functions', list, f, -1) } : null,
          i < list.length - 1 ? { label: 'Sposta a destra', onClick: () => swap('functions', list, f, 1) } : null,
          { label: 'Elimina…', danger: true, onClick: () => remove('functions', f, `«${f.name}» con le sue aree`) },
        ])),
      edTag('sponsor', f.sponsor, v => save('functions', f, { sponsor: v }), { ro, list: 'ct-people', label: 'Sponsor', placeholder: 'da nominare', max: 120 }),
      alist);
  }
  function areaItem(a, f, parent = null) {
    const item = h('div.ct-ai', { class: parent ? 'sub' : '' });
    const kids = parent ? [] : childrenOf(a.id);
    const n = D.projects.filter(p => inArea(p, a.id)).length;
    const row = h('div.ct-arow', { title: a.sponsor ? `Sponsor dell’area: ${a.sponsor}` : '' },
      ro ? null : draggable(item, parent ? `sub-${parent.id}` : 'area', a.id),
      edText(a.name, v => save('areas', a, { name: v || a.name }), { ro, label: 'Nome dell’area' }),
      h('span.ct-an', n ? String(n) : '—'),
      ro ? null : more(`Altre azioni su ${a.name}`, [
        { label: a.sponsor ? 'Cambia lo sponsor dell’area' : 'Sponsor dell’area', onClick: async () => { const v = await promptDialog('Sponsor dell’area', { label: `Se manca vale quello di ${f.name}`, value: a.sponsor || '' }); if (v != null) { await save('areas', a, { sponsor: v.trim() }); draw(); } } },
        parent ? null : { label: 'Aggiungi una sotto area', onClick: async () => {
          if (!kids.length && n && !await confirmDialog(`«${a.name}» ha ${n === 1 ? '1 progetto' : `${n} progetti`}: passeranno alla nuova sotto area (poi puoi spostarli).`, { ok: 'Aggiungi la sotto area' })) return;
          const r = await post('/api/strategy/areas', { year: YEAR, parent_id: a.id });
          if (r.moved) toast(`${r.moved === 1 ? '1 progetto spostato' : `${r.moved} progetti spostati`} nella nuova sotto area`);
          await reload();
        } },
        { label: 'Elimina…', danger: true, onClick: () => remove('areas', a, kids.length ? `l’area «${a.name}» con le sue sotto aree` : `l’area «${a.name}»`, n ? ` Ha ${n === 1 ? '1 progetto' : `${n} progetti`}: resteranno senza area.` : '') },
      ]));
    item.append(row);
    if (kids.length) {
      const sl = h('div.ct-slist', kids.map(s => areaItem(s, f, a)));
      if (!ro) dropList(sl, `sub-${a.id}`, (id, idx) => moveArea(id, f, a, idx));
      item.append(sl);
    }
    return item;
  }
  function draw() {
    const pls = pillars(), fs = funcs();
    const orphans = kpisOf(null);
    const block = (title, kind) => {
      const list = fs.filter(f => f.kind === kind);
      return list.length ? [h('div.ct-blk', title), h('div.ct-fgrid', list.map((f, i) => funcCard(f, i, list)))] : null;
    };
    fill(body,
      h('section.card.ct-tn', h('div.ct-tnl', h('div.hk-eyebrow', 'True North'), h('span.muted.small', `Ambition ${YEAR}`)),
        edText(D.true_north, async v => { await patch('/api/strategy/year', { year: YEAR, true_north: v }); D.true_north = v; flashSaved(); }, { ro, multi: true, cls: 'ct-tn-in', label: 'True North', max: 1000 })),
      h('div.ct-sh', h('h2', 'Pilastri e KPI di livello 0'), ro || pls.length >= 5 ? (ro ? null : h('span.muted.small', 'Massimo 5 pilastri')) : h('button.btn', { type: 'button', on: { click: async () => { await post('/api/strategy/pillars', { year: YEAR }); await reload(); } } }, icon('plus'), 'Nuovo pilastro')),
      h('div.ct-plgrid', { style: { '--n': String(Math.max(1, pls.length + (orphans.length ? 1 : 0))) } }, pls.map((p, i) => pillarCol(p, i, pls)), orphans.length ? pillarCol(null, -1, pls) : null),
      h('div.ct-sh', h('h2', 'Funzioni e aree'), ro ? null : h('button.btn', { type: 'button', on: { click: async () => { await post('/api/strategy/functions', { year: YEAR }); await reload(); } } }, icon('plus'), 'Nuova funzione')),
      block('Funzioni di staff', 'staff'), block('Business unit', 'bu'));
  }
  draw();
}

// ── Progetti (tavola A2): per ogni funzione le sue aree; clic sull'area e si aprono i progetti ──
const ctOpen = new Set();
let ctProjFilter = 'tutti', ctProjQuery = '';
function projState(p) {
  const st = progressAt(p, D.today);
  if (p.status === 'concluso' || st.act >= 100) return { ...st, label: 'Concluso', cls: 'ok' };
  if (st.act >= st.exp) return { ...st, label: 'In linea', cls: 'ok' };
  if (st.exp - st.act <= 15) return { ...st, label: 'Un po’ indietro', cls: 'warn' };
  return { ...st, label: 'In ritardo', cls: 'ko', late: true };
}
function progettiTab(body) {
  const funcs = [...D.functions].sort((a, b) => (a.kind === b.kind ? byPos(a, b) : a.kind === 'staff' ? -1 : 1));
  if (!ctOpen.size) D.projects.filter(isMine).forEach(p => p.area_id && ctOpen.add(p.area_id));
  const chips = h('div.row.ct-chips');
  const search = h('input.ct-search', { type: 'search', placeholder: 'Cerca un progetto o una persona', 'aria-label': 'Cerca un progetto o una persona', value: ctProjQuery,
    on: { input: e => { ctProjQuery = e.target.value; draw(); } } });
  const grid = h('div.ct-pgrid');
  fill(body,
    h('div.ct-ptools', chips, h('div.row', h('span.ct-legend', h('i'), 'dove dovrebbe essere oggi'), search)),
    grid,
    h('p.muted.small.ct-foot', 'Clic su un’area per aprire i suoi progetti. Obiettivo, tappe e team si scrivono nell’A3.'));
  const match = p => {
    const q = ctProjQuery.trim().toLowerCase();
    if (q && !`${p.name} ${p.owner}`.toLowerCase().includes(q)) return false;
    if (ctProjFilter === 'miei') return isMine(p);
    if (ctProjFilter === 'ritardo') return Boolean(projState(p).late);
    return true;
  };
  const moveProject = async (id, area, idx) => {
    const p = D.projects.find(x => x.id === id);
    if (!p) return;
    if (p.area_id !== area.id) await save('projects', p, { area_id: area.id });
    const list = projectsOf(area.id).filter(x => x !== p);
    list.splice(idx, 0, p);
    await renumber('projects', list.filter(x => x.can_edit));
    ctOpen.add(area.id);
    draw();
  };
  function projCard(p, area) {
    const st = projState(p);
    const item = h('div.ct-pc');
    const others = orderedAreas().filter(a => a !== area);
    item.append(
      h('div.ct-pt', p.can_edit ? draggable(item, 'proj', p.id) : null,
        edText(p.name, v => save('projects', p, { name: v || p.name }), { ro: !p.can_edit, multi: true, cls: 'ct-pname', label: 'Nome del progetto' }),
        more(`Altre azioni su ${p.name}`, [
          { label: 'Apri l’A3', onClick: () => { location.hash = `#/strategy/a3/${p.id}`; } },
          p.can_edit ? { label: 'Sposta in un’altra area…', onClick: async () => {
            const sel = h('select.select', { 'aria-label': 'Area' }, others.map(a => h('option', { value: String(a.id) }, `${funcById(a.function_id)?.name || ''} · ${areaLabel(a)}`)));
            const m = modal({ title: `Spostare «${p.name}»?`, body: h('div.ct-form', h('p', 'In quale area?'), sel),
              actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
                h('button.btn.btn-primary', { type: 'button', on: { click: async () => { const a = areaById(Number(sel.value)); m.close(); await moveProject(p.id, a, projectsOf(a.id).length); } } }, 'Sposta')] });
          } } : null,
          D.can_admin ? { label: 'Elimina il progetto…', danger: true, onClick: async () => {
            if (!await confirmDialog(`Eliminare il progetto «${p.name}» con il suo A3?`, { ok: 'Elimina', danger: true })) return;
            await del(`/api/strategy/projects/${p.id}`); await load(); draw();
          } } : null,
        ])),
      h('div.ct-tags', edTag('', p.owner, v => save('projects', p, { owner: v }), { ro: !p.can_edit, list: 'ct-people', label: 'Owner', placeholder: 'owner', max: 120 })),
      h('div.ct-bar2', { title: `${st.act}% fatto, atteso oggi ${st.exp}%` }, h('i', { class: st.cls, style: { width: `${Math.min(100, st.act)}%` } }), h('b', { style: { left: `${Math.min(100, st.exp)}%` } })),
      h('div.ct-st', h('span', { class: st.cls }, st.label), h('span', `${st.act}% · atteso ${st.exp}%`)),
      h('div.ct-pf', kpiLetters(p), h('a.ct-a3', { href: `#/strategy/a3/${p.id}` }, 'Apri l’A3 →')));
    return item;
  }
  // i KPI che il progetto muove, solo le lettere (il nome al passaggio del mouse); «+» apre l'elenco per collegarne altri
  function kpiLetters(p) {
    const box = h('span.ct-kls');
    const drawK = () => fill(box, p.kpi_ids.map(kpiById).filter(Boolean).map(k => {
      const c = pillarOf(k)?.color || '#8A8A8A';
      return h('span.ct-kl.small', { style: { background: mix(c, 0.72), borderColor: c }, title: `${k.letter} · ${k.name} · target ${k.target}` }, k.letter);
    }), p.can_edit ? h('button.ct-kl.small.add', { type: 'button', title: 'Collega un KPI', 'aria-label': 'Collega un KPI', on: { click: () => openKpiPicker(p, async ids => { await save('projects', p, { kpi_ids: ids }); drawK(); }) } }, '+') : null,
    !p.kpi_ids.length && !p.can_edit ? h('span.muted.small', 'nessun KPI') : null);
    drawK();
    return box;
  }
  function areaRow(a, f, ps) {
    const open = ctOpen.has(a.id) || (Boolean(ctProjQuery.trim() || ctProjFilter !== 'tutti') && ps.length > 0);
    const canOpen = ps.length > 0 || D.can_admin;
    const row = h('button.ct-arow2', { type: 'button', class: open ? 'on' : '', 'aria-expanded': String(open), disabled: !canOpen,
      on: { click: () => { if (ctOpen.has(a.id)) ctOpen.delete(a.id); else ctOpen.add(a.id); draw(); } } },
    icon('chevron-right', { size: 14 }), h('span.ct-aname', areaLabel(a)),
    h('span.ct-dots', ps.map(p => h('i', { class: projState(p).cls }))), h('span.ct-an', ps.length ? String(ps.length) : '—'));
    if (!open) return row;
    const list = h('div.ct-abody', ps.map(p => projCard(p, a)),
      D.can_admin ? h('button.ct-addl.ct-end', { type: 'button', on: { click: () => newA3Dialog({ funcId: f.id, areaId: a.id }) } }, icon('plus', { size: 14 }), `Progetto in ${a.name}`) : null);
    dropList(list, 'proj', (id, idx) => moveProject(id, a, idx));
    return [row, list];
  }
  function draw() {
    const vis = D.projects.filter(match);
    fill(chips, [['tutti', 'Tutti', D.projects.length], ['miei', 'I miei', D.projects.filter(isMine).length], ['ritardo', 'In ritardo', D.projects.filter(p => projState(p).late).length]]
      .map(([k, l, n]) => h('button.ct-chip', { type: 'button', class: ctProjFilter === k ? 'on' : '', 'aria-pressed': String(ctProjFilter === k), on: { click: () => { ctProjFilter = k; draw(); } } }, l, h('span', String(n)))));
    const filtering = Boolean(ctProjQuery.trim() || ctProjFilter !== 'tutti');
    fill(grid, funcs.map(f => {
      const areas = orderedAreas().filter(a => a.function_id === f.id);
      const all = vis.filter(p => areas.some(a => a.id === p.area_id));
      if (filtering && !all.length) return null;
      return h('section.ct-fn', { style: { borderTopColor: f.color } },
        h('div.ct-fnh', h('span', f.name), h('span.muted.small', all.length === 1 ? '1 progetto' : all.length ? `${all.length} progetti` : 'nessun progetto')),
        areas.map(a => { const ps = vis.filter(p => p.area_id === a.id).sort(byPos); return filtering && !ps.length ? null : areaRow(a, f, ps); }));
    }),
    (() => { const lost = vis.filter(p => !areaById(p.area_id)); return lost.length ? h('section.ct-fn', h('div.ct-fnh', h('span', 'Senza area')), h('div.ct-abody', lost.map(p => projCard(p, null)))) : null; })());
    if (filtering && !grid.children.length) fill(grid, h('p.muted', 'Nessun progetto con questi filtri.'));
  }
  draw();
}

// ── Valori dei KPI (tavola B2): il mese da scrivere in alto, i miei KPI con una casella sola, gli altri da leggere ──
const MONTH_NAMES = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
// il mese che l'owner scrive: fino al 10 quello appena finito, poi quello in corso (lo stesso controllo è sul server)
function monthToWrite() {
  const [y, m, d] = D.today.split('-').map(Number);
  const cur = { y, m: m - 1 }, prev = m === 1 ? { y: y - 1, m: 11 } : { y, m: m - 2 };
  const pick = d <= 10 ? prev : cur;
  return pick.y === YEAR ? pick.m : null;
}
const monthOpenNow = i => {
  const [y, m, d] = D.today.split('-').map(Number);
  const cur = (y - YEAR) * 12 + (m - 1);
  return cur === i || (cur === i + 1 && d <= 10);
};
const kpiNum = v => { const n = parseFloat(String(v ?? '').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
const lowerIsBetter = k => /^\s*(≤|<|<=|0\s*$)/.test(k.target || '');
let lastYearKpis = { year: null, list: [] };
function valoriTab(body) {
  const tm = monthToWrite();
  let month = tm ?? (D.today.slice(0, 4) > String(YEAR) ? 11 : Number(D.today.slice(5, 7)) - 1);
  const mineK = D.kpis.filter(k => surname(k.owner) && surname(k.owner) === surname(store.me?.name)).sort(byPos);
  const top = h('div.ct-todo');
  const mineGrid = h('div.ct-vgrid');
  const allGrid = h('div.ct-vgrid');
  const val = (k, i) => String((k.monthly || [])[i] ?? '').trim();
  const canWrite = (k, i) => D.can_admin || (k.can_write && monthOpenNow(i));
  async function write(k, i, value) {
    const r = await patch(`/api/strategy/kpis/${k.id}/month`, { year: YEAR, month: i, value });
    Object.assign(k, r);
    flashSaved();
  }
  const ly = k => lastYearKpis.year === YEAR - 1 ? lastYearKpis.list.find(x => x.letter === k.letter) : null;
  if (lastYearKpis.year !== YEAR - 1 && (YEARS || []).some(y => y.year === YEAR - 1)) {
    get(`/api/strategy?year=${YEAR - 1}`, { quiet: true }).then(d => { lastYearKpis = { year: YEAR - 1, list: d.kpis }; draw(); }).catch(() => {});
  }
  function chart(k, color) {
    const nums = Array.from({ length: 12 }, (_, i) => kpiNum(val(k, i)));
    const tg = kpiNum(k.target);
    const vals = nums.filter(x => x !== null).concat(tg ?? []);
    const mx = Math.max(...vals, 1), mn = Math.min(...vals, 0);
    const X = i => (i + 0.5) * 20, Y = v => 50 - ((v - mn) / ((mx - mn) || 1)) * 44;
    const pts = nums.map((v, i) => (v === null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).filter(Boolean).join(' ');
    const svg = svgEl('svg', { viewBox: '0 0 240 56', width: '100%', height: '56', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      tg !== null ? svgEl('line', { x1: 0, x2: 240, y1: Y(tg).toFixed(1), y2: Y(tg).toFixed(1), stroke: 'var(--line, #BEBEBC)', 'stroke-dasharray': '3 3' }) : '',
      pts ? svgEl('polyline', { points: pts, fill: 'none', stroke: color, 'stroke-width': '2.2', 'stroke-linejoin': 'round' }) : '');
    const months = h('div.ct-mo', MONTHS.map((m, i) => {
      const ok = canWrite(k, i);
      return h('button', { type: 'button', class: [i === month ? 'now' : '', val(k, i) ? 'has' : ''].join(' '), disabled: !ok, title: `${MONTH_NAMES[i]}: ${val(k, i) || 'vuoto'}${ok ? ' · clic per correggere' : ''}`,
        on: { click: async () => { const v = await promptDialog(`${k.letter} · ${MONTH_NAMES[i]} ${YEAR}`, { label: k.name, value: val(k, i) }); if (v != null) { await write(k, i, v.trim()); draw(); } } } }, m.slice(0, 1));
    }));
    return h('div.ct-chart', svg, months);
  }
  function myCard(k) {
    const pl = pillarOf(k), color = pl?.color || '#8A8A8A';
    const v = val(k, month), ok = canWrite(k, month), done = Boolean(v);
    const input = h('input.ct-big', { value: v, placeholder: ok ? 'scrivi il valore' : 'mese chiuso', disabled: !ok, maxlength: 30, 'aria-label': `${k.name}, ${MONTH_NAMES[month]}`,
      on: { keydown: e => { if (e.key === 'Enter') e.target.blur(); }, change: async e => { try { await write(k, month, e.target.value.trim()); draw(); } catch { e.target.value = v; } } } });
    const prevV = month > 0 ? val(k, month - 1) : '';
    const l = ly(k);
    return h('section.ct-mk', { class: done ? 'done' : '' },
      h('div.ct-mkh', h('span.ct-kl', { style: { background: mix(color, 0.72), borderColor: color } }, k.letter),
        h('div.grow', h('div.ct-mkn', k.name), h('div.muted.small', `${pl?.name || 'Senza pilastro'} · target ${k.target || '—'}`)),
        done ? h('span.ct-done', icon('check', { size: 14 }), 'Fatto') : null),
      h('label.ct-bigl', h('span.muted.small', MONTH_NAMES[month][0].toUpperCase() + MONTH_NAMES[month].slice(1)), input),
      h('div.ct-cmp', h('div', h('span', month > 0 ? MONTH_NAMES[month - 1] : '—'), h('b', prevV || '—')),
        h('div', h('span', `${MONTH_NAMES[month]} ${YEAR - 1}`), h('b', l ? String((l.monthly || [])[month] || '—') : '—')),
        h('div', h('span', 'Target'), h('b', k.target || '—'))),
      chart(k, color),
      h('p.muted.small', 'Un mese sbagliato? Clic sulla sua lettera sotto il grafico.'));
  }
  function tile(k, pl) {
    const color = pl?.color || '#8A8A8A';
    const filled = (k.monthly || []).map((x, i) => [String(x ?? '').trim(), i]).filter(([x]) => x);
    const [last, li] = filled[filled.length - 1] || ['', -1];
    const prev = filled.length > 1 ? filled[filled.length - 2][0] : null;
    const d = prev !== null && kpiNum(last) !== null && kpiNum(prev) !== null ? kpiNum(last) - kpiNum(prev) : 0;
    const good = lowerIsBetter(k) ? d < 0 : d > 0;
    const missing = tm !== null && !val(k, tm);
    return h('button.ct-tile', { type: 'button', on: { click: () => monthsDialog(k) } },
      h('span.ct-kl', { style: { background: mix(color, 0.72), borderColor: color } }, k.letter),
      h('span.ct-tm', h('span.ct-tn2', k.name), h('span.muted.small', k.owner || 'owner da assegnare', missing ? h('span.ct-wait', `${MONTH_NAMES[tm]} da scrivere`) : null)),
      h('span.ct-tv', h('b', last || '—'), li >= 0 ? h('span.small', h('i', { class: d === 0 ? '' : good ? 'up' : 'down' }, d === 0 ? '=' : d > 0 ? '▲' : '▼'), ` ${MONTHS[li].toLowerCase()}`) : null));
  }
  function monthsDialog(k) {
    const rows = MONTHS.map((m, i) => {
      const ok = canWrite(k, i);
      return h('label.ct-mrow', h('span', MONTH_NAMES[i]), ok
        ? h('input.input', { value: val(k, i), maxlength: 30, on: { change: e => write(k, i, e.target.value.trim()).then(draw).catch(() => { e.target.value = val(k, i); }) } })
        : h('b', val(k, i) || '—'));
    });
    const m = modal({ title: `${k.letter} · ${k.name}`, body: h('div.ct-form', h('p.muted.small', `Owner ${k.owner || 'da assegnare'} · target ${k.target || '—'}`), h('div.ct-months', rows)),
      actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Fatto')] });
  }
  function allMonthsDialog() {
    const table = h('table.hk-grid', h('thead', h('tr', h('th', 'KPI'), MONTHS.map(m => h('th', m)))),
      h('tbody', [...D.kpis].sort(byPos).map(k => h('tr', h('td', h('b', k.letter), ` ${k.name}`),
        MONTHS.map((mm, i) => h('td.num', h('input.hk-in.center', { value: val(k, i), placeholder: '·', 'aria-label': `${k.name}, ${mm}`,
          on: { change: e => write(k, i, e.target.value.trim()).then(draw).catch(() => { e.target.value = val(k, i); }) } })))))));
    modal({ title: `Tutti i mesi ${YEAR}`, wide: true, body: h('div.hk-gcard', table) });
  }
  function draw() {
    const done = mineK.filter(k => val(k, month)).length, tot = mineK.length;
    const C = 2 * Math.PI * 15;
    const sel = h('select.ct-msel', { 'aria-label': 'Mese', on: { change: e => { month = Number(e.target.value); draw(); } } },
      MONTHS.map((m, i) => h('option', { value: String(i), selected: i === month }, `${MONTH_NAMES[i]} ${YEAR}`)));
    fill(top, tot
      ? [svgEl('svg', { class: 'ct-ring', viewBox: '0 0 36 36', 'aria-hidden': 'true' },
          svgEl('circle', { cx: 18, cy: 18, r: 15, fill: 'none', stroke: '#FFD9B5', 'stroke-width': 4 }),
          svgEl('circle', { cx: 18, cy: 18, r: 15, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-dasharray': `${(C * done / tot).toFixed(1)} ${C.toFixed(1)}`, transform: 'rotate(-90 18 18)' }),
          svgEl('text', { x: 18, y: 22, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, fill: 'currentColor' }, `${done}/${tot}`)),
        h('div.grow', h('div.ct-todo-t', done < tot ? `${MONTH_NAMES[month][0].toUpperCase()}${MONTH_NAMES[month].slice(1)}: ti ${tot - done === 1 ? 'manca 1 KPI' : `mancano ${tot - done} KPI`} da scrivere` : `${MONTH_NAMES[month][0].toUpperCase()}${MONTH_NAMES[month].slice(1)}: hai scritto tutto`),
          h('div.muted.small', tm === month
            ? ['Scrivi il numero nella casella arancione e premi Invio: si salva da solo. Hai tempo fino al ', h('b', `10 ${MONTH_NAMES[(tm + 1) % 12]}`), '; poi il mese si chiude e lo correggono gli amministratori.']
            : D.can_admin ? 'Da amministratore puoi correggere anche i mesi chiusi.' : 'Questo mese è chiuso: per correggerlo chiedi a un amministratore.'))]
      : [h('div.grow', h('div.ct-todo-t', 'Non sei owner di nessun KPI'), h('div.muted.small', D.can_admin ? 'Da amministratore puoi scrivere ogni valore: clic su un riquadro, o «Tutti i mesi».' : 'Qui sotto i KPI dell’Hoshin con l’ultimo valore.'))],
    h('span.muted.small', 'Valori di ', sel));
    fill(mineGrid, mineK.map(myCard));
    const pls = [...D.pillars].sort(byPos);
    fill(allGrid, pls.map(pl => h('div.ct-vcol', h('div.ct-blk', h('i', { style: { background: pl.color } }), pl.name), D.kpis.filter(k => k.pillar_id === pl.id).sort(byPos).map(k => tile(k, pl)))));
  }
  fill(body, top,
    mineK.length ? [h('div.ct-sh', h('h2', 'I tuoi KPI'), h('span.muted.small', `Sei owner di ${mineK.length === 1 ? '1 KPI' : `${mineK.length} KPI`}`)), mineGrid] : null,
    h('div.ct-sh', h('h2', 'Tutti i KPI'), h('div.row', h('span.muted.small', 'Solo da leggere · clic = i 12 mesi'), D.can_admin ? h('button.btn', { type: 'button', on: { click: allMonthsDialog } }, icon('table-2'), 'Tutti i mesi') : null)),
    allGrid);
  draw();
}

function nextLetter() {
  const used = new Set(D.kpis.map(k => k.letter));
  return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find(l => !used.has(l)) || '';
}

// ═══ A3 ═════════════════════════════════════════════════════════════════════════════════════════
// A3 dei progetti: prima le funzioni (staff e BU) con i loro numeri, poi con un clic gli A3 di quella funzione,
// filtrabili per area. La scelta resta nell'indirizzo (#/strategy/a3?f=…&a=…), così «indietro» funziona.
const progressBar = (act, exp) => h('span.hk-bar', h('span', { class: act >= exp ? 'ok' : 'ko', style: { width: `${act}%` } }), h('i', { style: { left: `${exp}%` } }));
function funcStats(f) {
  const ps = D.projects.filter(p => areaById(p.area_id)?.function_id === f.id);
  const st = ps.map(p => progressAt(p, D.today));
  const avg = key => (st.length ? Math.round(st.reduce((s, x) => s + x[key], 0) / st.length) : 0);
  return { ps, n: ps.length, ok: st.filter(x => x.ok).length, act: avg('act'), exp: avg('exp') };
}
// «Nuovo A3» (ALM2-118, tavola 5 del canvas «Controproposte usabilità», 30/11): una finestra guidata invece della griglia
// di Gestione. Aree e KPI sono dell'anno scelto; gli anni sono quelli con un Hoshin Kanri aperto, dall'anno in corso in
// avanti (un anno nuovo compare da solo quando si crea il suo Hoshin). Lo sponsor sta su area/funzione: qui si vede soltanto.
function a3Options(dd) {
  const fn = id => dd.functions.find(f => f.id === id);
  const fpos = f => (f ? (f.kind === 'staff' ? 0 : 1000) + f.position : 9999);
  const kids = id => dd.areas.filter(a => a.parent_id === id).sort(byPos);
  return dd.areas.filter(a => !a.parent_id).sort((a, b) => fpos(fn(a.function_id)) - fpos(fn(b.function_id)) || byPos(a, b))
    .flatMap(m => (kids(m.id).length ? kids(m.id) : [m]).map(a => ({ a, m, f: fn(m.function_id) })));
}
const newA3Button = (funcId, areaId) => h('button.btn.btn-primary', { type: 'button', on: { click: () => newA3Dialog({ funcId, areaId }) } }, icon('plus'), 'Nuovo A3');
function newA3Dialog({ funcId = null, areaId = null } = {}) {
  const thisYear = Number(D.today.slice(0, 4));
  const years = [...new Set((YEARS || []).map(y => y.year).concat(YEAR))].filter(y => y >= Math.min(thisYear, YEAR)).sort();
  const cache = { [YEAR]: D };
  const name = h('input.input', { autofocus: true, maxlength: 300, placeholder: 'Es. Impianti FV su capannoni industriali' });
  const owner = h('input.input', { list: 'a3n-people', maxlength: 120, placeholder: 'Cerca una persona…' });
  const people = h('datalist#a3n-people', store.users.filter(u => u.name && u.active !== false).map(u => h('option', { value: u.name })));
  const area = h('select.select', { 'aria-label': 'Area' });
  const kpi = h('select.select', { 'aria-label': 'KPI' });
  const target = h('input.input', { maxlength: 300, placeholder: 'Es. 5 MW installati' });
  const year = h('select.select', { 'aria-label': 'Anno' }, years.map(y => h('option', { value: String(y), selected: y === YEAR }, String(y))));
  const sponsor = h('p.a3n-sponsor');
  const err = h('p.a3n-err', { role: 'alert' });
  let opts = [];
  const showSponsor = () => {
    const o = opts.find(x => String(x.a.id) === area.value);
    const who = o && (o.a.sponsor || o.m.sponsor || o.f?.sponsor);
    fill(sponsor, !o ? '' : who ? ['Sponsor: ', h('b', who)] : h('span.a3n-todo', 'Sponsor da nominare: lo nomina un amministratore in Contenuti › Struttura'));
  };
  const fillYear = async () => {
    const y = Number(year.value);
    if (!cache[y]) cache[y] = await get(`/api/strategy?year=${y}`);
    const dd = cache[y];
    const prev = Number(area.value) || areaId;
    opts = a3Options(dd);
    const pick = opts.find(o => o.a.id === prev || o.m.id === prev) || opts.find(o => o.f?.id === funcId);
    fill(area, h('option', { value: '' }, 'Scegli l’area'), opts.map(o => h('option', { value: String(o.a.id), selected: o === pick },
      `${o.f?.name || ''} · ${o.a === o.m ? o.a.name : `${o.m.name} › ${o.a.name}`}`)));
    fill(kpi, h('option', { value: '' }, 'Nessun KPI per ora'), [...dd.kpis].sort((a, b) => a.letter.localeCompare(b.letter)).map(k => h('option', { value: String(k.id) }, `${k.letter} · ${k.name}`)));
    showSponsor();
  };
  area.addEventListener('change', showSponsor);
  year.addEventListener('change', () => fillYear().catch(() => {}));
  const field = (label, el, ...more) => h('label.field', h('span', label), el, ...more);
  const create = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const miss = [!name.value.trim() && 'il nome', !area.value && 'l’area', !owner.value.trim() && 'l’owner'].filter(Boolean);
    if (miss.length) return fill(err, `${miss.length > 1 ? 'Mancano' : 'Manca'} ${miss.join(', ').replace(/, ([^,]*)$/, ' e $1')}.`);
    create.disabled = true;
    try {
      const y = Number(year.value);
      const r = await post('/api/strategy/projects', { year: y, name: name.value.trim(), owner: owner.value.trim(), area_id: Number(area.value),
        kpi_ids: kpi.value ? [Number(kpi.value)] : [], target: target.value.trim() });
      m.close();
      YEAR = y;
      try { localStorage.setItem(YEAR_KEY, String(YEAR)); } catch { /* niente */ }
      toast('A3 creato');
      location.hash = `#/strategy/a3/${r.id}?y=${y}`;
    } catch { create.disabled = false; }
  } } }, 'Crea A3');
  const m = modal({
    title: h('div', h('div.hk-eyebrow', 'Alma Strategy'), h('h2', 'Nuovo ', h('b', 'A3'))),
    body: h('div.a3n',
      field('Nome', name),
      h('div.a3n-two', field('Area', area), field('Owner', owner, people)),
      h('div.a3n-kpi', field('KPI', kpi), field('Target', target)),
      field('Anno', year, h('small.muted', 'Gli anni con un Hoshin Kanri aperto. Quello nuovo compare quando si crea.')),
      sponsor, err),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), create],
  });
  m.box.addEventListener('input', () => fill(err));
  fillYear().catch(() => {});
}

function a3List(container) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const sel = D.functions.find(f => f.id === Number(params.get('f')));
  const areaSel = Number(params.get('a')) || null;
  const go = (f, a) => { location.hash = `#/strategy/a3${f ? `?f=${f}${a ? `&a=${a}` : ''}` : ''}`; };
  const colors = areaColors();
  const card = f => {
    const s = funcStats(f);
    return h('button.a3f-card', { type: 'button', class: s.n ? '' : 'empty', style: { borderTopColor: f.color }, on: { click: () => go(f.id) } },
      h('span.a3f-top', h('strong', f.name), h('span.a3f-n', String(s.n))),
      h('span.a3f-sub', `sponsor ${f.sponsor || '—'} · ${s.n === 1 ? '1 A3' : `${s.n} A3`}`),
      h('span.a3f-pills', h('span.hk-status.ok', `${s.ok} in linea`), h('span.hk-status', { class: s.n - s.ok ? 'ko' : 'muted' }, `${s.n - s.ok} in ritardo`)),
      h('span.hk-prog', progressBar(s.act, s.exp), s.n ? `${s.act}% / ${s.exp}%` : '—'));
  };
  const crumb = h('nav.a3f-crumb', { 'aria-label': 'Percorso' },
    sel ? h('a', { href: '#/strategy/a3' }, 'Tutte le funzioni') : h('b', 'Tutte le funzioni'),
    sel ? [h('span', '/'), h('b', sel.name)] : null);
  if (!sel) {
    const kind = k => D.functions.filter(f => f.kind === k).sort((a, b) => a.position - b.position);
    return fill(container, head('A3 dei progetti', D.can_admin ? newA3Button() : null), crumb,
      h('div.a3f-label', 'Funzioni di staff'), h('div.a3f-grid', kind('staff').map(card)),
      h('div.a3f-label', 'Business unit'), h('div.a3f-grid', kind('bu').map(card)),
      yearEnding() && D.projects.some(undecided) ? h('section.hk-card.hk-carry-list',
        h('strong', `Fine ${YEAR}: ${D.projects.filter(undecided).length} A3 da decidere`), h('span.muted.small', 'Per ognuno: si chiude, prosegue fuori dall’Hoshin Kanri o entra nel nuovo anno. Si decide dalla pagina dell’A3.'),
        h('div.hk-carry-links', D.projects.filter(undecided).map(p => h('a.pill', { href: `#/strategy/a3/${p.id}` }, p.name)))) : null,
      D.outside?.length ? [h('div.a3f-label', `Proseguono nel ${YEAR} fuori dall’Hoshin Kanri`),
        h('div.hk-carry-links', D.outside.map(p => h('a.pill', { href: `#/strategy/a3/${p.id}?y=${p.year}` }, `${p.name} · ${p.owner || ''}`)))] : null,
      h('p.muted.small', 'La barra è l’avanzamento medio degli A3 della funzione, la tacca l’atteso a oggi. Le funzioni senza A3 sono sbiadite.'));
  }
  const s = funcStats(sel);
  const areas = orderedMacros().filter(a => a.function_id === sel.id);
  const list = s.ps.filter(p => !areaSel || inArea(p, areaSel));
  fill(container, head(`A3 · ${sel.name}`, D.can_admin ? newA3Button(sel.id, areaSel) : null), crumb,
    h('div.row.wrap.a3f-areas', [{ id: null, name: 'Tutte le aree' }, ...areas].map(a => {
      const n = a.id ? s.ps.filter(p => inArea(p, a.id)).length : s.n;
      return h('button.hk-chip', { type: 'button', class: areaSel === a.id ? 'on' : '', 'aria-pressed': String(areaSel === a.id), on: { click: () => go(sel.id, a.id) } }, a.name, h('span.a3f-cn', ` ${n}`));
    })),
    list.length ? h('div.hk-a3grid', list.map(p => {
      const st = progressAt(p, D.today), a = areaById(p.area_id);
      return h('a.hk-a3card', { href: `#/strategy/a3/${p.id}`, style: { borderTopColor: colors[a?.id] } },
        h('span.hk-eyebrow', areaLabel(a)), h('strong', p.name), h('span.muted', p.owner),
        h('div.kp-chips', p.kpi_ids.map(kid => kpiChip(kpiById(kid), { small: true }))),
        h('span.hk-prog', progressBar(st.act, st.exp), `${st.act}% / ${st.exp}%`));
    })) : h('div.card.empty', 'Nessun A3 per questa funzione.'));
}

// ═══ Dashboard degli A3: tutto calcolato dalle contromisure ════════════════════════════════════════
function dashboardPage(container) {
  let fsel = null;
  const today = D.today, todayD = new Date(`${today}T00:00:00Z`);
  const in30 = new Date(todayD.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const funcOfP = p => funcById(areaById(p.area_id)?.function_id);
  const st = new Map(D.projects.map(p => [p.id, progressAt(p, today)]));
  const body = h('div');
  fill(container, head('Dashboard degli A3', h('span.muted.small', 'Calcolata dalle contromisure degli A3')), body);
  function draw() {
    const ps = D.projects.filter(p => !fsel || funcOfP(p)?.id === fsel);
    const avg = key => (ps.length ? Math.round(ps.reduce((s, p) => s + st.get(p.id)[key], 0) / ps.length) : 0);
    const ok = ps.filter(p => st.get(p.id).ok).length;
    const tasks = ps.flatMap(p => p.tasks.map(t => ({ ...t, p })));
    const overdue = tasks.filter(t => !t.closed_date && t.due_date && t.due_date < today);
    const soon = tasks.filter(t => !t.closed_date && t.due_date && t.due_date >= today && t.due_date <= in30);
    const lateClosed = tasks.filter(t => t.closed_date && t.due_date && t.closed_date > t.due_date).length;
    const badWeights = ps.filter(p => p.tasks.reduce((s, t) => s + t.weight, 0) !== 100).length;
    const covered = D.kpis.filter(k => ps.some(p => p.kpi_ids.includes(k.id))).length;
    const stat = (label, value, cls) => h('div.hk-stat', h('span', label), h('strong', { class: cls || '' }, value));
    // per funzione
    const funcs = D.functions.map(f => ({ f, s: funcStats(f) })).filter(x => x.s.n);
    // andamento dell'anno: media di reale e atteso a fine mese
    const months = Array.from({ length: 12 }, (_, m) => monthEnd(YEAR, m));
    const series = months.map(end => {
      const at = end > today ? today : end;
      return { act: ps.length ? ps.reduce((s, p) => s + progressAt(p, at).act, 0) / ps.length : 0, exp: ps.length ? ps.reduce((s, p) => s + progressAt(p, end).exp, 0) / ps.length : 0, past: end <= today || end.slice(0, 7) === today.slice(0, 7) };
    });
    const W = 720, H = 150, x = i => 30 + i * (W - 50) / 11, y = v => H - 18 - v / 100 * (H - 34);
    const line = pts => pts.map((pt, i) => `${i ? 'L' : 'M'}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(' ');
    const actPts = series.map((s2, i) => [x(i), y(s2.act), s2.past]).filter(pt => pt[2]);
    const chart = svgEl('svg', { width: '100%', height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Avanzamento medio mese per mese, reale e atteso' },
      ...[0, 50, 100].map(v => svgEl('path', { d: `M30,${y(v)} H${W - 20}`, stroke: v ? '#F1F0EC' : '#DCDCDA' })),
      svgEl('path', { d: line(series.map((s2, i) => [x(i), y(s2.exp)])), fill: 'none', stroke: '#8A8A8A', 'stroke-width': 2, 'stroke-dasharray': '5 4' }),
      actPts.length ? svgEl('path', { d: line(actPts), fill: 'none', stroke: '#FF8A26', 'stroke-width': 3 }) : svgEl('g'),
      ...MONTHS.map((m, i) => svgEl('text', { x: x(i) - 8, y: H - 2, 'font-size': 10, fill: '#6B6B6B' }, m)));
    const late = ps.map(p => ({ p, s: st.get(p.id) })).filter(x => !x.s.ok).sort((a, b) => (b.s.exp - b.s.act) - (a.s.exp - a.s.act)).slice(0, 6);
    const due = [...overdue, ...soon].sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 8);
    fill(body,
      h('div.hk-stats.pm-tiles', stat('A3 attivi', String(ps.length)), stat('In linea con il piano', `${ok}${ps.length ? ` · ${Math.round(ok / ps.length * 100)}%` : ''}`, 'ok'),
        stat('Avanzamento medio', `${avg('act')}% su ${avg('exp')}% atteso`), stat('Contromisure scadute e aperte', String(overdue.length), overdue.length ? 'ko' : ''),
        stat('In scadenza nei prossimi 30 giorni', String(soon.length))),
      h('div.a3d-grid',
        h('section.hk-card',
          h('div.row.spread', h('h2.pm-h', 'Avanzamento per funzione'), fsel ? h('button.btn.btn-ghost', { type: 'button', on: { click: () => { fsel = null; draw(); } } }, 'Tutte le funzioni') : h('span.muted.small', 'clicca una funzione per filtrare')),
          funcs.map(({ f, s }) => h('button.a3d-func', { type: 'button', class: fsel === f.id ? 'on' : '', on: { click: () => { fsel = fsel === f.id ? null : f.id; draw(); } } },
            h('span.a3d-fn', h('i', { style: { background: f.color } }), f.name), h('span.a3d-bar', progressBar(s.act, s.exp)),
            h('b', { class: s.act >= s.exp ? 'ok' : 'ko' }, `${s.act}%`, h('small', ` / ${s.exp}`)), h('span.muted.small', `${s.n} A3`))),
          h('h3.a3d-h3', 'Andamento dell’anno · media degli A3', fsel ? ` di ${funcById(fsel).name}` : ''),
          chart,
          h('div.a3d-legend', h('span', h('i.act'), 'reale'), h('span', h('i.exp'), 'atteso'))),
        h('div.a3d-side',
          h('section.hk-card', h('h2.pm-h', 'A3 più indietro'),
            late.length ? late.map(x => h('a.a3d-line', { href: `#/strategy/a3/${x.p.id}` }, h('span', h('strong', x.p.name), h('small', `${funcOfP(x.p)?.name || ''} · ${x.p.owner}`)), h('span.hk-status.ko', `−${x.s.exp - x.s.act} punti`)))
              : h('p.muted', 'Tutti gli A3 sono in linea.')),
          h('section.hk-card', h('h2.pm-h', 'Contromisure in scadenza'),
            due.length ? due.map(t => h('a.a3d-line.due', { href: `#/strategy/a3/${t.p.id}` }, h('span.a3d-date', { class: t.due_date < today ? 'ko' : '' }, t.due_date < today ? 'scaduta' : itDate(t.due_date).slice(0, 5)),
              h('span', h('span', t.activity), h('small', t.p.name)))) : h('p.muted', 'Niente in scadenza nei prossimi 30 giorni.')),
          h('section.hk-card.a3d-mini', h('div', h('span', 'KPI coperti da A3'), h('b', `${covered} su ${D.kpis.length}`)), h('div', h('span', 'Chiuse in ritardo'), h('b', String(lateClosed))), h('div', h('span', 'Pesi non a 100%'), h('b', { class: badWeights ? 'ko' : '' }, String(badWeights)))))));
  }
  draw();
}

// L'A3 è la scheda di un progetto di Alma Planner (come un'opportunità di Alma Energy): il tab «A3» con il format
// Almacis, e poi Gantt, Ticket (le contromisure), Documenti, Email, Incontri, Note e Membri del progetto.
async function a3Page(container, id) {
  let p = D.projects.find(x => x.id === id);
  if (!p) return fill(container, h('div.card.empty', 'A3 non trovato. ', h('a', { href: '#/strategy/a3' }, 'Torna agli A3')));
  if (!p.project_id && p.can_edit) {
    // la prima volta: il progetto e un ticket per contromisura (lo crea chi può lavorare sull'A3)
    await post(`/api/strategy/projects/${p.id}/link`);
    await load();
    p = D.projects.find(x => x.id === id);
  }
  const area = areaById(p.area_id), func = area ? funcById(area.function_id) : null;
  // chi non è nel progetto vede l'A3 da solo, in sola lettura (il progetto e i suoi ticket sono del team)
  if (!p.project_visible) {
    const box = h('div.pj-pane');
    fill(container, h('div.pj',
      h('header.pj-head', { style: { '--c': func?.color || '#8A8A8A' } },
        h('nav.pj-top', { 'aria-label': 'Percorso' }, h('a.pj-crumb', { href: '#/strategy/hoshin' }, icon('chevron-left', { size: 16 }), 'Hoshin Kanri')),
        h('div.pj-row', h('div.pj-title', h('div.pj-name', h('span.pj-swatch'), h('h1', p.name)), h('div.pj-meta', `Proprietario ${p.owner || '—'}  ·  ${area?.name || ''}`)),
          h('div.pj-actions', h('button.btn', { type: 'button', on: { click: () => window.print() } }, icon('file-text', { size: 16 }), 'Esporta A3 in PDF'))),
        a3Strip(p, func)),
      h('div.pj-content', box)));
    return a3Tab(box, p, () => a3Page(container, id));
  }
  return projectDetail(container, p.project_id, {
    base: `#/strategy/a3/${p.id}`,
    crumb: { href: '#/strategy/hoshin', label: 'Hoshin Kanri' },
    defaultTab: 'a3',
    head: [carryBox(p, () => a3Page(container, id)), a3Strip(p, func)],
    actions: () => [
      p.can_edit ? null : h('span.pill', { title: 'Per modificare l’A3, i ticket o il Gantt chiedi al responsabile di aggiungerti al progetto' }, 'Sola lettura'),
      h('button.btn', { type: 'button', on: { click: () => window.print() } }, icon('file-text', { size: 16 }), 'Esporta A3 in PDF')],
    membersActions: p.can_edit ? reload => [
      h('button.btn', { type: 'button', on: { click: () => addMembers(p, reload) } }, icon('plus', { size: 16 }), 'Aggiungi un membro'),
      h('button.btn.btn-primary', { type: 'button', on: { click: () => openInvite(p, reload) } }, icon('mail', { size: 16 }), 'Chiedi di partecipare')] : null,
    extraTabs: [['a3', 'A3', (box, reload) => a3Tab(box, p, reload)], ['calendario', 'Calendario', box => a3Calendar(box, { id: p.project_id, name: p.name, my_role: p.can_edit ? 'member' : 'viewer' }, { color: func?.color || '#FF8A26' })]],
  });
}

// La richiesta di partecipare a un A3, dalla email o dalla notifica: si legge l'A3 e si risponde sì o no.
async function invitePage(container, id) {
  fill(container, loading());
  let d;
  try { d = await get(`/api/strategy/invites/${id}`); } catch { return fill(container, h('div.card.empty', 'Richiesta non trovata.')); }
  const { invite: i, a3, func } = d;
  const color = func?.color || '#FF8A26';
  const pre = new URLSearchParams(location.hash.split('?')[1] || '').get('r');
  const reply = h('textarea.input', { rows: 3, maxlength: 1000, placeholder: pre === 'no' ? 'Se vuoi, spiega perché (lo legge chi ti ha invitato)' : 'Due righe per chi ti ha invitato (facoltative)' });
  const answer = accept => async () => {
    const r = await post(`/api/strategy/invites/${id}/answer`, { accept, reply: reply.value.trim() });
    toast(accept ? 'Benvenuto nel team!' : 'Risposta mandata');
    if (r.status === 'accepted') location.hash = `#/strategy/a3/${r.a3_id}`; else invitePage(container, id);
  };
  const done = i.done = i.status !== 'pending';
  const tasks = a3.tasks || [];
  fill(container, h('div.a3r',
    h('section.a3r-card',
      h('div.a3r-band', { style: { background: color } },
        h('span.a3r-k', 'Alma Strategy · richiesta di partecipare'),
        h('h1', i.mine ? (done ? (i.status === 'accepted' ? 'Sei nel team di questo A3' : 'Hai risposto di no') : `${i.invited_by_name || 'Un collega'} ti chiede di entrare nel team`) : `Richiesta a ${i.user_name}`)),
      h('div.a3r-body',
        h('span.a3r-func', [func?.name, d.area].filter(Boolean).join(' · ')),
        h('h2', a3.name),
        h('span.muted.small', `Proprietario ${a3.owner || '—'} · team ${a3.team || '—'}`),
        i.note ? h('div.a3r-note', h('span.a3r-av', avatar(userById(i.invited_by) || { name: i.invited_by_name || '?' }, 40)), h('div', h('p', i.note), h('small', `— ${i.invited_by_name || ''}`))) : null,
        a3.target_conditions ? h('div.a3r-target', h('span.hk-lbl', 'Dove vogliamo arrivare'), h('p', a3.target_conditions)) : null,
        tasks.length ? h('div.a3r-tasks', h('span.hk-lbl', `Contromisure · ${tasks.filter(t => t.closed_date).length} chiuse su ${tasks.length}`),
          tasks.slice(0, 6).map((t, n) => h('div.a3r-task', h('b', { style: { color } }, String(n + 1)), h('span', t.activity), h('small.muted', t.due_date ? itDate(t.due_date) : '')))) : null,
        i.mine && !done ? h('div.a3r-answer',
          h('label.field', h('span', 'La tua risposta'), reply),
          h('div.a3r-btns',
            h('button.btn.a3r-yes', { type: 'button', on: { click: answer(true) } }, icon('check', { size: 16 }), 'Sì, partecipo'),
            h('button.btn', { type: 'button', on: { click: answer(false) } }, 'No, grazie')),
          h('small.muted', 'Se accetti entri nel team del progetto: ticket, Gantt, incontri e note dell’A3.')) : null,
        done ? h('div.a3r-done', { class: i.status },
          i.status === 'accepted' ? [icon('check', { size: 16 }), ` Accettata il ${itDate(String(i.answered_at).slice(0, 10))}`] : `Rifiutata il ${itDate(String(i.answered_at).slice(0, 10))}`,
          i.reply ? h('span', ` · «${i.reply}»`) : null) : null,
        !i.mine && !done ? h('div.a3r-done', 'In attesa di risposta') : null,
        h('a.small', { href: `#/strategy/a3/${a3.id}?y=${a3.year}` }, 'Apri l’A3 →')))));
  if (pre === 'si' && i.mine && !done) reply.focus();
}

// Aggiungere colleghi al team dell'A3 subito, senza chiedere (ricevono solo una notifica).
function addMembers(p, onDone) {
  const chosen = new Set();
  const search = h('input.input', { type: 'search', placeholder: 'Cerca un collega', 'aria-label': 'Cerca un collega' });
  const list = h('div.a3i-list');
  const others = store.users.filter(u => u.active !== false && u.id !== store.me.id);
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    fill(list, others.filter(u => !q || u.name.toLowerCase().includes(q)).slice(0, 40).map(u => h('label.a3i-person', { class: chosen.has(u.id) ? 'on' : '' },
      h('input', { type: 'checkbox', checked: chosen.has(u.id), on: { change: e => { e.target.checked ? chosen.add(u.id) : chosen.delete(u.id); draw(); } } }),
      avatar(u, 28), h('span', h('strong', u.name), u.job_title ? h('small', u.job_title) : null))));
  };
  search.addEventListener('input', draw);
  draw();
  const m = modal({
    title: `Aggiungi al team dell’A3 «${p.name}»`,
    body: [h('p.muted.small', 'Entrano subito nel team (ticket, Gantt, incontri) e ricevono una notifica. Per chiedere prima se vogliono partecipare usa «Chiedi di partecipare».'), search, list],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        if (!chosen.size) { toast('Scegli almeno una persona', 'err'); return; }
        const r = await post(`/api/strategy/projects/${p.id}/members`, { user_ids: [...chosen] });
        m.close();
        toast(r.added === 1 ? '1 persona aggiunta al team' : `${r.added} persone aggiunte al team`);
        await load(); onDone?.();
      } } }, 'Aggiungi')],
  });
}

// Invitare colleghi nell'A3: entrano nel team e ricevono una email allegra con l'A3 e la nota di chi invita.
async function openInvite(p, onDone) {
  const chosen = new Set();
  const others = store.users.filter(u => u.active !== false && u.id !== store.me.id);
  const search = h('input.input', { type: 'search', placeholder: 'Cerca un collega', 'aria-label': 'Cerca un collega' });
  const list = h('div.a3i-list');
  const chips = h('div.a3i-chips');
  const note = h('textarea.input', { rows: 4, maxlength: 2000, placeholder: 'Perché vorresti proprio questa persona nel team? Due righe per convincerla: finiscono nella email.' });
  const past = h('div.a3i-past');
  const drawList = () => {
    const q = search.value.trim().toLowerCase();
    fill(list, others.filter(u => !q || u.name.toLowerCase().includes(q)).slice(0, 40).map(u => h('label.a3i-person', { class: chosen.has(u.id) ? 'on' : '' },
      h('input', { type: 'checkbox', checked: chosen.has(u.id), on: { change: e => { e.target.checked ? chosen.add(u.id) : chosen.delete(u.id); drawList(); drawChips(); } } }),
      avatar(u, 28), h('span', h('strong', u.name), u.job_title ? h('small', u.job_title) : null))));
  };
  const drawChips = () => fill(chips, chosen.size ? [...chosen].map(id => h('span.pill.a3i-chip', userById(id)?.name || '', h('button', { type: 'button', 'aria-label': 'Togli', on: { click: () => { chosen.delete(id); drawList(); drawChips(); } } }, '×'))) : h('span.muted.small', 'Nessuno scelto'));
  search.addEventListener('input', drawList);
  drawList(); drawChips();
  get(`/api/strategy/projects/${p.id}/invites`, { quiet: true }).then(rows => {
    if (rows?.length) fill(past, h('div.hk-lbl', 'Richieste già mandate'), rows.slice(0, 8).map(r => h('div.a3i-pastrow', h('span', `${r.name} · da ${r.invited_by_name || '—'} il ${itDate(String(r.created_at).slice(0, 10))}`),
      h('span.pill', { class: `a3i-${r.status}`, title: r.reply || '' }, r.status === 'accepted' ? 'ha accettato' : r.status === 'declined' ? 'ha detto di no' : 'in attesa'))));
  }).catch(() => {});
  const preview = async () => {
    const r = await post(`/api/strategy/projects/${p.id}/invite/preview`, { note: note.value, user_id: [...chosen][0] || null });
    const frame = h('iframe.a3i-frame', { title: 'Anteprima della email', sandbox: 'allow-same-origin' }); // niente script nella email
    frame.srcdoc = r.html;
    const pm = modal({ title: r.subject, wide: true, body: frame, actions: [h('button.btn', { type: 'button', on: { click: () => pm.close() } }, 'Chiudi')] });
  };
  const m = modal({
    title: `Chiedi di partecipare all’A3 «${p.name}»`,
    wide: true,
    body: [h('div.a3i-grid',
      h('div', h('div.hk-lbl', 'Chi vuoi nel team'), search, list),
      h('div', h('div.hk-lbl', 'Invitati'), chips, h('label.field', h('span', 'La tua nota per convincerli (facoltativa)'), note),
        h('p.muted.small', 'Ricevono dalla tua casella una richiesta con l’A3 e la tua nota: entrano nel team (ticket, Gantt, incontri) solo se accettano. Ti arriva una notifica con la risposta.'), past))],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn', { type: 'button', on: { click: preview } }, 'Anteprima email'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        if (!chosen.size) { toast('Scegli almeno una persona', 'err'); return; }
        const r = await post(`/api/strategy/projects/${p.id}/invite`, { user_ids: [...chosen], note: note.value.trim() });
        m.close();
        toast(r.invited ? `Richiesta mandata a ${r.invited === 1 ? '1 persona' : `${r.invited} persone`}${r.already ? ` · ${r.already} già nel team o in attesa` : ''}` : 'Sono già tutti nel team o hanno già una richiesta in attesa');
        await load(); onDone?.();
      } } }, icon('mail', { size: 16 }), 'Chiedi di partecipare')],
  });
}

// Fine anno: chiudere l'A3, farlo proseguire fuori dall'Hoshin Kanri dell'anno dopo, o farlo entrare nell'anno dopo.
function carryBox(p, reload) {
  const decide = decision => async () => {
    const r = await post(`/api/strategy/projects/${p.id}/carry`, { decision });
    toast(decision === 'inserito' ? `L’A3 è nell’Hoshin Kanri ${YEAR + 1}${r.area_found === false ? ': scegli la sua area' : ''}` : decision === 'annulla' ? 'Decisione annullata' : 'Decisione salvata');
    await load(); reload();
  };
  const undo = p.can_edit ? h('button.link-btn.small', { type: 'button', on: { click: decide('annulla') } }, 'annulla') : null;
  const from = p.from_year ? h('span.hk-carry-from', icon('arrows', { size: 14 }), `Arriva dall’Hoshin Kanri ${p.from_year}`) : null;
  if (p.carry === 'inserito') return h('div.hk-carry.done', icon('check', { size: 16 }), h('span', `Prosegue nell’Hoshin Kanri ${YEAR + 1}`), p.next_id ? h('a', { href: `#/strategy/a3/${p.next_id}?y=${YEAR + 1}` }, 'Aprilo →') : null);
  if (p.carry === 'fuori') return h('div.hk-carry.done', icon('arrows', { size: 16 }), h('span', `Prosegue nel ${YEAR + 1} fuori dall’Hoshin Kanri`), undo);
  if (p.carry === 'chiuso') return h('div.hk-carry.done', icon('check', { size: 16 }), h('span', `Chiuso a fine ${YEAR}`), undo);
  if (!p.can_edit || !undecided(p) || !yearEnding()) return from;
  const open = p.tasks.filter(t => !t.closed_date).length;
  const choice = (cls, ic, title, text, decision, extra = {}) => h('button.hk-choice', { type: 'button', class: cls, on: { click: decide(decision) }, ...extra },
    h('span.hk-choice-ico', icon(ic, { size: 20 })), h('strong', title), h('span', text));
  return h('section.hk-carry.big',
    h('div.hk-carry-top', h('span.hk-carry-cal', icon('calendar', { size: 22 })),
      h('div', h('h2', `Fine ${YEAR}: come prosegue questo A3?`),
        h('span', `Un A3 può durare più anni.${p.tasks.length ? ` Restano aperte ${open} contromisure su ${p.tasks.length}:` : ''} scegli tu cosa succede dal 1° gennaio.`), from)),
    h('div.hk-choices',
      choice('ok', 'check', 'Chiudilo', `L’A3 si conclude nel ${YEAR}. Le contromisure aperte restano come sono, il progetto resta consultabile.`, 'chiuso'),
      choice('out', 'arrows', `Prosegue nel ${YEAR + 1}, fuori dall’Hoshin`, `Si continua a lavorarci, ma non entra nella X-Matrix ${YEAR + 1}. Lo trovi tra gli A3 che proseguono per conto loro.`, 'fuori'),
      choice('in', 'plus', `Entra nell’Hoshin Kanri ${YEAR + 1}`, D.next_year_exists ? `Lo stesso A3 passa nel ${YEAR + 1}, nella stessa funzione, con le stesse contromisure e gli stessi ticket.` : `Serve prima l’Hoshin Kanri ${YEAR + 1}: lo crea un amministratore dal selettore dell’anno.`, 'inserito')));
}

// Riga dell'A3 nell'intestazione del progetto: avanzamento pesato sulle contromisure, stato, KPI, prossima scadenza.
function a3Strip(p, func) {
  const st = progressAt(p, D.today);
  const open = p.tasks.filter(t => !t.closed_date).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const r = 22, c = 2 * Math.PI * r;
  const ring = svgEl('svg', { width: 56, height: 56, viewBox: '0 0 56 56', role: 'img', 'aria-label': `Avanzamento A3 ${st.act} per cento` },
    svgEl('circle', { cx: 28, cy: 28, r, fill: 'none', stroke: '#F1F0EC', 'stroke-width': 6 }),
    svgEl('circle', { cx: 28, cy: 28, r, fill: 'none', stroke: st.ok ? '#4CA36B' : '#D9534F', 'stroke-width': 6, 'stroke-linecap': 'round', 'stroke-dasharray': `${(c * st.act / 100).toFixed(1)} ${c.toFixed(1)}`, transform: 'rotate(-90 28 28)' }),
    svgEl('text', { x: 28, y: 32, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 500, fill: '#2C2C2C' }, `${st.act}%`));
  return h('div.hk-strip3', { style: { '--accent': func?.color || '#8A8A8A' } },
    ring,
    h('div.hk-s3', h('span', 'Avanzamento A3 (pesi delle contromisure)'), h('strong', `${st.act}% su ${st.exp}% atteso`), h('span.hk-status', { class: st.ok ? 'ok' : 'ko' }, st.ok ? 'In linea con il piano' : `Sotto l’atteso di ${st.exp - st.act} punti`)),
    h('div.hk-s3', h('span', 'Contromisure chiuse'), h('strong', `${p.tasks.filter(t => t.closed_date).length} di ${p.tasks.length}`)),
    h('div.hk-s3', h('span', 'Prossima scadenza'), h('strong', open[0] ? itDate(open[0].due_date) : '—'), open[0] ? h('small', open[0].activity) : null),
    h('div.hk-s3.wide', h('span', 'KPI di livello 0'), h('div.kp-chips', p.kpi_ids.map(kid => kpiChip(kpiById(kid), { small: true })))));
}

function a3Tab(box, p, reload) {
  const text = (field, { rows = 4, placeholder = '' } = {}) => h('textarea.hk-text', { rows: Math.max(rows, Math.ceil(String(p[field] || '').length / 46) + 1), placeholder, 'aria-label': field, on: { change: e => save('projects', p, { [field]: e.target.value }) } }, p[field] || '');
  // dopo una modifica che cambia l'avanzamento si ridisegna tutta la scheda (intestazione compresa)
  const refresh = async () => { await load(); reload(); };

  function draw() {
    const sum = p.tasks.reduce((s, t) => s + t.weight, 0);
    const causes = p.causes || {};
    const step = (n, title, dark) => h('div.hk-step', h('span.hk-num', { class: dark ? 'acc' : '' }, String(n)), h('h2', title));
    const dues = p.tasks.flatMap(t => [t.start_date, t.due_date]).filter(Boolean).sort();
    const startIso = [`${p.start_year || YEAR}-01-01`, dues[0] ? `${dues[0].slice(0, 7)}-01` : null].filter(Boolean).sort()[0];
    const sy = Number(startIso.slice(0, 4)), sm = Number(startIso.slice(5, 7)) - 1;
    const lastIso = [dues[dues.length - 1] || '', `${YEAR}-12-31`].sort().pop();
    const nM = Math.max(12, (Number(lastIso.slice(0, 4)) - sy) * 12 + Number(lastIso.slice(5, 7)) - sm);
    const GW = 620, colW = GW / nM;
    const pos = iso => ((Number(iso.slice(0, 4)) - sy) * 12 + Number(iso.slice(5, 7)) - 1 - sm + (Number(iso.slice(8, 10)) - 1) / 30) * colW;
    const months = Array.from({ length: nM }, (_, i) => { const m = (sm + i) % 12, y = sy + Math.floor((sm + i) / 12); return { l: MONTHS[m] + (m === 0 || i === 0 ? ` ${String(y).slice(2)}` : ''), now: D.today.slice(0, 7) === `${y}-${String(m + 1).padStart(2, '0')}` }; });

    const taskRow = (t, i) => {
      const prev = t.start_date || (i === 0 ? startIso : (p.tasks[i - 1].due_date || startIso));
      const late = !t.closed_date && t.due_date && t.due_date < D.today;
      const lateClose = t.closed_date && t.due_date && t.closed_date > t.due_date;
      const x0 = Math.max(0, pos(prev)), x1 = t.due_date ? pos(t.due_date) + colW / 30 : x0 + colW;
      const field = (f, attrs = {}) => h('input.hk-in', { value: t[f] ?? '', ...attrs, on: { change: async e => { await save('tasks', t, { [f]: attrs.type === 'number' ? Number(e.target.value || 0) : e.target.value || (attrs.type === 'date' ? null : '') }); f === 'weight' || f === 'due_date' || f === 'start_date' || f === 'closed_date' ? refresh() : draw(); } } });
      return h('div.hk-cm',
        h('span.hk-num', { class: t.closed_date ? 'done' : '' }, String(i + 1)),
        h('div', h('textarea.hk-in.hk-act', { rows: 2, 'aria-label': 'Attività di dettaglio', on: { change: e => save('tasks', t, { activity: e.target.value }) } }, t.activity),
          h('div.row', h('input.hk-in.small', { value: t.area, placeholder: 'Area di intervento', on: { change: e => save('tasks', t, { area: e.target.value }) } }),
            t.ticket_id ? h('button.hk-ticketlink', { type: 'button', title: 'Apri il ticket di questa contromisura', on: { click: () => openTicket(t.ticket_id, { onSaved: refresh }) } }, icon('square-check', { size: 14 }), `Ticket #${t.ticket_id}`) : null)),
        field('weight', { type: 'number', min: 0, max: 100, class: 'center' }),
        field('owner'),
        field('start_date', { type: 'date', 'aria-label': 'Inizio' }),
        field('due_date', { type: 'date', 'aria-label': 'Scadenza' }),
        h('div.hk-close',
          t.closed_date ? field('closed_date', { type: 'date' }) : null,
          h('button.hk-closebtn', { type: 'button', class: t.closed_date ? (lateClose ? 'late' : 'done') : late ? 'over' : '',
            on: { click: async () => { await save('tasks', t, { closed_date: t.closed_date ? null : D.today }); refresh(); } } },
          t.closed_date ? (lateClose ? 'Chiusa in ritardo · riapri' : 'Chiusa · riapri') : late ? 'Scaduta · chiudi oggi' : 'Chiudi oggi')),
        h('div.hk-gantt', { style: { width: `${GW}px` } },
          months.map((_, j) => h('i.hk-gl', { style: { left: `${j * colW}px` } })),
          h('i.hk-gtoday', { style: { left: `${pos(D.today)}px` } }),
          h('span.hk-gbar', { class: t.closed_date ? 'done' : late ? 'over' : 'todo', style: { left: `${x0 + 1}px`, width: `${Math.max(8, x1 - x0 - 2)}px` }, title: `scadenza ${itDate(t.due_date)}` }),
          lateClose ? h('span.hk-gbar.late', { style: { left: `${x1}px`, width: `${Math.max(4, pos(t.closed_date) - x1 + colW / 30)}px` } }) : null),
        h('button.hk-icon', { type: 'button', 'aria-label': 'Elimina contromisura', on: { click: async () => {
          if (!await confirmDialog('Eliminare questa contromisura? Si cancella anche il suo ticket.', { ok: 'Elimina', danger: true })) return;
          await del(`/api/strategy/tasks/${t.id}`); refresh();
        } } }, icon('trash', { size: 16 })));
    };
    let doneUpTo = 0;
    for (const t of p.tasks) { if (t.closed_date) doneUpTo++; else break; }
    const areas = orderedAreas();

    fill(box,
      // telefono (app 2.0, 13/11): l'A3 in dieci secondi in cima; il foglio intero si apre sotto
      isMobile() ? a3QuickBox(p, refresh, D.today, box) : null,
      // intestazione dell'A3 (i campi del format), modificabile qui
      h('section.hk-card.hk-a3head',
        h('div.hk-a3fields',
          h('label.hk-fact.wide', h('span', 'Titolo del progetto A3'), h('input.hk-in.strong', { value: p.name, on: { change: e => save('projects', p, { name: e.target.value }) } })),
          h('label.hk-fact', h('span', 'Proprietario di A3'), h('input.hk-in', { value: p.owner, on: { change: e => save('projects', p, { owner: e.target.value }) } })),
          h('label.hk-fact', h('span', 'Team di progetto'), h('input.hk-in', { value: p.team, placeholder: 'Nomi separati da virgola', on: { change: e => save('projects', p, { team: e.target.value }) } })),
          h('label.hk-fact', h('span', 'Funzione / BU da HK'), h('select.hk-in', { on: { change: e => save('projects', p, { area_id: Number(e.target.value) }).then(refresh) } },
            areas.map(a => h('option', { value: a.id, selected: a.id === p.area_id }, `${funcById(a.function_id)?.name || ''} · ${areaLabel(a)}`)))),
          h('label.hk-fact', h('span', 'Stato'), h('select.hk-in', { on: { change: e => save('projects', p, { status: e.target.value }) } }, STATUSES.map(([k, l]) => h('option', { value: k, selected: p.status === k }, l)))),
          h('label.hk-fact', h('span', 'Anno di partenza'), h('input.hk-in', { value: p.start_year || '', inputmode: 'numeric', on: { change: e => save('projects', p, { start_year: e.target.value ? Number(e.target.value) : null }) } })),
          h('label.hk-fact', h('span', 'Tag'), h('input.hk-in', { value: p.tags || '', placeholder: 'Separati da virgola', on: { change: e => save('projects', p, { tags: e.target.value }) } })),
          h('div.hk-fact.wide4', h('span', 'KPI di livello 0 su cui lavora'), kpiField(p, { editable: p.can_edit, onChange: refresh })))),
      h('div.hk-row3',
        h('section.hk-card', step(1, 'Background'), h('span.hk-lbl', 'Descrizione del progetto'), text('background', { placeholder: 'Perché questo progetto' })),
        h('section.hk-card', step(2, 'Current conditions'), h('span.hk-lbl', 'Situazione di partenza'), text('current_conditions', { placeholder: 'Come stanno le cose oggi' })),
        h('section.hk-card.dark', step(3, 'Target conditions', true), h('span.hk-lbl', 'Obiettivi del progetto'), text('target_conditions', { placeholder: 'Dove si vuole arrivare' }))),
      h('section.hk-card',
        h('div.row.spread', h('div.row', step(4, 'Analysis'), h('span.muted', 'Le cause, con le 6 M di Ishikawa'))),
        h('div.hk-fish',
          h('div.hk-spine'),
          h('div.hk-effect', h('span.hk-lbl', 'Effetto'), h('input.hk-in', { value: p.effect || '', placeholder: 'Il problema da risolvere', on: { change: e => save('projects', p, { effect: e.target.value }) } })),
          CATEGORIES.map(([key, label], i) => {
            const list = causes[key] || [];
            const input = h('input.hk-in.small', { placeholder: '+ aggiungi causa', on: { keydown: async e => {
              if (e.key !== 'Enter' || !e.target.value.trim()) return;
              await save('projects', p, { causes: { ...causes, [key]: [...list, e.target.value.trim()] } }); draw();
            } } });
            return h('div.hk-bone', { class: i < 3 ? 'top' : 'bottom', style: { left: `${(i % 3) * 25 + 1}%` } },
              h('strong', label),
              list.length ? list.map((c, j) => h('div.hk-cause', h('span', c), h('button.hk-x', { type: 'button', 'aria-label': 'Togli', on: { click: async () => { await save('projects', p, { causes: { ...causes, [key]: list.filter((_, x) => x !== j) } }); draw(); } } }, '×'))) : h('span.muted.small', 'Nessuna causa'),
              input);
          }))),
      h('section.hk-card.cmcard',
        h('div.row.spread', h('div.row', step(5, 'Countermeasures', true), h('span.muted', 'ogni contromisura è un ticket del progetto: date e chiusura sono le stesse nel Gantt e nei ticket')), h('div.row', p.project_visible ? h('a.small', { href: `#/strategy/a3/${p.id}/gantt` }, 'Lo stesso Gantt nel tab Gantt →') : null, h('span', { class: sum === 100 ? 'ok' : 'ko' }, `Pesi ${sum}% su 100%`))),
        h('div.hk-cm.head', h('span', 'Rif.'), h('span', 'Attività di dettaglio · area di intervento'), h('span', 'Peso %'), h('span', 'Owner'), h('span', 'Inizio'), h('span', 'Scadenza'), h('span', 'Chiusura reale'),
          h('div.hk-gantt.head', { style: { width: `${GW}px` } }, months.map((m, j) => h('span', { class: m.now ? 'now' : '', style: { left: `${j * colW}px`, width: `${colW}px` } }, m.l))), h('span')),
        p.tasks.map(taskRow),
        h('button.hk-addrow', { type: 'button', on: { click: async () => {
          await post('/api/strategy/tasks', { project_id: p.id, owner: p.owner, weight: Math.max(0, 100 - sum) });
          refresh();
        } } }, icon('plus', { size: 16 }), 'Aggiungi contromisura'),
        h('div.hk-legend', h('span', h('i.done'), 'chiusa'), h('span', h('i.late'), 'chiusa in ritardo'), h('span', h('i.over'), 'scaduta e aperta'), h('span', h('i.todo'), 'da fare'), h('span', h('i.today'), 'oggi'))),
      h('section.hk-card',
        step(6, 'Follow up (KPIs)'),
        h('div.hk-row2',
          h('div', h('span.hk-lbl', 'Avanzamento quantitativo · si calcola dalle contromisure'),
            h('div.hk-big', doneUpTo ? `Completato fino al riferimento ${doneUpTo}` : 'Nessuna contromisura chiusa'),
            h('div.hk-steps', p.tasks.map((t, i) => [i ? h('span.hk-sline', { class: i < doneUpTo ? 'on' : '' }) : null, h('span.hk-num', { class: i < doneUpTo ? 'done' : '' }, String(i + 1))]))),
          h('label', h('span.hk-lbl', 'Avanzamento qualitativo'), text('follow_up_quality', { placeholder: 'Com’è andata finora, cosa si è imparato' })))));
    // sola lettura per chi non è nel team dell'A3 (il server lo rifiuta comunque)
    if (!p.can_edit) {
      box.classList.add('hk-ro');
      box.prepend(h('p.hk-ro-note', icon('key-round', { size: 16 }), 'Sola lettura: questo A3 lo modificano il suo team e gli amministratori.'));
      box.querySelectorAll('input, textarea, select, button').forEach(el => { el.disabled = true; });
    }
  }
  draw();
}

const fact = (label, ...kids) => h('div.hk-fact', h('span', label), ...kids);
