// Fiere nel CRM (ALM2-109, canvas CRM v19 approvato da Dante il 27/11/2026).
// - #/crm/fiere: in corso (con i numeri di oggi), prossime, passate; «+ Nuova fiera» e «Proposte di Alma»;
// - Nuova/Modifica fiera: date, luogo, stand, BU, partecipanti con i loro giorni e il biglietto d'ingresso, evento in Outlook;
// - #/crm/fiere/:id: chi abbiamo conosciuto (biglietto QR, a mano, Alma), da confermare, numeri, per persona, evento di Outlook;
// - #/crm/fiere/proposte: fiere trovate da Alma sul web per ogni BU, «Crea la fiera» già compilata o «Non ci interessa»;
// - fairCheck(): la riga «Conosciuto a …» nei moduli del contatto e dell'azienda nei giorni di fiera.
import { h, fill, toast, fmtDate, loading, confirmDialog } from './ui.js';
import { get, post, patch, del, api } from './api.js';
import { store, loadUsers } from './store.js';
import { peoplePicker } from './people.js';
import { stepDialog } from './crm-commerciale.js';
import { ic, pill, av, pageTop, title, card, emptyState, cvModal, seg } from './crm-v2.js';

const MONTHS = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const FILE_MAX = 10 * 1024 * 1024;
const SRC = { biglietto: ['Biglietto (QR)', 'or'], mano: ['A mano', ''], alma: ['Alma', 'bl'], posta: ['Dalla posta', 'bl'] };
const RESP = { accepted: 'ha accettato', tentativelyAccepted: 'forse', declined: 'ha rifiutato', none: 'in attesa', notResponded: 'in attesa', organizer: 'organizza' };
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const firstName = n => String(n || '').split(' ')[0];
const dateBox = iso => { const [, m, d] = String(iso).split('-').map(Number); return h('div.fr-date', { 'aria-hidden': 'true' }, h('b', String(d)), h('span', MONTHS[m - 1])); };
const when = iso => { const d = new Date(iso); const day = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }); const t = d.toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
  return day === todayIso() ? `oggi ${t}` : `${fmtDate(day)} ${t}`; };
const dayOfFair = f => { const n = Math.round((Date.parse(`${todayIso()}T12:00:00Z`) - Date.parse(`${f.date_from}T12:00:00Z`)) / 864e5) + 1;
  const tot = Math.round((Date.parse(`${f.date_to}T12:00:00Z`) - Date.parse(`${f.date_from}T12:00:00Z`)) / 864e5) + 1; return tot > 1 ? `Oggi · giorno ${n} di ${tot}` : 'Oggi'; };
const avs = people => h('span.fr-avs', people.slice(0, 5).map(p => av(p.name, 'bl')), people.length > 5 ? h('span.cv-small', `+${people.length - 5}`) : null);
const buLabel = k => (store.crmData?.asa || []).find(a => a.key === k)?.label || k;
const peopleText = f => (f.people.length ? `${f.people.length} ${f.people.length === 1 ? 'partecipante' : 'partecipanti'}` : 'nessun partecipante');

// ── la riga «Conosciuto a …» (moduli del contatto e dell'azienda) ──────────────────────────────
export function fairCheck(box) {
  let on = true, fair = null;
  get('/api/crm/fiere/oggi', { quiet: true }).then(r => {
    fair = r?.fair || null;
    if (!fair) return;
    const cb = h('input', { type: 'checkbox', checked: true, 'aria-label': `Conosciuto a ${fair.name}`, on: { change: e => { on = e.target.checked; } } });
    fill(box, h('label.fr-check', cb, h('span', h('b', `Conosciuto a ${fair.name}`),
      h('small', 'Sei tra i partecipanti e oggi è giorno di fiera: origine «Fiera o evento», collegato alla fiera. Togli la spunta se non c\'entra.'))));
  }).catch(() => {});
  return { body: () => (fair && !on ? { fiera: false } : {}) };
}
export const fairOfToday = () => get('/api/crm/fiere/oggi', { quiet: true }).then(r => r?.fair || null).catch(() => null);

// ── pagine ───────────────────────────────────────────────────────────────────────────────────
export async function fierePage(container, parts, data) {
  const box = h('div.cv', loading());
  fill(container, box);
  if (parts[0] === 'proposte') return proposte(box, data);
  if (Number(parts[0])) return scheda(box, Number(parts[0]), data);
  return elenco(box, data);
}

async function elenco(box, data) {
  const r = await get('/api/crm/fiere');
  const nuova = () => fairDialog({ data, onSaved: f => { location.hash = `#/crm/fiere/${f.id}`; } });
  const row = f => h('a.fr-row', { href: `#/crm/fiere/${f.id}` }, dateBox(f.date_from),
    h('div.cv-grow', h('b', f.name), h('div.cv-small.cv-muted', [f.place, f.range, peopleText(f)].filter(Boolean).join(' · '))),
    f.phase === 'passata' ? h('span.cv-small', `${f.numbers.contacts} contatti · ${f.numbers.subjects} aziende`)
      : f.in_outlook ? pill('In Outlook', 'bl') : f.people.length ? null : pill('Da organizzare'));
  fill(box,
    pageTop({ eyebrow: 'CRM', heading: title('Le', 'fiere'), sub: 'Chi ci va, l\'evento in Outlook, e i contatti conosciuti lì segnati da soli.',
      actions: [h('a.btn.fr-ai', { href: '#/crm/fiere/proposte' }, ic('sparkles', 15), r.proposte ? `Proposte di Alma · ${r.proposte}` : 'Proposte di Alma'),
        h('button.btn.btn-primary', { type: 'button', on: { click: nuova } }, ic('plus', 15), 'Nuova fiera')] }),
    r.in_corso.length ? [h('div.fr-sect.gr', 'IN CORSO'), r.in_corso.map(f => h('section.cv-card.fr-live',
      dateBox(f.date_from),
      h('div.cv-grow', h('div.cv-row.cv-wrap', { style: { gap: '8px' } }, h('b.fr-live-t', f.name), pill(dayOfFair(f), 'gr')),
        h('div.cv-small', [f.place, f.stand, f.range, f.bu && `BU ${buLabel(f.bu)}`].filter(Boolean).join(' · ')),
        h('div.cv-row', { style: { gap: '8px', marginTop: '6px' } }, avs(f.people), h('span.cv-small.cv-muted', `${peopleText(f)}${f.in_outlook ? ' · in Outlook' : ''}`))),
      h('div.fr-nums', [[f.numbers.contacts, 'contatti'], [f.numbers.subjects, 'aziende nuove'], [f.numbers.from_card, 'dal biglietto']].map(([n, l]) => h('div', h('b', String(n)), h('span', l)))),
      h('a.btn', { href: `#/crm/fiere/${f.id}` }, 'Apri ›')))] : null,
    h('div.fr-cols',
      card({ title: 'Prossime', count: r.prossime.length }, r.prossime.length ? r.prossime.map(row)
        : emptyState('landmark', 'Nessuna fiera in programma.', h('button.btn.btn-sm', { type: 'button', on: { click: nuova } }, 'Nuova fiera'))),
      card({ title: 'Passate', count: r.passate.length }, r.passate.length ? r.passate.slice(0, 20).map(row) : emptyState('landmark', 'Le fiere finite restano qui con i loro contatti.'))));
}

async function scheda(box, id, data) {
  let f;
  try { f = await get(`/api/crm/fiere/${id}`); } catch { fill(box, card({ title: 'Fiera' }, emptyState('landmark', 'Questa fiera non c\'è più.', h('a.btn.btn-sm', { href: '#/crm/fiere' }, 'Tutte le fiere')))); return; }
  const again = () => scheda(box, id, data);
  let filter = 'tutti';
  const list = h('div');
  const rows = () => {
    const base = [
      ...f.leads.map(l => ({ kind: 'lead', name: [l.first_name, l.last_name].filter(Boolean).join(' ') || l.email, company: l.company ? `${l.company} · ha lasciato i contatti dal QR` : 'ha lasciato i contatti dal QR', src: 'biglietto', user: l.user_name, at: l.created_at, l })),
      ...f.contacts.map(c => ({ kind: 'c', name: c.contact_name || c.subject_name, company: c.contact_id ? (c.contact_company ? c.contact_company : 'senza azienda') : (c.subject_new ? 'nuova azienda' : 'azienda già nel CRM'),
        src: c.source, user: c.user_name, at: c.created_at, c, href: c.contact_id ? `#/crm/contatti/${c.contact_id}` : `#/crm/scheda/${c.subject_id}` })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return filter === 'confermare' ? base.filter(x => x.kind === 'lead') : filter === 'senza' ? base.filter(x => x.kind === 'c' && !x.c.open_tasks) : base;
  };
  const task = c => {
    const subjectId = c.subject_id || c.contact_subject_id;
    if (!subjectId) { toast('Collega prima il contatto a un\'azienda', 'err'); return; }
    stepDialog({ subjectId, subjectName: c.subject_name || c.contact_company, contacts: [], contactId: c.contact_id || null, defaultOwner: store.me.id, onSaved: again });
  };
  const drawList = () => {
    const r = rows();
    fill(list, r.length ? h('div.fr-table', { role: 'table', 'aria-label': 'Chi abbiamo conosciuto' },
      h('div.fr-tr.fr-th', { role: 'row' }, ['Persona · azienda', 'Come', 'Chi', 'Quando', ''].map(x => h('span', { role: 'columnheader' }, x))),
      r.map(x => h('div.fr-tr', { role: 'row', class: x.kind === 'lead' ? 'todo' : '' },
        h('div', { role: 'cell' }, x.href ? h('a.fr-name', { href: x.href }, x.name) : h('b.fr-name', x.name), h('div.cv-small.cv-muted', x.company)),
        h('span', { role: 'cell' }, pill(SRC[x.src]?.[0] || x.src, SRC[x.src]?.[1] || '')),
        h('span.cv-small', { role: 'cell' }, firstName(x.user) || '—'),
        h('span.cv-small', { role: 'cell' }, when(x.at)),
        h('span', { role: 'cell' }, x.kind === 'lead' ? h('a.btn.btn-sm.btn-primary', { href: '#/crm/contatti/biglietti' }, 'Conferma')
          : x.c.open_tasks ? h('span.cv-small.fr-ok', `${x.c.open_tasks} ${x.c.open_tasks === 1 ? 'compito' : 'compiti'}`)
            : h('button.btn.btn-sm', { type: 'button', on: { click: () => task(x.c) } }, 'Dai un compito')))))
      : emptyState('users', f.phase === 'prossima' ? 'La fiera non è ancora cominciata: i contatti conosciuti lì arriveranno qui da soli.' : 'Nessun contatto, per ora.',
        f.phase === 'prossima' ? null : h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: collega } }, ic('link', 13), 'Collega i miei contatti di quei giorni')));
  };
  const collega = () => linkDaysDialog(f, again);
  const nTodo = f.leads.length, nNoTask = f.contacts.filter(c => !c.open_tasks).length;
  const filters = seg([['tutti', 'Tutti', f.contacts.length + f.leads.length], ['confermare', 'Da confermare', nTodo], ['senza', 'Senza compito', nNoTask]], filter, k => { filter = k; drawList(); }, { label: 'Quali contatti' });
  drawList();
  const me = store.me.id;
  const ticketFor = uid => f.tickets.find(t => t.user_id === uid) || null;
  const common = f.tickets.find(t => !t.user_id);
  const upload = uid => pickFile(async file => { await uploadTicket(f.id, uid, file); toast('Biglietto caricato'); again(); });
  const statusPill = f.phase === 'in_corso' ? pill(`In corso · ${dayOfFair(f).replace('Oggi · ', '')}`, 'gr') : f.phase === 'prossima' ? pill('Prossima', 'or') : pill('Passata');
  fill(box,
    h('a.cv-crumb', { href: '#/crm/fiere' }, ic('chevron-left', 14), 'Fiere'),
    h('section.cv-card.pad.fr-head', dateBox(f.date_from),
      h('div.cv-grow',
        h('div.cv-row.cv-wrap', { style: { gap: '8px 10px' } }, h('h1.cv-head-name', f.name), statusPill, f.in_outlook ? pill('In Outlook', 'bl') : null),
        h('div.cv-small', [f.range, f.place, f.stand, f.bu && `BU ${buLabel(f.bu)}`].filter(Boolean).join(' · ')),
        f.website ? h('a.cv-small', { href: f.website, target: '_blank', rel: 'noopener' }, 'Sito della fiera') : null,
        f.outlook_error ? h('div.fr-warn', h('span.fr-bang', '!'), f.outlook_error) : null),
      h('div.cv-head-acts',
        f.can_edit ? h('button.btn', { type: 'button', on: { click: () => fairDialog({ data, fair: f, onSaved: again }) } }, ic('pencil', 15), 'Modifica') : null,
        f.can_edit ? h('button.btn.btn-ghost', { type: 'button', 'aria-label': 'Cancella la fiera', on: { click: async () => {
          if (!await confirmDialog(`Cancellare «${f.name}»?${f.in_outlook ? ' L\'evento in Outlook viene annullato e i partecipanti ricevono l\'annullamento.' : ''} I contatti restano nel CRM.`, { ok: 'Cancella', danger: true })) return;
          await del(`/api/crm/fiere/${f.id}`); toast('Fiera cancellata'); location.hash = '#/crm/fiere';
        } } }, ic('trash', 15)) : null)),
    h('div.fr-kpis', [[f.numbers.contacts, 'contatti conosciuti'], [f.numbers.subjects, 'aziende nel CRM'], [f.numbers.from_card, 'dal biglietto (QR)'], [f.open_tasks, 'compiti del dopo fiera']]
      .map(([n, l]) => h('div.cv-card.fr-kpi', h('b', String(n)), h('span', l)))),
    h('div.cv-cols.w400',
      card({ title: 'Chi abbiamo conosciuto', right: [filters, f.phase === 'prossima' ? null : h('button.btn.btn-sm', { type: 'button', on: { click: collega } }, ic('link', 13), 'Collega i miei contatti')] }, list,
        h('p.cv-small.cv-muted.fr-foot', `Entra qui da solo chi un partecipante mette nel CRM nei suoi giorni di fiera (a mano, con Alma o dalla foto del biglietto) e chi lascia i suoi dati dal QR del biglietto. Sulle aziende nuove l'origine diventa «Fiera o evento».`)),
      h('div.cv-stack',
        card({ title: 'Chi ci va', count: f.people.length }, f.people.length ? f.people.map(p => {
          const t = ticketFor(p.user_id) || null;
          const canUp = f.can_edit || p.user_id === me;
          return h('div.fr-person', av(p.name, 'bl'), h('div.cv-grow', h('b', p.name), h('div.cv-small.cv-muted', p.day_from || p.day_to ? rangeOf(p.day_from || f.date_from, p.day_to || f.date_to) : 'tutti i giorni')),
            t ? h('a.cv-pill.gr', { href: `/api/crm/fiere/biglietti/${t.id}`, target: '_blank', rel: 'noopener', title: t.name }, ic('ticket', 13), 'Biglietto')
              : common ? h('a.cv-pill', { href: `/api/crm/fiere/biglietti/${common.id}`, target: '_blank', rel: 'noopener' }, 'Biglietto comune')
                : canUp ? h('button.btn.btn-sm', { type: 'button', on: { click: () => upload(p.user_id) } }, ic('plus', 13), 'Biglietto') : h('span.cv-small.cv-muted', 'senza biglietto'),
            t && canUp ? h('button.btn.btn-ghost.btn-sm.cv-ico', { type: 'button', 'aria-label': `Cambia il biglietto di ${p.name}`, on: { click: () => upload(p.user_id) } }, ic('refresh-cw', 13)) : null);
        }) : emptyState('users', 'Nessun partecipante.', f.can_edit ? h('button.btn.btn-sm', { type: 'button', on: { click: () => fairDialog({ data, fair: f, onSaved: again }) } }, 'Aggiungi') : null),
        f.can_edit ? h('div.fr-pad', h('button.cv-lnk', { type: 'button', on: { click: () => upload(null) } }, common ? 'Cambia il biglietto comune' : '+ Un biglietto uguale per tutti')) : null),
        Object.keys(f.per_person).length ? card({ title: 'Per persona' }, Object.entries(f.per_person).sort((a, b) => b[1] - a[1]).map(([n, c]) => h('div.fr-pp', h('span', n), h('b', String(c))))) : null,
        f.in_outlook ? card({ title: 'Evento in Outlook', icon: 'calendar' }, h('div.fr-pad',
          h('div.cv-small', `«${f.name} · Almacis» · tutto il giorno · ${f.range}${f.place ? ` · ${f.place}` : ''}`),
          f.replies ? h('div.cv-small', f.replies.length ? f.replies.map(r => `${firstName(r.name || r.email)}: ${RESP[r.response] || r.response}`).join(' · ') : 'Nessun invitato oltre a chi organizza') : null,
          f.outlook_link ? h('a.cv-small', { href: f.outlook_link, target: '_blank', rel: 'noopener' }, 'Apri in Outlook') : null)) : null)));
}
const rangeOf = (a, b) => { const [, ma, da] = a.split('-').map(Number), [, mb, db] = b.split('-').map(Number);
  return a === b ? `${da} ${MONTHS[ma - 1].toLowerCase()}` : ma === mb ? `${da}–${db} ${MONTHS[ma - 1].toLowerCase()}` : `${da} ${MONTHS[ma - 1].toLowerCase()} – ${db} ${MONTHS[mb - 1].toLowerCase()}`; };

// ── Collega dopo: le aziende e i contatti che ho messo nel CRM nei giorni della fiera (Dante 29/11) ──────────
// Elenco con le spunte (tutte accese), giorni prima/dopo da scegliere; si collega solo quello che resta spuntato.
function linkDaysDialog(f, onDone) {
  let prima = 0, dopo = 1, found = { subjects: [], contacts: [] };
  const off = new Set(); // 's:12', 'c:40' = spunta tolta
  const list = h('div.fr-link-list', loading());
  const count = h('span.cv-small.cv-muted');
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const subject_ids = found.subjects.filter(s => !off.has(`s:${s.id}`)).map(s => s.id);
    const contact_ids = found.contacts.filter(c => !off.has(`c:${c.id}`)).map(c => c.id);
    if (!subject_ids.length && !contact_ids.length) return toast('Nessuna scheda spuntata', 'err');
    ok.disabled = true;
    try {
      const r = await post(`/api/crm/fiere/${f.id}/collega-giorni`, { subject_ids, contact_ids, prima, dopo });
      m.close(); toast(`${r.added} ${r.added === 1 ? 'scheda collegata' : 'schede collegate'} a ${f.name}`); onDone?.();
    } catch { ok.disabled = false; }
  } } }, 'Collega');
  const recount = () => {
    const n = found.subjects.filter(s => !off.has(`s:${s.id}`)).length + found.contacts.filter(c => !off.has(`c:${c.id}`)).length;
    count.textContent = `${n} su ${found.subjects.length + found.contacts.length} spuntat${n === 1 ? 'a' : 'e'}`;
    ok.disabled = !n;
  };
  const row = (key, name, sub) => h('label.fr-link-row',
    h('input', { type: 'checkbox', checked: !off.has(key), 'aria-label': name, on: { change: e => { if (e.target.checked) off.delete(key); else off.add(key); recount(); } } }),
    h('span.cv-grow', h('b', name), h('span.cv-small.cv-muted', sub)));
  const load = async () => {
    fill(list, loading());
    found = await get(`/api/crm/fiere/${f.id}/da-collegare?prima=${prima}&dopo=${dopo}`);
    const all = found.subjects.length + found.contacts.length;
    fill(list, all ? [
      found.contacts.length ? [h('div.fr-sect', `CONTATTI · ${found.contacts.length}`), found.contacts.map(c => row(`c:${c.id}`, c.name || 'Contatto senza nome', [c.company || 'senza azienda', when(c.created_at)].join(' · ')))] : null,
      found.subjects.length ? [h('div.fr-sect', `AZIENDE · ${found.subjects.length}`), found.subjects.map(s => row(`s:${s.id}`, s.name, [s.city, when(s.created_at)].filter(Boolean).join(' · ')))] : null,
    ] : emptyState('users', 'Nessuna scheda tua di quei giorni da collegare: o sono già nella fiera, o le ha create qualcun altro.'));
    recount();
  };
  const daysSeg = (label, val, set) => h('div.cv-fld', h('span', label), seg([[0, 'Nessuno'], [1, '1 giorno'], [2, '2 giorni'], [3, '3 giorni']], val, k => { set(Number(k)); load(); }, { label }));
  const m = cvModal({
    size: 'md',
    title: h('div', h('h2', 'Collega i miei contatti'), h('div.cv-subh', `Le aziende e i contatti che hai messo nel CRM ${f.range}`)),
    body: h('div.en-form',
      h('div.cv-grid2', daysSeg('Anche i giorni prima', prima, n => { prima = n; }), daysSeg('Anche i giorni dopo', dopo, n => { dopo = n; })),
      list,
      h('span.cv-hint', 'Togli la spunta a chi non c\'entra. Chi colleghi compare in «Chi abbiamo conosciuto» e la fiera si vede nella sua scheda.')),
    actions: [count, h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
  load().catch(() => fill(list, emptyState('users', 'Non riesco a leggere le schede di quei giorni.')));
}

function pickFile(onPick) {
  const inp = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, on: { change: async () => {
    const file = inp.files?.[0]; inp.remove();
    if (!file) return;
    if (file.size > FILE_MAX) return toast('Il file supera 10 MB', 'err');
    try { await onPick(file); } catch { /* l'errore lo mostra api.js */ }
  } } });
  document.body.append(inp);
  inp.click();
}
const uploadTicket = (fairId, uid, file) => api('POST', `/api/crm/fiere/${fairId}/biglietti?${uid ? `user_id=${uid}&` : ''}name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}`, file,
  { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });

// ── Nuova / Modifica fiera (V19-2) ───────────────────────────────────────────────────────────
function fairDialog({ data, fair = null, preset = {}, onSaved }) {
  const v0 = fair || preset;
  const inp = (attrs, value) => h('input.input', { ...attrs, value: value || '' });
  const name = inp({ placeholder: 'Ecomondo 2026', maxlength: 200, 'aria-label': 'Nome della fiera' }, v0.name);
  const from = inp({ type: 'date', 'aria-label': 'Dal' }, v0.date_from), to = inp({ type: 'date', 'aria-label': 'Al' }, v0.date_to);
  from.addEventListener('change', () => { if (!to.value || to.value < from.value) to.value = from.value; });
  const place = inp({ placeholder: 'Rimini Fiera, via Emilia 155, Rimini', maxlength: 300 }, v0.place);
  const stand = inp({ placeholder: 'Padiglione B5, stand 112', maxlength: 200 }, v0.stand);
  const website = inp({ type: 'url', placeholder: 'https://…', maxlength: 500 }, v0.website);
  const asa = (data?.asa || store.crmData?.asa || []);
  const bu = h('select.select', { 'aria-label': 'BU' }, h('option', { value: '' }, '—'), asa.map(a => h('option', { value: a.key, selected: a.key === v0.bu }, a.label)));
  const outlook = h('input', { type: 'checkbox', checked: fair ? fair.outlook : true, 'aria-label': 'Metti la fiera nel calendario Outlook' });
  // partecipanti: chi + i suoi giorni (vuoti = tutti) + biglietto da caricare dopo il salvataggio
  let people = (fair?.people || [{ user_id: store.me.id }]).map(p => ({ user_id: p.user_id, day_from: p.day_from || '', day_to: p.day_to || '' }));
  const tickets = new Map(); // user_id → File (caricati dopo il salvataggio)
  const list = h('div.fr-plist');
  const userName = id => store.users.find(u => u.id === id)?.name || '';
  const drawPeople = () => fill(list, people.map(p => h('div.fr-prow', av(userName(p.user_id), 'bl'),
    h('b.cv-grow', userName(p.user_id), p.user_id === store.me.id ? h('span.cv-muted', ' · tu') : null),
    fair?.people?.find(x => x.user_id === p.user_id)?.ticket || tickets.has(p.user_id) ? pill(tickets.has(p.user_id) ? 'Biglietto pronto' : 'Biglietto', 'gr')
      : h('button.btn.btn-sm', { type: 'button', on: { click: () => pickFile(file => { tickets.set(p.user_id, file); drawPeople(); }) } }, ic('plus', 13), 'Biglietto'),
    h('button.btn.btn-ghost.btn-sm.cv-ico', { type: 'button', 'aria-label': `Togli ${userName(p.user_id)}`, on: { click: () => { people = people.filter(x => x !== p); drawPeople(); } } }, ic('x', 14)),
    h('span.fr-days', 'Giorni',
      h('input.input.fr-day', { type: 'date', value: p.day_from, min: from.value || undefined, max: to.value || undefined, 'aria-label': `Primo giorno di ${userName(p.user_id)}`, on: { change: e => { p.day_from = e.target.value; } } }),
      '–',
      h('input.input.fr-day', { type: 'date', value: p.day_to, min: from.value || undefined, max: to.value || undefined, 'aria-label': `Ultimo giorno di ${userName(p.user_id)}`, on: { change: e => { p.day_to = e.target.value; } } }),
      h('span.cv-hint', 'vuoti = tutti i giorni')))));
  // il selettore aggiunge le persone alla lista e si svuota (la lista sopra è quella vera, con giorni e biglietto)
  const pickBox = h('div');
  const mountPicker = () => fill(pickBox, peoplePicker({ selected: [], label: '+ Collega', onChange: ids => {
    for (const id of ids) if (!people.some(p => p.user_id === id)) people.push({ user_id: id, day_from: '', day_to: '' });
    drawPeople(); mountPicker();
  } }).el);
  mountPicker();
  drawPeople();
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    if (!name.value.trim()) return toast('Scrivi il nome della fiera', 'err');
    if (!from.value) return toast('Scegli il primo giorno', 'err');
    save.disabled = true;
    const body = { name: name.value, date_from: from.value, date_to: to.value || from.value, place: place.value, stand: stand.value, website: website.value, bu: bu.value,
      outlook: outlook.checked, people: people.map(p => ({ user_id: p.user_id, day_from: p.day_from || null, day_to: p.day_to || null })), ...(preset.suggestion_id ? { suggestion_id: preset.suggestion_id } : {}) };
    try {
      const saved = fair ? await patch(`/api/crm/fiere/${fair.id}`, body) : await post('/api/crm/fiere', body);
      for (const [uid, file] of tickets) if (people.some(p => p.user_id === uid)) await uploadTicket(saved.id, uid, file).catch(() => toast(`Il biglietto di ${userName(uid)} non si è caricato`, 'err'));
      m.close();
      toast(`${fair ? 'Fiera salvata' : 'Fiera creata'}${saved.in_outlook ? ' · è in Outlook' : ''}${saved.outlook_error ? ` · Outlook: ${saved.outlook_error}` : ''}`);
      onSaved?.(saved);
    } catch { save.disabled = false; }
  } } }, fair ? 'Salva' : 'Crea la fiera');
  const fld = (label, el) => h('label.cv-fld', h('span', label), el);
  const m = cvModal({
    size: 'md',
    title: h('div', h('h2', fair ? `Modifica ${fair.name}` : 'Nuova fiera'), h('div.cv-subh', 'Salvata, va nel calendario Outlook di chi ci va')),
    body: h('div.en-form', fld('Nome della fiera', name), h('div.cv-grid2', fld('Dal', from), fld('Al', to)), h('div.cv-grid2', fld('Dove', place), fld('Stand · facoltativo', stand)),
      h('div.cv-fld', h('span', 'Partecipanti · chi di Almacis ci va'), list, pickBox,
        h('span.cv-hint', 'Giorni vuoti = tutti i giorni della fiera. Biglietto d\'ingresso: PDF, foto o QR della registrazione; chi lo riceve per email può caricarlo da solo dalla fiera.')),
      h('label.fr-outlook', outlook, h('span', h('b', 'Metti la fiera nel calendario Outlook'),
        h('small', 'Un evento di tutto il giorno nel tuo calendario, con i partecipanti invitati. Se cambi date o partecipanti si aggiorna da solo; se cancelli la fiera viene annullato.'))),
      h('div.cv-grid2', fld('BU · facoltativo', bu), fld('Sito della fiera · facoltativo', website))),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
  });
  if (!store.users?.length) loadUsers().then(drawPeople).catch(() => {});
  setTimeout(() => name.focus(), 50);
}

// ── Proposte di Alma (V19-5) ─────────────────────────────────────────────────────────────────
async function proposte(box, data) {
  let r = await get('/api/crm/fiere/proposte');
  let bu = '';
  const draw = () => {
    const label = k => r.bus.find(b => b.key === k)?.label || k;
    const shown = r.proposte.filter(x => !bu || x.bu === bu);
    const groups = [...new Set(shown.map(x => x.bu))];
    const cardOf = x => h('section.cv-card.fr-sug',
      h('div.cv-row', { style: { gap: '8px' } }, h('b.cv-grow', x.name), x.fair_id ? pill('Già nelle fiere', 'gr') : pill(label(x.bu), 'line')),
      h('div.cv-small', [x.range || 'date non ancora uscite', x.place].filter(Boolean).join(' · ')),
      x.why ? h('p.cv-small', h('b', 'Perché: '), x.why) : null,
      h('div.cv-small.cv-muted', 'Trovata da Alma', x.source_url ? [' · ', h('a', { href: x.source_url, target: '_blank', rel: 'noopener' }, 'fonte')] : null,
        x.website && x.website !== x.source_url ? [' · ', h('a', { href: x.website, target: '_blank', rel: 'noopener' }, 'sito della fiera')] : null),
      x.fair_id ? h('a.cv-small', { href: `#/crm/fiere/${x.fair_id}` }, 'Apri la fiera')
        : h('div.cv-row', { style: { gap: '8px' } },
          h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: () => fairDialog({ data, preset: { name: x.name, date_from: x.date_from, date_to: x.date_to, place: x.place, website: x.website, bu: x.bu, suggestion_id: x.id },
            onSaved: f => { location.hash = `#/crm/fiere/${f.id}`; } }) } }, 'Crea la fiera'),
          h('button.btn.btn-sm', { type: 'button', on: { click: async () => { await post(`/api/crm/fiere/proposte/${x.id}`, { status: 'scartata' }); toast(`«${x.name}» tolta: Alma non la ripropone`); r = await get('/api/crm/fiere/proposte'); draw(); } } }, 'Non ci interessa')));
    const counts = Object.fromEntries(r.bus.map(b => [b.key, r.proposte.filter(x => x.bu === b.key).length]));
    fill(box,
      h('a.cv-crumb', { href: '#/crm/fiere' }, ic('chevron-left', 14), 'Fiere'),
      pageTop({ eyebrow: 'Proposte di Alma', heading: title('Le fiere dei', 'nostri settori'),
        sub: 'Alma cerca sul web, per ogni BU, le fiere dei prossimi 12 mesi in Italia e le grandi europee, con date, luogo e il sito come fonte. Un giro al mese da sola, oppure «Cerca adesso».',
        actions: [r.can_search ? h('button.btn', { type: 'button', disabled: r.running || undefined, on: { click: search } }, r.running ? h('span.spinner') : ic('sparkles', 15), r.running ? 'Alma sta cercando…' : 'Cerca adesso') : null] }),
      h('div.fr-filter', seg([['', 'Tutte', r.proposte.length], ...r.bus.filter(b => counts[b.key]).map(b => [b.key, b.label, counts[b.key]])], bu, k => { bu = k; draw(); }, { label: 'BU' })),
      shown.length ? groups.map(g => [h('div.fr-sect', `${label(g).toUpperCase()} · ${shown.filter(x => x.bu === g).length}`), h('div.fr-grid', shown.filter(x => x.bu === g).map(cardOf))])
        : card({ title: 'Proposte' }, emptyState('sparkles', r.last_search ? 'Nessuna fiera nuova da proporre.' : 'Alma non ha ancora cercato: premi «Cerca adesso».')),
      r.last_search ? h('p.cv-small.cv-muted', `Ultima ricerca ${fmtDate(String(r.last_search.at).slice(0, 10))}: ${r.last_search.found} ${r.last_search.found === 1 ? 'fiera nuova' : 'fiere nuove'}${r.last_search.error ? ' (una BU non ha risposto)' : ''}.`) : null);
  };
  async function search() {
    r.running = true; draw();
    try { const out = await post('/api/crm/fiere/proposte/cerca', bu ? { bu } : {}); toast(out.found ? `Alma ha trovato ${out.found} ${out.found === 1 ? 'fiera nuova' : 'fiere nuove'}` : 'Nessuna fiera nuova'); } catch { /* mostrato da api.js */ }
    r = await get('/api/crm/fiere/proposte');
    draw();
  }
  draw();
}
