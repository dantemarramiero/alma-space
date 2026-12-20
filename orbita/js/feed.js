// Bacheca dell'intranet (prima era la Home): storie, nuovo post, post in evidenza + cronologici a scorrimento
// infinito, filtri (News aziendali, Dai cantieri, Grazie a…, Del mio reparto) e a lato news fissate e argomenti. Profilo e ticket stanno nella Home.
import { h, clear, fill, avatar, modal, toast, timeAgo, fmtDate, confirmDialog, today, loading, isMobile } from './ui.js';
import { get, post, del } from './api.js';
import { store, userById, firstName } from './store.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';
import { icon, richText, withMentions, popMenu, ringAvatar, userLink } from './social.js';
import { icon as lucide } from './icons.js';
import { storiesBar, loadStories, openStories } from './stories.js';
import { onLive } from './live.js';
import { ticketCard } from './tickets.js';
import { openGrazieLoading } from './grazie.js';
import { linkTiles } from './agora-links.js';
import { editShortcuts } from './welcome.js';

const MAX_PHOTOS = 10;
const CAPTION_CUT = 220;

export function homeView(view, params) {
  const tag = params.get('tag');
  // Alma Agorà v2 (ALM2-123): comunicazioni aziendali, forum e mercatino dalla vecchia intranet («news» = comunicazioni)
  const FILTERS = [['', 'Tutto'], ['comunicazioni', 'Comunicazioni'], ['forum', 'Forum'], ['cantieri', 'Dai cantieri'], ['grazie', 'Grazie a…'], ['reparto', 'Del mio reparto']];
  const asked = params.get('filtro') === 'news' ? 'comunicazioni' : params.get('filtro');
  const filter = FILTERS.some(([k]) => k && k === asked) ? asked : '';
  // ALM2-158: sull'Agorà del telefono gli ultimi 3 post, poi «Vedi tutta la Bacheca» e i link rapidi in riquadri
  const compact = params.get('compatto') === '1' && !tag && !filter;
  const COMPACT_POSTS = 3;
  const offs = [];
  let next = null, busy = false, observer = null;

  const pinnedBox = h('div.feed-list');
  const list = h('div.feed-list');
  const sentinel = h('div.feed-end');
  const newPill = h('button.new-posts', { type: 'button', hidden: true, on: { click: () => { newPill.hidden = true; reload(); window.scrollTo({ top: 0, behavior: 'smooth' }); } } }, '↑ Nuovi post');
  const stories = tag ? null : storiesBar({ onChange: () => redrawRings() });

  const feedCol = h('div.feed-col',
    newPill,
    tag
      ? h('div.tag-head', h('h1', `#${tag}`), h('a.btn.btn-sm', { href: '#/' }, '← Tutta la bacheca'))
      : [stories.el, isMobile() ? todayCard() : null, composerCard(() => reload(), filter)],
    pinnedBox, list, sentinel);

  const feedHead = tag ? null : h('div.page-head.feed-head', h('div', h('span.feed-eyebrow', 'ALMA AGORÀ'), h('h1', 'La ', h('strong', 'Bacheca'), ' di Almacis')),
    h('nav.seg.feed-filters', { 'aria-label': 'Filtro' }, FILTERS.map(([k, l]) => h('a', { href: k ? `#/?filtro=${k}` : '#/', class: k === filter ? 'on' : '', 'aria-current': k === filter ? 'page' : null }, l))));
  fill(view, h('div.bacheca', feedHead, h('div.home', feedCol, sideColumn())));

  // le storie danno l'anello agli avatar dei post
  function redrawRings() {
    for (const el of view.querySelectorAll('article.post')) el.replaceWith(postCard(el._post, cardOpts));
  }

  const cardOpts = {
    onRemove: el => el.remove(),
    onStory: uid => openStories(uid, { onChange: () => stories?.refresh() }),
  };

  async function load() {
    if (busy || next === false) return;
    busy = true;
    sentinel.replaceChildren(loading());
    try {
      const q = new URLSearchParams();
      if (tag) q.set('tag', tag);
      if (filter) q.set('filter', filter);
      if (next) q.set('before', next);
      const data = await get(`/api/feed?${q}`);
      if (!next && data.pinned?.length) pinnedBox.append(...data.pinned.map(p => postCard(p, cardOpts)));
      list.append(...(compact ? data.posts.slice(0, COMPACT_POSTS) : data.posts).map(p => postCard(p, cardOpts)));
      next = compact ? false : data.next || false;
      if (!list.childElementCount && !pinnedBox.childElementCount) {
        list.append(h('div.card.empty', tag ? `Nessun post con #${tag}.` : filter ? 'Nessun post per questo filtro.' : 'Ancora nessun post: scrivi il primo!'));
      }
    } finally {
      busy = false;
      sentinel.replaceChildren(compact ? '' : next === false && list.childElementCount > 3 ? h('span.muted.small', 'Hai visto tutto ✓') : '');
    }
  }

  async function compactFooter() {
    const d = await get('/api/welcome', { quiet: true }).catch(() => ({ shortcuts: [] }));
    if (!sentinel.isConnected) return;
    const box = h('div.feed-compact-foot');
    const draw = () => fill(box,
      h('a.feed-all', { href: '#/benvenuto?tutto=1' }, 'Vedi tutta la Bacheca →'),
      linkTiles(d.shortcuts || [], { canEdit: d.can_edit, onEdit: () => editShortcuts(d.shortcuts, l => { d.shortcuts = l; draw(); }) }));
    draw();
    sentinel.after(box);
  }

  function reload() {
    clear(pinnedBox); clear(list);
    next = null;
    load();
  }

  (async () => {
    if (!tag) {
      await loadStories().catch(() => { store.stories = []; });
      stories.refresh();
    }
    await load();
    if (compact) { compactFooter(); return; }
    observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting) load(); }, { rootMargin: '600px' });
    observer.observe(sentinel);
  })();

  offs.push(onLive('post', d => { if (d.author_id !== store.me.id && !tag) newPill.hidden = false; }));
  offs.push(onLive('story', () => stories?.refresh()));

  return () => { observer?.disconnect(); offs.forEach(off => off()); };
}

// ── nuovo post ──────────────────────────────────────────────────────────────
function composerCard(onCreated, filter = '') {
  // dal filtro si parte già col tipo giusto (es. in «Mercatino» si scrive un annuncio)
  const kind = filter === 'forum' ? 'forum' : filter === 'mercatino' ? 'mercatino' : filter === 'comunicazioni' && store.me.is_admin ? 'comunicazione' : 'post';
  const open = () => openComposer({ onCreated, kind });
  const act = (ico, label, fn) => h('button.composer-act', { type: 'button', on: { click: e => { e.stopPropagation(); fn(); } } }, icon(ico, { size: 18 }), label);
  return h('div.card.composer.composer-v2', { on: { click: open } },
    avatar(store.me, 40), h('div.composer-fake', 'Condividi una novità, apri una discussione, metti un annuncio…'),
    act('image', 'Foto', () => openComposer({ onCreated, photos: true })),
    act('comment', 'Discussione', () => openComposer({ onCreated, kind: 'forum' })),
    act('heart', 'Ringrazia', () => openGrazieLoading(() => onCreated?.())));
}

// tipi di post (ALM2-123): la comunicazione aziendale la scrivono solo gli amministratori
export const POST_KINDS = [['post', 'Post'], ['forum', 'Discussione'], ['mercatino', 'Mercatino'], ['comunicazione', 'Comunicazione aziendale']];
const KIND_CARD = {
  post: ['Post', 'Una novità, una foto'],
  forum: ['Discussione', 'Nel Forum, con un titolo'],
  mercatino: ['Mercatino solidale', 'Vendo o regalo un oggetto'],
  comunicazione: ['Comunicazione', "Dall'azienda · amministratori"],
};
const KIND_HINT = {
  post: 'Cosa vuoi raccontare ai colleghi?',
  forum: 'Di cosa vuoi parlare? I colleghi rispondono nei commenti',
  mercatino: 'Cosa offri o cerchi? Prezzo, condizioni, come contattarti',
  comunicazione: "Il testo della comunicazione: la vedono tutti in «Dall'azienda»",
};
const TEXT_MAX = 5000;

// Nuovo post (canvas «Proposta · Nuovo post», approvato da Dante il 01/12/2026): chi pubblica in alto, il tipo come
// quattro schede, il testo in grande senza riquadro, foto in miniature grandi con «Trascina qui», barra degli strumenti
// (Foto, @ Menziona, # Argomento, Ringrazia, contatore) e a destra l'anteprima com'è nella Home.
export function openComposer({ onCreated, photos: pickNow = false, text: initial = '', kind: kind0 = 'post', cantiere: cantiere0 = null } = {}) {
  const photos = []; // { id?, url, uploading }
  // ALM2-207: con almeno una foto si sceglie il cantiere e chi l'ha fatta, come in «Racconta il cantiere» sul telefono
  const gara = { cantiere: cantiere0 || null, autori: new Set(), cantieri: null, tutti: false, fa: null, d: null };
  const garaBox = h('div.pc-gara', { hidden: true });
  // «Mercatino» porta al Mercatino solidale (Dante 20/12): lì si mette l'oggetto, non è un post
  let kind = POST_KINDS.some(([k]) => k === kind0) && kind0 !== 'mercatino' && (kind0 !== 'comunicazione' || store.me.is_admin) ? kind0 : 'post';
  const text = h('textarea.pc-text', { placeholder: KIND_HINT[kind], maxLength: TEXT_MAX, autofocus: true, rows: 5, 'aria-label': 'Testo del post' });
  const title = h('input.pc-title', { maxLength: 160, 'aria-label': 'Titolo' });
  const kinds = h('div.pc-kinds', { role: 'radiogroup', 'aria-label': 'Che cosa pubblichi' });
  const counter = h('span.pc-count');
  const strip = h('div.pc-photos');
  const preview = h('div.pc-card');
  const publish = h('button.btn.btn-primary', { type: 'button' }, 'Pubblica');

  const drawKinds = () => {
    fill(kinds, POST_KINDS.filter(([k]) => k !== 'comunicazione' || store.me.is_admin).map(([k]) => h('button.pc-kind', {
      type: 'button', role: 'radio', 'aria-checked': String(k === kind), class: `${k === kind ? 'on' : ''} k-${k}`,
      on: { click: () => { if (k === 'mercatino') { m.close(); location.hash = '#/solidale?nuovo=1'; return; } kind = k; drawKinds(); drawPreview(); drawGara(); (title.hidden ? text : title).focus(); } } },
    h('strong', KIND_CARD[k][0]), h('small', KIND_CARD[k][1]))));
    title.hidden = kind === 'post';
    title.placeholder = kind === 'forum' ? 'Titolo della discussione' : kind === 'mercatino' ? 'Cosa offri o cerchi (es. «Vendo bici da corsa»)' : 'Titolo (facoltativo)';
    text.placeholder = KIND_HINT[kind];
  };
  if (initial) text.value = initial; // app sul telefono: «Fai gli auguri», «Saluta»… partono con la @menzione

  async function drawGara() {
    const show = kind === 'post' && photos.length > 0;
    garaBox.hidden = !show;
    if (!show) return;
    if (!gara.fa) {
      fill(garaBox, h('span.spinner'));
      const [fa, cl] = await Promise.all([import('./foto-anno.js'), get('/api/cantieri', { quiet: true }).catch(() => ({ cantieri: [] }))]);
      gara.fa = fa;
      gara.cantieri = cl.cantieri || [];
      gara.d = await fa.fotoAnno();
      if (!gara.cantiere) gara.cantiere = gara.cantieri.find(c => c.mine)?.id || null;
    }
    const { cantieri, fa, d } = gara;
    const pickC = id => { gara.cantiere = id; drawGara(); drawPreview(); };
    const list = gara.tutti ? cantieri : cantieri.slice(0, 4);
    if (gara.cantiere && !list.some(c => c.id === gara.cantiere)) list.push(cantieri.find(c => c.id === gara.cantiere));
    const inGara = gara.cantiere && d?.fase !== 'chiuso';
    fill(garaBox,
      h('div.pc-gara-f', h('span.pc-gara-l', 'Quale cantiere'),
        cantieri.length ? h('div.op-chips',
          list.filter(Boolean).map(c => h('button.op-chip', { type: 'button', class: c.id === gara.cantiere ? 'on' : '', 'aria-pressed': String(c.id === gara.cantiere), on: { click: () => pickC(c.id) } }, lucide('hard-hat', { size: 16 }), c.name)),
          !gara.tutti && cantieri.length > 4 ? h('button.op-chip.add', { type: 'button', on: { click: () => { gara.tutti = true; drawGara(); } } }, `Altri ${cantieri.length - 4}`) : null,
          h('button.op-chip', { type: 'button', class: gara.cantiere ? '' : 'on', 'aria-pressed': String(!gara.cantiere), on: { click: () => pickC(null) } }, 'Nessuno'))
          : h('small.muted', 'Nessun cantiere aperto in Alma Space.')),
      h('div.pc-gara-f', h('span.pc-gara-l', 'Chi ha fatto la foto'), fa.autoriChips(store.me.id, gara.autori, () => { drawGara(); drawPreview(); })),
      inGara ? h('div.fa-gara', lucide('trophy', { size: 18 }), h('span', d?.fase === 'presto' ? `In gara per la Foto dell'anno dal 1° gennaio ${d.anno}` : "In gara per la Foto dell'anno"),
        h('button.fa-link', { type: 'button', on: { click: () => fa.openInfo(d) } }, 'Come funziona ›')) : null);
  }

  const drawPreview = () => {
    const first = photos[0];
    const body = text.value.replace(/\s+/g, ' ').trim();
    const lead = (kind !== 'post' && title.value.trim()) ? title.value.trim() : body;
    fill(preview,
      first ? h('span.pc-card-img', first.id ? h('img', { src: mediaUrl(first.id), alt: '' }) : h('span.pc-wait'), photos.length > 1 ? h('span.pc-card-n', `1 / ${photos.length}`) : null)
        : h('span.pc-card-cover', { class: `k-${kind}` }, h('span.pc-quote', { 'aria-hidden': 'true' }, '“'), h('span', lead ? (lead.length > 140 ? `${lead.slice(0, 140)}…` : lead) : 'Il tuo testo')),
      h('span.pc-card-b',
        h('span.pc-card-who', avatar(store.me, 22), h('strong', store.me.name), h('small', 'ora')),
        // ALM2-207: autori e cantiere su una riga loro
        first && (gara.autori.size || gara.cantiere) ? h('small.pc-card-where', [gara.autori.size && gara.fa ? `con ${gara.fa.nomeAutori([...gara.autori])}` : null, gara.cantiere ? gara.cantieri?.find(c => c.id === gara.cantiere)?.name : null].filter(Boolean).join(' · ')) : null,
        first && lead ? h('span.pc-card-t', lead.length > 90 ? `${lead.slice(0, 90)}…` : lead) : null));
    counter.textContent = `${text.value.length} / ${TEXT_MAX}`;
  };

  const drawStrip = () => {
    fill(strip, ...photos.map((p, i) => h('div.pc-thumb', { class: p.uploading ? 'uploading' : '' },
      p.id ? h('img', { src: mediaUrl(p.id), alt: '' }) : h('span.pc-wait'),
      p.uploading ? h('span.spinner') : null,
      h('button.pc-thumb-x', { type: 'button', 'aria-label': 'Togli la foto', on: { click: () => { photos.splice(i, 1); drawStrip(); } } }, icon('close', { size: 14 })))),
    photos.length < MAX_PHOTOS ? h('button.pc-drop', { type: 'button', on: { click: addPhotos } },
      h('strong', photos.length ? 'Aggiungi altre foto' : 'Trascina qui le foto'), h('small', `oppure clicca · fino a ${MAX_PHOTOS}`)) : null);
    publish.disabled = photos.some(p => p.uploading);
    drawPreview();
    drawGara();
  };

  async function addFiles(files) {
    for (const file of files.slice(0, MAX_PHOTOS - photos.length)) {
      const p = { url: URL.createObjectURL(file), uploading: true };
      photos.push(p);
      drawStrip();
      uploadImage(file).then(m => { p.id = m.id; p.uploading = false; drawStrip(); })
        .catch(err => { photos.splice(photos.indexOf(p), 1); drawStrip(); if (!err.status) toast(err.message, 'err'); });
    }
  }
  async function addPhotos() { addFiles(await pickImages({ multiple: true })); }
  // @ e #: si inseriscono dove c'è il cursore, poi parte il suggerimento dei colleghi
  const insert = ch => {
    const at = text.selectionStart ?? text.value.length;
    const before = text.value.slice(0, at), after = text.value.slice(text.selectionEnd ?? at);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    text.value = `${before}${pad}${ch}${after}`;
    const pos = before.length + pad.length + 1;
    text.focus();
    text.setSelectionRange(pos, pos);
    text.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const tool = (ico, label, fn, cls = '') => h('button.pc-tool', { type: 'button', class: cls, on: { click: fn } }, ico ? icon(ico, { size: 16 }) : null, label);

  text.addEventListener('input', drawPreview);
  title.addEventListener('input', drawPreview);

  const body = h('div.pc',
    h('div.pc-who', avatar(store.me, 44), h('span', h('strong', store.me.name), h('small', 'Pubblica in Alma Agorà · lo vedono tutti'))),
    kinds,
    h('div.pc-grid',
      h('div.pc-main', title, withMentions(text), strip, garaBox,
        h('div.pc-tools',
          tool('image', 'Foto', addPhotos),
          tool(null, '@ Menziona', () => insert('@')),
          tool(null, '# Argomento', () => insert('#')),
          tool('heart', 'Ringrazia un collega', () => { m.close(); openGrazieLoading(() => onCreated?.()); }, 'gr'),
          counter)),
      h('aside.pc-side',
        h('span.pc-label', 'COSÌ COMPARE NELLA HOME'), preview,
        h('p.pc-note', 'Chi menzioni con @ riceve un avviso. Con # il post finisce nell\'argomento.'))));
  body.addEventListener('dragover', e => { e.preventDefault(); body.classList.add('drag'); });
  body.addEventListener('dragleave', e => { if (!body.contains(e.relatedTarget)) body.classList.remove('drag'); });
  body.addEventListener('drop', e => {
    e.preventDefault();
    body.classList.remove('drag');
    addFiles([...e.dataTransfer.files].filter(f => f.type.startsWith('image/')));
  });
  drawKinds();
  drawStrip();

  const m = modal({ title: 'Nuovo post', wide: true, body,
    left: [h('span.pc-foot', 'Puoi trascinare le foto anche sulla finestra')],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), publish] });
  m.box.classList.add('composer-modal', 'pc-modal');
  if (pickNow) addPhotos(); // da «Foto»: si sceglie subito la foto
  publish.addEventListener('click', async () => {
    if (kind === 'forum' && !title.value.trim()) return toast('Dai un titolo alla discussione', 'err');
    if (!text.value.trim() && !photos.length && !title.value.trim()) return toast('Scrivi qualcosa o aggiungi una foto', 'err');
    publish.disabled = true;
    try {
      const conGara = kind === 'post' && photos.length > 0; // ALM2-207
      const p = await post('/api/posts', { body: text.value, media_ids: photos.map(x => x.id), kind, title: kind === 'post' ? '' : title.value.trim(),
        cantiere_id: conGara ? gara.cantiere : null, autori: conGara ? [...gara.autori] : [] });
      if (conGara && gara.cantiere) gara.fa?.fotoAnno(true);
      m.close();
      toast('Post pubblicato');
      onCreated?.(p);
    } catch { publish.disabled = false; }
  });
}

// ── carosello di foto ───────────────────────────────────────────────────────
function carousel(media, { onDoubleTap } = {}) {
  const first = media[0];
  // proporzioni come Instagram: tra 4:5 (verticale) e 1.91:1 (orizzontale)
  const ratio = first.w && first.h ? Math.min(1.91, Math.max(0.8, first.w / first.h)) : 1;
  const track = h('div.car-track', media.map(m => h('div.car-slide', h('img', { src: mediaUrl(m.id), alt: '', loading: 'lazy', draggable: false }))));
  const dots = media.length > 1 ? h('div.car-dots', media.map((_, i) => h('i', { class: i === 0 ? 'on' : '' }))) : null;
  const go = d => track.scrollBy({ left: d * track.clientWidth, behavior: 'smooth' });
  const prev = media.length > 1 ? h('button.car-btn.prev', { type: 'button', 'aria-label': 'Foto precedente', hidden: true, on: { click: () => go(-1) } }, icon('left', { size: 18 })) : null;
  const nextBtn = media.length > 1 ? h('button.car-btn.next', { type: 'button', 'aria-label': 'Foto successiva', on: { click: () => go(1) } }, icon('right', { size: 18 })) : null;
  const heart = h('div.heart-burst', icon('heart', { size: 96, filled: true }));
  const el = h('div.carousel', { style: { aspectRatio: String(ratio) } }, track, prev, nextBtn, dots, heart,
    media.length > 1 ? h('span.car-count', `1/${media.length}`) : null);
  track.addEventListener('scroll', () => {
    const i = Math.round(track.scrollLeft / track.clientWidth);
    dots?.querySelectorAll('i').forEach((d, j) => d.classList.toggle('on', i === j));
    if (prev) prev.hidden = i === 0;
    if (nextBtn) nextBtn.hidden = i === media.length - 1;
    const count = el.querySelector('.car-count');
    if (count) count.textContent = `${i + 1}/${media.length}`;
  }, { passive: true });
  track.addEventListener('dblclick', () => {
    heart.classList.remove('go');
    void heart.offsetWidth;
    heart.classList.add('go');
    onDoubleTap?.();
  });
  return el;
}

// ── scheda di un post ───────────────────────────────────────────────────────
function likesLine(p, onOpen) {
  if (!p.like_count) return h('div.post-likes.muted', 'Nessun mi piace');
  const other = userById(p.last_liker_id);
  const btn = (label) => h('button.link-btn', { type: 'button', on: { click: onOpen } }, label);
  if (p.liked && p.like_count === 1) return h('div.post-likes', 'Piace a ', btn('te'));
  if (other) {
    const rest = p.like_count - 1;
    return h('div.post-likes', 'Piace a ', h('a.user-link.strong', { href: `#/u/${other.id}` }, other.name),
      rest ? [' e ', btn(`${rest === 1 && p.liked ? 'a te' : `altri ${rest}`}`)] : null);
  }
  return h('div.post-likes', btn(`${p.like_count} mi piace`));
}

export function postCard(p, opts = {}) {
  const author = userById(p.author_id);
  const el = h('article.card.post');
  el._post = p;

  const replace = np => { const n = postCard(np, opts); el.replaceWith(n); return n; };
  const refresh = async () => replace(await get(`/api/posts/${p.id}`));

  async function toggleLike(force) {
    const want = force ?? !p.liked;
    if (want === p.liked) return;
    const np = { ...p, liked: want, like_count: p.like_count + (want ? 1 : -1) };
    replace(np);
    const r = await (want ? post(`/api/posts/${p.id}/like`) : del(`/api/posts/${p.id}/like`)).catch(() => null);
    if (!r) replace(p);
  }

  const more = h('button.btn-icon', { type: 'button', title: 'Altre azioni', on: { click: () => popMenu(more, [
    { label: 'Vai al post', onClick: () => openPost(p.id, { onChange: refresh }) },
    { label: 'Copia link', onClick: () => copyPostLink(p) },
    store.me.is_admin ? { label: p.pinned_at ? 'Togli dall\'evidenza' : 'Metti in evidenza', onClick: async () => {
      replace(await (p.pinned_at ? del(`/api/posts/${p.id}/pin`) : post(`/api/posts/${p.id}/pin`)));
      toast(p.pinned_at ? 'Tolto dall\'evidenza' : 'In evidenza in cima alla bacheca per tutti');
    } } : null,
    (p.author_id === store.me.id || store.me.is_admin) ? { label: 'Elimina', danger: true, onClick: async () => {
      if (!await confirmDialog('Eliminare questo post? Spariscono anche commenti e mi piace.', { ok: 'Elimina', danger: true })) return;
      await del(`/api/posts/${p.id}`);
      opts.onRemove ? opts.onRemove(el) : el.remove();
      toast('Post eliminato');
    } } : null,
  ]) } }, icon('more', { size: 20 }));

  // post del giorno di un cantiere (storie dai cantieri): a nome del cantiere, con il link al diario
  const head = p.kind === 'cantiere' ? h('header.post-head.post-site',
    h('a.post-site-ico', { href: `#/cantieri/${p.cantiere_id}`, 'aria-label': `Diario del cantiere ${p.cantiere_name || ''}` }, icon('hard-hat', { size: 20 })),
    h('div.grow', h('a.post-site-name', { href: `#/cantieri/${p.cantiere_id}` }, h('strong', p.cantiere_name || 'Cantiere')),
      h('div.post-meta', [`${p.media.length} ${p.media.length === 1 ? 'foto' : 'foto'} ${p.cantiere_day === new Date().toLocaleDateString('sv-SE') ? 'oggi' : ''}`.trim(),
        p.cantiere_people ? `${p.cantiere_people} ${p.cantiere_people === 1 ? 'persona' : 'persone'}` : null, timeAgo(p.created_at)].filter(Boolean).join(' · '))),
    h('a.post-site-diario', { href: `#/cantieri/${p.cantiere_id}` }, 'Diario ›'),
    more) : h('header.post-head',
    h('a', { href: `#/u/${p.author_id}` }, ringAvatar(author, 36, { onStory: opts.onStory })),
    p.kind === 'grazie'
      ? h('div.grow', h('div', userLink(author), h('span.post-arrow', ' → '), userById(p.thanked_id) ? userLink(userById(p.thanked_id)) : h('strong', 'un collega')),
        h('div.post-meta', ['Grazie a…', p.pillar || null, timeAgo(p.created_at)].filter(Boolean).join(' · ')))
      : h('div.grow', h('div', userLink(author)), h('div.post-meta', [author?.job_title, timeAgo(p.created_at)].filter(Boolean).join(' · '))),
    p.pinned_at ? h('span.pinned', icon('pin', { size: 14 }), 'In evidenza') : null,
    p.medaglia ? h('a.post-medal', { href: '#/foto-anno', title: `Medaglia del cantiere ${p.medaglia}: la foto con più cuori` }, lucide('badge-check', { size: 14 }), 'Medaglia') : null, // ALM2-202
    more);

  // comunicazione, discussione del forum, annuncio del mercatino (ALM2-123): etichetta e titolo sopra il testo
  const KIND_TAG = { comunicazione: ['Comunicazione aziendale', 'k-com'], forum: ['Forum', 'k-forum'], mercatino: ['Mercatino', 'k-mkt'] };
  const tagged = KIND_TAG[p.kind];
  if (tagged) el.classList.add('post-kind', tagged[1]);
  const kindHead = tagged ? h('div.post-kindhead', h('span.post-kindtag', tagged[0]),
    p.title ? h('button.post-title', { type: 'button', on: { click: () => openPost(p.id, { onChange: refresh }) } }, p.title) : null) : null;
  const hasMedia = p.media.length > 0;
  const caption = p.body ? captionBlock(author, p.body, { withName: hasMedia && p.kind !== 'cantiere' }) : null; // nel post del cantiere ogni riga ha già il suo nome

  const actions = h('div.post-actions',
    h('button.btn-icon.like', { type: 'button', class: p.liked ? 'on' : '', title: p.liked ? 'Non mi piace più' : 'Mi piace', on: { click: () => toggleLike() } },
      icon('heart', { size: 24, filled: p.liked })),
    h('button.btn-icon', { type: 'button', title: 'Commenta', on: { click: () => openPost(p.id, { onChange: refresh, focus: true }) } }, icon('comment', { size: 24 })),
    h('button.btn-icon', { type: 'button', title: 'Copia il link del post', on: { click: () => copyPostLink(p) } }, icon('send', { size: 23 })));

  const commentInput = h('input.input.comment-input', { placeholder: 'Aggiungi un commento…', maxLength: 2200 });
  const sendBtn = h('button.link-btn.strong', { type: 'submit', hidden: true }, 'Pubblica');
  commentInput.addEventListener('input', () => { sendBtn.hidden = !commentInput.value.trim(); });
  const form = h('form.post-comment', {
    on: { submit: async e => {
      e.preventDefault();
      const body = commentInput.value.trim();
      if (!body) return;
      sendBtn.disabled = true;
      try { await post(`/api/posts/${p.id}/comments`, { body }); await refresh(); } finally { sendBtn.disabled = false; }
    } },
  }, withMentions(commentInput), sendBtn);

  fill(el,
    head,
    kindHead,
    hasMedia ? (p.in_gara || p.foto_anno // ALM2-208: bollino «Foto dell'anno» sulla foto in gara (tavola 20); a cuori chiusi solo la vincitrice (tavola 11)
      ? h('div.post-gara-wrap', carousel(p.media, { onDoubleTap: () => toggleLike(true) }),
        p.foto_anno
          ? h('a.post-gara.win', { href: '#/foto-anno', title: `La foto dell'anno ${p.foto_anno}` }, lucide('trophy', { size: 16 }), `Foto dell'anno ${p.foto_anno}`)
          : h('a.post-gara', { href: '#/foto-anno', title: "In gara per la Foto dell'anno" }, lucide('trophy', { size: 16 }), "Foto dell'anno"))
      : carousel(p.media, { onDoubleTap: () => toggleLike(true) })) : null,
    !hasMedia && caption ? h('div.post-text', caption) : null,
    actions,
    likesLine(p, () => showLikers(p.id)),
    hasMedia ? caption : null,
    // il diario del cantiere (#/cantieri/:id) c'è solo sul telefono
    p.in_gara ? h(isMobile() ? 'a.post-gara-site' : 'span.post-gara-site', isMobile() ? { href: `#/cantieri/${p.cantiere_id}` } : {}, lucide('map-pin', { size: 14 }), `${p.cantiere_name || 'Cantiere'} · in gara`) : null,
    p.comment_count > p.recent_comments.length
      ? h('button.link-btn.muted.more-comments', { type: 'button', on: { click: () => openPost(p.id, { onChange: refresh }) } }, p.kind === 'forum' ? `Leggi tutte le ${p.comment_count} risposte` : `Mostra tutti i ${p.comment_count} commenti`)
      : null,
    p.recent_comments.length ? h('div.post-recent', p.recent_comments.map(c => h('div.recent-comment', userLink(userById(c.user_id)), ' ', richText(c.body)))) : null,
    form);
  return el;
}

function captionBlock(author, body, { withName }) {
  const long = body.length > CAPTION_CUT;
  const box = h('div.post-caption');
  const draw = full => {
    fill(box, withName ? [userLink(author), ' '] : null,
      richText(full || !long ? body : `${body.slice(0, CAPTION_CUT).trimEnd()}… `),
      long && !full ? h('button.link-btn.muted', { type: 'button', on: { click: () => draw(true) } }, 'altro') : null);
  };
  draw(false);
  return box;
}

async function showLikers(postId) {
  const ids = await get(`/api/posts/${postId}/likes`);
  const m = modal({
    title: 'Mi piace',
    body: h('div.people-list', ids.map(id => {
      const u = userById(id);
      return h('a.people-row', { href: `#/u/${id}`, on: { click: () => closeAllModals(m) } },
        avatar(u, 40), h('div.grow', h('strong', u?.name || ''), h('small', u?.job_title || `@${u?.handle || ''}`)));
    })),
  });
}

// Andando a un profilo da una finestra si chiudono anche quelle sotto (es. post aperto → mi piace).
export function closeAllModals(m) {
  m?.close();
  for (const x of [...document.querySelectorAll('#overlay-root .backdrop')].reverse()) x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

// ── post aperto: foto a sinistra, commenti a destra ─────────────────────────
export async function openPost(id, { onChange, focus = false } = {}) {
  let p;
  try { p = await get(`/api/posts/${id}`); } catch { return; }
  let changed = false, replyTo = null;
  const author = userById(p.author_id);

  const thread = h('div.pm-thread');
  const input = h('input.input', { placeholder: 'Aggiungi un commento…', maxLength: 2200 });
  const replyBar = h('div.reply-bar', { hidden: true });
  const likeBtn = h('button.btn-icon.like', { type: 'button' });
  const likesBox = h('div');

  const drawLikes = () => {
    fill(likeBtn, icon('heart', { size: 24, filled: p.liked }));
    likeBtn.classList.toggle('on', p.liked);
    fill(likesBox, likesLine(p, () => showLikers(p.id)));
  };
  likeBtn.addEventListener('click', async () => {
    p.liked = !p.liked; p.like_count += p.liked ? 1 : -1; changed = true; drawLikes();
    await (p.liked ? post(`/api/posts/${p.id}/like`) : del(`/api/posts/${p.id}/like`));
  });

  const setReply = c => {
    replyTo = c;
    const u = userById(c?.user_id);
    replyBar.hidden = !c;
    fill(replyBar, c ? [`Rispondi a ${u?.name || ''}`, h('button.link-btn', { type: 'button', on: { click: () => setReply(null) } }, icon('close', { size: 14 }))] : '');
    if (c) {
      if (u && u.id !== store.me.id && !input.value.includes(`@${u.handle}`)) input.value = `@${u.handle} ${input.value}`;
      input.focus();
    }
  };

  function commentRow(c) {
    const u = userById(c.user_id);
    const canDelete = c.user_id === store.me.id || p.author_id === store.me.id || store.me.is_admin;
    const like = h('button.btn-icon.like.small', { type: 'button', class: c.liked ? 'on' : '', title: 'Mi piace',
      on: { click: async () => {
        c.liked = !c.liked; c.like_count += c.liked ? 1 : -1;
        await (c.liked ? post(`/api/comments/${c.id}/like`) : del(`/api/comments/${c.id}/like`));
        drawThread();
      } } }, icon('heart', { size: 14, filled: c.liked }));
    return h('div.pm-comment', { class: c.parent_id ? 'reply' : '' },
      h('a', { href: `#/u/${c.user_id}` }, avatar(u, c.parent_id ? 26 : 32)),
      h('div.grow',
        h('div', userLink(u), ' ', richText(c.body)),
        h('div.pm-meta', timeAgo(c.created_at),
          c.like_count ? h('span', `${c.like_count} mi piace`) : null,
          h('button.link-btn', { type: 'button', on: { click: () => setReply(c) } }, 'Rispondi'),
          canDelete ? h('button.link-btn', { type: 'button', on: { click: async () => {
            if (!await confirmDialog('Eliminare il commento?', { ok: 'Elimina', danger: true })) return;
            await del(`/api/comments/${c.id}`);
            p.comments = p.comments.filter(x => x.id !== c.id && x.parent_id !== c.id);
            changed = true;
            drawThread();
          } } }, 'Elimina') : null)),
      like);
  }

  function drawThread() {
    clear(thread);
    if (p.body && p.media.length) {
      thread.append(h('div.pm-comment', h('a', { href: `#/u/${p.author_id}` }, avatar(author, 32)),
        h('div.grow', h('div', userLink(author), ' ', richText(p.body)), h('div.pm-meta', timeAgo(p.created_at)))));
    }
    const roots = p.comments.filter(c => !c.parent_id);
    for (const c of roots) {
      thread.append(commentRow(c));
      for (const r of p.comments.filter(x => x.parent_id === c.id)) thread.append(commentRow(r));
    }
    if (!roots.length) thread.append(h('div.pm-empty', h('strong', 'Ancora nessun commento.'), h('span.muted', 'Inizia la conversazione.')));
  }

  const send = h('button.link-btn.strong', { type: 'submit' }, 'Pubblica');
  const form = h('form.pm-form', {
    on: { submit: async e => {
      e.preventDefault();
      const body = input.value.trim();
      if (!body) return;
      send.disabled = true;
      try {
        const c = await post(`/api/posts/${p.id}/comments`, { body, parent_id: replyTo?.id || null });
        p.comments.push(c);
        input.value = '';
        setReply(null);
        changed = true;
        drawThread();
        thread.lastElementChild?.scrollIntoView({ block: 'nearest' });
      } finally { send.disabled = false; }
    } },
  }, withMentions(input), send);

  const side = h('div.pm-side',
    h('header.post-head', ringAvatar(author, 32), h('div.grow', userLink(author), h('div.post-meta', author?.job_title || '')),
      p.pinned_at ? h('span.pinned', icon('pin', { size: 14 }), 'In evidenza') : null),
    !p.media.length && p.body ? h('div.post-text.pm-text', richText(p.body)) : null,
    thread,
    h('div.pm-bottom',
      h('div.post-actions', likeBtn,
        h('button.btn-icon', { type: 'button', title: 'Commenta', on: { click: () => input.focus() } }, icon('comment', { size: 24 })),
        h('button.btn-icon', { type: 'button', title: 'Copia il link del post', on: { click: () => copyPostLink(p) } }, icon('send', { size: 23 }))),
      likesBox,
      h('div.post-meta.pm-date', fmtDate(p.created_at.slice(0, 10), { year: true })),
      replyBar, form));

  drawLikes();
  drawThread();
  const m = modal({
    title: h('span'),
    body: h('div.pm', { class: p.media.length ? '' : 'text-only' }, p.media.length ? h('div.pm-media', carousel(p.media)) : null, side),
    onClose: () => { if (changed) onChange?.(); },
  });
  m.box.classList.add('post-modal');
  if (focus) input.focus();
}

// ── link al post, da incollare in Teams o in una email ──────────────────────
export function copyPostLink(p) {
  const url = `${location.origin}/app#/p/${p.id}`;
  navigator.clipboard.writeText(url).then(() => toast('Link copiato: incollalo in Teams o in una email'), () => toast(url));
}


// ── colonna a lato ──────────────────────────────────────────────────────────
// Telefono: i ticket più urgenti in cima alla bacheca (sul computer stanno nella colonna a destra).
function todayCard() {
  const box = h('div', loading());
  const card = h('section.m-today', h('div.m-today-head', h('h2', 'Da fare per te'), h('a', { href: '#/mine' }, 'Tutti')), box);
  const draw = async () => {
    const list = await get('/api/tickets?assignee=me&status=open', { quiet: true }).catch(() => null);
    if (!list) return card.remove();
    list.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.id - b.id);
    fill(box, list.length
      ? list.slice(0, 3).map(t => ticketCard(t, { onChange: draw, trash: false })) // riepilogo: niente cestino
      : h('p.muted', { style: { margin: '0 4px 10px' } }, 'Niente in sospeso. Bel lavoro.'));
  };
  draw();
  return card;
}

// A lato (ALM2-123): eventi aziendali, ultimi annunci del mercatino e argomenti più usati.
// Le comunicazioni in evidenza stanno in cima al flusso, non qui.
function sideColumn() {
  const events = h('div.side-list', loading());
  const market = h('div.side-list', loading());
  const tags = h('div.side-tags');
  const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
  get('/api/eventi', { quiet: true }).then(d => {
    const list = (d?.upcoming || []).slice(0, 3);
    fill(events, list.length ? list.map(e => h('a.side-event', { href: `#/eventi/${e.id}` },
      h('span.side-day', h('strong', String(Number(e.starts_on.slice(8, 10)))), h('small', MESI[Number(e.starts_on.slice(5, 7)) - 1])),
      h('span', h('strong', e.title), h('small', [e.starts_time, e.place].filter(Boolean).join(' · ')))))
      : h('div.muted.small', 'Nessun evento in programma.'));
  }).catch(() => fill(events, h('div.muted.small', 'Nessun evento in programma.')));
  // ALM2-127: il Mercatino della bacheca è il Mercatino solidale (ex Cantiere solidale, unito il 20/12)
  get('/api/solidale', { quiet: true }).then(d => {
    const list = (d?.items || []).filter(x => x.status === 'disponibile').slice(0, 4);
    fill(market, list.length ? list.map(x => h('a.side-news', { href: '#/solidale' },
      h('span', h('strong', x.title), h('small.muted', ` · ${x.price ? `${Number(x.price).toLocaleString('it-IT')} €` : 'gratis'}`))))
      : h('div.muted.small', 'Nessun oggetto per ora.'));
  }).catch(() => fill(market, h('div.muted.small', 'Nessun oggetto per ora.')));
  get('/api/feed/side', { quiet: true }).then(d => {
    fill(tags, d.tags.length ? d.tags.map(t => h('a.side-tag', { href: `#/?tag=${encodeURIComponent(t.tag)}` }, `#${t.tag}`))
      : h('div.muted.small', 'Usa # nei post per creare un argomento.'));
  }).catch(() => fill(tags));

  return h('aside.home-side',
    h('section.side-box', h('div.side-head', h('h2', 'Eventi e iniziative'), h('a.small', { href: '#/eventi' }, 'Tutti')), events),
    h('section.side-box', h('div.side-head', h('h2', 'Mercatino solidale'), h('a.small', { href: '#/solidale' }, 'Apri')), market),
    h('section.side-box', h('h2', 'Argomenti'), tags));
}
