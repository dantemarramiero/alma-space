// ALM2-164 · «Dalla tua agenda» e «Aggiungi al CRM» (canvas PE3us3YMwLcWocFQ9VaYQj, tavole B, C e F approvate da Dante il 13/12/2026).
// La voce Agenda esce dal menu del CRM: gli incontri e le email degli ultimi 14 giorni arrivano nella Dashboard, uno per
// uno, con quello che c'è da fare su ognuno. «Aggiungi…» apre il pannello laterale (tavola C): persone già spuntate,
// azienda dal dominio col ruolo, opportunità (progetto di Alma Project, fase Prospezione) o collegamento a una che c'è già.
import { h, fill, toast, fmtDate } from './ui.js';
import { get, post, del } from './api.js';
import { store } from './store.js';
import { openCrmMeeting } from './crm-tabs.js';
import { ic, av, title, cvModal, emptyState } from './crm-v2.js';

const DAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const ROLES = [['progettista', 'Progettista'], ['lead', 'Lead'], ['cliente', 'Cliente'], ['partner', 'Partner'], ['fornitore', 'Fornitore']];
const romeToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
function when(iso) {
  const d = String(iso || '').slice(0, 10);
  const t = romeToday();
  const diff = Math.round((Date.parse(`${t}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 864e5);
  const dd = new Date(`${d}T12:00:00Z`);
  const dayTxt = diff === 0 ? 'oggi' : diff === 1 ? 'ieri' : diff < 7 ? `${DAYS[dd.getUTCDay()]} ${dd.getUTCDate()}` : fmtDate(d);
  const hm = String(iso).slice(11, 16);
  return hm && hm !== '00:00' ? `${dayTxt} ${hm.replace(/^0/, '')}` : dayTxt;
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ext = it => it.people.filter(p => p.state === 'crm' || p.state === 'nuova');
const newPeople = it => it.people.filter(p => p.state === 'nuova');
// aziende nuove (una per dominio), quelle del CRM restano com'è
const newCompanies = it => it.companies.filter(c => c.kind === 'nuova');
const chip = (text, tone) => h('span.cda-chip', { class: tone }, text);

function chips(it) {
  const out = [];
  if (it.kind === 'incontro' && it.missing_notes && ext(it).some(p => p.state === 'crm')) out.push(chip('Senza note', 'rd'));
  for (const c of it.companies.filter(x => x.kind === 'crm')) out.push(chip(`✓ ${c.name}`, ''));
  for (const p of it.people.filter(x => x.state === 'crm')) out.push(chip(`✓ ${p.name}`, ''));
  const nc = newCompanies(it);
  for (const c of nc) {
    const ps = newPeople(it).filter(p => p.company?.domain === c.domain);
    out.push(chip(`+ ${c.name} · @${c.domain}${ps.length > 1 ? ` · ${plural(ps.length, 'persona', 'persone')}` : ''}`, 'or'));
  }
  for (const p of newPeople(it).filter(p => !p.company || !nc.some(c => c.domain === p.company.domain) || newPeople(it).filter(x => x.company?.domain === p.company.domain).length === 1)) {
    const withCompany = p.company && nc.some(c => c.domain === p.company.domain); // il dominio è già nel chip dell'azienda
    out.push(chip(`+ ${p.name}${p.company && !withCompany ? ` · @${p.company.domain}` : ''}`, 'or'));
  }
  for (const pr of it.projects) out.push(chip(`↗ ${pr.name}`, 'bl'));
  return out;
}

// il pulsante principale dice cosa si aggiunge: «Aggiungi Paolo Ferri», «Aggiungi persona e azienda», «Aggiungi azienda e 2 persone»
function addLabel(it) {
  const np = newPeople(it), nc = newCompanies(it);
  if (!np.length && !nc.length) return 'Aggiungi al CRM';
  if (!nc.length) return np.length === 1 ? `Aggiungi ${np[0].name}` : `Aggiungi ${plural(np.length, 'persona', 'persone')}`;
  if (np.length === 1 && nc.length === 1) return 'Aggiungi persona e azienda';
  return `Aggiungi ${nc.length === 1 ? 'azienda' : plural(nc.length, 'azienda', 'aziende')} e ${plural(np.length, 'persona', 'persone')}`;
}

async function writeNote(it, again) {
  if (it.meeting_id && it.linked) return openCrmMeeting(it.meeting_id, again);
  const txt = h('textarea.input', { rows: 5, placeholder: 'Com\'è andata e il passo dopo', 'aria-label': 'Nota dell\'incontro' });
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    if (!txt.value.trim()) { txt.focus(); return; }
    save.disabled = true;
    try {
      await post(`/api/crm/calendario/evento/${encodeURIComponent(it.event_id)}/nota`, { testo: txt.value.trim() });
      m.close(); toast('Nota salvata nella scheda'); again();
    } catch { save.disabled = false; }
  } } }, 'Salva la nota');
  const m = cvModal({ size: 'sm', title: h('div', h('h2', 'Nota dell\'incontro'), h('div.cv-subh', `${it.title} · ${when(it.date)}`)),
    body: h('div.en-form', txt, h('p.cv-hint', 'Due righe bastano. La nota va nella cronologia delle schede di chi c\'era.')),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save] });
  setTimeout(() => txt.focus(), 50);
}

async function ignore(it, again) {
  await post('/api/crm/agenda/ignora', { key: it.key, title: it.title });
  toast('Non te lo ripropongo più: lo ritrovi in «Tolti»');
  again();
}

// «Non c'entra» si annulla da qui: è di ognuno (Impostazioni CRM la vede solo la direzione)
async function ignoredDialog(again) {
  const { items } = await get('/api/crm/agenda/ignorati');
  const box = h('div');
  const draw = list => fill(box, list.length ? list.map(x => h('div.cd-row',
    h('span.cd-ib.sq', ic(x.key.startsWith('c:') ? 'mail' : 'calendar', 16)),
    h('div.cd-rt', h('b', x.title || '(senza titolo)'), h('small', `${x.key.startsWith('c:') ? 'Email' : 'Incontro'} · tolto il ${fmtDate(String(x.created_at).slice(0, 10))}`)),
    h('button.btn.btn-sm', { type: 'button', on: { click: async () => {
      await del(`/api/crm/agenda/ignora?key=${encodeURIComponent(x.key)}`);
      items.splice(items.indexOf(x), 1); draw(items); toast('Rimesso nella tua agenda');
    } } }, 'Rimetti'))) : emptyState('check', 'Niente di tolto.'));
  draw(items);
  const m = cvModal({ size: 'sm', title: h('div', h('h2', 'Tolti con «Non c\'entra»'), h('div.cv-subh', 'Rimettili e tornano nella tua agenda')), body: box,
    actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => { m.close(); again(); } } }, 'Fatto')] });
}

// ── tavola C · pannello laterale «Aggiungi al CRM» ───────────────────────────────────────────────────────────────
// data = dati del CRM (/api/crm): asa e myAsa per la BU dell'opportunità
export async function addDrawer(it, { mode = 'add', onDone = () => {}, data = {} } = {}) {
  if (!data.asa) data = { ...data, ...(await get('/api/crm', { quiet: true }).catch(() => ({}))) }; // telefono: le BU non sono ancora caricate
  const asa = data.asa || [];
  const people = it.people.map(p => ({ ...p, on: p.state === 'crm' || p.state === 'nuova' }));
  const companies = newCompanies(it).map(c => ({ ...c, on: true, role: it.kind === 'incontro' ? 'progettista' : 'lead', name: c.name }));
  const committente = it.companies.find(c => c.kind === 'crm')?.name || companies[0]?.name || '';
  const wantOpp = mode === 'opp' || (mode !== 'link' && it.suggest_opportunity && it.kind === 'incontro' && !it.projects.length);

  const STATE = { crm: ['Già nel CRM', ''], nuova: ['Nuova', 'or'], collega: ['Collega', 'mu'], ignorata: ['Ignorata', 'mu'] };
  const personRow = p => {
    const cb = h('input', { type: 'checkbox', checked: p.on, disabled: p.state !== 'nuova', on: { change: e => { p.on = e.target.checked; foot(); } } });
    const meta = p.state === 'crm' ? [p.address, p.subject].filter(Boolean).join(' · ') : p.state === 'collega' ? 'collega Almacis' : [p.address, p.company?.name].filter(Boolean).join(' · ');
    return h('label.cda-person', cb, av(p.name, p.state === 'nuova' ? 'or' : ''), h('span.cd-rt', h('b', p.name), h('small', meta)), chip(STATE[p.state][0], STATE[p.state][1]));
  };
  const companyRow = c => {
    const name = h('input.input', { value: c.name, 'aria-label': 'Nome dell\'azienda', on: { input: e => { c.name = e.target.value; } } });
    const role = h('select.input', { 'aria-label': 'Ruolo dell\'azienda', on: { change: e => { c.role = e.target.value; } } }, ROLES.map(([k, l]) => h('option', { value: k, selected: k === c.role }, l)));
    const cb = h('input', { type: 'checkbox', checked: c.on, 'aria-label': `Crea ${c.name}`, on: { change: e => { c.on = e.target.checked; foot(); } } });
    return h('div.cda-company', cb, h('span.cd-ib.sq', ic('building', 16)), h('span.cd-rt', name, h('small', `@${c.domain} · nuova · la creo come`)), role);
  };
  const known = it.companies.filter(c => c.kind === 'crm');

  // opportunità nuova (progetto di Alma Project) oppure una che c'è già
  const oppOn = h('input', { type: 'checkbox', checked: wantOpp, on: { change: () => { if (oppOn.checked) linkOn.checked = false; sync(); } } });
  const oppName = h('input.input', { value: it.title.replace(/\s*·\s*call$/i, ''), placeholder: 'Cosa c\'è da fare, e dove', 'aria-label': 'Nome dell\'opportunità' });
  const oppWho = h('input.input', { value: committente, 'aria-label': 'Committente' });
  const myAsa = asa.find(a => (data.myAsa || []).includes(a.key)) || asa[0];
  const oppBu = h('select.input', { 'aria-label': 'BU' }, asa.map(a => h('option', { value: a.key, selected: a === myAsa }, a.label)));
  const oppBox = h('div.cda-opp', h('label.cv-fld', h('span', 'Nome'), oppName), h('label.cv-fld', h('span', 'Committente'), oppWho), asa.length ? h('label.cv-fld', h('span', 'BU'), oppBu) : null);
  const oppHint = h('p.cv-hint', 'Nasce come progetto di ', h('b', 'Alma Project'), ', nella prima fase («Seguo»), con ', it.kind === 'incontro' ? 'questo incontro' : 'queste persone', ' già collegati. Nel CRM si vede nella scheda del committente e nella tua Dashboard.');
  const linkOn = h('input', { type: 'checkbox', checked: mode === 'link', on: { change: () => { if (linkOn.checked) oppOn.checked = false; sync(); } } });
  const linkSel = h('select.input', { 'aria-label': 'Opportunità' }, h('option', { value: '' }, 'Caricamento…'));
  const linkBox = h('div.cda-opp', h('label.cv-fld', h('span', 'Opportunità'), linkSel));
  if (it.kind === 'incontro') {
    get('/api/crm/progetti?vista=miei', { quiet: true }).then(r => {
      const list = (r.projects || []).filter(p => !it.projects.some(x => x.id === p.id));
      fill(linkSel, list.length ? [h('option', { value: '' }, 'Scegli…'), list.map(p => h('option', { value: p.id }, p.name))] : h('option', { value: '' }, 'Non hai opportunità aperte'));
    }).catch(() => fill(linkSel, h('option', { value: '' }, 'Non riesco a leggerle')));
  }
  function sync() { oppBox.hidden = !oppOn.checked; oppHint.hidden = !oppOn.checked; linkBox.hidden = !linkOn.checked; foot(); }

  const footTxt = h('small.cv-muted');
  function foot() {
    const np = people.filter(p => p.state === 'nuova' && p.on).length, nc = companies.filter(c => c.on).length;
    const parts = [np ? plural(np, 'persona', 'persone') : null, nc ? plural(nc, 'azienda', 'aziende') : null, oppOn.checked ? '1 opportunità' : null].filter(Boolean);
    const tail = it.kind === 'incontro' ? ' · l\'incontro va sulle loro schede' : '';
    footTxt.textContent = parts.length ? `${parts.join(', ').replace(/, ([^,]*)$/, ' e $1')} ${parts.length === 1 && (np === 1 || nc === 1 || oppOn.checked) ? 'nuova' : 'nuove'}${tail}`
      : linkOn.checked ? 'Collego l\'incontro all\'opportunità scelta' : 'Chi c\'è già resta com\'è';
  }

  const go = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const chosenPeople = people.filter(p => (p.state === 'nuova' && p.on) || (p.state === 'crm' && oppOn.checked)).map(p => ({ email: p.address, name: p.name }));
    const chosenCompanies = companies.filter(c => c.on && c.name.trim()).map(c => ({ domain: c.domain, name: c.name.trim(), role: c.role }));
    if (oppOn.checked && !oppName.value.trim()) { oppName.focus(); return; }
    if (linkOn.checked && !linkSel.value) { linkSel.focus(); return; }
    if (!chosenPeople.length && !chosenCompanies.length && !oppOn.checked && !linkOn.checked) { toast('Niente di nuovo da aggiungere'); return; }
    go.disabled = true;
    try {
      let out = { subjects: [], contacts: [], signal_id: null };
      if (chosenPeople.length || chosenCompanies.length || oppOn.checked) {
        out = await post('/api/crm/agenda/aggiungi', {
          source: it.kind === 'email' ? 'email' : 'incontro', title: it.title, people: chosenPeople, companies: chosenCompanies,
          opportunity: oppOn.checked ? { name: oppName.value.trim(), committente: oppWho.value.trim(), bu: oppBu.value || '', key: it.key, subject_id: known[0]?.subject_id || null } : null,
        });
      }
      // l'incontro sulle schede delle aziende (quelle nuove e quelle del CRM)
      if (it.kind === 'incontro') {
        const sids = [...new Set([...out.subjects.map(s => s.id), ...known.map(c => c.subject_id)])].slice(0, 4);
        for (const sid of sids) await post(`/api/crm/calendario/evento/${encodeURIComponent(it.event_id)}/collega`, { subject_id: sid }, { quiet: true }).catch(() => null);
      }
      let projectId = null;
      if (out.signal_id) {
        const l = await post('/api/crm/lancio', { signal_id: out.signal_id, name: oppName.value.trim(), owner_id: store.me.id, phases: [] });
        projectId = l.project_id;
      } else if (linkOn.checked) projectId = Number(linkSel.value);
      if (projectId && it.kind === 'incontro') await post(`/api/projects/${projectId}/meetings`, { event_ids: [it.event_id] }, { quiet: true }).catch(() => null);
      m.close();
      const said = [out.contacts.filter(c => c.created).length ? plural(out.contacts.filter(c => c.created).length, 'persona', 'persone') : null,
        out.subjects.length ? plural(out.subjects.length, 'azienda', 'aziende') : null].filter(Boolean);
      toast(projectId && out.signal_id ? 'Opportunità creata in Alma Project' : projectId ? 'Incontro collegato all\'opportunità' : `Nel CRM: ${said.join(' e ') || 'fatto'}`);
      if (projectId && out.signal_id) { location.hash = `#/crm/progetto/${projectId}`; return; }
      onDone();
    } catch { go.disabled = false; }
  } } }, 'Aggiungi al CRM');

  const body = h('div.cda-drawer',
    it.kind === 'scheda' ? null : h('section', h('h3', 'Persone'), people.length ? people.map(personRow) : h('p.cv-hint', 'Nessun partecipante esterno.')),
    companies.length || known.length ? h('section', h('h3', 'Azienda'), companies.map(companyRow),
      known.map(c => h('div.cda-company', h('span.cd-ib.sq', ic('building', 16)), h('span.cd-rt', h('b', c.name), h('small', 'già nel CRM')), chip('Già nel CRM', '')))) : null,
    h('section', it.kind === 'scheda' ? null : h('label.cda-check', oppOn, h('b', 'Crea anche un\'opportunità')), oppBox, oppHint),
    it.kind === 'incontro' ? h('section', h('label.cda-check', linkOn, h('span', 'Oppure collega a un\'opportunità che c\'è già')), linkBox) : null);
  const kindTxt = it.kind === 'scheda' ? `Opportunità con ${known[0]?.name || ''}` : it.kind === 'email' ? `Email · ${when(it.date)}${it.count > 1 ? ` · ${plural(it.count, 'messaggio', 'messaggi')}` : ''}` : `Incontro · ${when(it.date)} · Outlook`;
  if (it.kind === 'scheda') go.textContent = 'Crea l\'opportunità';
  const m = cvModal({ drawer: true, title: h('div', h('div.cv-subh', kindTxt), h('h2', it.title || 'Nuova opportunità')), body,
    actions: [footTxt, h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), go] });
  sync();
}

// il pulsante principale di una riga (telefono: uno solo per riga)
function mainAction(it, again, data) {
  if (it.kind === 'incontro' && it.missing_notes && it.people.some(p => p.state === 'crm')) return ['Scrivi la nota', () => writeNote(it, again)];
  if (it.new_people) return [addLabel(it), () => addDrawer(it, { onDone: again, data })];
  return ['Crea opportunità', () => addDrawer(it, { mode: 'opp', onDone: again, data })];
}
function shortWhat(it) {
  const np = newPeople(it);
  const bits = [it.kind === 'email' ? 'Email' : 'Incontro', when(it.date)];
  if (it.kind === 'incontro' && it.missing_notes && it.people.some(p => p.state === 'crm')) bits.push('senza note');
  if (np.length) bits.push(np.length === 1 ? `${np[0].name} non è nel CRM` : `${np.length} persone non sono nel CRM`);
  return bits.join(' · ');
}

// ── telefono (tavola F): sopra le pillole del CRM, solo ciò che c'è da sistemare, un pulsante per riga ─────────────
export async function agendaPhone(box, { data = {} } = {}) {
  const d = await get('/api/crm/agenda', { quiet: true }).catch(() => null);
  const todo = (d?.items || []).filter(i => i.todo);
  if (!todo.length) { fill(box); return; }
  let all = false;
  const again = () => agendaPhone(box, { data });
  const draw = () => fill(box, h('section.cda-phone', { 'aria-label': 'Dalla tua agenda' },
    h('div.cda-ph-head', h('b', 'Dalla tua agenda'), h('span.cd-bang', { role: 'img', 'aria-label': 'Da sistemare' }, '!'),
      todo.length > 3 ? h('button.cv-lnk.cd-right', { type: 'button', on: { click: () => { all = !all; draw(); } } }, all ? 'Meno' : `Tutti e ${todo.length}`) : null),
    (all ? todo : todo.slice(0, 3)).map(it => {
      const [label, fn] = mainAction(it, again, data);
      return h('div.cda-ph-row', h('div.cda-ph-t', it.title), h('div.cda-ph-d', shortWhat(it)), h('button.a3-btn.sm', { type: 'button', on: { click: fn } }, label));
    })));
  draw();
}

// ── tavola D · scheda azienda ─────────────────────────────────────────────────────────────────────────────
const STEPS = {
  gara: ['Seguo', 'Contatto fatto', 'Gara uscita', 'Offerta', 'Esito'],
  settore: ['G1 · Idea', 'G2 · Mercato e clienti', 'G3 · Cosa ci manca', 'G4 · Piano d\'ingresso', 'Go / No-go'],
  trattativa: ['Seguo', 'Primo incontro', 'Sopralluogo e richiesta', 'Offerta', 'Esito'],
};
// «+ Nuova opportunità» nella testata della scheda: progetto di Alma Project con quest'azienda come committente
export function newOpportunity(s, { data = {}, onDone = () => {} } = {}) {
  return addDrawer({ kind: 'scheda', key: '', title: '', date: '', people: [], projects: [], companies: [{ kind: 'crm', subject_id: s.id, name: s.name }] }, { mode: 'opp', onDone, data });
}
// riquadro «Opportunità»: i progetti di Alma Project collegati a quest'azienda, con fase e prossimo passo
export async function opportunitiesCard(s, { data = {}, onChange = () => {} } = {}) {
  const list = (await get(`/api/crm/subjects/${s.id}/projects`, { quiet: true }).catch(() => [])).filter(p => p.status !== 'archived');
  const today = romeToday();
  const crmFirst = list.sort((a, b) => Boolean(b.crm_kind) - Boolean(a.crm_kind));
  const row = p => {
    const step = p.crm_kind ? (STEPS[p.crm_kind] || STEPS.gara)[p.crm_step] : null;
    const late = p.next?.due_date && p.next.due_date < today;
    const next = p.next ? (late ? `Passo scaduto il ${fmtDate(p.next.due_date)}` : `Prossimo passo: ${p.next.title}${p.next.due_date ? ` · ${fmtDate(p.next.due_date)}` : ''}`) : 'Nessun passo in agenda';
    return h('a.cda-opp-row', { href: p.crm_kind ? `#/crm/progetto/${p.id}` : `#/projects/${p.id}` },
      h('span.cd-rt', h('b', p.name), h('small', { class: late ? 'rd' : '' }, next)), step ? chip(step, step === 'Esito' ? '' : 'or') : chip('Progetto', ''));
  };
  return h('section.cv-card.pad.cda-opps', { 'aria-label': 'Opportunità' },
    h('div.cda-opps-h', h('h2', h('b', 'Opportunità'), list.length ? ` · ${list.length}` : ''), h('a.cv-lnk.cd-right', { href: '#/projects?tipo=opportunita' }, 'In Alma Project ↗')),
    h('p.cv-hint', 'I progetti di Alma Project con questa azienda come committente o partner. Si lavorano lì; qui si vedono e si creano.'),
    crmFirst.length ? crmFirst.slice(0, 6).map(row) : emptyState('briefcase', 'Nessuna opportunità con quest\'azienda.'),
    h('div.cda-opps-f', h('button.btn.btn-sm', { type: 'button', on: { click: () => newOpportunity(s, { data, onDone: onChange }) } }, ic('plus', 14), 'Nuova opportunità')));
}
// negli aggiornamenti: incontri ed email di questi giorni con persone di quest'azienda che non sono nel CRM
export async function schedaAgendaRows(s, { data = {}, onChange = () => {} } = {}) {
  const d = await get('/api/crm/agenda', { quiet: true }).catch(() => null);
  const mine = (d?.items || []).filter(it => it.new_people && (it.companies.some(c => c.subject_id === s.id) || it.people.some(p => p.subject_id === s.id)));
  if (!mine.length) return null;
  return h('div.cda-in-scheda', mine.slice(0, 3).map(it => {
    const np = newPeople(it);
    const who = np.length === 1 ? `${np[0].name}${np[0].company?.name ? ` (${np[0].company.name})` : ''} non è nel CRM` : `${np.length} persone di «${it.title}» non sono nel CRM`;
    return h('div.cda-row',
      h('span.cd-ib', { class: it.kind === 'email' ? 'bl' : '' }, ic(it.kind === 'email' ? 'mail' : 'calendar', 16)),
      h('div.cd-rt', h('div.cda-tl', h('b', it.title), h('small', `${it.kind === 'email' ? 'Email' : 'Incontro'} · ${when(it.date)}`)), h('div.cda-warn', who)),
      h('div.cd-acts', h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: () => addDrawer(it, { data, onDone: onChange }) } }, 'Aggiungi al CRM'),
        h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: () => ignore(it, onChange) } }, 'Non c\'entra')));
  }));
}

// ── tavola B · riquadro nella Dashboard ────────────────────────────────────────────────────────────────────
function row(it, again, data) {
  const P = (label, fn) => h('button.btn.btn-sm.btn-primary', { type: 'button', on: { click: fn } }, label);
  const S = (label, fn) => h('button.btn.btn-sm', { type: 'button', on: { click: fn } }, label);
  const G = (label, fn) => h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: fn } }, label);
  const acts = [];
  const noteToDo = it.kind === 'incontro' && it.missing_notes && it.people.some(p => p.state === 'crm');
  if (noteToDo) acts.push(P('Scrivi la nota', () => writeNote(it, again)));
  if (it.new_people) acts.push((noteToDo ? S : P)(addLabel(it), () => addDrawer(it, { onDone: again, data })));
  if (!it.projects.length && (it.suggest_opportunity || it.kind === 'email')) acts.push(S('Crea opportunità', () => addDrawer(it, { mode: 'opp', onDone: again, data })));
  else if (it.kind === 'incontro' && !it.projects.length && !it.new_people) acts.push(S('Collega all\'opportunità', () => addDrawer(it, { mode: 'link', onDone: again, data })));
  if (!noteToDo) acts.push(G('Non c\'entra', () => ignore(it, again)));
  const what = it.kind === 'email' ? `Email ${it.replied ? 'scambiata' : 'ricevuta'} · ${when(it.date)}${it.count > 1 ? ` · ${plural(it.count, 'messaggio', 'messaggi')}` : ''}` : `Incontro · ${when(it.date)}`;
  return h('div.cda-row',
    h('span.cd-ib', { class: it.kind === 'email' ? 'bl' : it.todo ? '' : 'sq' }, ic(it.kind === 'email' ? 'mail' : 'calendar', 16)),
    h('div.cd-rt', h('div.cda-tl', h('b', it.title), h('small', what)), h('div.cda-chips', chips(it))),
    h('div.cd-acts', acts));
}

export async function agendaCard(box, { again, compact = false, data = {} } = {}) {
  fill(box, h('section.cd-card.cda-card', h('div.cd-ch', h('span.cd-ib', ic('calendar', 18)), h('h2', title('Dalla tua', 'agenda'))), h('p.cd-hint', 'Leggo incontri ed email degli ultimi 14 giorni…')));
  let d;
  try { d = await get('/api/crm/agenda', { quiet: true }); } catch (err) {
    fill(box, h('section.cd-card.cda-card', h('div.cd-ch', h('span.cd-ib', ic('calendar', 18)), h('h2', title('Dalla tua', 'agenda'))),
      emptyState('calendar', err?.status === 403 ? 'Per leggere il calendario serve il permesso di Microsoft: esci e rientra in Alma Space.' : 'Non riesco a leggere Outlook in questo momento.')));
    return;
  }
  const reload = () => (again ? again() : agendaCard(box, { compact, data }));
  let f = d.counts.da_sistemare ? 'todo' : 'incontri';
  const list = h('div');
  const tabs = [['todo', 'Da sistemare', d.counts.da_sistemare], ['incontri', 'Incontri', d.counts.incontri], ['email', 'Email', d.counts.email]];
  const pills = h('div.cd-pills.cda-pills', { role: 'tablist', 'aria-label': 'Filtro' }, tabs.map(([k, l, n]) =>
    h('button.cv-pill', { type: 'button', role: 'tab', 'aria-selected': String(k === f), class: k === f ? 'dark' : 'line', on: { click: e => {
      f = k; [...pills.children].forEach(b => { const on = b === e.currentTarget; b.className = `cv-pill ${on ? 'dark' : 'line'}`; b.setAttribute('aria-selected', String(on)); }); draw();
    } } }, `${l} · ${n}`)));
  const max = compact ? 3 : 6;
  let all = false;
  function draw() {
    const items = d.items.filter(i => (f === 'todo' ? i.todo : f === 'incontri' ? i.kind === 'incontro' : i.kind === 'email'));
    const shown = all ? items : items.slice(0, max);
    fill(list, items.length ? [shown.map(i => row(i, reload, data)),
      items.length > shown.length ? h('div.cd-more', h('button.cv-lnk', { type: 'button', on: { click: () => { all = true; draw(); } } }, `Altri ${items.length - shown.length} →`)) : null]
      : emptyState('check', f === 'todo' ? 'Niente da sistemare: incontri ed email sono già nel CRM.' : f === 'incontri' ? 'Nessun incontro con esterni negli ultimi 14 giorni.' : 'Nessuna email con esterni negli ultimi 14 giorni.'));
  }
  draw();
  fill(box, h('section.cd-card.cda-card', { 'aria-label': 'Dalla tua agenda' },
    h('div.cd-ch', h('span.cd-ib', ic('calendar', 18)), h('h2', title('Dalla tua', 'agenda')),
      d.counts.da_sistemare ? h('span.cd-bang', { role: 'img', 'aria-label': 'Ci sono cose da sistemare' }, '!') : null, compact ? null : pills),
    compact ? pills : null,
    h('p.cd-hint', 'Gli incontri e le email degli ultimi 14 giorni, uno per uno, con quello che c\'è da fare su ognuno. Li vedi solo tu.'),
    list,
    h('div.cda-foot', h('a.cv-lnk', { href: '#/crm/calendario' }, 'Tutto il calendario →'), h('a.cv-lnk', { href: '#/crm/posta' }, 'Tutta la posta →'),
      compact ? null : h('small.cv-muted.cd-right', '«Non c\'entra» lo toglie dall\'elenco e non te lo ripropone'),
      h('button.cv-lnk', { type: 'button', on: { click: () => ignoredDialog(reload) } }, 'Tolti'))));
}
