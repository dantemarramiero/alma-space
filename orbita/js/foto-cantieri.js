// ALM2-229 · Le foto per cantiere (Dante 24/12/2026). La voce «Cantieri» non c'è più: le foto pubblicate con un cantiere stanno
//   · in Foto dell'anno › Per cantiere (#/foto-anno?vista=cantieri, #/foto-anno?cantiere=ID)
//   · nei tondini accanto a «La tua storia»: uno per cantiere, un tocco apre le foto a schermo intero.
import { h, fill, loading, isMobile, timeAgo } from './ui.js';
import { get } from './api.js';
import { userById, firstName } from './store.js';
import { icon } from './icons.js';
import { mediaUrl } from './media.js';
import { nomeCantiere } from './cantiere-scelta.js';

const ic = (name, size = 20) => icon(name, { size });
const quante = n => `${n} foto`;
const autori = ids => { const n = ids.map(id => firstName(userById(id) || { name: 'Un collega' })); return n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n.at(-1)}` : n[0]; };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ── cosa ho già visto: resta su questo dispositivo, serve solo al colore dell'anello ──
const VISTI = 'alma.cantieri.visti';
const visti = () => { try { return JSON.parse(localStorage.getItem(VISTI)) || {}; } catch { return {}; } };
const segnaVisto = c => { try { localStorage.setItem(VISTI, JSON.stringify({ ...visti(), [c.id]: c.ultima })); } catch { /* niente */ } };

// ── i tondini ──
const MAX = 12;
export function siteCircles(list, redraw) {
  const v = visti();
  const out = list.slice(0, MAX).map((c, i) => {
    const { title } = nomeCantiere(c);
    return h('button.story-item.fc-story', { type: 'button', title, 'aria-label': `Cantiere ${title}: ${quante(c.totale)}`, on: { click: () => openFotoCantiere(list, i, { onClose: redraw }) } },
      h('span.ring', { class: v[c.id] === c.ultima ? 'ring-seen' : 'ring-new' },
        h('img.fc-tondo', { src: mediaUrl(c.foto[0].media_id), alt: '' }), h('span.fc-casco', { 'aria-hidden': 'true' }, ic('hard-hat', 13))),
      h('span.story-name', title));
  });
  if (list.length > MAX) out.push(h('a.story-item.fc-story', { href: '#/foto-anno?vista=cantieri' }, h('span.ring.ring-seen', h('span.fc-tondo.fc-altri', `+${list.length - MAX}`)), h('span.story-name', 'Tutti')));
  return out;
}

// ── le foto a schermo intero ── una barretta per foto, si va avanti da sole o con un tocco a destra e a sinistra
export function openFotoCantiere(list, start = 0, { foto = 0, onClose, solo = false } = {}) {
  let ci = start, fi = foto, timer = null;
  const root = h('div.fc-view', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto del cantiere' });
  const close = () => { clearTimeout(timer); root.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
  const step = d => {
    fi += d;
    if (fi >= list[ci].foto.length) { if (solo) return close(); ci++; fi = 0; }
    if (fi < 0) { if (solo || !ci) fi = 0; else { ci--; fi = list[ci].foto.length - 1; } }
    if (ci >= list.length) return close();
    draw();
  };
  function draw() {
    clearTimeout(timer);
    const c = list[ci], p = c.foto[fi], { title } = nomeCantiere(c);
    segnaVisto(c);
    fill(root,
      h('div.fc-bars', c.foto.length <= 40 ? c.foto.map((_, j) => h('span', { class: j < fi ? 'full' : j === fi ? (solo ? 'full' : 'run') : '' }, h('i'))) : null),
      h('header.fc-head', h('span.fc-head-ico', ic('hard-hat', 22)),
        h('span.fc-head-t', h('strong', title), h('small', `${autori(p.autori)} · ${timeAgo(p.created_at)}`)),
        h('button.fc-x', { type: 'button', 'aria-label': 'Chiudi', on: { click: close } }, ic('x', 24))),
      h('img.fc-img', { src: mediaUrl(p.media_id), alt: p.testo || `Foto del cantiere ${title}` }),
      h('button.fc-prev', { type: 'button', 'aria-label': 'Foto precedente', on: { click: () => step(-1) } }, ic('chevron-left', 26)),
      h('button.fc-next', { type: 'button', 'aria-label': 'Foto successiva', on: { click: () => step(1) } }, ic('chevron-right', 26)),
      h('div.fc-foot', p.testo ? h('p', p.testo) : null,
        h('div.fc-btns',
          h('a.fc-btn', { href: `#/p/${p.post_id}`, on: { click: close } }, ic('heart', 18), `${p.cuori} · Vai al post`),
          solo ? null : h('a.fc-btn.piena', { href: `#/foto-anno?cantiere=${c.id}`, on: { click: close } }, 'Tutte le foto'))));
    if (!solo) timer = setTimeout(() => step(1), 6000); // dall'elenco si sfoglia a mano
  }
  document.addEventListener('keydown', onKey);
  document.body.classList.add('no-scroll');
  (document.getElementById('overlay-root') || document.body).append(root);
  draw();
}

// ── Foto dell'anno: «Il concorso · Per cantiere» ──
export const fotoSeg = cur => h('nav.fc-seg', { 'aria-label': "Foto dell'anno" },
  [['concorso', 'Il concorso', '#/foto-anno'], ['cantieri', 'Per cantiere', '#/foto-anno?vista=cantieri']].map(([k, l, href]) =>
    h('a', { href, class: k === cur ? 'on' : '', 'aria-current': k === cur ? 'page' : null }, l)));

export async function fotoCantieriPage(view, params) {
  fill(view, loading());
  const id = Number(params?.get('cantiere')) || null;
  const d = await get(`/api/foto-cantieri${id ? `?cantiere=${id}` : ''}`, { quiet: true }).catch(() => null);
  const mob = isMobile();
  const wrap = (...kids) => fill(view, h(mob ? 'div.a3-page.op-page.fa-page.fc-page' : 'div.page.fa-office.fc-page', ...kids));
  const indietro = (href, l) => h('a', { class: mob ? 'a3-back' : 'fc-back', href }, ic('chevron-left', mob ? 22 : 18), l);
  const testa = (k, ...t) => (mob ? h('div.op-title', h('span.op-eyebrow', k), h('h1.a3-hello', ...t)) : h('div.fa-office-head', h('div', h('span.eyebrow', k), h('h1', ...t))));
  if (!d) return wrap(h('p.op-note', 'Non riesco a caricare le foto. Riprova tra poco.'));

  if (id) {
    const c = d.cantieri[0];
    if (!c) return wrap(indietro('#/foto-anno?vista=cantieri', 'Per cantiere'), h('p.op-note', 'Questo cantiere non ha ancora foto.'));
    const { title, code } = nomeCantiere(c);
    return wrap(indietro('#/foto-anno?vista=cantieri', 'Per cantiere'),
      testa([code, quante(c.totale)].filter(Boolean).join(' · ').toUpperCase(), h('strong', title)),
      h('div.fc-griglia', c.foto.map((p, i) => h('button.fc-foto', { type: 'button', 'aria-label': `Apri la foto di ${autori(p.autori)}`, on: { click: () => openFotoCantiere([c], 0, { foto: i, solo: true }) } },
        h('img', { src: mediaUrl(p.media_id), alt: p.testo || '', loading: 'lazy' }),
        h('span.fc-cuori', ic('heart', 14), String(p.cuori)),
        p.in_gara ? h('span.fc-gara', { title: 'In gara' }, ic('trophy', 14)) : null))),
      c.foto.some(p => p.in_gara) ? h('p.fc-nota', ic('trophy', 14), " = in gara per la Foto dell'anno") : null);
  }

  const list = h('div.fc-elenco');
  const draw = q => {
    const found = d.cantieri.filter(c => norm(`${nomeCantiere(c).title} ${c.name} ${c.code}`).includes(norm(q)));
    fill(list, found.length ? found.map(c => h('a.fc-card', { href: `#/foto-anno?cantiere=${c.id}` },
      h('img', { src: mediaUrl(c.foto[0].media_id), alt: '', loading: 'lazy' }),
      h('span.fc-card-t', h('strong', nomeCantiere(c).title), h('small', `${quante(c.totale)} · ultima ${timeAgo(c.ultima)}`))))
      : h('p.op-note', d.cantieri.length ? 'Nessun cantiere con questo nome.' : 'Ancora nessuna foto. Quando qualcuno ne pubblica una con il cantiere, il cantiere compare qui.'));
  };
  draw('');
  const cerca = h('input.fc-cerca', { type: 'search', placeholder: 'Cerca un cantiere', 'aria-label': 'Cerca un cantiere', on: { input: e => draw(e.target.value.trim()) } });
  const anno = "dell'anno";
  wrap(mob ? indietro('#/foto-anno', "Foto dell'anno") : null,
    testa(mob ? 'LE FOTO DI TUTTI' : 'ALMA SPACE · CONCORSO', 'La foto ', h('strong', anno)),
    fotoSeg('cantieri'), d.cantieri.length > 6 ? cerca : null, list);
}
