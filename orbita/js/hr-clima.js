// ALM2-201 · Alma HR › Clima (canvas FRvcPgTBN35hCvA2CxUooN, tavola 3, approvata da Dante il 18/12/2026).
// Le faccine della Home, anonime: medie e andamenti per l'ambito scelto, mai il voto di una persona; un gruppo si vede
// solo con almeno 5 risposte. Periodo: 4 settimane, 3 mesi, 12 mesi, confrontato con il periodo subito prima.
import { h, fill, loading } from './ui.js';
import { get } from './api.js';
import { ambitoSelect, ambQs } from './hr.js';

const PER_KEY = 'almahr.clima.periodo';
const PERIODI = [['4s', '4 settimane'], ['3m', '3 mesi'], ['12m', '12 mesi']];
const PRIMA = { '4s': 'rispetto alle 4 settimane prima', '3m': 'rispetto ai 3 mesi prima', '12m': 'rispetto ai 12 mesi prima' };
const COLORS = ['#A23A26', '#E0700F', '#B8B3AC', '#3E9A64', '#0F5532'];
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const dm = iso => `${Number(iso.slice(8, 10))} ${MESI[Number(iso.slice(5, 7)) - 1]}`;
const it1 = x => String(x).replace('.', ',');
const getPer = () => { try { return localStorage.getItem(PER_KEY) || '3m'; } catch { return '3m'; } };

// freccia con segno: good = il verso buono (su per l'umore, giù per «Male/Così così»)
function delta(d, { unit = '', good = 1, label } = {}) {
  if (d == null) return h('span.hc-delta.flat', 'nessun confronto');
  if (d === 0) return h('span.hc-delta.flat', `= 0${unit} ${label}`);
  const up = d > 0;
  return h('span.hc-delta', { class: (up ? 1 : -1) === good ? 'ok' : 'ko' }, `${up ? '▲ +' : '▼ −'}${it1(Math.abs(d))}${unit} ${label}`);
}

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); for (const k of kids) el.append(k); return el; };

// andamento per settimana: quest'anno (arancione) e lo stesso periodo un anno prima (tratteggio), scala 1–5
function trend(weeks) {
  const W = 720, H = 240, L = 34, R = 12, T = 18, B = 30;
  const x = i => L + (weeks.length <= 1 ? (W - L - R) / 2 : i * (W - L - R) / (weeks.length - 1));
  const y = v => T + (5 - v) * (H - T - B) / 4;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Umore medio per settimana' });
  for (const v of [1, 2, 3, 4, 5]) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#ECEAE6' }));
    svg.append(s('text', { x: 8, y: y(v) + 4, 'font-size': 11, fill: '#6B665F' }, String(v)));
  }
  const step = Math.max(1, Math.ceil(weeks.length / 7));
  weeks.forEach((w, i) => { if (i % step === 0 || i === weeks.length - 1) svg.append(s('text', { x: x(i), y: H - 8, 'font-size': 11, fill: '#6B665F', 'text-anchor': 'middle' }, dm(w.settimana))); });
  const line = (key, attrs) => {
    let d = '';
    let pen = false; // le settimane vuote interrompono la linea
    weeks.forEach((w, i) => {
      if (w[key] == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i)},${y(w[key])}`;
      pen = true;
    });
    if (d) svg.append(s('path', { d, fill: 'none', ...attrs }));
  };
  line('anno_prima', { stroke: '#9A958E', 'stroke-width': 2, 'stroke-dasharray': '5 4' });
  line('media', { stroke: '#E0700F', 'stroke-width': 3, 'stroke-linejoin': 'round' });
  weeks.forEach((w, i) => {
    if (w.media == null) return;
    const dot = s('circle', { cx: x(i), cy: y(w.media), r: 4, fill: '#E0700F' });
    dot.append(s('title', {}, `Settimana del ${dm(w.settimana)}: ${it1(w.media)} (${w.n} risposte)`));
    svg.append(dot);
  });
  return svg;
}

export async function climaView(c) {
  fill(c, loading());
  let per = getPer();
  const amb = await ambitoSelect(() => climaView(c));
  const d = await get(`/api/hr/clima?periodo=${per}&${ambQs()}`);
  per = d.periodo.key;
  const prima = PRIMA[per];

  const pills = h('div.hc-pills', { role: 'group', 'aria-label': 'Periodo' }, PERIODI.map(([k, l]) => h('button', { type: 'button', class: k === per ? 'on' : '', 'aria-pressed': String(k === per),
    on: { click: () => { try { localStorage.setItem(PER_KEY, k); } catch { /* niente */ } climaView(c); } } }, l)));

  const headEl = h('div.page-head.hc-head',
    h('div', h('div.hr-eyebrow', 'Alma HR'), h('h1', 'Clima'),
      h('div.sub', 'Come stanno le persone, dalle faccine della Home. Risposte anonime: mai il voto di una persona, gruppi solo da 5 risposte in su.')),
    h('div.hc-tools', amb, pills));

  if (!d.mostrato) {
    fill(c, headEl, h('div.card.hc-empty', h('strong', 'Ancora poche risposte'),
      h('span', `In questo periodo e ambito ci sono meno di ${d.min} risposte: per l'anonimato i numeri non si mostrano. Prova un periodo più lungo o «Tutta l'azienda».`)));
    return;
  }

  const kpi = (label, value, extra) => h('div.card.hc-kpi', h('span.hc-k', label), h('strong.hc-v', value), extra);
  const kpis = h('div.hc-kpis',
    kpi('Umore medio', [it1(d.media), h('small', ' su 5')], delta(d.delta_media, { label: prima })),
    kpi('Hanno risposto (media al giorno)', d.partecipazione == null ? '—' : `${d.partecipazione}%`,
      d.partecipazione == null ? h('span.hc-delta.flat', 'servono le persone di BOSS in Alma HR') : delta(d.delta_partecipazione, { unit: ' punti', label: prima })),
    kpi('Risposte «Male» o «Così così»', `${d.bassi}%`, delta(d.delta_bassi, { unit: ' punti', good: -1, label: prima })),
    kpi('Note anonime ricevute', String(d.note_totali), d.note_totali ? h('a.hc-delta', { href: '#hc-note', on: { click: e => { e.preventDefault(); c.querySelector('#hc-note')?.scrollIntoView({ behavior: 'smooth' }); } } }, 'Leggi le note ›') : h('span.hc-delta.flat', 'nessuna per ora')));

  const chart = h('figure.card.hc-chart',
    h('div.hc-card-h', h('strong', 'Umore medio per settimana'),
      h('span.hc-legend', h('i.hc-l1'), ' questo periodo · ', h('i.hc-l2'), ' stesse settimane un anno prima')),
    trend(d.settimane),
    h('figcaption.hc-muted', 'Le settimane con meno di 5 risposte restano vuote.'));

  const dist = h('div.card.hc-dist',
    h('strong', 'Come si distribuiscono le risposte'),
    h('div.hc-bar', { 'aria-hidden': 'true' }, d.distribuzione.map((x, i) => h('span', { style: { width: `${x.pct}%`, background: COLORS[i] } }))),
    h('ul.hc-dist-l', d.distribuzione.map((x, i) => h('li', h('span', h('i', { style: { background: COLORS[i] } }), x.label), h('strong', `${x.pct}%`)))),
    d.giorni ? h('span.hc-muted', `Il ${d.giorni.migliore.giorno} l'umore è più alto (${it1(d.giorni.migliore.media)}), il ${d.giorni.peggiore.giorno} più basso (${it1(d.giorni.peggiore.media)}).`) : null);

  const tipo = t => (t === 'funzionale' ? 'Funzione' : t === 'operativa' ? 'Business Unit' : '—');
  const table = h('div.card.hc-areas',
    h('div.hc-card-h', h('strong', 'Per funzione e Business Unit'), h('span.hc-muted', 'Un gruppo con meno di 5 risposte nel periodo non si mostra, per non far riconoscere nessuno.')),
    h('div.hc-scroll', h('table.table.hc-table',
      h('thead', h('tr', h('th', 'Area'), h('th', 'Tipo'), h('th.num', 'Risposte'), h('th.num', 'Hanno risposto'), h('th', 'Umore medio'), h('th.num', `Rispetto al periodo prima`))),
      h('tbody', d.aree.length ? d.aree.map(a => a.nascosta
        ? h('tr.hc-hidden', h('th', { scope: 'row' }, a.nome), h('td', tipo(a.tipo)), h('td.num', 'meno di 5'), h('td.num', '—'), h('td', 'Nascosto per anonimato'), h('td.num', '—'))
        : h('tr', h('th', { scope: 'row' }, a.nome), h('td', tipo(a.tipo)), h('td.num', String(a.risposte)), h('td.num', a.partecipazione == null ? '—' : `${a.partecipazione}%`),
          h('td', h('div.hc-mini', h('span', h('i', { style: { width: `${(a.media / 5) * 100}%`, background: a.media >= 3.5 ? '#3E9A64' : a.media >= 2.5 ? '#E0700F' : '#A23A26' } })), it1(a.media))),
          h('td.num', a.delta == null ? '—' : h('span.hc-delta', { class: a.delta > 0 ? 'ok' : a.delta < 0 ? 'ko' : 'flat' }, a.delta > 0 ? `▲ +${it1(a.delta)}` : a.delta < 0 ? `▼ −${it1(-a.delta)}` : '= 0'))))
        : h('tr', h('td', { colspan: 6 }, 'Nessuna risposta nel periodo'))))));

  const notes = h('div.card.hc-notes', { id: 'hc-note' },
    h('div.hc-card-h', h('strong', 'Note anonime'), h('span.hc-muted', 'Senza nome. L\'area compare solo se in quel periodo ha almeno 5 risposte.')),
    d.note.length ? h('div.hc-note-grid', d.note.map(n => h('div.hc-note',
      h('span.hc-note-k', { style: { color: COLORS[n.voto - 1] === '#B8B3AC' ? '#5C5852' : COLORS[n.voto - 1] } }, [n.label, n.area || 'area non mostrata', `sett. ${dm(n.settimana)}`].join(' · ')),
      h('span', n.testo))))
      : h('span.hc-muted', 'Nessuna nota in questo periodo.'));

  fill(c, h('div.hc-page', headEl, kpis, h('div.hc-two', chart, dist), table, notes));
}
