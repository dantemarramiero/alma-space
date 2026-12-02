// Alma IT del team IT (ALM2-131, canvas AcLjddbmiEersEvyEyiotS approvato da Dante il 02/12/2026):
// mappa (software e infrastruttura, frecce lettura/scrittura/entrambe, riquadri da spostare), registro delle AI,
// base di conoscenza (otto tabelle, scheda con storico e «Segna come verificato»), scadenze, domande aperte,
// dispositivi per persona (Atera + accessori) e il gruppo IT. «Registra una nuova AI» è di tutti (openAiForm).
import { h, fill, modal, confirmDialog, toast, fmtDate, fmtDateTime, loading, debounce } from './ui.js';
import { get, post, patch, put, del } from './api.js';
import { store } from './store.js';
import { icon } from './icons.js';

const STATO_CLS = { 'Da verificare': 'itk-st-check', Verificato: 'itk-st-ok', 'Da completare': 'itk-st-todo', Obsoleto: 'itk-st-off' };
const AI_LABEL = { non_registrata: ['Non registrata', 'itk-st-no'], in_attesa: ['In attesa del team IT', 'itk-st-todo'], registrata: ['Registrata', 'itk-st-ok'], rifiutata: ['Non approvata', 'itk-st-no'] };
const TIPO = { lettura: ['L', 'lettura', '#2F6FA3'], scrittura: ['S', 'scrittura', '#E0731A'], entrambe: ['L+S', 'lettura e scrittura', '#2C2C2C'] };
const KB_TABS = ['referenti', 'fornitori', 'applicativi', 'contratti', 'infrastruttura', 'credenziali', 'procedure'];
const statoPill = s => h('span.pill.itk-st', { class: STATO_CLS[s] || '' }, s || 'Da verificare');
const aiPill = r => { const [l, c] = AI_LABEL[r] || AI_LABEL.non_registrata; return h('span.pill.itk-st', { class: c }, l); };
const missing = () => h('span.muted', 'manca');
const val = v => (v === null || v === undefined || v === '' ? missing() : v === true ? 'Sì' : v === false ? 'No' : String(v));
const day = d => (d ? String(d).slice(0, 10) : '');
const itDay = d => (d ? day(d).split('-').reverse().join('/') : '');

let metaCache = null;
const meta = async () => (metaCache ||= await get('/api/it/kb/meta'));

function head(container, title, sub, ...right) {
  fill(container, h('div.page-head.itk-head', h('div', h('h1', title), sub ? h('div.sub', sub) : null), right.length ? h('div.row', right) : null));
  const body = h('div.itk-body', loading());
  container.append(body);
  return body;
}

// Markdown semplice delle procedure (titoli, elenchi, grassetto) come nodi: niente HTML dal testo.
function markdown(text) {
  const out = [];
  let list = null;
  const inline = s => String(s).split(/(\*\*[^*]+\*\*)/).map(p => (p.startsWith('**') && p.endsWith('**') ? h('strong', p.slice(2, -2)) : p));
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(#{1,3})\s+(.*)$/.exec(line), li = /^\s*(?:\d+[.)]|[-*])\s+(.*)$/.exec(line);
    if (li) { if (!list) { list = h(/^\s*\d/.test(line) ? 'ol' : 'ul'); out.push(list); } list.append(h('li', inline(li[1]))); continue; }
    list = null;
    if (m) out.push(h(m[1].length === 1 ? 'h3' : 'h4', inline(m[2])));
    else if (line.trim()) out.push(h('p', inline(line)));
  }
  return h('div.itk-md', out);
}

// ── mappa ───────────────────────────────────────────────────────────────────────────────────────────────────
const NODE_W = 200, NODE_H = 64;

function autoLayout(nodes, links = []) {
  const placed = new Map();
  const soft = nodes.filter(n => n.livello === 'software');
  // software: il più collegato (di solito Alma Space) al centro, i suoi vicini in cerchio, gli altri in fila sotto
  const degree = c => links.filter(l => l.da_codice === c || l.a_codice === c).length;
  const centre = [...soft].sort((a, b) => degree(b.codice) - degree(a.codice))[0];
  const near = centre ? soft.filter(n => n !== centre && links.some(l => (l.da_codice === centre.codice && l.a_codice === n.codice) || (l.a_codice === centre.codice && l.da_codice === n.codice))) : [];
  const far = soft.filter(n => n !== centre && !near.includes(n));
  const cx = 330, cy = 230, rx = 290, ry = 190;
  if (centre) placed.set(centre.codice, { x: cx, y: cy });
  near.forEach((n, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(near.length, 1);
    placed.set(n.codice, { x: Math.round(cx + rx * Math.cos(a)), y: Math.round(cy + ry * Math.sin(a)) });
  });
  const farTop = centre ? cy + ry + 150 : 40;
  far.forEach((n, i) => placed.set(n.codice, { x: 40 + (i % 4) * 260, y: farTop + Math.floor(i / 4) * 110 }));
  const softBottom = far.length ? farTop + Math.ceil(far.length / 4) * 110 : farTop;
  // infrastruttura: una colonna per sede, sotto il software
  const top = softBottom + 60;
  const sedi = [...new Set(nodes.filter(n => n.livello === 'infrastruttura').map(n => n.sede || 'Altro'))];
  const linked = (a, b) => links.some(l => (l.da_codice === a.codice && l.a_codice === b.codice) || (l.a_codice === a.codice && l.da_codice === b.codice));
  sedi.forEach((sede, c) => {
    // in colonna, chi è collegato sta uno sotto l'altro: la freccia non attraversa altri riquadri
    const left = nodes.filter(n => n.livello === 'infrastruttura' && (n.sede || 'Altro') === sede);
    const order = [];
    while (left.length) {
      const last = order[order.length - 1];
      const i = last ? Math.max(0, left.findIndex(n => linked(last, n))) : 0;
      order.push(left.splice(i, 1)[0]);
    }
    order.forEach((n, r) => placed.set(n.codice, { x: 40 + c * 260, y: top + r * 110 }));
  });
  return placed;
}

// Punto sul bordo del riquadro verso un altro punto (la freccia parte e arriva sui bordi, non al centro).
function border(p, toward) {
  const cx = p.x + NODE_W / 2, cy = p.y + NODE_H / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = (NODE_W / 2 + 4) / Math.abs(dx || 1e-9), sy = (NODE_H / 2 + 4) / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

export async function mapView(container, params) {
  let livello = params.get('livello') || 'software';
  let filtro = params.get('filtro') || 'tutti';
  const body = head(container, 'Mappa', 'Software, infrastruttura e come si parlano. Trascina i riquadri per ordinarli; clic per la scheda.',
    h('button.btn', { type: 'button', on: { click: () => linkForm(null, () => draw(true)) } }, icon('link'), ' Nuovo collegamento'),
    h('button.btn.btn-primary', { type: 'button', on: { click: () => openAiForm(() => draw(true)) } }, icon('sparkles'), ' Registra una nuova AI'));
  let data = null, selected = null;
  const pos = new Map();
  const where = c => pos.get(c) || data?.nodes.find(n => n.codice === c)?._auto;
  const board = h('div.itk-board');
  const aside = h('aside.card.itk-aside', h('p.small.muted', 'Scegli un riquadro per vedere la sua scheda.'));
  const bar = h('div.itk-mapbar');
  fill(body, bar, h('div.itk-mapwrap', h('div.card.itk-boardcard', board), aside), legend());

  const save = debounce(list => put('/api/it/mappa/posizioni', { posizioni: list }, { quiet: true }).catch(() => {}), 400);

  async function draw(reload = false) {
    if (reload || !data) {
      data = await get('/api/it/mappa');
      pos.clear();
      for (const n of data.nodes) if (n.pos) pos.set(n.codice, n.pos); // spostati a mano: restano dove sono
    }
    // gli altri si dispongono da soli, per livello; in «Tutto» l'infrastruttura va sotto il software
    const softAuto = autoLayout(data.nodes.filter(n => n.livello === 'software'), data.links);
    const infraAuto = autoLayout(data.nodes.filter(n => n.livello === 'infrastruttura'), data.links);
    const softBottom = Math.max(0, ...[...softAuto.values()].map(p => p.y + NODE_H));
    const at = n => pos.get(n.codice) || (n.livello === 'software' ? softAuto.get(n.codice)
      : (p => (livello === 'tutto' ? { x: p.x, y: p.y + softBottom } : p))(infraAuto.get(n.codice)));
    for (const n of data.nodes) if (!pos.has(n.codice)) n._auto = at(n); else n._auto = null;
    const isAi = n => n.is_ai;
    const visible = data.nodes.filter(n => (livello === 'tutto' || n.livello === livello)
      && (filtro === 'tutti' || (filtro === 'ai' && isAi(n)) || (filtro === 'dismissione' && n.in_dismissione) || (filtro === 'verificare' && n.stato !== 'Verificato')));
    const ids = new Set(visible.map(n => n.codice));
    const pool = data.nodes.filter(n => livello === 'tutto' || n.livello === livello);
    const count = f => pool.filter(f).length;
    fill(bar,
      h('div.seg', [['software', 'Software'], ['infrastruttura', 'Infrastruttura'], ['tutto', 'Tutto']].map(([k, l]) =>
        h('button', { type: 'button', class: livello === k ? 'on' : '', 'aria-pressed': String(livello === k), on: { click: () => { livello = k; draw(); } } }, l))),
      h('div.itk-pills', [['tutti', 'Tutti', count(() => true)], ['ai', 'Solo AI', count(isAi)], ['dismissione', 'In dismissione', count(n => n.in_dismissione)], ['verificare', 'Da verificare', count(n => n.stato !== 'Verificato')]]
        .map(([k, l, n]) => h('button.pill', { type: 'button', class: filtro === k ? 'on' : '', 'aria-pressed': String(filtro === k), on: { click: () => { filtro = k; draw(); } } }, `${l} · ${n}`))));

    let w = 0, ht = 0;
    for (const c of ids) { const p = where(c); w = Math.max(w, p.x + NODE_W + 60); ht = Math.max(ht, p.y + NODE_H + 60); }
    board.style.width = `${Math.max(w, 900)}px`;
    board.style.height = `${Math.max(ht, 520)}px`;
    const svg = svgEl('svg', { class: 'itk-edges', width: board.style.width, height: board.style.height });
    const defs = svgEl('defs');
    for (const [k, [, , color]] of Object.entries(TIPO)) {
      const mk = svgEl('marker', { id: `itk-head-${k}`, orient: 'auto-start-reverse', markerWidth: 8, markerHeight: 8, refX: 6, refY: 4, viewBox: '0 0 8 8' });
      mk.append(svgEl('path', { d: 'M0 0 L8 4 L0 8 Z', fill: color }));
      defs.append(mk);
    }
    svg.append(defs);
    const labels = [];
    const edges = [];
    for (const l of data.links) {
      if (!ids.has(l.da_codice) || !ids.has(l.a_codice)) continue;
      const a = where(l.da_codice), b = where(l.a_codice);
      const ac = { x: a.x + NODE_W / 2, y: a.y + NODE_H / 2 }, bc = { x: b.x + NODE_W / 2, y: b.y + NODE_H / 2 };
      const p1 = border(a, bc), p2 = border(b, ac);
      const [short, name, color] = TIPO[l.tipo] || TIPO.lettura;
      const line = svgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: color, 'stroke-width': 2, 'marker-end': `url(#itk-head-${l.tipo})`,
        ...(l.tipo === 'entrambe' ? { 'marker-start': `url(#itk-head-${l.tipo})` } : {}), ...(l.previsto ? { 'stroke-dasharray': '6 6', opacity: 0.7 } : {}) });
      const title = svgEl('title'); title.textContent = `${l.codice} · ${name}${l.etichetta ? ` · ${l.etichetta}` : ''}${l.previsto ? ' · non ancora attivo' : ''}`;
      line.append(title);
      svg.append(line);
      edges.push(l);
      labels.push(h('button.itk-edge', { type: 'button', style: { left: `${(p1.x + p2.x) / 2}px`, top: `${(p1.y + p2.y) / 2}px`, '--c': color },
        title: title.textContent, on: { click: () => openCard(l.codice) } }, short, l.etichetta ? h('span', l.etichetta) : null));
    }
    const nodes = visible.map(n => {
      const p = where(n.codice);
      const cls = [n.is_ai ? (n.ai_registro === 'registrata' ? 'ai' : 'ai-no') : '', n.in_dismissione ? 'off' : '', selected === n.codice ? 'sel' : '', n.livello === 'infrastruttura' ? 'infra' : ''].join(' ');
      const el = h('div.itk-node', { class: cls, tabindex: 0, role: 'button', 'aria-label': `${n.nome}, ${n.codice}`, style: { left: `${p.x}px`, top: `${p.y}px` } },
        h('strong', n.nome, n.is_ai ? h('span.itk-ai', 'AI') : null),
        h('small', n.is_ai ? (AI_LABEL[n.ai_registro] || AI_LABEL.non_registrata)[0] : [n.livello === 'infrastruttura' ? [n.tipo, n.sede].filter(Boolean).join(' · ') : n.fornitore, n.in_dismissione ? 'in dismissione' : null].filter(Boolean).join(' · ') || n.codice));
      drag(el, n.codice);
      el.addEventListener('keydown', e => { if (e.key === 'Enter') openCard(n.codice); });
      return el;
    });
    fill(board, svg, labels, nodes, visible.length ? null : h('p.small.muted.itk-empty', 'Niente da mostrare con questi filtri.'));
  }

  function drag(el, codice) {
    el.addEventListener('pointerdown', e => {
      const start = { x: e.clientX, y: e.clientY }, from = { ...where(codice) };
      let moved = false;
      el.setPointerCapture(e.pointerId);
      const move = ev => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        pos.set(codice, { x: Math.max(0, Math.round(from.x + dx)), y: Math.max(0, Math.round(from.y + dy)) });
        el.style.left = `${where(codice).x}px`; el.style.top = `${where(codice).y}px`;
      };
      const up = () => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
        if (moved) { save([{ codice, ...where(codice) }]); draw(); } else openCard(codice);
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
  }

  async function openCard(codice) {
    selected = codice;
    draw();
    fill(aside, loading());
    const s = await get(`/api/it/scheda/${codice}`);
    const r = s.row;
    const fields = [...s.fields, ...(r.is_ai ? s.ai_fields || [] : [])].filter(([n]) => !['note'].includes(n) && r[n] !== '' && r[n] !== null && r[n] !== undefined).slice(0, 8);
    fill(aside,
      h('div.row', r.is_ai ? aiPill(r.ai_registro) : statoPill(r.stato), h('span.small.muted', `${r.codice} · ${s.tabella}`)),
      h('h2', r.prodotto || r.elemento || r.etichetta || r.codice),
      r.note ? h('p.small', r.note) : null,
      h('dl.itk-dl', fields.map(([n, l, t]) => [h('dt', l), h('dd', t === 'date' ? itDay(r[n]) : val(r[n]))])),
      s.dipendenze.collegamenti.length ? h('div.itk-group', h('div.itk-group-label', 'Collegamenti'), h('ul.itk-links', s.dipendenze.collegamenti.map(l =>
        h('li', h('span.itk-tipo', { style: { '--c': TIPO[l.tipo][2] } }, TIPO[l.tipo][0]), ` ${l.da_nome || l.da} → ${l.a_nome || l.a}`, l.etichetta ? h('span.muted', ` · ${l.etichetta}`) : null)))) : null,
      h('div.itk-aside-actions',
        r.is_ai && r.ai_registro !== 'registrata' ? h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/it/scheda/${codice}/ai`, { esito: 'approva' }); toast('AI registrata e approvata'); await draw(true); openCard(codice); } } }, 'Registra e approva') : null,
        h('a.btn', { href: `#/it/scheda/${codice}` }, 'Apri la scheda'),
        h('a.btn', { href: `#/it/scheda/${codice}?vista=dipendenze` }, `Cosa dipende da ${r.prodotto || r.elemento || codice}`)));
  }

  await draw(true);
}

function legend() {
  return h('div.itk-legend.small.muted',
    h('span', h('i.itk-sw'), 'Software'), h('span', h('i.itk-sw.ai'), 'AI registrata'), h('span', h('i.itk-sw.ai-no'), 'AI da registrare o non approvata'), h('span', h('i.itk-sw.off'), 'In dismissione'),
    Object.values(TIPO).map(([s, l, c]) => h('span', h('i.itk-line', { style: { '--c': c } }), `${s} · ${l}`)), h('span', 'La punta va dove vanno i dati; tratteggio = non ancora attivo'));
}

// ── collegamento nuovo (API) ────────────────────────────────────────────────────────────────────────────────
export async function linkForm(preset, done) {
  const { sistemi } = await get('/api/it/sistemi');
  const opts = sel => [h('option', { value: '' }, 'Scegli…'), ...sistemi.map(s => h('option', { value: s.codice, selected: s.codice === sel }, `${s.nome} · ${s.codice}`))];
  const f = {};
  const field = (key, label, el) => { f[key] = el; return h('label.field', h('span', label), el); };
  const input = (key, label, ph = '') => field(key, label, h('input.input', { placeholder: ph }));
  const select = (key, label, options) => field(key, label, h('select.select', options.map(o => h('option', { value: o }, o))));
  const tipo = h('div.itk-tipi', Object.entries(TIPO).map(([k, [s, l, c]]) => h('label.itk-tipo-opt', { style: { '--c': c } },
    h('input', { type: 'radio', name: 'itk-tipo', value: k, checked: k === 'lettura' }), h('i.itk-line', { style: { '--c': c } }), `${l[0].toUpperCase()}${l.slice(1)} (${s})`)));
  const m = modal({
    title: 'Nuovo collegamento (API)', wide: true,
    body: h('div.itk-form',
      h('h3', '1 · Tra chi'), h('div.itk-grid2', field('da_codice', 'Da dove partono i dati', h('select.select', opts(preset?.da))), field('a_codice', 'Dove arrivano', h('select.select', opts(preset?.a)))),
      h('h3', '2 · Tipo di freccia'), tipo,
      h('h3', '3 · Cosa passa'), h('div.itk-grid2', input('database_sorgente', 'Database o sorgente', 'Es. Postgres di Alma Space'), input('oggetti', 'Tabelle, oggetti o campi'),
        select('dati_personali', 'Dati personali', ['Nessuno', 'Di dipendenti', 'Di clienti e fornitori', 'Particolari (salute, giudiziari)']),
        select('frequenza', 'Quando', ['In diretta', 'Ogni giorno', 'A mano, con «Aggiorna»'])),
      h('h3', '4 · Come si collega'), h('div.itk-grid2', select('protocollo', 'Protocollo', ['API REST', 'Microsoft Graph', 'SQL diretto', 'Webhook', 'File', 'VPN']),
        select('accesso', 'Accesso', ['Token o chiave API', 'OAuth con consenso', 'Utente di servizio']), input('permessi', 'Permessi concessi', 'Es. Directory.Read.All, sola lettura'),
        input('voce_vault', 'Voce nel vault', 'Dove sta la chiave, mai la chiave')),
      h('h3', '5 · Se c\'è di mezzo un\'AI'), h('div.itk-grid4', input('ai_modello', 'Modello'), select('ai_dove_gira', 'Dove gira', ['', 'UE', 'USA', 'Non so']),
        select('ai_conserva_dati', 'Conserva i dati', ['', 'No', 'Per un periodo', 'Non so']), select('ai_addestramento', 'Si addestra sui dati', ['', 'No', 'Sì', 'Non so'])),
      h('div.itk-grid2', input('etichetta', 'Etichetta sulla freccia', 'Es. persone, fatture'), input('responsabile', 'Responsabile')),
      h('p.small.muted', 'La chiave non si scrive mai qui: solo il nome della voce nel vault. Il collegamento nasce «Da verificare».')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const body = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
        body.tipo = tipo.querySelector('input:checked')?.value || 'lettura';
        if (!body.da_codice || !body.a_codice) return toast('Scegli da dove partono e dove arrivano i dati', 'err');
        await post('/api/it/kb/collegamenti', body);
        m.close(); toast('Collegamento salvato: la freccia è sulla mappa'); done?.();
      } } }, 'Salva il collegamento')],
  });
}

// ── «Registra una nuova AI» (per tutti) ─────────────────────────────────────────────────────────────────────
export async function openAiForm(done) {
  const { sistemi } = await get('/api/it/sistemi');
  const f = {};
  const field = (key, label, el) => { f[key] = el; return h('label.field', h('span', label), el); };
  const input = (key, label, ph = '') => field(key, label, h('input.input', { placeholder: ph }));
  const select = (key, label, options) => field(key, label, h('select.select', options.map(o => h('option', { value: o }, o))));
  const links = h('div.itk-ailinks');
  const addLink = () => links.append(h('div.itk-ailink',
    h('select.select', { 'aria-label': 'Sistema' }, h('option', { value: '' }, 'Con quale sistema…'), sistemi.map(s => h('option', { value: s.codice }, s.nome))),
    h('select.select', { 'aria-label': 'Tipo' }, Object.entries(TIPO).map(([k, [, l]]) => h('option', { value: k }, k === 'lettura' ? 'legge da lì' : k === 'scrittura' ? 'scrive lì' : 'legge e scrive'))),
    h('input.input', { placeholder: 'Cosa (es. fatture)', 'aria-label': 'Cosa passa' })));
  addLink();
  const m = modal({
    title: 'Registra una nuova AI', wide: true,
    body: h('div.itk-form',
      h('div.banner', h('strong', 'Prima si registra, poi si crea. '), 'Il team IT la approva o la rifiuta; finché non è approvata resta rossa sulla mappa e non si mette in uso.'),
      h('h3', '1 · Cos\'è'), h('div.itk-grid2', input('prodotto', 'Nome', 'Es. agente che legge le fatture'), select('fornitore', 'Fornitore', ['Anthropic', 'OpenAI', 'Microsoft', 'Google', 'Altro'])),
      field('ai_scopo', 'A cosa serve', h('textarea.input', { rows: 2, placeholder: 'Cosa fa e per chi' })), input('ai_modello', 'Modello, se lo sai'),
      h('h3', '2 · Dati e database'), h('div.itk-grid2', input('ai_database', 'Database e tabelle che usa', 'Es. BOSS · fatture passive'), input('ai_dati', 'Dati che riceve o produce'),
        select('ai_dati_personali', 'Dati personali', ['Nessuno', 'Di dipendenti', 'Di clienti e fornitori', 'Particolari (salute, giudiziari)']), select('ai_dove_gira', 'Dove gira', ['Non so', 'UE', 'USA']),
        select('ai_conserva_dati', 'Conserva i dati', ['Non so', 'No', 'Per un periodo']), select('ai_addestramento', 'Si addestra sui dati', ['Non so', 'No', 'Sì'])),
      h('h3', '3 · API: con cosa si collega'), links, h('button.btn.btn-ghost', { type: 'button', on: { click: addLink } }, icon('plus'), ' Un altro collegamento'),
      h('h3', '4 · Chi ne risponde'), h('div.itk-grid2', input('owner', 'Responsabile', store.me?.name || ''), input('ai_backup', 'Backup del responsabile'))),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const body = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
        if (!body.prodotto || !body.ai_scopo) return toast('Scrivi il nome e a cosa serve', 'err');
        if (!body.owner) body.owner = store.me?.name || '';
        body.collegamenti = [...links.children].map(r => { const [s, t, e] = r.querySelectorAll('select, input'); return { con: s.value, tipo: t.value, etichetta: e.value }; }).filter(l => l.con);
        const r = await post('/api/it/ai', body);
        m.close(); toast(`«${r.prodotto}» registrata: il team IT la guarda e ti risponde`); done?.(r);
      } } }, 'Invia al team IT')],
  });
}

// ── registro delle AI ───────────────────────────────────────────────────────────────────────────────────────
export async function registryView(container) {
  const body = head(container, 'Registro delle AI', 'Ogni AI di Almacis, chi ne risponde e quali dati tocca.',
    h('button.btn.btn-primary', { type: 'button', on: { click: () => openAiForm(() => registryView(container)) } }, icon('sparkles'), ' Registra una nuova AI'));
  const [{ rows }, links] = await Promise.all([get('/api/it/kb/applicativi?ai=1'), get('/api/it/kb/collegamenti')]);
  const kpi = (l, n, warn) => h('div.card.itk-kpi', h('span.small.muted', l), h('strong', { class: warn && n ? 'ko' : '' }, String(n)));
  const linksOf = c => links.rows.filter(l => l.da_codice === c || l.a_codice === c);
  const decide = async (r, esito) => { await post(`/api/it/scheda/${r.codice}/ai`, { esito }); toast(esito === 'approva' ? 'AI approvata' : 'AI non approvata'); registryView(container); };
  fill(body,
    h('div.card.itk-rule', icon('shield-check'), h('div', h('strong', 'Prima si registra, poi si crea. '), 'Ogni AI nuova (un agente, un\'automazione, una chiave API, un\'app con AI dentro) passa da qui prima di essere usata: il team IT la approva o la rifiuta. ', h('a', { href: '#/it/scheda/PRC01' }, 'La procedura'))),
    h('div.itk-kpis', kpi('AI in uso', rows.filter(r => r.ai_registro !== 'rifiutata').length), kpi('Non registrate', rows.filter(r => r.ai_registro === 'non_registrata').length, true),
      kpi('In attesa del team IT', rows.filter(r => r.ai_registro === 'in_attesa').length, true), kpi('Senza responsabile', rows.filter(r => !r.owner).length, true)),
    h('div.card.table-wrap', h('table.list', h('thead', h('tr', ['AI', 'Dove si usa e collegamenti', 'Dati che riceve', 'Responsabile', 'Stato', ''].map(t => h('th', t)))),
      h('tbody', rows.map(r => h('tr', { class: r.ai_registro !== 'registrata' ? 'itk-warn' : '' },
        h('td', h('a', { href: `#/it/ai/${r.codice}` }, h('strong', r.prodotto)), h('div.small.muted', `${r.codice} · ${r.fornitore || 'fornitore da scrivere'}${r.ai_modello ? ` · ${r.ai_modello}` : ''}`)),
        h('td', r.ai_scopo || h('span.itk-muted', '—'), linksOf(r.codice).length ? h('div.small', linksOf(r.codice).map(l => h('span.itk-tipo', { style: { '--c': TIPO[l.tipo][2] }, title: TIPO[l.tipo][1] }, TIPO[l.tipo][0]))) : null),
        h('td', r.ai_dati || h('span.itk-muted', '—'), r.ai_database ? h('div.small.muted', r.ai_database) : null),
        h('td', r.owner || h('span.itk-muted', '—')),
        h('td', aiPill(r.ai_registro), h('div', statoPill(r.stato))),
        h('td.itk-actions', store.me.software && r.ai_registro !== 'registrata' ? h('button.btn.btn-primary', { type: 'button', on: { click: () => decide(r, 'approva') } }, 'Approva') : null,
          store.me.software && ['in_attesa', 'non_registrata'].includes(r.ai_registro) ? h('button.btn', { type: 'button', on: { click: () => decide(r, 'rifiuta') } }, 'Non approvare') : null)))))),
    h('p.small.muted', 'Ogni AI ha: fornitore e modello, a cosa serve, dati e database che tocca, dove gira, se conserva i dati o si addestra su di essi, le API con il loro tipo, responsabile e backup, chi l\'ha approvata e quando.'));
}

// ── base di conoscenza: elenco ─────────────────────────────────────────────────────────────────────────────
export async function kbView(container, params) {
  const M = await meta();
  const key = KB_TABS.includes(params.get('tabella')) ? params.get('tabella') : 'applicativi';
  const t = M.tabelle[key];
  const body = head(container, 'Base di conoscenza', 'Tutto quello che il team IT sa, una scheda per cosa. Ogni scheda dice da dove viene e chi l\'ha verificata.',
    h('button.btn.btn-primary', { type: 'button', on: { click: () => newRecord(key, () => kbView(container, params)) } }, icon('plus'), ` Nuov${t.one.endsWith('a') ? 'a' : 'o'} ${t.one.toLowerCase()}`));
  const q = h('input.input', { type: 'search', placeholder: 'Cerca in questa tabella', 'aria-label': 'Cerca', value: params.get('q') || '' });
  const stato = h('select.select', { 'aria-label': 'Stato' }, h('option', { value: '' }, 'Tutti gli stati'), M.stati.map(s => h('option', { value: s }, s)));
  const area = h('select.select', { 'aria-label': 'Area' }, h('option', { value: '' }, 'Tutte le aree'));
  const out = h('div');
  const COLS = { referenti: ['referente', 'backup', 'chi_decide'], fornitori: ['ambito', 'referente', 'telefono'], applicativi: ['fornitore', 'area', 'scadenza'],
    contratti: ['fornitore', 'scadenza', 'tacito_rinnovo'], infrastruttura: ['tipo', 'sede', 'fornitore'], credenziali: ['account', 'voce_vault', 'titolare'], procedure: ['area', 'owner'] };
  const cols = (COLS[key] || []).map(n => t.fields.find(([x]) => x === n)).filter(Boolean);
  const cell = (r, n, ty) => (r[n] === null || r[n] === undefined || r[n] === '' ? h('span.itk-muted', '—') : ty === 'date' ? itDay(r[n]) : val(r[n]));
  async function load() {
    const d = await get(`/api/it/kb/${key}?q=${encodeURIComponent(q.value)}&stato=${encodeURIComponent(stato.value)}&area=${encodeURIComponent(area.value)}`);
    if (area.options.length === 1) area.append(...d.areas.map(a => h('option', { value: a }, a)));
    fill(out, d.rows.length ? h('div.card.table-wrap', h('table.list.itk-table', h('thead', h('tr', h('th', 'Codice'), h('th', t.fields.find(([n]) => n === t.title)?.[1] || 'Nome'), cols.map(([, l]) => h('th', l)), h('th', 'Stato'))),
      h('tbody', d.rows.map(r => h('tr.itk-row', { tabindex: 0, on: { click: () => { location.hash = `#/it/scheda/${r.codice}`; }, keydown: e => { if (e.key === 'Enter') location.hash = `#/it/scheda/${r.codice}`; } } },
        h('td.muted', r.codice), h('td', h('strong', r[t.title] || r.codice), r.is_ai ? h('span.itk-ai', 'AI') : null, r.in_dismissione ? h('span.small.muted', ' · in dismissione') : null),
        cols.map(([n, , ty]) => h('td', cell(r, n, ty))), h('td', statoPill(r.stato)))))))
      : h('div.card.empty', q.value || stato.value || area.value ? 'Nessuna scheda con questi filtri.' : 'Ancora nessuna scheda: aggiungila o importa il censimento.'));
  }
  const reload = debounce(load, 250);
  q.addEventListener('input', reload); stato.addEventListener('change', load); area.addEventListener('change', load);
  fill(body,
    h('div.itk-pills', KB_TABS.map(k => h('a.pill', { href: `#/it/conoscenza?tabella=${k}`, class: k === key ? 'on' : '' }, M.tabelle[k].label)), h('a.pill', { href: '#/it/domande' }, 'Domande aperte')),
    h('div.itk-filters', q, stato, area), out);
  await load();
}

async function newRecord(key, done) {
  const M = await meta();
  const t = M.tabelle[key];
  const inputs = {};
  const fieldEl = ([n, l, ty]) => {
    const el = ty === 'long' || ty === 'md' ? h('textarea.input', { rows: ty === 'md' ? 8 : 2 }) : ty === 'bool' ? h('select.select', h('option', { value: '' }, '—'), h('option', { value: 'sì' }, 'Sì'), h('option', { value: 'no' }, 'No'))
      : h('input.input', { type: ty === 'date' ? 'date' : ty === 'int' ? 'number' : 'text', min: ty === 'int' ? 0 : null });
    inputs[n] = el;
    return h('label.field', { class: ty === 'long' || ty === 'md' ? 'itk-wide' : '' }, h('span', l), el);
  };
  const m = modal({ title: `Nuova scheda · ${t.label}`, wide: true,
    body: h('div.itk-form', h('div.itk-grid2', t.fields.filter(([n]) => !(key === 'collegamenti' && ['da_codice', 'a_codice', 'tipo'].includes(n))).map(fieldEl)),
      h('label.field', h('span', 'Fonte'), inputs.fonte = h('input.input', { placeholder: 'Documento o persona da cui viene' }))),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      const body = Object.fromEntries(Object.entries(inputs).filter(([, el]) => el.value !== '').map(([k, el]) => [k, el.value]));
      if (!body[t.title]) return toast(`Scrivi ${t.fields.find(([n]) => n === t.title)?.[1].toLowerCase() || 'il nome'}`, 'err');
      const r = await post(`/api/it/kb/${key}`, body);
      m.close(); toast(`Scheda ${r.codice} creata`); location.hash = `#/it/scheda/${r.codice}`; done?.();
    } } }, 'Crea')] });
}

// ── una scheda ─────────────────────────────────────────────────────────────────────────────────────────────
export async function recordView(container, codice, params) {
  fill(container, loading());
  const s = await get(`/api/it/scheda/${encodeURIComponent(codice)}`);
  const r = s.row;
  if (s.key === 'applicativi' && r.is_ai) { location.replace(`#/it/ai/${r.codice}?tab=${params?.get('vista') === 'dipendenze' ? 'collegamenti' : 'anagrafica'}`); return; }
  const title = r.prodotto || r.elemento || r.fornitore || r.titolo || r.domanda || r.sistema || r.area || r.etichetta || r.oggetto || r.codice;
  const back = s.key === 'domande' ? '#/it/domande' : s.key === 'collegamenti' ? '#/it/mappa' : `#/it/conoscenza?tabella=${s.key}`;
  let editing = false;
  const reload = () => recordView(container, codice, params);
  const fields = [...s.fields, ...(r.is_ai ? s.ai_fields || [] : [])];
  const inputs = {};
  function render() {
    const show = ([n, l, ty]) => {
      if (editing) {
        const v = r[n];
        const el = ty === 'long' || ty === 'md' ? h('textarea.input', { rows: ty === 'md' ? 12 : 3 }, v || '')
          : ty === 'bool' ? h('select.select', h('option', { value: '', selected: v === null }, '—'), h('option', { value: 'sì', selected: v === true }, 'Sì'), h('option', { value: 'no', selected: v === false }, 'No'))
          : h('input.input', { type: ty === 'date' ? 'date' : ty === 'int' ? 'number' : 'text', value: ty === 'date' ? day(v) : v ?? '' });
        inputs[n] = el;
        return h('label.field', { class: ty === 'long' || ty === 'md' ? 'itk-wide' : '' }, h('span', l), el);
      }
      return h('div.itk-f', { class: ty === 'long' || ty === 'md' ? 'itk-wide' : '' }, h('span.small.muted', l),
        ty === 'md' ? (r[n] ? markdown(r[n]) : missing()) : h('div', ty === 'date' ? (r[n] ? itDay(r[n]) : missing()) : val(r[n])));
    };
    const deps = s.dipendenze;
    fill(container,
      h('div.page-head', h('div', h('a.small', { href: back }, `‹ ${s.tabella}`), h('h1', title),
        h('div.row', r.is_ai ? aiPill(r.ai_registro) : null, statoPill(r.stato), h('span.small.muted', `${r.codice}${r.verificato_il ? ` · verificata da ${r.verificato_da_nome || '—'} il ${itDay(r.verificato_il)}` : ''}`))),
        h('div.row',
          editing ? [h('button.btn', { type: 'button', on: { click: () => { editing = false; render(); } } }, 'Annulla'),
            h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
              const body = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]));
              await patch(`/api/it/scheda/${r.codice}`, body); toast('Scheda salvata'); reload();
            } } }, 'Salva')]
            : [h('button.btn', { type: 'button', on: { click: () => { editing = true; render(); } } }, icon('pencil'), ' Modifica'),
              r.is_ai && r.ai_registro !== 'registrata' ? h('button.btn', { type: 'button', on: { click: async () => { await post(`/api/it/scheda/${r.codice}/ai`, { esito: 'approva' }); toast('AI approvata'); reload(); } } }, 'Approva l\'AI') : null,
              h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/it/scheda/${r.codice}/verifica`); toast('Segnata come verificata'); reload(); } } }, icon('check'), ' Segna come verificato')])),
      h('div.itk-record',
        h('section.card.itk-fields',
          h('div.itk-grid2', fields.map(show)),
          editing ? h('div.itk-grid2', h('label.field', h('span', 'Stato'), inputs.stato = h('select.select', ['Da verificare', 'Verificato', 'Da completare', 'Obsoleto'].map(x => h('option', { value: x, selected: x === r.stato }, x)))),
            h('label.field', h('span', 'Fonte'), inputs.fonte = h('input.input', { value: r.fonte || '' })))
            : h('p.small.muted', `Fonte: ${r.fonte || '—'}${r.updated_by_nome ? ` · ultima modifica di ${r.updated_by_nome} il ${fmtDateTime(r.updated_at)}` : ''}`),
          s.key === 'credenziali' ? h('p.small.itk-safe', icon('lock'), ' Qui c\'è solo dove sta la credenziale e chi ci accede: la password resta nel vault.') : null),
        h('aside.itk-side',
          s.licenze_censimento ? h('section.card', h('h3', 'Licenze dal censimento'), s.licenze_censimento.length ? h('table.list.itk-mini', h('tbody', s.licenze_censimento.map(p =>
            h('tr', h('td', p.piano), h('td.small', `${val(p.acquistate)} acquistate · ${val(p.assegnate)} assegnate`), h('td', h('strong', p.libere === null ? '—' : `${p.libere} libere`))))))
            : h('p.small.muted', 'Il software c\'è nel censimento ma senza piani.')) : null,
          h('section.card', { id: 'dipendenze' }, h('h3', 'Collegamenti e dipendenze'),
            deps.collegamenti.length ? h('ul.itk-links.itk-linkcards', deps.collegamenti.map(l => h('li',
              h('div.itk-link-main', h('span.itk-tipo', { style: { '--c': TIPO[l.tipo][2] }, title: TIPO[l.tipo][1] }, TIPO[l.tipo][0]),
                h('span', h('a', { href: `#/it/scheda/${l.da}` }, l.da_nome || l.da), ' → ', h('a', { href: `#/it/scheda/${l.a}` }, l.a_nome || l.a))),
              h('div.small.muted', [TIPO[l.tipo][1], l.etichetta, l.previsto ? 'non ancora attivo' : null].filter(Boolean).join(' · '), ' · ', h('a', { href: `#/it/scheda/${l.codice}` }, l.codice))))) : h('p.small.muted', 'Nessun collegamento registrato.'),
            deps.a_cascata.length ? h('div.itk-group', h('div.itk-group-label', `Se si ferma, ne risentono`), h('ul.itk-links', deps.a_cascata.map(c => h('li', h('a', { href: `#/it/scheda/${c.codice}` }, c.nome || c.codice), h('span.small.muted', ` · ${c.passi === 1 ? 'diretto' : `${c.passi} passi`}`))))) : null,
            deps.riferimenti.length ? h('div.itk-group', h('div.itk-group-label', 'Ne parlano anche'), h('ul.itk-links', deps.riferimenti.map(x => h('li', h('a', { href: `#/it/scheda/${x.codice}` }, x.codice), h('span.small', ` ${x.titolo}`))))) : null,
            ['applicativi', 'infrastruttura'].includes(s.key) ? h('button.btn.btn-ghost', { type: 'button', on: { click: () => linkForm({ da: r.codice }, reload) } }, icon('link'), ' Nuovo collegamento') : null),
          h('section.card', h('h3', 'Storico'), s.storico.length ? h('ul.itk-history', s.storico.map(x => h('li',
            h('div.small', h('strong', x.azione), ` · ${x.user_name || 'import'} · ${fmtDateTime(x.at)}`),
            x.dopo ? h('div.small.muted', Object.entries(x.dopo).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${x.prima && k in x.prima ? `${x.prima[k] ?? '—'} → ` : ''}${v ?? '—'}`).join(' · ').slice(0, 300)) : null)))
            : h('p.small.muted', 'Nessuna modifica dopo i dati iniziali.')),
          h('button.btn.btn-ghost.itk-del', { type: 'button', on: { click: async () => {
            if (!(await confirmDialog(`Eliminare la scheda ${r.codice}? Resta nello storico.`, { ok: 'Elimina', danger: true }))) return;
            await del(`/api/it/scheda/${r.codice}`); toast('Scheda eliminata'); location.hash = back;
          } } }, icon('trash'), ' Elimina la scheda'))));
    if (params?.get('vista') === 'dipendenze') container.querySelector('#dipendenze')?.scrollIntoView({ block: 'start' });
  }
  render();
}

// ── scadenze ───────────────────────────────────────────────────────────────────────────────────────────────
export async function deadlinesView(container) {
  const body = head(container, 'Scadenze', 'Licenze, contratti, certificati e garanzie nei prossimi 90 giorni. Il team IT riceve un avviso a 60 e a 30 giorni.');
  const { scadenze } = await get('/api/it/scadenze?giorni=90');
  fill(body,
    h('div.itk-legend.small.muted', h('span', h('i.itk-dot.red'), 'entro 30 giorni'), h('span', h('i.itk-dot.amber'), 'entro 90 giorni')),
    scadenze.length ? h('div.itk-deadlines', scadenze.map(s => h('a.card.itk-deadline', { href: `#/it/scheda/${s.codice}`, class: s.giorni <= 30 ? 'red' : 'amber' },
      h('div.itk-days', h('strong', String(s.giorni)), h('span', s.giorni === 1 ? 'giorno' : 'giorni')),
      h('div', h('strong', s.cosa), h('div.small.muted', `${itDay(s.scadenza)} · ${s.codice}`)), statoPill(s.stato))))
      : h('div.card.empty', 'Niente in scadenza nei prossimi 90 giorni.'),
    h('p.small.muted', 'Le date arrivano dalle schede: scadenza di licenze e contratti, certificati e garanzie dell\'infrastruttura.'));
}

// ── domande aperte ─────────────────────────────────────────────────────────────────────────────────────────
export async function questionsView(container, params) {
  const who = params.get('assegnatario') || '';
  const body = head(container, 'Domande aperte', 'Quello che il team IT non sa ancora. Ogni risposta finisce nella scheda giusta.',
    h('button.btn.btn-primary', { type: 'button', on: { click: () => newRecord('domande', () => questionsView(container, params)) } }, icon('plus'), ' Nuova domanda'));
  const all = (await get('/api/it/kb/domande')).rows;
  const people = [...new Set(all.map(q => q.assegnatario).filter(Boolean))].sort();
  const rows = all.filter(q => !who || q.assegnatario === who);
  const open = rows.filter(q => !q.risposta), done = rows.filter(q => q.risposta);
  // una riga per domanda; il campo della risposta si apre solo con «Rispondi»
  const item = q => {
    const ta = h('textarea.input', { rows: 3, placeholder: 'Scrivi la risposta: aggiorna poi la scheda collegata', 'aria-label': `Risposta a ${q.codice}` }, q.risposta || '');
    const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await patch(`/api/it/scheda/${q.codice}`, { risposta: ta.value, stato: ta.value.trim() ? 'Verificato' : q.stato }); toast('Risposta salvata'); questionsView(container, params); } } }, 'Salva la risposta');
    const editor = h('div.itk-q-editor', { hidden: true }, ta, h('div.row', save, h('button.btn.btn-ghost', { type: 'button', on: { click: () => { editor.hidden = true; } } }, 'Annulla')));
    return h('div.itk-q', { class: q.risposta ? 'done' : '' },
      h('div.itk-q-row',
        h('a.itk-q-code', { href: `#/it/scheda/${q.codice}` }, q.codice),
        h('div.itk-q-text', h('strong', q.domanda),
          h('div.small.muted', [q.assegnatario || 'senza assegnatario', q.area].filter(Boolean).join(' · '), q.scheda ? [' · riguarda ', h('a', { href: `#/it/scheda/${q.scheda}` }, q.scheda)] : null),
          q.risposta ? h('div.itk-q-answer', q.risposta, q.risposta_il ? h('span.small.muted', ` · ${itDay(q.risposta_il)}`) : null) : null),
        h('button.btn', { type: 'button', on: { click: () => { editor.hidden = false; ta.focus(); } } }, q.risposta ? 'Modifica' : 'Rispondi')),
      editor);
  };
  fill(body,
    h('div.itk-pills', h('a.pill', { href: '#/it/domande', class: who ? '' : 'on' }, `Tutti · ${all.filter(q => !q.risposta).length}`),
      people.map(p => h('a.pill', { href: `#/it/domande?assegnatario=${encodeURIComponent(p)}`, class: who === p ? 'on' : '' }, `${p.split(' ')[0]} · ${all.filter(q => q.assegnatario === p && !q.risposta).length}`))),
    h('div.card.itk-qs', open.length ? open.map(item) : h('p.small.muted', 'Nessuna domanda aperta.')),
    done.length ? h('details.card.itk-qs', h('summary', `Con risposta · ${done.length}`), done.map(item)) : null);
}

// ── dispositivi per persona ────────────────────────────────────────────────────────────────────────────────
export async function devicesView(container, params) {
  const body = head(container, 'Dispositivi per persona', 'Computer da Atera (sola lettura) e accessori scritti a mano, legati alle persone.');
  const d = await get('/api/it/dispositivi');
  const filtro = params.get('filtro') || 'tutti';
  const now = Date.now();
  const stale = x => x.origine === 'atera' && (!x.ultimo_contatto || now - new Date(x.ultimo_contatto) > 30 * 864e5);
  const list = d.dispositivi.filter(x => filtro === 'tutti' || (filtro === 'senza' && !x.persona_email) || (filtro === 'vecchi' && stale(x)) || (filtro === 'garanzia' && x.garanzia_fino && day(x.garanzia_fino) < new Date().toISOString().slice(0, 10)));
  const personName = e => d.persone.find(p => p.email.toLowerCase() === String(e || '').toLowerCase())?.name || e;
  const reload = () => devicesView(container, params);
  const assign = async x => {
    const sel = h('select.select', h('option', { value: '' }, 'Nessuno'), d.persone.map(p => h('option', { value: p.email, selected: p.email === x.persona_email }, p.name)));
    const m = modal({ title: `A chi è ${x.nome}?`, body: h('label.field', h('span', 'Persona'), sel), actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await patch(`/api/it/dispositivi/${x.id}`, { persona_email: sel.value }); m.close(); reload(); } } }, 'Salva')] });
  };
  const addAccessory = () => {
    const f = { nome: h('input.input', { placeholder: 'Es. Monitor 27"' }), tipo: h('select.select', ['accessorio', 'monitor', 'telefono', 'cuffie', 'tablet', 'altro'].map(o => h('option', o))),
      numero_serie: h('input.input'), persona_email: h('select.select', h('option', { value: '' }, 'Nessuno'), d.persone.map(p => h('option', { value: p.email }, p.name))),
      consegnato_il: h('input.input', { type: 'date' }), note: h('input.input') };
    const m = modal({ title: 'Aggiungi accessorio', body: h('div.itk-grid2', [['nome', 'Cosa'], ['tipo', 'Tipo'], ['persona_email', 'A chi'], ['numero_serie', 'Numero di serie'], ['consegnato_il', 'Consegnato il'], ['note', 'Note']].map(([k, l]) => h('label.field', h('span', l), f[k]))),
      actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const b = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
        if (!b.nome) return toast('Che accessorio è?', 'err');
        if (b.persona_email) b.persona_nome = personName(b.persona_email);
        await post('/api/it/dispositivi', b); m.close(); reload();
      } } }, 'Aggiungi')] });
  };
  const sync = async btn => {
    btn.disabled = true;
    try { const r = await post('/api/it/dispositivi/atera'); toast(`Atera: ${r.letti} computer letti, ${r.nuovi} nuovi, ${r.legati} legati a una persona`); reload(); } finally { btn.disabled = false; }
  };
  const syncBtn = h('button.btn.btn-primary', { type: 'button', on: { click: e => sync(e.currentTarget) } }, icon('refresh'), ' Aggiorna da Atera');
  fill(body,
    h('div.card.itk-rule', icon('monitor'), h('div', h('strong', 'Computer da Atera'), ', in sola lettura: ogni macchina con l\'agente arriva qui e si lega alla persona dall\'utente collegato. Gli accessori si scrivono a mano.',
      d.atera.configured ? null : h('div.small.muted', 'Atera non è ancora collegato: serve una chiave API di Atera in sola lettura (ATERA_API_KEY su Railway).')),
      d.atera.configured ? syncBtn : null),
    h('div.itk-filters',
      h('div.itk-pills', [['tutti', 'Tutti'], ['senza', 'Senza persona'], ['garanzia', 'Fuori garanzia'], ['vecchi', 'Non visti da 30 giorni']].map(([k, l]) => h('a.pill', { href: `#/it/dispositivi?filtro=${k}`, class: filtro === k ? 'on' : '' }, l))),
      h('button.btn', { type: 'button', on: { click: addAccessory } }, icon('plus'), ' Aggiungi accessorio')),
    list.length ? h('div.card.table-wrap', h('table.list', h('thead', h('tr', ['Persona', 'Dispositivo', 'Sistema', 'Ultimo contatto', 'Origine', ''].map(x => h('th', x)))),
      h('tbody', list.map(x => h('tr',
        h('td', x.persona_email ? personName(x.persona_email) : h('span.muted', 'senza persona')),
        h('td', h('strong', x.nome), x.tipo ? h('span.small.muted', ` · ${x.tipo}`) : null, x.numero_serie ? h('div.small.muted', x.numero_serie) : null),
        h('td', x.sistema || '—'),
        h('td', { class: stale(x) ? 'ko' : '' }, x.origine === 'atera' ? (x.ultimo_contatto ? fmtDateTime(x.ultimo_contatto) : '—') : x.consegnato_il ? `consegnato il ${itDay(x.consegnato_il)}` : '—'),
        h('td', h('span.pill', { class: x.origine === 'atera' ? 'itk-st-check' : '' }, x.origine === 'atera' ? 'Da Atera' : 'Scritto in Alma')),
        h('td.itk-actions', h('button.btn.btn-ghost', { type: 'button', on: { click: () => assign(x) } }, 'A chi'),
          x.origine === 'manuale' ? h('button.btn.btn-ghost', { type: 'button', 'aria-label': `Togli ${x.nome}`, on: { click: async () => { if (await confirmDialog(`Togliere ${x.nome}?`)) { await del(`/api/it/dispositivi/${x.id}`); reload(); } } } }, icon('trash')) : null))))))
      : h('div.card.empty', d.dispositivi.length ? 'Nessun dispositivo con questo filtro.' : 'Ancora nessun dispositivo: collega Atera o aggiungi un accessorio.'));
}

// ── gruppo IT ──────────────────────────────────────────────────────────────────────────────────────────────
export async function teamView(container) {
  const body = head(container, 'Gruppo IT', 'Chi vede questa parte di Alma IT e usa gli strumenti IT di Alma, oltre al reparto IT dell\'organigramma.');
  const [d, org] = await Promise.all([get('/api/it/team'), get('/api/org').catch(() => ({ people: [] }))]);
  let emails = [...d.emails];
  const people = (org.people || []).filter(p => p.email);
  const list = h('div');
  const draw = () => fill(list, emails.length ? h('ul.itk-team', emails.map(e => h('li', h('strong', people.find(p => p.email.toLowerCase() === e)?.name || e), h('span.small.muted', ` ${e}`),
    d.can_edit ? h('button.btn.btn-ghost', { type: 'button', 'aria-label': `Togli ${e}`, on: { click: () => { emails = emails.filter(x => x !== e); save(); } } }, icon('x')) : null)))
    : h('p.small.muted', 'Nessuna persona aggiunta: vale solo il reparto IT.'));
  const save = async () => { emails = (await put('/api/it/team', { emails })).emails; draw(); toast('Gruppo IT salvato'); };
  const pick = h('select.select', { 'aria-label': 'Persona da aggiungere' }, h('option', { value: '' }, 'Aggiungi una persona…'), people.sort((a, b) => a.name.localeCompare(b.name, 'it')).map(p => h('option', { value: p.email.toLowerCase() }, p.name)));
  pick.addEventListener('change', () => { if (pick.value && !emails.includes(pick.value)) { emails.push(pick.value); save(); } pick.value = ''; });
  draw();
  fill(body, h('div.card.itk-team-card', list, d.can_edit ? pick : h('p.small.muted', 'Il gruppo lo cambiano gli amministratori.')));
}

// ── scheda unica di un'AI (ALM2-132, tavole 9-12 del canvas approvate il 02/12/2026) ──────────────────────────
// Un'AI si apre sempre qui: tab Consumi (cruscotto), Anagrafica (un campo alla volta), Collegamenti, Storico.
const EUR = n => (n === null || n === undefined ? '—' : Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }));
const NUM = n => (n === null || n === undefined ? '—' : Number(n).toLocaleString('it-IT'));
const PALETTE = ['#FF8A26', '#FFD3A8', '#2F6FA3', '#7FA6C8', '#2E7D4F', '#BEBEBC'];
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
const initials = n => String(n || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const TINTS = [['#FFF1E5', '#8F4408'], ['#EEF4FA', '#24557F'], ['#E6F2EA', '#2E7D4F'], ['#F7F6F3', '#515151']];

function ring(pct, color, big, small) {
  const r = 38, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, pct || 0));
  return h('div.itk-ring', svg('svg', { width: 92, height: 92, viewBox: '0 0 92 92', 'aria-hidden': 'true' },
    svg('circle', { cx: 46, cy: 46, r, fill: 'none', stroke: '#EFEFEF', 'stroke-width': 10 }),
    svg('circle', { cx: 46, cy: 46, r, fill: 'none', stroke: color, 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-dasharray': `${(v / 100) * c} ${c}`, transform: 'rotate(-90 46 46)' })),
  h('div', h('b', big), h('span', small)));
}

function donut(parts, center, sub) {
  const r = 46, c = 2 * Math.PI * r, tot = parts.reduce((a, p) => a + p.v, 0) || 1;
  let off = 0;
  const circles = parts.map(p => { const len = (p.v / tot) * c; const el = svg('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: p.color, 'stroke-width': 16, 'stroke-dasharray': `${len} ${c - len}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 60 60)' }); off += len; return el; });
  return h('div.itk-donut', svg('svg', { width: 120, height: 120, viewBox: '0 0 120 120', 'aria-hidden': 'true' }, svg('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: '#F1EFEC', 'stroke-width': 16 }), ...circles),
    h('div', h('b', center), h('span', sub)));
}

function spark(values, color = '#FF8A26') {
  const max = Math.max(0.0001, ...values), n = Math.max(1, values.length - 1);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / n) * 200} ${26 - (v / max) * 22}`).join(' ');
  return svg('svg', { class: 'itk-spark', viewBox: '0 0 200 28', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
}

const tile = (ico, tint) => h('span.itk-tile', { style: { background: tint[0], color: tint[1] } }, icon(ico, { size: 18 }));
const kpiCard = ({ ico, tint, label, value, sub, extra, off }) => h('div.card.itk-kpi2', { class: off ? 'off' : '' }, h('div.itk-kpi2-head', tile(ico, tint), h('span', label)), h('b', value), extra || null, sub ? h('span.small.muted', sub) : null);

function chart(series, colorOf, models, legendNames) {
  const max = Math.max(0.01, ...series.map(s => s.total));
  return h('div',
    h('div.itk-chart2', { role: 'img', 'aria-label': 'Spesa al giorno' },
      h('span.itk-chart2-y.top', EUR(max)), h('span.itk-chart2-y.bottom', '0 €'),
      series.map(s => h('div.itk-col2', { tabindex: 0, 'aria-label': `${s.label}: ${EUR(s.total)}` },
        h('div.itk-col2-bar', { style: { height: `${(s.total / max) * 100}%` } },
          s.parts.filter(([, v]) => v > 0).map(([m, v]) => h('span', { style: { flex: String(v), background: m === 'totale' ? 'var(--orange)' : colorOf(m) } }))),
        h('div.itk-tip', `${s.label} · `, h('b', EUR(s.total)))))),
    models.length ? h('div.itk-legend.small.muted', models.map(m => h('span', h('i.itk-sq', { style: { background: colorOf(m) } }), legendNames[m] || m))) : null);
}

const PEOPLE_CACHE = { list: null };
async function peopleNames() {
  if (!PEOPLE_CACHE.list) PEOPLE_CACHE.list = await get('/api/org', { quiet: true }).then(d => (d.people || []).map(p => p.name).filter(Boolean)).catch(() => []);
  return PEOPLE_CACHE.list;
}

// Campi dell'anagrafica, a gruppi. tipo: text, long, date, num, choice, person.
const AI_GROUPS = [
  ['Cos\'è', 'info', TINTS[0], [['prodotto', 'Nome', 'text'], ['fornitore', 'Fornitore', 'text'], ['ai_modello', 'Modello', 'text'], ['ai_scopo', 'A cosa serve', 'long'], ['owner', 'Responsabile', 'person'], ['ai_backup', 'Backup del responsabile', 'person']]],
  ['Dati e privacy', 'shield-check', TINTS[1], [['ai_dati', 'Dati che riceve', 'long'], ['ai_database', 'Database e tabelle', 'long'],
    ['ai_dati_personali', 'Dati personali', 'choice', ['Nessuno', 'Di dipendenti', 'Di clienti e fornitori', 'Particolari (salute, giudiziari)']],
    ['ai_dove_gira', 'Dove gira', 'choice', ['UE', 'USA', 'Non so']], ['ai_conserva_dati', 'Conserva i dati', 'choice', ['No', 'Per un periodo', 'Non so']],
    ['ai_addestramento', 'Si addestra sui dati', 'choice', ['No', 'Sì', 'Non so']]]],
  ['Costi e licenze', 'receipt', TINTS[2], [['ai_tetto_mese_eur', 'Tetto del mese (€)', 'num'], ['ai_costo_mese_eur', 'Costo del mese scritto a mano (€)', 'num'], ['scadenza', 'Rinnovo o scadenza', 'date'],
    ['contratto', 'Contratto', 'text'], ['account_admin', 'Account amministratore', 'text'], ['note', 'Note', 'long']]],
];
const filled = v => v !== null && v !== undefined && String(v).trim() !== '';

export async function aiDashboardView(container, codice, params = new URLSearchParams()) {
  fill(container, loading());
  const tab = ['consumi', 'anagrafica', 'collegamenti', 'storico'].includes(params.get('tab')) ? params.get('tab') : 'consumi';
  const [{ ai, cruscotto: d }, s] = await Promise.all([get(`/api/it/ai/${encodeURIComponent(codice)}/cruscotto`), get(`/api/it/scheda/${encodeURIComponent(codice)}`)]);
  const reload = (t = tab) => { history.replaceState(null, '', `#/it/ai/${ai.codice}?tab=${t}`); return aiDashboardView(container, codice, new URLSearchParams(`tab=${t}`)); };
  const groups = AI_GROUPS.map(([t, ic, tint, fields]) => [t, ic, tint, fields.filter(([n]) => n !== 'ai_costo_mese_eur' || d.fonte === 'manuale')]);
  const allFields = groups.flatMap(g => g[3]);
  const missingN = allFields.filter(([n]) => !filled(ai[n])).length;
  const complete = Math.round(((allFields.length - missingN) / allFields.length) * 100);

  // intestazione
  const sourcePill = d.fonte === 'alma' ? 'consumi da Alma Space' : d.fonte === 'anthropic' ? (d.consumi?.collegati ? 'consumi collegati' : 'consumi non collegati') : 'costo scritto a mano';
  const right = tab === 'anagrafica'
    ? [ring(complete, '#2E7D4F', `${complete}%`, 'completa'), h('div.itk-hero-side', h('span.small', missingN ? `${missingN} campi da scrivere` : 'Scheda completa'),
        h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/it/scheda/${ai.codice}/verifica`); toast('Segnata come verificata'); reload(); } } }, 'Segna come verificato'))]
    : [ring(d.mese?.pct, d.mese?.pct >= 100 ? '#C0392B' : d.mese?.pct >= 80 ? '#C98A00' : '#FF8A26', d.mese?.pct == null ? '—' : `${d.mese.pct}%`, 'del tetto'),
      h('div.itk-hero-side', h('span.small.muted', 'Spesa del mese'), h('b.itk-hero-num', EUR(d.mese?.costo_eur)), h('span.small.muted', d.mese?.tetto_eur ? `su un tetto di ${EUR(d.mese.tetto_eur)}` : 'nessun tetto: impostalo nell\'anagrafica'))];
  const hero = h('section.card.itk-hero',
    h('span.itk-hero-ico', icon('sparkles', { size: 32 })),
    h('div.itk-hero-main', h('div.itk-hero-title', h('h1', ai.prodotto), ai.fornitore && ai.fornitore.toLowerCase() !== ai.prodotto.toLowerCase() ? h('span', ai.fornitore) : null),
      h('div.itk-hero-pills', aiPill(ai.ai_registro), statoPill(ai.stato), h('span.pill.itk-soft', `${ai.codice} · ${sourcePill}`))),
    ...right,
    store.me.software && ai.ai_registro !== 'registrata' ? h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/it/scheda/${ai.codice}/ai`, { esito: 'approva' }); toast('AI registrata e approvata'); reload(); } } }, 'Registra e approva') : null);

  const tabBtn = (k, ico, label, badge) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), class: tab === k ? 'on' : '', on: { click: () => reload(k) } }, icon(ico, { size: 16 }), label, badge || null);
  const tabs = h('div.itk-tabs', { role: 'tablist' },
    tabBtn('consumi', 'bar-chart-3', 'Consumi'),
    tabBtn('anagrafica', 'file-text', 'Anagrafica', missingN ? h('span.itk-tab-badge', `${missingN} da scrivere`) : null),
    tabBtn('collegamenti', 'link', 'Collegamenti', h('span.itk-tab-count', String(s.dipendenze.collegamenti.length))),
    tabBtn('storico', 'history', 'Storico'));

  let body;
  if (tab === 'consumi') body = consumiTab(ai, d, reload);
  else if (tab === 'anagrafica') body = anagraficaTab(ai, groups, d, reload);
  else if (tab === 'collegamenti') body = h('section.card.itk-dash-card', h('h2', 'Collegamenti'),
    s.dipendenze.collegamenti.length ? h('ul.itk-links.itk-linkcards', s.dipendenze.collegamenti.map(l => h('li',
      h('div.itk-link-main', h('span.itk-tipo', { style: { '--c': TIPO[l.tipo][2] }, title: TIPO[l.tipo][1] }, TIPO[l.tipo][0]),
        h('span', h('a', { href: `#/it/scheda/${l.da}` }, l.da_nome || l.da), ' → ', h('a', { href: `#/it/scheda/${l.a}` }, l.a_nome || l.a))),
      h('div.small.muted', [TIPO[l.tipo][1], l.etichetta, l.previsto ? 'non ancora attivo' : null].filter(Boolean).join(' · '), ' · ', h('a', { href: `#/it/scheda/${l.codice}` }, l.codice)))))
      : h('p.small.muted', 'Nessun collegamento: registra le API con cui questa AI legge o scrive.'),
    h('button.btn', { type: 'button', on: { click: () => linkForm({ da: ai.codice }, () => reload('collegamenti')) } }, icon('link'), ' Nuovo collegamento'));
  else body = h('section.card.itk-dash-card', h('h2', 'Storico'), s.storico.length ? h('ul.itk-history', s.storico.map(x => h('li',
    h('div.small', h('strong', x.azione), ` · ${x.user_name || 'import'} · ${fmtDateTime(x.at)}`),
    x.dopo ? h('div.small.muted', Object.entries(x.dopo).map(([k, v]) => `${k.replace(/^ai_/, '').replace(/_/g, ' ')}: ${x.prima && k in x.prima ? `${x.prima[k] ?? '—'} → ` : ''}${v ?? '—'}`).join(' · ').slice(0, 300)) : null)))
    : h('p.small.muted', 'Nessuna modifica dopo i dati iniziali.'));

  fill(container, h('a.itk-back', { href: '#/it/ai' }, '‹ Registro delle AI'), h('div.itk-body.itk-scheda-ai', hero, tabs, body));
}

function consumiTab(ai, d, reload) {
  const controls = () => {
    const ok = d.controlli.filter(c => c.stato === 'ok').length;
    return h('section.card.itk-dash-card', h('div.itk-dash-head', h('h2', 'Sotto controllo'), h('span.pill.itk-score', { class: ok === d.controlli.length ? 'itk-st-ok' : 'itk-st-todo' }, `${ok} su ${d.controlli.length}`)),
      h('ul.itk-checks2', d.controlli.map(c => h('li', h('span', { class: `itk-dot2 itk-c-${c.stato}` }, c.stato === 'ok' ? '✓' : '!'), h('span', c.testo)))),
      h('a.small', { href: `#/it/ai/${ai.codice}?tab=anagrafica` }, 'Completa l\'anagrafica'));
  };
  const people = (rows, sub) => {
    const max = Math.max(0.01, ...rows.map(p => p.costo_eur));
    return rows.length ? h('div.itk-people', rows.slice(0, 8).map((p, i) => [
      h('span.itk-avatar', { style: { background: TINTS[i % 4][0], color: TINTS[i % 4][1] } }, initials(p.nome)), h('span.itk-people-name', p.nome),
      h('div.itk-people-bar', h('span', { style: { width: `${(p.costo_eur / max) * 100}%` } })), h('b', EUR(p.costo_eur))])) : h('p.small.muted', sub);
  };
  const modelCard = (rows, colorOf, note) => section2('Per modello', rows.length ? h('div.itk-donut-row',
    donut(rows.map(m => ({ v: m.costo_eur, color: colorOf(m.modello) })), EUR(rows.reduce((a, m) => a + m.costo_eur, 0)), 'questo mese'),
    h('div.itk-donut-legend', rows.slice(0, 6).map(m => h('div', h('span', h('i.itk-sq', { style: { background: colorOf(m.modello) } }), m.nome), h('b', EUR(m.costo_eur)))))) : h('p.small.muted', 'Ancora niente questo mese.'),
    note ? h('div.itk-note', note) : null);
  const section2 = (title, ...kids) => h('section.card.itk-dash-card', h('h2', title), ...kids);

  if (d.fonte === 'alma') {
    const models = d.per_modello.map(m => m.modello);
    const colorOf = m => PALETTE[Math.max(0, models.indexOf(m)) % PALETTE.length];
    const last14 = d.giorni.slice(-14).map(g => g.totale);
    let range = '30';
    const box = h('div');
    const draw = () => fill(box, range === '30'
      ? chart(d.giorni.map(g => ({ label: itDay(g.day), total: g.totale, parts: Object.entries(g.per_modello) })), colorOf, models, Object.fromEntries(d.per_modello.map(m => [m.modello, m.nome])))
      : chart(d.mesi.map(m => ({ label: m.month, total: m.costo_eur, parts: [['totale', m.costo_eur]] })), colorOf, [], {}));
    const seg = h('div.itk-seg2', [['30', '30 giorni'], ['12', '12 mesi']].map(([k, l]) => h('button', { type: 'button', class: range === k ? 'on' : '', on: { click: e => { range = k; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } } }, l)));
    draw();
    let pick = d.modello.scelto;
    const opts = d.modello.scelte.map(o => h('label.itk-model', { class: o.k === pick ? 'on' : '' },
      h('input', { type: 'radio', name: 'itk-modello', value: o.k, checked: o.k === pick, disabled: !d.modello.can_edit, on: { change: () => { pick = o.k; opts.forEach(x => x.classList.toggle('on', x.querySelector('input').checked)); } } }),
      h('span', h('strong', o.label.split(' (')[0]), o.label.includes('(') ? h('span.small.muted', o.label.slice(o.label.indexOf('(') + 1, -1)) : null,
        o.k === 'auto' ? h('span.small.itk-ok', 'Consigliato: il miglior rapporto tra costo e qualità') : o.k === 'sonnet' ? h('span.small.muted', 'Più preciso, costa di più a risposta') : h('span.small.muted', 'Il più economico, meno bravo nelle analisi'))));
    return h('div.itk-tabbody',
      h('div.itk-kpis', kpiCard({ ico: 'euro', tint: TINTS[0], label: 'Spesa di oggi', value: EUR(d.oggi.costo_eur), extra: spark(last14), sub: `ultimi 14 giorni · tetto ${EUR(d.oggi.tetto_persona_eur)} al giorno a persona` }),
        kpiCard({ ico: 'message', tint: TINTS[1], label: 'Risposte del mese', value: NUM(d.risposte), sub: d.costo_medio_cent != null ? `${String(d.costo_medio_cent).replace('.', ',')} centesimi a risposta` : null }),
        kpiCard({ ico: 'users', tint: TINTS[2], label: 'Persone che la usano', value: NUM(d.persone), sub: 'questo mese' }),
        kpiCard({ ico: 'thumbs-up', tint: TINTS[3], label: 'Qualità del mese', value: `${NUM(d.qualita.positivi)} · ${NUM(d.qualita.negativi)}`, sub: `voti positivi e negativi · ${NUM(d.qualita.errori)} errori` })),
      h('div.itk-dash-mid', h('section.card.itk-dash-card', h('div.itk-dash-head', h('h2', 'Spesa'), h('span.small.muted', 'in euro, per modello'), seg), box),
        h('section.card.itk-dash-card', h('h2', 'Modello da usare'), h('p.small.muted', 'Vale per tutto Alma Space. Il cambio è immediato e finisce nello storico.'), h('div.itk-models', opts),
          d.modello.can_edit ? h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await put(`/api/it/ai/${ai.codice}/modello`, { modello: pick }); toast('Modello salvato'); reload('consumi'); } } }, 'Salva il modello') : h('p.small.muted', 'Il modello lo cambiano gli amministratori.'))),
      h('div.itk-dash-bottom', section2('Chi la usa di più', people(d.per_persona, 'Ancora niente questo mese.'), h('a.small', { href: '#/impostazioni' }, 'Quote per persona in Impostazioni › Costi AI')),
        modelCard(d.per_modello, colorOf), controls()));
  }

  if (d.fonte === 'anthropic') {
    const c = d.consumi;
    const models = (c.per_modello || []).map(m => m.modello);
    const colorOf = m => PALETTE[Math.max(0, models.indexOf(m)) % PALETTE.length];
    const seats = d.posti.totali ? h('div.itk-seats', Array.from({ length: Math.min(d.posti.totali, 20) }, (_, i) => h('span', { class: i < (d.posti.assegnati || 0) ? 'on' : '' }))) : null;
    const kpis = h('div.itk-kpis',
      kpiCard({ ico: 'users', tint: TINTS[1], label: 'Posti di claude.ai', value: `${NUM(d.posti.totali)}${d.posti.costo_eur != null ? ` · ${EUR(d.posti.costo_eur)}` : ''}`, extra: seats, sub: d.censimento ? `${NUM(d.posti.assegnati)} assegnati · ${NUM(d.posti.liberi)} liberi` : 'non c\'è nel censimento' }),
      kpiCard({ ico: 'euro', tint: TINTS[0], label: 'Spesa API di oggi', value: c.collegati ? EUR(c.oggi_eur) : '—', extra: c.collegati ? spark(c.giorni.slice(-14).map(g => g.totale)) : null, sub: c.collegati ? 'ultimi 14 giorni' : 'serve la chiave dei consumi', off: !c.collegati }),
      kpiCard({ ico: 'monitor', tint: TINTS[2], label: 'Claude Code', value: c.collegati ? `${NUM(c.claude_code.length)} persone` : '—', sub: c.collegati ? `${NUM(c.claude_code.reduce((a, x) => a + x.richieste, 0))} richieste questo mese` : 'serve la chiave dei consumi', off: !c.collegati }),
      kpiCard({ ico: 'layers', tint: TINTS[3], label: 'Token del mese', value: c.collegati ? NUM(c.token?.totali) : '—', sub: c.collegati ? `${NUM(c.token?.richieste)} richieste` : 'serve la chiave dei consumi', off: !c.collegati }));
    if (!c.collegati) {
      return h('div.itk-tabbody', kpis,
        h('section.card.itk-dash-card.itk-connect', h('h2', 'Collega i consumi di Claude'),
          h('p.small', 'Con la chiave dei consumi di Anthropic arrivano spesa del mese e degli ultimi 30 giorni, uso per modello, chi la usa e Claude Code per persona. Organizzazione Console: una Admin API key; Claude Enterprise: una chiave con read:analytics creata in claude.ai. Va su Railway come ANTHROPIC_ANALYTICS_KEY (o ANTHROPIC_ADMIN_KEY): Alma Space non la mostra mai.'),
          c.perche ? h('div.itk-note', c.perche) : null),
        h('div.itk-dash-bottom', section2('Chi ha un posto', d.persone.length ? h('div.itk-people.plain', d.persone.map((n, i) => [h('span.itk-avatar', { style: { background: TINTS[i % 4][0], color: TINTS[i % 4][1] } }, initials(n)), h('span.itk-people-name', n)])) : h('p.small.muted', d.censimento ? 'Nessun posto assegnato nel censimento.' : 'Claude non è ancora nel censimento dei software.'),
          h('a.small', { href: '#/it/persone' }, 'Persone e licenze')),
          section2('Modello', h('p.small', 'Su claude.ai e in Claude Code il modello lo sceglie chi lavora: da qui non si cambia.')), controls()));
    }
    return h('div.itk-tabbody', kpis,
      h('div.itk-dash-mid', h('section.card.itk-dash-card', h('div.itk-dash-head', h('h2', 'Spesa API'), h('span.small.muted', `in euro, per modello${c.aggiornato ? ` · dati fino al ${fmtDateTime(c.aggiornato)}` : ''}`)),
        chart(c.giorni.map(g => ({ label: itDay(g.day), total: g.totale, parts: Object.entries(g.per_modello) })), colorOf, models, {})),
        modelCard(c.per_modello, colorOf, 'Su claude.ai e in Claude Code il modello lo sceglie chi lavora: qui lo vedi, non lo cambi.')),
      h('div.itk-dash-bottom', section2('Chi la usa di più', people(c.per_persona, 'Ancora niente questo mese.')),
        section2('Per prodotto', c.per_prodotto.length ? h('div.itk-dash-list', c.per_prodotto.map(p => h('div', h('span', p.prodotto), h('strong', EUR(p.costo_eur))))) : h('p.small.muted', 'Ancora niente questo mese.')),
        controls()));
  }

  return h('div.itk-tabbody',
    h('div.itk-kpis', kpiCard({ ico: 'euro', tint: TINTS[0], label: 'Costo del mese', value: EUR(d.mese.costo_eur), sub: 'scritto a mano nell\'anagrafica' }), kpiCard({ ico: 'alert-triangle', tint: TINTS[3], label: 'Tetto del mese', value: EUR(d.mese.tetto_eur), sub: 'avviso all\'80% e al 100%' })),
    h('div.itk-dash-bottom', section2('Modello', h('p.small', `Il modello si sceglie ${d.modello.dove}.`), ai.ai_modello ? h('p.small', 'Registrato: ', h('strong', ai.ai_modello)) : null), controls()));
}

function anagraficaTab(ai, groups, d, reload) {
  const save = async (name, value) => { await patch(`/api/it/scheda/${ai.codice}`, { [name]: value }); toast('Salvato'); reload('anagrafica'); };
  const row = ([name, label, type, choices]) => {
    const v = ai[name];
    const wrap = h('div.itk-arow');
    if (type === 'choice') {
      return fill(wrap, h('span.itk-alabel', label), h('div.itk-seg2.itk-choice', choices.map(c => h('button', { type: 'button', class: v === c ? 'on' : '', 'aria-pressed': String(v === c), on: { click: () => save(name, v === c ? '' : c) } }, c))));
    }
    const shown = () => {
      const value = !filled(v) ? null : type === 'date' ? itDay(v) : type === 'num' ? EUR(v) : String(v);
      fill(wrap, h('div.itk-aval', h('span.itk-alabel', label), value ? h('span.itk-atext', value)
        : h('button.itk-add', { type: 'button', on: { click: edit } }, type === 'person' ? '+ Scegli una persona' : name === 'ai_tetto_mese_eur' ? '+ Imposta un tetto' : '+ Aggiungi')),
        value ? h('button.itk-pen', { type: 'button', 'aria-label': `Modifica ${label.toLowerCase()}`, on: { click: edit } }, icon('pencil', { size: 15 })) : null);
    };
    async function edit() {
      const input = type === 'long' ? h('textarea.input', { rows: 3 }, v || '') : h('input.input', { type: type === 'date' ? 'date' : type === 'num' ? 'number' : 'text', min: type === 'num' ? 0 : null, step: type === 'num' ? '0.01' : null, value: type === 'date' ? day(v) : v ?? '' });
      if (type === 'person') { const list = h('datalist', { id: `itk-dl-${name}` }, (await peopleNames()).map(n => h('option', { value: n }))); input.setAttribute('list', list.id); wrap.append(list); }
      const ok = () => save(name, input.value.trim());
      input.addEventListener('keydown', e => { if (e.key === 'Escape') shown(); if (e.key === 'Enter' && (type !== 'long' || e.ctrlKey || e.metaKey)) { e.preventDefault(); ok(); } });
      fill(wrap, h('div.itk-aedit', h('span.itk-alabel', label), h('div.itk-aedit-row', input, h('button.btn.btn-primary', { type: 'button', on: { click: ok } }, 'Salva')),
        h('span.itk-ahint', type === 'long' ? 'Ctrl+Invio salva · Esc annulla' : 'Invio salva · Esc annulla')));
      wrap.classList.add('editing');
      input.focus();
    }
    shown();
    return wrap;
  };
  const strip = h('div.itk-astrip',
    h('div', h('span', 'Posti'), h('b', d.fonte === 'anthropic' ? NUM(d.posti?.totali) : ai.licenze_acquistate != null ? NUM(ai.licenze_acquistate) : '—')),
    h('div', h('span', 'Al mese'), h('b', EUR(d.mese?.costo_eur))),
    h('div', h('span', 'Rinnovo'), h('b', ai.scadenza ? itDay(ai.scadenza) : '—')));
  return h('div.itk-tabbody', h('div.itk-agrid', groups.map(([title, ic, tint, fields], gi) => h('section.card.itk-dash-card.itk-agroup',
    h('div.itk-dash-head', tile(ic, tint), h('h2', title), h('span.small.muted.itk-acount', `${fields.filter(([n]) => filled(ai[n])).length} di ${fields.length}`)),
    gi === 2 ? strip : null,
    fields.map(row),
    gi === 2 ? h('div.small.muted.itk-afoot', `Fonte: ${ai.fonte || '—'} · licenze da `, h('a', { href: '#/it/persone' }, 'Persone e licenze')) : null))));
}
