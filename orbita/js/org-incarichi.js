// Organigramma a incarichi in Impostazioni → Organigramma e ruoli (canvas «Alma Planet · Organigramma a incarichi»,
// approvato da Dante il 20/11/2026; viste riprese dalla PR #895 di BOSS: Matrice, Albero, Per area, scheda a destra,
// «Cambia riporto e livello» con anteprima). API: /api/organigramma (routes/organigramma.js).
// #/impostazioni/organigramma/<scheda>/<vista>: scheda = organigramma | persone | livelli | ruoli | storia;
// vista = matrice | albero | area.
// ALM2-124 (canvas approvato il 01/12/2026): le stesse viste anche in Persone › Organigramma per tutti (pubblica: sola
// lettura, /api/org/modello), con la foto di ogni persona, la scheda della persona (Teams, email) e «Modifica su BOSS ↗».
import { h, fill, toast, loading, confirmDialog, promptDialog, fmtDateTime, debounce } from './ui.js';
import { api, get, post, patch } from './api.js';
import { ic, pill, av, pageTop, title, emptyState, seg, cvModal } from './crm-v2.js';
import { openChatWith, openChatWithEmails, openMailComposer } from './teams.js';

const TABS = [['organigramma', 'Organigramma'], ['persone', 'Persone'], ['livelli', 'Livelli e aree'], ['ruoli', 'Ruoli e Microsoft Entra'], ['storia', 'Storia dei cambi']];
const VISTE = [['matrice', 'Matrice'], ['albero', 'Albero'], ['area', 'Per area'], ['bu', 'Persone per BU']];
const NODO_L = 250, NODO_A = 60, GAP_O = 44, GAP_V = 76, GAP_PILA = 8, RIENTRO = 22, TESTA_PILA = 18;
const norm = s => String(s || '').trim().toLowerCase();
let M = null; // il modello caricato
let sel = null; // incarico scelto
// Alma HR fase 2 (ALM2-52, Dante 21/11/2026): l'organigramma si modifica su BOSS. In sola lettura spariscono le modifiche;
// resta l'import dell'export di BOSS. Il server fa lo stesso controllo (ORG_EDITABLE=1 riapre le modifiche).
let RO = false;
let PUB = false; // Persone › Organigramma: per tutti, solo da guardare
// La foto della persona (quella di Alma o del profilo Microsoft), altrimenti le iniziali. Vacante: cerchio tratteggiato.
const foto = (email, size = 28) => {
  if (!email) return h('span.oi-ph.vac', { style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' });
  const p = persona(email);
  const el = p?.foto ? h('span.oi-ph', { style: { width: `${size}px`, height: `${size}px` } }, h('img', { src: `/api/media/${p.foto}`, alt: '', loading: 'lazy' })) : av(p?.nome || email);
  if (!p?.foto) Object.assign(el.style, { width: `${size}px`, height: `${size}px`, flex: 'none', fontSize: `${Math.round(size * 0.38)}px` });
  return el;
};
const bossLink = (url, label = 'Modifica su BOSS') => (url ? h('a.oi-boss', { href: url, target: '_blank', rel: 'noopener' }, label, ' ', ic('external', 13)) : null);
const quando = d => (d ? fmtDateTime(d) : 'mai');

const colore = a => (a ? `oi-c${(M.aree.indexOf(a) % 5) + 1}` : 'oi-c0');
const area = id => M.aree.find(a => a.id === id);
const livello = id => M.livelli.find(l => l.id === id);
const incarico = id => M.incarichi.find(i => i.id === id);
const persona = e => M.persone.find(p => p.email === norm(e));
const nomeP = e => persona(e)?.nome || e || '';
const sq = a => h('i.oi-sq', { class: colore(a), 'aria-hidden': 'true' });
const lvPill = id => { const l = livello(id); return l ? pill(`${l.ordine} · ${l.nome}`, l.approva ? 'or' : '') : pill('senza livello', 'rd'); };
const antenati = id => { const out = []; const seen = new Set(); let cur = incarico(id)?.riportaAIncaricoId; while (cur && incarico(cur) && !seen.has(cur)) { seen.add(cur); out.unshift(cur); cur = incarico(cur).riportaAIncaricoId; } return out; };
// da sistemare (bordo rosso) e, fra questi, fuori dalla catena (non riportano a nessuno: colonna/riquadro a parte)
const dsIds = () => new Set(M.daSistemare.filter(d => d.tipo === 'incarico').map(d => d.id));
const fuoriIds = () => new Set(M.daSistemare.filter(d => d.tipo === 'incarico' && d.motivo === 'senza_riporto').map(d => d.id));
const approvaTxt = r => (r.tipo === 'incarico' ? r.nome : r.tipo === 'vertice' ? 'nessuno: è il vertice, le richieste nascono approvate' : `al personale · ${r.motivo}`);

export async function renderOrganigramma(body, { parts = [], ruoli, pubblica = false, modello = null, vista: vistaPub = null } = {}) {
  PUB = pubblica;
  sel = null;
  if (PUB) {
    const vista = VISTE.some(([k]) => k === vistaPub) ? vistaPub : 'matrice';
    const go = (_t, v) => { location.hash = `#/persone?vista=organigramma${v ? `&org=${v}` : ''}`; };
    if (!modello) { fill(body, loading()); modello = await get('/api/org/modello'); }
    M = modello;
    RO = true;
    const f = M.fonte || {};
    const area_ = h('div.oi-body');
    fill(body, h('div.oi-fonte', h('span', f.source === 'boss' ? `Organigramma da BOSS · aggiornato ${quando(f.syncedAt)}` : `Organigramma · aggiornato ${quando(f.syncedAt)}`),
      bossLink(f.bossAppUrl, 'Apri su BOSS')), area_);
    return organigrammaTab(area_, vista, go, () => renderOrganigramma(body, { pubblica: true, vista }), M.daSistemare.length);
  }
  const tab = TABS.some(([k]) => k === parts[2]) ? parts[2] : 'organigramma';
  const vista = VISTE.some(([k]) => k === parts[3]) ? parts[3] : 'matrice';
  const go = (t, v) => { location.hash = `#/impostazioni/organigramma/${t}${v ? `/${v}` : ''}`; };
  fill(body, loading());
  M = await get('/api/organigramma');
  RO = Boolean(M.readonly);
  const reload = () => renderOrganigramma(body, { parts, ruoli });
  const nds = M.daSistemare.length;
  const daBoss = M.fonte?.source === 'boss';
  const top = pageTop({
    eyebrow: 'Impostazioni · organigramma', heading: title('', daBoss ? 'Organigramma da BOSS' : 'Organigramma'),
    sub: RO ? 'Arriva da BOSS e qui si guarda soltanto: incarichi, riporti, aree e livelli si cambiano su BOSS. Le frecce uniscono gli incarichi, non le persone.' : 'Le frecce uniscono gli incarichi, non le persone: se cambia chi ricopre un incarico, chi gli riporta resta al suo posto. Le persone e gli account arrivano da Microsoft Entra.',
    actions: RO ? [bossLink(M.fonte?.bossAppUrl, 'Apri su BOSS'), daBoss ? null : h('button.btn', { type: 'button', on: { click: () => importDialog(reload) } }, ic('upload', 15), 'Importa l\'export di BOSS')].filter(Boolean) : [h('button.btn', { type: 'button', on: { click: () => importDialog(reload) } }, ic('upload', 15), 'Importa da foglio'),
      h('button.btn.btn-primary', { type: 'button', on: { click: () => incaricoDialog(null, reload) } }, ic('plus', 15), 'Nuovo incarico')],
  });
  const tabs = h('nav.oi-tabs', { 'aria-label': 'Sezioni dell\'organigramma' }, TABS.map(([k, l]) => h('a', { href: `#/impostazioni/organigramma/${k}`, class: k === tab ? 'on' : '', 'aria-current': k === tab ? 'page' : undefined }, k === 'ruoli' ? 'Ruoli' : l)));
  const area_ = h('div.oi-body');
  const stato = h('div');
  fill(body, top, stato, tabs, area_);
  bossStato(stato, reload);
  if (tab === 'organigramma') return organigrammaTab(area_, vista, go, reload, nds);
  if (tab === 'persone') return personeTab(area_, reload);
  if (tab === 'livelli') return livelliTab(area_, reload);
  if (tab === 'ruoli') return ruoli?.(area_);
  if (tab === 'storia') return storiaTab(area_);
}

// ── scheda Organigramma: barra, vista, scheda a destra ────────────────────────────────────────────────
function organigrammaTab(box, vista, go, reload, nds) {
  let filtroArea = '';
  let cerca = '';
  const viewBox = h('div.oi-view');
  const scheda = h('aside.oi-scheda', { hidden: true });
  const select = id => { sel = id; draw(); drawScheda(); };
  const draw = () => {
    if (vista === 'matrice') matrice(viewBox, { filtroArea, cerca, select });
    else if (vista === 'albero') albero(viewBox, { filtroArea, cerca, select });
    else if (vista === 'bu') personePerBu(viewBox, { filtroArea, cerca, select, redraw: draw });
    else perArea(viewBox, { filtroArea, cerca, select });
  };
  const drawScheda = () => { if (!sel || !incarico(sel)) { scheda.hidden = true; return; } scheda.hidden = false; schedaIncarico(scheda, sel, reload, () => select(null)); };
  const bar = h('div.oi-bar',
    h('div.oi-row', seg(VISTE, vista, k => go('organigramma', k), { label: 'Vista' }),
      h('input.input', { type: 'search', placeholder: 'Cerca un incarico o una persona', 'aria-label': 'Cerca', style: { width: '260px' }, on: { input: debounce(e => { cerca = norm(e.target.value); draw(); }, 150) } }),
      h('select.input', { 'aria-label': 'Area', on: { change: e => { filtroArea = e.target.value; draw(); } } }, h('option', { value: '' }, 'Tutte le aree'), h('option', { value: 'none' }, 'Senza area'), M.aree.filter(a => a.attiva).map(a => h('option', { value: a.id }, a.nome)))),
    h('div.oi-row', h('span.cv-small.cv-muted', `${M.persone.filter(p => p.inEntra).length} persone · ${M.incarichi.length} incarichi`),
      nds ? h('button.oi-ds', { type: 'button', on: { click: () => go('organigramma', 'area') } }, ic('alert-triangle', 15), PUB ? `${nds} da sistemare su BOSS` : `${nds} da sistemare`)
        : PUB && !M.puoSistemare ? null : pill('Niente da sistemare', 'gr')));
  const haBu = M.persone.some(p => p.buVista != null);
  fill(box, bar, M.incarichi.length || haBu ? h('div.oi-split', viewBox, scheda) : emptyState('network', PUB ? 'L\'organigramma non è ancora arrivato da BOSS.' : 'Ancora nessun incarico. Crea il primo, importa un foglio o parti dai responsabili di Entra (Importa da foglio).'));
  if (M.incarichi.length || haBu) { draw(); drawScheda(); }
}

const match = (i, { filtroArea, cerca }) => (!filtroArea || (filtroArea === 'none' ? !i.businessUnitId : String(i.businessUnitId) === String(filtroArea)))
  && (!cerca || norm(i.nome).includes(cerca) || norm(nomeP(i.ricopertoDaPersonaleId)).includes(cerca));

// Matrice livello × area (vista iniziale): righe per livello divise in «approvano» / «non approvano», colonne per area.
// Ridisegnando la Matrice (apri una cella, cambia un filtro) la pagina tornava in cima: si ricorda dove si era, nella tabella e nella pagina.
function scorrevoli(box) {
  const lista = [document.scrollingElement];
  for (let n = box.parentElement; n; n = n.parentElement) if (/(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight) lista.push(n);
  return lista.filter(Boolean);
}
function matrice(box, f) {
  const wrapPrima = box.querySelector('.oi-mx-wrap');
  const dove = wrapPrima ? { wrap: [wrapPrima.scrollTop, wrapPrima.scrollLeft], pagina: scorrevoli(box).map(n => [n, n.scrollTop]) } : null;
  disegnaMatrice(box, f);
  if (!dove) return;
  const wrap = box.querySelector('.oi-mx-wrap');
  if (wrap) [wrap.scrollTop, wrap.scrollLeft] = dove.wrap;
  for (const [n, top] of dove.pagina) n.scrollTop = top;
}
function disegnaMatrice(box, f) {
  const ds = dsIds();
  const fuori = fuoriIds();
  const path = sel ? new Set(antenati(sel)) : new Set();
  const figli = sel ? new Set(incarico(sel)?.figli || []) : new Set();
  const colonne = [{ id: null, nome: 'Senza area', grp: '' },
    ...M.aree.filter(a => a.attiva && a.tipo === 'funzionale').map((a, n) => ({ ...a, grp: n === 0 ? 'Funzionali' : '' })),
    ...M.aree.filter(a => a.attiva && a.tipo === 'operativa').map((a, n) => ({ ...a, grp: n === 0 ? 'Area Lavori' : '' })),
    ...M.aree.filter(a => a.attiva && a.tipo === 'altro').map((a, n) => ({ ...a, grp: n === 0 ? 'Altro' : '' }))];
  const senzaInc = personeSenzaIncarico(f);
  const usate = new Set([...M.incarichi.map(i => i.businessUnitId ?? null), ...senzaInc.map(p => p.buVista ?? null)]);
  const cols = colonne.filter(c => usate.has(c.id ?? null) || c.id === null);
  const chip = i => {
    const cls = [i.id === sel ? 'sel' : path.has(i.id) ? 'path' : figli.has(i.id) ? 'rep' : '', !i.ricopertoDaPersonaleId ? 'vac' : '', ds.has(i.id) ? 'bad' : ''].join(' ');
    return h('button.oi-chip', { type: 'button', class: cls, 'aria-pressed': String(i.id === sel), on: { click: () => f.select(i.id === sel ? null : i.id) } },
      h('span.oi-chip-row', foto(i.ricopertoDaPersonaleId, 30), h('span.oi-chip-t', h('b', i.nome), h('span', i.ricopertoDaPersonaleId ? nomeP(i.ricopertoDaPersonaleId) : 'Vacante'))),
      i.approva && i.ricopertoDaPersonaleId ? h('span.oi-ap', ic('check', 11), 'Approva') : null);
  };
  const cell = (lv, col) => M.incarichi.filter(i => match(i, f) && (i.livelloOrganigrammaId ?? null) === lv && (i.businessUnitId ?? null) === (col.id ?? null) && !fuori.has(i.id));
  const rows = [];
  const lvs = M.livelli.filter(l => l.attivo || M.incarichi.some(i => i.livelloOrganigrammaId === l.id));
  for (const [titolo, list] of [['Approvano le richieste', lvs.filter(l => l.approva)], ['Non approvano', lvs.filter(l => !l.approva)]]) {
    if (!list.length) continue;
    rows.push(h('tr.oi-sep', h('td', { colspan: cols.length + 2 }, titolo)));
    for (const l of list) {
      rows.push(h('tr', h('th.oi-lv', { scope: 'row' }, `${l.ordine} · ${l.nome}`), cols.map(c => {
        const items = cell(l.id, c);
        return h('td', items.slice(0, 8).map(chip), items.length > 8 ? h('span.oi-more', `e altri ${items.length - 8}`) : null);
      }), h('td.oi-dsc', l === list[0] && titolo.startsWith('Appr') ? M.incarichi.filter(i => fuori.has(i.id) && match(i, f)).map(chip) : null)));
    }
  }
  const senzaLiv = M.incarichi.filter(i => !i.livelloOrganigrammaId && !fuori.has(i.id) && match(i, f));
  if (senzaLiv.length) rows.push(h('tr', h('th.oi-lv', { scope: 'row' }, 'Senza livello'), cols.map(c => h('td', senzaLiv.filter(i => (i.businessUnitId ?? null) === (c.id ?? null)).map(chip))), h('td.oi-dsc')));
  // Da BOSS: chi non ha un incarico non ha un livello e non ha una cella; sta in una riga a parte, per BU, chiusa con i numeri
  if (senzaInc.length) {
    rows.push(h('tr.oi-sep', h('td', { colspan: cols.length + 2 }, 'Persone senza incarico')));
    rows.push(h('tr', h('th.oi-lv', { scope: 'row' }, 'Persone'), cols.map(c => h('td', cellaPersone(box, f, c, senzaInc.filter(p => (p.buVista ?? null) === (c.id ?? null))))), h('td.oi-dsc')));
  }
  fill(box, h('section.cv-card.oi-mx-card', h('div.oi-mx-wrap', h('table.oi-mx',
    h('thead', h('tr', h('th.oi-corner', 'Livello'), cols.map(c => h('th', h('span.oi-grp', c.grp || ' '), h('span.oi-row', sq(c.id ? c : null), c.nome))), h('th.oi-dsh', 'Da sistemare'))),
    h('tbody', rows))),
  h('div.oi-legend', h('span', h('i.l-sel'), 'scelto e la sua catena'), h('span', h('i.l-rep'), 'riportano all\'incarico scelto'), h('span', h('i.l-vac'), 'vacante'), h('span', 'Testate e prima colonna restano ferme mentre si scorre'))));
}

// Albero: il disegno di BOSS (alberoLayout): righe centrate sotto chi sta sopra, squadre impilate in colonna,
// riquadri d'area, «Da sistemare» a destra fuori dalla catena. Si trascina, rotella o − / + per lo zoom, «Adatta».
const espansi = new Set();
let vistaAlbero = null;
function layout(radice, filtro) {
  const figliDi = id => (espansi.has(id) ? (incarico(id)?.figli || []).filter(c => incarico(c)) : []);
  const pos = new Map(), linee = [], riquadri = [], impilati = new Set();
  // larghezza di un sottoalbero
  const larg = new Map();
  const misura = id => {
    const k = figliDi(id);
    if (!k.length) { larg.set(id, NODO_L); return NODO_L; }
    const pila = k.every(c => !figliDi(c).length);
    if (pila) { impilati.add(id); larg.set(id, NODO_L + RIENTRO); return NODO_L + RIENTRO; }
    const w = Math.max(NODO_L, k.reduce((s, c) => s + misura(c), 0) + GAP_O * (k.length - 1));
    larg.set(id, w);
    return w;
  };
  const piazza = (id, x, y) => {
    const w = larg.get(id);
    const nx = impilati.has(id) ? x : x + (w - NODO_L) / 2;
    pos.set(id, { x: nx, y });
    const k = figliDi(id);
    if (!k.length) return y + NODO_A;
    if (impilati.has(id)) {
      let cy = y + NODO_A + TESTA_PILA;
      const lx = nx + 11;
      let d = `M${lx} ${y + NODO_A} V${cy + k.length * (NODO_A + GAP_PILA) - GAP_PILA - NODO_A / 2}`;
      for (const c of k) { pos.set(c, { x: nx + RIENTRO, y: cy }); d += ` M${lx} ${cy + NODO_A / 2} H${nx + RIENTRO}`; cy += NODO_A + GAP_PILA; }
      linee.push({ figli: k, d });
      return cy - GAP_PILA;
    }
    let cx = x + (w - (k.reduce((s, c) => s + larg.get(c), 0) + GAP_O * (k.length - 1))) / 2;
    let bottom = y + NODO_A;
    const my = y + NODO_A + GAP_V / 2;
    for (const c of k) {
      bottom = Math.max(bottom, piazza(c, cx, y + NODO_A + GAP_V));
      const p = pos.get(c);
      linee.push({ figli: [c], d: `M${nx + NODO_L / 2} ${y + NODO_A} V${my} H${p.x + NODO_L / 2} V${p.y}` });
      cx += larg.get(c) + GAP_O;
    }
    return bottom;
  };
  let altezza = 40, x0 = 24;
  if (radice) { misura(radice); altezza = piazza(radice, x0, 40) + 40; }
  // riquadri d'area: chi apre un'area diversa da quella di chi sta sopra, con il suo ramo aperto
  const ramo = id => { const out = [id]; for (const c of figliDi(id)) out.push(...ramo(c)); return out; };
  for (const [id] of pos) {
    const i = incarico(id);
    const pa = incarico(i.riportaAIncaricoId);
    if (i.businessUnitId && (!pa || pa.businessUnitId !== i.businessUnitId)) {
      const ids = ramo(id).filter(x => pos.has(x));
      const xs = ids.map(x => pos.get(x).x), ys = ids.map(x => pos.get(x).y);
      riquadri.push({ areaId: i.businessUnitId, x: Math.min(...xs) - 12, y: Math.min(...ys) - 28, w: Math.max(...xs) - Math.min(...xs) + NODO_L + 24, h: Math.max(...ys) - Math.min(...ys) + NODO_A + 40 });
    }
  }
  // Persone senza incarico (da BOSS): un nodo chiuso in fondo al riquadro della loro BU; le BU senza riquadro ne hanno uno proprio, in una riga sotto l'albero
  const persone = [];
  const sp = personeSenzaIncarico(filtro);
  if (sp.length) {
    const perBu = new Map();
    for (const p of sp) perBu.set(p.buVista ?? null, [...(perBu.get(p.buVista ?? null) || []), p]);
    const nodo = (areaId, lista, x, y) => {
      const key = String(areaId ?? null), aperto = alAperte.has(key);
      const gruppi = GRUPPI.map(([k, l]) => ({ k, l, g: lista.filter(p => categoria(p) === k) })).filter(g => g.g.length);
      const h = aperto ? PN_TESTA + 8 + gruppi.reduce((t, g) => t + PN_GT + Math.min(g.g.length, alTutti.has(`${key}:${g.k}`) ? g.g.length : 8) * PN_TESSERA + (g.g.length > 8 ? PN_PIU : 0) + 8, 0) : PN_TESTA;
      persone.push({ areaId, key, lista, gruppi, aperto, x, y, w: NODO_L, h });
      return h;
    };
    for (const r of riquadri) {
      const lista = perBu.get(r.areaId);
      if (!lista) continue;
      perBu.delete(r.areaId);
      const y = r.y + r.h + 2, hh = nodo(r.areaId, lista, r.x + 12, y);
      r.h = y + hh + 12 - r.y;
    }
    let fondo = Math.max(altezza, ...riquadri.map(r => r.y + r.h + 40)), rx = 24, rh = 0;
    const riga = [...perBu.entries()];
    for (const [areaId, lista] of riga) {
      const y = fondo + 40 + 28, hh = nodo(areaId, lista, rx + 12, y);
      riquadri.push({ areaId, titolo: areaId == null ? 'Senza BU riconosciuta' : null, x: rx, y: y - 28, w: NODO_L + 24, h: 28 + hh + 12 });
      rx += NODO_L + 24 + 20; rh = Math.max(rh, 28 + hh + 12);
    }
    altezza = Math.max(altezza, fondo + (riga.length ? 40 + rh + 40 : 0), ...riquadri.map(r => r.y + r.h + 40));
  }
  let larghezza = Math.max(0, ...[...pos.values()].map(p => p.x + NODO_L), ...riquadri.map(r => r.x + r.w)) + 40;
  // «da sistemare»: gli incarichi fuori dalla catena (radici che non sono il vertice), in colonna a destra
  const fuori = M.incarichi.filter(i => i.id !== M.vertice && (!i.riportaAIncaricoId || !incarico(i.riportaAIncaricoId)) && match(i, filtro));
  let dsBox = null;
  if (fuori.length) {
    const bx = larghezza + 20;
    fuori.forEach((i, n) => pos.set(i.id, { x: bx + 16, y: 96 + n * (NODO_A + 20) }));
    dsBox = { x: bx, y: 40, w: NODO_L + 32, h: 72 + fuori.length * (NODO_A + 20) };
    larghezza = bx + NODO_L + 72;
    altezza = Math.max(altezza, dsBox.y + dsBox.h + 40);
  }
  return { pos, linee, riquadri, persone, impilati, larghezza, altezza, dsBox, fuori: fuori.length };
}
function nodoPersone(box, f, n) {
  const per = Object.fromEntries(n.gruppi.map(g => [g.k, g.g.length]));
  const riassunto = n.gruppi.map(g => `${g.g.length} ${g.g.length === 1 ? g.k : g.l.toLowerCase()}`).join(' · ');
  const tessera = p => h('div.oi-pb-t.oi-pn-t', { title: [p.nome, mestiere(p)].filter(Boolean).join(' · ') }, foto(p.email, 22), h('span.oi-pb-n', h('b', p.nome), h('small', mestiere(p) || ' ')));
  const rifa = () => albero(box, f);
  return h('div.oi-pn', { style: { left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px` } },
    h('button.oi-pn-head', { type: 'button', 'data-cmd': '1', 'aria-expanded': String(n.aperto), on: { click: () => { if (n.aperto) alAperte.delete(n.key); else alAperte.add(n.key); rifa(); } } },
      h('span.oi-pn-tt', h('b', `Persone · ${n.lista.length}`), h('small', riassunto)), h('span.oi-pb-plus', n.aperto ? '−' : `+${n.lista.length}`)),
    n.aperto ? h('div.oi-pn-body', n.gruppi.map(g => {
      const gk = `${n.key}:${g.k}`, tutti = alTutti.has(gk), vis = tutti ? g.g : g.g.slice(0, 8);
      return h('div.oi-pn-g', h('div.oi-mxp-gt', `${g.l} · ${g.g.length}`), vis.map(tessera),
        g.g.length > 8 ? h('button.oi-mxp-more', { type: 'button', 'data-cmd': '1', on: { click: () => { if (tutti) alTutti.delete(gk); else alTutti.add(gk); rifa(); } } }, tutti ? 'Mostra meno' : `Mostra tutte e ${g.g.length}`) : null);
    })) : null);
}
function albero(box, f) {
  const ds = dsIds();
  if (!espansi.size && M.vertice) { espansi.add(M.vertice); for (const c of incarico(M.vertice)?.figli || []) espansi.add(c); }
  if (sel) for (const a of antenati(sel)) espansi.add(a);
  const L = layout(M.vertice, f);
  const path = sel ? new Set([...antenati(sel), sel]) : new Set();
  const world = h('div.oi-world', { style: { width: `${L.larghezza}px`, height: `${L.altezza}px` } });
  for (const r of L.riquadri) { const a = r.areaId == null ? null : area(r.areaId); world.append(h('div.oi-box', { style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }, 'aria-hidden': 'true' }, h('span', sq(a), a?.nome || r.titolo))); }
  for (const n of L.persone) world.append(nodoPersone(box, f, n));
  if (L.dsBox) world.append(h('div.oi-dsbox', { style: { left: `${L.dsBox.x}px`, top: `${L.dsBox.y}px`, width: `${L.dsBox.w}px`, height: `${L.dsBox.h}px` }, 'aria-hidden': 'true' }, h('b', ic('alert-triangle', 13), `Da sistemare · ${L.fuori}`), h('span', 'Fuori dalla catena dei riporti')));
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', L.larghezza); svg.setAttribute('height', L.altezza); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('oi-svg');
  const p1 = document.createElementNS(NS, 'path'), p2 = document.createElementNS(NS, 'path');
  p1.setAttribute('d', L.linee.filter(l => !l.figli.some(c => path.has(c))).map(l => l.d).join(' ')); p1.setAttribute('class', 'oi-l');
  p2.setAttribute('d', L.linee.filter(l => l.figli.length === 1 && path.has(l.figli[0])).map(l => l.d).join(' ')); p2.setAttribute('class', 'oi-l on');
  svg.append(p1, p2);
  world.append(svg);
  for (const [id, p] of L.pos) {
    const i = incarico(id);
    if (!i) continue;
    const a = area(i.businessUnitId);
    const fuoriCatena = fuoriIds().has(id);
    const daSist = ds.has(id);
    const att = (f.filtroArea || f.cerca) && !match(i, f) && !path.has(id);
    const cls = [id === sel ? 'sel' : path.has(id) ? 'path' : '', !i.ricopertoDaPersonaleId ? 'vac' : '', daSist ? 'bad' : '', att ? 'dim' : ''].join(' ');
    const nk = (i.figli || []).length;
    world.append(h('div.oi-n-wrap', { style: { left: `${p.x}px`, top: `${p.y}px` } },
      h('button.oi-n', { type: 'button', class: cls, 'aria-pressed': String(id === sel), 'aria-label': `${i.nome}, ${i.ricopertoDaPersonaleId ? nomeP(i.ricopertoDaPersonaleId) : 'vacante'}`, on: { click: () => { if (!dragged) f.select(id); } } },
        foto(i.ricopertoDaPersonaleId, 34),
        h('span.oi-n-t',
          h('span.l1', h('b', i.nome), i.approva && i.ricopertoDaPersonaleId ? h('span.oi-ap', ic('check', 11), 'Approva') : null),
          h('span.l2', { class: fuoriCatena ? 'rd' : !i.ricopertoDaPersonaleId ? 'am' : '' }, sq(a), `${i.ricopertoDaPersonaleId ? nomeP(i.ricopertoDaPersonaleId) : 'Vacante'} · ${a?.nome || 'senza area'}`))),
      nk && !fuoriCatena ? h('button.oi-plus', { type: 'button', 'data-cmd': '1', class: espansi.has(id) && L.impilati.has(id) ? 'left' : '', 'aria-expanded': String(espansi.has(id)),
        'aria-label': espansi.has(id) ? `Comprimi il ramo di ${i.nome}` : `Espandi il ramo di ${i.nome}`, on: { click: () => { if (espansi.has(id)) espansi.delete(id); else espansi.add(id); albero(box, f); } } },
      espansi.has(id) ? '−' : `+${i.nelRamo}`) : null));
  }
  // viewport con trascinamento e zoom
  const zoomLbl = h('span.oi-z', { 'aria-live': 'polite' });
  const vp = h('div.oi-vp', { role: 'group', 'aria-label': 'Albero dell\'organigramma' }, world);
  let dragged = false;
  const v = vistaAlbero || { x: 0, y: 0, k: 0.8 };
  const apply = () => { world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`; zoomLbl.textContent = `${Math.round(v.k * 100)}%`; vistaAlbero = { ...v }; };
  const adatta = () => {
    const k = Math.max(0.5, Math.min(1, (vp.clientWidth - 40) / L.larghezza, (vp.clientHeight - 80) / L.altezza));
    Object.assign(v, { k, x: Math.max(10, (vp.clientWidth - L.larghezza * k) / 2), y: 50 });
    apply();
  };
  const zoom = fz => { const cx = vp.clientWidth / 2, cy = vp.clientHeight / 2; const k2 = Math.min(2, Math.max(0.3, v.k * fz)); v.x = cx - (cx - v.x) * (k2 / v.k); v.y = cy - (cy - v.y) * (k2 / v.k); v.k = k2; apply(); };
  vp.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('[data-cmd]')) return;
    const sx = e.clientX, sy = e.clientY, ox = v.x, oy = v.y;
    dragged = false;
    const move = ev => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) dragged = true; v.x = ox + ev.clientX - sx; v.y = oy + ev.clientY - sy; apply(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setTimeout(() => { dragged = false; }, 0); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  });
  vp.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.1 : 0.9); }, { passive: false });
  const crumbs = sel ? h('nav.oi-crumbs', { 'aria-label': 'Percorso', 'data-cmd': '1' }, h('ol', [...antenati(sel), sel].map((id, n, arr) => h('li', n ? h('span.oi-sepc', { 'aria-hidden': 'true' }, '›') : null,
    h('button', { type: 'button', class: n === arr.length - 1 ? 'cur' : '', on: { click: () => f.select(id) } }, incarico(id)?.nome))))) : null;
  const ctl = h('div.oi-ctl', { 'data-cmd': '1' },
    h('button', { type: 'button', 'aria-label': 'Riduci', on: { click: () => zoom(0.8) } }, '−'), zoomLbl, h('button', { type: 'button', 'aria-label': 'Ingrandisci', on: { click: () => zoom(1.25) } }, '+'),
    h('span.oi-sepv', { 'aria-hidden': 'true' }),
    h('button', { type: 'button', title: 'Mostra tutto senza scendere sotto la leggibilità', on: { click: adatta } }, ic('expand', 14), 'Adatta'),
    h('button', { type: 'button', on: { click: () => { for (const i of M.incarichi) espansi.add(i.id); albero(box, f); } } }, 'Espandi tutto'),
    h('button', { type: 'button', on: { click: () => { espansi.clear(); if (M.vertice) espansi.add(M.vertice); albero(box, f); } } }, 'Comprimi tutto'));
  // minimappa
  const s = Math.min(220 / L.larghezza, 140 / L.altezza);
  const mini = h('div.oi-mini', { 'aria-hidden': 'true' }, [...L.pos.values()].map(p => h('i', { style: { left: `${p.x * s}px`, top: `${p.y * s}px`, width: `${Math.max(3, NODO_L * s)}px`, height: `${Math.max(2, NODO_A * s)}px` } })));
  vp.append(...[crumbs, ctl, mini].filter(Boolean));
  fill(box, vp, h('p.cv-small.cv-muted.oi-hint', 'Si trascina; rotella o − / + per lo zoom; «Adatta» mostra tutto; «+N» apre un ramo. Le squadre senza altri incarichi sotto si impilano in colonna; un riquadro d\'area avvolge chi apre un\'area diversa da chi sta sopra.'));
  if (vistaAlbero) apply(); else requestAnimationFrame(adatta);
}

// Per area (al telefono è la vista che conta): «Da sistemare» per motivo, poi Senza area, Area Lavori, funzionali.
function perArea(box, f) {
  const open = new Set(f.filtroArea ? [String(f.filtroArea)] : []);
  const blocco = (key, titolo, testa, corpo) => {
    const det = h('details.oi-acc', { open: open.has(key) || key === 'ds' }, h('summary', ic('chevron-down', 15), testa), corpo);
    return det;
  };
  const incRow = i => h('div.oi-li', h('button.oi-li-main', { type: 'button', on: { click: () => f.select(i.id) } }, foto(i.ricopertoDaPersonaleId, 32), lvPill(i.livelloOrganigrammaId), h('span', `${i.nome} · `, i.ricopertoDaPersonaleId ? nomeP(i.ricopertoDaPersonaleId) : pill('vacante', 'am'))),
    h('span.cv-row', { style: { gap: '12px' } }, h('span.cv-small.cv-muted', i.riportaAIncaricoId ? `riporta a ${nomeP(incarico(i.riportaAIncaricoId)?.ricopertoDaPersonaleId) || incarico(i.riportaAIncaricoId)?.nome}` : i.vertice ? 'vertice' : 'non riporta a nessuno'),
      RO ? bossLink(i.bossUrl) : null));
  const ds = M.daSistemare;
  const out = [];
  if (ds.length) {
    const perTipo = [...ds.reduce((m, d) => m.set(d.testo, (m.get(d.testo) || 0) + 1), new Map())];
    out.push(h('section.cv-card.oi-dscard', blocco('ds', 'Da sistemare', [h('b.rd', RO ? 'Da sistemare su BOSS' : 'Da sistemare'), pill(String(ds.length), 'rd')],
      h('div.oi-acc-b', h('div.cv-row', { style: { flexWrap: 'wrap', gap: '6px' } }, perTipo.map(([t, n]) => pill(`${t} · ${n}`, 'rd'))),
        RO ? h('p.cv-small.cv-muted', { style: { margin: '4px 0' } }, 'Li vedono gli amministratori e il team HR. Si sistemano su BOSS; alla lettura successiva spariscono da qui.') : null,
        ds.map(d => h('div.oi-li', h('span', h('b', d.testo), ` · ${d.nome}`),
        d.tipo === 'persona' ? (RO ? pill('da sistemare su BOSS', 'am') : h('button.btn.btn-sm', { type: 'button', on: { click: () => riportoPersonaDialog(d.email, () => location.reload()) } }, 'Scegli a chi riporta'))
          : d.motivo === 'esterno_senza_account' ? pill('invitalo da Utenti', 'am') : h('button.btn.btn-sm', { type: 'button', on: { click: () => f.select(d.id) } }, 'Apri')))))));
  }
  // chi sta sotto la Business Unit senza incarico (operai): niente responsabile, si mostra la qualifica
  const persRow = p => h('div.oi-li', h('span.cv-row', foto(p.email, 28), p.nome),
    h('span.cv-small.cv-muted', p.incarichi.length ? `${p.incarichi.length} incarichi` : p.buDaBoss ? [p.jobTitle || 'Senza incarico', p.buSecondarie?.length ? `anche ${p.buSecondarie.map(id => area(id)?.nome).filter(Boolean).join(', ')}` : null].filter(Boolean).join(' · ') : p.riportaAIncaricoId ? `riporta a ${incarico(p.riportaAIncaricoId)?.nome}` : 'non riporta a nessuno'));
  const areaBox = a => {
    const incs = M.incarichi.filter(i => (i.businessUnitId ?? null) === (a?.id ?? null) && match(i, f));
    const pers = M.persone.filter(p => (p.businessUnitId ?? null) === (a?.id ?? null) && a);
    if (a && !incs.length && !pers.length) return null;
    const resp = incs.find(i => i.responsabileArea);
    const nds = ds.filter(d => d.tipo === 'incarico' && incs.some(i => i.id === d.id)).length;
    return blocco(String(a?.id ?? 'none'), a?.nome || 'Senza area', [sq(a), h('b', a?.nome || 'Senza area'), h('span.cv-small.cv-muted', `${incs.length} incarichi${a ? ` · ${new Set([...incs.map(i => i.ricopertoDaPersonaleId).filter(Boolean), ...pers.map(p => p.email)]).size} persone` : ''}`), nds ? pill(`${nds} da sistemare`, 'am') : null],
      h('div.oi-acc-b', resp ? h('div.cv-small', 'Responsabile dell\'area: ', h('b', `${resp.nome} · ${nomeP(resp.ricopertoDaPersonaleId) || 'vacante'}`)) : null,
        incs.length ? h('div.cv-small.cv-muted', 'Incarichi') : null, incs.map(incRow),
        pers.length ? h('div.cv-small.cv-muted', 'Persone dell\'area (costo e commesse)') : null,
        pers.slice(0, 12).map(persRow),
        pers.length > 12 ? h('details.oi-more', h('summary.cv-small', `Mostra le altre ${pers.length - 12} persone`), pers.slice(12).map(persRow)) : null));
  };
  out.push(h('div.oi-grp', 'Senza area'), h('section.cv-card', areaBox(null)));
  for (const [tipo, t] of [['operativa', 'Area Lavori'], ['funzionale', 'Funzionali'], ['altro', 'Altro']]) {
    const items = M.aree.filter(a => a.tipo === tipo && a.attiva).map(areaBox).filter(Boolean);
    if (items.length) out.push(h('div.oi-grp', t), h('section.cv-card', items));
  }
  fill(box, h('div.oi-pa', out));
}

// Matrice: le persone senza incarico (operai, impiegati…) in una riga a parte, per BU. Solo da BOSS: serve la BU delle persone.
const mxAperte = new Set(), mxTutti = new Set();
const alAperte = new Set(), alTutti = new Set();  // Albero: nodi «Persone» aperti, e gruppi mostrati per intero
const PN_TESTA = 54, PN_GT = 22, PN_TESSERA = 34, PN_PIU = 26;  // altezze fisse: il riquadro d'area le somma
const GRUPPI = [['dirigente', 'Dirigenti', 'dirigente'], ['quadro', 'Quadri', 'quadro'], ['impiegato', 'Impiegati', 'impiegato'], ['operaio', 'Operai', 'operaio'], ['tirocinante', 'Tirocinanti', 'tirocinante'], ['altro', 'Altri', 'altro']];
function personeSenzaIncarico(f) {
  if (!M.persone.some(p => p.buVista != null)) return [];
  return M.persone.filter(p => p.inEntra && !(p.incarichi || []).length
    && (!f.filtroArea || (f.filtroArea === 'none' ? p.buVista == null : String(p.buVista) === String(f.filtroArea)))
    && (!f.cerca || [p.nome, p.jobTitle, mestiere(p), p.department].some(x => norm(x).includes(f.cerca))));
}
function cellaPersone(box, f, col, lista) {
  if (!lista.length) return null;
  const key = String(col.id ?? null);
  const aperta = mxAperte.has(key);
  const per = Object.fromEntries(GRUPPI.map(([k]) => [k, lista.filter(p => categoria(p) === k)]));
  const riassunto = GRUPPI.filter(([k]) => per[k].length).map(([k, l, un]) => `${per[k].length} ${per[k].length === 1 ? un : l.toLowerCase()}`).join(' · ');
  const tessera = p => h('div.oi-pb-t', { title: [p.nome, mestiere(p)].filter(Boolean).join(' · ') },
    foto(p.email, 24), h('span.oi-pb-n', h('b', p.nome), h('small', mestiere(p) || ' ')));
  const gruppo = ([k, l]) => {  // etichetta del gruppo, sempre al plurale
    const g = per[k]; if (!g.length) return null;
    const gk = `${key}:${k}`, tutti = mxTutti.has(gk), vis = tutti ? g : g.slice(0, 8);
    return h('div.oi-mxp-g', h('div.oi-mxp-gt', `${l} · ${g.length}`), vis.map(tessera),
      g.length > 8 ? h('button.oi-mxp-more', { type: 'button', on: { click: () => { if (tutti) mxTutti.delete(gk); else mxTutti.add(gk); matrice(box, f); } } }, tutti ? 'Mostra meno' : `Mostra tutte e ${g.length}`) : null);
  };
  return h('div.oi-mxp',
    h('button.oi-mxp-head', { type: 'button', 'aria-expanded': String(aperta), on: { click: () => { if (aperta) mxAperte.delete(key); else mxAperte.add(key); matrice(box, f); } } },
      h('b', `${lista.length} ${lista.length === 1 ? 'persona' : 'persone'}`), h('small', riassunto), h('span.oi-pb-plus', aperta ? '−' : `+${lista.length}`)),
    aperta ? h('div.oi-mxp-body', GRUPPI.map(gruppo)) : null);
}

// Persone per BU (da BOSS): tutte le persone, operai e impiegati, sotto la loro Business Unit: una scheda per BU, chiusa con i numeri,
// aperta con le persone. Non disegna riporti: non ce n'è una catena da mostrare.
// Operaio o impiegato lo dice il codice qualifica che manda BOSS (Oq, Os, Og, Oa, Oc · It, Ia · Q · D · Tf); chi non ce l'ha sta in «Altri».
let tipoBu = 'tutti';
const buAperte = new Set();
const QUALIFICHE = {
  oq: ['operaio', 'Operaio qualificato'], os: ['operaio', 'Operaio specializzato'], og: ['operaio', 'Operaio generico'],
  oa: ['operaio', 'Operaio apprendista'], oc: ['operaio', 'Operaio comune'],
  it: ['impiegato', 'Impiegato tecnico'], ia: ['impiegato', 'Impiegato amministrativo'],
  q: ['quadro', 'Quadro'], d: ['dirigente', 'Dirigente'], tf: ['tirocinante', 'Tirocinante'],
};
const qualificaDi = p => QUALIFICHE[norm(p.qualifica)] || null;
const categoria = p => qualificaDi(p)?.[0] || 'altro';
const eOperaio = p => categoria(p) === 'operaio';
const eImpiegato = p => categoria(p) === 'impiegato';
const mestiere = p => qualificaDi(p)?.[1] || p.jobTitle;
function personePerBu(box, f) {
  const filtrate = M.persone.filter(p => p.inEntra
    && (!f.filtroArea || (f.filtroArea === 'none' ? p.buVista == null : String(p.buVista) === String(f.filtroArea)))
    && (!f.cerca || [p.nome, p.jobTitle, p.department].some(x => norm(x).includes(f.cerca))));
  const nOp = filtrate.filter(eOperaio).length;
  const nImp = filtrate.filter(eImpiegato).length;
  const righe = filtrate.filter(p => tipoBu === 'tutti' || (tipoBu === 'operai' ? eOperaio(p) : tipoBu === 'impiegati' ? eImpiegato(p) : !eOperaio(p) && !eImpiegato(p)));
  const gruppi = new Map();
  for (const p of righe) gruppi.set(p.buVista ?? null, [...(gruppi.get(p.buVista ?? null) || []), p]);
  const ordine = [...M.aree.filter(a => gruppi.has(a.id)).map(a => a.id), ...(gruppi.has(null) ? [null] : [])];
  const tessera = p => h('div.oi-pb-t', { title: [p.nome, mestiere(p), p.buVistaSecondarie?.length ? `anche ${p.buVistaSecondarie.map(id => area(id)?.nome).filter(Boolean).join(', ')}` : null].filter(Boolean).join(' · ') },
    foto(p.email, 28),
    h('span.oi-pb-n', h('b', p.nome), h('small', [mestiere(p), p.buVistaSecondarie?.length ? `anche ${p.buVistaSecondarie.map(id => area(id)?.nome).filter(Boolean).join(', ')}` : null].filter(Boolean).join(' · ') || ' ')));
  const scheda = id => {
    const a = id == null ? null : area(id);
    const lista = gruppi.get(id);
    const key = String(id);
    const aperta = buAperte.has(key);
    const op = lista.filter(eOperaio).length, imp = lista.filter(eImpiegato).length, altri = lista.length - op - imp;
    return h('section.oi-pb-card', { class: id == null ? 'senza' : '' },
      h('button.oi-pb-head', { type: 'button', 'aria-expanded': String(aperta), on: { click: () => { if (aperta) buAperte.delete(key); else buAperte.add(key); personePerBu(box, f); } } },
        a ? sq(a) : ic('alert-triangle', 14),
        h('span.oi-pb-title', h('b', a?.nome || 'Senza BU riconosciuta'),
          h('small', `${lista.length} ${lista.length === 1 ? 'persona' : 'persone'} · ${op} ${op === 1 ? 'operaio' : 'operai'} · ${imp} ${imp === 1 ? 'impiegato' : 'impiegati'}${altri ? ` · ${altri} ${altri === 1 ? 'altro' : 'altri'}` : ''}`)),
        h('span.oi-pb-plus', aperta ? '−' : `+${lista.length}`)),
      aperta ? h('div.oi-pb-body', lista.map(tessera)) : null);
  };
  const chip = (k, label, n) => h('button', { type: 'button', class: k === tipoBu ? 'on' : '', 'aria-pressed': String(k === tipoBu), on: { click: () => { tipoBu = k; personePerBu(box, f); } } }, `${label} `, h('span.cv-muted', String(n)));
  fill(box,
    h('div.oi-pb-bar',
      h('div.seg', { role: 'group', 'aria-label': 'Quali persone' }, chip('tutti', 'Tutti', filtrate.length), chip('operai', 'Operai', nOp), chip('impiegati', 'Impiegati', nImp), chip('altri', 'Altri', filtrate.length - nOp - nImp)),
      h('span.oi-pb-btns',
        h('button.btn.btn-sm', { type: 'button', on: { click: () => { for (const id of ordine) buAperte.add(String(id)); personePerBu(box, f); } } }, 'Apri tutte'),
        h('button.btn.btn-sm', { type: 'button', on: { click: () => { buAperte.clear(); personePerBu(box, f); } } }, 'Chiudi tutte'))),
    ordine.length ? h('div.oi-pb-grid', ordine.map(scheda)) : h('div.card.empty', 'Nessuna persona trovata.'),
    h('p.cv-small.cv-muted.oi-hint', 'Ogni persona sta sotto la sua Business Unit come la manda BOSS; chi ne ha due sta sotto la prima. Nessuna linea: qui non ci sono riporti, solo chi fa parte di quale BU. Operai e impiegati sono quelli della qualifica in BOSS; «Altri» sono quadri, dirigenti, tirocinanti e chi non ha la qualifica.'));
}

// ── scheda di un incarico ────────────────────────────────────────────────────────────────────────────
async function schedaIncarico(box, id, reload, close) {
  const i = incarico(id);
  const a = area(i.businessUnitId);
  const chi = persona(i.ricopertoDaPersonaleId);
  const altri = chi ? chi.incarichi.filter(x => x !== id).map(x => incarico(x)?.nome).filter(Boolean) : [];
  const ds = M.daSistemare.filter(d => d.tipo === 'incarico' && d.id === id);
  if (PUB) return schedaPersona(box, i, a, chi, altri, ds, close);
  fill(box,
    h('div.cv-row', { style: { justifyContent: 'space-between' } }, h('span.cv-small.cv-muted', 'Incarico'), h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: close } }, 'Chiudi')),
    h('h3.oi-h3', i.nome),
    h('div.cv-row', { style: { flexWrap: 'wrap', gap: '8px' } }, lvPill(i.livelloOrganigrammaId), h('span.cv-row.cv-small', sq(a), a?.nome || 'Senza area', i.responsabileArea ? ' · responsabile dell\'area' : '')),
    ds.length ? h('div.oi-warn', ic('alert-triangle', 14), ds.map(d => d.testo).join(' · ')) : null,
    chi ? h('div.cv-row', foto(chi.email, 40), h('div', h('b', chi.nome), h('div.cv-small.cv-muted', [chi.esterno ? 'esterno' : chi.jobTitle, altri.length ? `ricopre anche ${altri.join(', ')}` : null].filter(Boolean).join(' · ')))) : h('div', pill('Vacante', 'am'), h('span.cv-small.cv-muted', ' le richieste salgono')),
    h('div.oi-kv', h('span.cv-small.cv-muted', 'Riporta a'), h('span', i.riportaAIncaricoId ? `${incarico(i.riportaAIncaricoId)?.nome} · ${nomeP(incarico(i.riportaAIncaricoId)?.ricopertoDaPersonaleId) || 'vacante'}` : i.vertice ? 'nessuno: è il vertice' : 'nessuno')),
    chi ? h('div.oi-kv.col', h('span.cv-small.cv-muted', `Chi approva le richieste di ${chi.nome.split(' ')[0]}`), h('span', approvaTxt(chi.chiApprova))) : null,
    h('div.oi-kv', h('span.cv-small.cv-muted', 'Riporti diretti'), h('span', `${i.figli.length} incarichi · ${i.riporti.length} persone`)),
    h('div.oi-kv', h('span.cv-small.cv-muted', 'Nel ramo'), h('span', `${i.nelRamo} persone`)),
    RO ? h('div.oi-acts', h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'L\'organigramma si modifica su BOSS: qui si guarda soltanto.'), bossLink(i.bossUrl || chi?.bossUrl)) : h('div.oi-acts',
      h('button.btn.btn-primary', { type: 'button', on: { click: () => riportoIncaricoDialog(i, reload) } }, 'Cambia riporto e livello'),
      h('button.btn', { type: 'button', on: { click: () => ricopertoDialog(i, reload) } }, 'Cambia chi lo ricopre'),
      h('div.cv-row', { style: { gap: '6px' } },
        h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: () => incaricoDialog(i, reload) } }, 'Modifica'),
        chi && chi.incarichi.length > 1 && chi.incaricoPrincipaleId !== id ? h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: () => azione({ azione: 'impostaPrincipale', email: chi.email, incaricoId: id }, reload, 'Incarico principale cambiato') } }, 'Rendilo principale') : null,
        h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: async () => { if (await confirmDialog(`Disattivare «${i.nome}»? Per l'organigramma non esisterà più.`, { ok: 'Disattiva', danger: true })) azione({ azione: 'disattivaIncarico', incaricoId: id }, reload, 'Incarico disattivato'); } } }, 'Disattiva'))));
}

// ── stato del collegamento con BOSS (tavole 2 e 7 del canvas ALM2-124) ──────────────────────────────────
async function bossStato(box, reload) {
  let s;
  try { s = await get('/api/impostazioni/organigramma/boss', { quiet: true }); } catch { return; }
  const sy = s.sync || {};
  const daBoss = sy.source === 'boss';
  const errore = daBoss && sy.last_error && (!sy.synced_at || new Date(sy.last_error_at) >= new Date(sy.synced_at));
  const num = (n, l) => h('div.oi-num', h('b', String(n ?? 0)), h('span', l));
  const aggiorna = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    aggiorna.disabled = true;
    try { const r = await post('/api/impostazioni/organigramma/sync', {}); toast(`Organigramma aggiornato da BOSS: ${r.people} persone${r.changes ? `, ${r.changes} cambi` : ''}`); reload(); } catch { aggiorna.disabled = false; }
  } } }, ic('refresh', 15), errore ? 'Riprova' : 'Aggiorna da BOSS');
  let badge, testo, azioni = [];
  if (!daBoss && !s.configured) {
    badge = pill('BOSS non collegato', '');
    testo = 'Finché BOSS non è collegato l\'organigramma resta quello di Microsoft. Servono l\'endpoint di BOSS pubblicato (BSAL-1773) e BOSS_PERSONALE_URL e BOSS_PERSONALE_TOKEN su Railway.';
  } else if (!daBoss) {
    badge = pill('BOSS pronto', 'or');
    testo = 'BOSS risponde. Prima di passare guarda chi cambia ruolo: da lì in poi persone e organigramma arrivano solo da BOSS, ogni notte.';
    azioni = [h('button.btn.btn-primary', { type: 'button', on: { click: () => anteprimaBoss(reload) } }, 'Passa a BOSS…')];
  } else if (!s.configured) {
    badge = h('span.oi-err', h('i', '!'), 'BOSS non collegato');
    testo = `Resta l'ultima lettura (${quando(sy.synced_at)}). Su Railway mancano BOSS_PERSONALE_URL e BOSS_PERSONALE_TOKEN.`;
  } else if (errore) {
    badge = h('span.oi-err', h('i', '!'), 'BOSS non risponde');
    testo = `Ultima lettura riuscita ${quando(sy.synced_at)} · ${sy.last_error}. Nessuno sparisce dall'organigramma per un errore di BOSS.`;
    azioni = [aggiorna];
  } else {
    badge = pill('BOSS collegato', 'gr');
    testo = `Ultima lettura ${quando(sy.synced_at)}${sy.synced_by_name ? ` · ${sy.synced_by_name}` : ' · da sola, di notte'}.`;
    azioni = [aggiorna];
  }
  fill(box, h('section.cv-card.oi-stato',
    h('div.oi-stato-l', badge, h('p.cv-small', { style: { margin: 0 } }, testo)),
    daBoss ? h('div.oi-nums', num(sy.people, 'persone attive'), num(s.incarichi, 'incarichi'), num(s.vacanti, 'vacanti'), num(sy.changes, 'cambi dall\'ultima lettura')) : null,
    h('div.oi-stato-a', azioni)),
  daBoss ? h('div.oi-ro', ic('lock', 15), 'In sola lettura. Incarichi, persone, riporti, aree e livelli si cambiano su BOSS; qui arrivano con la lettura successiva.') : null);
}

async function anteprimaBoss(reload) {
  const body = h('div.oi-form', loading());
  const ok = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Passa a BOSS');
  const m = cvModal({ title: h('div', h('div.cv-small.cv-muted', 'Persone e organigramma'), h('h2', 'Passare a BOSS')), body, size: 'lg',
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok] });
  let a;
  try { a = await post('/api/impostazioni/organigramma/boss/anteprima', {}); } catch (err) { fill(body, h('p', err.message || 'BOSS non risponde')); return; }
  const lista = (arr, f) => (arr.length ? h('ul.oi-prev', arr.slice(0, 40).map(x => h('li', f(x))), arr.length > 40 ? h('li.cv-muted', `e altri ${arr.length - 40}`) : null) : h('p.cv-small.cv-muted', 'nessuno'));
  fill(body,
    h('p', `BOSS manda ${a.persone} persone e ${a.incarichi} incarichi (oggi in Alma ${a.prima} persone, da Microsoft).`),
    a.sospetto ? h('div.oi-warn', ic('alert-triangle', 14), 'BOSS manda meno della metà delle persone di oggi: controlla prima di passare.') : null,
    h('h4', `Cambiano ruolo (${a.cambiano.length})`), lista(a.cambiano, x => [h('b', x.name), ` · ${x.prima} → ${x.dopo}`]),
    h('h4', `Non sono in BOSS (${a.escono.length})`), h('p.cv-small.cv-muted', 'Escono dall\'organigramma; se entrano in Alma Space sono Ospite. Un amministratore può dare un ruolo a mano.'), lista(a.escono, x => x.name),
    h('h4', `Nuovi rispetto a Microsoft (${a.entrano.length})`), lista(a.entrano, x => x.name),
    h('p.cv-small.cv-muted', 'I ruoli dati a mano restano. La Direzione si riconosce dal livello dell\'incarico in BOSS (Vertice e Direzione).'));
  ok.disabled = false;
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    try { const r = await post('/api/impostazioni/organigramma/boss/applica', {}); toast(`Fatto: ${r.people} persone da BOSS`); m.close(); reload(); } catch { ok.disabled = false; }
  });
}

// Persone › Organigramma: la scheda parla della persona (tavola 3 del canvas ALM2-124).
function schedaPersona(box, i, a, chi, altri, ds, close) {
  const l = livello(i.livelloOrganigrammaId);
  const su = incarico(i.riportaAIncaricoId);
  const sopra = su ? (su.ricopertoDaPersonaleId ? `${nomeP(su.ricopertoDaPersonaleId)} · ${su.nome}` : `${su.nome} · vacante`) : i.vertice ? 'nessuno: è il vertice' : 'nessuno';
  const sotto = [...i.figli.map(c => incarico(c)).filter(Boolean).map(c => (c.ricopertoDaPersonaleId ? nomeP(c.ricopertoDaPersonaleId) : `${c.nome} (vacante)`)), ...i.riporti.map(nomeP)];
  const kv = (k, val) => h('div.oi-kv', h('span.cv-small.cv-muted', k), h('span', val));
  fill(box,
    h('div.cv-row', { style: { justifyContent: 'space-between', alignItems: 'flex-start' } },
      h('div.cv-row', { style: { gap: '14px' } }, foto(chi?.email, 64), h('div', h('h3.oi-h3', chi ? chi.nome : 'Vacante'), h('div.cv-small.cv-muted', i.nome))),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', 'aria-label': 'Chiudi', on: { click: close } }, ic('x', 15))),
    ds.length ? h('div.oi-warn', ic('alert-triangle', 14), ds.map(d => d.testo).join(' · ')) : null,
    kv('Area', h('span.cv-row', sq(a), a ? `${a.nome}${a.tipo === 'operativa' ? ' · Business Unit' : ''}` : 'Senza area')),
    kv('Livello', l ? `${l.ordine} · ${l.nome}${l.approva ? ' · approva' : ''}` : 'senza livello'),
    kv('Riporta a', sopra),
    kv('Riporti', sotto.length ? (sotto.length > 4 ? `${sotto.slice(0, 4).join(', ')} e altri ${sotto.length - 4}` : sotto.join(', ')) : 'nessuno'),
    chi ? kv('Altri incarichi', altri.length ? altri.join(', ') : 'nessuno') : null,
    chi ? kv('Email', chi.email) : null,
    chi?.ruolo ? h('div.oi-alma', h('b', 'In Alma Space'), h('span', `Ruolo: ${chi.ruolo}`), h('span', `Ticket aperti: ${chi.ticketAperti || 0}`)) : null,
    chi ? h('div.oi-acts.row2',
      h('button.btn.btn-primary', { type: 'button', on: { click: () => (chi.oid ? openChatWith([chi.oid]) : openChatWithEmails([chi.email])) } }, ic('message', 15), 'Scrivi su Teams'),
      h('button.btn', { type: 'button', on: { click: () => openMailComposer({ to: [chi.email] }) } }, ic('mail', 15), 'Email')) : null,
    h('div.oi-foot', h('span.cv-small.cv-muted', chi?.foto ? 'Da BOSS · foto dal profilo Microsoft' : 'Da BOSS'), bossLink(chi?.bossUrl || i.bossUrl)));
}

// ── azioni con anteprima ─────────────────────────────────────────────────────────────────────────────
async function azione(body, reload, msg) {
  const r = await post('/api/organigramma/azione', body);
  toast(r.cambiano ? `${msg}: ${r.cambiano} ${r.cambiano === 1 ? 'persona cambia' : 'persone cambiano'} approvatore` : msg);
  reload();
}
// Finestra con anteprima del server: ricalcola a ogni modifica dei campi, «Conferma» spento se ci sono errori.
function dialogAnteprima({ titolo, sottotitolo, campi, corpo, okLabel = 'Conferma', reload, msg }) {
  const prev = h('div.oi-prev');
  let ultimo = null;
  const okBtn = h('button.btn.btn-primary', { type: 'button', disabled: true }, okLabel);
  const ricalcola = debounce(async () => {
    const b = corpo();
    if (!b) { fill(prev); okBtn.disabled = true; return; }
    const r = await post('/api/organigramma/anteprima', b, { quiet: true }).catch(e => ({ errori: [e.message] }));
    ultimo = b;
    okBtn.disabled = r.errori.length > 0;
    fill(prev,
      h('div.cv-small.oi-prev-t', 'Anteprima del server'),
      r.prima || r.dopo ? Object.keys({ ...(r.prima || {}), ...(r.dopo || {}) }).map(k => h('div.oi-pr', h('span.cv-small.cv-muted', k.replace(/_/g, ' ')), h('span.b', String(r.prima?.[k] ?? '—')), h('span.a', String(r.dopo?.[k] ?? '—')))) : null,
      r.errori.length ? h('div.oi-blk', h('b', 'Così non si può: '), r.errori.join(' · ')) : null,
      !r.errori.length ? (r.cambiano?.length ? h('div', h('div.cv-small', `Chi cambia approvatore (${r.cambiano.length}). Le richieste già fatte restano a chi le aveva.`),
        h('div.oi-tblwrap', h('table.oi-tbl', h('thead', h('tr', h('th', 'Chi'), h('th', 'Oggi approva'), h('th', 'Dopo approva'))),
          h('tbody', r.cambiano.slice(0, 30).map(c => h('tr', h('td', c.nome), h('td', c.prima), h('td', h('b', c.dopo)))))))) : h('div.cv-small.cv-muted', 'Nessuno cambia approvatore.')) : null);
  }, 250);
  const m = cvModal({
    title: h('div', sottotitolo ? h('div.cv-small.cv-muted', sottotitolo) : null, h('h2', titolo)),
    body: h('div.oi-form', campi, prev),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), okBtn],
  });
  okBtn.addEventListener('click', async () => { okBtn.disabled = true; try { await azione(ultimo, reload, msg); m.close(); } catch { okBtn.disabled = false; } });
  m.box.addEventListener('input', ricalcola);
  m.box.addEventListener('change', ricalcola);
  ricalcola();
  return m;
}
const fld = (label, el, hint) => h('label.oi-fld', h('span.oi-lbl', label), el, hint ? h('span.cv-small.cv-muted', hint) : null);
const sel_ = (opts, value, attrs = {}) => h('select.input', attrs, opts.map(([k, l, dis]) => h('option', { value: k ?? '', selected: String(k ?? '') === String(value ?? ''), disabled: !!dis }, l)));
const optsPersone = () => [['', 'Nessuno (vacante)'], ...M.persone.map(p => [p.email, `${p.nome}${p.esterno ? ' · esterno' : ''}`])];
const optsAree = () => [['', 'Senza area'], ...M.aree.filter(a => a.attiva).map(a => [a.id, a.nome])];
const optsLivelli = () => [['', 'Senza livello'], ...M.livelli.filter(l => l.attivo).map(l => [l.id, `${l.ordine} · ${l.nome}${l.approva ? ' (approva)' : ''}`])];
// incarichi a cui si può riportare: livello più alto di quello scelto, fuori dal ramo
function optsRiporto(self, livelloId) {
  const ord = livello(Number(livelloId))?.ordine;
  const ramo = new Set();
  if (self) { const st = [self.id]; while (st.length) { const c = st.pop(); ramo.add(c); st.push(...(incarico(c)?.figli || [])); } }
  return [['', 'Nessuno (vertice)'], ...M.incarichi.filter(i => !ramo.has(i.id)).sort((a, b) => (livello(a.livelloOrganigrammaId)?.ordine ?? 99) - (livello(b.livelloOrganigrammaId)?.ordine ?? 99) || a.nome.localeCompare(b.nome))
    .map(i => { const o = livello(i.livelloOrganigrammaId)?.ordine; const no = ord != null && o != null && o >= ord; return [i.id, `${i.nome} · ${nomeP(i.ricopertoDaPersonaleId) || 'vacante'}${o ? ` (${o})` : ''}${no ? ' — livello non più alto' : ''}`, no]; })];
}

function incaricoDialog(i, reload) {
  const nome = h('input.input', { value: i?.nome || '', maxlength: 120, placeholder: 'es. Responsabile Reti BP/MP' });
  const ar = sel_(optsAree(), i?.businessUnitId);
  const resp = h('input', { type: 'checkbox', checked: !!i?.responsabileArea });
  if (i) {
    return dialogAnteprima({ titolo: `Modifica «${i.nome}»`, sottotitolo: 'Incarico', reload, msg: 'Incarico modificato', okLabel: 'Salva',
      campi: h('div.oi-form', fld('Nome', nome), fld('Area', ar), h('label.cv-row', resp, 'È il responsabile dell\'area')),
      corpo: () => ({ azione: 'modificaIncarico', incaricoId: i.id, nome: nome.value, businessUnitId: ar.value ? Number(ar.value) : null, responsabileArea: resp.checked }) });
  }
  const lv = sel_(optsLivelli(), '');
  const rip = sel_(optsRiporto(null, ''), M.vertice || '');
  const ric = sel_(optsPersone(), '');
  lv.addEventListener('change', () => { const cur = rip.value; fill(rip, optsRiporto(null, lv.value).map(([k, l, d]) => h('option', { value: k ?? '', disabled: !!d, selected: String(k) === cur }, l))); });
  return dialogAnteprima({ titolo: 'Nuovo incarico', reload, msg: 'Incarico creato', okLabel: 'Crea l\'incarico',
    campi: h('div.oi-form', fld('Nome', nome), h('div.oi-two', fld('Area', ar), fld('Livello', lv)), fld('Riporta a', rip, 'Solo incarichi di un livello più alto. Niente cicli.'), fld('Ricoperto da', ric, 'Vuoto = vacante.'), h('label.cv-row', resp, 'È il responsabile dell\'area')),
    corpo: () => (nome.value.trim() ? { azione: 'creaIncarico', nome: nome.value, businessUnitId: ar.value ? Number(ar.value) : null, livelloOrganigrammaId: lv.value ? Number(lv.value) : null,
      riportaAIncaricoId: rip.value ? Number(rip.value) : null, ricopertoDaPersonaleId: ric.value || null, responsabileArea: resp.checked } : null) });
}
function riportoIncaricoDialog(i, reload) {
  const lv = sel_(optsLivelli(), i.livelloOrganigrammaId);
  const rip = sel_(optsRiporto(i, i.livelloOrganigrammaId), i.riportaAIncaricoId);
  lv.addEventListener('change', () => { const cur = rip.value; fill(rip, optsRiporto(i, lv.value).map(([k, l, d]) => h('option', { value: k ?? '', disabled: !!d, selected: String(k) === cur }, l))); });
  return dialogAnteprima({ titolo: `Cambia riporto e livello · ${i.nome}`, sottotitolo: 'Incarico', reload, msg: 'Riporto e livello cambiati',
    campi: h('div.oi-form', fld('Livello', lv), fld('Riporta a', rip, 'Solo incarichi di un livello più alto, fuori dal ramo di questo incarico.')),
    corpo: () => ({ azione: 'cambiaRiportoIncarico', incaricoId: i.id, livelloOrganigrammaId: lv.value ? Number(lv.value) : null, riportaAIncaricoId: rip.value ? Number(rip.value) : null, updatedAt: i.updatedAt }) });
}
function ricopertoDialog(i, reload) {
  const ric = sel_(optsPersone(), i.ricopertoDaPersonaleId);
  return dialogAnteprima({ titolo: `Chi ricopre «${i.nome}»`, sottotitolo: 'Incarico', reload, msg: 'Cambiato chi ricopre l\'incarico',
    campi: h('div.oi-form', fld('Ricoperto da', ric, 'Chi riporta a questo incarico resta al suo posto e segue il nuovo titolare.')),
    corpo: () => ({ azione: 'cambiaRicopertoDa', incaricoId: i.id, ricopertoDaPersonaleId: ric.value || null, updatedAt: i.updatedAt }) });
}
function riportoPersonaDialog(email, reload) {
  const p = persona(email);
  const rip = sel_([['', 'Nessuno'], ...M.incarichi.map(i => [i.id, `${i.nome} · ${nomeP(i.ricopertoDaPersonaleId) || 'vacante'}`])], p?.riportaAIncaricoId);
  return dialogAnteprima({ titolo: `A chi riporta ${p?.nome || email}`, sottotitolo: 'Persona', reload, msg: 'Cambiato a chi riporta',
    campi: h('div.oi-form', fld('Riporta a', rip, 'Si riporta a un incarico, non a una persona: se cambia chi lo ricopre, si segue il nuovo.')),
    corpo: () => ({ azione: 'cambiaRiportoPersona', email, riportaAIncaricoId: rip.value ? Number(rip.value) : null }) });
}

// ── scheda Persone ───────────────────────────────────────────────────────────────────────────────────
function personeTab(box, reload) {
  let filtro = 'tutte', q = '';
  const ds = new Set(M.daSistemare.filter(d => d.tipo === 'persona').map(d => d.email));
  const table = h('div');
  const draw = () => {
    const list = M.persone.filter(p => (filtro === 'tutte' || (filtro === 'incarichi' && p.incarichi.length) || (filtro === 'esterni' && p.esterno) || (filtro === 'ds' && ds.has(p.email)))
      && (!q || norm(p.nome).includes(q) || p.email.includes(q)));
    fill(table, list.length ? h('div.oi-tblwrap', h('table.cv-tbl', h('thead', h('tr', h('th', 'Persona'), h('th', 'Incarichi'), h('th', 'Riporta a'), h('th', 'Area (costo e commesse)'), h('th', 'Chi approva le sue richieste'))),
      h('tbody', list.map(p => h('tr', { class: ds.has(p.email) ? 'oi-trbad' : '' },
        h('td', h('div.cv-row', av(p.nome, p.esterno ? 'bl' : ''), h('div', h('b', p.nome), h('div.cv-small.cv-muted', p.esterno ? `${p.email} · esterno${p.account ? '' : ' senza account'}` : p.jobTitle || p.email)))),
        h('td', p.incarichi.length ? h('div.cv-row', { style: { flexWrap: 'wrap', gap: '4px' } }, p.incarichi.map(id => pill(`${incarico(id)?.nome}${id === p.incaricoPrincipaleId && p.incarichi.length > 1 ? ' · principale' : ''}`, id === p.incaricoPrincipaleId ? 'or' : ''))) : h('span.cv-muted', 'nessuno')),
        h('td', p.incarichi.length ? h('span.cv-muted', `da ${incarico(p.incaricoPrincipaleId)?.nome}`) : RO ? h('span', p.riportaAIncaricoId ? incarico(p.riportaAIncaricoId)?.nome : '—') : h('button.btn.btn-sm', { type: 'button', on: { click: () => riportoPersonaDialog(p.email, reload) } }, p.riportaAIncaricoId ? incarico(p.riportaAIncaricoId)?.nome : 'Scegli…')),
        h('td', sel_(optsAree(), p.businessUnitId, { disabled: RO, 'aria-label': `Area di ${p.nome}`, style: { minHeight: '32px', height: '32px' }, on: { change: e => azione({ azione: 'areaPersona', email: p.email, businessUnitId: e.target.value ? Number(e.target.value) : null }, reload, 'Area cambiata') } })),
        h('td', approvaTxt(p.chiApprova))))))) : emptyState('users', 'Nessuno con questi filtri.'));
  };
  const n = k => M.persone.filter(p => (k === 'incarichi' ? p.incarichi.length : k === 'esterni' ? p.esterno : ds.has(p.email))).length;
  fill(box, h('section.cv-card',
    h('div.cv-ch', seg([['tutte', 'Tutte', M.persone.length], ['incarichi', 'Con incarichi', n('incarichi')], ['esterni', 'Esterni', n('esterni')], ['ds', 'Da sistemare', n('ds') || null]], filtro, k => { filtro = k; draw(); }, { label: 'Quali persone' }),
      h('div.cv-ch-r', h('input.input', { type: 'search', placeholder: 'Cerca per nome', 'aria-label': 'Cerca', on: { input: debounce(e => { q = norm(e.target.value); draw(); }, 150) } }),
        RO ? null : h('button.btn', { type: 'button', on: { click: () => esternoDialog(reload) } }, ic('user-plus', 15), 'Persona esterna'))),
    table, h('div.cv-cardfoot.cv-small.cv-muted', 'Chi ricopre incarichi parte dal suo incarico principale; gli altri riportano a un incarico. L\'area è separata dagli incarichi. Le persone nuove di Entra arrivano ogni notte.')));
  draw();
}
function esternoDialog(reload) {
  const nome = h('input.input', { maxlength: 120 });
  const email = h('input.input', { type: 'email', maxlength: 200 });
  const m = cvModal({ title: 'Persona esterna', body: h('div.oi-form', h('p.cv-small.cv-muted', 'Consulenti e responsabili non assunti: possono ricoprire incarichi e approvare. Per approvare devono entrare in Alma Space.'), fld('Nome e cognome', nome), fld('Email', email)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await azione({ azione: 'registraEsterno', nome: nome.value, email: email.value }, reload, 'Persona esterna aggiunta'); m.close(); } } }, 'Aggiungi')] });
}

// ── scheda Livelli e aree ────────────────────────────────────────────────────────────────────────────
function livelliTab(box, reload) {
  const uso = id => M.incarichi.filter(i => i.livelloOrganigrammaId === id).length;
  const ids = M.livelli.map(l => l.id);
  const sposta = async (n, d) => { const x = [...ids]; [x[n], x[n + d]] = [x[n + d], x[n]]; await post('/api/organigramma/livelli/ordine', { ids: x }); toast('Livelli riordinati'); reload(); };
  const areaChip = a => h('button.oi-areachip', { type: 'button', disabled: RO, class: a.attiva ? '' : 'off', on: { click: () => { if (!RO) areaDialog(a, reload); } } }, sq(a), a.nome, h('i', String(M.persone.filter(p => p.businessUnitId === a.id).length)));
  fill(box, h('div.oi-two-col',
    h('section.cv-card.pad',
      h('div.cv-row', { style: { justifyContent: 'space-between' } }, h('h3.cv-t', 'Livelli dell\'organigramma'), RO ? null : h('button.btn.btn-sm', { type: 'button', on: { click: async () => { const nome = await promptDialog('Nuovo livello', { label: 'Nome del livello', ok: 'Aggiungi' }); if (nome) { await post('/api/organigramma/livelli', { nome, approva: true }); reload(); } } } }, ic('plus', 14), 'Livello')),
      h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Ordine 1 = in cima. Un incarico riporta sempre a uno di livello più alto; un vice si fa con un livello in più. Un livello non si cancella: si disattiva. Il riordino che rompe dei riporti viene rifiutato.'),
      h('div.oi-tblwrap', h('table.cv-tbl.oi-lvtbl', h('thead', h('tr', h('th', 'Ordine'), h('th', 'Livello'), h('th', 'Approva'), h('th', 'Attivo'), h('th.num', 'Incarichi'))),
        h('tbody', M.livelli.map((l, n) => h('tr',
          h('td', h('div.cv-row', { style: { gap: '2px' } }, String(l.ordine), h('button.btn.btn-ghost.btn-sm', { type: 'button', disabled: RO || n === 0, 'aria-label': `Sposta su ${l.nome}`, on: { click: () => sposta(n, -1) } }, ic('chevron-up', 14)),
            h('button.btn.btn-ghost.btn-sm', { type: 'button', disabled: RO || n === ids.length - 1, 'aria-label': `Sposta giù ${l.nome}`, on: { click: () => sposta(n, 1) } }, ic('chevron-down', 14)))),
          h('td', h('input.input', { value: l.nome, disabled: RO, 'aria-label': 'Nome del livello', style: { minHeight: '32px', height: '32px' }, on: { change: async e => { await patch(`/api/organigramma/livelli/${l.id}`, { nome: e.target.value }); reload(); } } })),
          h('td', h('label.cv-row', h('input', { type: 'checkbox', checked: l.approva, disabled: RO, on: { change: async e => { await patch(`/api/organigramma/livelli/${l.id}`, { approva: e.target.checked }); reload(); } } }), l.approva ? 'sì' : 'no')),
          h('td', h('input', { type: 'checkbox', checked: l.attivo, disabled: RO, 'aria-label': 'Attivo', on: { change: async e => { await patch(`/api/organigramma/livelli/${l.id}`, { attivo: e.target.checked }); reload(); } } })),
          h('td.num', String(uso(l.id)))))))),
      h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Chi non ricopre incarichi non approva mai.')),
    h('section.cv-card.pad',
      h('div.cv-row', { style: { justifyContent: 'space-between' } }, h('h3.cv-t', 'Aree'), RO ? null : h('button.btn.btn-sm', { type: 'button', on: { click: () => areaDialog(null, reload) } }, ic('plus', 14), 'Area')),
      [['funzionale', 'Funzionali'], ['operativa', 'Operative · Area Lavori (etichetta di raggruppamento, non un\'area)'], ['altro', 'Altro']].map(([t, l]) => h('div', h('div.cv-small.cv-muted', { style: { marginBottom: '8px' } }, l), h('div.oi-areas', M.aree.filter(a => a.tipo === t).map(areaChip)))),
      h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Le aree restano piatte: dicono dove va il costo e quali commesse si vedono. Le regioni sono incarichi dentro l\'area, non sotto-aree.'))));
}
function areaDialog(a, reload) {
  const nome = h('input.input', { value: a?.nome || '', maxlength: 80 });
  const tipo = sel_([['funzionale', 'Funzionale'], ['operativa', 'Operativa (Area Lavori)'], ['altro', 'Altro']], a?.tipo || 'funzionale');
  const cc = h('input.input', { value: a?.centroCosto || '', maxlength: 40, placeholder: 'es. RET-BP' });
  const att = h('input', { type: 'checkbox', checked: a ? a.attiva : true });
  const m = cvModal({ title: a ? `Area «${a.nome}»` : 'Nuova area', body: h('div.oi-form', fld('Nome', nome), fld('Tipo', tipo), a ? fld('Centro di costo', cc) : null, a ? h('label.cv-row', att, 'Attiva') : null),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      if (a) await patch(`/api/organigramma/aree/${a.id}`, { nome: nome.value, tipo: tipo.value, centroCosto: cc.value, attiva: att.checked });
      else await post('/api/organigramma/aree', { nome: nome.value, tipo: tipo.value });
      toast('Area salvata'); m.close(); reload();
    } } }, 'Salva')] });
}

// ── scheda Storia ────────────────────────────────────────────────────────────────────────────────────
async function storiaTab(box) {
  const rows = await get('/api/organigramma/storia');
  const val = x => (x == null ? '—' : Array.isArray(x) ? x.join(', ') : typeof x === 'object' ? Object.entries(x).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ') : String(x));
  fill(box, h('section.cv-card.pad', rows.length ? rows.map(r => h('div.oi-ev', h('div.oi-when', fmtDateTime(r.at)), h('div', { style: { flex: 1, minWidth: 0 } },
    h('div.cv-row', { style: { flexWrap: 'wrap' } }, h('b', `${r.azione}${r.oggetto ? ` · ${r.oggetto}` : ''}`), r.persone_cambiate ? pill(`${r.persone_cambiate} cambiano approvatore`, 'am') : null),
    h('div.cv-small.cv-muted', r.name || 'Sistema'),
    r.prima || r.dopo ? h('div.oi-diff', h('div.b', h('span.cv-small.cv-muted', 'Prima'), h('div', val(r.prima))), h('div.a', h('span.cv-small.cv-muted', 'Dopo'), h('div', val(r.dopo)))) : null)))
    : emptyState('clock', 'Ancora nessun cambio.')));
}

// ── import da foglio / proposta da Entra ─────────────────────────────────────────────────────────────
function importDialog(reload) {
  const out = h('div.oi-imp');
  let ultimo = null; // { tipo: 'file'|'entra', buf }
  const applica = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Applica');
  const mostra = r => {
    const bad = r.righeConErrori.length;
    applica.disabled = bad > 0;
    applica.textContent = bad ? `Applica (correggi prima ${bad} ${bad === 1 ? 'riga' : 'righe'})` : 'Applica';
    const tbl = (titolo, rows, cols) => rows.length ? h('div', h('div.cv-small', { style: { margin: '8px 0 4px' } }, titolo), h('div.oi-tblwrap', h('table.oi-tbl', h('thead', h('tr', h('th', 'Riga'), cols.map(c => h('th', c)), h('th', 'Problema'))),
      h('tbody', rows.map(row => h('tr', h('td', String(row.riga)), cols.map(c => h('td', row[c] || '—')), h('td', row.problemi.length ? h('span.oi-err', row.problemi.join(' · ')) : pill('ok', 'gr')))))))) : null;
    fill(out, h('div.cv-row', { style: { flexWrap: 'wrap', gap: '6px' } }, pill(`${r.incarichi.length} incarichi`, 'gr'), pill(`${r.persone.length} persone`, 'gr'), bad ? pill(`${bad} righe da correggere`, 'rd') : null, r.daSistemare ? pill(`dopo: ${r.daSistemare} da sistemare`, 'am') : null),
      tbl('Incarichi', r.incarichi, ['incarico', 'riporta a', 'livello', 'area', 'ricoperto da']), tbl('Persone', r.persone, ['email', 'nome', 'riporta a', 'area', 'esterno']),
      r.avvisi?.length ? h('div.oi-blk', r.avvisi.slice(0, 5).join(' · ')) : null);
  };
  const file = h('input', { type: 'file', accept: '.xlsx', on: { change: async e => {
    const f = e.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    ultimo = { tipo: 'file', buf };
    mostra(await api('POST', '/api/organigramma/import', buf, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }));
  } } });
  const m = cvModal({ title: RO ? 'Importa l\'export di BOSS' : 'Importa l\'organigramma', wide: true,
    body: h('div.oi-form',
      h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Un foglio con poche colonne, poi si corregge nell\'editor. Il file entra tutto o non entra. Gli incarichi si riconoscono dal nome: quelli che ci sono già si aggiornano.'),
      h('div.oi-drop', file, h('a.btn.btn-sm', { href: '/api/organigramma/modello.xlsx' }, ic('download', 14), 'Scarica il modello vuoto'),
        RO ? null : h('button.btn.btn-sm', { type: 'button', on: { click: async () => { ultimo = { tipo: 'entra' }; mostra(await post('/api/organigramma/proposta-entra')); } } }, 'Proponi dai responsabili di Entra')),
      out),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Chiudi'), applica] });
  applica.addEventListener('click', async () => {
    if (!ultimo) return;
    applica.disabled = true;
    try {
      if (ultimo.tipo === 'file') await api('POST', '/api/organigramma/import?applica=1', ultimo.buf, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
      else await post('/api/organigramma/proposta-entra?applica=1');
      toast('Organigramma importato'); m.close(); reload();
    } catch { applica.disabled = false; }
  });
}
