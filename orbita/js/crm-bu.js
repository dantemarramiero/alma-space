// ALM2-192 · BU di riferimento come etichetta colorata su aziende e persone
// (canvas GCukKDn65cB6nys18Zjgxs, approvato da Dante il 14/12/2026).
// Il colore di ogni BU è quello del Radar (ALM2-161). Un clic su «+ BU» apre nella testata
// tutte le BU come pillole da accendere e spegnere: niente menu a tendina.
import { h, fill, toast } from './ui.js';
import { patch } from './api.js';
import { icon } from './icons.js';
import { buColor } from './crm-radar.js';

const ic = (n, s = 14) => icon(n, { size: s });

// un'etichetta: pallino + nome; «inherited» = arriva dall'azienda (bordo tratteggiato)
export function buTag(key, label, { inherited = false, small = false, title } = {}) {
  return h('span.bu-tag', { class: [inherited ? 'inh' : '', small ? 'sm' : ''].filter(Boolean).join(' '), style: { '--bu': buColor(key) }, title: title || undefined },
    h('i', { 'aria-hidden': 'true' }), label);
}

// per le liste: le prime due, poi «+N»
export function buCell(own, labelOf, { inherited = [], max = 2, from = '' } = {}) {
  const all = [...own.map(k => [k, false]), ...inherited.filter(k => !own.includes(k)).map(k => [k, true])];
  if (!all.length) return null;
  const shown = all.slice(0, max).map(([k, inh]) => buTag(k, labelOf(k), { inherited: inh, small: true, title: inh && from ? `Da ${from}` : undefined }));
  const rest = all.slice(max);
  return h('span.bu-tags', shown, rest.length ? h('span.bu-more', { title: rest.map(([k]) => labelOf(k)).join(', ') }, `+${rest.length}`) : null);
}

// La riga «BU di riferimento» nella testata di un'azienda o di una persona.
// all: [{key,label}] · own: le BU salvate qui · inherited: quelle dell'azienda (solo persone)
// save(keys) salva e restituisce le chiavi salvate · min: quante devono restare accese
export function buRow({ all, own, inherited = [], from = '', save, min = 0, canEdit = true }) {
  let keys = [...own];
  let open = false;
  const box = h('div.bu-row');
  const labelOf = k => all.find(a => a.key === k)?.label || k;
  async function toggle(k) {
    const next = keys.includes(k) ? keys.filter(x => x !== k) : [...keys, k];
    if (next.length < min) { toast('Tieni almeno una BU', 'err'); return; }
    const before = keys;
    keys = next; draw();
    try { keys = await save(next) || next; } catch (err) { keys = before; toast(err.message || 'Non salvato', 'err'); }
    draw();
  }
  function draw() {
    const inh = inherited.filter(k => !keys.includes(k));
    fill(box,
      h('div.bu-line',
        h('span.bu-label', 'BU di riferimento'),
        inh.map(k => buTag(k, labelOf(k), { inherited: true, title: from ? `Arriva da ${from}` : undefined })),
        inh.length && from ? h('span.bu-from', `da ${from}`) : null,
        inh.length && keys.length ? h('span.bu-sep', { 'aria-hidden': 'true' }) : null,
        keys.map(k => buTag(k, labelOf(k))),
        !keys.length && !inh.length ? h('span.bu-none', 'Nessuna BU') : null,
        canEdit && !open ? h('button.bu-add', { type: 'button', 'aria-expanded': 'false', on: { click: () => { open = true; draw(); } } }, '+ BU') : null),
      open ? h('div.bu-pick',
        h('div.bu-pick-head', h('span', 'Tocca una BU per accenderla o spegnerla'),
          h('button.bu-done', { type: 'button', on: { click: () => { open = false; draw(); } } }, 'Fatto')),
        h('div.bu-chips', all.map(a => {
          const on = keys.includes(a.key);
          return h('button.bu-chip', { type: 'button', 'aria-pressed': String(on), style: { '--bu': buColor(a.key) }, on: { click: () => toggle(a.key) } },
            on ? ic('check', 13) : h('i', { 'aria-hidden': 'true' }), a.label);
        }))) : null);
  }
  draw();
  return box;
}

// salvataggi veloci, senza aprire Modifica
export const saveSubjectBu = id => async keys => (await patch(`/api/crm/subjects/${id}`, { asa: keys })).asa;
export const saveContactBu = id => async keys => (await patch(`/api/crm/contacts/${id}`, { asa: keys })).asa;

// nomi delle BU dove non c'è la lista del CRM (app del telefono): gli stessi di crm_asa
const NAMES = { edilizia: 'Edilizia', restauro: 'Restauro', impianti: 'Impianti', reti_mp_bp: 'Reti MP/BP', reti_ap: 'Reti AP', esco: 'ESCO',
  facility: 'Facility', progettazione: 'Progettazione', altri_servizi: 'Altri servizi', energy: 'Energy' };
export const buName = k => NAMES[k] || k;
