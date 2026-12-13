// Voci del menu di Alma CRM con più pagine dentro (ALM2-149, tavole G e H del canvas approvato da Dante il 09/12/2026):
// le pagine di oggi restano uguali, sopra compaiono le schede della voce, con lo stesso disegno di «Lavagna · Opere finanziate» del Radar.
import { h, fill } from './ui.js';
import { ic } from './crm-v2.js';

// ALM2-164 (tavola E del 13/12/2026): Progetti e Agenda non sono più voci; Nuovi business e Riunione del mese diventano schede di Obiettivi
export const VOCI = {
  obiettivi: [['obiettivi', '#/crm/obiettivi', 'Clienti e progettisti', 'target'], ['business', '#/crm/business', 'Nuovi business', 'sprout'], ['riunione', '#/crm/obiettivi/riunione', 'Riunione del mese', 'users']],
};

export function voiceTabs(group, active) {
  return h('div.rk-sub.cv-voce', { role: 'tablist', 'aria-label': 'Obiettivi' },
    VOCI[group].map(([k, href, label, icon]) => h('a.rk-subt', { href, role: 'tab', 'aria-selected': String(k === active), class: k === active ? 'on' : '' }, ic(icon, 13), label)));
}

// mette le schede della voce sopra la pagina e restituisce il contenitore in cui la pagina si disegna come oggi
export function withVoice(container, group, active) {
  const inner = h('div.cv-voce-body');
  fill(container, h('div.cv-voce-wrap', voiceTabs(group, active), inner));
  return inner;
}
