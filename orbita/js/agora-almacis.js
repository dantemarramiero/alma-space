// Alma Agorà v2 sul telefono: la pagina «Almacis» (ALM2-123, canvas approvato il 01/12/2026). Vision · Mission ·
// Valori · True North, l'Hoshin Kanri in una riga, i documenti aziendali, l'organigramma e i link rapidi.
// Si apre dalla foto in alto (Io) o da Esplora.
import { h, fill, loading } from './ui.js';
import { get } from './api.js';
import { hoshinPulse } from './app2.js';

const TABS = [['vision', 'Vision'], ['mission', 'Mission'], ['valori', 'Valori'], ['tn', 'True North']];

export async function almacisView(view) {
  fill(view, loading());
  const year = new Date().getFullYear();
  const [ag, d, hk] = await Promise.all([
    get('/api/agora/home'), get('/api/welcome', { quiet: true }).catch(() => ({ shortcuts: [] })),
    get(`/api/strategy?year=${year}`, { quiet: true }).catch(() => null),
  ]);
  let tab = 'vision';
  const culture = h('section.a3-card.ag-m-culture');
  const drawCulture = () => fill(culture,
    h('div.ag-m-tabs', { role: 'tablist' }, TABS.map(([k, l]) => h('button.ag-m-tab', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', on: { click: () => { tab = k; drawCulture(); } } }, l))),
    h('p.ag-m-text', tab === 'tn' ? (hk?.true_north ? `“${hk.true_north}”` : 'Il True North non è ancora scritto.') : (ag.cultura[tab] || 'Ancora da scrivere.')));
  drawCulture();

  let docCat = 'manuali';
  const docs = h('section.a3-card.ag-m-docs');
  const docHref = x => (x.has_file ? `/api/agora/docs/${x.id}/file` : x.url);
  const drawDocs = () => {
    const list = ag.docs.filter(x => x.category === docCat);
    fill(docs,
      h('div.ag-m-head', h('strong', 'Documenti aziendali'), h('small', String(ag.docs.length))),
      h('div.ag-m-tabs', [['manuali', 'Manuali'], ['certificazioni', 'Certificazioni']].map(([k, l]) =>
        h('button.ag-m-tab', { type: 'button', class: k === docCat ? 'on' : '', 'aria-pressed': String(k === docCat), on: { click: () => { docCat = k; drawDocs(); } } }, l))),
      list.length ? list.map(x => h(docHref(x) ? 'a.ag-m-row' : 'span.ag-m-row', docHref(x) ? { href: docHref(x), target: '_blank', rel: 'noopener' } : {},
        h('span', h('strong', x.title), x.owner ? h('small', x.owner) : null), h('span.ag-m-go', docHref(x) ? '↗' : '')))
        : h('p.a3-muted', 'Nessun documento per ora.'));
  };
  drawDocs();

  const line = (href, label, ext) => h('a.ag-m-row', { href, ...(ext ? { target: '_blank', rel: 'noopener' } : {}) }, h('span', h('strong', label)), h('span.ag-m-go', ext ? '↗' : '›'));
  const links = h('section.a3-card.ag-m-links',
    line('#/persone?vista=organigramma', 'Organigramma'),
    (d.shortcuts || []).filter(s => s.url).map(s => line(s.url, s.label, /^https?:/i.test(s.url))));

  fill(view, h('div.a3-page.ag-m-page',
    h('h1.ag-m-title', 'Almacis'),
    culture,
    hk ? hoshinPulse(hk) : null,
    docs,
    links));
}
