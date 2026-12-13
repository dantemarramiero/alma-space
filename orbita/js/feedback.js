// Feedback su Alma Space (ALM2-56, artboard approvato in Alma): la finestra «Feedback su Alma Space» (dalla barra
// laterale, sul telefono da Io) e la pagina «I miei feedback» con l'esito che torna da Linear.
// Le foto dello schermo si scelgono o si incollano con Ctrl+V (Cmd+V su Mac): al massimo 3, 5 MB l'una.
// ALM2-144 (canvas 4v3JFFffGizHhrDDYRzqhZ): ogni riga apre la scheda completa; finché è «Da valutare» si modifica
// (stessa finestra dell'invio) o si ritira; dopo la valutazione si aggiunge solo una nota. Tutto arriva anche su Linear.
import { h, fill, modal, toast, fmtDate, loading, isMobile } from './ui.js';
import { get, post, patch } from './api.js';
import { icon } from './icons.js';
import { getMic, releaseMic } from './microfono.js';

const KINDS = [
  ['tecnico', 'Problema tecnico', 'Qualcosa di Alma Space non funziona, dà errore o mostra dati sbagliati.'],
  ['procedura', 'Suggerimento sulla procedura', 'Un passaggio da cambiare, un modo più semplice di lavorare.'],
];
const KIND_LABEL = Object.fromEntries(KINDS.map(([k, l]) => [k, l]));
const OUTCOME = {
  da_valutare: ['Da valutare', 'st-todo'],
  approvato: ['Approvato', 'st-doing'],
  risolto: ['Risolto', 'st-done'],
  non_accolto: ['Non accolto', 'fb-no'],
  doppione: ['Doppione', 'st-review'],
  ritirato: ['Ritirato', 'fb-ritirato'],
};
const MAX_IMAGES = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

// La pagina da cui si scrive: titolo e indirizzo. Da «Io» sul telefono conta la pagina di prima.
function currentPage() {
  let hash = location.hash || '#/';
  if (/^#\/io\b/.test(hash)) {
    try { const s = JSON.parse(sessionStorage.getItem('alma.backStack')) || []; hash = s[s.length - 2] || hash; } catch { /* niente */ }
  }
  const title = document.querySelector('#view h1')?.textContent?.trim() || document.title;
  return `${title} · ${hash}`.slice(0, 300);
}

const readDataUrl = file => new Promise((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => ko(r.error);
  r.readAsDataURL(file);
});

// 07/12/2026 17:08
const pad = n => String(n).padStart(2, '0');
function fmtFull(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// ALM2-153 (canvas GXZAqRmLFSbP3FWfp8DyZq): «Detta» accanto a «Cosa succede?». Registra fino a 2 minuti, la trascrizione
// è quella di Alma (/api/alma/voce/trascrivi) e il testo va nella casella: si corregge e si manda con «Invia feedback».
// Il tasto c'è solo se la voce di Alma è accesa.
let voiceOn = null;
const voiceReady = () => (voiceOn = voiceOn || get('/api/alma/status', { quiet: true }).then(st => Boolean(st && st.voce)).catch(() => false));
const MAX_SECONDS = 120;
// ALM2-151: lo stesso «Detta» anche nelle note degli incontri del CRM (fino a 5 minuti)
export function dictateButton(text, { maxSeconds = MAX_SECONDS, maxChars = 5000, doneText = 'Ecco cosa ho capito: correggi pure prima di inviare.' } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return null;
  const label = h('span', 'Detta');
  const btn = h('button.fb-dictate', { type: 'button', hidden: true, 'aria-pressed': 'false' }, icon('mic', { size: 15 }), label);
  const done = h('p.small.muted.fb-dictated', { hidden: true }, doneText);
  voiceReady().then(ok => { btn.hidden = !ok; });
  let rec = null;
  let tick = null;
  let alive = true;
  const set = (state, txt) => { btn.classList.toggle('rec', state === 'rec'); btn.classList.toggle('busy', state === 'busy'); btn.setAttribute('aria-pressed', String(state === 'rec')); btn.disabled = state === 'busy'; label.textContent = txt; };
  btn.addEventListener('click', async () => {
    if (rec && rec.state === 'recording') { rec.stop(); return; }
    let stream;
    try { stream = await getMic(); } catch { toast('Per dettare serve il permesso del microfono.', 'err'); return; }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const t0 = Date.now();
    const clock = () => { const s = Math.round((Date.now() - t0) / 1000); set('rec', `${Math.floor(s / 60)}:${pad(s % 60)} · tocca per finire`); if (s >= maxSeconds) rec.stop(); };
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(tick); releaseMic();
      if (!alive) return;
      set('busy', 'Trascrivo…');
      const blob = new Blob(chunks, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] });
      const secondi = Math.min(maxSeconds, Math.max(1, Math.round((Date.now() - t0) / 1000)));
      try {
        const res = await fetch(`/api/alma/voce/trascrivi?secondi=${secondi}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type, 'X-Alma': '1' }, body: blob });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);
        const said = String(data.text || '').trim();
        if (!said) toast('Non ho sentito niente: riprova.');
        else {
          text.value = [text.value.trim(), said].filter(Boolean).join(text.value.trim() ? '\n' : '').slice(0, maxChars);
          text.dispatchEvent(new Event('input', { bubbles: true }));
          done.hidden = false;
          text.focus();
        }
      } catch (e) { toast(e.message || 'La trascrizione non è riuscita: scrivi pure a mano.', 'err'); }
      rec = null;
      set('', 'Detta');
    };
    rec.start();
    clock();
    tick = setInterval(clock, 250);
  });
  const stop = () => { alive = false; clearInterval(tick); if (rec && rec.state === 'recording') rec.stop(); };
  return { btn, done, stop };
}
const fmtDay = iso => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };

const outcomePill = f => {
  const [label, cls] = OUTCOME[f.outcome] || OUTCOME.da_valutare;
  return h('span.pill', { class: cls }, h('span.dot'), label);
};
const ticketLink = (f, text) => (f.linear_url
  ? h('a.fb-ticket', { href: f.linear_url, target: '_blank', rel: 'noopener', on: { click: e => e.stopPropagation(), keydown: e => e.stopPropagation() } },
    text || `${f.linear_identifier} ↗`)
  : f.linear_identifier ? h('span', f.linear_identifier) : null);

// Tipo, testo e foto: la stessa parte della finestra per un feedback nuovo e per la modifica.
// existing: foto già salvate { id, name, src }; le nuove si scelgono o si incollano.
function feedbackForm({ kind: startKind = 'tecnico', body = '', existing = [], placeholder = 'Racconta cosa è successo o cosa cambieresti.' } = {}) {
  let kind = startKind;
  const images = existing.map(i => ({ ...i, kept: true })); // { id, name, src, kept } oppure { name, mime, dataUrl }

  const hint = h('p.fb-hint');
  const kindBtns = KINDS.map(([k, label]) => h('button.fb-kind', { type: 'button', role: 'radio', 'data-k': k, on: { click: () => setKind(k) } }, label));
  function setKind(k) {
    kind = k;
    for (const b of kindBtns) { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
    hint.textContent = KINDS.find(x => x[0] === k)[2];
  }
  const kinds = h('div.fb-kinds', { role: 'radiogroup', 'aria-label': 'Tipo di feedback', on: { keydown: e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = KINDS[(KINDS.findIndex(x => x[0] === kind) + 1) % KINDS.length][0];
    setKind(next);
    kindBtns.find(b => b.dataset.k === next).focus();
  } } }, kindBtns);
  setKind(kind);

  const text = h('textarea.input', { rows: 5, maxlength: 5000, autofocus: true, placeholder, 'aria-label': 'Cosa succede?' });
  text.value = body;
  const dictate = dictateButton(text);
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true });
  const thumbs = h('div.fb-thumbs');
  const attach = h('button.btn.btn-ghost.btn-sm.fb-attach', { type: 'button', on: { click: () => file.click() } },
    icon('camera', { size: 16 }), h('span', 'Aggiungi una foto dello schermo'));
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const attachHelp = h('span.small.muted', { hidden: isMobile() }, `— o incollala con ${mac ? 'Cmd+V' : 'Ctrl+V'}`);

  async function addFiles(list) {
    for (const f of list) {
      if (images.length >= MAX_IMAGES) { toast(`Puoi aggiungere al massimo ${MAX_IMAGES} foto`, 'err'); break; }
      if (!EXT[f.type]) { toast('La foto dev\'essere un\'immagine PNG, JPG, WebP o GIF', 'err'); continue; }
      if (f.size > MAX_BYTES) { toast('Ogni foto può essere al massimo di 5 MB', 'err'); continue; }
      const n = images.length + 1;
      const name = f.name && f.name !== 'image.png' ? f.name : `foto-schermo${n > 1 ? `-${n}` : ''}.${EXT[f.type]}`;
      images.push({ name, mime: f.type, dataUrl: await readDataUrl(f) });
    }
    drawThumbs();
  }
  function drawThumbs() {
    fill(thumbs, images.map((img, i) => h('figure.fb-thumb',
      h('img', { src: img.kept ? img.src : img.dataUrl, alt: `Foto dello schermo ${i + 1}` }),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: () => { images.splice(i, 1); drawThumbs(); text.dispatchEvent(new Event('input', { bubbles: true })); } } }, 'Togli'))));
    attach.hidden = images.length >= MAX_IMAGES;
    attachHelp.hidden = isMobile() || images.length >= MAX_IMAGES;
  }
  file.addEventListener('change', () => { addFiles([...file.files]); file.value = ''; });
  drawThumbs();

  // Ctrl+V con un'immagine negli appunti (Win+Maiusc+S, Stamp): si aggiunge come una foto scelta.
  // Il testo incollato nella casella resta testo.
  function onPaste(e) {
    const items = [...(e.clipboardData?.items || [])];
    const imgs = items.filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
    if (!imgs.length) return;
    const hasText = items.some(i => i.kind === 'string' && i.type === 'text/plain');
    if (hasText && e.target === text) return;
    e.preventDefault();
    addFiles(imgs);
  }
  document.addEventListener('paste', onPaste);

  return {
    el: [kinds, hint, h('div.field.fb-say', h('div.fb-say-head', h('span', 'Cosa succede?'), dictate?.btn), text, dictate?.done), h('div.fb-attach-row', attach, attachHelp, file), thumbs],
    text,
    values: () => ({
      kind, body: text.value.trim(),
      keep: images.filter(i => i.kept).map(i => i.id),
      images: images.filter(i => !i.kept).map(i => ({ name: i.name, mime: i.mime, base64: i.dataUrl.split(',')[1] })),
    }),
    destroy: () => { document.removeEventListener('paste', onPaste); dictate?.stop(); },
  };
}

// ALM2-141: chi la apre può darle già il tipo e il testo (es. «Segnala che è sbagliato» nella scheda di Alma Strategy)
export function openFeedback({ kind = 'tecnico', body = '' } = {}) {
  const page = currentPage();
  const form = feedbackForm({ kind: KINDS.some(x => x[0] === kind) ? kind : 'tecnico', body });
  const send = h('button.btn.btn-primary', { type: 'button', on: { click: submit } }, 'Invia feedback');
  const m = modal({
    title: h('div.fb-head', h('h2', 'Feedback su Alma Space'),
      h('p.fb-sub', 'Per un problema del computer o del telefono c\'è «Segnala un problema» in Alma IT.')),
    body: h('div.fb-form', form.el, h('p.small.muted.fb-note', 'Pagina e dispositivo li aggiungiamo noi.')),
    left: [h('a.btn.btn-ghost.btn-sm', { href: '#/feedback' }, 'Vedi i miei feedback')],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), send],
    onClose: form.destroy,
  });
  m.box.classList.add('fb-modal');

  async function submit() {
    const { kind, body, images } = form.values();
    if (body.length < 5) { toast('Scrivi in qualche parola cosa succede', 'err'); form.text.focus(); return; }
    send.disabled = true;
    send.textContent = 'Invio…';
    try {
      const r = await post('/api/feedback', { kind, body, page, images });
      m.close();
      toast(r.identifier
        ? `Grazie, feedback ricevuto — è il ticket ${r.identifier}. Quando Dante lo guarda ti arriva una notifica con l'esito.`
        : 'Grazie, feedback ricevuto — lo mandiamo a Dante appena possibile. Quando lo guarda ti arriva una notifica con l\'esito.', 'ok', 8000);
      document.dispatchEvent(new CustomEvent('feedback-sent'));
    } catch {
      send.disabled = false;
      send.textContent = 'Invia feedback';
    }
  }
}

const changed = () => document.dispatchEvent(new CustomEvent('feedback-sent'));

// Modifica (solo «Da valutare»): la stessa finestra dell'invio, già compilata
function openEdit(f, onDone) {
  const form = feedbackForm({ kind: f.kind, body: f.body,
    existing: f.images.map(i => ({ id: i.id, name: i.name, src: `/api/feedback/${f.id}/images/${i.id}` })) });
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: submit } }, 'Salva le modifiche');
  const m = modal({
    title: h('div.fb-head', h('h2.fb-title', 'Modifica il ', h('b', 'feedback')),
      h('p.fb-sub', `Mandato il ${fmtFull(f.created_at).slice(0, 10)}${f.linear_identifier ? ` · ticket ${f.linear_identifier}` : ''}`)),
    body: h('div.fb-form', form.el,
      f.photos_on_ticket ? h('p.small.muted.fb-note', 'Le foto che avevi mandato restano sul ticket.') : null,
      h('p.small.muted.fb-note', f.linear_identifier
        ? 'Aggiorniamo anche il ticket su Linear e lasciamo un commento, così Dante vede che l\'hai cambiato.'
        : 'Lo mandiamo a Dante già modificato.')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
    onClose: form.destroy,
  });
  m.box.classList.add('fb-modal');

  async function submit() {
    const vals = form.values();
    if (vals.body.length < 5) { toast('Scrivi in qualche parola cosa succede', 'err'); form.text.focus(); return; }
    save.disabled = true;
    save.textContent = 'Salvo…';
    try {
      const r = await patch(`/api/feedback/${f.id}`, vals);
      m.close();
      toast(r.synced ? `Salvato. Il ticket ${r.identifier} è aggiornato.`
        : r.identifier ? 'Salvato: aggiorniamo il ticket appena possibile.' : 'Salvato.', 'ok', 5000);
      changed();
      onDone?.();
    } catch {
      save.disabled = false;
      save.textContent = 'Salva le modifiche';
    }
  }
}

// Ritira (solo «Da valutare»): conferma con un motivo facoltativo
function openWithdraw(f, onDone) {
  const reason = h('input.input', { type: 'text', maxlength: 300, placeholder: 'Es. si è risolto da solo' });
  const go = h('button.btn.fb-danger', { type: 'button', on: { click: submit } }, 'Ritira il feedback');
  const m = modal({
    title: h('h2.fb-title', 'Ritirare il ', h('b', 'feedback'), '?'),
    body: h('div.fb-form',
      h('p.fb-lead', `Dante non lo valuterà più${f.linear_identifier ? ` e il ticket ${f.linear_identifier} si chiude` : ''}. Resta nel tuo elenco come «Ritirato».`),
      h('label.field.fb-field', h('span', 'Perché lo ritiri? (facoltativo)'), reason)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), go],
  });
  m.box.classList.add('fb-modal', 'fb-modal-sm');
  reason.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  async function submit() {
    go.disabled = true;
    try {
      await post(`/api/feedback/${f.id}/withdraw`, { reason: reason.value.trim() });
      m.close();
      toast('Feedback ritirato.');
      changed();
      onDone?.();
    } catch { go.disabled = false; }
  }
}

// La scheda: testo intero, foto, da dove, esito con motivo, ticket; poi Modifica/Ritira oppure le note
export async function openDetail(id, { onClose } = {}) {
  let f;
  try { ({ feedback: f } = await get(`/api/feedback/${id}`)); } catch { onClose?.(); return; }
  const evaluated = f.outcome !== 'da_valutare';
  const offLinear = f.outcome === 'ritirato' && !f.linear_url; // ritirato prima di arrivare su Linear: niente ticket né note

  const reasonBox = f.outcome === 'non_accolto' ? h('div.fb-box', h('b', 'Motivo: '), f.outcome_reason || 'non indicato')
    : f.outcome === 'doppione' && f.outcome_reason ? h('div.fb-box', f.outcome_reason)
      : f.outcome === 'ritirato' ? h('div.fb-box', h('b', 'Ritirato da te'), f.withdrawn_at ? ` il ${fmtFull(f.withdrawn_at).slice(0, 10)}` : '',
        f.outcome_reason ? ` — ${f.outcome_reason}` : '') : null;
  const photos = f.images.length ? h('div.fb-photos', f.images.map((img, i) => h('a.fb-photo', { href: `/api/feedback/${f.id}/images/${img.id}`, target: '_blank', rel: 'noopener' },
    h('img', { src: `/api/feedback/${f.id}/images/${img.id}`, alt: `Foto dello schermo ${i + 1}`, loading: 'lazy' })))) : null;
  const facts = h('dl.fb-facts',
    h('dt', 'Mandato da'), h('dd', f.page || 'non indicato'),
    h('dt', 'Dispositivo'), h('dd', f.device),
    h('dt', 'Ticket'), h('dd', f.linear_url ? ticketLink(f, `${f.linear_identifier} su Linear ↗`) : offLinear ? 'nessuno: l\'hai ritirato prima dell\'invio' : 'lo mandiamo a Linear appena possibile'));

  const notesList = h('div.fb-notes');
  const drawNotes = () => fill(notesList, f.notes.length ? [h('div.fb-label', 'Le tue note'),
    ...f.notes.map(n => h('div.fb-note-item', n.body, h('span.t-meta', ` · ${fmtDate(n.created_at)} ${fmtFull(n.created_at).slice(11)}`)))] : []);
  drawNotes();
  const note = h('textarea.input', { rows: 2, maxlength: 2000, placeholder: 'Arriva a Dante come commento sul ticket' });

  const close = () => m.close();
  const actions = offLinear ? [h('button.btn', { type: 'button', on: { click: close } }, 'Chiudi')] : evaluated
    ? [h('button.btn', { type: 'button', on: { click: close } }, 'Chiudi'),
      h('button.btn.btn-primary', { type: 'button', on: { click: sendNote } }, 'Manda la nota')]
    : [h('button.btn', { type: 'button', on: { click: close } }, 'Chiudi'),
      h('button.btn.btn-primary', { type: 'button', on: { click: () => { m.close(); openEdit(f, () => openDetail(id, { onClose })); } } }, 'Modifica')];
  const left = evaluated
    ? [h('span.small.muted.fb-left-note', f.outcome === 'ritirato' ? 'Ritirato: non si modifica più.' : 'Valutato: non si modifica più.')]
    : [h('button.btn.btn-ghost.fb-withdraw', { type: 'button', on: { click: () => { m.close(); openWithdraw(f, () => openDetail(id, { onClose })); } } }, 'Ritira')];

  const m = modal({
    title: h('div.fb-head.fb-detail-head',
      h('div.fb-head-row', h('h2.fb-title', 'Il tuo ', h('b', 'feedback')), outcomePill(f)),
      h('p.fb-sub', `${fmtFull(f.created_at)} · ${KIND_LABEL[f.kind]}${f.edited_at ? ` · modificato il ${fmtFull(f.edited_at).slice(0, 10)}` : ''}`)),
    body: h('div.fb-detail',
      reasonBox,
      h('p.fb-full', f.body),
      photos,
      f.photos_on_ticket ? h('p.small.muted.fb-note', f.linear_url ? h('span', 'Le foto di questo feedback, se ce n\'erano, sono sul ', ticketLink(f, 'ticket ↗'), '.') : null) : null,
      facts,
      evaluated ? notesList : h('p.small.muted.fb-note', 'Finché Dante non lo valuta puoi cambiarlo o ritirarlo.'),
      evaluated && !offLinear ? h('label.field.fb-field', h('span', 'Aggiungi una nota'), note) : null),
    left, actions,
    onClose: () => onClose?.(),
  });
  m.box.classList.add('fb-modal', 'fb-modal-detail');

  async function sendNote() {
    const body = note.value.trim();
    if (body.length < 2) { toast('Scrivi la nota', 'err'); note.focus(); return; }
    try {
      const r = await post(`/api/feedback/${f.id}/notes`, { body });
      f.notes.push(r.note);
      note.value = '';
      drawNotes();
      toast(r.synced ? 'Nota mandata a Dante.' : 'Nota salvata: la mandiamo appena possibile.');
    } catch { /* l'errore lo mostra api.js */ }
  }
}

// «I miei feedback»: data, tipo, testo, esito (con il motivo se non accolto) e ticket; ogni riga apre la scheda
export async function feedbackView(view, parts = []) {
  fill(view, loading());
  // la scheda aperta da una notifica (#/feedback/12): chiudendola si torna all'elenco
  const open = id => openDetail(id, { onClose: () => { if (/^#\/feedback\/\d+/.test(location.hash)) history.replaceState(null, '', '#/feedback'); } });
  const draw = async () => {
    const { feedback } = await get('/api/feedback/mine');
    const reason = f => (f.outcome === 'non_accolto' && f.outcome_reason ? h('div.t-meta.fb-reason', `Motivo: ${f.outcome_reason}`)
      : f.outcome === 'doppione' && f.outcome_reason ? h('div.t-meta.fb-reason', f.outcome_reason)
        : f.outcome === 'ritirato' && f.withdrawn_at ? h('div.t-meta.fb-reason', `da te il ${fmtDay(f.withdrawn_at)}`) : null);
    const photos = f => (f.images ? `${f.images} foto` : '');
    const rowKeys = f => e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(f.id); } };
    const empty = h('div.empty', 'Non hai ancora mandato feedback. ',
      isMobile() ? 'Lo trovi in Io › Feedback su Alma Space.' : 'Usa «Feedback su Alma Space» in fondo alla barra laterale.');
    const list = !feedback.length ? empty : isMobile()
      ? h('div.fb-cards', feedback.map(f => h('article.card.fb-card', { tabindex: 0, role: 'button', 'aria-label': `Apri il feedback del ${fmtDate(f.created_at, { year: true })}`,
        class: f.outcome === 'ritirato' ? 'fb-off' : '', on: { click: () => open(f.id), keydown: rowKeys(f) } },
        h('div.fb-card-top', h('span.t-meta', `${fmtDate(f.created_at, { year: true })} · ${f.kind === 'procedura' ? 'Suggerimento' : KIND_LABEL[f.kind]}`), outcomePill(f)),
        h('p.fb-text.fb-text-3', f.body), reason(f),
        h('div.fb-card-foot', h('span.t-meta', [f.linear_identifier, photos(f)].filter(Boolean).join(' · ')), h('span.fb-open', 'Apri ›')))))
      : h('div.table-wrap', h('table.list.fb-table',
        h('thead', h('tr', ['Data', 'Tipo', 'Cosa hai scritto', 'Esito', 'Ticket', ''].map(t => h('th', t)))),
        h('tbody', feedback.map(f => h('tr.fb-row', { tabindex: 0, 'aria-label': `Apri il feedback del ${fmtDate(f.created_at, { year: true })}`,
          class: f.outcome === 'ritirato' ? 'fb-off' : '', on: { click: () => open(f.id), keydown: rowKeys(f) } },
          h('td.t-meta', { style: { whiteSpace: 'nowrap' } }, fmtDate(f.created_at, { year: true })),
          h('td.fb-kind-cell', KIND_LABEL[f.kind]),
          h('td.fb-cell', h('div.fb-text', f.body), f.images ? h('div.t-meta.fb-photos-count', photos(f)) : null),
          h('td', outcomePill(f), reason(f)),
          h('td.t-meta', ticketLink(f) || '—'),
          h('td.fb-chev', icon('chevron-right', { size: 18 })))))));
    fill(view, h('div.narrow.fb-page',
      h('div.page-head', h('div', h('h1', 'I miei feedback'), h('p.sub', 'Quello che hai segnalato su Alma Space e com\'è andata. Apri una riga per vederla tutta.')),
        h('button.btn.btn-primary', { type: 'button', on: { click: openFeedback } }, 'Nuovo feedback')),
      h('div.card', list)));
  };
  await draw();
  if (/^\d+$/.test(parts[1] || '')) open(Number(parts[1]));
  const again = () => { if (location.hash.startsWith('#/feedback')) draw(); };
  document.addEventListener('feedback-sent', again);
  return () => document.removeEventListener('feedback-sent', again);
}
