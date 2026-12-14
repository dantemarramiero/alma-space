// ALM2-190 · chiamate collegate ad aziende, persone e progetti (canvas EDW2ETkmHk3npPKPXyXkgg, approvato da Dante il 14/12/2026).
// «Registra chiamata»: con chi (persone e aziende del CRM), anche sui progetti, quando, durata, chi ha chiamato e la nota,
// obbligatoria. Una chiamata sola compare nelle Note di ogni scheda collegata. Sul telefono, dopo «Chiama», al rientro
// in Alma Space si apre «Com'è andata?» con tutto già compilato: resta da scrivere (o dettare) la nota.
import { h, fill, modal, toast } from './ui.js';
import { get, post, put } from './api.js';
import { store, activeProjects, loadProjects } from './store.js';
import { icon } from './icons.js';
import { dictateButton } from './feedback.js';

const DURATE = [5, 10, 15, 30];
const crmName = c => [c.first_name, c.last_name].filter(Boolean).join(' ').trim();
const nowHHMM = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const label = text => h('span.ch-label', text);

// people: [{ type: 'c'|'s', id, name, sub }]; projects: [{ id, name }]; note: la chiamata da modificare;
// after: { minutes } quando si torna da «Chiama» sul telefono; onSaved(nota)
export function callDialog({ people = [], projects = [], note = null, after = null, from = '', onSaved } = {}) {
  const chosen = new Map(people.map(p => [`${p.type}${p.id}`, p]));
  const chosenProjects = new Map(projects.map(p => [p.id, p]));
  if (note) {
    if (note.contact_id || note.subject_id) chosen.set(note.contact_id ? `c${note.contact_id}` : `s${note.subject_id}`, { type: note.contact_id ? 'c' : 's', id: note.contact_id || note.subject_id, name: note.home_name || '' });
    for (const r of note.refs || []) chosen.set(`${r.type}${r.id}`, r);
    for (const p of note.projects || []) chosenProjects.set(p.id, p);
  }
  let minutes = note ? note.call_minutes : after ? after.minutes : null;
  let direction = note?.call_direction || 'out';

  // ── con chi ──
  const peopleBox = h('div.ch-chips');
  const finder = h('input.input.ch-find', { type: 'search', placeholder: 'Cerca una persona o un\'azienda del CRM…', 'aria-label': 'Aggiungi una persona o un\'azienda', hidden: true });
  const found = h('div.ch-found', { hidden: true });
  const addBtn = h('button.ch-add', { type: 'button', on: { click: () => { addBtn.hidden = true; finder.hidden = false; finder.focus(); } } }, chosen.size ? '+ Un\'altra persona' : '+ Con chi hai parlato');
  const drawPeople = () => {
    fill(peopleBox, [...chosen.values()].map(p => h('span.ch-chip', { class: p.type === 's' ? 'firm' : 'person' },
      h('span.ch-chip-ic', { 'aria-hidden': 'true' }, icon(p.type === 's' ? 'building' : 'user', { size: 13 })), p.name,
      h('button.ch-x', { type: 'button', 'aria-label': `Togli ${p.name}`, on: { click: () => { chosen.delete(`${p.type}${p.id}`); drawPeople(); check(); } } }, '×'))), addBtn);
    addBtn.textContent = chosen.size ? '+ Un\'altra persona' : '+ Con chi hai parlato';
  };
  let timer = null;
  finder.addEventListener('input', () => {
    clearTimeout(timer);
    const q = finder.value.trim();
    if (q.length < 2) { found.hidden = true; return; }
    timer = setTimeout(async () => {
      const [s, c] = await Promise.all([
        get(`/api/crm/subjects?q=${encodeURIComponent(q)}`, { quiet: true }).catch(() => ({ subjects: [] })),
        get(`/api/crm/contacts?q=${encodeURIComponent(q)}`, { quiet: true }).catch(() => ({ contacts: [] })),
      ]);
      if (finder.value.trim() !== q) return;
      const items = [
        ...(c.contacts || []).slice(0, 5).map(x => ({ type: 'c', id: x.id, name: crmName(x), sub: x.links?.[0]?.name || 'persona', company: x.links?.[0] })),
        ...(s.subjects || []).slice(0, 5).map(x => ({ type: 's', id: x.id, name: x.name, sub: ['azienda', x.city].filter(Boolean).join(' · ') })),
      ];
      found.hidden = false;
      fill(found, items.length ? items.map(it => h('button.ch-found-row', { type: 'button', on: { click: () => {
        chosen.set(`${it.type}${it.id}`, { type: it.type, id: it.id, name: it.name });
        // l'azienda viene da sola da chi hai chiamato (si può togliere)
        if (it.company && !chosen.has(`s${it.company.subject_id}`)) chosen.set(`s${it.company.subject_id}`, { type: 's', id: it.company.subject_id, name: it.company.name });
        finder.value = ''; finder.hidden = true; found.hidden = true; addBtn.hidden = false;
        drawPeople(); check();
      } } }, icon(it.type === 's' ? 'building' : 'user', { size: 14 }), h('span', h('strong', it.name), h('small', it.sub)))) : h('p.muted.small', 'Nessuno nel CRM con questo nome.'));
    }, 250);
  });
  finder.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); finder.value = ''; finder.hidden = true; found.hidden = true; addBtn.hidden = false; } });

  // ── progetti ──
  const projBox = h('div.ch-chips');
  const projSel = h('select.select.ch-proj', { 'aria-label': 'Collega un progetto' });
  const drawProjects = () => {
    fill(projBox, [...chosenProjects.values()].map(p => h('span.ch-chip.proj', p.name,
      h('button.ch-x', { type: 'button', 'aria-label': `Togli ${p.name}`, on: { click: () => { chosenProjects.delete(p.id); drawProjects(); } } }, '×'))), projSel);
    fill(projSel, [h('option', { value: '' }, '+ Collega un progetto'),
      ...activeProjects().filter(p => !chosenProjects.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => h('option', { value: String(p.id) }, p.name))]);
  };
  projSel.addEventListener('change', () => {
    const p = store.projects.find(x => x.id === Number(projSel.value));
    if (p) chosenProjects.set(p.id, { id: p.id, name: p.name });
    drawProjects();
  });

  // ── quando, durata, chi ha chiamato ──
  const date = h('input.input', { type: 'date', value: note?.note_date || isoDay(), 'aria-label': 'Giorno' });
  const time = h('input.input.ch-time', { type: 'time', value: note?.call_time || (after ? after.time : nowHHMM()), 'aria-label': 'Ora' });
  const durBox = h('div.ch-seg.ch-dur', { role: 'group', 'aria-label': 'Durata' });
  const durIn = h('input.input.ch-min', { type: 'number', min: 0, max: 600, inputmode: 'numeric', 'aria-label': 'Minuti', placeholder: 'min' });
  let otherDur = minutes != null && !DURATE.includes(minutes);
  const drawDur = () => fill(durBox, [
    ...DURATE.map(m => h('button', { type: 'button', 'aria-pressed': String(!otherDur && minutes === m), on: { click: () => { otherDur = false; minutes = minutes === m ? null : m; drawDur(); } } }, `${m}′`)),
    otherDur ? (durIn.value = minutes ?? '', durIn) : h('button', { type: 'button', 'aria-pressed': 'false', title: 'Un\'altra durata', on: { click: () => { otherDur = true; drawDur(); durIn.focus(); } } }, '…'),
  ]);
  durIn.addEventListener('input', () => { minutes = durIn.value === '' ? null : Math.max(0, Math.min(600, Math.round(Number(durIn.value)))); });
  const dirBox = h('div.ch-seg.ch-dir', { role: 'group', 'aria-label': 'Chi ha chiamato' });
  const drawDir = () => fill(dirBox, [['out', 'arrow-up-right', 'Io'], ['in', 'arrow-down-left', 'Lui / lei']].map(([k, ic, t]) =>
    h('button', { type: 'button', 'aria-pressed': String(direction === k), on: { click: () => { direction = k; drawDir(); } } }, icon(ic, { size: 14 }), t)));

  // ── nota obbligatoria ──
  const body = h('textarea.input.ch-note', { id: 'ch-nota', rows: 4, maxLength: 20000, placeholder: 'Cosa vi siete detti, cosa ti hanno chiesto, cosa hai promesso…' });
  body.value = note?.body || '';
  const dict = dictateButton(body, { maxSeconds: 300, maxChars: 20000, doneText: 'Ecco cosa ho capito: correggi pure prima di salvare.' });
  const warn = h('span.ch-warn', h('span.ch-bang', { 'aria-hidden': 'true' }, '!'), 'Scrivi la nota: senza, la chiamata non si salva.');
  const stepTitle = h('input.input', { id: 'ch-passo', placeholder: 'Es. richiamare per il rilievo', maxLength: 300 });
  const stepDue = h('input.input.ch-due', { type: 'date', 'aria-label': 'Entro il' });

  const where = h('span.ch-where');
  const saveBtn = h('button.btn.btn-primary', { type: 'button' }, 'Salva chiamata');
  function check() {
    const ok = Boolean(body.value.trim()) && chosen.size > 0;
    saveBtn.disabled = !ok;
    warn.hidden = Boolean(body.value.trim());
    const names = [...[...chosen.values()].map(p => p.name), ...[...chosenProjects.values()].map(p => p.name)];
    where.textContent = names.length ? `Va su ${names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]}` : 'Scegli con chi hai parlato';
  }
  body.addEventListener('input', check);
  projSel.addEventListener('change', check);

  saveBtn.addEventListener('click', async () => {
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;
    const ids = t => [...chosen.values()].filter(p => p.type === t).map(p => p.id);
    // la prima persona scelta è quella della chiamata: le altre sono «anche su»
    const data = { contact_ids: ids('c'), subject_ids: ids('s'), project_ids: [...chosenProjects.keys()], date: date.value, time: time.value || null,
      minutes, direction, body: body.value.trim() };
    if (!note && stepTitle.value.trim()) data.step = { title: stepTitle.value.trim(), due_date: stepDue.value || null };
    try {
      const saved = note ? await put(`/api/crm/calls/${note.id}`, data) : await post('/api/crm/calls', data);
      dict?.stop();
      m.close();
      toast(note ? 'Chiamata aggiornata' : saved.step_id ? 'Chiamata salvata, con il prossimo passo' : 'Chiamata salvata');
      onSaved?.(saved);
    } catch { saveBtn.disabled = false; }
  });

  const first = [...chosen.values()].find(p => p.type === 'c') || [...chosen.values()][0];
  const head = h('div.ch-head',
    h('span.ch-head-ic', { 'aria-hidden': 'true' }, icon('phone', { size: 20 })),
    h('div', h('div.ch-eyebrow', after ? 'Sei tornato da una chiamata' : note ? 'Telefonata' : `Telefonata${from ? ` · aperta da ${from}` : ''}`),
      after && first ? h('h2', 'Com\'è andata con ', h('b', first.name), '?') : h('h2', note ? 'Modifica ' : 'Registra ', h('b', 'chiamata'))));
  const field = (title, ...content) => h('div.ch-field', label(title), ...content);
  const m = modal({
    title: head,
    wide: true,
    body: h('div.ch-body',
      field('Con chi', peopleBox, finder, found, after ? null : h('span.ch-hint', 'L\'azienda si prende da sola da chi hai chiamato.')),
      field('Anche sui progetti', projBox),
      h('div.ch-grid',
        field('Quando', h('div.ch-when', date, time)),
        field('Durata', durBox),
        field('Chi ha chiamato', dirBox)),
      h('div.ch-field',
        h('div.ch-note-head', h('label.ch-label', { for: 'ch-nota' }, 'Com\'è andata · ', h('span.ch-req', 'obbligatoria')), dict?.btn || null),
        body, dict?.done || null, warn),
      note ? null : h('div.ch-field', h('label.ch-label', { for: 'ch-passo' }, 'Prossimo passo · facoltativo'), h('div.ch-step', stepTitle, stepDue))),
    left: [where],
    actions: [
      after ? h('button.btn', { type: 'button', on: { click: () => { dict?.stop(); m.close(); } } }, 'Non ha risposto')
        : h('button.btn', { type: 'button', on: { click: () => { dict?.stop(); m.close(); } } }, 'Annulla'),
      saveBtn],
    onClose: () => dict?.stop(),
  });
  m.box.classList.add('ch-modal');
  drawPeople(); drawProjects(); drawDur(); drawDir(); check();
  loadProjects().then(drawProjects).catch(() => {}); // i progetti nuovi compaiono subito nella tendina
  setTimeout(() => (chosen.size ? body : addBtn).focus(), 0);
  return m;
}

// ── «Chiama» sul telefono, poi «Com'è andata?» ───────────────────────────────────────────────
// Prima di aprire il telefono ci si ricorda chi si chiama e quando; al rientro (almeno 10 secondi dopo, al massimo
// 3 ore) si apre la finestra con persona, azienda, ora e durata stimata già scritte.
const KEY = 'alma-chiamata-in-corso';
export function armCall(people) {
  if (!people?.length) return;
  try { sessionStorage.setItem(KEY, JSON.stringify({ people, at: Date.now() })); } catch { /* niente: si registra a mano */ }
}
function backFromCall() {
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* */ }
  if (!pending) return;
  const ms = Date.now() - pending.at;
  if (ms < 10000) return; // il telefono non si è ancora aperto
  sessionStorage.removeItem(KEY);
  if (ms > 3 * 3600000) return;
  const start = new Date(pending.at);
  callDialog({ people: pending.people, after: { minutes: Math.max(1, Math.round(ms / 60000)), time: nowHHMM(start) },
    onSaved: () => window.dispatchEvent(new CustomEvent('alma:chiamata')) });
}
if (typeof document !== 'undefined' && !window.__almaChiamate) {
  window.__almaChiamate = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(backFromCall, 300); });
  window.addEventListener('pageshow', () => setTimeout(backFromCall, 600));
  setTimeout(backFromCall, 1200);
}

// tasto «Registra chiamata» delle schede
export function callButton({ people, from, onSaved, compact = false }) {
  return h('button.btn.ch-btn', { type: 'button', on: { click: () => callDialog({ people: typeof people === 'function' ? people() : people, from, onSaved }) } },
    icon('phone', { size: 15 }), compact ? h('span', 'Chiamata') : h('span', 'Registra chiamata'));
}
