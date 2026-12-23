// HQSE · Dashboard documenti come in Vittoria RMS (manuale «dashboard», canvas approvato il 23/12/2026):
// grafici ad anello per fornitori, risorse umane e attrezzature, con filtri e download dell'Excel dei documenti.
import { h, fill, loading } from './ui.js';
import { get } from './api.js';
import { ic, card, emptyState, pageTop, title, seg } from './crm-v2.js';

const VOCI = [
  ['attesa', 'In attesa di convalida', 'var(--ap-info)'],
  ['approvati', 'Approvati', 'var(--ap-success)'],
  ['rifiutati', 'Rifiutati', 'var(--ap-graphite)'],
  ['scaduti', 'Scaduti', 'var(--ap-danger)'],
  ['in_scadenza', 'In scadenza', 'var(--ap-warning)'],
];
const nf = n => Number(n || 0).toLocaleString('it-IT');
const NS = 'http://www.w3.org/2000/svg';

// anello: un arco per ogni voce, nel colore dei documenti
function donut(b) {
  const R = 52;
  const C = 2 * Math.PI * R;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 140 140');
  svg.setAttribute('class', 'hq-donut');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', VOCI.map(([k, l]) => `${l}: ${b[k]}`).join(', '));
  const base = document.createElementNS(NS, 'circle');
  for (const [k, v] of Object.entries({ cx: 70, cy: 70, r: R, fill: 'none', stroke: 'var(--ap-grey-200, #E6E3DD)', 'stroke-width': 22 })) base.setAttribute(k, v);
  svg.append(base);
  let acc = 0;
  if (b.total) {
    for (const [k, , col] of VOCI) {
      if (!b[k]) continue;
      const len = (b[k] / b.total) * C;
      const c = document.createElementNS(NS, 'circle');
      for (const [a, v] of Object.entries({ cx: 70, cy: 70, r: R, fill: 'none', stroke: col, 'stroke-width': 22, 'stroke-dasharray': `${len} ${C - len}`, 'stroke-dashoffset': -acc, transform: 'rotate(-90 70 70)' })) c.setAttribute(a, v);
      svg.append(c);
      acc += len;
    }
  }
  return svg;
}

const ring = (label, b) => card({ title: label, right: h('span.hq-sub', `Totale: ${nf(b.total)}`) },
  h('div.hq-dn', donut(b), h('div.hq-dn-l', b.total ? VOCI.map(([k, l, col]) => h('div', h('i', { style: `background:${col}` }), `${l} `, h('b', nf(b[k])))) : h('span.hq-sub', 'Nessun documento ancora.'))),
  b.da_caricare ? h('p.hq-sub.hq-dn-n', `${nf(b.da_caricare)} documenti ancora da caricare (non sono nel grafico).`) : null);

export async function dashboardPage(box) {
  const yr = new Date().getFullYear();
  let tab = 'documenti';
  let f = { fornitore: '', tipo: '', attivi: true, dal: `${yr}-01-01`, obbligatori: 'si' };
  let searchOpen = true;
  fill(box, loading());
  const [cfg, sup] = await Promise.all([get('/api/hqse/config'), get('/api/hqse/fornitori')]);
  const out = h('div');
  const qs = () => new URLSearchParams({ ...(f.fornitore ? { fornitore: f.fornitore } : {}), ...(f.tipo ? { tipo: f.tipo } : {}), ...(f.attivi ? { attivi: '1' } : {}), ...(f.dal ? { dal: f.dal } : {}), ...(f.obbligatori ? { obbligatori: f.obbligatori } : {}) });

  const sel = (opts, v) => h('select.input', opts.map(([k, l]) => h('option', { value: k, selected: k === v }, l)));
  const fs = sel([['', '(Tutti)'], ...sup.map(s => [String(s.id), s.name])], f.fornitore);
  const ts = sel([['', '(Tutte)'], ...(cfg.tipi || []).map(t => [t.key, t.label])], f.tipo);
  const at = h('input', { type: 'checkbox', checked: f.attivi });
  const dal = h('input.input', { type: 'date', value: f.dal });
  const ob = sel([['', '(Tutti)'], ['si', 'Sì'], ['no', 'No']], f.obbligatori);
  const cell = (l, n) => h('label.hq-f', h('span', l), n);
  const cerca = h('button.btn.btn-primary', { type: 'button', on: { click: () => { f = { fornitore: fs.value, tipo: ts.value, attivi: at.checked, dal: dal.value, obbligatori: ob.value }; load(); } } }, ic('filter', 14), 'Cerca');
  const pulisci = h('button.btn', { type: 'button', on: { click: () => { fs.value = ''; ts.value = ''; at.checked = false; dal.value = ''; ob.value = ''; f = { fornitore: '', tipo: '', attivi: false, dal: '', obbligatori: '' }; load(); } } }, 'Pulisci');
  const excel = h('button.btn', { type: 'button', on: { click: () => { location.href = `/api/hqse/dashboard/documenti.xlsx?${qs()}`; } } }, ic('download', 14), 'Scarica Excel dei documenti');
  const panel = h('div.hq-srch', h('div.hq-srch-h', 'Ricerca'), h('div.hq-srch-g', cell('Fornitore', fs), cell('Anagrafica', ts), cell('Solo fornitori attivi', at), cell('Documenti basati dal', dal), cell('Documenti obbligatori', ob)),
    h('div.hq-srch-b.hq-dash-b', cerca, pulisci, excel));
  const toggle = h('button.btn', { type: 'button', on: { click: () => { searchOpen = !searchOpen; panel.hidden = !searchOpen; toggle.lastChild.textContent = searchOpen ? 'Chiudi ricerca' : 'Apri ricerca'; } } }, ic('search', 14), h('span', 'Chiudi ricerca'));

  async function load() {
    fill(out, loading());
    const d = await get(`/api/hqse/dashboard?${qs()}`);
    if (tab === 'documenti') {
      fill(out, h('div.hq-dn-g', ring('Stato documenti fornitori', d.fornitori), ring('Stato documenti risorse umane', d.risorse), ring('Stato documenti attrezzature', d.attrezzature)),
        h('p.hq-sub', 'Il totale conta i documenti dei fornitori, delle risorse umane e dei mezzi richiesti dalle loro checklist, compresi quelli rifiutati. I grafici seguono i filtri.'));
    } else {
      const s = d.stato_fornitori;
      const rowsOf = (l, arr) => card({ title: l, count: s.total }, arr.every(x => !x.n) ? emptyState('shield-check', 'Nessun fornitore ancora.') : h('div.hq-bars', arr.map(x => h('div.hq-bar-r', h('span', x.label), h('span.hq-bar-t', h('span.hq-bar-f', { style: `width:${s.total ? Math.round((x.n / s.total) * 100) : 0}%` })), h('b', nf(x.n))))));
      fill(out, h('div.hq-dn-g.two', rowsOf('Fornitori per stato', s.stati), rowsOf('Fornitori per livello di qualifica', s.livelli)));
    }
  }
  const tabs = seg([['documenti', 'Documenti'], ['stato', 'Stato fornitori']], tab, k => { tab = k; load(); }, { label: 'Dashboard' });
  fill(box, pageTop({ eyebrow: 'HQSE · Qualifica fornitori', heading: title('La', 'dashboard'), sub: 'Lo stato dei documenti dei fornitori, delle risorse umane e dei mezzi.', actions: [toggle] }), tabs, panel, out);
  await load();
}
