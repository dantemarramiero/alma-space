// ALM2-128 · HR Point (canvas U6MsMxiifbj2WDANpMCdXY, tavole H1–H3, approvate da Dante il 03/12/2026).
// #/hr-point     H2: «Per cosa?» (con chi lo segue), settimana con gli orari liberi dal calendario Outlook dell'incaricato,
//                «Prenota» → invito Outlook a tutti e due; i miei appuntamenti con «Annulla».
// #/hr-point/hr  H3: per l'HR gli appuntamenti della settimana e le proprie ore; per gli amministratori «chi segue cosa».
import { h, fill, toast, loading, confirmDialog } from './ui.js';
import { get, post, put, del } from './api.js';
import { store, loadUsers } from './store.js';
import { ic, pill, pageTop, title, card, emptyState } from './crm-v2.js';
import { peopleAccounts } from './persone-cerca.js'; // ALM2-212: persone dell'organigramma

const WD = ['', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven'];
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayLabel = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
const longDay = d => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const weekLabel = m => `${Number(m.slice(8, 10))} – ${new Date(`${addDays(m, 4)}T12:00:00Z`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}`;

export async function hrPointView(view, parts = []) {
  if (parts[1] === 'hr') return hrView(view);
  fill(view, loading());
  const d = await get('/api/hr-point');
  const st = { type: d.types.find(t => t.hr) || null, week: null, slot: null, teams: false };
  const box = h('div.cv.hp-page');
  const note = h('textarea.input', { rows: 3, maxlength: 500, placeholder: 'Es. la voce straordinari di novembre', 'aria-label': 'Due parole' });
  const typesBox = h('div.hp-types', { role: 'group', 'aria-label': 'Per cosa' });
  const weekBox = h('div');
  const mineBox = h('div');
  const drawTypes = () => fill(typesBox, d.types.map(t => h('button.hp-type', {
    type: 'button', class: st.type?.id === t.id ? 'on' : '', 'aria-pressed': String(st.type?.id === t.id), disabled: !t.hr || undefined,
    on: { click: () => { st.type = t; st.slot = null; drawTypes(); loadWeek(); } },
  }, h('span', t.name), h('small', t.hr ? `${t.private ? 'riservato · ' : ''}con ${t.hr.name}` : 'incaricato da scegliere'))));
  async function loadWeek(week = st.week) {
    if (!st.type) return fill(weekBox, card({ title: 'Orari' }, emptyState('calendar', 'Nessun appuntamento ha ancora un incaricato HR.')));
    fill(weekBox, h('section.cv-card.pad', loading()));
    const w = await get(`/api/hr-point/slots?type=${st.type.id}${week ? `&week=${week}` : ''}`).catch(() => null);
    if (!w) return fill(weekBox, h('section.cv-card.pad', h('p.cv-small.cv-muted', 'Il calendario dell\'incaricato ora non risponde: riprova fra poco.')));
    st.week = w.week;
    const any = w.days.some(x => x.slots.length);
    const slotBtn = s => h('button.hp-slot', { type: 'button', class: [!s.free ? 'busy' : '', st.slot?.start === s.start ? 'on' : ''].join(' '), disabled: !s.free || undefined,
      'aria-pressed': String(st.slot?.start === s.start), on: { click: () => { st.slot = s; loadWeek(); } } }, s.start.slice(11, 16));
    const confirm = st.slot ? h('div.hp-confirm',
      h('div.cv-grow', h('b', `${longDay(st.slot.start)}, ${st.slot.start.slice(11, 16)} – ${st.slot.end.slice(11, 16)}`), ` · ${st.type.name}`,
        h('br'), h('span.cv-muted', `con ${w.hr.name}${st.teams ? ' · su Teams' : w.place ? ` · ${w.place}` : ''}`)),
      h('button.btn.btn-primary', { type: 'button', on: { click: book } }, 'Prenota')) : null;
    fill(weekBox, h('section.cv-card.pad.hp-week',
      h('div.cv-row.hp-week-head',
        h('button.btn.btn-sm.cv-ico', { type: 'button', 'aria-label': 'Settimana prima', on: { click: () => { st.slot = null; loadWeek(addDays(w.week, -7)); } } }, ic('chevron-left', 15)),
        h('b', weekLabel(w.week)),
        h('button.btn.btn-sm.cv-ico', { type: 'button', 'aria-label': 'Settimana dopo', on: { click: () => { st.slot = null; loadWeek(addDays(w.week, 7)); } } }, ic('chevron-right', 15)),
        h('span.cv-grow'),
        h('span.cv-small.cv-muted', `Orari liberi dal calendario Outlook di ${w.hr.name} · ${w.minutes} minuti · grigio = occupato`)),
      any ? h('div.hp-days', w.days.map(x => h('div.hp-day', h('div.hp-day-l', dayLabel(x.date)),
        x.holiday ? h('span.hp-none', 'Festivo') : x.slots.length ? x.slots.map(slotBtn) : h('span.hp-none', 'Nessun orario'))))
        : h('p.cv-small.cv-muted', `${w.hr.name} non ha orari di HR Point questa settimana: prova la prossima.`),
      confirm));
  }
  async function book() {
    const r = await post('/api/hr-point/bookings', { type_id: st.type.id, start: st.slot.start, teams: st.teams, note: note.value }).catch(() => null);
    if (!r) { st.slot = null; return loadWeek(); }
    toast(r.warning || 'Appuntamento preso: trovi l\'invito nel tuo calendario Outlook', r.warning ? 'err' : 'ok', r.warning ? 8000 : 0);
    note.value = '';
    st.slot = null;
    Object.assign(d, await get('/api/hr-point'));
    drawMine();
    loadWeek();
  }
  const drawMine = () => fill(mineBox, d.mine.length ? card({ title: 'I miei appuntamenti', count: d.mine.length },
    d.mine.map(b => h('div.hp-row', h('b', `${longDay(b.start)} · ${b.start.slice(11, 16)}`), h('span.cv-grow', `${b.type_name} · con ${b.hr.name}${b.teams ? ' · Teams' : ''}`),
      h('button.cv-lnk', { type: 'button', on: { click: async () => {
        if (!(await confirmDialog(`Annullare l'appuntamento di ${longDay(b.start)} alle ${b.start.slice(11, 16)}?`, { ok: 'Annulla l\'appuntamento', danger: true }))) return;
        await del(`/api/hr-point/bookings/${b.id}`); toast('Appuntamento annullato'); Object.assign(d, await get('/api/hr-point')); drawMine(); loadWeek();
      } } }, 'Annulla')))) : null);
  const where = h('div.cv-row.hp-where', ['sede', 'teams'].map(k => h('button.cv-pill.big', { type: 'button', class: (k === 'teams') === st.teams ? 'or' : 'line', 'aria-pressed': String((k === 'teams') === st.teams),
    on: { click: e => { st.teams = k === 'teams'; [...where.children].forEach((b, i) => { const on = (i === 1) === st.teams; b.classList.toggle('or', on); b.classList.toggle('line', !on); b.setAttribute('aria-pressed', String(on)); }); if (st.slot) loadWeek(); } } },
  k === 'teams' ? 'In videochiamata Teams' : 'In sede')));
  fill(box,
    pageTop({ eyebrow: 'Alma Space · HR Point', heading: title('Prendi un', 'appuntamento'), sub: 'Scegli il motivo, poi un orario libero: arriva l\'invito nel tuo calendario Outlook.',
      actions: [where, d.is_hr || d.can_admin ? h('a.btn', { href: '#/hr-point/hr' }, ic('settings', 15), 'Orari e appuntamenti') : null] }),
    mineBox,
    h('div.hp-grid',
      h('section.cv-card.pad.hp-left', h('div.cv-t5', 'Per cosa?'), typesBox, h('label.cv-fld', h('span', 'Due parole · facoltativo'), note)),
      weekBox));
  drawTypes();
  drawMine();
  fill(view, box);
  loadWeek();
}

// ── H3 · per l'HR ───────────────────────────────────────────────────────────────────────────────────
async function hrView(view, week) {
  fill(view, loading());
  const d = await get(`/api/hr-point/hr${week ? `?week=${week}` : ''}`);
  if (d.can_admin && !store.users.length) await loadUsers().catch(() => {});
  const box = h('div.cv.hp-page');
  const list = d.bookings.length ? d.bookings.map(b => h('div.hp-row',
    h('b.hp-when', `${WD[new Date(`${b.start.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${Number(b.start.slice(8, 10))} · ${b.start.slice(11, 16)}`),
    h('span.cv-grow', h('span', b.user.name), ' · ', h('span.cv-muted', `${b.type_name}${b.private_note ? `: «${b.private_note}»` : ''}`), d.can_admin ? h('span.cv-muted', ` · con ${b.hr.name}`) : null),
    pill(b.teams ? 'Teams' : 'in sede', b.teams ? '' : 'bl'),
    h('button.cv-lnk.cv-small', { type: 'button', on: { click: async () => {
      if (!(await confirmDialog(`Annullare l'appuntamento con ${b.user.name}? Lo avvisiamo.`, { ok: 'Annulla l\'appuntamento', danger: true }))) return;
      await del(`/api/hr-point/bookings/${b.id}`); toast('Appuntamento annullato'); hrView(view, d.week);
    } } }, 'Annulla')))
    : [emptyState('calendar', 'Nessun appuntamento questa settimana.')];
  const left = card({ title: 'Prenotati', count: d.bookings.length, cls: 'hp-booked',
    right: h('span.cv-row', { style: { gap: '6px' } },
      h('button.btn.btn-sm.cv-ico', { type: 'button', 'aria-label': 'Settimana prima', on: { click: () => hrView(view, addDays(d.week, -7)) } }, ic('chevron-left', 15)),
      h('span.cv-small', weekLabel(d.week)),
      h('button.btn.btn-sm.cv-ico', { type: 'button', 'aria-label': 'Settimana dopo', on: { click: () => hrView(view, addDays(d.week, 7)) } }, ic('chevron-right', 15))) },
  h('div.hp-list', list),
  h('p.cv-small.cv-muted', 'Ogni prenotazione è anche un invito Outlook. Chi annulla libera l\'orario per gli altri.'));
  fill(box,
    pageTop({ eyebrow: 'HR Point · per chi è nell\'HR', heading: title('Orari e', 'appuntamenti'), actions: [h('a.btn', { href: '#/hr-point' }, 'Prendi un appuntamento')] }),
    h('div.hp-grid2', left, h('div.hp-col', d.can_admin ? whoCard(d, () => hrView(view, d.week)) : null,
      d.people.some(p => p.id === store.me.id) || !d.can_admin ? hoursCard(d, store.me.id, 'Le mie ore di HR Point') : null,
      // gli amministratori mettono anche le ore degli incaricati
      d.can_admin ? d.people.filter(p => p.id !== store.me.id).map(p => hoursCard(d, p.id, `Ore di HR Point · ${p.name}`)) : null)));
  fill(view, box);
}

// «chi segue cosa» (amministratori e team HR, ALM2-146)
function whoCard(d, refresh) {
  const rows = d.types.map(t => ({ ...t }));
  const people = peopleAccounts().sort((a, b) => a.name.localeCompare(b.name, 'it'));
  const body = h('div.hp-who');
  const draw = () => fill(body,
    h('div.hp-who-h', h('span', 'Appuntamento'), h('span', 'Incaricato HR'), h('span', 'Durata'), h('span', 'Luogo'), h('span', 'Riservato'), h('span')),
    rows.map((t, i) => h('div.hp-who-r', { class: t.active === false ? 'off' : '' },
      h('input.input', { value: t.name, maxlength: 80, 'aria-label': 'Nome dell\'appuntamento', on: { input: e => { t.name = e.target.value; } } }),
      h('select.select', { 'aria-label': 'Incaricato HR', on: { change: e => { t.hr_user_id = Number(e.target.value) || null; } } },
        h('option', { value: '' }, 'Da scegliere'), [...people, ...(t.hr_user_id && !people.some(u => u.id === t.hr_user_id) ? [store.users.find(u => u.id === t.hr_user_id)].filter(Boolean) : [])].map(u => h('option', { value: String(u.id), selected: u.id === t.hr_user_id }, u.name))),
      h('select.select', { 'aria-label': 'Durata', on: { change: e => { t.minutes = Number(e.target.value); } } }, [15, 30, 45, 60].map(m => h('option', { value: String(m), selected: m === t.minutes }, `${m} min`))),
      h('input.input', { value: t.place || '', maxlength: 120, placeholder: 'es. sede di Chieti, ufficio personale', 'aria-label': 'Luogo (vuoto = da concordare o Teams)', on: { input: e => { t.place = e.target.value; } } }),
      h('input', { type: 'checkbox', checked: t.private, 'aria-label': 'Riservato: l\'invito non dice il motivo', on: { change: e => { t.private = e.target.checked; } } }),
      h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => { t.active = t.active === false; draw(); } } }, t.active === false ? 'Riattiva' : 'Togli'))));
  draw();
  const save = h('button.btn.btn-primary.btn-sm', { type: 'button', on: { click: async () => {
    save.disabled = true;
    try { await put('/api/hr-point/types', { types: rows.filter(t => t.name.trim()).map(t => ({ id: t.id, name: t.name, hr_user_id: t.hr_user_id, minutes: t.minutes, private: t.private, place: t.place || '', active: t.active !== false })) }); toast('Salvato: chi segue cosa'); refresh(); } catch { save.disabled = false; }
  } } }, 'Salva');
  return h('section.cv-card.pad.hp-who-card',
    h('div.cv-row', h('div.cv-t5.cv-grow', 'Impostazioni · chi segue cosa'), h('span.cv-small.cv-muted', 'amministratori e team HR')),
    body,
    h('p.cv-small.cv-muted', 'Gli orari che vede chi prenota sono quelli liberi nel calendario Outlook dell\'incaricato, dentro le sue ore di HR Point. Per gli appuntamenti riservati l\'invito non dice il motivo.'),
    h('div.cv-row', { style: { gap: '8px' } },
      h('button.cert-chip', { type: 'button', on: { click: () => { rows.push({ name: '', hr_user_id: null, minutes: 30, private: false, active: true }); draw(); } } }, '+ Tipo di appuntamento'), h('span.cv-grow'), save));
}

// le ore di HR Point di una persona (lun–ven, una fascia per giorno)
function hoursCard(d, uid, label) {
  const mine = d.hours[uid] || [];
  const inputs = [1, 2, 3, 4, 5].map(wd => {
    const x = mine.find(r => r.weekday === wd);
    const s = h('input.input', { type: 'time', value: x?.start_hm || '', 'aria-label': `${WD[wd]} dalle`, step: 900 });
    const e = h('input.input', { type: 'time', value: x?.end_hm || '', 'aria-label': `${WD[wd]} alle`, step: 900 });
    return { wd, s, e, row: h('div.hp-hours-r', h('b', WD[wd]), s, h('span.cv-muted', '–'), e) };
  });
  const save = h('button.btn.btn-sm', { type: 'button', on: { click: async () => {
    const hours = inputs.filter(i => i.s.value && i.e.value).map(i => ({ weekday: i.wd, start: i.s.value, end: i.e.value }));
    const r = await put('/api/hr-point/hours', { user_id: uid, hours }).catch(() => null);
    if (r) toast('Ore di HR Point salvate');
  } } }, 'Salva le ore');
  return h('section.cv-card.pad.hp-hours', h('div.cv-t5', label),
    inputs.map(i => i.row),
    h('p.cv-small.cv-muted', 'Vuoto = quel giorno niente HR Point. Gli orari si tolgono da soli se nel tuo calendario Outlook c\'è già altro (ferie, riunioni).'),
    save);
}

// H1 · per la Home: il mio prossimo appuntamento
export function nextHrCard(b) {
  if (!b) return null;
  return h('section.ag-card.hp-next',
    h('div.ag-card-h', h('h2', 'Il mio prossimo appuntamento HR')),
    h('div.cv-row', { style: { gap: '12px' } },
      h('div.hp-date', h('small', new Date(`${b.start.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { weekday: 'short' }).toUpperCase()), h('b', String(Number(b.start.slice(8, 10))))),
      h('div.cv-small', `${b.start.slice(11, 16)} – ${b.end.slice(11, 16)} · ${b.type_name}`, h('br'), h('span.cv-muted', `con ${b.hr.name}${b.teams ? ' · su Teams' : b.place ? ` · ${b.place}` : ''}`))),
    h('a.cv-small', { href: '#/hr-point' }, 'Cambia o annulla'));
}
