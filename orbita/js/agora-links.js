// Alma Agorà impiegati (ALM2-158, canvas approvato da Dante il 12/12/2026): i link rapidi diventano riquadri grandi
// con icona, nome e una riga di spiegazione, in fondo alla Home sul computer e sotto gli ultimi post sul telefono.
// Le scorciatoie le decidono gli amministratori («Modifica»); HR Point e il mio archivio SharePoint ci sono sempre.
import { h } from './ui.js';
import { icon } from './icons.js';
import { moduleVisible } from './store.js';

// ALM2-129 → archivio SharePoint: la pagina dell'hub Almacis mostra a ognuno i soli siti di BU e reparto a cui ha accesso
export const SHAREPOINT_ARCHIVIO = 'https://almacis.sharepoint.com/sites/Almacis/SitePages/Archivio-Almacis.aspx';
// «Ticket sistema azienda» (assistenza IT) porta ad Alma IT, come nella pagina di benvenuto
const IT_SHORTCUT = /ticket.*sistem|assistenza\s*it|help\s*desk/i;

function tile({ href, label, hint, ico, accent }) {
  const external = /^https?:/i.test(href);
  return h('a.ag-tile', { href, class: accent ? 'acc' : '', ...(external ? { target: '_blank', rel: 'noopener' } : {}) },
    h('span.ag-tile-top', h('span.ag-tile-ico', icon(ico || 'external', { size: 22 })), h('span.ag-tile-go', { 'aria-hidden': 'true' }, external ? '↗' : '›')),
    h('strong', label),
    hint ? h('small', hint) : null);
}

export function linkTiles(shortcuts = [], { canEdit = false, onEdit } = {}) {
  const own = shortcuts.filter(s => s.url).map(s => (IT_SHORTCUT.test(s.label || '')
    ? { ...s, url: '#/it/strumenti', hint: 'Assistenza IT: ora porta al modulo IT', icon: s.icon || 'life-buoy' } : s));
  return h('section.ag-tiles', { 'aria-label': 'I tuoi collegamenti' },
    h('div.ag-card-head', h('h2', 'I tuoi collegamenti'),
      canEdit ? h('button.ag-tiles-edit', { type: 'button', on: { click: onEdit } }, icon('pencil', { size: 14 }), 'Modifica') : null),
    h('div.ag-tiles-grid',
      own.map(s => tile({ href: s.url, label: s.label, hint: s.hint, ico: s.icon })),
      // ALM2-225 (tavole 11 e 13): l'ingresso di chi lavora in ufficio, solo quando il modulo è acceso
      moduleVisible('occhi') ? tile({ href: '#/occhi-aperti', label: 'Occhi aperti', hint: 'Segnala un pericolo, fai una proposta', ico: 'eye', accent: true }) : null,
      // ALM2-128 (tavola H1): HR Point e, al posto della bacheca per area (ALM2-129), l'archivio SharePoint della persona
      tile({ href: '#/hr-point', label: 'HR Point', hint: "Prendi un appuntamento con l'HR", ico: 'calendar', accent: true }),
      tile({ href: SHAREPOINT_ARCHIVIO, label: 'Il mio archivio', hint: 'SharePoint della tua BU e del reparto', ico: 'folder', accent: true })));
}
