// ALM2-127 · Agorà: iniziative solidali e Cantiere solidale (canvas U6MsMxiifbj2WDANpMCdXY, tavole A1–A3, approvate da
// Dante il 03/12/2026).
// #/eventi/iniziative  A1: le iniziative (raccolte con obiettivo, volontariato a turni) accanto agli Eventi
// #/solidale           A2: oggetti usati e resi di cantiere, «Lo prendo»; A3 «Metti un oggetto»
import { h, fill, toast, loading, confirmDialog } from './ui.js';
import { get, post, patch, del } from './api.js';
import { store, loadUsers } from './store.js';
import { ic, pill, pageTop, title, cvModal, choiceChips, emptyState, seg } from './crm-v2.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';
import { peopleOptions } from './persone-cerca.js'; // ALM2-212: persone dell'organigramma

const day = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : '');
const shortDay = d => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
const fmt = n => Number(n || 0).toLocaleString('it-IT', { maximumFractionDigits: 1 });
const eur = n => `${Number(n).toLocaleString('it-IT', { maximumFractionDigits: 2 })} €`;

// le tre voci di «Eventi e iniziative» (anche dalla pagina Eventi)
export const eventiTabs = cur => seg([['eventi', 'Eventi'], ['iniziative', 'Iniziative solidali'], ['concluse', 'Concluse']], cur,
  k => { location.hash = k === 'eventi' ? '#/eventi' : `#/eventi/${k}`; }, { label: 'Eventi e iniziative' });

// ── A1 · iniziative ──────────────────────────────────────────────────────────────────────────────────
export async function iniziativeView(view, { closed = false } = {}) {
  fill(view, loading());
  const draw = async () => {
    const d = await get('/api/iniziative');
    const list = closed ? d.closed : d.open;
    fill(view, h('div.cv.ag2-page',
      pageTop({ eyebrow: 'Alma Space', heading: title('Eventi e', 'iniziative'), sub: 'Cene e giornate insieme, e le iniziative solidali: Banco alimentare, Itaca, raccolte.',
        actions: [eventiTabs(closed ? 'concluse' : 'iniziative'), h('button.btn.btn-primary', { type: 'button', on: { click: () => initiativeEditor(null, draw) } }, ic('plus', 15), 'Nuova iniziativa')] }),
      list.length ? h('div.ag2-grid', list.map(i => initiativeCard(i, draw)))
        : h('section.cv-card', emptyState('heart', closed ? 'Nessuna iniziativa conclusa.' : 'Nessuna iniziativa in corso: creane una, la vedranno tutti in Alma Space.')),
      h('p.cv-small.cv-muted', '«Eventi» resta com\'è (cene, convention, visite). Le iniziative hanno un obiettivo che si riempie con chi partecipa.')));
  };
  await draw();
}

function initiativeCard(i, after) {
  const pct = i.goal ? Math.min(100, Math.round((i.reached / i.goal) * 100)) : 0;
  const state = i.closed ? pill('conclusa', '') : i.kind === 'volontariato' ? pill('volontariato', 'bl') : pill('raccolta in corso', 'gr');
  const join = () => (i.kind === 'volontariato' ? shiftDialog(i, after) : amountDialog(i, after));
  const leave = async () => { if (await confirmDialog(`Non partecipi più a «${i.title}»?`, { ok: 'Non partecipo più' })) { await del(`/api/iniziative/${i.id}/partecipo`); toast('Fatto'); after(); } };
  const freeShifts = (i.shifts || []).filter(s => s.taken < s.seats && s.day >= new Date().toISOString().slice(0, 10));
  return h('article.cv-card.ag2-ini',
    h('div.ag2-cover', i.photo_id ? h('img', { src: mediaUrl(i.photo_id), alt: '', loading: 'lazy' }) : ic('heart', 28)),
    h('div.ag2-body',
      h('div.cv-row', { style: { gap: '8px' } }, state, i.ends_on ? h('span.cv-small.cv-muted', `fino al ${day(i.ends_on)}`) : null),
      h('h2.ag2-t', i.title),
      i.body ? h('p.ag2-p', i.body) : null,
      i.kind === 'raccolta' && i.goal ? h('div', h('div.ag2-bar', h('span', { style: { width: `${pct}%` } })),
        h('div.cv-small', h('b', `${fmt(i.reached)} ${i.unit}`), h('span.cv-muted', ` su ${fmt(i.goal)} ${i.unit} · ${i.people} ${i.people === 1 ? 'collega ha' : 'colleghi hanno'} partecipato`)))
        : h('div.cv-small.cv-muted', i.kind === 'volontariato' ? `${i.people} ${i.people === 1 ? 'collega' : 'colleghi'} ${i.closed ? 'hanno partecipato' : 'iscritti ai turni'}` : `${i.people} ${i.people === 1 ? 'collega ha' : 'colleghi hanno'} partecipato`),
      i.kind === 'volontariato' && i.shifts.length ? h('div.ag2-shifts', i.shifts.map(s => h('span.ag2-shift', { class: s.taken >= s.seats ? 'full' : '' },
        `${shortDay(s.day)} · ${s.from}–${s.to} · ${s.taken >= s.seats ? 'pieno' : `${s.seats - s.taken} ${s.seats - s.taken === 1 ? 'posto' : 'posti'}`}`))) : null,
      h('div.cv-row.ag2-acts',
        i.closed ? null : i.mine ? [pill(i.kind === 'volontariato' ? `il tuo turno: ${(i.shifts.find(s => s.key === i.mine.shift) || {}).day ? shortDay(i.shifts.find(s => s.key === i.mine.shift).day) : '—'}` : `partecipi${i.mine.amount ? ` · ${fmt(i.mine.amount)} ${i.unit}` : ''}`, 'gr'),
          h('button.cv-lnk.cv-small', { type: 'button', on: { click: join } }, 'Cambia'), h('button.cv-lnk.cv-small', { type: 'button', on: { click: leave } }, 'Non partecipo più')]
          : h('button.btn.btn-primary', { type: 'button', disabled: i.kind === 'volontariato' && !freeShifts.length || undefined, on: { click: join } }, i.kind === 'volontariato' ? 'Scegli un turno' : 'Partecipo'),
        h('span.cv-grow'),
        i.owner ? h('span.cv-small.cv-muted', `referente: ${i.owner.name}`) : null,
        i.can_edit ? h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => initiativeEditor(i, after) } }, 'Modifica') : null)));
}

function amountDialog(i, after) {
  const amount = h('input.input', { type: 'number', min: 0, step: 'any', value: i.mine?.amount || '', placeholder: i.unit ? `es. 5 ${i.unit}` : 'facoltativo', 'aria-label': 'Quanto' });
  const note = h('input.input', { maxlength: 300, value: i.mine?.note || '', placeholder: 'Es. porto pasta e legumi lunedì', 'aria-label': 'Nota' });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Iniziativa'), h('h2', i.title)),
    body: h('div.en-form', i.unit ? h('label.cv-fld', h('span', `Quanto porti · in ${i.unit} · facoltativo`), amount) : null, h('label.cv-fld', h('span', 'Due parole · facoltativo'), note)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        await post(`/api/iniziative/${i.id}/partecipo`, { amount: amount.value || 0, note: note.value }); m.close(); toast('Grazie: partecipi all\'iniziativa'); after();
      } } }, 'Partecipo')],
  });
}

function shiftDialog(i, after) {
  let pick = i.mine?.shift || '';
  const box = h('div.ag2-pick');
  const draw = () => fill(box, i.shifts.map(s => {
    const full = s.taken >= s.seats && s.key !== i.mine?.shift;
    return h('button.cert-chip', { type: 'button', class: pick === s.key ? 'on' : '', disabled: full || undefined, on: { click: () => { pick = s.key; draw(); } } },
      `${shortDay(s.day)} · ${s.from}–${s.to}${full ? ' · pieno' : ` · ${s.seats - s.taken} ${s.seats - s.taken === 1 ? 'posto' : 'posti'}`}`);
  }));
  draw();
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Scegli un turno'), h('h2', i.title)),
    body: h('div.en-form', box),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        if (!pick) return toast('Scegli un turno', 'err');
        await post(`/api/iniziative/${i.id}/partecipo`, { shift: pick }); m.close(); toast('Turno preso: grazie!'); after();
      } } }, 'Prendo il turno')],
  });
}

async function initiativeEditor(i, after) {
  if (!store.users.length) await loadUsers().catch(() => {});
  let kind = i?.kind || 'raccolta';
  let photo = i?.photo_id || null;
  const shifts = (i?.shifts || []).map(s => ({ ...s }));
  const t = h('input.input', { value: i?.title || '', maxlength: 160, placeholder: 'Banco alimentare di Natale', 'aria-label': 'Titolo' });
  const body = h('textarea.input', { rows: 3, maxlength: 4000, placeholder: 'Cosa si fa, dove, come partecipare', 'aria-label': 'Descrizione' }, i?.body || '');
  const goal = h('input.input', { type: 'number', min: 0, step: 'any', value: i?.goal ?? '', placeholder: 'es. 500', 'aria-label': 'Obiettivo' });
  const unit = h('input.input', { value: i?.unit ?? 'kg', maxlength: 20, placeholder: 'kg, €, ore…', 'aria-label': 'Unità' });
  const ends = h('input.input', { type: 'date', value: i?.ends_on || '', 'aria-label': 'Fino al' });
  const owner = h('select.select', { 'aria-label': 'Referente' }, peopleOptions(i?.owner?.id || store.me.id));
  const photoBtn = h('button.cert-file', { type: 'button', on: { click: async () => {
    const [f] = await pickImages(); if (!f) return;
    try { photo = (await uploadImage(f, { max: 1600 })).id; fill(photoBtn, ic('image', 15), 'Foto caricata'); } catch (err) { toast(err.message, 'err'); }
  } } }, ic('image', 15), photo ? 'Cambia la foto' : 'Aggiungi una foto');
  const shiftBox = h('div.ag2-shift-ed');
  const drawShifts = () => fill(shiftBox, shifts.map((s, n) => h('div.ag2-shift-r',
    h('input.input', { type: 'date', value: s.day || '', 'aria-label': 'Giorno', on: { input: e => { s.day = e.target.value; } } }),
    h('input.input', { type: 'time', value: s.from || '', 'aria-label': 'Dalle', on: { input: e => { s.from = e.target.value; } } }),
    h('input.input', { type: 'time', value: s.to || '', 'aria-label': 'Alle', on: { input: e => { s.to = e.target.value; } } }),
    h('input.input', { type: 'number', min: 1, value: s.seats || 2, 'aria-label': 'Posti', on: { input: e => { s.seats = Number(e.target.value); } } }),
    h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => { shifts.splice(n, 1); drawShifts(); } } }, 'Togli'))),
  h('button.cert-chip', { type: 'button', on: { click: () => { shifts.push({ key: `t${Date.now().toString(36)}`, day: '', from: '09:00', to: '12:00', seats: 2 }); drawShifts(); } } }, '+ Turno'));
  drawShifts();
  const raccolta = h('div.cv-grid2', h('label.cv-fld', h('span', 'Obiettivo · facoltativo'), goal), h('label.cv-fld', h('span', 'Unità'), unit));
  const turni = h('div.cv-fld', h('span', 'Turni (giorno, dalle, alle, posti)'), shiftBox);
  const showKind = () => { raccolta.hidden = kind !== 'raccolta'; turni.hidden = kind !== 'volontariato'; };
  const kinds = choiceChips([['raccolta', 'Raccolta'], ['volontariato', 'Volontariato a turni']], kind, { label: 'Tipo', onChange: x => { kind = x; showKind(); } });
  showKind();
  const closedBox = i ? h('input', { type: 'checkbox', checked: i.closed }) : null;
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Eventi e iniziative'), h('h2', i ? 'Modifica l\'' : 'Nuova ', h('b', 'iniziativa'))),
    body: h('div.en-form',
      h('label.cv-fld', h('span', 'Titolo'), t), h('div.cv-fld', h('span', 'Tipo'), kinds.el), h('label.cv-fld', h('span', 'Descrizione'), body),
      raccolta, turni,
      h('div.cv-grid2', h('label.cv-fld', h('span', 'Fino al · facoltativo'), ends), h('label.cv-fld', h('span', 'Referente'), owner)),
      h('div.cv-fld', h('span', 'Foto · facoltativa'), photoBtn),
      closedBox ? h('label.cv-row.cv-small', { style: { gap: '8px' } }, closedBox, 'Conclusa') : null),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const payload = { title: t.value, body: body.value, kind, goal: kind === 'raccolta' && goal.value ? goal.value : null, unit: kind === 'raccolta' ? unit.value : '',
          ends_on: ends.value || null, owner_id: Number(owner.value) || null, photo_id: photo, shifts: kind === 'volontariato' ? shifts.filter(s => s.day) : [],
          ...(closedBox ? { closed: closedBox.checked } : {}) };
        if (i) await patch(`/api/iniziative/${i.id}`, payload); else await post('/api/iniziative', payload);
        m.close(); toast(i ? 'Iniziativa aggiornata' : 'Iniziativa pubblicata'); after();
      } } }, i ? 'Salva' : 'Pubblica')],
  });
}

// ── A2 · Cantiere solidale ───────────────────────────────────────────────────────────────────────────
const CAT_LABEL = { materiali: 'Materiali', attrezzi: 'Attrezzi', arredi: 'Arredi d\'ufficio', elettronica: 'Elettronica', altro: 'Altro' };
const ORIGIN_LABEL = { cantiere: 'reso di cantiere', ufficio: 'dall\'ufficio', mio: 'da un collega' };

// ALM2-229 (Dante 24/12): il Mercatino non è ancora aperto. Aprendolo si legge «In arrivo»; per aprirlo: MERCATINO_APERTO = true
const MERCATINO_APERTO = false;
function inArrivo(view) {
  fill(view, h('div.sol-arrivo',
    h('a.sol-back', { href: '#/benvenuto' }, ic('chevron-left', 18), 'Alma Space'),
    h('div.sol-arrivo-in',
      h('span.sol-arrivo-ico', ic('gift', 40)),
      h('span.sol-arrivo-k', 'Mercatino solidale'),
      h('h1', 'In arrivo'),
      h('p', 'Qui potrai comprare, vendere e regalare oggetti ai colleghi.'))));
}

export async function solidaleView(view, params) {
  if (!MERCATINO_APERTO) return inArrivo(view);
  const f = { tab: '', free: false };
  const box = h('div.cv.ag2-page', loading());
  fill(view, box);
  const draw = async () => {
    const q = new URLSearchParams();
    if (f.tab === 'cantiere' || f.tab === 'mio') q.set('origin', f.tab); else if (f.tab) q.set('cat', f.tab);
    if (f.free) q.set('free', '1');
    const d = await get(`/api/solidale?${q}`);
    const n = d.counts.reduce((s, c) => s + c.n, 0);
    const by = (k, v) => d.counts.filter(c => c[k] === v).reduce((s, c) => s + c.n, 0);
    const chip = (k, label, count) => h('button.cv-pill.big', { type: 'button', class: f.tab === k ? 'or' : 'line', 'aria-pressed': String(f.tab === k), on: { click: () => { f.tab = k; draw(); } } },
      count !== undefined ? `${label} · ${count}` : label);
    fill(box,
      pageTop({ eyebrow: 'Alma Space', heading: title('Mercatino', 'solidale'),
        sub: h('span', 'Oggetti usati e resi di cantiere tra colleghi.', d.initiative ? [' Quello che si paga va a ', h('a', { href: '#/eventi/iniziative' }, d.initiative.title), d.raised ? ` · raccolti ${eur(d.raised)}` : '', '.'] : ''),
        actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => itemDialog(draw) } }, ic('plus', 15), 'Metti un oggetto')] }),
      h('div.cv-row.cv-wrap.ag2-filters',
        chip('', 'Tutti', n), chip('cantiere', 'Resi di cantiere', by('origin', 'cantiere')), chip('attrezzi', 'Attrezzi'), chip('arredi', 'Arredi d\'ufficio'), chip('elettronica', 'Elettronica'),
        chip('materiali', 'Materiali'), chip('mio', 'Da privati', by('origin', 'mio')), h('span.cv-grow'),
        h('button.cv-pill.big', { type: 'button', class: f.free ? 'or' : 'line', 'aria-pressed': String(f.free), on: { click: () => { f.free = !f.free; draw(); } } }, 'Solo gratis')),
      d.items.length ? h('div.ag2-items', d.items.map(x => itemCard(x, draw))) : h('section.cv-card', emptyState('package', 'Niente qui per ora: metti tu il primo oggetto.')),
      h('p.cv-small.cv-muted', '«Lo prendo» prenota l\'oggetto e avvisa chi l\'ha messo; si paga al ritiro. I resi di cantiere li mette il magazzino con la commessa da cui arrivano.'));
  };
  await draw();
  // «Vendo o regalo» e la scheda Mercatino del Nuovo post aprono subito «Metti un oggetto»
  if (params?.get('nuovo') === '1') { history.replaceState(null, '', '#/solidale'); itemDialog(draw); }
}

function itemCard(x, after) {
  const act = async (path, body, msg) => { await post(`/api/solidale/${x.id}/${path}`, body || {}); toast(msg); after(); };
  const price = x.price ? h('b.ag2-price', eur(x.price)) : h('b.ag2-price.free', 'Gratis');
  const right = x.status === 'ritirato' ? pill('ritirato', '')
    : x.mine || x.can_manage
    ? (x.status === 'prenotato'
      ? h('span.cv-row', { style: { gap: '6px' } }, pill(`prenotato da ${x.taker?.name || '—'}`, 'or'), h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => act('stato', { status: 'ritirato' }, 'Segnato come ritirato: grazie!') } }, 'Ritirato'))
      : h('button.cv-lnk.cv-small', { type: 'button', on: { click: async () => { if (await confirmDialog(`Togliere «${x.title}» dal Mercatino solidale?`, { ok: 'Togli' })) act('stato', { status: 'tolto' }, 'Tolto'); } } }, 'Togli'))
    : x.status === 'prenotato'
      ? (x.taken_by_me ? h('span.cv-row', { style: { gap: '6px' } }, pill('lo prendi tu', 'gr'), h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => act('lascio', {}, 'Prenotazione tolta') } }, 'Non più')) : pill('prenotato', 'or'))
      : h('button.ag2-take', { type: 'button', on: { click: () => act('prendo', {}, `Prenotato: ${x.owner.name} sa che lo vuoi`) } }, 'Lo prendo');
  return h('article.cv-card.ag2-item', { class: x.status === 'ritirato' ? 'off' : '' },
    h('div.ag2-photo', x.photos.length ? h('img', { src: mediaUrl(x.photos[0]), alt: '', loading: 'lazy' }) : ic('package', 26)),
    h('div.ag2-item-b',
      pill(x.origin === 'cantiere' ? 'reso di cantiere' : CAT_LABEL[x.category].toLowerCase(), x.origin === 'cantiere' ? 'bl' : ''),
      h('b.ag2-item-t', x.title),
      h('span.cv-small.cv-muted', [x.origin === 'cantiere' && x.commessa ? `Commessa ${x.commessa}` : x.origin === 'mio' ? `da ${x.owner.name}` : ORIGIN_LABEL[x.origin], x.pickup, x.pickup_by ? `ritiro entro il ${day(x.pickup_by)}` : ''].filter(Boolean).join(' · ')),
      h('div.cv-row.ag2-item-f', price, h('span.cv-grow'), right)));
}

// ── A3 · Metti un oggetto ────────────────────────────────────────────────────────────────────────────
function itemDialog(after) {
  const photos = []; // { id, url }
  let origin = 'cantiere';
  let category = 'materiali';
  const t = h('input.input', { maxlength: 160, placeholder: '12 pannelli in cartongesso 120×200', 'aria-label': 'Cos\'è' });
  const commessa = h('input.input', { maxlength: 120, placeholder: 'AI 521 · Scuola di Francavilla', 'aria-label': 'Commessa' });
  const pickup = h('input.input', { maxlength: 160, placeholder: 'Magazzino di Chieti', 'aria-label': 'Dove si ritira' });
  const price = h('input.input', { type: 'number', min: 0, step: 'any', placeholder: 'Vuoto = gratis', 'aria-label': 'Prezzo' });
  const by = h('input.input', { type: 'date', 'aria-label': 'Ritiro entro' });
  const photoBox = h('div.ag2-ph');
  const addPhoto = async files => {
    for (const f of files.slice(0, 4 - photos.length)) {
      try { const m = await uploadImage(f, { max: 1600 }); photos.push({ id: m.id, url: mediaUrl(m.id) }); } catch (err) { toast(err.message, 'err'); }
    }
    drawPhotos();
  };
  const drawPhotos = () => fill(photoBox, photos.map((p, i) => h('figure.ag2-ph-i', h('img', { src: p.url, alt: `Foto ${i + 1}` }),
    h('button', { type: 'button', 'aria-label': 'Togli la foto', on: { click: () => { photos.splice(i, 1); drawPhotos(); } } }, ic('x', 13)))),
  photos.length < 4 ? h('button.ag2-ph-add', { type: 'button', on: { click: async () => addPhoto(await pickImages({ multiple: true })) } }, ic('camera', 16), h('span', 'Foto', h('small', 'o Ctrl+V'))) : null);
  drawPhotos();
  const commessaFld = h('label.cv-fld', h('span', 'Commessa'), commessa);
  const origins = choiceChips([['cantiere', 'Reso di cantiere'], ['ufficio', 'Dall\'ufficio'], ['mio', 'È mio']], origin, { label: 'Da dove arriva', onChange: v => { origin = v; commessaFld.hidden = v !== 'cantiere'; } });
  const cats = choiceChips(Object.entries(CAT_LABEL), category, { label: 'Categoria', onChange: v => { category = v; } });
  const save = h('button.btn.btn-primary', { type: 'button' }, 'Pubblica');
  save.addEventListener('click', async () => {
    if (!t.value.trim()) { t.focus(); return toast('Scrivi cos\'è', 'err'); }
    save.disabled = true;
    try {
      await post('/api/solidale', { title: t.value, origin, category, commessa: origin === 'cantiere' ? commessa.value : '', pickup: pickup.value, price: price.value || null, pickup_by: by.value || null, photo_ids: photos.map(p => p.id) });
    } catch { save.disabled = false; return; }
    m.close(); toast('Pubblicato nel Mercatino solidale'); after();
  });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Mercatino solidale'), h('h2', 'Metti un ', h('b', 'oggetto'))),
    body: h('div.en-form', photoBox,
      h('label.cv-fld', h('span', 'Cos\'è'), t),
      h('div.cv-fld', h('span', 'Da dove arriva'), origins.el),
      h('div.cv-fld', h('span', 'Categoria'), cats.el),
      h('div.cv-grid2', commessaFld, h('label.cv-fld', h('span', 'Dove si ritira'), pickup)),
      h('div.cv-grid2', h('label.cv-fld', h('span', 'Prezzo (€)'), price), h('label.cv-fld', h('span', 'Ritiro entro · facoltativo'), by)),
      h('p.cert-hint', 'Il ricavato va all\'iniziativa solidale del mese. Un oggetto non ritirato entro la data torna al magazzino.')),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
  });
  m.box.addEventListener('paste', e => {
    const imgs = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file' && it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
    if (imgs.length) { e.preventDefault(); addPhoto(imgs); }
  });
}
