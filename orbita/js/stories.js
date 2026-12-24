// Storie: barra in cima alla Home, visore a schermo intero (5 secondi a foto) e nuova storia.
import { h, clear, fill, avatar, modal, toast, timeAgo, confirmDialog } from './ui.js';
import { get, post, del } from './api.js';
import { store, userById, firstName } from './store.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';
import { icon } from './social.js';
import { siteCircles } from './foto-cantieri.js'; // ALM2-229

const DURATION = 5000;

export async function loadStories() {
  const [stories, siti] = await Promise.all([get('/api/stories'), get('/api/foto-cantieri', { quiet: true }).catch(() => null)]);
  store.stories = stories;
  store.fotoCantieri = siti?.cantieri || [];
  store.storyRings = new Map(store.stories.map(g => [g.user_id, !g.all_seen]));
  return store.stories;
}

export function storiesBar({ onChange } = {}) {
  const bar = h('div.stories');

  function draw() {
    clear(bar);
    store.stories ||= [];
    const mine = store.stories.find(g => g.user_id === store.me.id);
    bar.append(h('button.story-item', { type: 'button', on: { click: () => (mine ? openStories(store.me.id, { onChange: refresh }) : addStory(refresh)) } },
      h('span.ring', { class: mine ? 'ring-seen' : '' }, avatar(store.me, 62),
        h('span.story-add', { title: 'Nuova storia', on: { click: e => { e.stopPropagation(); addStory(refresh); } } }, icon('plus', { size: 14 }))),
      h('span.story-name', 'La tua storia')));
    bar.append(...siteCircles(store.fotoCantieri || [], draw)); // un tondino per ogni cantiere con le foto, subito dopo la mia storia
    for (const g of store.stories.filter(x => x.user_id !== store.me.id)) {
      const u = userById(g.user_id);
      if (!u) continue;
      bar.append(h('button.story-item', { type: 'button', on: { click: () => openStories(g.user_id, { onChange: refresh }) } },
        h('span.ring', { class: g.all_seen ? 'ring-seen' : 'ring-new' }, avatar(u, 62)),
        h('span.story-name', firstName(u))));
    }
  }

  async function refresh() {
    await loadStories();
    draw();
    onChange?.();
  }

  draw();
  return { el: bar, refresh };
}

// Apre le storie di una persona e prosegue con quelle delle persone successive.
export function openStories(userId, { onChange } = {}) {
  const groups = store.stories;
  let gi = groups.findIndex(g => g.user_id === userId);
  if (gi < 0) return;
  // si parte dalla prima storia non vista
  let si = Math.max(0, groups[gi].items.findIndex(s => !s.seen && groups[gi].user_id !== store.me.id));
  let timer = null, started = 0, elapsed = 0, paused = false, changed = false;

  const frame = h('div.story-frame');
  const root = h('div.story-viewer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Storie' }, frame);
  document.body.append(root);
  document.body.classList.add('no-scroll');

  function close() {
    clearTimeout(timer);
    root.remove();
    document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
    if (changed) onChange?.();
  }

  function next() {
    if (si < groups[gi].items.length - 1) si++;
    else if (gi < groups.length - 1) { gi++; si = 0; }
    else return close();
    show();
  }
  function prev() {
    if (si > 0) si--;
    else if (gi > 0) { gi--; si = groups[gi].items.length - 1; }
    show();
  }

  function schedule(ms) {
    clearTimeout(timer);
    started = Date.now();
    timer = setTimeout(next, ms);
  }
  function pause() {
    if (paused) return;
    paused = true;
    elapsed += Date.now() - started;
    clearTimeout(timer);
    frame.classList.add('paused');
  }
  function resume() {
    if (!paused) return;
    paused = false;
    frame.classList.remove('paused');
    schedule(DURATION - elapsed);
  }

  function show() {
    const g = groups[gi], s = g.items[si], u = userById(g.user_id);
    const own = g.user_id === store.me.id;
    elapsed = 0; paused = false;
    if (!own && !s.seen) {
      s.seen = true;
      changed = true;
      post(`/api/stories/${s.id}/view`, {}, { quiet: true }).catch(() => {});
    }

    const bars = h('div.story-bars', g.items.map((_, i) => h('span', h('i', {
      class: i < si ? 'done' : i === si ? 'run' : '',
      style: i === si ? { animationDuration: `${DURATION}ms` } : null,
    }))));
    const actions = [];
    if (own) {
      const extra = [s.like_count ? `${s.like_count} mi piace` : null, s.reply_count ? `${s.reply_count} ${s.reply_count === 1 ? 'risposta' : 'risposte'}` : null].filter(Boolean).join(' · ');
      actions.push(h('button.story-seen', { type: 'button', on: { click: async () => { pause(); await showViewers(s); resume(); } } },
        `Visto da ${s.view_count || 0}${extra ? ` · ${extra}` : ''}`));
    } else {
      // rispondi e «mi piace» (01/12/2026): la risposta arriva solo a chi ha pubblicato la storia
      const heart = h('button.story-like', { type: 'button', class: s.liked ? 'on' : '', 'aria-pressed': String(Boolean(s.liked)), 'aria-label': s.liked ? 'Togli il mi piace' : 'Mi piace',
        on: { click: async () => {
          s.liked = !s.liked;
          heart.classList.toggle('on', s.liked);
          heart.setAttribute('aria-pressed', String(s.liked));
          heart.setAttribute('aria-label', s.liked ? 'Togli il mi piace' : 'Mi piace');
          await (s.liked ? post(`/api/stories/${s.id}/like`, {}) : del(`/api/stories/${s.id}/like`)).catch(() => {});
        } } }, icon('heart', { size: 26 }));
      const reply = h('input.story-reply', { placeholder: `Rispondi a ${(u?.name || '').split(' ')[0] || 'questa storia'}…`, maxLength: 1000, 'aria-label': 'Rispondi alla storia',
        on: {
          focus: () => pause(),
          blur: () => { if (!reply.value.trim()) resume(); },
          keydown: async e => {
            if (e.key !== 'Enter' || !reply.value.trim()) return;
            e.preventDefault();
            const text = reply.value.trim();
            reply.value = '';
            reply.disabled = true;
            try { await post(`/api/stories/${s.id}/replies`, { body: text }); toast('Risposta inviata'); } finally { reply.disabled = false; reply.blur(); resume(); }
          },
        } });
      actions.push(h('div.story-answer', reply, heart));
    }
    fill(frame, 
      bars,
      h('div.story-head',
        avatar(u, 32), h('a.user-link', { href: `#/u/${u?.id}`, on: { click: close } }, u?.name || ''), h('span.story-time', timeAgo(s.created_at)),
        h('span.grow'),
        own ? h('button.btn-icon.light', {
          type: 'button', title: 'Elimina storia',
          on: { click: async () => { pause(); if (await confirmDialog('Eliminare questa storia?', { ok: 'Elimina', danger: true })) { await del(`/api/stories/${s.id}`); changed = true; g.items.splice(si, 1); if (!g.items.length) { groups.splice(gi, 1); return close(); } si = Math.min(si, g.items.length - 1); show(); } else resume(); } },
        }, icon('more', { size: 22 })) : null,
        h('button.btn-icon.light', { type: 'button', title: 'Chiudi', on: { click: close } }, icon('close', { size: 24 }))),
      h('img.story-img', { src: mediaUrl(s.media_id), alt: s.caption || 'Storia' }),
      s.caption ? h('div.story-caption', s.caption) : null,
      h('button.story-tap.left', { type: 'button', 'aria-label': 'Storia precedente', on: { click: prev } }),
      h('button.story-tap.right', { type: 'button', 'aria-label': 'Storia successiva', on: { click: next } }),
      actions.length ? h('div.story-foot', actions) : null);
    schedule(DURATION);
  }

  // tieni premuto per fermare
  frame.addEventListener('pointerdown', e => { if (e.target.closest('.story-tap')) pause(); });
  frame.addEventListener('pointerup', e => { if (e.target.closest('.story-tap') && document.activeElement?.tagName !== 'INPUT') resume(); });
  root.addEventListener('mousedown', e => { if (e.target === root) close(); });

  const onKey = e => {
    if (e.target?.closest?.('.story-reply') && e.key !== 'Escape') return; // si sta scrivendo una risposta
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft') prev();
  };
  document.addEventListener('keydown', onKey);
  show();
}

async function showViewers(s) {
  const { viewers: list, replies } = await get(`/api/stories/${s.id}/viewers?risposte=1`);
  await new Promise(resolve => modal({
    title: `Visto da ${list.length}`,
    body: [
      // risposte alla storia (le vede solo chi l'ha pubblicata)
      replies.length ? [h('h3.story-sub', replies.length === 1 ? '1 risposta' : `${replies.length} risposte`), h('div.people-list', replies.map(r => {
        const u = userById(r.user_id);
        return h('div.people-row', avatar(u, 36), h('div.grow', h('strong', u?.name || ''), h('p.story-reply-text', r.body), h('small', timeAgo(r.created_at))));
      }))] : null,
      list.length ? h('div.people-list', list.map(v => {
        const u = userById(v.user_id);
        return h('div.people-row', avatar(u, 36), h('div.grow', h('strong', u?.name || ''), h('small', timeAgo(v.viewed_at))),
          v.liked ? h('span.story-liked', { title: 'Mi piace' }, icon('heart', { size: 18 })) : null);
      })) : h('p.muted', 'Ancora nessuno.'),
    ],
    onClose: resolve,
  }));
}

export async function addStory(onDone) {
  const [file] = await pickImages();
  if (!file) return;
  const preview = h('img.story-preview', { src: URL.createObjectURL(file), alt: '' });
  const caption = h('input.input', { placeholder: 'Scrivi una didascalia… (facoltativa)', maxLength: 300 });
  const share = h('button.btn.btn-primary', { type: 'button' }, 'Condividi la storia');
  const m = modal({
    title: 'Nuova storia',
    body: [preview, caption, h('p.small.muted', 'Resta visibile a tutti per 24 ore.')],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), share],
  });
  share.addEventListener('click', async () => {
    share.disabled = true;
    try {
      const media = await uploadImage(file, { max: 1440 });
      await post('/api/stories', { media_id: media.id, caption: caption.value.trim() });
      m.close();
      toast('Storia pubblicata');
      onDone?.();
    } catch (err) {
      if (err.message && !err.status) toast(err.message, 'err');
      share.disabled = false;
    }
  });
}
