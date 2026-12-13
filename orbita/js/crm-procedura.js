// Procedura commerciale (ALM2-147, canvas «Radar da trattare e riunione commerciale» approvato da Dante il 09/12/2026):
// - tavola A: il riquadro «Radar da trattare» in «La mia settimana» (direzione: tutte le BU; responsabile: la sua riga);
// - tavola B: la pagina «Riunione commerciale» del mese sotto «I miei progetti» (#/crm/progetti/riunione).
import { h, fill, toast, fmtDate, loading } from './ui.js';
import { get, post } from './api.js';
import { store } from './store.js';
import { ic, pill, title, pageTop, emptyState, cvModal } from './crm-v2.js';
import { riunionePortfolio } from './crm-obiettivi.js'; // ALM2-148 (tavola D)

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const monthName = m => MONTHS[Number(String(m).slice(5, 7)) - 1] || '';
const eur = n => (n >= 1e6 ? `${(n / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} M€` : `${Math.round(n).toLocaleString('it-IT')} €`);
const bang = () => h('i.cv-bang', { 'aria-hidden': 'true' }, '!');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const STAGE = { programmata: 'Programmata', finanziata: 'Finanziata', progetto: 'Progetto approvato', determina: 'Gara in arrivo' };

// ── tavola A · «Radar da trattare» ───────────────────────────────────────────────────────────────────────────
// null se chi guarda non è direzione né responsabile di BU (il riquadro non compare)
export function radarToTreatCard(r) {
  if (!r || r.scope === 'none') return null;
  const open = (bu, scadute = false) => { location.hash = `#/crm/radar/${scadute ? 'scadute' : 'bu'}${bu ? `-${bu}` : ''}`; };
  const row = x => h('tr.cv-click', { on: { click: () => open(x.bu) } },
    h('td', h('b.cv-rdt-bu', x.label)),
    h('td', x.manager_name || h('span.cv-muted', 'da scegliere')),
    h('td.num.cv-rdt-big', String(x.n)),
    h('td.num', x.late ? h('span.cv-rdt-late', bang(), String(x.late)) : h('span.cv-rdt-ok', '0')),
    h('td', x.oldest_days == null ? h('span.cv-muted', '—') : h('span', { class: x.oldest_days > r.days ? 'cv-rdt-red' : '' }, x.oldest_days === 0 ? 'da oggi' : `da ${plural(x.oldest_days, 'giorno', 'giorni')}`)),
    h('td.num', String(x.taken_no_project)),
    h('td.num', h('a.cv-lnk', { href: `#/crm/radar/bu-${x.bu}`, on: { click: e => e.stopPropagation() } }, 'Apri nel Radar →')));
  const many = r.rows.length > 1;
  return h('section.cv-card.cv-rdt', { 'aria-labelledby': 'cv-rdt-t', id: 'cv-wk-radar-bu' },
    h('div.cv-rdt-head',
      h('div.cv-grow',
        h('h2.cv-rdt-h', { id: 'cv-rdt-t' }, title('Radar', 'da trattare')),
        h('p.cv-muted', `Segnali ancora «nuovi» per BU. Regola: ogni segnale preso in carico o scartato entro ${r.days} giorni.`)),
      h('span.cv-small.cv-muted', r.scope === 'admin' ? 'Lo vedono la direzione e i responsabili di BU' : 'La tua BU: lo vede anche la direzione')),
    r.rows.length ? h('div.cv-tblwrap', h('table.cv-tbl.cv-rdt-tbl',
      h('thead', h('tr', h('th', 'BU'), h('th', 'Responsabile'), h('th.num', 'Da decidere'), h('th.num', `Oltre ${r.days} giorni`), h('th', 'Il più vecchio'),
        h('th.num', 'Presi senza progetto'), h('th', h('span.cv-sr', 'Apri')))),
      h('tbody', r.rows.map(row),
        many ? h('tr.cv-rdt-tot', h('td', 'Tutte le BU'), h('td'), h('td.num.cv-rdt-big', String(r.total.n)),
          h('td.num', { class: r.total.late ? 'cv-rdt-red' : '' }, String(r.total.late)), h('td'), h('td.num', String(r.total.taken_no_project)), h('td')) : null)))
      : h('div.cv-rdt-empty', emptyState('check', 'Radar a zero: nessun segnale da decidere nelle BU.')),
    h('div.cv-rdt-foot',
      h('span', 'Scaduti senza decisione questo mese: ', h('b', String(r.expired_month)), ' ',
        r.expired_month ? h('a.cv-lnk', { href: `#/crm/radar/scadute${r.scope === 'bu' && r.rows.length === 1 ? `-${r.rows[0].bu}` : ''}` }, 'vedi') : null),
      h('span', `Il lunedì alle 8 parte un avviso al responsabile di ogni BU con segnali oltre i ${r.days} giorni.`),
      h('span.cv-grow'),
      h('a.btn', { href: '#/crm/obiettivi/riunione' }, 'Riunione commerciale del mese')));
}

// la frase in alto: «9 segnali oltre i 7 giorni in 2 BU e 3 prese in carico senza progetto»
export function radarToTreatBits(r) {
  if (!r) return [];
  const out = [];
  if (r.scope !== 'none' && r.total.late) out.push(h('b.rd', `${plural(r.total.late, 'segnale', 'segnali')} oltre i ${r.days} giorni${r.scope === 'admin' && r.total.bus_late > 1 ? ` in ${r.total.bus_late} BU` : ''}`));
  const taken = r.scope !== 'none' ? r.total.taken_no_project : r.mine.length;
  if (taken) out.push(`${plural(taken, 'presa', 'prese')} in carico senza progetto`);
  return out;
}

// ── tavola B · «Riunione commerciale» ────────────────────────────────────────────────────────────────────────
let meetState = { month: '', bu: '', all: false };

export async function riunionePage(container) {
  fill(container, loading());
  const q = new URLSearchParams();
  if (meetState.month) q.set('month', meetState.month);
  if (meetState.bu) q.set('bu', meetState.bu);
  const r = await get(`/api/crm/riunione?${q}`);
  const again = () => riunionePage(container);
  const go = patch => { meetState = { ...meetState, ...patch }; again(); };
  const prevName = monthName(r.prev);
  const nextMonth = (() => { const [y, m] = r.month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; })();

  const kpi = (label, k) => {
    const { n, prev } = r.kpis[k];
    const d = n != null && prev != null ? n - prev : null;
    const cmp = d == null ? h('div.cv-rm-cmp', `${prev == null ? `${prevName} non registrato` : ''} · obiettivo 0`.replace(/^ · /, ''))
      : h('div.cv-rm-cmp', { class: d > 0 ? 'up' : d < 0 ? 'down' : '' }, d > 0 ? `▲ +${d} rispetto a ${prevName}` : d < 0 ? `▼ −${-d} rispetto a ${prevName}` : `= come ${prevName}`, ' · obiettivo 0');
    return h('div.cv-rm-kpi', h('div.cv-rm-kl', label), h('div.cv-rm-kn', { class: n ? 'rd' : '' }, n == null ? '—' : String(n)), cmp);
  };

  const shown = meetState.all ? r.projects : r.projects.slice(0, 8);
  const who = p => p.owner_name || '—';
  const value = p => Number(p.goal?.value) || Number(p.source?.amount) || 0;
  const monthText = m => {
    const bits = [m.meetings ? plural(m.meetings, 'incontro', 'incontri') : null, m.emails ? plural(m.emails, 'email', 'email') : null,
      m.notes ? plural(m.notes, 'nota', 'note') : null, m.done ? plural(m.done, 'compito fatto', 'compiti fatti') : null, m.added ? plural(m.added, 'passo nuovo', 'passi nuovi') : null].filter(Boolean);
    return bits.length ? bits.join(' · ') : null;
  };
  const projRow = p => {
    const mt = monthText(p.month);
    const stage = STAGE[p.source?.stage] || (p.kind === 'settore' ? 'Nuovo settore' : p.kind === 'trattativa' ? 'Trattativa' : '');
    return h('tr.cv-click', { class: p.no_next ? 'cv-rm-warn' : '', on: { click: () => { location.hash = `#/crm/progetto/${p.id}`; } } },
      h('td', h('b.cv-rm-ent', p.source?.entity || p.name), h('div.cv-muted', [p.source?.entity ? p.name : null, stage].filter(Boolean).join(' · '))),
      h('td', who(p)),
      h('td.num', value(p) ? eur(value(p)) : h('span.cv-muted', '—')),
      h('td', pill(p.steps[p.step] || p.steps[0], p.step > 0 ? 'or' : '')),
      h('td', mt ? mt : h('span.cv-rdt-red', 'nessun movimento')),
      h('td', p.no_next ? h('span.cv-rdt-late', bang(), 'manca il prossimo passo')
        : [h('div', p.next.title), h('div.cv-muted', [p.next.who, `entro il ${fmtDate(p.next.due_date)}`].filter(Boolean).join(' · '))]));
  };

  const decideRow = p => h('div.cv-rm-dec',
    h('div.cv-grow', h('b', [p.source?.entity, p.name].filter(Boolean).join(' · ')),
      h('div.cv-muted', [p.idle_days != null && p.idle_days > 30 ? `fermo da ${p.idle_days} giorni` : null, p.no_next ? 'senza prossimo passo' : null, who(p)].filter(Boolean).join(' · '))),
    p.can_decide ? [
      h('button.btn.btn-primary', { type: 'button', on: { click: () => stepDialog(p, again) } }, 'Continua con un passo'),
      h('button.btn', { type: 'button', on: { click: () => ownerDialog(p, again) } }, 'Cambia responsabile'),
      h('button.btn', { type: 'button', on: { click: () => closeDialog(p, 'rimandato', again) } }, 'Rimandato'),
      h('button.btn.cv-rm-lost', { type: 'button', on: { click: () => closeDialog(p, 'perso', again) } }, 'Perso'),
    ] : h('span.cv-small.cv-muted', 'decide il responsabile della BU'));

  const buName = r.bu ? r.bu_label : 'tutte le BU';
  fill(container, h('div.cv.cv-rm',
    pageTop({ eyebrow: ['Alma CRM · I miei progetti'], heading: title('Riunione', 'commerciale'),
      sub: `${cap(monthName(r.month))} ${r.month.slice(0, 4)} · le pre-opportunità che ogni BU sta portando avanti. Pronta da proiettare.`,
      actions: [
        h('button.btn', { type: 'button', on: { click: () => go({ month: r.prev, all: false }) } }, `‹ ${cap(prevName)}`),
        r.current ? null : h('button.btn', { type: 'button', on: { click: () => go({ month: nextMonth, all: false }) } }, `${cap(monthName(nextMonth))} ›`),
        h('button.btn', { type: 'button', on: { click: e => (document.fullscreenElement ? document.exitFullscreen() : e.currentTarget.closest('.cv-rm')?.requestFullscreen?.()) } }, 'Schermo intero'),
      ] }),
    h('div.cv-rm-bus', { role: 'tablist', 'aria-label': 'BU' },
      [['', 'Tutte le BU'], ...r.bus.map((b, i) => [b.bu, `${b.label} · ${i === 0 || b.bu === r.bu ? plural(b.projects, 'progetto', 'progetti') : b.projects}`])].map(([k, l]) =>
        h('button.cv-rm-pill', { type: 'button', role: 'tab', 'aria-selected': String(k === r.bu), class: k === r.bu ? 'on' : '', on: { click: () => go({ bu: k, all: false }) } }, l))),
    r.current ? null : h('p.cv-small.cv-muted', `I numeri sono di ${monthName(r.month)}; i progetti e i prossimi passi sono quelli di oggi.`),
    h('div.cv-rm-kpis',
      kpi(`Segnali non trattati da oltre ${r.days} giorni`, 'late'),
      kpi('Scaduti senza decisione nel mese', 'expired'),
      kpi('Prese in carico senza progetto', 'taken'),
      kpi('Progetti senza prossimo passo con data', 'no_next')),
    h('section.cv-card.cv-rm-card', { 'aria-labelledby': 'cv-rm-t' },
      h('div.cv-rm-head', h('h2.cv-rdt-h', { id: 'cv-rm-t' }, title('Progetti', 'in corso', `· ${buName}`)),
        h('p.cv-muted', 'Per ognuno il responsabile dice in due minuti: chi e cosa, a che punto siamo, il prossimo passo, cosa serve.')),
      r.projects.length ? h('div.cv-tblwrap', h('table.cv-tbl.cv-rm-tbl',
        h('thead', h('tr', h('th', 'Pre-opportunità'), h('th', 'Chi'), h('th.num', 'Valore'), h('th', 'Siamo a'), h('th', `Nel mese`), h('th', 'Prossimo passo'))),
        h('tbody', shown.map(projRow))))
        : h('div.cv-rdt-empty', emptyState('folder', `Nessun progetto in corso per ${buName}. Si lancia dal Radar con «Porta avanti».`)),
      r.projects.length ? h('div.cv-rdt-foot',
        r.projects.length > shown.length ? h('span', `Altri ${plural(r.projects.length - shown.length, 'progetto', 'progetti')} · `, h('button.cv-lnk', { type: 'button', on: { click: () => go({ all: true }) } }, 'mostra tutti'), ' · un clic su una riga apre il progetto')
          : h('span', 'Un clic su una riga apre il progetto')) : null),
    h('section.cv-card.pad', { 'aria-labelledby': 'cv-rm-d' },
      h('div', h('h2.cv-rdt-h', { id: 'cv-rm-d' }, title('Da decidere', 'in questa riunione')),
        h('p.cv-muted', 'Progetti fermi da più di 30 giorni o senza prossimo passo. Si decide qui, con il perché.')),
      r.decide.length ? r.decide.map(decideRow) : emptyState('check', 'Niente da decidere: tutti i progetti si muovono e hanno un prossimo passo.')),
    riunionePortfolio(r, again)));
}

// «Continua con un passo»: un compito con chi e entro quando, nel progetto
function stepDialog(p, done) {
  const t = h('input.input', { placeholder: 'Es. sopralluogo con l\'ufficio tecnico', maxlength: 200 });
  const who = h('select.select', store.users.filter(u => u.active !== false).map(u => h('option', { value: u.id, selected: u.id === p.owner_id }, u.name)));
  const due = h('input.input', { type: 'date', value: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) });
  const m = cvModal({ title: 'Continua con un passo', body: [h('p.cv-muted', p.name),
    h('label.cv-fld', h('span', 'Prossimo passo'), t), h('label.cv-fld', h('span', 'Chi'), who), h('label.cv-fld', h('span', 'Entro'), due)],
  actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
    h('button.btn.btn-primary', { type: 'button', on: { click: async e => {
      if (!t.value.trim()) return toast('Scrivi il prossimo passo');
      e.currentTarget.disabled = true;
      await post('/api/tickets', { title: t.value.trim(), project_id: p.id, assignee_ids: [Number(who.value)], due_date: due.value || null });
      m.close(); toast('Passo aggiunto al progetto'); done();
    } } }, 'Aggiungi')] });
  setTimeout(() => t.focus(), 30);
}

function ownerDialog(p, done) {
  const who = h('select.select', store.users.filter(u => u.active !== false).map(u => h('option', { value: u.id, selected: u.id === p.owner_id }, u.name)));
  const m = cvModal({ title: 'Cambia responsabile', body: [h('p.cv-muted', `${p.name}. Chi lo seguiva resta nella squadra.`), h('label.cv-fld', h('span', 'Nuovo responsabile'), who)],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async e => {
        e.currentTarget.disabled = true;
        await post(`/api/crm/progetti/${p.id}/responsabile`, { owner_id: Number(who.value) });
        m.close(); toast('Responsabile cambiato'); done();
      } } }, 'Cambia')] });
}

function closeDialog(p, outcome, done) {
  const note = h('textarea.input', { rows: 3, placeholder: outcome === 'perso' ? 'Es. l\'ente ha affidato il lavoro a un altro' : 'Es. il bando slitta al 2027: ne riparliamo a marzo', maxlength: 1000 });
  const m = cvModal({ title: outcome === 'perso' ? 'Segna come perso' : 'Segna come rimandato',
    body: [h('p.cv-muted', `${p.name} esce dalla riunione e dai progetti in corso (resta archiviato).`), h('label.cv-fld', h('span', 'Perché'), note)],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async e => {
        if (!note.value.trim()) return toast('Scrivi il perché');
        e.currentTarget.disabled = true;
        await post(`/api/crm/progetti/${p.id}/chiudi`, { outcome, note: note.value.trim() });
        m.close(); toast(outcome === 'perso' ? 'Segnato come perso' : 'Segnato come rimandato'); done();
      } } }, outcome === 'perso' ? 'Perso' : 'Rimandato')] });
  setTimeout(() => note.focus(), 30);
}
