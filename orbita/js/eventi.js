// Alma Agorà · Eventi interni (ALM2-102, proposta di Vittoria Marinelli; tavole F3/F4 approvate da Dante il 30/11/2026).
// Sul computer l'elenco a sinistra (prossimi, passati) e l'evento a destra; sul telefono una colonna: l'elenco, poi
// l'evento con «‹ Eventi». «Vengo / Non vengo / +1 ospite» a un tocco, chi viene (l'elenco completo a chi organizza,
// con Esporta), i promemoria automatici, le foto che ognuno carica dal giorno dell'evento.
import { h, fill, avatar, loading, modal, toast, confirmDialog, isMobile } from './ui.js';
import { get, post, patch, put, del } from './api.js';
import { userById } from './store.js';
import { icon } from './icons.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';

const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const ic = (n, s = 16) => icon(n, { size: s });
const nameOf = id => userById(id)?.name || 'Ex collega';
const dm = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const longDay = d => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const hours = e => (e.starts_time ? (e.ends_time ? `${e.starts_time}–${e.ends_time}` : e.starts_time) : '');
const badge = (d, cls = '') => h('span.ev-day', { class: cls }, h('b', String(Number(d.slice(8, 10)))), h('span', MESI[Number(d.slice(5, 7)) - 1]));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// riga di stato sotto il titolo (elenco e carta del telefono)
export function statusLine(e) {
  if (e.my_answer === null && e.rsvp_open) {
    return h('span', e.capacity ? `${e.going + e.guests} su ${e.capacity} · ` : `${plural(e.going, 'viene', 'vengono')} · `, h('span.ev-todo', 'tu non hai risposto'));
  }
  const mine = e.my_answer === 'si' ? ' · vieni anche tu' : e.my_answer === 'no' ? ' · non vieni' : '';
  return h('span', { class: e.my_answer === 'si' || !e.capacity ? 'ev-ok' : '' },
    e.capacity ? `${e.going + e.guests} su ${e.capacity}` : plural(e.going, 'viene', 'vengono'),
    e.rsvp_by && e.rsvp_open ? ` · adesioni entro il ${dm(e.rsvp_by)}` : '', mine);
}

// «Vengo / Non vengo / +1 ospite»: risponde e ridisegna (usata anche dalla carta in Agorà sul telefono)
export async function answer(e, ans, guests = 0) {
  try {
    const r = await put(`/api/eventi/${e.id}/risposta`, { answer: ans, guests });
    toast(ans === 'si' ? (guests ? 'Ci sei, con un ospite' : 'Ci sei') : ans === 'no' ? 'Segnato: non vieni' : 'Risposta tolta');
    return r;
  } catch { return null; }
}

export function rsvpButtons(e, onDone, { compact = false } = {}) {
  const b = (label, cls, on, ans, guests) => h(`button.ev-btn${cls}`, { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(Boolean(on)),
    on: { click: async () => { const r = await answer(e, on && ans !== 'si-g' ? null : ans === 'si-g' ? 'si' : ans, guests); if (r) onDone(r); } } },
    on ? ic('check', 15) : null, label);
  return h('div.ev-btns',
    b('Vengo', '.ev-yes', e.my_answer === 'si', 'si', 0),
    b('Non vengo', '', e.my_answer === 'no', 'no', 0),
    !compact && e.guests_allowed ? b('+1 ospite', '', e.my_answer === 'si' && e.my_guests > 0, 'si-g', e.my_answer === 'si' && e.my_guests > 0 ? 0 : 1) : null);
}

// ── nuovo evento / modifica ─────────────────────────────────────────────────────────────────────────────────────
function eventForm(ev, onSaved) {
  const inp = (attrs, value) => h('input.input', { ...attrs, value: value ?? '' });
  const title = inp({ maxlength: 160, placeholder: 'Es. Cena di Natale Almacis', autofocus: true }, ev?.title);
  const date = inp({ type: 'date' }, ev?.starts_on);
  const from = inp({ type: 'time' }, ev?.starts_time);
  const to = inp({ type: 'time' }, ev?.ends_time);
  const place = inp({ maxlength: 160, placeholder: 'Es. Sede di Pescara' }, ev?.place);
  const descr = h('textarea.input', { rows: 4, maxlength: 4000, placeholder: 'Cosa si fa, cosa portare, menù…' }, ev?.description || '');
  const rsvp = inp({ type: 'date' }, ev?.rsvp_by);
  const cap = inp({ type: 'number', min: 1, max: 5000, placeholder: 'Senza limite' }, ev?.capacity);
  const guests = h('input', { type: 'checkbox', checked: ev ? ev.guests_allowed : true });
  const sel = (opts, value) => h('select.select', opts.map(([v, l]) => h('option', { value: v, selected: String(value ?? '') === v }, l)));
  const nr = sel([['', 'Nessun promemoria'], ['1', '1 giorno prima'], ['2', '2 giorni prima'], ['3', '3 giorni prima'], ['5', '5 giorni prima'], ['7', '7 giorni prima']], ev ? ev.remind_noreply_days : 3);
  const go = sel([['', 'Nessun promemoria'], ['0', 'Il giorno stesso'], ['1', '1 giorno prima'], ['2', '2 giorni prima'], ['3', '3 giorni prima'], ['7', '7 giorni prima']], ev ? ev.remind_going_days : 1);
  const num = x => (x.value === '' ? null : Number(x.value));
  const save = async () => {
    if (!title.value.trim()) { toast('Dai un titolo all\'evento', 'err'); title.focus(); return; }
    if (!date.value) { toast('Scegli la data', 'err'); date.focus(); return; }
    const body = { title: title.value, starts_on: date.value, starts_time: from.value, ends_time: to.value, place: place.value, description: descr.value,
      rsvp_by: rsvp.value || null, capacity: num(cap), guests_allowed: guests.checked, remind_noreply_days: num(nr), remind_going_days: num(go) };
    try {
      const r = ev ? await patch(`/api/eventi/${ev.id}`, body) : await post('/api/eventi', body);
      m.close();
      toast(ev ? 'Evento aggiornato' : 'Evento creato: ora lo vedono tutti in Agorà');
      onSaved(r);
    } catch { /* messaggio già mostrato */ }
  };
  const field = (label, el, hint) => h('label.field', h('span', label), el, hint ? h('small.ev-hint', hint) : null);
  const m = modal({
    title: ev ? 'Modifica l\'evento' : 'Nuovo evento',
    body: [
      field('Titolo', title),
      h('div.ev-form-row', field('Data', date), field('Dalle', from), field('Alle', to)),
      field('Luogo', place),
      field('Descrizione', descr),
      h('div.ev-form-row', field('Adesioni entro', rsvp, 'Vuoto = fino al giorno dell\'evento'), field('Posti', cap)),
      h('label.ev-check', guests, 'Si possono portare ospiti'),
      h('div.ev-form-sec', 'Promemoria automatici'),
      h('div.ev-form-row', field('A chi non ha risposto', nr, 'Prima della chiusura delle adesioni'), field('A chi viene', go, 'Prima dell\'evento')),
    ],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: save } }, ev ? 'Salva' : 'Crea l\'evento')],
  });
}

// ── elenco completo per chi organizza ────────────────────────────────────────────────────────────────────────────
function peopleModal(d) {
  const row = (id, extra) => h('div.ev-person', avatar(userById(id) || { name: nameOf(id) }, 28), h('span', nameOf(id)), extra ? h('small', extra) : null);
  const block = (t, items) => h('div.ev-people-b', h('div.ev-lbl', t), items.length ? items : h('p.ev-hint', 'Nessuno'));
  const m = modal({
    title: `Chi viene · ${d.title}`, wide: true,
    body: h('div.ev-people',
      block(`Vengono · ${d.going}${d.guests ? ` (+${plural(d.guests, 'ospite', 'ospiti')})` : ''}`, d.people.going.map(r => row(r.user_id, r.guests ? `+${r.guests}` : ''))),
      block(`Non vengono · ${d.people.not_going.length}`, d.people.not_going.map(id => row(id))),
      block(`Non hanno risposto · ${d.people.no_reply.length}`, d.people.no_reply.map(id => row(id)))),
    actions: [h('a.btn', { href: `/api/eventi/${d.id}/export`, download: '' }, ic('download', 15), 'Esporta in Excel'), h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')],
  });
}

function photoModal(d, p, onChange) {
  const m = modal({
    title: `Foto di ${nameOf(p.user_id)}`, wide: true,
    body: h('img.ev-photo-big', { src: mediaUrl(p.media_id), alt: `Foto di ${nameOf(p.user_id)} a ${d.title}` }),
    left: p.can_delete ? [h('button.btn.btn-ghost', { type: 'button', on: { click: async () => {
      if (!(await confirmDialog('Togliere questa foto dall\'evento?', { ok: 'Togli', danger: true }))) return;
      await del(`/api/eventi/${d.id}/foto/${p.id}`); m.close(); toast('Foto tolta'); onChange();
    } } }, ic('trash', 15), 'Togli')] : [],
    actions: [h('a.btn', { href: mediaUrl(p.media_id), download: `foto-evento-${p.id}.jpg` }, ic('download', 15), 'Scarica'), h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')],
  });
}

export async function uploadPhotos(d, onDone) {
  const files = await pickImages({ multiple: true });
  if (!files.length) return;
  toast(files.length === 1 ? 'Carico la foto…' : `Carico ${files.length} foto…`);
  const ids = [];
  for (const f of files.slice(0, 30)) {
    try { ids.push((await uploadImage(f)).id); } catch (err) { toast(err.message, 'err'); }
  }
  if (!ids.length) return;
  await post(`/api/eventi/${d.id}/foto`, { media_ids: ids });
  toast(ids.length === 1 ? 'Foto caricata' : `${ids.length} foto caricate`);
  onDone();
}

// ── l'evento ─────────────────────────────────────────────────────────────────────────────────────────────────────
function detail(d, reload) {
  const organizer = d.organizer_id ? nameOf(d.organizer_id) : '';
  const meta = [`${longDay(d.starts_on)}${hours(d) ? `, ${hours(d)}` : ''}`, d.place, organizer ? `organizza ${organizer}` : ''].filter(Boolean).join(' · ');
  const menu = d.can_edit ? h('div.ev-tools',
    h('button.btn.btn-sm', { type: 'button', on: { click: () => eventForm(d, () => reload(d.id)) } }, ic('pencil', 14), 'Modifica'),
    h('button.btn.btn-sm.btn-ghost', { type: 'button', 'aria-label': 'Elimina l\'evento', on: { click: async () => {
      if (!(await confirmDialog(`Eliminare «${d.title}»? Spariscono anche adesioni e foto.`, { ok: 'Elimina', danger: true }))) return;
      await del(`/api/eventi/${d.id}`); toast('Evento eliminato'); location.hash = '#/eventi';
    } } }, ic('trash', 14))) : null;

  const rsvp = d.rsvp_open
    ? h('div.ev-rsvp', h('span.ev-rsvp-t', h('b', d.my_answer === 'si' ? 'Ci sei.' : d.my_answer === 'no' ? 'Non vieni.' : 'Vieni?'),
        d.rsvp_by ? ` Le adesioni chiudono il ${dm(d.rsvp_by)}` : ' Puoi rispondere fino al giorno dell\'evento',
        d.capacity ? ` · ${d.going + d.guests} su ${d.capacity} posti` : ''),
      rsvpButtons(d, () => reload(d.id)))
    : h('div.ev-rsvp', h('span.ev-rsvp-t', h('b', 'Adesioni chiuse.'), d.my_answer === 'si' ? ' Hai detto che vieni.' : d.my_answer === 'no' ? ' Hai detto che non vieni.' : ' Non avevi risposto.'));

  const others = Math.max(0, d.going - d.going_preview.length);
  const who = h('div.ev-box',
    h('div.ev-box-h', h('b', `Chi viene · ${d.going}`), d.can_edit ? h('a.ev-link', { href: `/api/eventi/${d.id}/export`, download: '' }, 'Esporta') : null),
    d.going ? h('div.ev-faces', d.going_preview.map(id => avatar(userById(id) || { name: nameOf(id) }, 30)), others ? h('span.ev-more', `+${others}`) : null) : h('p.ev-hint', 'Ancora nessuno: rispondi per primo.'),
    h('div.ev-small', `Non vengono ${d.not_going} · non hanno risposto ${d.no_reply}${d.guests ? ` · ospiti ${d.guests}` : ''}`),
    d.can_edit ? h('button.link-btn.small.ev-link', { type: 'button', on: { click: () => peopleModal(d) } }, 'Vedi l\'elenco completo') : h('div.ev-hint', 'L\'elenco completo lo vede chi organizza.'));

  const remind = (label, n, what) => h('div.ev-rem', h('span', label), h('b', n === null || n === undefined ? 'nessuno' : n === 0 ? `il giorno ${what === 'evento' ? 'dell\'evento' : 'della chiusura'}` : `${plural(n, 'giorno', 'giorni')} prima ${what === 'evento' ? 'dell\'evento' : 'delle adesioni'}`));
  const reminders = h('div.ev-box',
    h('div.ev-box-h', h('b', 'Promemoria automatici')),
    remind('A chi non ha risposto', d.remind_noreply_days, 'adesioni'),
    remind('A chi viene', d.remind_going_days, 'evento'),
    h('div.ev-hint', 'Avviso in Alma e sul telefono; email a chi la vuole (Profilo → Notifiche). I giorni li sceglie chi organizza.'));

  const shown = isMobile() ? 8 : 11;
  const photos = h('div.ev-box',
    h('div.ev-box-h', h('b', d.photos_open ? `Le foto · ${d.photos.length}` : 'Le foto · si apre il giorno dell\'evento'),
      d.photos_open ? h('button.ev-upload', { type: 'button', on: { click: () => uploadPhotos(d, () => reload(d.id)) } }, ic(isMobile() ? 'camera' : 'plus', 15), isMobile() ? 'Scatta o carica' : 'Carica le tue foto') : null),
    d.photos.length ? h('div.ev-grid', d.photos.slice(0, shown).map(p => h('button.ev-thumb', { type: 'button', 'aria-label': `Foto di ${nameOf(p.user_id)}`, on: { click: () => photoModal(d, p, () => reload(d.id)) } },
      h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' }))),
      d.photos.length > shown ? h('button.ev-thumb.ev-thumb-more', { type: 'button', on: { click: () => allPhotos(d, reload) } }, `+${d.photos.length - shown}`) : null)
      : h('p.ev-hint', d.photos_open ? 'Ancora nessuna foto: carica le tue.' : 'Dal giorno dell\'evento ognuno può caricare le sue foto.'),
    h('div.ev-hint', 'Ognuno carica le sue; chi le ha caricate o chi organizza le può togliere. Le vede solo chi è in Almacis.'));

  return h('section.ev-detail', { 'aria-label': 'Evento' },
    isMobile() ? h('a.ev-back', { href: '#/eventi' }, ic('chevron-left', 16), 'Eventi') : null,
    h('div.ev-head', badge(d.starts_on, 'ev-day-l or'),
      h('div.ev-head-t', h('h2', d.title), h('div.ev-meta', meta), d.description ? h('p.ev-descr', d.description) : null), menu),
    rsvp,
    h('div.ev-two', who, reminders),
    photos);
}

function allPhotos(d, reload) {
  const m = modal({ title: `Le foto · ${d.title}`, wide: true,
    body: h('div.ev-grid.ev-grid-all', d.photos.map(p => h('button.ev-thumb', { type: 'button', on: { click: () => { m.close(); photoModal(d, p, () => reload(d.id)); } } }, h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' })))),
    actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')] });
}

// ── la pagina ────────────────────────────────────────────────────────────────────────────────────────────────────
export async function eventiView(view, parts) {
  const id = Number(parts[1]) || null;
  const list = h('section.ev-list', { 'aria-label': 'Elenco eventi' }, loading());
  const right = h('div.ev-right', id ? loading() : null);
  const mobile = isMobile();
  fill(view, h('div.ev-page', { class: mobile ? (id ? 'ev-m-detail' : 'ev-m-list') : '' }, list, right));

  async function reload(openId = id) {
    let data;
    try { data = await get('/api/eventi'); } catch { return; }
    const first = openId || data.upcoming[0]?.id || data.past[0]?.id || null;
    const item = e => h('a.ev-item', { href: `#/eventi/${e.id}`, class: e.id === first && !mobile ? 'on' : '', 'aria-current': e.id === first ? 'page' : null },
      badge(e.starts_on, e.id === first ? 'or' : ''),
      h('span.ev-item-t', h('b', e.title), h('small', [e.place, hours(e), e.capacity ? `${e.capacity} posti` : ''].filter(Boolean).join(' · ') || longDay(e.starts_on)), h('small.ev-st', statusLine(e))));
    const past = e => h('a.ev-past', { href: `#/eventi/${e.id}`, class: e.id === first && !mobile ? 'on' : '' }, h('span', e.title), h('span.ev-muted', e.photo_count ? plural(e.photo_count, 'foto', 'foto') : dm(e.starts_on)));
    fill(list,
      h('div', h('div.ev-eyebrow', 'ALMA AGORÀ'), h('h1.ev-h1', 'Gli ', h('b', 'eventi')), h('p.ev-sub', 'Cene, formazione, giornate in cantiere, feste: chi viene, i promemoria, le foto.')),
      h('button.btn.btn-primary.ev-new', { type: 'button', on: { click: () => eventForm(null, r => { location.hash = `#/eventi/${r.id}`; }) } }, ic('plus', 16), 'Nuovo evento'),
      h('div.ev-sec', 'PROSSIMI'),
      data.upcoming.length ? data.upcoming.map(item) : h('p.ev-hint', 'Nessun evento in programma. Creane uno: lo vedranno tutti in Agorà.'),
      data.past.length ? [h('div.ev-sec', 'PASSATI'), data.past.map(past)] : null);
    if (mobile && !openId) return;
    if (!first) { fill(right, h('div.ev-detail.ev-empty', ic('calendar', 28), h('p', 'Qui vedrai l\'evento scelto: chi viene, i promemoria e le foto.'))); return; }
    try { fill(right, detail(await get(`/api/eventi/${first}`), next => (next === id || !id ? reload(next) : (location.hash = `#/eventi/${next}`)))); } catch { fill(right, h('div.ev-detail.ev-empty', h('p', 'Evento non trovato: forse è stato tolto.'))); }
  }
  await reload();
}
