// ALM2-94 «Segnala un'opportunità» (canvas approvato da Dante il 25/11/2026, tavole S1–S4).
// S1 la finestra (dal 13/12/2026 in tre passi, ALM2-161): cosa hai visto, per quale BU, chi decide.
// S3/S4 nel riquadro della segnalazione: la richiesta «Tienila / Scartala», chi deve decidere con le risposte, allegati.
import { h, fill, toast, fmtDate, initials } from './ui.js';
import { get, post, del, api } from './api.js';
import { store, loadUsers } from './store.js';
import { peoplePicker } from './people.js';
import { ic, pill, cvModal, choiceChips } from './crm-v2.js';

const FILE_MAX = 20 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const KINDS = { notizia: 'Notizia', investimento: 'Investimento privato', permesso: 'Permesso o piano attuativo', opera_finanziata: 'Opera pubblica finanziata',
  scadenza: 'Contratto in scadenza', nuovo_gestore: 'Nuovo gestore o proprietà', cliente: 'Notizia su un cliente', indiscrezione: 'Indiscrezione' };
const KEY = 'alma.radar.chiedi.canali';
const readChannels = () => { try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); return x ? { teams: Boolean(x.teams), mail: Boolean(x.mail) } : { teams: true, mail: true }; } catch { return { teams: true, mail: true }; } };
const saveChannels = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* niente memoria: la prossima volta di nuovo entrambi */ } };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fmtSize = n => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const day = d => (d ? fmtDate(String(d).slice(0, 10)) : '');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plusDays = n => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const time = d => new Date(d).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const when = d => (String(d).slice(0, 10) === today() ? `oggi ${time(d)}` : `${day(d)} ${time(d)}`);
const ext = name => (String(name).split('.').pop() || '').slice(0, 4).toUpperCase();
const EXT_TONE = { PDF: 'rd', XLS: 'gr', XLSX: 'gr', CSV: 'gr', DOC: 'bl', DOCX: 'bl', PNG: 'pu', JPG: 'pu', JPEG: 'pu' };
const fileTag = name => h(`span.rs-ext.${EXT_TONE[ext(name)] || 'gy'}`, ext(name) || 'FILE');

async function uploadFile(signalId, file, { screenshot = false } = {}) {
  if (file.size > FILE_MAX) { toast(`«${file.name}» supera 20 MB: non caricato`, 'err'); return null; }
  return api('POST', `/api/crm/radar/signals/${signalId}/files?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}${screenshot ? '&screenshot=1' : ''}`, file,
    { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }).catch(() => null);
}
// le immagini incollate arrivano senza nome: «Screenshot 1.png», «Screenshot 2.png»…
const named = (file, n) => (file.name && file.name !== 'image.png' ? file : new File([file], `Screenshot ${n}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: file.type }));

// ALM2-126: il titolo resta di 500 caratteri al massimo (come sul server); un testo più lungo diventa l'articolo
const TITLE_MAX = 500;
const shortTitle = s => {
  const one = s.replace(/\s+/g, ' ').trim();
  const first = one.match(/^(.{40,300}?[.!?])(\s|$)/);
  if (first) return first[1];
  const cut = one.slice(0, 300);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 200))}…`;
};

// ── S1 · la finestra, in tre passi (ALM2-161, tavola C approvata da Dante il 13/12/2026) ──────────────────
// 1 «Cosa hai visto?»: una riga + un riquadro dove si incolla il link, l'articolo o lo screenshot (o si trascina un file)
// 2 «Per quale BU?»: pillole, con «Non so: sceglie il Radar»; ente, importo, data e tipo chiusi sotto
// 3 «Chi decide?»: il responsabile della BU (lo trova nel Radar) o un collega scelto (avviso con Tieni / Scarta)
export async function newSignalDialog(data, onDone, { open = false, bu: buPre = '' } = {}) {
  data = data || store.crmData || await get('/api/crm');
  if (!store.users.length) await loadUsers().catch(() => {}); // i colleghi per «Chi decide?»
  const shots = [];   // { file, url }
  const docs = [];    // File
  let ids = [];
  let bu = (data.asa || []).some(a => a.key === buPre) ? buPre : '';
  let who = 'bu';     // 'bu' = il responsabile della BU, 'collega' = colleghi scelti
  const ch = readChannels();
  const due = plusDays(7);

  // 1 · cosa hai visto
  const titleIn = h('textarea.input.rs-line', { rows: 1, id: 'rs-cosa', placeholder: 'Il Comune di Ortona rifà il lungomare: 3,5 M€ dal PNRR', 'aria-label': 'Cosa hai visto, in una riga' });
  const grow = () => { titleIn.style.height = 'auto'; titleIn.style.height = `${Math.min(titleIn.scrollHeight + 2, 140)}px`; };
  titleIn.addEventListener('input', grow);
  const url = h('input.input', { type: 'url', placeholder: 'https://…', 'aria-label': 'Link alla fonte' });
  const summary = h('textarea.input', { rows: 4, maxlength: 30000, placeholder: 'L\'articolo intero, anche lungo (facoltativo)', 'aria-label': 'Testo o articolo' }); // ALM2-96: fino a 30.000 caratteri
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, on: { change: () => { for (const f of fileIn.files) (IMAGE_TYPES.includes(f.type) ? addShot : addDoc)(f); fileIn.value = ''; } } });
  const items = h('div.rs-items');
  const shortUrl = u => { try { const x = new URL(u); const s = `${x.hostname.replace(/^www\./, '')}${x.pathname}`; return s.length > 34 ? `${s.slice(0, 33)}…` : s; } catch { return u.slice(0, 34); } };
  const item = (icon, label, remove, thumb) => h('span.rs-item', thumb ? h('img', { src: thumb, alt: '' }) : ic(icon, 15), h('span', label),
    h('button', { type: 'button', 'aria-label': `Togli ${label}`, on: { click: () => { remove(); drawItems(); drawFoot(); } } }, ic('x', 13)));
  function drawItems() {
    fill(items,
      url.value.trim() ? item('link', shortUrl(url.value.trim()), () => { url.value = ''; }) : null,
      summary.value.trim() ? item('file-text', `Articolo · ${summary.value.trim().length.toLocaleString('it-IT')} caratteri`, () => { summary.value = ''; }) : null,
      shots.map((s, i) => item('image', s.file.name.replace(/\.\w+$/, ''), () => shots.splice(i, 1), s.url)),
      docs.map((f, i) => item('paperclip', `${f.name} · ${fmtSize(f.size)}`, () => docs.splice(i, 1))),
      h('button.rs-add', { type: 'button', on: { click: () => fileIn.click() } }, '+ Allega un file'), fileIn);
  }
  const addShot = file => { if (file.size > FILE_MAX) return toast('Lo screenshot supera 20 MB', 'err'); const f = named(file, shots.length + 1); const s = { file: f, url: '' }; shots.push(s); drawItems(); drawFoot();
    // anteprima come data: (la regola di sicurezza delle immagini non ammette blob:)
    const rd = new FileReader(); rd.onload = () => { s.url = String(rd.result); drawItems(); }; rd.readAsDataURL(f); };
  const addDoc = f => { if (f.size > FILE_MAX) return toast(`«${f.name}» supera 20 MB`, 'err'); docs.push(f); drawItems(); drawFoot(); };
  // il riquadro: un link va nel link, un testo nell'articolo (e se manca la riga, la prima frase la fa)
  const drop = h('div.rs-drop-zone', { tabIndex: 0, role: 'textbox', 'aria-label': 'Incolla qui il link, l\'articolo o lo screenshot' },
    h('div.rs-dz-head', h('span.rs-dz-ic', ic('upload', 20)), h('div', h('b', 'Incolla qui quello che hai'), h('small', 'Il link, l\'articolo intero o uno screenshot (Ctrl+V). Puoi anche trascinare un file.'))),
    items);
  drop.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text/plain')?.trim();
    if (!text || [...(e.clipboardData?.items || [])].some(it => it.kind === 'file')) return; // le immagini le prende la finestra
    e.preventDefault();
    if (/^https?:\/\/\S+$/.test(text)) url.value = text;
    else {
      summary.value = [summary.value.trim(), text].filter(Boolean).join('\n\n').slice(0, 30000);
      const link = text.match(/https?:\/\/\S+/);
      if (link && !url.value) url.value = link[0].replace(/[).,;]+$/, '');
      if (!titleIn.value.trim()) { titleIn.value = shortTitle(text); grow(); }
    }
    drawItems(); drawFoot();
  });
  drop.addEventListener('click', e => { if (!e.target.closest('button')) drop.focus(); });
  drawItems();

  // 2 · per quale BU (più ente, importo, data e tipo, chiusi)
  const buBox = h('div.rs-pills', { role: 'radiogroup', 'aria-label': 'Per quale BU?' });
  const drawBu = () => fill(buBox, [...(data.asa || []).map(a => [a.key, a.label]), ['', 'Non so: sceglie il Radar']].map(([k, l]) =>
    h('button.rs-pill', { type: 'button', role: 'radio', 'aria-checked': String(bu === k), class: bu === k ? 'on' : '', on: { click: () => { bu = k; drawBu(); drawWho(); drawFoot(); } } }, l)));
  drawBu();
  const entity = h('input.input', { placeholder: 'Ente o azienda', maxlength: 300, 'aria-label': 'Ente o azienda', list: 'rs-subjects' });
  const names = h('datalist', { id: 'rs-subjects' });
  get('/api/crm/subjects', { quiet: true }).then(r => fill(names, r.subjects.slice(0, 2000).map(s => h('option', { value: s.name })))).catch(() => {});
  const inCrm = h('span');
  entity.addEventListener('input', () => fill(inCrm, [...names.children].some(o => o.value.toLowerCase() === entity.value.trim().toLowerCase()) ? pill('nel CRM', 'gr') : null));
  const kind = h('select.select', { 'aria-label': 'Tipo' }, Object.entries(KINDS).map(([k, l]) => h('option', { value: k }, l)));
  const amount = h('input.input', { placeholder: 'es. 1.200.000', inputmode: 'decimal', 'aria-label': 'Importo (€)' });
  const deadline = h('input.input', { type: 'date', 'aria-label': 'Quando' });
  url.addEventListener('input', () => { drawItems(); drawFoot(); });
  summary.addEventListener('input', () => { drawItems(); drawFoot(); });
  const fld = (label, control) => h('label.cv-fld', h('span', label), control);
  const details = h('details.rs-det2', h('summary', 'Ente, importo e data · facoltativi'),
    h('div.rs-det-body',
      h('div.cv-grid2', h('label.cv-fld', h('span', 'Ente o azienda'), h('div.rs-ent', entity, inCrm), names), fld('Importo (€)', amount)),
      h('div.cv-grid2', fld('Quando (gara o lavori)', deadline), fld('Tipo', kind)),
      fld('Link alla fonte', url), fld('Testo o articolo', summary)));

  // 3 · chi decide
  const whoBox = h('div.rs-who');
  const askRow = h('div.rs-who-pick');
  const picker = peoplePicker({ noOperai: true, selected: [], label: '+ Aggiungi un collega', onChange: x => { ids = x.filter(i => i !== store.me.id); drawFoot(); } });
  const chanText = () => ['Alma', ch.teams ? 'Teams' : '', ch.mail ? 'email' : ''].filter(Boolean).join(', ').replace(/, ([^,]+)$/, ' ed $1');
  function drawWho() {
    const buName = bu ? (data.asa.find(a => a.key === bu)?.label || bu) : '';
    const card = (k, title, sub) => h('button.rs-who-c', { type: 'button', 'aria-pressed': String(who === k), class: who === k ? 'on' : '', on: { click: () => { who = k; drawWho(); drawFoot(); } } }, h('b', title), h('span', sub));
    fill(whoBox,
      card('bu', buName ? `Il responsabile di ${buName}` : 'Il responsabile della BU', 'La trova nel Radar da decidere entro 7 giorni'),
      card('collega', 'Un collega che scelgo io', 'Gli arriva l\'avviso con Tieni / Scarta'));
    askRow.hidden = who !== 'collega';
  }
  fill(askRow, h('div.sh-pick', picker.el), h('span.rs-who-note', `avviso in ${chanText()} · risposta entro 1 settimana`));
  drawWho();

  const counter = h('span.rs-sum');
  const save = h('button.btn.btn-primary', { type: 'button' });
  const firstName = id => (store.users.find(u => u.id === id)?.name || '').split(' ')[0];
  function drawFoot() {
    const buName = bu ? (data.asa.find(a => a.key === bu)?.label || bu) : '';
    fill(counter, [url.value.trim() ? '1 link' : '', summary.value.trim() ? '1 articolo' : '', shots.length ? plural(shots.length, 'screenshot', 'screenshot') : '',
      docs.length ? plural(docs.length, 'allegato', 'allegati') : '', buName || 'BU dal Radar'].filter(Boolean).join(' · '));
    const names2 = who === 'collega' ? ids.map(firstName).filter(Boolean) : [];
    save.textContent = who === 'collega' && ids.length ? (ids.length === 1 ? `Segnala a ${names2[0] || 'un collega'}` : `Segnala a ${plural(ids.length, 'collega', 'colleghi')}`)
      : who === 'collega' ? 'Scegli il collega' : 'Segnala';
  }
  drawFoot();

  const step = (n, title, ...kids) => h('section.rs-step', h('span.rs-n', String(n)), h('div.rs-step-b', h('h3', title), ...kids));
  const body = h('div.rs-steps',
    step(1, 'Cosa hai visto?', h('label.cv-fld', { for: 'rs-cosa' }, h('span', 'In una riga'), titleIn), drop),
    step(2, 'Per quale BU?', buBox, details),
    step(3, 'Chi decide?', whoBox, askRow));

  save.addEventListener('click', async () => {
    if (!titleIn.value.trim()) { titleIn.focus(); return toast('Scrivi in una riga cosa hai visto', 'err'); }
    if (who === 'collega' && !ids.length) return toast('Scegli il collega che decide', 'err');
    // ALM2-126: un testo lungo incollato nella riga non si taglia più: la prima frase fa da titolo,
    // il testo intero va in «Testo o articolo» (prima di quello che c'era già).
    let title = titleIn.value.trim(), text = summary.value;
    if (title.length > TITLE_MAX) {
      text = [title, text.trim()].filter(Boolean).join('\n\n').slice(0, 30000);
      title = shortTitle(title);
    }
    save.disabled = true;
    let g;
    try {
      g = await post('/api/crm/radar/signals', { title, entity: entity.value, kind: kind.value, bu: bu || null, amount: amount.value || null, deadline: deadline.value || null, url: url.value.trim(), summary: text });
    } catch { save.disabled = false; return; }
    save.textContent = 'Carico i file…';
    let lost = 0;
    for (const s of shots) if (!(await uploadFile(g.id, s.file, { screenshot: true }))) lost++;
    for (const f of docs) if (!(await uploadFile(g.id, f))) lost++;
    let r = null;
    if (who === 'collega' && ids.length) {
      r = await post(`/api/crm/radar/signals/${g.id}/chiedi`, { user_ids: ids, message: '', due_on: due, teams: ch.teams, mail: ch.mail }).catch(() => null);
    }
    m.close();
    const failed = r ? [...r.teams.failed.map(f => `Teams a ${f.name}`), ...r.mail.failed.map(f => `email a ${f.name}`)] : [];
    toast(r ? `Segnalata (punteggio ${g.score}) e mandata a ${plural(r.sent, 'collega', 'colleghi')}${failed.length ? `; non partito: ${failed.join(', ')}` : ''}`
      : `Segnalata: punteggio ${g.score}${g.bu ? '' : ' (nessuna BU adatta)'}`, failed.length || lost ? 'err' : 'ok', failed.length ? 8000 : 0);
    if (lost) toast(`${plural(lost, 'file non caricato', 'file non caricati')}: riprova dalla segnalazione`, 'err');
    onDone?.(g);
    // ALM2-204: si apre sempre la segnalazione appena fatta, con «Modifica»: chi ha sbagliato la corregge subito
    if (open && !location.hash.startsWith('#/crm/radar')) location.hash = '#/crm/radar';
    (await import('./crm-radar.js')).openSignal(g.id, onDone ? () => onDone() : null, store.crmData || data);
  });

  const m = cvModal({
    size: 'lg',
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Radar'), h('h2', 'Segnala un\'', h('b', 'opportunità')), h('div.cv-subh', 'Tre cose e hai finito. Il punteggio lo calcola il Radar.')),
    body,
    left: [counter],
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
  });
  m.box.classList.add('rs-dlg', 'rs-v3');
  // incolla: le immagini diventano screenshot (dove che sia il cursore nella finestra), il testo resta testo
  m.box.addEventListener('paste', e => {
    const imgs = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file' && IMAGE_TYPES.includes(it.type)).map(it => it.getAsFile()).filter(Boolean);
    if (!imgs.length) return;
    e.preventDefault();
    imgs.forEach(addShot);
  });
  // trascina: le immagini diventano screenshot, il resto allegati
  m.box.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); m.box.classList.add('rs-drop'); } });
  m.box.addEventListener('dragleave', e => { if (e.target === m.box) m.box.classList.remove('rs-drop'); });
  m.box.addEventListener('drop', e => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    m.box.classList.remove('rs-drop');
    for (const f of e.dataTransfer.files) (IMAGE_TYPES.includes(f.type) ? addShot : addDoc)(f);
  });
  setTimeout(() => titleIn.focus(), 50);
  return m;
}

// ── S3 · Tienila / Scartala ─────────────────────────────────────────────────────────────────────
export async function decide(g, decision, after) {
  if (decision === 'scarta') return scartaDialog(g, after);
  const r = await post(`/api/crm/radar/signals/${g.id}/decidi`, { decision: 'tieni' });
  toast(r.was_decided ? 'Risposta registrata: la segnalazione era già stata decisa'
    : `L'hai tenuta: ora è nel Radar${r.bu ? ` di ${r.bu}` : ''} con il piano d'azione da approvare`, 'ok', 6000);
  after?.(r);
}
function scartaDialog(g, after) {
  const asker = g.my_ask?.asked_by_name || '';
  const reason = choiceChips((g.discardReasons?.length ? g.discardReasons : ['Fuori dalla nostra BU', 'Troppo piccola', 'La conosciamo già', 'Altro']).map(r => [r, r]), '', { label: 'Perché' });
  const note = h('textarea.input', { rows: 2, maxlength: 2000, 'aria-label': 'Due parole', placeholder: 'Es. «È logistica pura, per Impianti non c\'è nulla. Girala a Edilizia.»' });
  const go = h('button.btn.rs-dark', { type: 'button', on: { click: async () => {
    if (!reason.value) return toast('Scegli il motivo', 'err');
    go.disabled = true;
    try {
      const r = await post(`/api/crm/radar/signals/${g.id}/decidi`, { decision: 'scarta', reason: reason.value, note: note.value });
      m.close();
      toast(r.was_decided ? 'Risposta registrata: la segnalazione era già stata decisa' : r.outcome === 'scartata' ? 'Scartata: va tra le Scartate con i motivi' : 'Scartata: lo sapranno chi l\'ha segnalata e gli altri che decidono');
      after?.(r);
    } catch { go.disabled = false; }
  } } }, 'Scartala');
  const m = cvModal({
    size: 'sm',
    title: h('div', h('h2', 'La ', h('b', 'scarti'), '?'), h('div.cv-subh.cv-clamp', [g.subject_name || g.entity, g.title, asker ? `segnalata da ${asker}` : ''].filter(Boolean).join(' · '))),
    body: h('div.en-form', h('div.cv-fld', h('span', 'Perché'), reason.el), h('label.cv-fld', h('span', `Due parole${asker ? ` per ${asker}` : ''} · facoltativo`), note)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), go],
  });
  m.box.classList.add('rs-light');
}

// La richiesta in cima al riquadro, per chi deve decidere e non ha ancora risposto
export function askBanner(g, after) {
  const k = g.my_ask;
  if (!k) return null;
  if (k.decision) return h('div.rs-mine.done', ic(k.decision === 'tieni' ? 'check' : 'x', 16), h('span', `Hai risposto: ${k.decision === 'tieni' ? 'Tienila' : `Scartala (${k.reason})`} · ${when(k.decided_at)}`));
  return h('div.rs-mine',
    h('div.rs-mine-t', h('b', `${k.asked_by_name || 'Un collega'} ti chiede di decidere`), k.due_on ? h('span.cv-small.cv-muted', `entro ${day(k.due_on)}`) : null),
    k.message ? h('div.rs-quote', `«${k.message}»`) : null,
    h('div.rs-mine-acts',
      h('button.btn', { type: 'button', on: { click: () => decide(g, 'scarta', after) } }, 'Scartala'),
      h('button.btn.btn-primary', { type: 'button', on: { click: () => decide(g, 'tieni', after) } }, ic('check', 15), 'Tienila')));
}

// ── S4 · chi deve decidere, con le risposte ────────────────────────────────────────────────────
const AV_TONES = ['#2E7D4F', '#5B6B8C', '#8A4307', '#6A4A96', '#2F6FA3'];
export function asksBox(g, refresh) {
  if (!g.asks?.length && !g.can_ask) return null;
  const due = g.asks.find(k => k.due_on)?.due_on;
  const chans = k => [k.teams === 'ok' ? 'Teams' : null, k.mail === 'ok' ? 'email' : null].filter(Boolean).join(' ed ') || 'avviso in Alma';
  const row = k => {
    const state = k.decision === 'tieni' ? pill('Tenuta', 'gr') : k.decision === 'scarta' ? h('span.rs-pill-dark', 'Scartata') : pill('In attesa', 'or');
    return h('div.rs-who',
      h('span.rs-av', { style: { background: AV_TONES[k.user_id % AV_TONES.length] } }, initials(k.name)),
      h('div.rs-who-b',
        h('span', k.name, h('small.cv-muted', ` · ${chans(k)} · ${k.decided_at ? `ha risposto ${when(k.decided_at)}` : k.opened_at ? `aperta ${when(k.opened_at)}` : 'non ancora aperta'}`)),
        k.decision && (k.note || k.reason) ? h('div.rs-quote', [k.note ? `«${k.note}»` : '', k.reason].filter(Boolean).join(' · ')) : null,
        k.error ? h('div.cm-warn', h('span.cm-bang', '!'), h('span', `Non partito: ${k.error}`)) : null),
      !k.decision && g.can_ask && g.status === 'nuovo' ? h('button.btn.btn-sm', { type: 'button', on: { click: async e => { e.target.disabled = true; await post(`/api/crm/radar/signals/${g.id}/ricorda`, { user_id: k.user_id }).catch(() => {}); toast(`Promemoria mandato a ${k.name}`); refresh(); } } }, 'Ricordaglielo') : null,
      state);
  };
  return h('section.rs-asks',
    h('div.rs-asks-head', h('b', 'Chi deve decidere'), due ? h('span.cv-small.cv-muted', `entro ${day(due)}`) : null, h('span.cv-grow'),
      g.can_ask ? h('button.cv-lnk', { type: 'button', on: { click: () => askDialog(g, refresh) } }, ic('plus', 13), 'Aggiungi un collega') : null),
    g.asks.length ? g.asks.map(row) : h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Nessuno per ora: puoi farla decidere a un collega.'));
}
async function askDialog(g, refresh) {
  if (!store.users.length) await loadUsers().catch(() => {});
  let ids = [];
  const ch = readChannels();
  let due = plusDays(2);
  const picker = peoplePicker({ noOperai: true, selected: [], label: '+ Collega', onChange: x => { ids = x.filter(i => i !== store.me.id); } });
  const chan = (key, label) => { const box = h('input', { type: 'checkbox', checked: ch[key] }); const el = h('label.rs-chan', { class: ch[key] ? 'on' : '' }, box, label); box.addEventListener('change', () => { ch[key] = box.checked; el.classList.toggle('on', box.checked); }); return el; };
  const msg = h('input.input', { maxlength: 1000, 'aria-label': 'Messaggio', placeholder: 'Facoltativo' });
  const dues = choiceChips([[plusDays(2), '2 giorni'], [plusDays(7), '1 settimana'], ['', 'Nessuna scadenza']], due, { label: 'Risposta entro', onChange: v => { due = v; } });
  const go = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    if (!ids.length) return toast('Scegli almeno un collega', 'err');
    go.disabled = true;
    try {
      saveChannels(ch);
      const r = await post(`/api/crm/radar/signals/${g.id}/chiedi`, { user_ids: ids, message: msg.value, due_on: due || null, teams: ch.teams, mail: ch.mail });
      m.close();
      const failed = [...r.teams.failed.map(f => `Teams a ${f.name}`), ...r.mail.failed.map(f => `email a ${f.name}`)];
      toast(`Mandata a ${plural(r.sent, 'collega', 'colleghi')}${failed.length ? `; non partito: ${failed.join(', ')}` : ''}`, failed.length ? 'err' : 'ok');
      refresh();
    } catch { go.disabled = false; }
  } } }, 'Manda');
  const m = cvModal({
    size: 'md',
    title: h('div', h('h2', 'Chi deve ', h('b', 'decidere')), h('div.cv-subh.cv-clamp', g.title)),
    body: h('div.en-form', h('div.cv-fld', h('span', 'Colleghi'), h('div.sh-pick', picker.el)),
      h('div.rs-row', h('span.cv-small', 'Mandala anche'), chan('teams', 'Teams'), chan('mail', 'Email')),
      h('label.cv-fld', h('span', 'Messaggio · facoltativo'), msg), h('div.rs-row', h('span.cv-small', 'Risposta entro'), dues.el)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), go],
  });
  m.box.classList.add('rs-light');
}

// Screenshot (anteprime che si aprono grandi) e allegati; chi vede la segnalazione può aggiungerne
export function filesBox(g, refresh) {
  const files = g.files || [];
  const shots = files.filter(f => f.screenshot);
  const docs = files.filter(f => !f.screenshot);
  const canDel = f => f.added_by === store.me.id || g.created_by === store.me.id || store.me.is_admin;
  const remove = async f => { await del(`/api/crm/radar/files/${f.id}`); refresh(); };
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, on: { change: async () => {
    for (const f of fileIn.files) await uploadFile(g.id, f, { screenshot: IMAGE_TYPES.includes(f.type) && /^screenshot|^image/i.test(f.name) });
    refresh();
  } } });
  const box = h('section.rs-files', { tabindex: '-1' },
    shots.length ? h('div.rs-shots.big', shots.map(f => h('div.rs-shot-v',
      h('a', { href: `/api/crm/radar/files/${f.id}?inline=1`, target: '_blank', rel: 'noopener', 'aria-label': `Apri ${f.name} a tutto schermo` }, h('img', { src: `/api/crm/radar/files/${f.id}?inline=1`, alt: f.name, loading: 'lazy' })),
      canDel(f) ? h('button.rs-x', { type: 'button', 'aria-label': `Togli ${f.name}`, on: { click: () => remove(f) } }, ic('x', 13)) : null))) : null,
    h('div.rs-asks-head', h('b', 'Allegati'), h('span.cv-grow'), h('button.cv-lnk', { type: 'button', on: { click: () => fileIn.click() } }, ic('paperclip', 13), 'Allega'), fileIn),
    docs.length ? docs.map(f => h('div.rs-file', h('a', { href: `/api/crm/radar/files/${f.id}`, download: f.name }, fileTag(f.name), h('span.rs-doc-n', f.name), h('span.cv-grow'), h('small.cv-muted', [fmtSize(f.size), f.added_by_name].filter(Boolean).join(' · '))),
      canDel(f) ? h('button.rs-x', { type: 'button', 'aria-label': `Togli ${f.name}`, on: { click: () => remove(f) } }, ic('x', 13)) : null))
      : h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Nessun allegato. Puoi incollare qui uno screenshot con Ctrl+V.'),
    h('small.cv-muted', 'Chi decide può aggiungere allegati e screenshot anche dopo.'));
  // Ctrl+V sul riquadro: lo screenshot si aggiunge alla segnalazione
  box.addEventListener('paste', async e => {
    const imgs = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file' && IMAGE_TYPES.includes(it.type)).map(it => it.getAsFile()).filter(Boolean);
    if (!imgs.length) return;
    e.preventDefault();
    for (const [i, f] of imgs.entries()) await uploadFile(g.id, named(f, shots.length + i + 1), { screenshot: true });
    refresh();
  });
  return box;
}

// Nella riga del Radar: «1 di 2 hanno risposto»
export const asksPill = sig => (sig.asks_total ? pill(`${sig.asks_done} di ${sig.asks_total} ${sig.asks_done === 1 ? 'ha' : 'hanno'} risposto`, sig.asks_done === sig.asks_total ? 'gr' : 'or') : null);

// ── testo con i passaggi evidenziati (==…==) e «Leggi tutto» (ALM2-96, tavola F2) ────────────────────────────
export function richSummary(text, { short = 700 } = {}) {
  const s = String(text || '');
  const parts = (t) => t.split(/(==[^=\n]{1,2000}?==)/g).filter(Boolean).map(p => (/^==[\s\S]+==$/.test(p) ? h('mark.rs-mark', p.slice(2, -2)) : p));
  const box = h('div.rs-text');
  const draw = (all) => {
    if (all || s.length <= short) { fill(box, ...parts(s)); return; }
    let cut = s.slice(0, short);
    if ((cut.match(/==/g) || []).length % 2) cut = cut.slice(0, cut.lastIndexOf('=='));
    fill(box, ...parts(cut), '… ', h('button.cv-lnk', { type: 'button', on: { click: () => draw(true) } }, `Leggi tutto (${s.length.toLocaleString('it-IT')} caratteri)`));
  };
  draw(false);
  return box;
}

// ── «Modifica la segnalazione» (ALM2-96, ALM2-106, tavola F2) ────────────────────────────────────────────────
export function editSignalDialog(g, data, onSaved) {
  const MAX = 30000;
  const title = h('input.input', { value: g.title || '', maxlength: 500, 'aria-label': 'Cosa è successo' });
  const text = h('textarea.input.rs-long', { rows: 10, maxlength: MAX, 'aria-label': 'Testo o articolo', placeholder: 'Incolla qui l\'articolo intero, anche lungo' }, g.summary || '');
  const count = h('span');
  const updCount = () => { count.textContent = `${text.value.length.toLocaleString('it-IT')} / ${MAX.toLocaleString('it-IT')} caratteri`; };
  text.addEventListener('input', updCount);
  updCount();
  // Evidenzia: mette ==…== attorno a quello che hai selezionato; Togli evidenziato: li toglie dalla selezione (o da tutto)
  const mark = () => {
    const a = text.selectionStart, b = text.selectionEnd;
    if (a === b) { toast('Seleziona prima il pezzo da evidenziare'); return; }
    const v = text.value, sel = v.slice(a, b).replace(/==/g, '');
    text.value = `${v.slice(0, a)}==${sel}==${v.slice(b)}`;
    text.focus(); text.setSelectionRange(a, a + sel.length + 4); updCount();
  };
  const unmark = () => {
    const a = text.selectionStart, b = text.selectionEnd, v = text.value;
    if (a === b) text.value = v.replace(/==/g, '');
    else text.value = `${v.slice(0, a)}${v.slice(a, b).replace(/==/g, '')}${v.slice(b)}`;
    text.focus(); updCount();
  };
  const entity = h('input.input', { value: g.entity || '', maxlength: 300, 'aria-label': 'Ente o azienda' });
  const amount = h('input.input', { value: g.amount ? Number(g.amount).toLocaleString('it-IT') : '', 'aria-label': 'Importo (€)', inputmode: 'decimal' });
  const kind = h('select.select', { 'aria-label': 'Tipo' }, Object.entries(KINDS).map(([k, l]) => h('option', { value: k, selected: k === g.kind }, l)));
  const bu = h('select.select', { 'aria-label': 'BU' }, h('option', { value: '' }, '—'), (data?.asa || store.crmData?.asa || []).map(a => h('option', { value: a.key, selected: a.key === g.bu }, a.label)));
  const deadline = h('input.input', { type: 'date', value: g.deadline ? String(g.deadline).slice(0, 10) : '', 'aria-label': 'Quando' });
  const url = h('input.input', { type: 'url', value: g.url || '', maxlength: 500, 'aria-label': 'Link' });
  const fld = (label, el) => h('label.cv-fld', h('span', label), el);
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    if (!title.value.trim()) return toast('Scrivi cosa è successo', 'err');
    save.disabled = true;
    try {
      await api('PATCH', `/api/crm/radar/signals/${g.id}`, { title: title.value, summary: text.value, entity: entity.value, kind: kind.value, bu: bu.value || null,
        amount: amount.value.trim() || null, deadline: deadline.value || null, url: url.value.trim() });
      m.close(); toast('Segnalazione aggiornata'); onSaved?.();
    } catch { save.disabled = false; }
  } } }, 'Salva le modifiche');
  const m = cvModal({
    size: 'lg',
    title: h('div', h('h2', 'Modifica la segnalazione'), h('div.cv-subh', 'La modifica chi l\'ha segnalata o la direzione. Chi deve decidere riceve l\'avviso «aggiornata».')),
    body: h('div.en-form',
      fld('Cosa è successo · il titolo, in una riga', title),
      h('div.cv-fld', h('div.rs-tools', h('span.cv-grow', 'Testo o articolo · incollalo tutto'),
        h('button.btn.btn-sm.rs-mark-btn', { type: 'button', on: { mousedown: e => e.preventDefault(), click: mark } }, ic('highlighter', 14), 'Evidenzia'),
        h('button.btn.btn-sm', { type: 'button', on: { mousedown: e => e.preventDefault(), click: unmark } }, 'Togli evidenziato')),
      text, h('div.rs-hint', h('span', 'Seleziona un pezzo e premi «Evidenzia»: lo vedono così anche gli altri.'), count)),
      h('div.cv-grid2', fld('Ente o azienda', entity), fld('Importo (€)', amount)),
      h('div.cv-grid2', fld('Tipo', kind), fld('BU', bu)),
      h('div.cv-grid2', fld('Quando (gara o lavori)', deadline), fld('Link', url))),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
  });
}
