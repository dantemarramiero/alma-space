// Radar commerciale (canvas «Segnale», «Piano d'azione», «Scheda azienda · Piano d'azione», «Proposte dal radar»),
// con il design v2 del 14/11 (artboard «Segnale», «Piano», «Scheda-tab», «Gare», «Sotto-soglia»): segnale e piano
// si aprono in un riquadro laterale da 600 px con l'elenco visibile dietro; azioni sempre nel piede fisso.
import { h, fill, confirmDialog, toast, fmtDate, loading, promptDialog, initials, isMobile } from './ui.js';
import { get, post, del, api } from './api.js';
import { store } from './store.js';
import { ic, dots, pill, av, pageTop, title, kpiRow, card, link, sect, listRow, emptyState, toggle, choiceChips, cvModal, scoreRing } from './crm-v2.js';
import { probabilityBox, pathsBox, firstMoveBox, registraEsito } from './crm-esiti.js';
import { garaBox } from './crm-concorrenza.js';
import { garaProgettisti } from './crm-progettisti.js';
import { linksBox, touchBox, touchBadges } from './crm-progetti.js';
import { newSignalDialog, askBanner, asksBox, filesBox, asksPill, decide, richSummary, editSignalDialog } from './radar-segnala.js';
const STAGE_LABEL = { programmata: 'Programmata', finanziata: 'Finanziata', progetto: 'Progetto approvato', determina: 'Determina o avviso', vinta_altri: 'Vinta da altri' };

const CHANNELS = { telefonata: 'Telefonata', email: 'Email', incontro: 'Incontro', sopralluogo: 'Sopralluogo', altro: 'Altro' };
const CH_ICON = { telefonata: 'phone', email: 'mail', incontro: 'users', sopralluogo: 'map-pin', altro: 'circle' };
const KINDS = { investimento: 'Investimento privato', permesso: 'Permesso o piano attuativo', opera_finanziata: 'Opera pubblica finanziata', scadenza: 'Contratto in scadenza',
  nuovo_gestore: 'Nuovo gestore o proprietà', cliente: 'Notizia su un cliente', notizia: 'Notizia', indiscrezione: 'Indiscrezione', gara: 'Gara già bandita', preinformazione: 'Gara annunciata (preinformazione)', programma: 'Opera nel programma triennale' };
const KIND_SHORT = { investimento: 'Investimento', permesso: 'Permesso', opera_finanziata: 'Opera finanziata', scadenza: 'Contratto in scadenza', nuovo_gestore: 'Nuovo gestore',
  cliente: 'Notizia su un cliente', notizia: 'Notizia', indiscrezione: 'Indiscrezione', gara: 'Gara', preinformazione: 'Gara annunciata', programma: 'Programma triennale' };
const PARTS = [['fit', 'Coerenza'], ['concreteness', 'Concretezza'], ['timing', 'Tempi'], ['relationship', 'Rapporto'], ['value', 'Valore']];
const OUTCOMES = { opportunita: 'Opportunità in BOSS', rimandato: 'Rimandato', perso: 'Perso' };
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const day = d => (d ? fmtDate(String(d).slice(0, 10)) : '—');
const eur = n => (n === null || n === undefined || n === '' ? '—' : Number(n) >= 1e6 ? `${(Number(n) / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 2 })} M€` : `${Number(n).toLocaleString('it-IT', { maximumFractionDigits: 0 })} €`);
const input = (attrs = {}) => h('input.input', attrs);
const select = (options, value, attrs = {}) => h('select.select', attrs, options.map(([k, label]) => h('option', { value: k, selected: String(k) === String(value ?? '') }, label)));
const textarea = (value, attrs = {}) => h('textarea.input', { rows: 3, ...attrs }, value || '');
const fld = (label, control, hint) => h('label.cv-fld', h('span', label), control, hint ? h('span.cv-hint', hint) : null);
const userOptions = () => [['', '—'], ...store.users.filter(u => u.active !== false).map(u => [u.id, u.name])];
const personName = p => [p.title, p.first_name, p.last_name].filter(Boolean).join(' ');
const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const daysTo = d => Math.round((Date.parse(`${String(d).slice(0, 10)}T12:00:00Z`) - Date.parse(`${today()}T12:00:00Z`)) / 864e5);

export const scoreBadge = (score, highlight = 70) => scoreRing(score, { size: 'sm', hi: highlight });

// ── decidere un segnale ───────────────────────────────────────────────────────────────────────
// Scarta (artboard «Segnale»): motivi come pillole da toccare, nota facoltativa
export function discardDialog(sig, reasons, onDone) {
  const reason = choiceChips(reasons.map(r => [r, r]), '', { label: 'Perché?' });
  const note = input({ placeholder: 'Facoltativa: «già arrivato da Infordat la settimana scorsa»', maxlength: 500, 'aria-label': 'Nota' });
  const m = cvModal({
    size: 'sm',
    title: h('div', h('h2', sig.to_gare ? 'Scarta la gara' : 'Scarta il segnale'), h('div.cv-subh.cv-clamp', sig.title)),
    body: h('div.en-form', h('div.cv-fld', h('span', 'Perché?'), reason.el), fld('Nota (facoltativa)', note), h('p.cv-hint', 'Gli scarti insegnano al radar cosa non mandare più.')),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        if (!reason.value) return toast('Scegli il motivo', 'err');
        await post(sig.to_gare ? `/api/crm/radar/signals/${sig.id}/gare` : `/api/crm/radar/signals/${sig.id}/scarta`, sig.to_gare ? { action: 'scarta', reason: reason.value, note: note.value } : { reason: reason.value, note: note.value });
        m.close();
        toast('Scartato');
        onDone?.();
      } } }, 'Scarta')],
  });
}
export async function interessa(sig, onDone, { move = null, approve = false } = {}) {
  const out = await post(`/api/crm/radar/signals/${sig.id}/interessa`, { ...(move ? { first_move: move } : {}), approve });
  onDone?.();
  if (approve) { toast('Piano partito: il primo passo è nei tuoi prossimi passi'); return; }
  toast('Interessa: ecco il piano d\'azione proposto');
  openPlan(out.plan.id, onDone);
}
// Il segnale nel riquadro a destra: punteggio grande, titolo, fonte; tre fatti; il punteggio spiegato; chi conosciamo.
// Le frecce passano al segnale prima e dopo dell'elenco da cui si è aperto.
export async function openSignal(id, onDone, data, list = [], opts = {}) {
  const g = await get(`/api/crm/radar/signals/${id}`);
  // ALM2-94: dopo una risposta o un allegato il riquadro si riapre aggiornato (e l'elenco dietro anche)
  const reopen = () => { m.close(); onDone?.(); openSignal(id, onDone, data, list); };
  const pendingAsk = g.my_ask && !g.my_ask.decision && g.status === 'nuovo' && !g.to_gare;
  const parts = g.score_parts || {};
  let m;
  const done = () => { m.close(); onDone?.(); };
  const idx = list.findIndex(x => x.id === id);
  const move = d => { const next = list[idx + d]; if (next) { m.close(); openSignal(next.id, onDone, data, list); } };
  const why = {
    fit: g.why || (g.bu_label ? `profilo di ${g.bu_label}` : ''),
    concreteness: KINDS[g.kind] || '',
    timing: g.deadline ? `${g.to_gare ? 'scadenza' : 'lavori'} ${day(g.deadline)}` : 'data non indicata',
    relationship: g.subject_roles?.includes('cliente') ? 'cliente attuale' : g.subject_id ? 'già nel CRM' : 'non lo conosciamo ancora',
    value: g.amount ? eur(g.amount) : 'importo non indicato',
  };
  const facts = [['Chi', g.subject_id ? h('a', { href: `#/crm/scheda/${g.subject_id}`, on: { click: () => m.close() } }, g.subject_name || g.entity) : (g.entity || '—'), 'building'],
    ['Quanto', eur(g.amount), 'euro'], g.expected_on && !g.deadline ? ['Bando atteso', day(g.expected_on), 'hourglass'] : ['Quando', g.deadline ? (g.to_gare ? `scade il ${day(g.deadline)}` : day(g.deadline)) : '—', 'calendar']];
  const known = h('div', { style: { display: 'grid', gap: '18px' } }, h('div.loading', h('span.spinner')));
  let fm = null;
  const decided = g.status !== 'nuovo';
  const buSel = data && !g.to_gare && !decided ? select([['', 'Altra BU…'], ...data.asa.filter(a => a.key !== g.bu).map(a => [a.key, a.label])], '', { 'aria-label': 'Manda a un\'altra BU', style: { width: 'auto' } }) : null;
  buSel?.addEventListener('change', async () => {
    if (!buSel.value) return;
    await post(`/api/crm/radar/signals/${g.id}/bu`, { bu: buSel.value });
    toast('Mandato all\'altra BU');
    done();
  });
  m = cvModal({
    drawer: true,
    title: h('div.cv-head-row', scoreRing(g.score, { size: 'lg', hi: g.highlight || 70 }),
      h('div.cv-grow',
        h('div.cv-row.cv-wrap.cv-small.cv-muted', { style: { gap: '6px' } }, pill(KIND_SHORT[g.kind] || (g.kind === 'subappalto' ? 'Subappalto o ATI' : g.kind) || 'Segnale', 'or'), g.stage ? pill(g.stage === 'progetto' && (g.design_signal_id || g.designer) ? 'Prima del bando · progetto in corso' : STAGE_LABEL[g.stage] || g.stage, 'bl') : null, g.bu_label ? pill(g.bu_label, 'line') : null,
          h('span', dots([g.source === 'infordat' ? 'Infordat' : g.source === 'manuale' ? 'segnalato a mano' : g.source, day(g.published_on || g.created_at)]))),
        h('h2', { style: { marginTop: '6px' } }, g.title),
        g.url ? h('a.cv-lnk', { href: g.url, target: '_blank', rel: 'noopener', style: { marginTop: '4px' } }, ic('external', 13), `Apri la fonte${host(g.url) ? ` · ${host(g.url)}` : ''}`) : null),
      list.length > 1 ? h('div.cv-navbtns',
        h('button.btn.btn-sm.btn-ghost.cv-ico', { type: 'button', 'aria-label': 'Segnale prima', disabled: idx <= 0 || undefined, on: { click: () => move(-1) } }, ic('chevron-left', 15)),
        h('button.btn.btn-sm.btn-ghost.cv-ico', { type: 'button', 'aria-label': 'Segnale dopo', disabled: idx < 0 || idx >= list.length - 1 || undefined, on: { click: () => move(1) } }, ic('chevron-right', 15))) : null),
    body: h('div', { style: { display: 'grid', gap: '20px' } },
      askBanner(g, reopen), // «X ti chiede di decidere»: Tienila / Scartala (ALM2-94)
      // ALM2-96: chi l'ha segnalata (o la direzione) la corregge; sotto, chi l'ha modificata e quando
      g.can_edit || g.edited_at ? h('div.cv-row.cv-wrap', { style: { gap: '8px' } },
        g.edited_at ? h('span.cv-small.cv-muted.cv-grow', `Modificata${g.edited_by_name ? ` da ${g.edited_by_name}` : ''} il ${day(g.edited_at)}`) : h('span.cv-grow'),
        g.can_edit ? h('button.btn.btn-sm.rs-edit', { type: 'button', on: { click: () => editSignalDialog(g, data, reopen) } }, ic('pencil', 14), 'Modifica') : null) : null,
      h('div.cv-facts', facts.map(([l, val, i]) => h('div.cv-fact', h('div.cv-row.cv-small.cv-muted', { style: { gap: '6px' } }, ic(i, 14), l), h('div.cv-t5', val)))),
      designTrail(g, () => m.close(), onDone), // dalla progettazione ai lavori (ALM2-76)
      g.summary ? h('div', h('div.cv-lbl', 'Cosa dice la notizia'), richSummary(g.summary)) : null,
      asksBox(g, reopen), // chi deve decidere, con le risposte (tavola S4)
      filesBox(g, reopen), // screenshot e allegati
      h('div.cv-box.big', h('div.cv-row', h('div.cv-lbl.cv-grow', `Come si arriva a ${g.score}`), h('span.cv-small.cv-muted', 'pesi in Impostazioni')),
        PARTS.map(([k, l]) => [h('div.cv-part', h('span', l), h('span.cv-bar', h('i', { style: { width: `${g.weights?.[k] ? Math.round((100 * (parts[k] || 0)) / g.weights[k]) : 0}%` } })), h('b', `${parts[k] ?? 0}/${g.weights?.[k] ?? '—'}`)),
          why[k] ? h('div.cv-part-why.cv-small.cv-muted', why[k]) : null])),
      g.soa?.length || g.cig || g.place || g.region ? h('dl.cv-kv', [g.place || g.region ? [h('dt', 'Luogo'), h('dd', [g.place, g.region].filter(Boolean).join(', '))] : null,
        g.soa?.length ? [h('dt', 'SOA'), h('dd', g.soa.join(' · '))] : null, g.cig ? [h('dt', 'CIG'), h('dd', g.cig)] : null]) : null,
      g.soa?.length || g.cig ? garaBox(g, { onDone, close: () => m.close() }) : null, // prezzo e concorrenti dai dati ANAC (17/11)
      garaProgettisti(g.id), // chi l'ha progettata (ALM2-70)
      known,
      (() => { const wrap = h('div', { style: { display: 'grid', gap: '14px' } }); const lb = () => linksBox({ signal: g.id }, { title: 'Collegati a questa opportunità' }); let cur = lb(); wrap.append(touchBox({ signal: g.id }, { onChange: () => { const n = lb(); cur.replaceWith(n); cur = n; } }), cur); return wrap; })(),
      decided ? h('div.cv-soft.cv-small', `Deciso: ${({ interessa: 'Interessa', scartato: `scartato (${g.discard_reason})`, boss: 'portato su BOSS', gara_scartata: `gara scartata (${g.discard_reason})` })[g.status]} · ${dots([g.decided_by_name, day(g.decided_at)])}`) : null),
    left: decided ? [] : pendingAsk && !g.can_decide ? [] : g.to_gare ? [h('button.btn', { type: 'button', on: { click: () => discardDialog(g, g.discardReasons, done) } }, ic('x', 15), 'Scarta')]
      : [h('button.btn', { type: 'button', on: { click: () => discardDialog(g, g.discardReasons, done) } }, ic('x', 15), 'Scarta'), buSel],
    actions: decided ? [['interessa', 'boss'].includes(g.status) ? h('button.btn', { type: 'button', on: { click: () => { m.close(); registraEsito({ signal_id: g.id }, onDone); } } }, ic('trophy', 15), 'Registra esito') : null,
      g.project_id ? h('a.btn', { href: `#/crm/progetto/${g.project_id}`, on: { click: () => m.close() } }, ic('folder', 15), 'Apri il progetto')
        : g.status === 'interessa' ? h('a.btn.btn-primary', { href: `#/crm/lancio/s/${g.id}`, on: { click: () => m.close() } }, ic('rocket', 15), 'Porta avanti') : null,
      h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')]
      : pendingAsk && !g.can_decide ? [h('button.btn', { type: 'button', on: { click: () => decide(g, 'scarta', reopen) } }, 'Scartala'),
        h('button.btn.btn-primary', { type: 'button', on: { click: () => decide(g, 'tieni', reopen) } }, ic('check', 15), 'Tienila')]
      : g.to_gare ? [h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post(`/api/crm/radar/signals/${g.id}/gare`, { action: 'boss' }); toast('Da portare su BOSS'); done(); } } }, 'Porta su BOSS')]
        : [h('button.btn', { type: 'button', on: { click: () => { const move = fm?.value(); m.close(); interessa(g, onDone, { move }); } } }, fm?.el ? 'Solo interessa' : [ic('check', 15), 'Interessa']),
          h('button.btn.btn-primary', { type: 'button', 'data-approve': '', hidden: true, on: { click: () => { const move = fm?.value(); m.close(); interessa(g, onDone, { move, approve: true }); } } }, ic('check', 15), 'Interessa e approva')],
  });
  // dal messaggio Teams o dall'email: la scelta è già fatta, un passo solo (tavola S3)
  if (pendingAsk && ['tieni', 'scarta'].includes(opts.decide)) setTimeout(() => decide(g, opts.decide, reopen), 150);
  const keys = e => { if (e.target.closest('input, textarea, select')) return; if (e.key === 'ArrowLeft') move(-1); if (e.key === 'ArrowRight') move(1); };
  m.box.addEventListener('keydown', keys);
  // probabilità di vittoria, chi conosciamo (strade calde) e primo passo pronto (canvas «v3 · Segnale», 16/11)
  const drawKnown = async fresh => {
    const pp = await get(`/api/crm/radar/signals/${g.id}/primo-passo${fresh ? '?fresh=1' : ''}`).catch(() => null);
    if (!known.isConnected) return;
    if (!pp) { fill(known); return; }
    fm = !decided && pp.move ? firstMoveBox(pp.move, { onRewrite: () => { fill(known, h('div.loading', h('span.spinner'))); drawKnown(true); } }) : null;
    fill(known, probabilityBox(pp.probability), pathsBox(pp.paths, { entity: g.entity }),
      !g.subject_id && !pp.paths.length ? h('p.cv-small.cv-muted', { style: { margin: '-10px 0 0' } }, `«${g.entity || 'Questo ente'}» non è ancora nel CRM: con «Interessa» diventa un lead.`) : null,
      fm?.el || null);
    const approve = m.box.querySelector('[data-approve]');
    if (approve) approve.hidden = !fm?.el;
    const only = approve?.previousElementSibling;
    if (only) fill(only, ...(fm?.el ? ['Solo interessa'] : [ic('check', 15), 'Interessa']));
  };
  drawKnown(false);
}
// ── Dalla progettazione ai lavori (ALM2-76, canvas approvato 24/11, tavola 2) ───────────────────────────────────
// Nell'opportunità dei lavori: «A che punto è» (progettazione pubblicata → offerte → aggiudicazione → esecutivo → gara dei
// lavori) e il riquadro del progettista (Alma lo sta cercando / c'è il progettista). Nella gara di progettazione: il
// collegamento all'opportunità dei lavori che ne nasce.
function designTrail(g, close, onDone) {
  if (!g.design && !g.watch_designer && !g.designer && !(g.works || []).length) return null;
  if (!g.design && !g.designer && !g.watch_designer) { // è la gara di progettazione: dove porta
    return h('section.cv-box.big.pz-box', h('div.cv-lbl', 'Dopo la progettazione'),
      g.works.map(w => h('a.pz-work', { href: '#/crm/radar', on: { click: e => { e.preventDefault(); close(); openSignal(w.id, onDone); } } }, ic('building', 15),
        h('span.cv-grow', h('b', w.title), h('small.cv-muted', dots(['opportunità dei lavori', w.amount ? `intervento ${eur(w.amount)}` : '', w.has_designer ? 'progettista trovato' : w.watch_designer ? 'Alma segue il progettista' : '']))), ic('chevron-right', 15))));
  }
  const d = g.designer || {};
  const st = d.steps || {};
  const des = g.design;
  const capo = d.team?.[0];
  const done = (ok, label, sub) => ({ ok, label, sub });
  const offerte = des?.deadline;
  const steps = [
    done(Boolean(des), des ? `Gara di progettazione pubblicata${des.published_on ? ` · ${day(des.published_on)}` : ''}` : 'Gara di progettazione', des ? [eur(des.amount), h('a', { href: '#/crm/radar', on: { click: e => { e.preventDefault(); close(); openSignal(des.id, onDone); } } }, 'apri la gara')] : null),
    done(Boolean(offerte && daysTo(offerte) < 0) || Boolean(capo), offerte ? `Offerte entro il ${day(offerte)}` : 'Offerte', capo ? null : 'poi la commissione valuta'),
    done(Boolean(capo), capo ? `Progettista: ${capo.name}${d.team.length > 1 ? ` (raggruppamento di ${d.team.length})` : ''}` : 'Aggiudicazione: chi è il progettista', capo ? (d.confirmed ? `da ANAC${d.awarded_on ? ` · ${day(d.awarded_on)}` : ''}` : 'dal web, da confermare con ANAC') : 'in attesa'),
    done(Boolean(st.esecutivo_on), st.esecutivo_on ? `Progetto esecutivo approvato · ${day(st.esecutivo_on)}` : 'Progetto esecutivo approvato', st.esecutivo_url ? h('a', { href: st.esecutivo_url, target: '_blank', rel: 'noopener' }, 'fonte') : null),
    done(Boolean(st.gara_on || st.gara_url), st.gara_on ? `Gara dei lavori · ${day(st.gara_on)}` : st.gara_url ? 'Gara dei lavori uscita' : `Gara dei lavori · ${g.expected_on ? `attesa ${day(g.expected_on)}` : 'data da capire'}`,
      st.gara_url ? h('a', { href: st.gara_url, target: '_blank', rel: 'noopener' }, 'apri il bando') : null),
  ];
  const next = steps.findIndex(s => !s.ok);
  const trail = h('div.pz-trail', steps.map((s, k) => h('div.pz-step', { class: s.ok ? 'ok' : k === next ? 'now' : '' },
    h('span.pz-dot', s.ok ? ic('check', 12) : null), h('div', h('b', s.label), s.sub ? h('div.cv-small.cv-muted', Array.isArray(s.sub) ? s.sub.filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x])) : s.sub) : null))));
  const box = h('div');
  const drawBox = () => {
    if (capo) {
      fill(box, h('section.pz-found', h('div.cv-row', { style: { gap: '8px' } }, ic('pencil-ruler', 16), h('b.cv-grow', d.confirmed ? 'C\'è il progettista' : 'C\'è il progettista (da confermare)'), d.url ? h('a.cv-small', { href: d.url, target: '_blank', rel: 'noopener' }, 'fonte') : null),
        d.team.map(w => h('div.cv-row', { style: { gap: '8px' } }, h('a.cv-grow', { href: `#/crm/scheda/${w.subject_id}`, on: { click: () => close() } }, w.name), pill(w.role || 'studio', w.role === 'capogruppo' ? 'or' : 'line'))),
        d.knows?.length ? h('div.cv-small', `${d.knows.map(k => k.user_name.split(' ')[0]).join(', ')} lo ${d.knows.length > 1 ? 'conoscono' : 'conosce'}`) : h('div.cv-small.cv-muted', 'In Almacis non lo conosce ancora nessuno.'),
        h('div.cv-row.cv-wrap', { style: { gap: '8px' } },
          h('a.btn.btn-sm.btn-primary', { href: `#/crm/scheda/${capo.subject_id}`, on: { click: () => close() } }, 'Apri il progettista'),
          d.step && !d.step_id ? h('button.btn.btn-sm', { type: 'button', on: { click: async e => { e.currentTarget.disabled = true; await post(`/api/crm/radar/signals/${g.id}/progettista/passo`, {}); toast('Passo creato: è in «La mia settimana»'); d.step_id = 1; drawBox(); } } }, d.step.title) : null)));
      return;
    }
    const watching = g.watch_designer;
    fill(box, h('section.pz-watch', h('div.cv-row', { style: { gap: '8px' } }, ic('radar', 16), h('b', watching ? 'Progettista: Alma lo sta cercando' : 'Progettista: non lo seguo più')),
      h('div.cv-small', 'Ogni notte controlla l\'aggiudicazione nei dati ANAC; una volta a settimana cerca l\'esito della gara sul web.'
        + (g.watch_checked_at ? ` Ultimo controllo: ${new Date(g.watch_checked_at).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${g.watch_note ? ` (${g.watch_note})` : ''}.` : ' Ancora nessun controllo.')),
      h('div.cv-small.cv-muted', `Avviserà: responsabile della BU${g.bu_label ? ` ${g.bu_label}` : ''} e chi ha aggiunto l'opportunità.`),
      h('div.cv-row.cv-wrap', { style: { gap: '8px' } },
        watching ? h('button.btn.btn-sm', { type: 'button', on: { click: async e => {
          const b = e.currentTarget; b.disabled = true; fill(b, h('span.spinner'), 'Controllo…');
          const r = await post(`/api/crm/radar/signals/${g.id}/progettista/controlla`, {}).catch(() => null);
          if (!r) { b.disabled = false; fill(b, 'Controlla adesso'); return; }
          Object.assign(g, r.signal); toast(r.found ? 'Trovato il progettista' : 'Ancora niente: riprovo da solo ogni notte');
          const nt = designTrail(g, close, onDone); wrap.replaceWith(nt); } } }, 'Controlla adesso') : null,
        h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: async () => {
          await post(`/api/crm/radar/signals/${g.id}/progettista/segui`, { on: !watching }); g.watch_designer = !watching; drawBox(); toast(watching ? 'Non la seguo più' : 'La seguo di nuovo'); } } }, watching ? 'Smetti di seguirla' : 'Seguila di nuovo'))));
  };
  drawBox();
  const wrap = h('section.cv-box.big.pz-box', h('div.cv-lbl', 'A che punto è'), trail, box);
  return wrap;
}

// riga di un segnale: anello, titolo su 2 righe, un rigo di dettagli con il perché in pillola, Scarta · Interessa
// data della gara nelle righe: scadenza vicina in arancio, date passate in rosso (Dante 22/11)
function dateFlag(sig) {
  if (sig.deadline) {
    const d = daysTo(sig.deadline);
    if (d < 0) return [h('i', '·'), pill(`scaduta il ${day(sig.deadline)}`, 'rd')];
    if (d <= 15) return [h('i', '·'), pill(d === 0 ? 'scade oggi' : `scade tra ${d} giorni`, 'or')];
    return [h('i', '·'), `scade ${day(sig.deadline)}`];
  }
  if (sig.expected_on && daysTo(sig.expected_on) < 0) return [h('i', '·'), pill(`bando atteso il ${day(sig.expected_on)}: da verificare`, 'rd')];
  return null;
}
export function signalRow(sig, { highlight = 70, reasons, onChange, data, list = [], weak = null }) {
  const bu = data?.asa?.find(a => a.key === sig.bu)?.label || sig.bu_label;
  return h('div.cv-sig',
    scoreRing(sig.score, { hi: highlight }),
    h('button.cv-sig-main', { type: 'button', on: { click: () => openSignal(sig.id, onChange, data, list) } },
      h('div.cv-sig-t.cv-clamp', sig.title),
      h('div.cv-sig-m', [sig.subject_name || sig.entity, sig.amount ? eur(sig.amount) : null, KIND_SHORT[sig.kind]].filter(Boolean).flatMap((x, i) => (i ? [h('i', '·'), x] : [x])),
        weak ? [h('i', '·'), weak] : bu ? [h('i', '·'), pill(bu, 'line')] : null, dateFlag(sig), sig.asks_total ? [h('i', '·'), asksPill(sig)] : null)),
    sig.status === 'nuovo' && !sig.to_gare ? h('div.cv-acts',
      h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: () => discardDialog({ ...sig, to_gare: false }, reasons, onChange) } }, 'Scarta'),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => interessa(sig, onChange) } }, ic('check', 14), weak ? 'Interessa lo stesso' : 'Interessa')) : null);
}

// Segnala un'opportunità: rifatta con screenshot, allegati e «Chi deve decidere» (ALM2-94) in radar-segnala.js
export { newSignalDialog };

// ── piano d'azione (artboard «Piano»), nel riquadro laterale ─────────────────────────────────
// Proposto: linea del tempo, referenze come pillole, passi come schede compatte (chi, come, con chi, data), bozza con
// «Copia», passi trascinabili, «Aggiungi passo». Accettato: barra di avanzamento e passi spuntati, «Chiudi il piano».
export async function openPlan(id, onDone) {
  const p = await get(`/api/crm/plans/${id}`);
  const proposed = p.status === 'proposto';
  const contactOpts = [['', 'Con chi…'], ...p.contacts.map(c => [c.id, personName(c) + (c.job ? ` · ${c.job}` : '')])];
  const rows = h('div');
  const timeline = h('div');
  const refs = String(p.refs || '').split(/\s*[;\n]\s*|\s+·\s+/).map(x => x.trim()).filter(Boolean);
  let dragged = null;
  const drawTimeline = () => {
    const dates = [...rows.querySelectorAll('[data-f="due_date"]')].map(i => i.value).filter(Boolean).sort();
    if (!dates.length) return fill(timeline);
    const t0 = Date.parse(`${today()}T12:00:00Z`);
    const last = Date.parse(`${dates[dates.length - 1]}T12:00:00Z`);
    const span = Math.max(1, last - t0);
    const all = [['Oggi', t0, 'now'], ...[...new Set(dates)].map((d, i, a) => [day(d), Date.parse(`${d}T12:00:00Z`), i === a.length - 1 ? 'end' : ''])];
    // le etichette troppo vicine si toccherebbero: resta il pallino, l'etichetta solo se c'è spazio (sempre l'ultima)
    let lastPct = -100;
    const marks = all.map(([l, t, k]) => { const pct = ((t - t0) / span) * 100; const show = k === 'end' || pct - lastPct >= 12; if (show) lastPct = pct; return [show ? l : '', t, k]; });
    fill(timeline, h('div', { style: { position: 'relative', height: '44px', margin: '0 22px' }, 'aria-label': `Il piano dura fino al ${day(dates[dates.length - 1])}` },
      h('div', { style: { position: 'absolute', left: 0, right: 0, top: '12px', height: '2px', background: 'var(--cv-line)' } }),
      marks.map(([l, t, k]) => h('div', { style: { position: 'absolute', left: `${Math.max(0, Math.min(100, ((t - t0) / span) * 100))}%`, top: '6px', transform: 'translateX(-50%)', display: 'grid', justifyItems: 'center', gap: '4px' } },
        h('span', { style: { width: '14px', height: '14px', borderRadius: '50%', background: k === 'now' ? 'var(--cv-dark)' : k === 'end' ? 'var(--cv-card)' : 'var(--cv-orange)', border: `2px solid ${k === 'end' ? 'var(--cv-dark)' : 'var(--cv-card)'}`, boxShadow: '0 0 0 1px var(--cv-line-strong)' } }),
        h('span.cv-small.cv-muted', { style: { whiteSpace: 'nowrap' } }, l)))));
  };
  const renumber = () => { [...rows.children].forEach((r, i) => { r.querySelector('.cv-n').textContent = String(i + 1); }); drawTimeline(); };
  const addRow = (st = { title: '', due_date: '', owner_id: p.owner_id, contact_id: '', channel: '', draft: '' }) => {
    const draft = textarea(st.draft, { rows: 4, 'data-f': 'draft', 'aria-label': 'Bozza del messaggio', placeholder: 'Il testo dell\'email o cosa dire al telefono' });
    const draftBox = h('div.cv-soft', { hidden: !st.draft, style: { display: 'grid', gap: '6px' } },
      h('div.cv-row.cv-small.cv-muted', { style: { gap: '6px' } }, ic('mail', 13), 'Bozza del messaggio', h('span.cv-grow'),
        link('Copia', { on: { click: async () => { try { await navigator.clipboard.writeText(draft.value); toast('Bozza copiata'); } catch { toast('Non riesco a copiare', 'err'); } } } })), draft);
    const r = h('div', { draggable: 'true', style: { display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr)', gap: '12px', padding: '14px 0', borderTop: '1px solid var(--cv-line-2)' },
      on: { dragstart: e => { dragged = r; e.dataTransfer.effectAllowed = 'move'; r.style.opacity = '.5'; }, dragend: () => { r.style.opacity = ''; dragged = null; renumber(); },
        dragover: e => { e.preventDefault(); if (dragged && dragged !== r) { const after = e.clientY > r.getBoundingClientRect().top + r.offsetHeight / 2; rows.insertBefore(dragged, after ? r.nextSibling : r); } } } },
    h('span.cv-n', { style: { width: '26px', height: '26px', borderRadius: '50%', background: 'var(--cv-or-t)', color: 'var(--cv-or-ink)', fontWeight: 700, fontSize: '12px', display: 'grid', placeItems: 'center' } }),
    h('div', { style: { display: 'grid', gap: '8px', minWidth: 0 } },
      h('div.cv-row', { style: { gap: '8px' } }, input({ value: st.title, 'data-f': 'title', placeholder: 'Passo', maxlength: 300, 'aria-label': 'Passo', style: { fontWeight: 500, flex: '1', minWidth: '0', width: 'auto' } }),
        input({ type: 'date', value: st.due_date || '', 'data-f': 'due_date', 'aria-label': 'Entro quando', style: { width: '150px', flex: 'none' }, on: { input: drawTimeline } }),
        h('span.btn.btn-sm.btn-ghost.cv-ico', { title: 'Trascina per spostare', 'aria-hidden': 'true', style: { cursor: 'grab' } }, ic('grip-vertical', 15)),
        h('button.btn.btn-sm.btn-ghost.cv-ico', { type: 'button', 'aria-label': 'Togli il passo', on: { click: () => { r.remove(); renumber(); } } }, ic('trash', 14))),
      h('div.cv-row.cv-wrap', { style: { gap: '8px' } },
        select(userOptions(), st.owner_id || '', { 'data-f': 'owner_id', 'aria-label': 'Chi lo fa', style: { width: 'auto', minHeight: '32px', height: '32px', fontSize: '13px' } }),
        select([['', 'Come…'], ...Object.entries(CHANNELS)], st.channel || '', { 'data-f': 'channel', 'aria-label': 'Come', style: { width: 'auto', minHeight: '32px', height: '32px', fontSize: '13px' } }),
        p.contacts.length ? select(contactOpts, st.contact_id || '', { 'data-f': 'contact_id', 'aria-label': 'Con chi', style: { width: 'auto', maxWidth: '220px', minHeight: '32px', height: '32px', fontSize: '13px' } }) : null,
        draftBox.hidden ? link([ic('plus', 13), 'Bozza'], { on: { click: e => { draftBox.hidden = false; e.currentTarget.remove(); draft.focus(); } } }) : null),
      draftBox));
    rows.append(r);
    renumber();
  };
  const read = () => [...rows.children].map(r => Object.fromEntries([...r.querySelectorAll('[data-f]')].map(el => [el.dataset.f, el.value]))).filter(s => s.title.trim());
  if (proposed) p.steps.forEach(addRow);
  const live = p.live || [];
  const doneN = live.filter(x => x.done_at).length;
  const status = proposed ? pill('Da accettare', 'am') : p.status === 'accettato' ? pill('In corso', 'gr') : pill(OUTCOMES[p.outcome] || 'Chiuso');
  const m = cvModal({
    drawer: true,
    title: h('div.cv-head-row', h('span.cv-ib.or.lg', ic('list', 20)),
      h('div.cv-grow', h('div.cv-row.cv-wrap.cv-small.cv-muted', { style: { gap: '6px' } }, status,
        h('span', proposed ? dots([p.signal_title ? 'dal radar' : 'da un playbook', p.playbook_id && `playbook «${p.playbook_id}»`]) : p.accepted_at ? `accettato il ${day(p.accepted_at)}` : '')),
        h('h2', { style: { marginTop: '6px' } }, p.title),
        h('div.cv-small.cv-muted', dots([p.subject_name, p.owner_name && `responsabile ${p.owner_name}`, proposed ? 'da accettare entro 48 ore' : null])),
        p.signal_url ? h('a.cv-lnk', { href: p.signal_url, target: '_blank', rel: 'noopener', style: { marginTop: '4px' } }, ic('external', 13), 'Fonte del segnale') : null)),
    body: h('div', { style: { display: 'grid', gap: '20px' } },
      proposed ? timeline : null,
      refs.length ? h('div', h('div.cv-lbl', { style: { marginBottom: '6px' } }, 'Referenze da citare'), h('div.cv-chips', refs.map(r => pill([ic('folder', 12), r], 'line', { style: { height: '28px' } })))) : null,
      proposed ? h('div', rows, p.check_question ? h('div', { style: { display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr)', gap: '12px', padding: '14px 0', borderTop: '1px solid var(--cv-line-2)' } },
        h('span', { style: { width: '26px', height: '26px', borderRadius: '50%', background: 'var(--cv-dark)', color: 'var(--cv-on-dark)', fontWeight: 700, display: 'grid', placeItems: 'center' } }, '?'),
        h('span.cv-t5', `Verifica: ${p.check_question}`)) : null,
      link([ic('plus', 14), 'Aggiungi passo'], { on: { click: () => addRow() }, style: { marginTop: '6px' } }))
        : h('div', { style: { display: 'grid', gap: '12px' } },
          live.length ? h('div.cv-row', h('span.cv-bar.gr.cv-grow', h('i', { style: { width: `${Math.round((100 * doneN) / live.length)}%` } })), h('span.cv-small.cv-t5', `${doneN} di ${live.length} passi`)) : null,
          live.map(st => {
            const lateSt = !st.done_at && String(st.due_date).slice(0, 10) < today();
            return h('div.cv-row', { style: { alignItems: 'flex-start' } }, h('span.cv-ck', { class: st.done_at ? 'done' : lateSt ? 'late' : '', style: { cursor: 'default' } }, ic('check', 13)),
              h('div.cv-grow', h('div.cv-t5', { style: st.done_at ? { color: 'var(--cv-faint)', textDecoration: 'line-through' } : {} }, st.title),
                h('div.cv-small', { style: { color: lateSt ? 'var(--cv-rd)' : 'var(--cv-muted)' } }, st.done_at ? dots([`fatto il ${day(st.done_at)}`, st.outcome && `«${st.outcome}»`]) : dots([`entro ${day(st.due_date)}`, lateSt && 'scaduto', st.owner_name]))));
          }),
          p.check_question ? h('div.cv-soft.cv-small', h('b', 'Verifica: '), p.check_question) : null,
          p.status === 'chiuso' ? h('div.cv-soft.cv-small', h('b', 'Esito: '), `${OUTCOMES[p.outcome]}${p.outcome_note ? ` · ${p.outcome_note}` : ''}`) : null)),
    left: proposed ? [h('button.btn.btn-ghost', { type: 'button', on: { click: async () => {
      if (!await confirmDialog('Cancellare questa proposta di piano?', { ok: 'Cancella', danger: true })) return;
      await del(`/api/crm/plans/${p.id}`);
      m.close();
      onDone?.();
    } } }, 'Non serve')] : [],
    actions: proposed ? [h('span.cv-small.cv-muted.cv-hide-m', 'I passi diventano prossimi passi dell\'azienda'), h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      const steps = read();
      if (!steps.length) return toast('Il piano non ha passi', 'err');
      if (steps.some(s => !s.due_date)) return toast('Ogni passo ha bisogno di una data', 'err');
      await post(`/api/crm/plans/${p.id}/accept`, { steps: steps.map(s => ({ ...s, owner_id: s.owner_id ? Number(s.owner_id) : null, contact_id: s.contact_id ? Number(s.contact_id) : null })) });
      m.close();
      toast('Piano accettato: i passi sono nei prossimi passi');
      onDone?.();
    } } }, ic('check', 15), 'Accetta piano')]
      : p.status === 'accettato' ? [h('button.btn', { type: 'button', on: { click: () => { m.close(); closePlanDialog(p, onDone); } } }, 'Chiudi il piano')]
        : [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')],
  });
}
// «Chiudi il piano»: tre esiti grandi, nota, interruttore per chiudere anche i passi aperti
function closePlanDialog(p, onDone) {
  let outcome = 'opportunita';
  const picks = h('div.cv-picks.three', { role: 'radiogroup', 'aria-label': 'Com\'è andata?' });
  const draw = () => fill(picks, [['opportunita', 'target', 'gr'], ['rimandato', 'clock', ''], ['perso', 'x', 'rd']].map(([k, i, tone]) => h('button.cv-pick', {
    type: 'button', role: 'radio', class: outcome === k ? 'on' : '', 'aria-checked': String(outcome === k), on: { click: () => { outcome = k; draw(); } },
  }, h('span.cv-ib', { class: tone }, ic(i, 16)), h('span.cv-t5', OUTCOMES[k]))));
  draw();
  const note = input({ placeholder: '«Gara attesa a febbraio, opportunità aperta in BOSS»', maxlength: 2000, 'aria-label': 'Nota' });
  const steps = toggle(true, 'Chiudi anche i passi ancora aperti');
  const m = cvModal({
    size: 'md',
    title: h('div', h('h2', 'Chiudi il piano'), h('div.cv-subh', 'Com\'è andata?')),
    body: h('div.en-form', picks, fld('Nota', note), steps.el),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        await post(`/api/crm/plans/${p.id}/close`, { outcome, note: note.value, close_steps: steps.input.checked });
        m.close();
        toast('Piano chiuso');
        onDone?.();
      } } }, 'Chiudi il piano')],
  });
}

// tab «Piano d'azione» della scheda (artboard «Scheda-tab»): piani come schede con avanzamento e prossimo passo;
// a destra i segnali dell'azienda con lo stato in pillola
export async function plansTab(box, s, refresh) {
  fill(box, loading());
  const { plans, signals, playbooks } = await get(`/api/crm/subjects/${s.id}/plans`);
  const pb = select([['', 'Nuovo piano da un playbook…'], ...playbooks.map(p => [p.id, p.name.split(' (')[0]])], '', { 'aria-label': 'Nuovo piano da un playbook', style: { width: 'auto', maxWidth: '320px' }, on: { change: async e => {
    if (!e.target.value) return;
    const plan = await post(`/api/crm/subjects/${s.id}/plans`, { playbook_id: e.target.value });
    openPlan(plan.id, refresh);
  } } });
  const status = p => (p.status === 'proposto' ? pill('Da accettare', 'am') : p.status === 'accettato' ? pill('In corso', 'gr') : pill(OUTCOMES[p.outcome] || 'Chiuso'));
  const sigState = { nuovo: ['Da decidere', 'am'], interessa: ['Interessa', 'gr'], scartato: ['Scartato', ''], boss: ['Su BOSS', 'bl'], gara_scartata: ['Gara scartata', ''] };
  fill(box, h('div.cv-cols.w420',
    h('div.cv-stack',
      h('div.cv-row.cv-wrap', h('div.cv-lbl.cv-grow', 'Piani'), pb),
      plans.length ? plans.map(p => {
        const done = p.live.filter(x => x.done_at).length;
        const next = p.live.find(x => !x.done_at);
        const pct = p.live.length ? Math.round((100 * done) / p.live.length) : 0;
        return h('section.cv-card.pad', { style: { gap: '10px' } },
          h('div.cv-row', h('span.cv-ib.or', ic('list', 16)), h('div.cv-grow', h('div.cv-t5', { style: { fontSize: '15px' } }, p.title), h('div.cv-small.cv-muted', dots([p.owner_name, day(p.created_at)]))), status(p)),
          p.status === 'accettato' && p.live.length ? h('div.cv-row', h('span.cv-bar.gr.cv-grow', h('i', { style: { width: `${pct}%` } })), h('span.cv-small.cv-t5', `${pct}%`)) : null,
          h('div.cv-small.cv-muted', p.status === 'proposto' ? `${p.steps.length} passi proposti${p.playbook_id ? ` dal playbook «${p.playbook_id}»` : ''}`
            : p.status === 'accettato' ? dots([`${done} di ${p.live.length} passi`, next && `prossimo: «${next.title}» entro ${day(next.due_date)}`]) : dots([OUTCOMES[p.outcome], p.outcome_note])),
          h('div', h('button.btn.btn-sm', { type: 'button', on: { click: () => openPlan(p.id, refresh) } }, p.status === 'proposto' ? 'Rivedi e accetta' : 'Apri il piano')));
      }) : h('section.cv-card', emptyState('list', 'Nessun piano. Nasce da «Interessa» su un segnale del radar, oppure da un playbook qui sopra.'))),
    h('div.cv-stack', card({ title: 'Segnali del radar', count: signals.length },
      signals.length ? signals.map(g => h('div.cv-sig.sm', scoreRing(g.score, { size: 'sm' }),
        h('button.cv-sig-main', { type: 'button', on: { click: () => openSignal(g.id, refresh, null, signals) } }, h('div.cv-sig-t.cv-clamp', g.title),
          h('div.cv-sig-m', pill(...(sigState[g.status] || [g.status])), h('i', '·'), day(g.created_at)))))
        : emptyState('radar', 'Nessun segnale su quest\'azienda.')))));
}

// ── ufficio gare: «Proposte dal radar» (artboard «Gare») ──────────────────────────────────────
export async function gareTab(box, data) {
  fill(box, loading());
  const { signals, discardReasons } = await get('/api/crm/radar/signals?view=gare');
  const again = () => gareTab(box, data);
  const soon = signals.filter(g => g.deadline && daysTo(g.deadline) <= 7);
  const wed = (() => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7)); return d.toISOString().slice(0, 10); })();
  const uploader = infordatCard(again);
  const deadline = g => {
    if (!g.deadline) return h('span.cv-date', '—');
    const n = daysTo(g.deadline);
    return h('span.cv-date', { class: n <= 7 ? 'late' : '', title: day(g.deadline) }, n < 0 ? 'scaduta' : n === 0 ? 'oggi' : n <= 14 ? `fra ${n} g` : day(g.deadline));
  };
  fill(box,
    pageTop({ eyebrow: 'Alma CRM · ufficio gare', heading: title('Proposte dal', 'radar'),
      sub: `Le gare già bandite arrivano solo qui. Si decide alla riunione gare di mercoledì ${fmtDate(wed)}.`,
      actions: [h('button.btn.btn-primary', { type: 'button', on: { click: () => uploader.querySelector('input[type=file]').click() } }, ic('upload', 15), 'Carica export Infordat')] }),
    kpiRow([{ icon: 'inbox', n: signals.length, label: ['gare da', 'guardare'], tone: 'or' }, { icon: 'alarm-clock', n: soon.length, label: ['scadono', 'entro 7 giorni'], tone: 'hot' }]),
    h('div.cv-cols.w400',
      h('section.cv-card', signals.length ? h('div.cv-tblwrap', h('table.cv-tbl',
        h('thead', h('tr', h('th', h('span.cv-sr', 'Punteggio')), h('th', 'Gara'), h('th.num', 'Importo'), h('th', 'Scadenza'), h('th.cv-hide-m', 'SOA'), h('th', h('span.cv-sr', 'Azioni')))),
        h('tbody', signals.map(g => h('tr',
          h('td', scoreRing(g.score, { size: 'sm' })),
          h('td', h('button.cv-sig-main', { type: 'button', on: { click: () => openSignal(g.id, again, data, signals) } }, h('div.cv-t5.cv-clamp', g.title),
            h('div.cv-small.cv-muted.cv-row.cv-wrap', { style: { gap: '4px 6px' } }, dots([g.subject_name || g.entity, g.bu_label, g.cig && `CIG ${g.cig}`]), g.subject_roles?.includes('cliente') ? pill('cliente attuale', 'gr') : null))),
          h('td.num', eur(g.amount)),
          h('td', deadline(g)),
          h('td.cv-hide-m', h('div.cv-row.cv-wrap', { style: { gap: '4px' } }, g.soa.length ? g.soa.slice(0, 3).map(x => pill(x, 'line')) : h('span.cv-small.cv-muted', '—'))),
          h('td', h('div.cv-acts', h('button.btn.btn-sm.btn-ghost', { type: 'button', on: { click: () => discardDialog(g, discardReasons, again) } }, 'Scarta'),
            h('button.btn.btn-sm', { type: 'button', on: { click: async () => { await post(`/api/crm/radar/signals/${g.id}/gare`, { action: 'boss' }); toast('Da portare su BOSS'); again(); } } }, 'Porta su BOSS'))))))))
        : emptyState('inbox', 'Nessuna gara da guardare. Carica l\'ultimo export di Infordat qui accanto.')),
      uploader));
}
// caricamento dell'export di Infordat in 3 passi (file → anteprima → carica), con trascina e rilascia
function infordatCard(onDone) {
  const file = h('input', { type: 'file', accept: '.xlsx,.csv,.txt', 'aria-label': 'Export di Infordat' });
  const stepper = h('div.cv-stepper');
  const drawStep = n => fill(stepper, ['File', 'Anteprima', 'Carica'].map((l, i) => [i ? h('span.ln') : null, h('span.s', { class: i + 1 < n ? 'done' : i + 1 === n ? 'on' : '' }, h('b', i + 1 < n ? ic('check', 12) : String(i + 1)), l)]));
  drawStep(1);
  const drop = h('label.cv-drop', file, h('span.cv-ib.or', ic('upload', 18)), h('span.cv-t5', 'Trascina qui l\'export di Infordat'), h('span.cv-small.cv-muted', 'Excel o CSV, come esce da Infordat'));
  drop.addEventListener('dragover', () => drop.classList.add('over'));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('over')));
  const preview = h('div', { style: { display: 'grid', gap: '14px' } });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    drop.querySelector('.cv-t5').textContent = f.name;
    drop.querySelector('.cv-small').textContent = 'Trascina qui un altro file per sostituirlo';
    fill(preview, loading());
    const buf = await f.arrayBuffer();
    try {
      const pre = await api('POST', '/api/crm/radar/infordat/anteprima', buf, { raw: true, quiet: true, headers: { 'Content-Type': 'application/octet-stream' } });
      drawStep(2);
      const cols = Object.keys(pre.columns || {}).length;
      fill(preview,
        h('div.cv-row', h('div.cv-grow', h('div.cv-t5', `${pre.total} gare nel file`), h('div.cv-small.cv-muted', `${pre.fresh} nuove · ${pre.total - pre.fresh} già caricate`)), pill(`colonne riconosciute ${cols}`, cols ? 'gr' : 'am')),
        pre.sample.length ? h('div.cv-box', { style: { padding: 0, overflow: 'hidden' } }, pre.sample.slice(0, 6).map(r => listRow({ cls: 'tight', title: r.title, meta: dots([r.entity, r.amount ? eur(r.amount) : null, r.deadline && `scade ${day(r.deadline)}`]) }))) : null,
        h('div.cv-row', h('span.cv-grow.cv-small.cv-muted', 'BU e punteggio li assegna il radar'),
          h('button.btn.btn-primary', { type: 'button', disabled: !pre.fresh || undefined, on: { click: async () => {
            const out = await api('POST', '/api/crm/radar/infordat', buf, { raw: true, quiet: true, headers: { 'Content-Type': 'application/octet-stream' } });
            toast(`${out.added} gare caricate${out.skipped ? `, ${out.skipped} già presenti` : ''}`);
            onDone();
          } } }, `Carica ${pre.fresh} gare`)));
    } catch (err) { drawStep(1); fill(preview, h('p.cv-small', { style: { color: 'var(--cv-rd)' } }, err.message)); }
  });
  return h('section.cv-card.pad', { style: { gap: '14px' } }, h('div.cv-t5', { style: { fontSize: '15px' } }, 'Carica l\'export di Infordat'), stepper, drop, preview);
}

// «Sotto soglia» (artboard «Sotto-soglia»): perché sono qui, la voce più debole del punteggio, raggruppati per BU
export async function belowTab(box, data) {
  fill(box, loading());
  const again = () => belowTab(box, data);
  const r = await get('/api/crm/radar/signals?view=sotto');
  const weights = await get('/api/crm/commerciale').then(v => v.settings.scoring.weights).catch(() => ({}));
  const weakest = g => {
    const parts = g.score_parts || {};
    const [k] = PARTS.map(([key]) => [key, weights[key] ? (parts[key] || 0) / weights[key] : 1]).sort((a, b) => a[1] - b[1])[0] || [];
    return k ? pill(`${PARTS.find(([x]) => x === k)[1]} ${parts[k] ?? 0}/${weights[k]}`, 'am') : null;
  };
  const bus = [...new Set(r.signals.map(g => g.bu_label || 'Senza BU'))];
  fill(box,
    pageTop({ eyebrow: 'Alma CRM · radar', heading: title('Segnali', 'sotto soglia'),
      sub: `Punteggio sotto ${r.min}: non sono «in evidenza» nel Radar. Se qui ce n'è uno buono, decidilo lo stesso e correggi il profilo della BU.`,
      actions: [data.admin ? h('a.btn', { href: '#/crm/impostazioni/profiles' }, ic('sliders', 15), 'Correggi il profilo della BU') : null] }),
    h('section.cv-card', r.signals.length ? bus.map(b => {
      const list = r.signals.filter(g => (g.bu_label || 'Senza BU') === b);
      return [sect(`${b} · ${list.length}`), list.map(g => signalRow(g, { highlight: r.highlight, reasons: r.discardReasons, onChange: again, data, list: r.signals, weak: weakest(g) }))];
    }) : emptyState('radar', r.bus.length ? 'Nessun segnale sotto soglia: il radar non ha scartato niente.' : 'Non sei responsabile di nessuna BU.')));
}

// «Radar» (canvas v17 del 22/11/2026, rifatto con ALM2-161 il 13/12/2026): in alto le BU come riquadri colorati, poi
// ricerca, «Filtri» (finestra a destra) e «I miei filtri»; la lavagna a quattro colonne neutre verso la gara.
// Sul telefono le BU come pillole, le fasi come quattro pulsanti e le carte con «Scarta» / «Porta avanti».
// Da qui anche «Opere finanziate» (OpenCUP, per BU) e «Le fonti del Radar» (nella finestra Filtri).
const COLS = [['programmata', 'Programmata', 'calendar', '#8A8A8A'], ['finanziata', 'Finanziata', 'coins', '#FF8A26'], ['approvato', 'Progetto approvato', 'check', '#1B7A45'], ['arrivo', 'Gara in arrivo', 'flag', '#E5484D']];
const AMOUNTS = [['', 'Importo: tutti'], ['100000', 'Importo: da 100 mila €'], ['1000000', 'Importo: da 1 M€'], ['2000000', 'Importo: oltre 2 M€'], ['5000000', 'Importo: da 5 M€']];
// Alma Impianti (ALM2-73): i cinque settori della BU, come pillole sopra la lavagna
const SECTORS = [['depurazione', 'Depurazione', '#0057B8'], ['fotovoltaico', 'Fotovoltaico', '#E0A400'], ['biometano', 'Biometano', '#2E8B57'], ['edilizia', 'Impianti in edilizia', '#7A5AF8'], ['efficientamento', 'Efficientamento', '#FF8A26']];
const sectorOf = k => SECTORS.find(x => x[0] === k) || [k, k, '#5B6770'];
const WARM_RANK = { forte: 3, media: 2, debole: 1, '': 0 };
const FILTER_KEYS = ['q', 'bu', 'kind', 'regions', 'min', 'warm', 'altri', 'scartate', 'col', 'src', 'sector', 'entro60', 'nuove', 'fredde'];
const emptyFilters = () => ({ q: '', bu: '', kind: '', regions: [], min: '', warm: '', altri: false, scartate: false, col: '', src: '', sector: '', entro60: false, nuove: false, fredde: false });
// i filtri salvati prima del 22/11 avevano una regione sola («region») e la provincia d'Abruzzo («prov»)
const upgradeFilters = x => { const f = { ...emptyFilters(), ...x }; if (!Array.isArray(f.regions)) f.regions = []; if (x?.region && !f.regions.length) f.regions = [x.region]; delete f.region; delete f.prov; return f; };
const PER_COL = 12;
// fonti del Radar: chiave del segnale (source) → [nome, cosa porta, classe dell'etichetta]
const SRC = { stampa: ['Radar AI', 'stampa e siti degli enti', 'ai'], opencup: ['OpenCUP', 'opere finanziate', 'cup'], ted: ['TED · preinformazione', 'gare annunciate', 'ted'], triennali: ['Programmi triennali', 'opere in programma', 'pt'], infordat: ['Infordat', 'bandi già usciti', 'inf'],
  manuale: ['A mano', 'segnalate da noi', 'man'], anac: ['Vinte da altri', 'ANAC', 'anac'] };
const srcOf = g => (['manual', 'mano', 'manuale', ''].includes(g.source || '') ? 'manuale' : SRC[g.source] ? g.source : 'manuale');
// ALM2-161 (canvas «Radar più semplice», approvato da Dante il 13/12/2026): il colore è solo della BU, tenue;
// l'arancione resta alle azioni, il rosso alle date vicine o passate, tutto il resto grigio o nero.
const BU_COLOR = { edilizia: '#3E6A9E', restauro: '#8A5A44', impianti: '#6E5A9E', reti_mp_bp: '#3F7F78', reti_ap: '#5A7F3E', facility: '#9E4F6E',
  esco: '#7A6E3A', progettazione: '#56677A', energy: '#2E7D99', altri_servizi: '#7A7A7A' };
export const buColor = k => BU_COLOR[k] || '#7A7A7A';
const buTint = k => { const n = parseInt(buColor(k).slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, .1)`; };
// i tre filtri veloci (al posto del riquadro «Questa settimana»)
const QUICK = [['entro60', 'Gara entro 60 giorni'], ['nuove', 'Nuove di stanotte'], ['fredde', 'Grandi, nessuno ci conosce']];
const AMOUNT_L = { 100000: 'da 100 mila €', 1000000: 'da 1 M€', 2000000: 'oltre 2 M€', 5000000: 'da 5 M€' };
const WARM_CHIPS = [['', 'Tutti'], ['forte', 'Ci conoscono bene'], ['media', 'Forte o media'], ['qualcuno', 'Ci conosce qualcuno'], ['nessuno', 'Nessuno']];
// un filtro sui segnali del Radar (skip = la voce di cui si contano le scelte)
function matchFilters(f, g, skip = '', imp = false) {
  const q = (f.q || '').trim().toLowerCase();
  if (q && !`${g.title} ${g.entity || ''} ${g.subject_name || ''} ${g.place || ''}`.toLowerCase().includes(q)) return false;
  if (imp && g.bu !== 'impianti') return false;
  if (skip !== 'bu' && f.bu && g.bu !== f.bu) return false;
  if (skip !== 'sector' && f.sector && g.sector !== f.sector) return false;
  if (f.kind && g.kind !== f.kind) return false;
  if (skip !== 'region' && f.regions.length && !f.regions.includes(g.region || '')) return false;
  if (skip !== 'col' && f.col && g.column !== f.col) return false;
  if (skip !== 'src' && f.src && srcOf(g) !== f.src) return false;
  if (f.min && !(g.amount >= Number(f.min))) return false;
  if (f.warm === 'forte' && g.warm !== 'forte') return false;
  if (f.warm === 'media' && WARM_RANK[g.warm || ''] < 2) return false;
  if (f.warm === 'qualcuno' && !g.warm) return false;
  if (f.warm === 'nessuno' && g.warm) return false;
  if (!f.altri && g.stage === 'vinta_altri') return false;
  if (!f.scartate && (g.status === 'scartato' || g.status === 'gara_scartata')) return false;
  if (f.entro60) { const w = whenOf(g); const d = w ? daysTo(w) : -1; if (!(d >= 0 && d <= 60)) return false; }
  if (f.nuove && !isNew(g)) return false;
  if (f.fredde && (g.warm || !(g.amount >= 1e6))) return false;
  return true;
}
// i filtri scelti (BU, settore e ricerca a parte), ognuno con cosa togliere
function activeFilters(f) {
  const col = COLS.find(([k]) => k === f.col);
  return [
    ...QUICK.filter(([k]) => f[k]).map(([k, label]) => ({ label, clear: { [k]: false } })),
    ...f.regions.map(x => ({ label: x, clear: { regions: f.regions.filter(y => y !== x) } })),
    f.min ? { label: `Importo ${AMOUNT_L[f.min] || `da ${eur(f.min)}`}`, clear: { min: '' } } : null,
    f.warm ? { label: WARM_CHIPS.find(([k]) => k === f.warm)?.[1] || f.warm, clear: { warm: '' } } : null,
    f.kind ? { label: KIND_SHORT[f.kind] || f.kind, clear: { kind: '' } } : null,
    f.src ? { label: `Fonte: ${SRC[f.src]?.[0] || f.src}`, clear: { src: '' } } : null,
    col ? { label: `Solo «${col[1]}»`, clear: { col: '' } } : null,
    f.altri ? { label: 'Anche vinte da altri', clear: { altri: false } } : null,
    f.scartate ? { label: 'Anche scartate', clear: { scartate: false } } : null,
  ].filter(Boolean);
}
// «Togli i filtri»: restano la BU, il settore e la ricerca
const clearedFilters = f => ({ ...emptyFilters(), q: f.q, bu: f.bu, sector: f.sector });
const SRC_INFO = [
  ['stampa', 'Radar AI', 'Stampa nazionale e locale, siti degli enti: programmi, delibere, determine (anche il secondo giro «Prima del bando»)', 'tutte', 'ogni notte'],
  ['opencup', 'OpenCUP', 'Opere pubbliche finanziate con il CUP, nei tipi di lavoro e nelle zone di ogni BU', 'finanziata', 'ogni mese'],
  ['infordat', 'Infordat', 'Bandi già usciti: vanno all\'ufficio gare', 'gara', 'a ogni export'],
  ['manuale', 'A mano', 'Segnalate da noi con «Segnala» o da altre pagine', 'tutte', '—'],
  ['ted', 'TED · preinformazione', 'Gare grandi annunciate dagli enti nei mesi prima del bando', 'gara in arrivo', 'ogni notte'],
  ['triennali', 'Programmi triennali', 'Le opere che ogni ente farà nei prossimi 3 anni, con importo e anno', 'programmata', 'ogni mese'],
  ['via', 'Valutazioni ambientali', 'Grandi impianti e reti in valutazione al Ministero dell\'Ambiente', 'programmata → approvato', 'ogni settimana'],
  ['gestori', 'Piani dei gestori', 'Piani di sviluppo di Terna, gestori idrici, RFI e ANAS', 'programmata', 'ogni anno'],
  ['bollettini', 'Bollettini regionali', 'Finanziamenti e graduatorie per i comuni', 'finanziata', 'ogni settimana'],
];
// mappa d'Italia a tessere (colonna, riga, sigla)
export const TILES = { 'Valle d\'Aosta': [0, 0, 'VdA'], Piemonte: [1, 0, 'Pie'], Lombardia: [2, 0, 'Lom'], 'Trentino-Alto Adige': [3, 0, 'TAA'], Veneto: [4, 0, 'Ven'], 'Friuli-Venezia Giulia': [5, 0, 'FVG'],
  Liguria: [1, 1, 'Lig'], 'Emilia-Romagna': [3, 1, 'EmR'], Toscana: [2, 2, 'Tos'], Umbria: [3, 2, 'Umb'], Marche: [4, 2, 'Mar'], Lazio: [3, 3, 'Laz'], Abruzzo: [4, 3, 'Abr'],
  Molise: [5, 3, 'Mol'], Campania: [4, 4, 'Cam'], Puglia: [5, 4, 'Pug'], Basilicata: [5, 5, 'Bas'], Calabria: [5, 6, 'Cal'], Sicilia: [4, 7, 'Sic'], Sardegna: [1, 5, 'Sar'] };
const entInitials = s => String(s || '?').split(/\s+/).filter(x => x.length > 2 && !/^(del|della|dei|delle|degli|di|spa|srl)$/i.test(x)).map(x => x[0]).join('').slice(0, 2).toUpperCase() || '?';
const isNew = g => Date.now() - new Date(g.created_at).getTime() < 24 * 36e5;
const scoreDial = v => {
  const n = Math.max(0, Math.min(100, Number(v) || 0));
  return h('span.rk-dial', { class: n >= 70 ? 'hi' : n >= 50 ? 'mid' : '', style: { '--p': String(n) }, title: 'Punteggio di Alma: quanto conviene (0–100)', role: 'img', 'aria-label': `Punteggio ${n} su 100` }, h('span', String(n)));
};
const whenOf = g => g.deadline || g.expected_on || null;
let radarState = null;
let impiantiState = null; // il Radar di Alma Impianti ricorda i suoi filtri a parte

// «Le fonti del Radar»: cosa porta ogni fonte, in che fase, ogni quanto, quante opportunità e quanti progetti
function sourcesDialog(signals) {
  const by = k => signals.filter(g => srcOf(g) === k);
  const body = h('div.rk-src-tab', h('table',
    h('thead', h('tr', h('th', 'Fonte'), h('th', 'Fase'), h('th', 'Ogni'), h('th', 'Portate'), h('th', 'Progetti'))),
    h('tbody', SRC_INFO.map(([k, name, what, phase, every]) => {
      const live = SRC[k] || k === 'manuale';
      const list = live ? by(k) : [];
      return h('tr', { class: live ? '' : 'soon' },
        h('td', h('span.rk-src', { class: SRC[k]?.[2] || 'soon' }, name), h('small', what)),
        h('td', phase), h('td', every),
        live ? [h('td', h('b', String(list.length))), h('td', String(list.filter(g => g.project_id).length))] : h('td', { colSpan: 2 }, pill('in arrivo')));
    }))),
    h('p.cv-hint', 'Le fonti grigie arrivano una alla volta, ognuna dopo aver verificato che i dati ci sono e sono completi. I bandi già usciti restano all\'ufficio gare in «Gare».'));
  cvModal({ title: 'Le fonti del Radar', body, drawer: true });
}

// scopeOpts.scope = 'impianti': il Radar dentro Alma Impianti (ALM2-73): solo la BU Impianti, pillole dei settori, filtri salvati a parte
export async function radarTab(box, data, sub = '', scopeOpts = {}) {
  fill(box, loading());
  const imp = scopeOpts.scope === 'impianti';
  const st = imp ? (impiantiState || (impiantiState = { view: 'kanban', f: null, more: {}, opere: null })) : (radarState || (radarState = { view: 'kanban', f: null, more: {}, opere: null }));
  const again = (s = sub) => radarTab(box, data, s, scopeOpts);
  const asaName = k => data.asa.find(a => a.key === k)?.label || k || 'Senza BU';
  // sotto-vista «Opere finanziate» (OpenCUP per BU, canvas v16 spostata qui con la v17)
  const subTabs = h('div.rk-sub', { role: 'tablist' },
    [['', 'Lavagna', 'radar'], ['opere', 'Opere finanziate · OpenCUP', 'calendar']].map(([k, l, i]) => h('a.rk-subt', { href: `#/crm/radar${k ? `/${k}` : ''}`, role: 'tab', 'aria-selected': String(k === sub), class: k === sub ? 'on' : '' }, ic(i, 13), l)));
  if (sub === 'opere' && !imp) {
    const { opereSection } = await import('./crm-gare-opere.js');
    return opereSection(box, { st, buLabel: asaName, tabs: subTabs, again: () => again('opere') });
  }
  // ALM2-147: dal riquadro «Radar da trattare» e dall'avviso del lunedì si arriva con la BU (e le scadute) già filtrate
  const pre = !imp && /^(bu|scadute)(-|$)/.test(sub || '') ? sub.match(/^(bu|scadute)(?:-(.+))?$/) : null;
  if (pre) { st.f = { ...emptyFilters(), bu: pre[2] || '', scartate: pre[1] === 'scadute' }; st.more = {}; sub = ''; history.replaceState(null, '', '#/crm/radar'); }
  const load = () => get(`/api/crm/radar/board?${imp ? 'scope=impianti&' : ''}${st.f?.altri ? 'altri=1&' : ''}${st.f?.scartate ? 'scartate=1' : ''}`);
  let r = await load();
  if (!st.f) { const def = (r.filtri || []).find(x => x.predefinito); st.f = upgradeFilters(def ? def.filtri : {}); if (st.f.altri || st.f.scartate) r = await load(); }
  const f = st.f;
  const passes = (g, skip = '') => matchFilters(f, g, skip, imp);
  const decideDays = r.decideDays || 7;
  const toDecide = g => g.status === 'nuovo' && !g.to_gare;
  const ageDays = g => Math.floor((Date.now() - new Date(g.created_at).getTime()) / 864e5);
  const isLate = g => toDecide(g) && ageDays(g) >= decideDays;
  const phone = isMobile();
  const refresh = () => { st.more = {}; draw(); };
  // «Vinte da altri» e «Scartate» si caricano dal server: se cambiano si ricarica la pagina
  const apply = (changes = {}) => {
    const reload = ('altri' in changes && Boolean(changes.altri) !== Boolean(f.altri)) || ('scartate' in changes && Boolean(changes.scartate) !== Boolean(f.scartate));
    Object.assign(f, changes); st.more = {};
    if (reload) again(); else draw();
  };

  const search = h('input.input', { type: 'search', placeholder: 'Cerca ente, opera, luogo…', value: f.q, 'aria-label': 'Cerca' });
  search.addEventListener('input', () => { f.q = search.value; draw(); });

  // ── le BU in alto (tavola A): un riquadro per BU con il suo colore; pieno = scelta ──────────────
  const buBox = h(phone ? 'nav.rk-bup' : 'section.rk-bus', { 'aria-label': 'Business unit' });
  const buKeys = () => { const present = new Set(r.signals.map(g => g.bu).filter(Boolean)); return [...(data.asa || []).map(a => a.key).filter(k => present.has(k)), ...[...present].filter(k => !(data.asa || []).some(a => a.key === k))]; };
  const drawBus = () => {
    if (imp) return;
    const base = r.signals.filter(g => passes(g, 'bu'));
    const one = (k, label, list, all) => {
      const on = (f.bu || '') === k;
      const todo = list.filter(toDecide).length;
      const late = Boolean(k) && all.some(isLate); // il «!» solo sulle BU, non su «Tutte»
      const style = k ? { '--bu': buColor(k) } : {};
      const click = () => apply({ bu: k });
      if (phone) return h('button.rk-bu-p', { type: 'button', class: [on ? 'on' : '', k ? '' : 'all'].join(' '), 'aria-pressed': String(on), style, on: { click } }, h('i'), k ? label : 'Tutte', h('em', String(list.length)));
      return h('button.rk-bu-t', { type: 'button', class: [on ? 'on' : '', k ? '' : 'all'].join(' '), 'aria-pressed': String(on), style, on: { click },
        title: late ? `In ${label} ci sono segnalazioni ferme da più di ${decideDays} giorni` : `${label}: ${list.length} opportunità` },
      h('span.rk-bu-l', h('i'), h('span.rk-bu-n', label), late ? h('i.cv-bang', { 'aria-label': 'ferme da troppo' }, '!') : null),
      h('b', String(list.length)),
      h('small', { class: todo ? 'todo' : '' }, todo ? `${todo} da decidere` : 'tutte decise'));
    };
    fill(buBox, one('', 'Tutte le BU', base, r.signals), buKeys().map(k => one(k, asaName(k), base.filter(g => g.bu === k), r.signals.filter(g => g.bu === k))));
    if (phone) buBox.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  };
  // Alma Impianti: al posto delle BU i cinque settori
  const sectorBox = h('div.rk-srcs.im-sectors', { role: 'group', 'aria-label': 'Settori' });
  const drawSectors = () => {
    if (!imp) return;
    const base = r.signals.filter(g => passes(g, 'sector'));
    const none = base.filter(g => !g.sector).length;
    fill(sectorBox,
      h('button.rk-sc', { type: 'button', class: !f.sector ? 'on' : '', 'aria-pressed': String(!f.sector), on: { click: () => apply({ sector: '' }) } }, 'Tutti i settori', h('em', String(base.length))),
      SECTORS.map(([k, l, color]) => { const n = base.filter(g => g.sector === k).length; return h('button.rk-sc', { type: 'button', class: [f.sector === k ? 'on' : '', n ? 'rk-live' : 'rk-zero'].join(' '), 'aria-pressed': String(f.sector === k),
        on: { click: () => apply({ sector: f.sector === k ? '' : k }) } }, h('i', { style: { background: color } }), l, h('em', String(n))); }),
      none ? h('span.rk-sc.soon', { title: 'Opportunità della BU senza un settore riconosciuto' }, 'Senza settore', h('em', String(none))) : null);
  };

  // ── i filtri scelti come pillole con la ×, e il pulsante «Filtri» con quanti sono ─────────────
  const active = () => activeFilters(f);
  const filtriBtn = h('button.rk-filtri', { type: 'button', on: { click: () => filtersDrawer() } });
  const chipsBox = h('span.rk-chips');
  const drawChips = () => {
    const list = active();
    fill(filtriBtn, ic('sliders-horizontal', 16), 'Filtri', list.length ? h('em', String(list.length)) : null);
    filtriBtn.setAttribute('aria-label', list.length ? `Filtri: ${list.length} scelti` : 'Filtri');
    if (phone) { fill(chipsBox, list.length ? list.map(c => c.label).join(' · ') : 'Nessun filtro'); return; }
    fill(chipsBox, list.map(c => h('span.rk-chip', c.label, h('button', { type: 'button', 'aria-label': `Togli «${c.label}»`, on: { click: () => apply(c.clear) } }, ic('x', 12)))),
      list.length ? h('button.rk-clear', { type: 'button', on: { click: () => apply(clearedFilters(f)) } }, 'Togli i filtri') : null);
  };

  // ── «I miei filtri» a tendina: applica, puntina = il Radar si apre così, × = togli ──────────────
  const saveFavs = async list => { const out = await api('PUT', `/api/crm/radar/filtri${imp ? '?scope=impianti' : ''}`, { filtri: list }); r.filtri = out.filtri; drawFavs(); };
  const same = a => FILTER_KEYS.every(k => JSON.stringify(a[k] ?? '') === JSON.stringify(f[k] ?? ''));
  const saveAs = async filtri => {
    const nome = await promptDialog('Salva tra «I miei filtri»', { label: 'Nome del filtro', ok: 'Salva' });
    if (nome && nome.trim()) { await saveFavs([...(r.filtri || []), { nome: nome.trim(), filtri: { ...filtri }, predefinito: false }]); toast('Filtro salvato: lo trovi in «I miei filtri»'); }
  };
  const favMenu = h('div.rk-favmenu', { role: 'menu', hidden: true });
  const favBtn = h('button.rk-favbtn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, ic('star', 15), 'I miei filtri', ic('chevron-down', 12));
  const favWrap = h('div.rk-favdd', favBtn, favMenu);
  const outside = e => { if (!favWrap.contains(e.target)) closeFav(); };
  function closeFav() { favMenu.hidden = true; favBtn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outside); }
  favBtn.addEventListener('click', () => { if (!favMenu.hidden) return closeFav(); drawFavs(); favMenu.hidden = false; favBtn.setAttribute('aria-expanded', 'true'); setTimeout(() => document.addEventListener('click', outside)); });
  function drawFavs() {
    fill(favMenu,
      (r.filtri || []).length ? (r.filtri || []).map((x, i) => h('div.rk-favrow', { class: same(upgradeFilters(x.filtri)) ? 'on' : '' },
        h('button.rk-fav-go', { type: 'button', role: 'menuitem', on: { click: () => { closeFav(); st.f = upgradeFilters(x.filtri); st.more = {}; again(); } } }, x.nome),
        h('button.rk-fav-pin', { type: 'button', class: x.predefinito ? 'on' : '', title: x.predefinito ? 'Il Radar si apre già così: tocca per toglierlo' : 'Apri il Radar con questo filtro', 'aria-label': 'Apri il Radar così',
          on: { click: () => saveFavs(r.filtri.map((y, j) => ({ ...y, predefinito: j === i ? !y.predefinito : false }))) } }, ic('pin', 13)),
        h('button.rk-fav-x', { type: 'button', title: 'Togli', 'aria-label': `Togli ${x.nome}`, on: { click: () => saveFavs(r.filtri.filter((_, j) => j !== i)) } }, ic('x', 13))))
        : h('p.rk-fav-none', 'Nessun filtro salvato. Scegli BU e filtri, poi salvali qui.'),
      h('button.rk-fav-add', { type: 'button', on: { click: () => { closeFav(); saveAs(f); } } }, ic('plus', 13), 'Salva questi filtri'),
      h('p.rk-fav-none', 'Con la puntina il Radar si apre già così.'));
  }

  // ── la finestra «Filtri» (tavola B): si sceglie, il numero si aggiorna, «Mostra» applica ─────────
  function filtersDrawer() {
    const d = JSON.parse(JSON.stringify(f));
    const content = h('div.rk-fd');
    const go = h('button.btn.btn-primary', { type: 'button' });
    const chip = (label, on, click) => h('button.rk-fc', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(Boolean(on)), on: { click: () => { click(); paint(); } } }, label);
    const sec = (title, ...kids) => h('section.rk-fd-s', h('h3', title), ...kids);
    const row = (...kids) => h('div.rk-fd-chips', ...kids);
    const paint = () => {
      const base = skip => r.signals.filter(g => matchFilters(d, g, skip, imp));
      const regs = {};
      for (const g of base('region')) if (g.region) regs[g.region] = (regs[g.region] || 0) + 1;
      const max = Math.max(1, ...Object.values(regs));
      const srcBase = base('src');
      const kinds = [...new Set(r.signals.map(g => g.kind).filter(Boolean))];
      const toggleRegion = name => { d.regions = d.regions.includes(name) ? d.regions.filter(x => x !== name) : [...d.regions, name]; };
      fill(content,
        sec('Veloci', row(QUICK.map(([k, l]) => chip(l, d[k], () => { d[k] = !d[k]; })))),
        sec('Dove', h('div.rk-fd-where',
          h('div.rk-fd-map', Object.entries(TILES).map(([name, [c, rr, s]]) => {
            const n = regs[name] || 0;
            return h('button.rk-fd-tile', { type: 'button', class: [!n ? '' : n / max > 0.66 ? 'h3' : n / max > 0.33 ? 'h2' : 'h1', d.regions.includes(name) ? 'sel' : ''].join(' '), style: { gridColumn: String(c + 1), gridRow: String(rr + 1) },
              title: `${name}: ${n} opportunità`, 'aria-label': `${name}, ${n} opportunità`, on: { click: () => { toggleRegion(name); paint(); } } }, s);
          })),
          row(Object.entries(regs).sort((a, b) => b[1] - a[1]).map(([name, n]) => chip(`${name} · ${n}`, d.regions.includes(name), () => toggleRegion(name))),
            d.regions.filter(x => !regs[x]).map(name => chip(`${name} · 0`, true, () => toggleRegion(name))),
            chip('Tutte le regioni', !d.regions.length, () => { d.regions = []; })))),
        sec('Importo', row(AMOUNTS.map(([k, l]) => chip(k ? AMOUNT_L[k] : 'Tutti', String(d.min || '') === k, () => { d.min = k; })))),
        sec('Chi ci conosce', row(WARM_CHIPS.filter(([k]) => k !== 'media' || d.warm === 'media').map(([k, l]) => chip(l, (d.warm || '') === k, () => { d.warm = k; })))),
        kinds.length ? sec('Tipo', row(kinds.map(k => chip(KIND_SHORT[k] || k, d.kind === k, () => { d.kind = d.kind === k ? '' : k; })))) : null,
        sec('Fonte', row(Object.keys(SRC).filter(k => k !== 'anac' || d.altri).map(k => [k, srcBase.filter(g => srcOf(g) === k).length]).filter(([k, n]) => n || d.src === k)
          .map(([k, n]) => chip(`${SRC[k][0]} · ${n}`, d.src === k, () => { d.src = d.src === k ? '' : k; }))),
        h('button.rk-fd-info', { type: 'button', on: { click: () => sourcesDialog(r.signals) } }, ic('info', 13), 'Le fonti del Radar')),
        sec('Mostra anche', row(chip('Vinte da altri', d.altri, () => { d.altri = !d.altri; }), chip('Scartate', d.scartate, () => { d.scartate = !d.scartate; }))),
        h('section.rk-fd-save', ic('star', 18), h('div', h('b', 'Salva tra «I miei filtri»'), h('small', 'Con la puntina il Radar si apre già così.')),
          h('button.btn', { type: 'button', on: { click: () => saveAs(d) } }, 'Salva')));
      // con «Vinte da altri» o «Scartate» appena accese il numero si sa solo dopo averle caricate
      const unknown = (d.altri && !f.altri) || (d.scartate && !f.scartate);
      const n = base('').length;
      go.textContent = unknown ? 'Mostra le opportunità' : n ? `Mostra ${n} ${n === 1 ? 'opportunità' : 'opportunità'}` : 'Nessuna opportunità';
    };
    paint();
    const m = cvModal({
      drawer: true,
      title: h('div', h('div.cv-lbl.rk-fd-eye', `Radar · ${imp ? 'Alma Impianti' : f.bu ? asaName(f.bu) : 'Tutte le BU'}`), h('h2.rk-fd-h', 'I tuoi ', h('b', 'filtri'))),
      body: content,
      left: [h('button.rk-clear', { type: 'button', on: { click: () => { Object.assign(d, clearedFilters(d)); paint(); } } }, 'Togli tutti')],
      actions: [go],
    });
    m.box.classList.add('rk-fd-dlg');
    go.addEventListener('click', () => { m.close(); apply(d); });
  }

  // ── le carte (tavola A): il colore è solo della BU; fonte, punteggio e «nuova» in grigio/nero ─────
  const warmEl = g => {
    const us = (g.warm_us || []).map(n => String(n).split(' ')[0]);
    const text = g.warm ? (us.length ? `ci conosce ${us.slice(0, 2).join(' e ')}` : g.warm === 'forte' ? 'rapporto forte' : g.warm === 'media' ? 'rapporto medio' : 'ci conosce qualcuno') : 'nessuno ci conosce';
    return h('span.rk-warm2', { class: g.warm ? '' : 'none', title: g.warm_why ? `Strada calda: ${g.warm_why} · rapporto ${g.warm}` : g.warm ? `Rapporto ${g.warm} con l’ente` : 'Nessuno di noi conosce l’ente' }, text);
  };
  const due = g => {
    // date passate o vicine in rosso (Dante 22/11), le altre in grigio
    if (g.deadline) { const dd = daysTo(g.deadline); return h('span.rk-due2', { class: dd <= 40 ? 'soon' : '' }, dd < 0 ? `scaduta il ${day(g.deadline)}` : dd === 0 ? 'scade oggi' : dd <= 40 ? `gara entro ${dd} giorni` : `scade ${day(g.deadline)}`); }
    if (g.expected_on) { const dd = daysTo(g.expected_on); return h('span.rk-due2', { class: dd <= 60 ? 'soon' : '' }, dd < 0 ? `bando atteso il ${day(g.expected_on)}: da verificare` : dd <= 60 ? `gara entro ${dd} giorni` : `bando atteso ${day(g.expected_on)}`); }
    return g.stage === 'determina' ? h('span.rk-due2', 'determina a contrarre') : null;
  };
  const srcTag = g => { const k = srcOf(g); return h('span.rk-src2', SRC[k]?.[0] || 'A mano'); };
  const buChip = g => (imp && g.sector ? h('span.rk-buc', { style: { '--bu': sectorOf(g.sector)[2] } }, h('i'), sectorOf(g.sector)[1])
    : g.bu ? h('span.rk-buc', { style: { '--bu': buColor(g.bu), '--bu-t': buTint(g.bu) } }, h('i'), g.bu_label || asaName(g.bu)) : h('span.rk-buc.none', 'Senza BU'));
  const statusEl = g => {
    const off = g.status === 'scartato' || g.status === 'gara_scartata';
    return g.project_id ? h('a.rk-run', { href: `#/crm/progetto/${g.project_id}`, title: 'Apri il progetto' }, `● in corso${g.project_owner ? ` · ${g.project_owner.split(' ')[0]}` : ''}`)
      : g.status === 'boss' ? h('span.rk-run', `● su BOSS${g.decided_by_name ? ` · ${g.decided_by_name.split(' ')[0]}` : ''}`)
      : off ? h('span.rk-run.off', 'scartata') : null;
  };
  const cardEl = (g, list) => {
    const off = g.status === 'scartato' || g.status === 'gara_scartata';
    const ent = g.subject_name || g.entity || '—';
    return h('article.rk-card.v161', { tabIndex: 0, draggable: 'true', 'data-id': String(g.id), class: off ? 'off' : '',
      on: { dragstart: e => { e.dataTransfer.setData('text/plain', String(g.id)); e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('drag'); }, dragend: e => e.currentTarget.classList.remove('drag'),
        click: e => { if (!e.target.closest('button, a')) openSignal(g.id, again, data, list); }, keydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) openSignal(g.id, again, data, list); } } },
    h('div.rk-card-src', srcTag(g), isNew(g) && !off ? h('span.rk-new', { title: 'Arrivata nelle ultime 24 ore' }, 'nuova') : null),
    h('div.rk-card-top', h('span.rk-ent-ic', { style: { background: g.bu ? buColor(g.bu) : '#8A8A8A' }, 'aria-hidden': 'true' }, entInitials(ent)),
      h('div.rk-card-tt', h('h4', g.title), h('div.rk-ent', ent)), scoreDial(g.score)),
    h('div.rk-meta', { 'data-sid': g.subject_id || '' }, h('b.rk-val', g.amount ? eur(g.amount) : '—'), buChip(g), g.region ? h('span.rk-reg', g.region) : null, h('span.cv-grow'), due(g)),
    h('div.rk-card-ft', warmEl(g), h('span.cv-grow'), statusEl(g) || h('a.rk-go', { href: `#/crm/lancio/s/${g.id}` }, 'Porta avanti →')));
  };
  const steps = (i, cls = '') => h('span.rk-steps', { class: cls, 'aria-hidden': 'true' }, [0, 1, 2, 3].map(j => h('i', { class: j <= i ? 'on' : '' })));

  // ── telefono (tavola D): fasi come quattro pulsanti, poi le carte con «Scarta» e «Porta avanti» ──
  const phoneCard = (g, list) => {
    const i = COLS.findIndex(([k]) => k === g.column);
    const late = isLate(g);
    const when = late ? h('span.rk-due2.soon', `arrivata ${ageDays(g)} giorni fa`) : due(g);
    const st2 = statusEl(g);
    return h('article.rk-pcard', { tabIndex: 0, on: { click: e => { if (!e.target.closest('button, a')) openSignal(g.id, again, data, list); } } },
      h('div.rk-pc-top', steps(i, 'sm'), h('span', COLS[i]?.[1] || ''), h('span.cv-grow'), when),
      h('div.rk-pc-t', g.title),
      h('div.rk-pc-e', g.subject_name || g.entity || '—', g.amount ? [' · ', h('b', eur(g.amount))] : null),
      st2 ? h('div.rk-pc-st', st2)
        : g.status === 'nuovo' ? h('div.rk-pc-act',
          h('button.btn', { type: 'button', on: { click: () => discardDialog(g, r.discardReasons || [], again) } }, 'Scarta'),
          h('a.btn.rk-pc-go', { href: `#/crm/lancio/s/${g.id}` }, 'Porta avanti')) : h('div.rk-pc-act', h('a.btn.rk-pc-go', { href: `#/crm/lancio/s/${g.id}` }, 'Porta avanti')));
  };
  const phases = h('div.rk-phases');
  const drawPhases = () => {
    const base = r.signals.filter(g => passes(g, 'col'));
    fill(phases, COLS.map(([k, label], i) => h('button.rk-ph', { type: 'button', class: f.col === k ? 'on' : '', 'aria-pressed': String(f.col === k), on: { click: () => apply({ col: f.col === k ? '' : k }) } },
      steps(i, 'sm'), h('b', String(base.filter(g => g.column === k).length)), h('span', label === 'Progetto approvato' ? 'Approvato' : label))));
  };

  const body = h('div');
  const viewChips = h('span.rk-seg', { role: 'group', 'aria-label': 'Vista' });
  const drawView = () => fill(viewChips, [['kanban', 'Lavagna'], ['elenco', 'Elenco']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(st.view === k), class: st.view === k ? 'on' : '', on: { click: () => { st.view = k; drawView(); draw(); } } }, l)));
  drawView();

  function draw() {
    const shown = r.signals.filter(g => passes(g));
    drawBus(); drawSectors(); drawChips();
    if (phone) {
      drawPhases();
      const list = [...shown].sort((a, b) => (toDecide(b) - toDecide(a)) || (toDecide(a) ? String(a.created_at).localeCompare(String(b.created_at)) : (b.score || 0) - (a.score || 0)));
      const todo = shown.filter(toDecide).length;
      const limit = st.more.ph ? list.length : 30;
      fill(body,
        h('p.rk-ph-note', h('b', `${todo} da decidere`), `${f.bu ? ` in ${asaName(f.bu)}` : ''}${todo ? ' · prima la più vecchia' : ''}`),
        list.length ? list.slice(0, limit).map(g => phoneCard(g, list)) : h('section.cv-card', emptyState('radar', r.signals.length ? 'Nessuna opportunità con questi filtri.' : 'Il radar non ha ancora trovato opportunità.')),
        list.length > limit ? h('button.rk-more', { type: 'button', on: { click: () => { st.more.ph = true; draw(); } } }, `Mostra le altre ${list.length - limit}`) : null);
      return;
    }
    if (!shown.length) { fill(body, h('section.cv-card', emptyState('radar', r.signals.length ? 'Nessuna opportunità con questi filtri.' : 'Il radar non ha ancora trovato opportunità.'))); return; }
    if (st.view === 'elenco') { fill(body, h('section.cv-card', shown.map(g => signalRow(g, { highlight: r.highlight, reasons: r.discardReasons, onChange: again, data, list: shown })))); return; }
    const cols = f.col ? COLS.filter(([k]) => k === f.col) : COLS;
    fill(body, h('div.rk-board.v161', { style: { '--rk-cols': cols.length } }, cols.map(([k, label]) => {
      const i = COLS.findIndex(([x]) => x === k);
      const list = shown.filter(g => g.column === k);
      const sum = list.reduce((s, g) => s + (g.amount || 0), 0);
      const limit = st.more[k] ? list.length : PER_COL;
      const drop = async e => {
        e.preventDefault(); e.currentTarget.classList.remove('over');
        const g = r.signals.find(x => String(x.id) === e.dataTransfer.getData('text/plain'));
        if (!g || g.column === k) return;
        const out = await api('POST', `/api/crm/radar/signals/${g.id}/fase`, { column: k });
        Object.assign(g, { stage: out.stage, column: out.column }); draw(); toast(`Spostata in «${label}»`);
      };
      return h('section.rk-col', { class: k, on: { dragover: e => { e.preventDefault(); e.currentTarget.classList.add('over'); }, dragleave: e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('over'); }, drop } },
        h('header.rk-col-h2',
          h('div.rk-col-r', h('b', label), h('span.rk-col-big', String(list.length)), h('small', sum ? eur(sum) : '—')),
          h('div.rk-col-r', steps(i), h('small', `passo ${i + 1} di 4 verso la gara`))),
        list.length ? list.slice(0, limit).map(g => cardEl(g, shown)) : h('p.rk-col-empty', 'Niente in questa fase.'),
        list.length > limit ? h('button.rk-more', { type: 'button', on: { click: () => { st.more[k] = true; draw(); } } }, `Mostra le altre ${list.length - limit}`) : null);
    })));
    // punti di contatto: bollino verde sulle carte delle aziende che conosciamo
    touchBadges([...body.querySelectorAll('.rk-meta[data-sid]')].filter(el => el.dataset.sid).map(el => [Number(el.dataset.sid), el]));
  }

  const newest = r.signals.reduce((m, g) => (g.created_at > m ? g.created_at : m), '');
  const upd = newest ? (() => {
    const t = new Date(newest);
    const hh = t.toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
    const dd = t.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    return dd === today() ? `oggi alle ${hh}` : `il ${t.toLocaleDateString('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' })} alle ${hh}`;
  })() : '';
  const segnala = h('button.btn.btn-primary.rk-segnala', { type: 'button', on: { click: () => newSignalDialog(data, again, { bu: f.bu || (imp ? 'impianti' : '') }) } }, ic('plus', 18), 'Segnala un\'opportunità');
  if (phone) {
    fill(box,
      h('div.rk-p',
        h('header.rk-p-top', h('h1', 'Radar')), // l'«Indietro» è già nella barra in alto del telefono
        segnala, imp ? sectorBox : buBox,
        h('div.rk-p-f', filtriBtn, chipsBox),
        phases, body));
    draw();
    return;
  }
  fill(box,
    imp ? null : subTabs,
    h('div.rk-top.rk-hero-top',
      h('div.cv-grow',
        h('div.rk-eye', `${imp ? 'Alma Impianti' : 'Alma CRM'} · Radar`, h('span', `${upd ? ` · ultima novità ${upd}` : ''} · ${Object.keys(SRC).length - 1} fonti attive`)),
        imp ? h('h1.rk-h1b', 'Le occasioni ', h('b', 'prima della gara')) : h('h1.rk-h1b', 'Le gare ', h('b', 'prima che escano')),
        h('p.rk-lede2', imp ? 'Ogni settore ha le sue ricerche: incentivi e graduatorie, autorizzazioni, piani d’investimento, gare vinte da altri. Tutta Italia, ogni taglia.'
          : 'Scegli la tua BU: vedi le opere programmate, finanziate e approvate. Più sono a destra, più la gara è vicina.')),
      h('div.rk-top-act',
        h('a.rk-lnk', { href: '#/crm/sottosoglia' }, 'Sotto soglia'),
        data.gare ? h('a.rk-lnk', { href: '#/crm/gare' }, 'Gare') : null,
        segnala)),
    imp ? sectorBox : buBox,
    h('div.rk-tools',
      h('label.rk-search', ic('search', 15), search),
      filtriBtn, chipsBox, h('span.cv-grow'), favWrap, viewChips),
    body);
  draw();
}
