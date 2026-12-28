// Alma Agorà · Eventi interni (ALM2-102, proposta di Vittoria Marinelli; tavole F3/F4 approvate da Dante il 30/11/2026;
// pagina dell'evento e finestra di modifica dalle tavole p-evento e p-evento-edit approvate il 01/12/2026).
// «#/eventi»: i prossimi in schede con la copertina, sotto i passati. «#/eventi/:id»: l'evento a tutta pagina con la
// copertina, il conto alla rovescia, «Vengo / Non vengo / +1 ospite / Aggiungi al mio Outlook», a sinistra programma,
// le tue scelte, domande e messaggi, l'album; a destra chi viene (con lista d'attesa e totali), il biglietto con il QR,
// dove, i promemoria. «#/eventi/:id/checkin/:token»: chi organizza inquadra il QR all'ingresso e segna chi è entrato.
import { h, fill, avatar, loading, modal, toast, confirmDialog, isMobile } from './ui.js';
import { get, post, patch, put, del } from './api.js';
import { store, userById } from './store.js';
import { icon } from './icons.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';
import { eventiTabs } from './agora-solidale.js'; // ALM2-127

const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const ic = (n, s = 16) => icon(n, { size: s });
const nameOf = id => userById(id)?.name || 'Ex collega';
const firstName = id => nameOf(id).split(' ')[0];
const dm = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const longDay = d => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const dayMonth = d => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
const hours = e => (e.starts_time ? (e.ends_time ? `${e.starts_time}–${e.ends_time}` : e.starts_time) : '');
const badge = (d, cls = '') => h('span.ev-day', { class: cls }, h('b', String(Number(d.slice(8, 10)))), h('span', MESI[Number(d.slice(5, 7)) - 1]));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cap1 = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const daysTo = d => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${todayStr()}T12:00:00Z`)) / 86400000);
const placeLabel = e => (e.place_kind === 'online' ? 'Online su Teams' : e.place || (e.place_kind === 'sede' ? 'Sede Almacis' : ''));
const whereLine = e => [placeLabel(e), e.place_kind !== 'online' && e.address ? e.address.split(',').pop().trim() : ''].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');
// titolo con l'ultima parola in grassetto, come nelle tavole («Festa di **Natale**»)
const boldLast = t => { const w = String(t).trim().split(/\s+/); return w.length > 1 ? [`${w.slice(0, -1).join(' ')} `, h('strong', w.at(-1))] : [h('strong', t)]; };

function countdown(e) {
  const n = daysTo(e.starts_on);
  if (n < 0) return 'Si è svolto';
  if (n === 0) return 'È oggi';
  if (n === 1) return 'È domani';
  return `Mancano ${n} giorni`;
}

// riga di stato sotto il titolo (elenco e carta del telefono)
export function statusLine(e) {
  if (e.my_answer === 'attesa') return h('span', h('span.ev-wait', 'sei in lista d\'attesa'), e.capacity ? ` · ${e.going + e.guests} su ${e.capacity}` : '');
  if (e.my_answer === null && e.rsvp_open) {
    return h('span', e.capacity ? `${e.going + e.guests} su ${e.capacity} · ` : `${plural(e.going, 'viene', 'vengono')} · `, h('span.ev-todo', 'tu non hai risposto'));
  }
  const mine = e.my_answer === 'si' ? ' · vieni anche tu' : e.my_answer === 'no' ? ' · non vieni' : '';
  return h('span', { class: e.my_answer === 'si' || !e.capacity ? 'ev-ok' : '' },
    e.capacity ? `${e.going + e.guests} su ${e.capacity}` : plural(e.going, 'viene', 'vengono'),
    e.rsvp_by && e.rsvp_open ? ` · adesioni entro il ${dm(e.rsvp_by)}` : '', mine);
}

// «Vengo / Non vengo / +1 ospite»: risponde e ridisegna (usata anche dalla carta in Alma Space sul telefono)
export async function answer(e, ans, guests = 0) {
  try {
    const r = await put(`/api/eventi/${e.id}/risposta`, { answer: ans, guests });
    toast(r.my_answer === 'attesa' ? 'Posti finiti: sei in lista d\'attesa, ti avviso se si libera un posto'
      : ans === 'si' ? (guests ? 'Ci sei, con un ospite' : 'Ci sei') : ans === 'no' ? 'Segnato: non vieni' : 'Risposta tolta');
    return r;
  } catch { return null; }
}

export function rsvpButtons(e, onDone, { compact = false } = {}) {
  const going = e.my_answer === 'si' || e.my_answer === 'attesa';
  const b = (label, cls, on, ans, guests) => h(`button.ev-btn${cls}`, { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(Boolean(on)),
    on: { click: async () => { const r = await answer(e, on && ans !== 'si-g' ? null : ans === 'si-g' ? 'si' : ans, guests); if (r) onDone(r); } } },
    on ? ic(e.my_answer === 'attesa' && ans === 'si' ? 'hourglass' : 'check', 15) : null, label);
  return h('div.ev-btns',
    b(e.my_answer === 'attesa' ? 'In lista d\'attesa' : 'Vengo', '.ev-yes', going, 'si', e.my_guests || 0),
    b('Non vengo', '', e.my_answer === 'no', 'no', 0),
    !compact && e.guests_allowed ? b('+1 ospite', '', going && e.my_guests > 0, 'si-g', going && e.my_guests > 0 ? 0 : 1) : null);
}

// «Aggiungi al mio Outlook»: nel calendario di Microsoft 365; se Outlook non risponde, il file .ics
async function addToOutlook(e) {
  const start = e.starts_time ? `${e.starts_on}T${e.starts_time}:00` : e.starts_on;
  let end;
  if (e.starts_time) {
    const [hh, mm] = (e.ends_time || e.starts_time).split(':').map(Number);
    const m = Math.min(23 * 60 + 59, hh * 60 + mm + (e.ends_time ? 0 : 120));
    end = `${e.starts_on}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`;
  } else {
    const d = new Date(`${e.starts_on}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
    end = d.toISOString().slice(0, 10);
  }
  const where = e.place_kind === 'online' ? 'Microsoft Teams' : [e.place, e.address].filter(Boolean).join(', ');
  const body = `${e.description ? `${e.description}\n\n` : ''}${e.online_url ? `Teams: ${e.online_url}\n` : ''}${window.location.origin}/app#/eventi/${e.id}`;
  try {
    await post('/api/calendar/events', { title: e.title, start, end, allDay: !e.starts_time, location: where, body }, { quiet: true });
    toast('Aggiunto al tuo calendario di Outlook');
  } catch {
    window.location.href = `/api/eventi/${e.id}/ics`;
    toast('Outlook non risponde: ti scarico l\'evento da aprire nel calendario');
  }
}

// ── crea o modifica l'evento (tavola p-evento-edit): copertina con il titolo sopra, 4 passi, anteprima a destra ──
const STEPS = ['Quando e dove', 'Adesioni', 'Programma e domande', 'Promemoria'];
const KINDS = [['scelta', 'Scelta'], ['si_no', 'Sì o no'], ['testo', 'Testo libero']];

function openEditor(ev, onSaved) {
  const s = {
    title: ev?.title || '', starts_on: ev?.starts_on || '', starts_time: ev?.starts_time || '', ends_time: ev?.ends_time || '',
    place_kind: ev?.place_kind || 'posto', place: ev?.place || '', address: ev?.address || '', online_url: ev?.online_url || '',
    description: ev?.description || '', rsvp_by: ev?.rsvp_by || '', capacity: ev?.capacity ?? '', guests_allowed: ev ? ev.guests_allowed : true,
    remind_noreply_days: ev ? ev.remind_noreply_days : 3, remind_going_days: ev ? ev.remind_going_days : 1,
    cover_media_id: ev?.cover_media_id || null, coverUrl: ev?.cover_media_id ? mediaUrl(ev.cover_media_id) : null,
    program: (ev?.program || []).map(p => ({ ...p })), questions: (ev?.questions || []).map(q => ({ id: q.id, kind: q.kind, label: q.label, options: [...(q.options || [])] })),
  };
  let step = 0, uploading = false;

  const titleIn = h('input.eve-title', { value: s.title, maxLength: 160, placeholder: 'Titolo dell\'evento', 'aria-label': 'Titolo dell\'evento', autofocus: !ev });
  titleIn.addEventListener('input', () => { s.title = titleIn.value; drawPreview(); });
  const coverImg = h('img.eve-cover-img', { alt: '' });
  const coverBtn = h('button.eve-cover-btn', { type: 'button', on: { click: pickCover } });
  const coverOff = h('button.eve-cover-off', { type: 'button', on: { click: () => { s.cover_media_id = null; s.coverUrl = null; drawCover(); drawPreview(); } } }, 'Togli');
  const cover = h('div.eve-cover', coverImg, h('span.eve-cover-shade'),
    h('span.eve-cover-tag', ev ? 'MODIFICA L\'EVENTO' : 'NUOVO EVENTO'), titleIn,
    h('span.eve-cover-acts', coverOff, coverBtn),
    h('button.eve-x', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => m.close() } }, ic('x', 18)));
  function drawCover() {
    coverImg.hidden = !s.coverUrl;
    if (s.coverUrl) coverImg.src = s.coverUrl;
    coverBtn.textContent = uploading ? 'Carico…' : s.coverUrl ? 'Cambia la copertina' : 'Metti una copertina';
    coverOff.hidden = !s.coverUrl;
  }
  async function pickCover() {
    const [file] = await pickImages();
    if (!file) return;
    uploading = true; s.coverUrl = URL.createObjectURL(file); drawCover(); drawPreview();
    try { s.cover_media_id = (await uploadImage(file, { max: 2000 })).id; } catch (err) { toast(err.message, 'err'); s.coverUrl = ev?.cover_media_id ? mediaUrl(ev.cover_media_id) : null; }
    uploading = false; drawCover();
  }

  const nav = h('nav.eve-steps', { 'aria-label': 'Passi' });
  const pane = h('div.eve-pane');
  const preview = h('div.eve-prev-card');
  const foot = h('span.eve-foot');
  const nextBtn = h('button.btn', { type: 'button', on: { click: () => go(step + 1) } });
  const saveBtn = h('button.btn.btn-primary', { type: 'button', on: { click: save } }, ev ? 'Salva' : 'Crea l\'evento');

  const label = t => h('span.eve-lbl', t);
  const box = (small, el) => h('label.eve-box', h('small', small), el);
  const bind = (el, key, fn = x => x) => { el.addEventListener('input', () => { s[key] = fn(el.value); drawPreview(); }); return el; };
  const inp = (key, attrs = {}) => bind(h('input.eve-in', { value: s[key] ?? '', ...attrs }), key);
  const pills = (opts, value, onPick, cls = '') => h(`div.eve-pills${cls}`, { role: 'radiogroup' }, opts.map(([v, l]) => h('button.eve-pill', {
    type: 'button', role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'on' : '', on: { click: () => onPick(v) } }, l)));

  function stepWhen() {
    const where = s.place_kind === 'online'
      ? [box('Link della riunione Teams', inp('online_url', { placeholder: 'https://teams.microsoft.com/…', maxLength: 1000 }))]
      : [h('div.eve-grid2', box(s.place_kind === 'sede' ? 'Quale sede' : 'Nome del posto', inp('place', { placeholder: s.place_kind === 'sede' ? 'Sede Almacis di Pescara' : 'Es. Ex Aurum', maxLength: 160 })),
        box('Indirizzo (per la mappa e le indicazioni)', inp('address', { placeholder: 'Via, numero, città', maxLength: 200 })))];
    const descr = bind(h('textarea.eve-in.eve-descr', { rows: 3, maxLength: 4000, placeholder: 'Cosa si fa, cosa portare, com\'è vestirsi…' }, s.description), 'description');
    return [
      label('QUANDO'),
      h('div.eve-grid3', box('Giorno', inp('starts_on', { type: 'date' })), box('Dalle', inp('starts_time', { type: 'time' })), box('Alle · facoltativo', inp('ends_time', { type: 'time' }))),
      label('DOVE'),
      pills([['posto', 'In un posto'], ['online', 'Online su Teams'], ['sede', 'In sede Almacis']], s.place_kind, k => {
        s.place_kind = k;
        if (k === 'sede' && !s.place) s.place = 'Sede Almacis';
        draw();
      }),
      ...where,
      label('DESCRIZIONE'), descr,
    ];
  }
  function stepRsvp() {
    const guests = h('input', { type: 'checkbox', checked: s.guests_allowed, on: { change: e => { s.guests_allowed = e.target.checked; drawPreview(); } } });
    return [
      label('ADESIONI'),
      h('div.eve-grid2', box('Si risponde entro', inp('rsvp_by', { type: 'date' })), box('Posti', inp('capacity', { type: 'number', min: 1, max: 5000, placeholder: 'Senza limite' }))),
      h('p.eve-hint', 'Vuoto = si risponde fino al giorno dell\'evento. Quando i posti finiscono, «Vengo» mette in lista d\'attesa: appena si libera un posto entra il primo della fila e riceve un avviso.'),
      h('label.eve-check', guests, h('span', h('strong', 'Si possono portare ospiti'), h('small', '«+1 ospite» accanto a «Vengo»; gli ospiti contano nei posti'))),
    ];
  }
  function stepProgram() {
    const row = (p, i) => h('div.eve-prog',
      h('input.eve-in.eve-prog-t', { type: 'time', value: p.time || '', 'aria-label': 'Ora', on: { input: e => { p.time = e.target.value; } } }),
      h('input.eve-in', { value: p.title, placeholder: 'Cosa (es. Aperitivo di benvenuto)', maxLength: 120, 'aria-label': 'Cosa', on: { input: e => { p.title = e.target.value; } } }),
      h('input.eve-in', { value: p.note || '', placeholder: 'Nota (facoltativa)', maxLength: 200, 'aria-label': 'Nota', on: { input: e => { p.note = e.target.value; } } }),
      h('button.eve-del', { type: 'button', 'aria-label': 'Togli la tappa', on: { click: () => { s.program.splice(i, 1); draw(); } } }, ic('trash', 15)));
    const qrow = (q, i) => h('div.eve-q',
      h('div.eve-q-top',
        pills(KINDS, q.kind, k => { q.kind = k; if (k === 'scelta' && q.options.length < 2) q.options = ['', '']; draw(); }, '.sm'),
        h('button.eve-del', { type: 'button', 'aria-label': 'Togli la domanda', on: { click: () => { s.questions.splice(i, 1); draw(); } } }, ic('trash', 15))),
      h('input.eve-in', { value: q.label, placeholder: q.kind === 'scelta' ? 'Es. Menù' : q.kind === 'si_no' ? 'Es. Ti serve la navetta da Chieti?' : 'Es. Intolleranze o allergie', maxLength: 80, 'aria-label': 'Domanda', on: { input: e => { q.label = e.target.value; } } }),
      q.kind === 'scelta' ? h('div.eve-opts', q.options.map((o, j) => h('span.eve-opt',
        h('input', { value: o, placeholder: `Risposta ${j + 1}`, maxLength: 40, 'aria-label': `Risposta ${j + 1}`, on: { input: e => { q.options[j] = e.target.value; } } }),
        q.options.length > 2 ? h('button', { type: 'button', 'aria-label': 'Togli la risposta', on: { click: () => { q.options.splice(j, 1); draw(); } } }, ic('x', 13)) : null)),
      q.options.length < 8 ? h('button.eve-add-opt', { type: 'button', on: { click: () => { q.options.push(''); draw(); } } }, ic('plus', 13), 'Risposta') : null) : null);
    return [
      label('PROGRAMMA DELLA GIORNATA'),
      s.program.length ? s.program.map(row) : h('p.eve-hint', 'Le tappe della giornata: ora e cosa si fa. Compaiono come una linea del tempo nella pagina dell\'evento.'),
      s.program.length < 20 ? h('button.eve-add', { type: 'button', on: { click: () => { s.program.push({ time: '', title: '', note: '' }); draw(); pane.querySelector('.eve-prog:last-of-type input:nth-child(2)')?.focus(); } } }, ic('plus', 15), 'Aggiungi una tappa') : null,
      label('DOMANDE A CHI ADERISCE'),
      s.questions.length ? s.questions.map(qrow) : h('p.eve-hint', 'Chi dice «Vengo» risponde: una scelta (Carne / Pesce), un sì o no (Navetta), un testo (Intolleranze). Tu vedi i totali e le trovi in Esporta.'),
      s.questions.length < 8 ? h('button.eve-add', { type: 'button', on: { click: () => { s.questions.push({ kind: 'scelta', label: '', options: ['', ''] }); draw(); } } }, ic('plus', 15), 'Aggiungi una domanda') : null,
    ];
  }
  function stepRemind() {
    const days = (key, opts) => pills(opts.map(([v, l]) => [String(v), l]), String(s[key]), v => { s[key] = v === 'null' ? null : Number(v); draw(); });
    return [
      label('PROMEMORIA AUTOMATICI'),
      h('div.eve-rem', h('strong', 'A chi non ha ancora risposto'), h('small', 'prima della chiusura delle adesioni'),
        days('remind_noreply_days', [[null, 'Nessuno'], [1, '1 giorno prima'], [2, '2 giorni'], [3, '3 giorni'], [5, '5 giorni'], [7, '7 giorni']])),
      h('div.eve-rem', h('strong', 'A chi viene'), h('small', 'prima dell\'evento'),
        days('remind_going_days', [[null, 'Nessuno'], [0, 'Il giorno stesso'], [1, '1 giorno prima'], [2, '2 giorni'], [3, '3 giorni'], [7, '7 giorni']])),
      h('p.eve-hint', 'Avviso in Alma e sul telefono; email a chi la vuole (Profilo → Notifiche). Ognuno lo riceve una volta sola; se sposti la data, ripartono.'),
    ];
  }

  function drawPreview() {
    const d = s.starts_on;
    fill(preview,
      h('span.eve-prev-img', s.coverUrl ? h('img', { src: s.coverUrl, alt: '' }) : null),
      h('span.eve-prev-b', d ? badge(d, 'or') : h('span.ev-day.or', h('b', '—')),
        h('span.eve-prev-t', h('strong', s.title.trim() || 'Titolo dell\'evento'), h('small', [s.starts_time, placeLabel(s)].filter(Boolean).join(' · ') || 'Giorno, ora e posto'))),
      h('span.eve-prev-btns', h('span.yes', 'Vengo'), h('span', 'Non vengo')));
  }
  function draw() {
    fill(nav, STEPS.map((t, i) => h('button.eve-step', { type: 'button', class: i === step ? 'on' : '', 'aria-current': i === step ? 'step' : null, on: { click: () => go(i) } }, `${i + 1} · ${t}`)));
    fill(pane, [stepWhen, stepRsvp, stepProgram, stepRemind][step]());
    foot.textContent = `Passo ${step + 1} di 4 · si può salvare da ogni passo`;
    nextBtn.hidden = step === 3;
    nextBtn.textContent = step < 3 ? `Avanti: ${STEPS[step + 1]} →` : '';
    drawPreview();
  }
  function go(i) { step = Math.max(0, Math.min(3, i)); draw(); pane.scrollTop = 0; }

  async function save() {
    if (!s.title.trim()) { toast('Dai un titolo all\'evento', 'err'); titleIn.focus(); return; }
    if (!s.starts_on) { toast('Scegli il giorno', 'err'); go(0); return; }
    if (uploading) { toast('Aspetta: sto caricando la copertina', 'err'); return; }
    const program = s.program.filter(p => p.title.trim() || p.time).map(p => ({ time: p.time || '', title: p.title.trim(), note: (p.note || '').trim() }));
    if (program.some(p => !p.title)) { toast('Scrivi cosa si fa in ogni tappa del programma', 'err'); go(2); return; }
    const questions = s.questions.filter(q => q.label.trim()).map(q => ({ id: q.id, kind: q.kind, label: q.label.trim(), options: q.kind === 'scelta' ? q.options.map(o => o.trim()).filter(Boolean) : [] }));
    if (questions.some(q => q.kind === 'scelta' && q.options.length < 2)) { toast('Le domande a scelta hanno almeno due risposte', 'err'); go(2); return; }
    const body = { title: s.title, starts_on: s.starts_on, starts_time: s.starts_time, ends_time: s.ends_time, place_kind: s.place_kind,
      place: s.place_kind === 'online' ? '' : s.place, address: s.place_kind === 'online' ? '' : s.address, online_url: s.place_kind === 'online' ? s.online_url : '',
      description: s.description, rsvp_by: s.rsvp_by || null, capacity: s.capacity === '' || s.capacity === null ? null : Number(s.capacity),
      guests_allowed: s.guests_allowed, remind_noreply_days: s.remind_noreply_days, remind_going_days: s.remind_going_days,
      cover_media_id: s.cover_media_id, program, questions };
    saveBtn.disabled = true;
    try {
      const r = ev ? await patch(`/api/eventi/${ev.id}`, body) : await post('/api/eventi', body);
      m.close();
      toast(ev ? 'Evento aggiornato' : 'Evento creato: ora lo vedono tutti in Alma Space');
      onSaved(r);
    } catch { saveBtn.disabled = false; }
  }

  const bodyEl = h('div.eve',
    nav,
    h('div.eve-cols', pane,
      h('aside.eve-prev', h('span.eve-prev-lbl', 'COSÌ LO VEDONO TUTTI'), preview,
        h('p.eve-prev-note', ev ? 'Salvando, chi ha già detto «Vengo» riceve un avviso se cambi giorno, ora o posto.' : 'Creato l\'evento, lo vedono tutti in Alma Space e nel calendario della Home.'))));
  const m = modal({ title: '', body: bodyEl, left: [foot], actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), nextBtn, saveBtn] });
  m.box.classList.add('eve-modal');
  fill(m.head, cover);
  drawCover();
  draw();
}

// ── chi viene, per tutti i colleghi (ALM2-188): solo i nomi di chi ha detto sì ──
function goingModal(d) {
  const m = modal({
    title: `Chi viene · ${d.title}`, wide: true,
    body: h('div.ev-people', h('div.ev-people-b',
      h('div.ev-lbl', `Vengono · ${d.going}${d.guests ? ` (+${plural(d.guests, 'ospite', 'ospiti')})` : ''}`),
      d.attendees.map(r => h('div.ev-person', avatar(userById(r.user_id) || { name: nameOf(r.user_id) }, 28), h('span', nameOf(r.user_id)), r.guests ? h('small', `+${r.guests}`) : null)))),
    actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')],
  });
}

// ── elenco completo per chi organizza ────────────────────────────────────────────────────────────────────────────
function peopleModal(d) {
  const row = (id, extra) => h('div.ev-person', avatar(userById(id) || { name: nameOf(id) }, 28), h('span', nameOf(id)), extra ? h('small', extra) : null);
  const block = (t, items) => h('div.ev-people-b', h('div.ev-lbl', t), items.length ? items : h('p.ev-hint', 'Nessuno'));
  const at = x => new Date(x).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const m = modal({
    title: `Chi viene · ${d.title}`, wide: true,
    body: h('div.ev-people',
      block(`Vengono · ${d.going}${d.guests ? ` (+${plural(d.guests, 'ospite', 'ospiti')})` : ''}`, d.people.going.map(r => row(r.user_id, [r.guests ? `+${r.guests}` : '', r.checked_in_at ? `entrato ${at(r.checked_in_at)}` : ''].filter(Boolean).join(' · ')))),
      d.people.waiting.length ? block(`In lista d'attesa · ${d.people.waiting.length}`, d.people.waiting.map((r, i) => row(r.user_id, `${i + 1}°${r.guests ? ` · +${r.guests}` : ''}`))) : null,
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

function allPhotos(d, reload) {
  const m = modal({ title: `Le foto · ${d.title}`, wide: true,
    body: h('div.ev-grid.ev-grid-all', d.photos.map(p => h('button.ev-thumb', { type: 'button', on: { click: () => { m.close(); photoModal(d, p, reload); } } }, h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' })))),
    actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')] });
}

// ── l'evento a tutta pagina (tavola p-evento) ───────────────────────────────────────────────────────────────────
const card = (title, ...kids) => h('section.evp-card', title ? h('div.evp-card-h', ...[].concat(title)) : null, ...kids);

function hero(d, reload) {
  const organizer = d.organizer_id ? nameOf(d.organizer_id) : '';
  const when = [cap1(longDay(d.starts_on)), d.starts_time ? (d.ends_time ? `${d.starts_time}–${d.ends_time}` : `dalle ${d.starts_time}`) : '', whereLine(d)].filter(Boolean).join(' · ');
  const sub = [organizer ? `Organizza ${organizer}` : '', d.rsvp_by && d.rsvp_open ? `adesioni entro il ${dayMonth(d.rsvp_by)}` : ''].filter(Boolean).join(' · ');
  const past = daysTo(d.starts_on) < 0;
  const status = d.rsvp_open ? null : h('span.evp-closed', d.my_answer === 'si' ? 'Ci sei.' : d.my_answer === 'no' ? 'Non sei venuto.' : 'Adesioni chiuse.');
  return h('section.evp-hero', { class: d.cover_id ? 'has-img' : '' },
    d.cover_id ? h('img.evp-hero-img', { src: mediaUrl(d.cover_id), alt: `Copertina di ${d.title}` }) : null,
    h('span.evp-hero-shade'),
    h('div.evp-hero-t',
      h('span.evp-tags', h('span.evp-tag', 'EVENTO AZIENDALE'), h('span.evp-tag.or', countdown(d)),
        d.my_answer === 'attesa' ? h('span.evp-tag.wait', `In lista d'attesa · ${d.waiting_position}°`) : null),
      h('h1', ...boldLast(d.title)),
      h('span.evp-when', when),
      sub ? h('span.evp-sub', sub) : null,
      h('span.evp-acts',
        d.rsvp_open ? rsvpButtons(d, () => reload()) : status,
        !past ? h('button.evp-outlook', { type: 'button', on: { click: () => addToOutlook(d) } }, ic('calendar', 16), 'Aggiungi al mio Outlook') : null)));
}

function programCard(d) {
  if (!d.program.length && !d.description) return null;
  return card([h('strong', 'Programma')],
    d.description ? h('p.evp-descr', d.description) : null,
    d.program.length ? h('div.evp-line', d.program.map((p, i) => [
      h('strong.evp-line-t', p.time || '·'),
      h('span.evp-line-dot', { class: i === d.program.length - 1 ? 'last' : '' }, h('i'), h('i')),
      h('span.evp-line-b', h('strong', p.title), p.note ? h('small', p.note) : null)])) : null);
}

function choicesCard(d) {
  if (!d.questions.length) return null;
  const can = ['si', 'attesa'].includes(d.my_answer) && d.rsvp_open;
  const send = async (q, value) => {
    try {
      const r = await put(`/api/eventi/${d.id}/scelte`, { answers: { [q.id]: value } });
      d.questions = r.questions;
      fill(el, ...choicesCard(d).childNodes);
      toast('Scelta salvata');
    } catch { /* messaggio già mostrato */ }
  };
  const item = q => {
    const opts = q.kind === 'si_no' ? [['si', 'Sì'], ['no', 'No']] : q.kind === 'scelta' ? q.options.map(o => [o, o]) : null;
    let ctl;
    if (opts) {
      ctl = h('span.evp-opts', opts.map(([v, l]) => h('button.evp-opt', { type: 'button', class: q.my_value === v ? 'on' : '', disabled: !can, 'aria-pressed': String(q.my_value === v),
        on: { click: () => send(q, q.my_value === v ? null : v) } }, l)));
    } else {
      ctl = h('input.evp-txt', { value: q.my_value || '', placeholder: 'Scrivi qui (facoltativo)', maxLength: 300, disabled: !can, 'aria-label': q.label,
        on: { change: e => send(q, e.target.value.trim() || null) } });
    }
    return h('div.evp-q', h('small', q.label), ctl);
  };
  const el = card([h('strong', 'Le tue scelte'), h('span.evp-note', can ? 'domande di chi organizza' : d.rsvp_open ? 'rispondi «Vengo» per scegliere' : 'adesioni chiuse')],
    h('div.evp-qs', d.questions.map(item)));
  return el;
}

function commentsCard(d, reload) {
  const roots = d.comments.filter(c => !c.parent_id);
  let replyTo = null;
  const input = h('input.evp-say', { placeholder: d.can_edit ? 'Scrivi un messaggio a chi viene…' : 'Scrivi una domanda a chi organizza…', maxLength: 2000, 'aria-label': 'Scrivi un messaggio' });
  const sendBtn = h('button.evp-say-go', { type: 'button', 'aria-label': 'Invia', on: { click: submit } }, ic('send', 16));
  const replying = h('span.evp-replying');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setReply(null); });
  function setReply(c) {
    replyTo = c;
    fill(replying, c ? [`Rispondi a ${firstName(c.user_id)}`, h('button', { type: 'button', on: { click: () => setReply(null) } }, ic('x', 13))] : null);
    replying.hidden = !c;
    if (c) input.focus();
  }
  async function submit() {
    const body = input.value.trim();
    if (!body) return;
    sendBtn.disabled = true;
    try { await post(`/api/eventi/${d.id}/messaggi`, { body, parent_id: replyTo?.id || null }); reload(); } catch { sendBtn.disabled = false; }
  }
  const ago = t => {
    const min = Math.round((Date.now() - new Date(t)) / 60000);
    if (min < 1) return 'ora';
    if (min < 60) return `${min} min`;
    if (min < 60 * 24) return `${Math.round(min / 60)} h`;
    return new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  };
  const msg = (c, small) => h('div.evp-msg', { class: small ? 'reply' : '' },
    avatar(userById(c.user_id) || { name: nameOf(c.user_id) }, small ? 28 : 32),
    h('div.evp-msg-b',
      h('div.evp-msg-h', h('strong', nameOf(c.user_id)), c.user_id === d.organizer_id ? h('span.evp-org', 'organizza') : null, h('small', ago(c.created_at))),
      h('p', c.body),
      h('div.evp-msg-a',
        h('button', { type: 'button', on: { click: () => setReply(c) } }, 'Rispondi'),
        c.can_delete ? h('button', { type: 'button', on: { click: async () => {
          if (!(await confirmDialog(small ? 'Togliere la risposta?' : 'Togliere il messaggio? Vanno via anche le risposte.', { ok: 'Togli', danger: true }))) return;
          await del(`/api/eventi/${d.id}/messaggi/${c.id}`); reload();
        } } }, 'Togli') : null)));
  setReply(null);
  return card([h('strong', 'Domande e messaggi'), d.comments.length ? h('span.evp-note', plural(d.comments.length, 'messaggio', 'messaggi')) : null],
    roots.length ? roots.map(c => [msg(c), d.comments.filter(r => r.parent_id === c.id).map(r => msg(r, true))]) : h('p.ev-hint', 'Nessun messaggio: chiedi pure, chi organizza riceve un avviso.'),
    h('div.evp-say-w', replying, h('div.evp-say-row', input, sendBtn)));
}

function albumCard(d, reload) {
  const shown = isMobile() ? 7 : 9;
  const tiles = d.photos_open
    ? [h('button.evp-tile.add', { type: 'button', on: { click: () => uploadPhotos(d, reload) } }, ic(isMobile() ? 'camera' : 'plus', 20), isMobile() ? 'Scatta o carica' : 'Carica le tue foto'),
      ...d.photos.slice(0, shown).map(p => h('button.evp-tile', { type: 'button', 'aria-label': `Foto di ${nameOf(p.user_id)}`, on: { click: () => photoModal(d, p, reload) } },
        h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' }))),
      d.photos.length > shown ? h('button.evp-tile.more', { type: 'button', on: { click: () => allPhotos(d, reload) } }, `+${d.photos.length - shown}`) : null]
    : [h('span.evp-tile.add.off', `Si apre il ${dayMonth(d.starts_on)}`), ...[1, 2, 3, 4].map(() => h('span.evp-tile'))];
  return card([h('strong', 'Album della serata'), d.photos.length ? h('span.evp-note', plural(d.photos.length, 'foto', 'foto')) : null],
    h('div.evp-album', tiles),
    h('p.ev-hint', d.photos_open ? 'Ognuno carica le sue; le toglie chi le ha caricate o chi organizza. Le vede solo chi è in Almacis.' : 'Dal giorno dell\'evento ognuno può caricare le sue foto.'));
}

function whoCard(d) {
  const used = d.going + d.guests;
  const others = Math.max(0, d.going - d.going_preview.length);
  const totals = d.questions.filter(q => q.kind !== 'testo' && Object.keys(q.totals || {}).length).map(q => h('span.evp-total',
    q.kind === 'si_no' ? [`${q.label} `, h('strong', String(q.totals.si || 0))]
      : q.options.filter(o => q.totals[o]).map((o, i) => [i ? ' · ' : '', `${o} `, h('strong', String(q.totals[o]))])));
  return h('section.evp-card.evp-who',
    h('div.evp-card-h', h('strong', 'Chi viene'), d.can_edit ? h('a.ev-link', { href: `/api/eventi/${d.id}/export`, download: '' }, 'Esporta') : null),
    h('span.evp-big', h('strong', String(d.going)), h('span', [d.capacity ? `su ${d.capacity} posti` : plural(d.going, 'collega', 'colleghi'), d.guests ? plural(d.guests, 'ospite', 'ospiti') : ''].filter(Boolean).join(' · '))),
    d.capacity ? h('span.evp-bar', h('i', { style: { width: `${Math.min(100, Math.round(used / d.capacity * 100))}%` } })) : null,
    d.going ? h('span.evp-faces', d.going_preview.map(id => avatar(userById(id) || { name: nameOf(id) }, 32)), others ? h('span.evp-more', `+${others}`) : null) : h('p.ev-hint', 'Ancora nessuno: rispondi per primo.'),
    h('small.evp-small', `Non vengono ${d.not_going} · non hanno risposto ${d.no_reply}`, d.capacity || d.waiting ? [' · ', h('strong.evp-waitn', `lista d'attesa ${d.waiting}`)] : null),
    totals.length ? h('span.evp-totals', totals) : null,
    d.can_edit ? h('div.evp-org-row',
      h('button.link-btn.small.ev-link', { type: 'button', on: { click: () => peopleModal(d) } }, 'Vedi l\'elenco completo'),
      d.going ? h('small', ic('scan-line', 14), `Entrati ${d.checked_in} di ${d.going}`) : null)
      : d.attendees?.length ? h('div.evp-org-row', h('button.link-btn.small.ev-link', { type: 'button', on: { click: () => goingModal(d) } }, 'Vedi chi viene')) : null);
}

function ticketCard(d) {
  if (!d.ticket) return null;
  const qr = h('span.evp-qr');
  qr.innerHTML = d.ticket.qr; // SVG fatto dal server (libreria qrcode)
  const who = `${store.me?.name?.split(' ')[0] || 'Tu'}${d.ticket.guests ? ` + ${plural(d.ticket.guests, 'ospite', 'ospiti')}` : ''}`;
  return h('section.evp-ticket', qr,
    h('span.evp-ticket-t', h('small', 'IL TUO BIGLIETTO'), h('strong', who),
      h('small.evp-ticket-h', d.ticket.checked_in_at ? `Sei entrato alle ${new Date(d.ticket.checked_in_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}` : 'Mostralo all\'ingresso: chi organizza fa il check-in col telefono')));
}

function whereCard(d) {
  if (d.place_kind === 'online') {
    return h('section.evp-card.evp-where',
      h('span.evp-map.teams', ic('monitor', 28)),
      h('span.evp-where-b', h('span', h('strong', 'Online su Teams'), h('small', d.online_url ? 'Il link si apre in Teams' : 'Il link lo mette chi organizza')),
        d.online_url ? h('a.evp-dir', { href: d.online_url, target: '_blank', rel: 'noopener' }, 'Entra') : null));
  }
  const name = d.place || (d.place_kind === 'sede' ? 'Sede Almacis' : '');
  if (!name && !d.address) return null;
  const dest = [d.place, d.address].filter(Boolean).join(', ');
  return h('section.evp-card.evp-where',
    h('a.evp-map', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dest)}`, target: '_blank', rel: 'noopener', 'aria-label': `Apri ${name} sulla mappa` }, h('i')),
    h('span.evp-where-b', h('span', h('strong', name), d.address ? h('small', d.address) : null),
      h('a.evp-dir', { href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`, target: '_blank', rel: 'noopener' }, ic('navigation', 14), 'Indicazioni')));
}

function remindCard(d) {
  const txt = (n, what) => (n === null || n === undefined ? 'nessuno' : n === 0 ? `il giorno ${what === 'evento' ? 'dell\'evento' : 'della chiusura'}` : `${plural(n, 'giorno', 'giorni')} prima${what === 'evento' ? '' : ' delle adesioni'}`);
  return h('section.evp-card.evp-rem',
    h('strong', 'Promemoria automatici'),
    h('span', h('span', 'A chi non ha risposto'), h('span', txt(d.remind_noreply_days, 'adesioni'))),
    h('span', h('span', 'A chi viene'), h('span', txt(d.remind_going_days, 'evento'))));
}

async function detailPage(view, id) {
  fill(view, h('div.evp', loading()));
  const reload = async () => {
    let d;
    try { d = await get(`/api/eventi/${id}`); } catch { fill(view, h('div.evp', h('div.ev-detail.ev-empty', h('p', 'Evento non trovato: forse è stato tolto.'), h('a.btn', { href: '#/eventi' }, 'Gli eventi')))); return; }
    const tools = d.can_edit ? h('div.evp-tools',
      h('button.btn.btn-sm', { type: 'button', on: { click: () => openEditor(d, reload) } }, ic('pencil', 14), 'Modifica'),
      h('button.btn.btn-sm.btn-ghost', { type: 'button', 'aria-label': 'Elimina l\'evento', on: { click: async () => {
        if (!(await confirmDialog(`Eliminare «${d.title}»? Spariscono anche adesioni, messaggi e foto.`, { ok: 'Elimina', danger: true }))) return;
        await del(`/api/eventi/${d.id}`); toast('Evento eliminato'); location.hash = '#/eventi';
      } } }, ic('trash', 14))) : null;
    const scrollY = window.scrollY;
    fill(view, h('div.evp',
      h('nav.evp-crumbs', { 'aria-label': 'Percorso' },
        h('span.evp-path', h('a', { href: '#/benvenuto' }, 'Alma Space'), ' › ', h('a', { href: '#/eventi' }, 'Eventi'), ' › ', h('strong', d.title)), tools),
      hero(d, reload),
      h('div.evp-grid',
        h('div.evp-main', programCard(d), choicesCard(d), commentsCard(d, reload), albumCard(d, reload)),
        h('aside.evp-side', whoCard(d), ticketCard(d), whereCard(d), remindCard(d)))));
    window.scrollTo(0, scrollY);
  };
  await reload();
}

// ── check-in all'ingresso: il QR del biglietto porta qui chi organizza ──────────────────────────────────────────────
async function checkinPage(view, id, token) {
  fill(view, h('div.evc', loading()));
  const back = h('a.btn', { href: `#/eventi/${id}` }, 'Torna all\'evento');
  try {
    const r = await post(`/api/eventi/${id}/checkin`, { token }, { quiet: true });
    const at = new Date(r.checked_in_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    fill(view, h('div.evc', h('section.evc-card', { class: r.already ? 'warn' : 'ok' },
      avatar(userById(r.user_id) || { name: r.name }, 72),
      h('span.evc-ic', ic(r.already ? 'alert-triangle' : 'check', 22)),
      h('h1', r.already ? 'Già entrato' : 'Entrato'),
      h('strong.evc-name', `${r.name}${r.guests ? ` + ${plural(r.guests, 'ospite', 'ospiti')}` : ''}`),
      h('p', r.already ? `Il check-in era già stato fatto alle ${at}.` : `Check-in fatto alle ${at}.`),
      h('p.evc-count', `Entrati ${r.checked_in} di ${r.going}`),
      h('small', 'Per il prossimo, inquadra il suo QR con la fotocamera del telefono.'), back)));
  } catch (err) {
    const notOrg = err.status === 403;
    fill(view, h('div.evc', h('section.evc-card.bad',
      h('span.evc-ic', ic(notOrg ? 'qr-code' : 'x', 22)),
      h('h1', notOrg ? 'Biglietto di un collega' : 'Biglietto non valido'),
      h('p', notOrg ? 'Il check-in lo fa chi organizza l\'evento, inquadrando questo QR all\'ingresso.' : err.message), back)));
  }
}

// ── l'elenco degli eventi ───────────────────────────────────────────────────────────────────────────────────────
async function listPage(view) {
  fill(view, h('div.evl', loading()));
  const draw = async () => {
    let data;
    try { data = await get('/api/eventi'); } catch { return; }
    const item = e => h('article.evl-card',
      h('a.evl-cover', { href: `#/eventi/${e.id}`, 'aria-label': e.title },
        e.cover_id ? h('img', { src: mediaUrl(e.cover_id), alt: '', loading: 'lazy' }) : null,
        h('span.evl-count', countdown(e))),
      h('div.evl-b',
        h('a.evl-top', { href: `#/eventi/${e.id}` }, badge(e.starts_on, 'or'),
          h('span', h('strong', e.title), h('small', [cap1(longDay(e.starts_on)), hours(e), placeLabel(e)].filter(Boolean).join(' · ')))),
        h('small.ev-st', statusLine(e)),
        e.rsvp_open ? rsvpButtons(e, draw, { compact: true }) : null));
    const past = e => h('a.ev-past', { href: `#/eventi/${e.id}` }, h('span', e.title), h('span.ev-muted', e.photo_count ? plural(e.photo_count, 'foto', 'foto') : dm(e.starts_on)));
    fill(view, h('div.evl',
      h('header.evl-head',
        h('div', h('div.ev-eyebrow', 'ALMA SPACE'), h('h1.ev-h1', 'Eventi e ', h('b', 'iniziative')), h('p.ev-sub', 'Cene, formazione, giornate in cantiere, feste: chi viene, il programma, il biglietto, le foto.')),
        eventiTabs('eventi'), // ALM2-127: Eventi · Iniziative solidali · Concluse
        h('button.btn.btn-primary.ev-new', { type: 'button', on: { click: () => openEditor(null, r => { location.hash = `#/eventi/${r.id}`; }) } }, ic('plus', 16), 'Nuovo evento')),
      h('div.ev-sec', 'PROSSIMI'),
      data.upcoming.length ? h('div.evl-grid', data.upcoming.map(item)) : h('div.ev-detail.ev-empty', ic('calendar', 28), h('p', 'Nessun evento in programma. Creane uno: lo vedranno tutti in Alma Space.')),
      data.past.length ? [h('div.ev-sec', 'PASSATI'), h('div.evl-past', data.past.map(past))] : null));
  };
  await draw();
}

// ── la pagina ────────────────────────────────────────────────────────────────────────────────────────────────────
export async function eventiView(view, parts) {
  const id = Number(parts[1]) || null;
  if (id && parts[2] === 'checkin' && parts[3]) return checkinPage(view, id, decodeURIComponent(parts[3]));
  if (id) return detailPage(view, id);
  return listPage(view);
}
