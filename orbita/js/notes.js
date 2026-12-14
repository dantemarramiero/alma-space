// Note con data su progetti e ticket (come le note del CRM di MyWinery): tipo, data, titolo facoltativo,
// «fissa in alto», autore e «modificata il». Le modifica chi le ha scritte (o un amministratore);
// dopo l'eliminazione c'è «Annulla» per qualche secondo. Nel progetto compaiono anche le note dei suoi ticket.
// Scrivendo @ compare l'elenco dei colleghi: chi viene menzionato riceve una notifica (se vede il progetto o il ticket).
import { h, clear, fill, avatar, toast, fmtDate, fmtDateTime, today, loading } from './ui.js';
import { icon } from './icons.js';
import { get, post, patch, del } from './api.js';
import { store, userById, userByHandle, projectById } from './store.js';
import { withMentions } from './social.js';
import { openMeeting, meetingWhen, noteFileLinks, uploadNoteFiles } from './project-meetings.js';

export const NOTE_KINDS = [['nota', 'Nota'], ['telefonata', 'Telefonata'], ['riunione', 'Riunione'], ['decisione', 'Decisione']];
const KIND_LABEL = Object.fromEntries(NOTE_KINDS);
const canEdit = n => n.author_id === store.me.id || Boolean(store.me.is_admin);

function linkify(text) {
  const out = [];
  let last = 0;
  for (const m of String(text || '').matchAll(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])|(?<![\w.@])@([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)/gi)) {
    out.push(text.slice(last, m.index));
    if (m[1]) out.push(h('a.link', { href: m[1], target: '_blank', rel: 'noopener noreferrer' }, m[1]));
    else {
      const u = userByHandle(m[2]);
      out.push(u ? h('a.mention', { href: `#/u/${u.id}`, title: u.name }, `@${m[2]}`) : m[0]);
    }
    last = m.index + m[0].length;
  }
  out.push(String(text || '').slice(last));
  return out;
}

// Messaggio in basso con «Annulla» (l'eliminazione si può ripristinare).
// ALM2-154: «@Nome» di un'azienda o di un contatto citati diventa il link alla sua scheda; il resto come sempre
const refHref = r => (r.type === 's' ? `#/crm/scheda/${r.id}` : `#/crm/contatti/${r.id}`);
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function bodyWithRefs(text, refs) {
  const list = (refs || []).filter(r => r.name).sort((a, b) => b.name.length - a.name.length);
  if (!list.length) return linkify(text);
  const re = new RegExp(`@(${list.map(r => escRe(r.name)).join('|')})`, 'g');
  const out = [];
  let last = 0;
  for (const m of String(text || '').matchAll(re)) {
    out.push(...linkify(text.slice(last, m.index)));
    const r = list.find(x => x.name === m[1]);
    out.push(h('a.nt-ref', { href: refHref(r), title: r.type === 's' ? 'Apri la scheda dell\'azienda' : 'Apri la scheda del contatto' }, r.name));
    last = m.index + m[0].length;
  }
  out.push(...linkify(String(text || '').slice(last)));
  return out;
}
const homeHref = n => (n.subject_id ? `#/crm/scheda/${n.subject_id}` : n.contact_id ? `#/crm/contatti/${n.contact_id}` : null);

function undoToast(message, onUndo) {
  const root = document.getElementById('toasts');
  if (!root) return;
  let done = false;
  const el = h('div.toast.nt-undo', h('span', message), h('button', { type: 'button', on: { click: async () => {
    if (done) return;
    done = true;
    el.remove();
    await onUndo();
  } } }, 'Annulla'));
  root.append(el);
  setTimeout(() => { done = true; el.remove(); }, 6000);
}

// box: dove disegnare; url: /api/projects/:id/notes oppure /api/tickets/:id/notes;
// showTicket: nel progetto, le note dei ticket portano il collegamento al ticket; onCount(n): per i contatori.
// CRM: api/filesApi = indirizzi delle note del CRM, openMeetingFn = apre l'incontro del CRM, origins = filtro
// «Solo della scheda / Dei contatti / Degli incontri» e la riga «tramite <contatto>» (n.via).
// ALM2-190: callPeople() = con chi si apre «Registra chiamata» (le persone e le aziende di questa scheda), callProjects()
// = i progetti già collegati; here = { type: 's'|'c'|'p', id } della scheda, che non si ripete in «Anche su».
// ALM2-193: only = 'calls' → tab Chiamate (solo le chiamate, «Registra chiamata» in alto a destra);
// only = 'notes' → tab Note senza le chiamate, che hanno il loro tab accanto a Incontri.
export function notesPanel(box, { only = null, url, showTicket = false, onCount, title = 'Note', api: noteApi = '/api/notes', filesApi = '/api/note-files', openMeetingFn = null, origins = null, crmRefs = false, callPeople = null, callProjects = null, callFrom = '', here = null } = {}) {
  let notes = [], editing = null, adding = false, filter = 'all', origin = 'all';
  const listBox = h('div.nt-list', loading());
  // testata compatta (Dante 20/11: «quanto sono brutte le note»): titolo e numero, cerca e «Nuova nota» sulla stessa riga;
  // sotto i filtri come pillole piccole su una riga sola (tipo con il numero, provenienza in un menu), solo se ci sono note
  const search = h('input.nt-search2', { type: 'search', placeholder: 'Cerca nelle note…', 'aria-label': 'Cerca nelle note' });
  const count = h('span.nt-count');
  const startNew = () => { adding = true; editing = null; draw(); };
  const newBtn = h('button.btn.btn-primary.btn-sm', { type: 'button', on: { click: startNew } }, icon('plus', { size: 14 }), 'Nuova nota');
  const kinds = h('div.nt-chips', { role: 'radiogroup', 'aria-label': 'Tipo di nota' });
  const drawKinds = () => fill(kinds, [['all', 'Tutte'], ...NOTE_KINDS].map(([k, label]) => {
    const n = k === 'all' ? notes.length : notes.filter(x => x.kind === k).length;
    if (k !== 'all' && !n && filter !== k) return null;
    return h('button.nt-chip', { type: 'button', role: 'radio', 'aria-checked': String(k === filter), class: [k === filter ? 'on' : '', `k-${k}`].join(' '),
      on: { click: () => { filter = k; draw(); } } }, k !== 'all' ? h('i') : null, label, h('span', String(n)));
  }));
  search.addEventListener('input', draw);
  const originSel = origins ? h('select.nt-origin', { 'aria-label': 'Da dove vengono' }, [['all', 'Da: tutte le provenienze'], ['own', origins], ['via', 'Dei contatti'], ['meeting', 'Degli incontri'], ...(crmRefs ? [['cited', 'Dove è citata']] : [])].map(([k, label]) => h('option', { value: k }, label))) : null;
  originSel?.addEventListener('change', () => { origin = originSel.value; originSel.classList.toggle('on', origin !== 'all'); draw(); });
  const originOf = n => (n.cited ? 'cited' : n.meeting_id ? 'meeting' : n.via ? 'via' : 'own');
  const filters = h('div.nt-filters', kinds, originSel ? h('span.nt-grow') : null, originSel);
  const callsOnly = only === 'calls';
  const callBtn = callPeople && only !== 'notes' ? h(callsOnly ? 'button.btn.btn-primary.btn-sm' : 'button.btn.btn-sm.ch-btn', { type: 'button', on: { click: () => openCall() } }, icon(callsOnly ? 'plus' : 'phone', { size: 14 }), 'Registra chiamata') : null;
  const sub = callsOnly ? h('div.nt-sub.muted') : null;
  async function openCall(note = null) {
    const { callDialog } = await import('./crm-chiamate.js');
    callDialog(note ? { note, onSaved: () => load() } : { people: callPeople(), projects: callProjects?.() || [], from: callFrom, onSaved: () => load() });
  }
  if (callsOnly) search.placeholder = 'Cerca nelle chiamate…';
  box.append(h('div.nt-head', h('div', h('h3', title, count), sub), h('div.nt-tools', h('label.nt-searchbox', icon('search', { size: 14 }), search), callBtn, callsOnly ? null : newBtn)), ...(callsOnly ? [] : [filters]), listBox);
  window.addEventListener('alma:chiamata', () => { if (box.isConnected) load(); });

  async function load() {
    try { notes = await get(url); } catch { return fill(listBox, h('p.muted', callsOnly ? 'Chiamate non disponibili.' : 'Note non disponibili.')); }
    if (only) notes = notes.filter(n => Boolean(n.call_direction) === callsOnly);
    const when = n => `${String(n.note_date).slice(0, 10)} ${n.call_time || ''}`;
    if (callsOnly) notes.sort((a, b) => when(b).localeCompare(when(a))); // dalla più recente
    draw();
  }

  function draw() {
    count.textContent = notes.length ? String(notes.length) : '';
    onCount?.(notes.length);
    newBtn.hidden = adding;
    if (sub) sub.textContent = notes.length ? `${notes.length === 1 ? '1 chiamata' : `${notes.length} chiamate`} · l'ultima ${fmtDate(notes[0].note_date)}` : '';
    filters.hidden = !notes.length;
    box.querySelector('.nt-searchbox').hidden = !notes.length;
    drawKinds();
    const q = search.value.trim().toLowerCase();
    const shown = notes.filter(n => (filter === 'all' || n.kind === filter) && (origin === 'all' || originOf(n) === origin)
      && (!q || `${n.title} ${n.body} ${n.ticket_title || ''}`.toLowerCase().includes(q)));
    const items = [];
    if (adding) items.push(editor(null));
    for (const n of shown) items.push(editing === n.id ? editor(n) : card(n));
    if (!items.length && callsOnly) {
      items.push(notes.length ? h('p.muted.nt-none', 'Nessuna chiamata corrisponde.')
        : h('div.nt-empty', h('span.nt-empty-ic', icon('phone', { size: 20 })), h('strong', 'Ancora nessuna chiamata'),
          h('span.muted', `Dopo aver telefonato, «Registra chiamata» la mette qui e sulle schede collegate.`),
          callPeople ? h('button.btn.btn-sm', { type: 'button', on: { click: () => openCall() } }, icon('plus', { size: 14 }), 'Registra chiamata') : null));
    } else if (!items.length) {
      items.push(notes.length
        ? h('p.muted.nt-none', 'Nessuna nota corrisponde.')
        : h('div.nt-empty', h('span.nt-empty-ic', icon('file-text', { size: 20 })), h('strong', 'Ancora nessuna nota'),
          h('span.muted', 'Telefonate, riunioni e decisioni con la loro data: restano qui per tutti.'),
          h('button.btn.btn-sm', { type: 'button', on: { click: startNew } }, icon('plus', { size: 14 }), 'Scrivi la prima nota')));
    }
    fill(listBox, items);
  }

  // ALM2-190: una chiamata ha ora, durata, chi ha chiamato e «Anche su» (le altre schede); si modifica dalla sua finestra
  function callCard(n) {
    const author = userById(n.author_id);
    const mine = canEdit(n);
    const other = n.via || n.home_name || 'la persona';
    const who = n.call_direction === 'in' ? `${other} ha chiamato ${author?.name || 'un collega'}` : `${author?.name || 'Un collega'} ha chiamato`;
    const isHere = (type, id) => here && here.type === type && here.id === id;
    const also = [
      (n.contact_id || n.subject_id) && !isHere(n.contact_id ? 'c' : 's', n.contact_id || n.subject_id) && !n.via
        ? { href: n.contact_id ? `#/crm/contatti/${n.contact_id}` : `#/crm/scheda/${n.subject_id}`, name: n.home_name, cls: '' } : null,
      ...(n.refs || []).filter(r => !isHere(r.type, r.id)).map(r => ({ href: refHref(r), name: r.name, cls: '' })),
      ...(n.projects || []).filter(p => !isHere('p', p.id)).map(p => ({ href: `#/projects/${p.id}`, name: p.name, cls: 'proj' })),
    ].filter(x => x?.name);
    const id = n.crm_id || n.id;
    const actions = mine ? h('div.nt-actions',
      h('button.link-btn', { type: 'button', on: { click: () => openCall({ ...n, id }) } }, 'Modifica'),
      n.crm_call ? null : h('button.link-btn', { type: 'button', on: { click: () => save(n, { pinned: !n.pinned }) } }, n.pinned ? 'Sgancia' : 'Fissa'),
      h('button.link-btn.nt-del', { type: 'button', on: { click: () => remove(n) } }, 'Elimina')) : null;
    return h('article.nt-card.nt-call', { class: n.pinned ? 'pinned' : '' },
      h('div.nt-top',
        h('span.nt-kind.k-telefonata', 'Telefonata'),
        h('span.nt-date', `${fmtDate(n.note_date, { year: true })}${n.call_time ? ` · ${n.call_time}` : ''}`),
        h('span.nt-call-who', icon(n.call_direction === 'in' ? 'arrow-down-left' : 'arrow-up-right', { size: 13 }), `${who}${n.call_minutes != null ? ` · ${n.call_minutes} min` : ''}`),
        n.pinned ? h('span.nt-pin', icon('pin', { size: 14, title: 'Fissata in alto' })) : null,
        actions),
      h('div.nt-body', linkify(n.body)),
      n.via ? h('div.nt-via', `tramite ${n.via}`) : null,
      also.length ? h('div.nt-also', h('span.muted', 'Anche su'), also.map(a => h('a.nt-also-chip', { href: a.href, class: a.cls }, a.name))) : null,
      n.crm_call ? null : noteFileLinks(n, mine ? load : null, filesApi),
      h('div.nt-foot', author ? avatar(author, 20) : null, h('span', author?.name || 'Utente rimosso'),
        n.updated_at ? h('span.muted', ` · modificata il ${fmtDateTime(n.updated_at)}`) : null));
  }

  function card(n) {
    if (n.call_direction) return callCard(n);
    const author = userById(n.author_id);
    const mine = canEdit(n) && !n.cited; // una nota citata si modifica dalla scheda dove è stata scritta
    const fileIn = h('input', { type: 'file', multiple: true, hidden: true, on: { change: async e => {
      const files = [...e.target.files];
      if (!files.length) return;
      const up = await uploadNoteFiles(n.id, files, noteApi);
      if (up) toast(`${up} file ${up === 1 ? 'aggiunto' : 'aggiunti'} alla nota`);
      load();
    } } });
    const actions = mine ? h('div.nt-actions',
      h('button.link-btn', { type: 'button', on: { click: () => { editing = n.id; adding = false; draw(); } } }, 'Modifica'),
      h('button.link-btn', { type: 'button', on: { click: () => fileIn.click() } }, 'Allega file'), fileIn,
      h('button.link-btn', { type: 'button', on: { click: () => save(n, { pinned: !n.pinned }) } }, n.pinned ? 'Sgancia' : 'Fissa'),
      h('button.link-btn.nt-del', { type: 'button', on: { click: () => remove(n) } }, 'Elimina')) : null;
    return h('article.nt-card', { class: n.pinned ? 'pinned' : '' },
      h('div.nt-top',
        h('span.nt-kind', { class: `k-${n.kind}` }, KIND_LABEL[n.kind]),
        h('span.nt-date', fmtDate(n.note_date, { year: true })),
        n.pinned ? h('span.nt-pin', icon('pin', { size: 14, title: 'Fissata in alto' })) : null,
        showTicket && n.ticket_id ? h('button.nt-ticket', { type: 'button', title: 'Apri il ticket',
          on: { click: async () => (await import('./tickets.js')).openTicket(n.ticket_id, { onSaved: load }) } }, `Ticket #${n.ticket_id} · ${n.ticket_title || ''}`) : null,
        n.meeting_id ? h('button.nt-ticket.nt-meeting', { type: 'button', title: 'Apri l\'incontro',
          on: { click: () => (openMeetingFn ? openMeetingFn(n.meeting_id, load) : openMeeting(n.meeting_id, projectById(n.project_id) || {}, load)) } },
          icon('calendar', { size: 13 }), ` Incontro · ${meetingWhen({ start_at: n.meeting_start, all_day: n.meeting_all_day }).split(' · ')[0]}`) : null,
        actions),
      n.title ? h('div.nt-title', n.title) : null,
      n.body ? h('div.nt-body', bodyWithRefs(n.body, n.refs)) : null,
      n.via ? h('div.nt-via', `tramite ${n.via}`) : null,
      n.cited ? h('div.nt-cited', icon('link', { size: 13 }), h('span', 'Citata nella nota di ',
        homeHref(n) ? h('a', { href: homeHref(n) }, n.home_name || 'un\'altra scheda') : (n.home_name || 'un incontro'))) : null,
      noteFileLinks(n, mine ? load : null, filesApi),
      h('div.nt-foot', author ? avatar(author, 20) : null, h('span', author?.name || 'Utente rimosso'),
        n.updated_at ? h('span.muted', ` · modificata il ${fmtDateTime(n.updated_at)}`) : null));
  }

  function editor(n) {
    const kind = h('select.select', NOTE_KINDS.map(([k, label]) => h('option', { value: k, selected: (n?.kind || 'nota') === k }, label)));
    const date = h('input.input', { type: 'date', value: n?.note_date || today(), required: true });
    const titleIn = h('input.input', { placeholder: 'Titolo (facoltativo)', maxLength: 200, value: n?.title || '' });
    const body = h('textarea.input', { rows: 4, maxLength: 20000, autofocus: true,
      placeholder: crmRefs ? 'Scrivi la nota… con @ menzioni un collega o citi un\'azienda o un contatto del CRM' : 'Scrivi la nota… usa @ per menzionare un collega' });
    const refs = new Map((n?.refs || []).map(r => [`${r.type}${r.id}`, r]));
    body.value = n?.body || '';
    const pin = h('input', { type: 'checkbox', checked: Boolean(n?.pinned) });
    const saveBtn = h('button.btn.btn-primary.btn-sm', { type: 'button', disabled: !body.value.trim() }, n ? 'Salva' : 'Salva nota');
    body.addEventListener('input', () => { saveBtn.disabled = !body.value.trim() || !date.value; });
    date.addEventListener('input', () => { saveBtn.disabled = !body.value.trim() || !date.value; });
    const cancel = () => { adding = false; editing = null; draw(); };
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      const data = { kind: kind.value, note_date: date.value, title: titleIn.value.trim(), body: body.value.trim(), pinned: pin.checked };
      if (crmRefs) data.refs = [...refs.values()].map(({ type, id }) => ({ type, id }));
      const ok = n ? await save(n, data) : await create(data);
      if (!ok) saveBtn.disabled = false;
    });
    body.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveBtn.click(); if (e.key === 'Escape' && !body.closest('.mention-wrap')?.querySelector('.mention-menu')) { e.stopPropagation(); cancel(); } }); // Esc con l'elenco delle @ aperto chiude solo l'elenco
    const el = h('article.nt-card.nt-editing',
      h('div.nt-edit-row', kind, date, titleIn),
      withMentions(body, crmRefs ? { crm: refs } : undefined),
      h('div.nt-edit-foot',
        h('label.check', pin, 'Fissa in alto'),
        h('span.grow'),
        h('button.btn.btn-sm', { type: 'button', on: { click: cancel } }, 'Annulla'),
        saveBtn));
    setTimeout(() => body.focus(), 0);
    return el;
  }

  async function create(data) {
    try {
      const n = await post(url, data);
      tellMentions(n.mentions);
      notes.unshift(n);
      sortNotes();
      adding = false;
      draw();
      toast('Nota salvata');
      return true;
    } catch { return false; }
  }

  async function save(n, data) {
    try {
      const updated = await patch(`${noteApi}/${n.id}`, data);
      tellMentions(updated.mentions);
      notes = notes.map(x => (x.id === n.id ? updated : x));
      sortNotes();
      editing = null;
      draw();
      return true;
    } catch { return false; }
  }

  async function remove(n) {
    // una chiamata del CRM mostrata in un progetto si elimina con gli indirizzi del CRM
    const api = n.crm_call ? '/api/crm/notes' : noteApi;
    const id = n.crm_id || n.id;
    try { await del(`${api}/${id}`); } catch { return; }
    notes = notes.filter(x => x.id !== n.id);
    draw();
    undoToast(n.call_direction ? 'Chiamata eliminata' : 'Nota eliminata', async () => {
      const back = await post(`${api}/${id}/restore`);
      if (n.crm_call) return load();
      notes.push(back);
      sortNotes();
      draw();
    });
  }

  function sortNotes() {
    notes.sort((a, b) => (b.pinned - a.pinned) || String(b.note_date).localeCompare(String(a.note_date)) || b.id - a.id);
  }

  load();
  return { reload: load };
}

// Dopo il salvataggio: chi ha ricevuto la notifica, e chi no perché non vede il progetto o il ticket.
function tellMentions(m) {
  if (!m) return;
  const names = ids => ids.map(id => userById(id)?.name || 'un collega').join(', ');
  if (m.notified?.length) toast(`Notifica inviata a ${names(m.notified)}`);
  if (m.cannot_see?.length) {
    toast(`${names(m.cannot_see)} non ${m.cannot_see.length === 1 ? 'vede' : 'vedono'} ancora questo progetto o ticket: la notifica parte appena ${m.cannot_see.length === 1 ? 'lo aggiungi' : 'li aggiungi'} tra i membri.`, 'err');
  }
}
