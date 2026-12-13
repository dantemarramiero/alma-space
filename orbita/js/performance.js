// Alma Strategy: performance management. Quattro pagine:
// - La mia scheda (ALM2-169): una pagina sola, si scrive dove si legge, le modifiche vanno al responsabile;
// - I miei obiettivi: KPI di livello 1 con peso; con la fonte «Hoshin Kanri» il raggiungimento viene dai progetti;
// - Dashboard team (amministratori): raggiungimento per team e per persona, chi ha quale ruolo e responsabile;
// - Mansionario (amministratori): la persona propone, l'amministratore conferma o modifica, la scheda mostra la versione confermata.
import { h, fill, toast, confirmDialog, modal, loading, avatar } from './ui.js';
import { get, post, patch, put, del } from './api.js';
import { store, userById } from './store.js';
import { icon } from './icons.js';
import { VERSI, parseTarget, targetOf, computedAchievement, pillarSummary, measuresOf, objectiveDetail, missingTargetText, MAX_MEASURES } from './pm-calc.js';
import { pickMenu, skillPicker } from './pm-pick.js';
import { openFeedback } from './feedback.js';

// ALM2-120 · anno scelto: resta lo stesso passando tra Obiettivi, Scheda e Dashboard team (vuoto = anno in corso)
const YEAR_KEY = 'alma.pmYear';
const pmYear = { get: () => { try { return Number(sessionStorage.getItem(YEAR_KEY)) || null; } catch { return null; } },
  set: y => { try { if (y) sessionStorage.setItem(YEAR_KEY, String(y)); else sessionStorage.removeItem(YEAR_KEY); } catch { /* niente */ } } };
const yq = (sep = '&') => (pmYear.get() ? `${sep}year=${pmYear.get()}` : '');
let shownYear = null;
const head = (title, right) => h('div.page-head.hk-head', h('div', h('div.hk-eyebrow', `Alma Strategy · Performance management${shownYear ? ` ${shownYear}` : ''}`), h('h1', title)), right || null);
// selettore dell'anno: anni con obiettivi, anno in corso e prossimo
function yearPicker(d, onChange) {
  const label = y => (y === d.current ? `${y} · in corso` : y > d.current ? `${y} · prossimo` : `${y} · chiuso`);
  return h('label.pm-pick', h('span', 'Anno'), h('select.hk-in.pm-picker.pm-year', { 'aria-label': 'Anno', on: { change: e => { const y = Number(e.target.value); pmYear.set(y === d.current ? null : y); onChange(); } } },
    (d.years || [d.year]).map(y => h('option', { value: y, selected: y === d.year }, label(y)))));
}
const flash = () => {
  const el = document.getElementById('hk-saved');
  if (!el) return;
  el.textContent = `Salvato alle ${new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  el.classList.add('on');
  setTimeout(() => el.classList.remove('on'), 1200);
};
const ROLE_ST = { missing: ['Ruolo da compilare', 'muted'], review: ['Proposta in revisione', 'warn'], confirmed: ['Ruolo confermato', 'ok'] };
const ORG_KEYS = ['title', 'area', 'reports_to']; // ALM2-141: dall'organigramma e dal mansionario, non dalla scheda
const itDate = iso => (iso ? new Date(iso).toLocaleDateString('it-IT') : '');
const notAdmin = c => fill(c, head('Riservato'), h('div.card.empty', 'Questa pagina è riservata agli amministratori.'));

// selettore della persona (amministratori: tutti; responsabili: chi riportano a loro)
// scegliere di chi vedere la scheda: tutti per amministratori e HR, chi è sotto per i responsabili
function personPicker(currentId, path) {
  const wrap = h('span');
  const show = list => {
    if (!list.length) return;
    const me = list.some(u => u.id === store.me.id) ? [] : [{ id: store.me.id, name: `${store.me.name} (io)` }];
    const sel = h('select.hk-in.pm-picker', { 'aria-label': 'Persona', on: { change: e => { location.hash = `${path}/${e.target.value}`; } } },
      [...me, ...list].map(u => h('option', { value: u.id, selected: u.id === currentId }, u.name)));
    fill(wrap, h('label.pm-pick', h('span', 'Scheda di'), sel));
  };
  if (store.me.is_admin) show(store.users.filter(u => u.active !== false));
  else get('/api/pm/team', { quiet: true }).then(d => show(d?.people || [])).catch(() => {});
  return wrap;
}

export async function performanceView(container, page, arg) {
  fill(container, loading());
  if (page === 'scheda') return schedaPage(container, Number(arg) || store.me.id);
  if (page === 'obiettivi') return obiettiviPage(container, Number(arg) || store.me.id);
  if (page === 'team') return teamPage(container); // amministratori: tutti; responsabili: i loro collaboratori
  if (page === 'mansionario') return store.me.is_admin ? mansionarioPage(container, Number(arg) || null) : notAdmin(container);
}

// ═══ La mia scheda (ALM2-169, canvas Lxd5CpvQWiGQLkd1mmYLPH approvato da Dante il 13/12/2026) ═══════════════════
// Una pagina sola: chi sono (dall'organigramma), di cosa sono responsabile, le 5 responsabilità, con chi lavoro e le
// competenze del ruolo; a destra «Da approvare», i miei obiettivi in breve e i 4 passi della valutazione (Alma HR).
// Si scrive dove si legge (P1): ciò che cambia resta arancione «da inviare» e una barra in basso lo manda al responsabile
// (P2). Il responsabile decide sulla stessa pagina, campo per campo (P3).
async function schedaPage(container, userId) {
  const d = await get(`/api/pm/person?user=${userId}${yq()}`);
  shownYear = d.year;
  const { user, role, review, rights } = d;
  const mine = rights.self;
  const reload = () => schedaPage(container, userId);
  const org = d.org || { in_org: false };
  const managerName = d.profile?.manager_name || org.manager?.name || '';
  const toApprover = managerName ? `a ${managerName}` : 'all’amministratore';

  // ── bozza: la persona prepara le modifiche (restano su questo computer) e le invia al responsabile ──
  const DRAFT_KEY = `alma.pmDraft.${userId}`;
  let draft = {};
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY)) || {}; } catch { draft = {}; }
  for (const k of ORG_KEYS) delete draft[k]; // ALM2-141: ruolo, area e «a chi rispondo» non si scrivono più
  const keepDraft = () => { try { if (Object.keys(draft).length) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); else localStorage.removeItem(DRAFT_KEY); } catch { /* niente */ } };
  const req = d.request;
  const pending = req?.status === 'pending' ? req : null;
  const canEdit = mine && role && !pending && (!d.closed || rights.admin);
  const keyOf = c => (c.field === 'resp' ? `resp:${c.index}` : c.field);
  const pendingBy = new Map((pending?.changes || []).map(c => [keyOf(c), c]));
  const cur = key => (key.startsWith('resp:') ? (role.responsibilities || [])[Number(key.slice(5))] || '' : key === 'role_id' ? role.id : role[key] ?? '');
  const valOf = key => (key in draft ? draft[key] : cur(key));
  const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
  const putDraft = (key, val) => { if (same(val, cur(key))) delete draft[key]; else draft[key] = val; keepDraft(); };
  const setDraft = (key, val) => { putDraft(key, val); render(); };
  // dai campi di testo: niente ridisegno (il clic sul campo dopo non si perde), solo il segno arancione, lo stato e la barra
  const setDraftHere = (key, val, el) => {
    putDraft(key, val);
    const wrap = el.closest('.ps-ed');
    if (wrap) {
      wrap.classList.toggle('chg', key in draft);
      wrap.querySelectorAll(':scope > .ps-tag, :scope > .ps-was').forEach(x => x.remove());
      if (key in draft) wrap.append(h('span.ps-tag', 'da inviare'), asText(cur(key)) ? h('div.ps-was', asText(cur(key))) : '');
    }
    fill(statusSlot, status()); drawDock();
  };
  const statusSlot = h('span.ps-stslot');
  const asText = v => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));

  // ── il responsabile (o un amministratore senza responsabile sulla propria scheda) decide qui ──
  const deciding = Boolean(pending && (rights.manager || rights.admin) && (!mine || (rights.admin && !d.profile?.manager_name)));
  const dec = new Map((pending?.changes || []).map(c => [keyOf(c), ORG_KEYS.includes(c.field)
    ? { decision: 'no', reason: 'Viene dall’organigramma: non si scrive più nella scheda', fixed: true } : { decision: null, reason: '' }]));
  const showVal = (c, side) => { const v = c[`${side}_label`] ?? c[side]; return asText(v) || '—'; };

  // un campo della scheda: testo da leggere, campo da scrivere, oppure modifica da decidere
  function field(key, { read, edit }) {
    const c = pendingBy.get(key);
    if (deciding && c) {
      const x = dec.get(key);
      return h('div.ps-ed.chg', { class: x.decision === 'ok' ? 'ps-acc' : x.decision === 'no' ? 'ps-rej' : '' },
        h('div.ps-was', showVal(c, 'before')), h('div', showVal(c, 'after')),
        x.fixed ? h('span.muted.small', 'Non più modificabile: viene dall’organigramma') : h('div.ps-dec',
          h('button.btn.btn-sm', { type: 'button', class: x.decision === 'ok' ? 'ps-yes' : '', 'aria-pressed': String(x.decision === 'ok'), on: { click: () => { x.decision = 'ok'; render(); } } }, 'Accetta'),
          h('button.btn.btn-sm', { type: 'button', class: x.decision === 'no' ? 'ps-no' : '', 'aria-pressed': String(x.decision === 'no'), on: { click: () => { x.decision = 'no'; render(); } } }, 'Rifiuta'),
          x.decision === 'no' ? h('input.hk-in.ps-reason', { value: x.reason, placeholder: 'Perché? (lo legge la persona)', 'aria-label': 'Motivo del rifiuto', on: { input: e => { x.reason = e.target.value; } } }) : null));
    }
    if (canEdit) {
      const changed = key in draft;
      return h('div.ps-ed', { class: changed ? 'chg' : '' }, edit(), changed ? h('span.ps-tag', 'da inviare') : null,
        changed && asText(cur(key)) ? h('div.ps-was', asText(cur(key))) : null);
    }
    return h('div.ps-ed.ro', read(), c ? h('span.ps-tag.wait', 'in approvazione') : null);
  }
  // testo che si scrive dove si legge: un campo senza bordo che cresce con il testo
  const grow = el => { requestAnimationFrame(() => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }); return el; };
  const textEd = (key, { placeholder = '', label }) => {
    const ta = h('textarea.ps-in', { rows: 1, placeholder, 'aria-label': label, on: {
      input: e => grow(e.target),
      keydown: e => { if (e.key === 'Escape') { e.target.value = asText(valOf(key)); e.target.blur(); } },
      change: e => setDraftHere(key, e.target.value.trim(), e.target) } }, asText(valOf(key)));
    return grow(ta);
  };

  // ── ruolo e organigramma ──
  const options = d.role_options || [];
  const labelOf = id => options.find(o => o.id === id)?.label || (role && id === role.id ? role.label || role.title : '');
  const roleShown = () => ('role_id' in draft ? labelOf(draft.role_id) : role?.label || role?.title || '');
  function report(kind) {
    const who = mine ? 'nella mia scheda' : `nella scheda di ${user.name}`;
    const body = kind === 'role' ? `Nel mansionario manca il mio ruolo (${user.name}).\nIl mio ruolo è: `
      : kind === 'noorg' ? `${user.name} non risulta su nessun incarico dell'organigramma di BOSS.\nL'incarico giusto è: `
      : `Organigramma sbagliato ${who}.\nIn Alma risulta: Ruolo «${roleShown() || '—'}» · Area «${org.area || '—'}» · A chi rispondo «${org.manager?.name || '—'}».\nQuello giusto è: `;
    openFeedback({ kind: 'procedura', body });
  }
  function roleFact() {
    if (d.role_locked || !role) return h('div', h('span', 'Ruolo'), h('b', role?.label || role?.title || '—'));
    return h('div', h('span', 'Ruolo'), field('role_id', {
      read: () => h('b', roleShown() || 'Da scegliere'),
      edit: () => {
        const curId = valOf('role_id');
        const opt = o => h('option', { value: o.id, selected: o.id === curId }, o.label);
        const mineArea = options.filter(o => o.my_area), rest = options.filter(o => !o.my_area);
        return h('select.hk-in.ps-sel', { 'aria-label': 'Ruolo dal mansionario', on: { change: e => {
          if (e.target.value === 'missing') { e.target.value = options.some(o => o.id === curId) ? String(curId) : ''; report('role'); return; }
          if (e.target.value) setDraft('role_id', Number(e.target.value));
        } } },
        h('option', { value: '', selected: !options.some(o => o.id === curId) }, 'Scegli dal mansionario'),
        mineArea.length ? h('optgroup', { label: org.area ? `Della tua area · ${org.area}` : 'Della tua area' }, mineArea.map(opt)) : null,
        rest.length ? h('optgroup', { label: mineArea.length ? 'Altri ruoli' : 'Ruoli del mansionario' }, rest.map(opt)) : null,
        h('option', { value: 'missing' }, 'Il mio ruolo non c’è: segnalalo'));
      } }));
  }
  function status() {
    const n = Object.keys(draft).length;
    if (deciding) return h('span.ps-st.wait', `${pending.changes.length === 1 ? '1 modifica' : `${pending.changes.length} modifiche`} da decidere`);
    if (pending) return h('span.ps-st.wait', `In attesa di ${pending.approver_name || 'un amministratore'} · inviate il ${itDate(pending.created_at)}`);
    if (n) return h('span.ps-st.wait', n === 1 ? '1 modifica da inviare' : `${n} modifiche da inviare`);
    if (!role || role.status === 'missing') return h('span.ps-st.wait', 'Da compilare');
    if (role.status === 'review') return h('span.ps-st.wait', 'Proposta in revisione');
    return h('span.ps-st.ok', role.confirmed_at ? `In vigore · confermata il ${itDate(role.confirmed_at)}` : 'In vigore');
  }
  function hero() {
    return h('section.hk-card.ps-hero',
      avatar(userById(user.id) || user, 56),
      h('div.ps-hero-b',
        h('div.ps-hero-top', h('div', h('div.ps-name', user.name), h('div.muted', [roleShown(), org.area].filter(Boolean).join(' · ') || (org.in_org ? 'Nessun ruolo assegnato' : 'Fuori dall’organigramma'))),
          h('div.row', fill(statusSlot, status()), pending && mine ? h('button.btn.btn-sm', { type: 'button', on: { click: async () => { await post(`/api/pm/requests/${pending.id}/withdraw`); reload(); } } }, 'Ritira la richiesta') : null)),
        role ? h('div.ps-facts',
          roleFact(),
          org.in_org ? [
            h('div', h('span', 'Area'), h('b', org.area || '—')),
            h('div', h('span', 'A chi rispondo'), h('b', org.manager?.name || 'Nessuno: è in cima'), org.vacante ? h('small.muted', `«${org.vacante}» è vacante`) : null),
          ] : h('div.ps-noorg', h('span', 'Area e responsabile'), h('b', mine ? 'Non sei ancora su un incarico dell’organigramma' : 'Non è ancora su un incarico dell’organigramma')),
          h('div', h('span', 'Persone che coordino'), field('coordinates', {
            read: () => h('b', valOf('coordinates') ? String(valOf('coordinates')) : 'Nessuna'),
            edit: () => h('input.hk-in.ps-num', { type: 'number', min: 0, max: 999, value: valOf('coordinates') || 0, 'aria-label': 'Persone che coordino', on: { change: e => setDraftHere('coordinates', Number(e.target.value || 0), e.target) } }) }))) : null,
        h('div.ps-orgline', h('span.ps-lock', icon('lock', { size: 14 }), org.in_org ? `${d.role_locked ? 'Ruolo, area e responsabile vengono' : 'Area e responsabile vengono'} dall’organigramma di BOSS` : 'Area e responsabile arrivano quando HR mette la persona su un incarico in BOSS'),
          h('button.cv-lnk.pm-report', { type: 'button', on: { click: () => report(org.in_org ? 'wrong' : 'noorg') } }, org.in_org ? 'Segnala che è sbagliato' : 'Segnalalo'))));
  }

  // ── colonna di sinistra: la scheda del ruolo ──
  let pickOpen = false; // il catalogo delle competenze resta aperto tra un ridisegno e l'altro
  function left() {
    if (!role) return h('section.hk-card', h('h2.pm-h', 'Nessun ruolo assegnato'), h('p.muted', 'Il ruolo lo assegna l’amministratore dal mansionario.'));
    const hard = valOf('hard_skills') || [];
    const objs = d.objectives || [];
    const trained = hard.filter(s => objs.some(o => (o.hard_skills || []).includes(s))).length;
    const skillBox = h('div');
    const drawSkills = () => fill(skillBox,
      field('hard_skills', {
        read: () => h('div.ps-chips', hard.length ? hard.map(x => h('span.pm-chip', x)) : h('span.muted', 'Nessuna competenza scelta')),
        edit: () => (pickOpen
          ? [skillPicker({ selected: hard, kind: 'hard', canAdd: d.can_manage_skills, onChange: list => { putDraft('hard_skills', list); fill(statusSlot, status()); drawDock(); } }),
            h('button.ps-add', { type: 'button', on: { click: () => { pickOpen = false; render(); } } }, 'Chiudi il catalogo')]
          : h('div.ps-chips', hard.map(x => h('span.pm-chip', x)), h('button.ps-add', { type: 'button', on: { click: () => { pickOpen = true; drawSkills(); } } }, '+ dal catalogo'))) }),
      objs.length && hard.length ? h('div.muted.small.ps-note', `${trained} su ${hard.length} allenate dagli obiettivi di quest’anno`) : null);
    drawSkills();
    const ints = valOf('interfaces') || [];
    return h('div.ps-left',
      h('section.hk-card', h('h2.pm-h', 'Di cosa sono responsabile'),
        field('description', { read: () => h('p.ps-p', valOf('description') || 'Ancora da scrivere.'), edit: () => textEd('description', { placeholder: 'In due o tre righe: di cosa rispondi', label: 'Di cosa sono responsabile' }) })),
      h('section.hk-card', h('h2.pm-h', 'Le mie 5 responsabilità principali'),
        [0, 1, 2, 3, 4].map(i => {
          const key = `resp:${i}`;
          if (!canEdit && !valOf(key) && !pendingBy.has(key)) return null;
          return h('div.ps-resp', h('span.hk-num', String(i + 1)),
            field(key, { read: () => h('span', valOf(key)), edit: () => textEd(key, { placeholder: `Responsabilità ${i + 1}`, label: `Responsabilità ${i + 1}` }) }));
        })),
      h('div.ps-two',
        h('section.hk-card', h('h2.pm-h', 'Con chi lavoro'),
          field('interfaces', {
            read: () => h('div.ps-chips', ints.length ? ints.map(x => h('span.pm-chip', x)) : h('span.muted', 'Ancora da scrivere.')),
            edit: () => h('div.ps-chips', ints.map((x, i) => h('span.pm-chip.pk-chip', x,
              h('button.pk-x', { type: 'button', 'aria-label': `Togli ${x}`, on: { click: () => setDraft('interfaces', ints.filter((_, j) => j !== i)) } }, icon('x', { size: 12 })))),
              h('input.ps-chipin', { placeholder: '+ aggiungi', 'aria-label': 'Aggiungi una persona o un ufficio', list: 'ps-people', on: {
                keydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
                change: e => { const v = e.target.value.trim(); if (v && !ints.includes(v)) setDraft('interfaces', [...ints, v]); } } })) })),
        h('section.hk-card', h('h2.pm-h', 'Competenze del ruolo'), skillBox)));
  }

  // ── colonna di destra: da approvare, obiettivi in breve, i passi della valutazione ──
  const inbox = h('div');
  if (mine) get('/api/pm/requests', { quiet: true }).then(list => {
    if (!list?.length) return;
    fill(inbox, h('section.hk-card.ps-inbox', h('div.row.spread', h('h2.pm-h', 'Da approvare'), h('span.ps-tag', String(list.length))),
      list.map(r => h('a.pm-inbox-line', { href: `#/strategy/scheda/${r.user_id}` }, avatar(userById(r.user_id) || { name: r.name }, 28),
        h('span', h('strong', r.name), h('small', `${r.changes.length === 1 ? '1 modifica' : `${r.changes.length} modifiche`} alla scheda · ${itDate(r.created_at)}`)), icon('chevron-left', { size: 16 })))));
  }).catch(() => {});
  const objBox = h('section.hk-card.ps-obj');
  const stepsBox = h('section.hk-card.ps-steps');
  get(`/api/strategy?year=${d.year}`, { quiet: true }).catch(() => null).then(hk => {
    const objs = [...(d.objectives || [])].sort((a, b) => b.weight - a.weight);
    const today = hk?.today || new Date().toISOString().slice(0, 10);
    const t = Date.parse(`${today}T00:00:00Z`), y0 = Date.UTC(d.year, 0, 1), y1 = Date.UTC(d.year + 1, 0, 1);
    const elapsed = Math.round(Math.max(0, Math.min(1, (t - y0) / (y1 - y0))) * 100); // il punto dell'anno, per la tacca
    const score = weighted(objs, hk);
    fill(objBox,
      h('div.row.spread', h('h2.pm-h', `${mine ? 'I miei' : 'I suoi'} obiettivi ${d.year}`), h('a.small', { href: `#/strategy/obiettivi/${userId}` }, 'Apri ›')),
      objs.length ? [
        h('div.ps-score', h('strong', score === null ? '—' : `${score}%`), h('span.muted.small', 'raggiunto, pesato', h('br'), `${objs.length === 1 ? '1 obiettivo' : `${objs.length} obiettivi`}`)),
        objs.slice(0, 5).map(o => {
          const a = achOf(o, hk);
          const w = a === null || a === undefined ? 0 : Math.min(100, a);
          return h('div.ps-orow', h('div.row.spread', h('span', o.objective || o.kpi || 'Obiettivo senza nome'), h('span.muted.small', `${o.weight}% del peso`)),
            h('div.ps-bar', h('i', { class: a === null || a === undefined ? '' : w >= elapsed ? 'ok' : 'ko', style: { width: `${w}%` } }), h('u', { style: { left: `${elapsed}%` } })));
        }),
        objs.length > 5 ? h('span.muted.small', `e altri ${objs.length - 5}`) : null,
        h('div.muted.small.ps-note', 'La tacca è il punto dell’anno a oggi.'),
      ] : h('p.muted', mine ? 'Nessun obiettivo per quest’anno.' : 'Nessun obiettivo per quest’anno.'));
  });
  Promise.all([get(`/api/hr/ciclo?year=${d.year}`, { quiet: true }).catch(() => null), get(`/api/hr/semestre/${userId}?year=${d.year}`, { quiet: true }).catch(() => null)]).then(([cy, mid]) => {
    const f = cy?.fasi || {};
    const when = k => (f[k]?.chiude ? `entro il ${itDate(f[k].chiude).slice(0, 5)}` : '');
    const objs = d.objectives || [];
    const steps = [
      ['Obiettivi fissati', objs.length > 0 && objs.every(o => o.approved), when('obiettivi')],
      ['Check di luglio', mid?.status === 'closed', when('semestre')],
      [mine ? 'Autovalutazione' : 'Autovalutazione della persona', review.status !== 'self', when('valutazione')],
      [`Voto di ${managerName || 'chi valuta'}`, review.status === 'closed', when('valutazione')],
    ];
    const now = steps.findIndex(s => !s[1]);
    const selfNow = now === 2 && mine;
    fill(stepsBox, h('h2.pm-h', `Valutazione ${d.year}`),
      steps.map(([label, done, due], i) => h('div.ps-step', h('span.ps-ck', { class: done ? 'done' : i === now ? 'now' : '' }, done ? icon('check', { size: 12 }) : String(i + 1)),
        h('span', { class: i === now ? 'ps-now' : '' }, label), done ? null : h('span', { class: i === now ? 'ps-tag' : 'muted small' }, due))),
      h('a.btn.ps-hrbtn', { href: `#/hr/valutazione/${userId}`, class: selfNow ? 'btn-primary' : '' }, selfNow ? 'Fai l’autovalutazione in Alma HR' : `Apri la scheda annuale in Alma HR`),
      h('a.small.ps-mid', { href: `#/hr/semestre/${userId}` }, 'Check di luglio ›'));
  });

  // ── la barra in basso: invia le modifiche (persona) o conferma le decisioni (responsabile) ──
  async function send() {
    const changes = Object.entries(draft).map(([key, after]) => (key.startsWith('resp:') ? { field: 'resp', index: Number(key.slice(5)), after } : { field: key, after }));
    if (!await confirmDialog(`Inviare ${changes.length === 1 ? '1 modifica' : `${changes.length} modifiche`} ${toApprover} per l’approvazione? Finché non decide resta in vigore la scheda di oggi.`, { ok: 'Invia' })) return;
    await post('/api/pm/requests', { changes });
    draft = {}; keepDraft(); toast('Inviate per l’approvazione'); reload();
  }
  const dock = h('div.ps-dock-wrap');
  function drawDock() {
    const n = Object.keys(draft).length;
    if (deciding) {
      const done = [...dec.values()].filter(x => x.decision).length, all = dec.size;
      return fill(dock, h('div.ps-dock', h('b', `${done} di ${all} decise`), h('span.ps-dock-t', 'Le accettate entrano nel mansionario e valgono per chi ha lo stesso ruolo'),
        h('button.btn.ps-ghost', { type: 'button', on: { click: () => { dec.forEach(x => { if (!x.fixed) x.decision = 'ok'; }); render(); } } }, 'Accetta tutto'),
        h('button.btn.btn-primary', { type: 'button', disabled: done < all, on: { click: async () => {
          const decisions = pending.changes.map(c => dec.get(keyOf(c)));
          await post(`/api/pm/requests/${pending.id}/decide`, { decisions }); toast('Decisioni salvate'); reload();
        } } }, 'Conferma le decisioni')));
    }
    if (!n) return fill(dock);
    fill(dock, h('div.ps-dock', h('b', n === 1 ? '1 modifica non ancora inviata' : `${n} modifiche non ancora inviate`),
      h('span.ps-dock-t', `Finché ${managerName || 'l’amministratore'} non decide resta in vigore la scheda di oggi`),
      h('button.btn.ps-ghost', { type: 'button', on: { click: () => { draft = {}; keepDraft(); render(); } } }, 'Annulla le modifiche'),
      h('button.btn.btn-primary', { type: 'button', on: { click: send } }, `Invia ${toApprover}`)));
  }

  // riga sotto la scheda: come si scrive, oppure com'è andata l'ultima richiesta
  function hint() {
    if (deciding) return h('p.muted.small.ps-hint', `Le modifiche di ${user.name} sono in arancione, una per una: accetti o rifiuti, con il motivo se rifiuti.`);
    if (req?.status === 'decided' && mine && !Object.keys(draft).length) {
      const ok = req.changes.filter(c => c.decision === 'ok').length, no = req.changes.filter(c => c.decision === 'no');
      return h('p.small.ps-hint', h('b', `Decise da ${req.decided_by_name || 'il responsabile'} il ${itDate(req.decided_at)}: `), `${ok} ${ok === 1 ? 'accettata' : 'accettate'}, ${no.length} ${no.length === 1 ? 'rifiutata' : 'rifiutate'}`,
        no.filter(c => c.reason).map(c => h('span.muted', ` · ${c.label}: «${c.reason}»`)));
    }
    if (canEdit) return h('p.muted.small.ps-hint', role.status === 'missing' && !role.description ? `La tua scheda è da compilare: clic su un testo e scrivi, poi inviala ${toApprover}` : `Clic su un testo e scrivi · Le modifiche restano qui finché non le invii ${toApprover}`);
    if (pending && mine) return h('p.muted.small.ps-hint', 'Qui sotto resta la scheda in vigore finché la richiesta non è decisa.');
    return null;
  }

  const page = h('div.ps-page');
  fill(container,
    head(mine ? 'La mia scheda' : `Scheda di ${user.name}`, h('div.row', h('span.hk-saved#hk-saved'), yearPicker(d, reload), personPicker(userId, '#/strategy/scheda'))),
    page, dock,
    h('datalist#ps-people', store.users.filter(u => u.active !== false).map(u => h('option', { value: u.name }))));
  const right = h('div.ps-right', inbox, objBox, stepsBox);
  function render() {
    fill(page, hero(), hint(), h('div.ps-cols', left(), right));
    drawDock();
  }
  render();
}

// ═══ Obiettivi ═════════════════════════════════════════════════════════════════════════════════
// Raggiungimento con la fonte Hoshin Kanri: media dei progetti che lavorano sul KPI di livello 0 (reale su atteso).
function hoshinAchievement(hk, kpiId) {
  if (!hk || !kpiId) return null;
  const ps = hk.projects.filter(p => p.kpi_ids.includes(kpiId));
  if (!ps.length) return null;
  const vals = ps.map(p => {
    let act = 0, exp = 0;
    for (const t of p.tasks) { if (t.closed_date && t.closed_date <= hk.today) act += t.weight; if (t.due_date && t.due_date <= hk.today) exp += t.weight; }
    return exp ? Math.min(1, act / exp) : 1;
  });
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 100);
}
const isHoshin = o => /hoshin/i.test(o.source || '');
// target non scritto o rimandato («TBD», «da definire»…) su una qualunque misura: l'obiettivo non si può approvare (ALM2-117, ALM2-142)
const missingTarget = o => measuresOf(o).some(m => missingTargetText(m.target));
// raggiungimento di una misura: dai progetti Hoshin, poi scritto a mano, poi calcolato dal consuntivo (ALM2-115)
const hoshinOf = hk => m => (isHoshin(m) && m.hk_kpi_id ? hoshinAchievement(hk, m.hk_kpi_id) : null);
// raggiungimento dell'obiettivo: media delle sue misure, pesata con i pesi interni (ALM2-142)
const detailOf = (o, hk) => objectiveDetail(o, hoshinOf(hk));
const achOf = (o, hk) => detailOf(o, hk).achievement;
// peso interno di una misura a parole: ½ e ⅓ con le parti uguali, altrimenti il numero scritto
const mWeightLabel = (det, i) => (det.count < 2 ? '' : det.written ? String(det.measures[i].weight ?? 0) : det.count === 2 ? '½' : '⅓');
const mWeightsText = det => (det.written ? det.measures.map(m => m.weight ?? 0).join(' · ') : 'parti uguali');
function weighted(objs, hk) {
  let w = 0, s = 0;
  for (const o of objs) { const a = achOf(o, hk); if (a === null || a === undefined) continue; w += o.weight; s += o.weight * Math.min(100, a); }
  return w ? Math.round(s / w) : null;
}
const achCls = a => (a >= 100 ? 'ok' : a >= 80 ? 'warn' : 'ko');
const fmtNum = n => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: 2 }));
// filtro per competenza: lo imposta il link «allenata in N obiettivi» della scheda
const SKILL_KEY = 'alma.pmSkill';
const skillFilter = { get: () => { try { return sessionStorage.getItem(SKILL_KEY) || ''; } catch { return ''; } },
  set: v => { try { if (v) sessionStorage.setItem(SKILL_KEY, v); else sessionStorage.removeItem(SKILL_KEY); } catch { /* niente */ } } };

async function obiettiviPage(container, userId) {
  const d = await get(`/api/pm/person?user=${userId}${yq()}`);
  const hk = await get(`/api/strategy?year=${d.year}`, { quiet: true }).catch(() => null);
  shownYear = d.year;
  const { user, rights } = d;
  const can = (rights.self || rights.manager || rights.admin) && (!d.closed || rights.admin);
  const reload = () => obiettiviPage(container, userId);
  const tiles = h('div.hk-stats.pm-tiles');
  const alertBox = h('div');
  const pillars = h('div');
  const body = h('div');
  const roleHard = (d.role?.hard_skills || []).map(String);
  // ALM2-143: pilastri dell'Hoshin Kanri dell'anno e responsabilità del ruolo, per le tendine
  const pillarById = id => (d.pillars || []).find(p => p.id === id) || null;
  const roleResp = (d.role?.responsibilities || []).map(String).filter(Boolean);
  const pillarChip = o => {
    const p = pillarById(o.pillar_id);
    if (p) return h('span.pm-pchip', { style: { background: `color-mix(in srgb, ${p.color} 16%, white)` } }, h('i', { style: { background: p.color } }), p.name);
    return h('span.pm-pchip.pm-pchip-todo', 'Pilastro da scegliere');
  };
  fill(container,
    head(rights.self ? 'I miei obiettivi' : `Obiettivi di ${user.name}`, h('div.row', h('span.hk-saved#hk-saved'), yearPicker(d, reload), personPicker(userId, '#/strategy/obiettivi'),
      h('a.btn', { href: `/api/pm/export.xlsx?user=${userId}&year=${d.year}`, title: 'Excel con i tre fogli del file HR: Performance Management, Obiettivi, Obiettivi - Summary' }, icon('download', { size: 16 }), 'Scarica nel formato del file HR'),
      can ? h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post('/api/pm/objectives', { user_id: userId, year: d.year }); reload(); } } }, icon('plus', { size: 16 }), 'Nuovo obiettivo') : null)),
    d.closed ? h('div.pm-banner.wait', h('span', h('b', `Il ${d.year} è chiuso`), rights.admin ? ' · lo puoi modificare perché sei amministratore' : ' · si guarda e si scarica, non si modifica')) : null,
    tiles, alertBox, pillars, body);

  function drawTiles() {
    const objs = d.objectives;
    const tot = objs.reduce((s, o) => s + o.weight, 0);
    const score = weighted(objs, hk);
    const ok = objs.filter(o => (achOf(o, hk) ?? -1) >= 100).length;
    const stat = (label, value, cls) => h('div.hk-stat', h('span', label), h('strong', { class: cls || '' }, value));
    const measured = objs.filter(o => achOf(o, hk) !== null && achOf(o, hk) !== undefined).length;
    fill(tiles, stat(`Raggiungimento pesato · su ${measured} ${measured === 1 ? 'obiettivo misurato' : 'obiettivi misurati'}`, score === null ? '—' : `${score}%`), stat('Obiettivi a target', `${ok} su ${objs.length}`, 'ok'),
      stat('Pesi assegnati', `${tot}%`, tot === 100 ? 'ok' : 'ko'), stat('Misure', `${objs.reduce((n, o) => n + measuresOf(o).length, 0)} su ${objs.length} ${objs.length === 1 ? 'obiettivo' : 'obiettivi'}`),
      stat('Approvati dal responsabile', `${objs.filter(o => o.approved).length} su ${objs.length}`));
    // approvazione (ALM2-117): un target mancante la blocca, e lo si dice accanto al pulsante
    const noTarget = objs.filter(missingTarget).length;
    const toApprove = objs.filter(o => !o.approved);
    const badMw = objs.filter(o => { const det = detailOf(o, hk); return det.count > 1 && det.written && det.weightSum !== 100; }).length;
    const block = noTarget ? (noTarget === 1 ? '1 obiettivo senza target: scrivilo per approvare' : `${noTarget} obiettivi senza target: scrivili per approvare`) : tot > 100 ? `Pesi al ${tot}%: portali a 100 per approvare`
      : badMw ? (badMw === 1 ? '1 obiettivo con i pesi delle misure diversi da 100' : `${badMw} obiettivi con i pesi delle misure diversi da 100`) : '';
    const approveRow = !objs.length || !toApprove.length ? null : h('div.pm-approvebar',
      h('span', h('b', `${toApprove.length === 1 ? '1 obiettivo da approvare' : `${toApprove.length} obiettivi da approvare`}`), rights.manager || rights.admin ? '' : ' dal responsabile'),
      block ? h('span.pm-block', block) : null,
      rights.manager || rights.admin ? h('button.btn.btn-primary.btn-sm', { type: 'button', disabled: Boolean(block), title: block || '', on: { click: async e => {
        e.target.disabled = true;
        try { for (const o of toApprove) Object.assign(o, await patch(`/api/pm/objectives/${o.id}`, { approved: true })); toast('Obiettivi approvati'); } finally { draw(); }
      } } }, 'Approva gli obiettivi') : null);
    // pesi diversi da 100: avviso con «Ripartisci» (sopra 100 il responsabile non può approvare)
    if (!objs.length || tot === 100) fill(alertBox, approveRow);
    else {
      const diff = 100 - tot;
      fill(alertBox, approveRow, h('div.pm-weights', h('span.pm-wdot'),
        h('span', h('b', `Pesi assegnati: ${tot}%.`), diff > 0 ? ` Mancano ${diff} punti per arrivare a 100. Il raggiungimento pesato resta calcolato sui pesi che ci sono.`
          : ` Ci sono ${-diff} punti di troppo: il responsabile non può approvare finché i pesi non fanno 100.`),
        can ? h('button.btn.btn-sm', { type: 'button', on: { click: async () => {
          if (!await confirmDialog(`Riportare i pesi a 100 in proporzione? ${diff > 0 ? 'Si aggiungono' : 'Si tolgono'} ${Math.abs(diff)} punti, poi puoi ritoccarli a mano.`, { ok: 'Ripartisci' })) return;
          d.objectives = await post('/api/pm/objectives/rebalance', { user_id: userId, year: d.year }); flash(); draw();
        } } }, `Ripartisci i ${Math.abs(diff)} punti`) : null));
    }
    drawPillars();
  }

  // riepilogo per pilastro (il foglio «Obiettivi - Summary» del file HR): riga del pilastro + una riga per KPI (ALM2-120, tavola AV)
  function drawPillars() {
    if (!d.objectives.length) return fill(pillars);
    // ALM2-143: si raggruppa per i pilastri dell'Hoshin Kanri (nome e colore); i non collegati vanno in «Senza pilastro»
    const byName = name => (d.pillars || []).find(p => p.name === name);
    const S = pillarSummary(d.objectives.map(o => ({ ...o, pillar: pillarById(o.pillar_id)?.name || '' })), o => achOf(o, hk));
    const consuntivo = o => {
      if (isHoshin(o) && o.hk_kpi_id && hoshinAchievement(hk, o.hk_kpi_id) !== null) return h('span.muted.small', 'dai progetti Hoshin');
      if (o.actual !== null && o.actual !== undefined) return fmtNum(o.actual);
      if (o.achievement !== null && o.achievement !== undefined) return h('span.muted.small', 'scritto a mano');
      return h('span.pm-miss', 'manca');
    };
    const dets = new Map(d.objectives.map(o => [o.id, detailOf(o, hk)]));
    const nMeasures = [...dets.values()].reduce((t, x) => t + x.count, 0);
    const nWithAch = [...dets.values()].reduce((t, x) => t + x.measured, 0);
    const bar = a => h('div.pm-achin', h('span.pm-bar', h('i', { style: { width: `${Math.min(100, a)}%` }, class: achCls(a) })), h('span', `${a}%`));
    const measured = p => p.objectives.length - (p.missing || 0);
    const nMeasured = S.rows.reduce((t, p) => t + measured(p), 0);
    fill(pillars, h('section.hk-gcard.pm-pillars',
      h('h2.pm-h', 'Riepilogo per pilastro'),
      h('table.hk-grid',
        h('thead', h('tr', ['Pilastro e KPI', 'Peso', 'Target', 'Consuntivo', 'Raggiungimento', 'Contributo al totale'].map(t => h('th', t)))),
        S.rows.map(p => h('tbody',
          h('tr.pm-prow',
            h('td', h('strong.pm-pname', byName(p.pillar) ? h('i', { style: { background: byName(p.pillar).color } }) : null, p.pillar)),
            h('td', `${p.weight}%`), h('td'), h('td'),
            h('td', p.achievement === null ? h('span.muted.small', 'nessun KPI misurato')
              : h('div.pm-achrow', bar(p.achievement), h('span.muted.small', `su ${measured(p)} ${measured(p) === 1 ? 'KPI misurato' : 'KPI misurati'}`))),
            h('td', p.points === null ? '—' : `${fmtNum(p.points)} pt`)),
          p.objectives.map(o => {
            const det = dets.get(o.id);
            const a = det.achievement;
            if (det.count === 1) {
              return h('tr.pm-krow',
                h('td', o.kpi || o.objective || '—'),
                h('td.muted', String(o.weight)),
                h('td', missingTarget(o) ? h('span.pm-missing', 'Manca il target') : o.target),
                h('td', consuntivo(o)),
                h('td', a === null || a === undefined ? h('span.muted', '—') : bar(a)),
                h('td'));
            }
            return [h('tr.pm-krow.pm-orow',
              h('td', o.objective || 'Obiettivo senza nome', ' ', h('span.pm-mchip', `${det.count} misure`)),
              h('td.muted', String(o.weight)), h('td'), h('td'),
              h('td', a === null ? h('span.muted', '—') : h('div.pm-achrow', bar(a), det.measured < det.count ? h('span.muted.small', `${det.measured} di ${det.count} misurate`) : null)),
              h('td')),
            det.measures.map((m, i) => h('tr.pm-krow.pm-mrow',
              h('td', `${i + 1} · ${m.kpi || 'Misura senza nome'}`),
              h('td.muted', mWeightLabel(det, i)),
              h('td', missingTargetText(m.target) ? h('span.pm-missing', 'Manca il target') : m.target),
              h('td', consuntivo(m)),
              h('td', det.achievements[i] === null ? h('span.muted', '—') : bar(det.achievements[i])),
              h('td')))];
          }))),
        h('tbody', h('tr.pm-total', h('td', nMeasures === d.objectives.length ? `Totale · ${d.objectives.length} KPI, ${nMeasured} ${nMeasured === 1 ? 'misurato' : 'misurati'}`
          : `Totale · ${d.objectives.length} obiettivi, ${nMeasures} misure (${nWithAch} con consuntivo)`), h('td', `${S.weight}%`), h('td'), h('td'),
          h('td', S.achievement === null ? '—' : `${S.achievement}%`), h('td', `${fmtNum(S.points)} pt su 100`)))),
      h('p.muted.small', 'Nelle righe dei KPI il peso è quello dell’obiettivo, nella riga del pilastro la somma; nelle righe delle misure il peso interno all’obiettivo (½, ⅓ = parti uguali). Obiettivo = media delle sue misure con consuntivo; pilastro = media degli obiettivi misurati, pesata con i pesi; contributo = raggiungimento × peso del pilastro. «Manca» = consuntivo da scrivere.')));
  }

  const save = async (o, body) => { const up = await patch(`/api/pm/objectives/${o.id}`, body); Object.assign(o, up); flash(); };
  // testi descrittivi: alti quanto il loro contenuto, senza barra di scorrimento (ALM2-116, tavola AU)
  const grow = el => { if (!el.offsetParent) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  const GROW = ['objective', 'kpi', 'formula', 'source', 'frequency', 'target', 'unit', 'notes', 'obstacles'];
  const cell = (o, field, { cls = '', type = 'text', rows = 0, placeholder = '' } = {}) => {
    if (GROW.includes(field)) { rows = 1; cls = cls ? `${cls}.pm-grow` : 'pm-grow'; }
    const attrs = { 'aria-label': field, placeholder, disabled: !can, on: { input: e => grow(e.target), change: async e => {
      const val = type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value;
      await save(o, { [field]: val }); drawTiles(); if (['source', 'hk_kpi_id', 'achievement', 'target'].includes(field)) draw();
    } } };
    return rows ? h(`textarea.hk-in${cls ? `.${cls}` : ''}`, { rows, ...attrs }, o[field] ?? '') : h(`input.hk-in${cls ? `.${cls}` : ''}`, { type, value: o[field] ?? '', ...attrs });
  };
  // competenze allenate dall'obiettivo: del ruolo (mansionario) e soft skills, al massimo 3 + 3
  const skillChips = o => {
    const chips = [...(o.hard_skills || []).map(s => h('span.pm-chip.pm-hs', { title: roleHard.includes(s) ? `Competenza del ruolo: ${s}` : `Non più nel ruolo: ${s}`, class: roleHard.includes(s) ? '' : 'pm-gone' }, s)),
      ...(o.soft_skills || []).map(s => h('span.pm-chip.pm-ss', { title: `Soft skill: ${s}` }, s))];
    return h('div.pm-skillchips', chips.length ? chips : h('span.muted.small', 'Nessuna competenza collegata'),
      can ? h('button.btn.btn-sm', { type: 'button', on: { click: () => pickSkills(o) } }, icon('plus', { size: 14 }), 'Competenza') : null);
  };
  function pickSkills(o) {
    const hard = new Set(o.hard_skills || []), soft = new Set(o.soft_skills || []);
    const opt = (set, name, max) => h('label.pm-opt', h('input', { type: 'checkbox', checked: set.has(name), on: { change: e => {
      if (e.target.checked && set.size >= max) { e.target.checked = false; toast(`Al massimo ${max}`); return; }
      if (e.target.checked) set.add(name); else set.delete(name);
    } } }), h('span', name));
    const hardList = [...new Set([...roleHard, ...hard])];
    const m = modal({ title: `Competenze · ${o.objective}`, body: h('div.pm-pick-skills',
      h('p.muted.small', 'Quelle che questo obiettivo mette alla prova: al massimo 3 del ruolo e 3 soft skills, come nel file HR.'),
      h('h3.pm-h', 'Del ruolo (mansionario)'),
      hardList.length ? hardList.map(s => opt(hard, s, 3)) : h('p.muted.small', 'Il ruolo non ha ancora competenze nel mansionario.'),
      h('h3.pm-h', 'Soft skills'), d.soft_skills.map(s => opt(soft, s, 3))),
      actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
        h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await save(o, { hard_skills: [...hard], soft_skills: [...soft] }); m.close(); draw(); } } }, 'Salva')] });
  }

  // ALM2-117 (tavola 6 del canvas «Controproposte usabilità», 30/11): in tabella solo obiettivo, target, peso e
  // raggiungimento; tutto il resto, intero, nel pannello a destra, dove si modifica. Target mancante = niente approvazione.
  let selId = null;
  const manager = rights.manager || rights.admin;
  const achBar = a => h('div.pm-achin', h('span.pm-bar', h('i', { style: { width: `${Math.min(100, a)}%` }, class: achCls(a) })), h('span', `${a}%`));
  const achCell = o => {
    if (missingTarget(o)) return h('span.muted.small', 'manca il target');
    const det = detailOf(o, hk);
    if (det.achievement === null) return h('span.muted.small', 'manca');
    return [achBar(det.achievement), det.count > 1 ? h('small.muted', det.measured < det.count ? `${det.measured} di ${det.count} misurate` : `media ${det.written ? 'pesata ' : ''}di ${det.count} misure`) : null];
  };
  const field = (label, ...kids) => h('div.pm-pf', h('span', label), ...kids);
  // ── misure dell'obiettivo (ALM2-142): la 1 sono i campi dell'obiettivo, la 2 e la 3 si salvano a parte ──
  const mOpen = new Set();   // misure con il dettaglio aperto: «idObiettivo:indice»
  const wOpen = new Set();   // obiettivi in cui si stanno scrivendo i pesi delle misure
  const saveM = async (o, m, i, body) => {
    if (i === 0) { const b = { ...body }; if ('weight' in b) { b.measure_weight = b.weight; delete b.weight; } return save(o, b); }
    Object.assign(o, await patch(`/api/pm/measures/${m.id}`, body)); flash();
  };
  const MGROW = ['kpi', 'formula', 'source', 'frequency', 'target', 'unit'];
  const mcell = (o, m, i, field, { cls = '', type = 'text', placeholder = '', redraw = false } = {}) => {
    const attrs = { 'aria-label': `${field} della misura ${i + 1}`, placeholder, disabled: !can, on: { input: e => grow(e.target), change: async e => {
      const val = type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value;
      await saveM(o, m, i, { [field]: val }); drawTiles(); if (redraw) draw();
    } } };
    return MGROW.includes(field) ? h(`textarea.hk-in.pm-grow${cls ? `.${cls}` : ''}`, { rows: 1, ...attrs }, m[field] ?? '')
      : h(`input.hk-in${cls ? `.${cls}` : ''}`, { type, value: m[field] ?? '', ...attrs });
  };
  const mVerso = (o, m, i) => {
    const t = targetOf(m);
    const auto = parseTarget(m.target).direction;
    return h('select.hk-in.small', { disabled: !can, 'aria-label': `Verso della misura ${i + 1}`, title: t.num === null ? 'Il target non ha un numero: scrivilo nel target' : `Target numerico: ${fmtNum(t.num)}`,
      on: { change: async e => { await saveM(o, m, i, { direction: e.target.value || null }); draw(); } } },
      h('option', { value: '', selected: !m.direction }, auto ? `auto · ${VERSI[auto].split(' ')[0]}` : 'auto · —'),
      Object.entries(VERSI).map(([k, label]) => h('option', { value: k, selected: m.direction === k }, label)));
  };
  const mActual = (o, m, i) => (hoshinOf(hk)(m) !== null ? h('span.muted.small', 'dai progetti Hoshin')
    : h('input.hk-in.center', { type: 'text', inputmode: 'decimal', value: fmtNum(m.actual), placeholder: '—', disabled: !can, 'aria-label': `Consuntivo della misura ${i + 1}`,
      on: { change: async e => { await saveM(o, m, i, { actual: e.target.value.trim() || null }); drawTiles(); draw(); } } }));
  const mHand = (o, m, i) => {
    const auto = hoshinOf(hk)(m);
    if (auto !== null) return h('span.pm-ach', { class: achCls(auto) }, `${auto}%`);
    const calc = computedAchievement(m);
    return [h('input.hk-in.center', { type: 'number', min: 0, max: 100, value: m.achievement ?? '', placeholder: calc === null ? '%' : `${calc}`, disabled: !can,
      'aria-label': `Raggiungimento della misura ${i + 1}`, title: 'Vuoto = calcolato dal consuntivo; scritto a mano vince sul calcolo',
      on: { change: async e => { await saveM(o, m, i, { achievement: e.target.value === '' ? null : Number(e.target.value) }); draw(); } } }),
    (m.achievement === null || m.achievement === undefined) && calc !== null ? h('small.muted', 'dal consuntivo') : null];
  };
  const mSource = (o, m, i) => [mcell(o, m, i, 'source', { redraw: true }),
    isHoshin(m) ? h('select.hk-in.small', { disabled: !can, 'aria-label': `KPI di livello 0 della misura ${i + 1}`, on: { change: async e => { await saveM(o, m, i, { hk_kpi_id: e.target.value ? Number(e.target.value) : null }); draw(); } } },
      h('option', { value: '' }, 'KPI di livello 0…'), [...d.hk_kpis].sort((a, b) => (a.pillar_id === o.pillar_id ? 0 : 1) - (b.pillar_id === o.pillar_id ? 0 : 1)).map(k => h('option', { value: k.id, selected: k.id === m.hk_kpi_id }, `${k.letter} · ${k.name}`))) : null];
  async function addMeasure(o) {
    Object.assign(o, await post(`/api/pm/objectives/${o.id}/measures`, {}));
    mOpen.add(`${o.id}:${measuresOf(o).length - 1}`); flash(); draw();
  }
  async function removeMeasure(o, m, i) {
    if (!await confirmDialog(`Togliere la misura ${i + 1}${m.kpi ? ` «${m.kpi}»` : ''}?`, { ok: 'Togli', danger: true })) return;
    if (i > 0) Object.assign(o, await del(`/api/pm/measures/${m.id}`));
    else {
      // si toglie la misura 1: la 2 prende il suo posto nei campi dell'obiettivo
      const next = (o.measures || [])[0];
      await save(o, { kpi: next.kpi, formula: next.formula, unit: next.unit, source: next.source, frequency: next.frequency, target: next.target, direction: next.direction,
        target_num: next.target_num, actual: next.actual, achievement: next.achievement, hk_kpi_id: next.hk_kpi_id, measure_weight: next.weight });
      Object.assign(o, await del(`/api/pm/measures/${next.id}`));
    }
    mOpen.clear(); flash(); draw();
  }
  function measureCard(o, m, i, det) {
    const multi = det.count > 1;
    const key = `${o.id}:${i}`;
    const open = !multi || mOpen.has(key);
    const showW = multi && (det.written || wOpen.has(o.id));
    const a = det.achievements[i];
    const toggle = () => { if (mOpen.has(key)) mOpen.delete(key); else mOpen.add(key); draw(); };
    return h('div.pm-ms', { class: multi && open ? 'open' : '' },
      multi ? h('div.pm-mh', h('span.pm-mn', String(i + 1)), h('div.pm-mk', mcell(o, m, i, 'kpi', { placeholder: 'KPI' })),
        h('span.muted.small', det.written ? `${m.weight ?? 0}%` : `${Math.round(100 / det.count)}%`),
        a === null ? h('span.muted.small.pm-mach', '—') : h('div.pm-mach', achBar(a))) : field('KPI', mcell(o, m, i, 'kpi', { placeholder: 'KPI' })),
      h('div.pm-m4',
        field('Target', mcell(o, m, i, 'target', { placeholder: 'Es. ≥ 12', redraw: true })),
        field('Verso', mVerso(o, m, i)),
        field('Consuntivo', mActual(o, m, i)),
        multi ? field('Peso misura', h('input.hk-in.center', { type: 'number', min: 0, max: 100, value: m.weight ?? '', placeholder: '—', disabled: !can || !showW,
          'aria-label': `Peso della misura ${i + 1}`, on: { change: async e => { await saveM(o, m, i, { weight: e.target.value === '' ? null : Number(e.target.value) }); drawTiles(); draw(); } } }))
          : field('Raggiungimento', mHand(o, m, i))),
      missingTargetText(m.target) ? h('span.pm-missing', 'Manca il target') : null,
      open ? [
        field('Formula', mcell(o, m, i, 'formula', { placeholder: 'Come si calcola' })),
        h('div.pm-m2', field('Fonte del dato', mSource(o, m, i)), field('Frequenza', mcell(o, m, i, 'frequency'))),
        h('div.pm-m2', field('Unità di misura', mcell(o, m, i, 'unit')), multi ? field('Raggiungimento a mano', mHand(o, m, i)) : null),
      ] : null,
      multi ? h('div.row.spread',
        h('button.btn.btn-ghost.btn-sm', { type: 'button', 'aria-expanded': String(open), on: { click: toggle } }, icon(open ? 'chevron-up' : 'chevron-down', { size: 14 }), open ? 'Chiudi il dettaglio' : 'Formula, fonte, frequenza, unità'),
        can && open ? h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: () => removeMeasure(o, m, i) } }, 'Togli la misura') : null) : null);
  }
  function measuresBlock(o) {
    const det = detailOf(o, hk);
    const multi = det.count > 1;
    const fmt1 = x => x.toLocaleString('it-IT', { maximumFractionDigits: 1 });
    let formula = '';
    if (multi && det.achievement !== null) {
      const parts = det.achievements.map((a, i) => (a === null ? null : det.written ? `${a} × ${det.measures[i].weight ?? 0}` : String(a))).filter(Boolean);
      const den = det.written ? det.measures.reduce((t, m, i) => t + (det.achievements[i] === null ? 0 : Number(m.weight) || 0), 0) : det.measured;
      const raw = det.written ? (den ? det.achievements.reduce((t, a, i) => t + (a === null ? 0 : a * (Number(det.measures[i].weight) || 0)), 0) / den : null) : det.achievements.reduce((t, a) => t + (a || 0), 0) / det.measured;
      formula = raw === null ? '' : `(${parts.join(' + ')}) ÷ ${den} = ${fmt1(raw)} → ${det.achievement}%`;
    }
    if (!can) {
      // sola lettura (anno chiuso, chi guarda e basta): le misure come testo (tavola C)
      return h('div.pm-pf', h('span', multi ? `Misure · ${det.count}` : 'Misura'),
        h('table.hk-grid.pm-mread', h('thead', h('tr', ['', 'KPI', 'Target', 'Consuntivo', 'Raggiung.'].map(t => h('th', t)))),
          h('tbody', det.measures.map((m, i) => h('tr', h('td', h('span.pm-mn', String(i + 1))), h('td', m.kpi || '—'), h('td', m.target || '—'),
            h('td', hoshinOf(hk)(m) !== null ? 'Hoshin' : fmtNum(m.actual) || '—'), h('td', det.achievements[i] === null ? '—' : h('span', { class: achCls(det.achievements[i]) }, `${det.achievements[i]}%`)))))),
        multi ? h('div.pm-mtot', h('div.row.spread', h('strong', 'Raggiungimento'), h('strong', det.achievement === null ? '—' : `${det.achievement}% · media ${det.written ? 'pesata ' : ''}di ${det.measured}`))) : null);
    }
    return h('div.pm-measures',
      multi ? h('div.row.spread', h('strong.pm-mtitle', 'Misure ', h('span.muted.small', `· ${det.count} di ${MAX_MEASURES}`)),
        h('span.small.muted', 'Pesi: ', h('b', det.written ? mWeightsText(det) : 'parti uguali'),
          !det.written && !wOpen.has(o.id) ? [' · ', h('button.btn-link', { type: 'button', on: { click: () => { wOpen.add(o.id); draw(); } } }, 'scrivi i pesi')] : null)) : null,
      det.measures.map((m, i) => measureCard(o, m, i, det)),
      multi && det.written && det.weightSum !== 100 ? h('span.pm-missing', `Pesi delle misure: ${det.weightSum} su 100`) : null,
      h('div.row', h('button.btn.btn-sm', { type: 'button', disabled: det.count >= MAX_MEASURES, on: { click: () => addMeasure(o) } }, icon('plus', { size: 14 }), 'Aggiungi misura'),
        det.count >= MAX_MEASURES ? h('span.muted.small', `Al massimo ${MAX_MEASURES} misure: per uno scopo diverso crea un altro obiettivo.`) : null),
      multi ? h('div.pm-mtot',
        h('div.row.spread', h('strong', 'Raggiungimento dell’obiettivo'), det.achievement === null ? h('span.muted', '—') : h('div.pm-mach', achBar(det.achievement))),
        h('span.muted.small', det.achievement === null ? 'Nessuna misura ha ancora un consuntivo'
          : `${formula} · media di ${det.measured} ${det.measured === 1 ? 'misura' : 'misure'} su ${det.count}, ${det.written ? 'con i pesi scritti' : 'a parti uguali'}`)) : null);
  }
  // ALM2-143 · responsabilità principale: una delle 5 del ruolo della persona
  function respField(o) {
    const cur = (o.responsibility || '').trim();
    const before = cur && !roleResp.includes(cur) ? h('small.pm-prima', `Scritto prima: «${cur}» · non è tra le responsabilità del ruolo`) : null;
    if (!roleResp.length) {
      return field('Responsabilità principale', h('div.pk-btn.pk-none', rights.self ? 'Il tuo ruolo non ha ancora responsabilità' : 'Il ruolo non ha ancora responsabilità'), before,
        h('small.muted', rights.self ? [h('a', { href: `#/strategy/scheda/${userId}` }, 'Proponi le 5 responsabilità dalla tua scheda'), ': appena il responsabile le conferma, compaiono qui.']
          : 'Si scrivono nella scheda della persona (Le mie 5 responsabilità) e le conferma il responsabile.'));
    }
    return field('Responsabilità principale',
      pickMenu({ label: 'Responsabilità principale', options: roleResp.map((r, i) => ({ value: r, label: r, sub: `Responsabilità ${i + 1}` })), value: roleResp.includes(cur) ? cur : null,
        placeholder: 'Scegli la responsabilità…', warn: Boolean(before), disabled: !can, title: 'Responsabilità principale',
        onPick: async val => { await save(o, { responsibility: val }); draw(); } }),
      before, h('small.muted', `Tra le ${roleResp.length} responsabilità del ${rights.self ? 'tuo ' : ''}ruolo${d.role?.title ? ` · ${d.role.title}` : ''} (dal mansionario)`));
  }
  // ALM2-143 · pilastro: uno di quelli dell'Hoshin Kanri dell'anno
  function pillarField(o) {
    const ps = d.pillars || [];
    const linked = pillarById(o.pillar_id);
    const before = !linked && (o.pillar || '').trim() ? h('small.pm-prima', `Scritto prima: «${o.pillar}». Resta qui finché non scegli.`) : null;
    if (!ps.length) return field('Pilastro', h('div.pk-btn.pk-none', `L’Hoshin Kanri ${d.year} non ha ancora pilastri`), before);
    return field('Pilastro',
      pickMenu({ label: 'Pilastro', title: 'Pilastro', options: ps.map(p => ({ value: p.id, label: p.name, sub: p.description, color: p.color })), value: linked?.id ?? null,
        placeholder: 'Scegli il pilastro…', warn: true, disabled: !can,
        header: `Hoshin Kanri ${d.year} · ${ps.length === 1 ? '1 pilastro' : `${ps.length} pilastri`}`, footer: 'I pilastri si cambiano in Contenuti › Struttura',
        onPick: async id => { await save(o, { pillar_id: id }); draw(); } }),
      before);
  }
  function panel(o) {
    if (!o) return h('aside.pm-panel.pm-panel-empty', h('p.muted', 'Scegli un obiettivo: qui vedi e modifichi le misure, note e competenze.'));
    const approveBlock = !manager ? null : missingTarget(o) ? 'Prima va scritto il target' : null;
    return h('aside.pm-panel', { 'aria-label': 'Dettaglio obiettivo' },
      h('div.row.spread', h('span.hk-eyebrow', 'Obiettivo'), h('button.hk-icon', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => { selId = null; draw(); } } }, icon('x', { size: 16 }))),
      cell(o, 'objective', { cls: 'strong.pm-ptitle', rows: 2 }),
      respField(o),
      pillarField(o),
      h('div.pm-ptwo2', field('Peso sul totale', cell(o, 'weight', { type: 'number', cls: 'center' }))),
      measuresBlock(o),
      field('Competenze allenate', skillChips(o)),
      h('details.pm-more', h('summary', 'Note e ostacoli principali'),
        field('Note', cell(o, 'notes', { rows: 2 })),
        field('Ostacoli principali', cell(o, 'obstacles', { rows: 2 }))),
      h('div.pm-pfoot',
        h('label.pm-approve', { title: approveBlock || '' }, h('input', { type: 'checkbox', checked: o.approved, disabled: !manager || (Boolean(approveBlock) && !o.approved), on: { change: async e => {
          try { await save(o, { approved: e.target.checked }); } catch { e.target.checked = !e.target.checked; return; }
          draw(); } } }), o.approved ? 'Approvato dal responsabile' : approveBlock ? `Da approvare · ${approveBlock.toLowerCase()}` : 'Da approvare'),
        can ? h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: async () => { if (await confirmDialog('Eliminare questo obiettivo?', { ok: 'Elimina', danger: true })) { await del(`/api/pm/objectives/${o.id}`); reload(); } } } }, 'Elimina obiettivo') : null));
  }

  function draw() {
    drawTiles();
    if (!d.objectives.length) {
      // anno vuoto: si copiano gli obiettivi di un altro anno (senza consuntivi né approvazioni)
      const from = (d.years || []).filter(y => y !== d.year).sort((a, b) => Math.abs(a - d.year) - Math.abs(b - d.year) || a - b)[0];
      return fill(body, h('div.card.empty.pm-empty', h('p', `Nessun obiettivo per il ${d.year}.`),
        can ? h('div.row', from ? h('button.btn.btn-primary', { type: 'button', on: { click: async e => {
          e.target.disabled = true;
          try { d.objectives = await post('/api/pm/objectives/copy', { user_id: userId, from, to: d.year }); toast(`Obiettivi del ${from} copiati: consuntivi e approvazioni ripartono da zero`); draw(); } catch { e.target.disabled = false; }
        } } }, icon('copy', { size: 16 }), `Copia gli obiettivi del ${from}`) : null,
        h('span.muted.small', from ? 'Porta obiettivi, KPI, pesi e competenze. Oppure parti da «Nuovo obiettivo».' : 'Aggiungili con «Nuovo obiettivo».')) : null));
    }
    const only = skillFilter.get();
    const list = only ? d.objectives.filter(o => (o.hard_skills || []).includes(only) || (o.soft_skills || []).includes(only)) : d.objectives;
    const groups = [];
    for (const o of list) { const g = groups.find(x => x.r === o.responsibility); if (g) g.list.push(o); else groups.push({ r: o.responsibility, list: [o] }); }
    const sel = d.objectives.find(o => o.id === selId) || null;
    // sotto il nome: il KPI, oppure «N misure» con i pesi; sul telefono anche le misure col loro raggiungimento (tavola E)
    const objSub = o => {
      const det = detailOf(o, hk);
      if (det.count === 1) return [o.kpi ? h('small.muted', o.kpi) : null];
      return [h('small.muted.pm-msub', h('span.pm-mchip', `${det.count} misure`), mWeightsText(det)),
        h('div.pm-mlist', det.measures.map((m, i) => h('div', h('span.pm-mn', String(i + 1)), h('span', m.kpi || 'Misura senza nome'),
          h('span', { class: det.achievements[i] === null ? 'muted' : achCls(det.achievements[i]) }, det.achievements[i] === null ? '—' : `${det.achievements[i]}%`))))];
    };
    const open = o => { selId = o.id; draw(); if (innerWidth <= 1100) body.querySelector('.pm-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    fill(body,
      only ? h('div.row.pm-filter', h('span', 'Obiettivi che allenano ', h('b', only), ` · ${list.length} su ${d.objectives.length}`),
        h('button.btn.btn-sm', { type: 'button', on: { click: () => { skillFilter.set(''); draw(); } } }, icon('x', { size: 14 }), 'Tutti gli obiettivi')) : null,
      h('div.pm-split',
        h('div.hk-gcard.pm-objs.pm-objs4', h('table.hk-grid',
          h('thead', h('tr', ['Obiettivo', 'Pilastro', 'Target', 'Peso', 'Raggiungimento'].map(t => h('th', t)))),
          groups.map(g => h('tbody',
            h('tr.pm-group', h('td', { colspan: 5 }, h('strong', g.r || 'Senza responsabilità'), g.r && !roleResp.includes(g.r.trim()) ? h('span.pm-chip.pm-prima-chip', 'scritto prima') : null)),
            g.list.map(o => h('tr.pm-row', { class: o.id === selId ? 'on' : '', tabindex: 0, 'aria-label': `Apri l’obiettivo ${o.objective}`,
              on: { click: () => open(o), keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(o); } } } },
              h('td', h('span.pm-oname', o.objective || 'Obiettivo senza nome'), ...objSub(o), o.approved ? h('small.pm-okmark', icon('check', { size: 13 }), 'approvato') : null),
              h('td', pillarChip(o)),
              h('td', missingTarget(o) ? h('span.pm-missing', 'Manca il target') : measuresOf(o).length > 1 ? h('span.small', `${measuresOf(o).length} target`) : o.target),
              h('td', `${o.weight}%`),
              h('td', achCell(o)))))))),
        panel(sel)),
      h('p.muted.pm-foot', 'Raggiungimento di ogni misura: dai progetti Hoshin Kanri se la fonte è «Hoshin Kanri», altrimenti quello scritto a mano, altrimenti calcolato dal consuntivo con il verso del KPI (↑ consuntivo / target · ↓ target / consuntivo · ± 100% dentro la soglia), massimo 100%. Il verso «auto» si legge dal target scritto. Obiettivo con più misure: media delle misure che hanno un raggiungimento, a parti uguali o con i pesi scritti.'));
    requestAnimationFrame(() => body.querySelectorAll('.pm-grow').forEach(grow));
  }
  draw();
}

// ═══ Obiettivi di team (le revisioni trimestrali sono state tolte: check di luglio in Alma HR) ═══════════════════════════════════════════════════
// Amministratori: tutte le persone; responsabili: i loro collaboratori. Ogni trimestre il responsabile rivede con la
// persona i suoi obiettivi (valore del trimestre, raggiungimento, commento, azioni) e chiude la revisione.
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
const DEADLINES = ['15/04', '15/07', '15/10', '15/01'];
const qColor = v => (v === null || v === undefined ? 'muted' : v >= 90 ? 'ok' : v >= 70 ? 'warn' : 'ko');
async function teamPage(container) {
  const d = await get(`/api/pm/team${yq('?')}`);
  const hk = await get(`/api/strategy?year=${d.year}`, { quiet: true }).catch(() => null);
  shownYear = d.year;
  const today = hk?.today || new Date().toISOString().slice(0, 10);
  const todayY = Number(today.slice(0, 4));
  const curQ = todayY === d.year ? Math.floor((Number(today.slice(5, 7)) - 1) / 3) : d.year > todayY ? 0 : 3;
  let q = curQ, sel = d.people[0]?.id || null, team = null;
  const reload = () => teamPage(container);
  // raggiungimento di una persona in un trimestre: dalla revisione (chiusa o in bozza) o, nel trimestre in corso, dal valore di oggi
  const reviewOf = (p, i) => p.quarters.find(x => x.quarter === i + 1);
  function scoreOf(p, i) {
    const rv = reviewOf(p, i);
    if (rv && Object.keys(rv.values || {}).length) {
      let w = 0, s = 0;
      for (const o of p.objectives) { const a = rv.values[o.id]?.achievement; if (a === null || a === undefined) continue; w += o.weight; s += o.weight * Math.min(100, a); }
      return { v: w ? Math.round(s / w) : null, closed: rv.status === 'closed' };
    }
    if (i === curQ) return { v: weighted(p.objectives, hk), closed: false, live: true };
    return { v: null, closed: rv?.status === 'closed' };
  }
  const body = h('div');
  fill(container, head('Obiettivi di team', h('div.row', yearPicker(d, reload),
    h('div.pm-quarters', QUARTERS.map((l, i) => h('button', { type: 'button', class: q === i ? 'on' : '', disabled: i > curQ, 'aria-pressed': String(q === i), on: { click: () => { q = i; draw(); } } }, l, i === curQ ? ' · in corso' : ''))),
    d.admin ? h('button.btn', { type: 'button', on: { click: () => assign(null) } }, icon('plus', { size: 16 }), 'Aggiungi persona') : null)), body);
  if (!d.people.length) return fill(body, h('div.card.empty', d.admin ? 'Nessuna persona con un profilo: aggiungila con «Aggiungi persona».' : 'Qui compaiono le persone sotto di te. Al momento non ce ne sono.'));

  function assign(person) {
    const users = store.users.filter(u => u.active !== false);
    const who = h('select.input', { disabled: Boolean(person) }, users.map(u => h('option', { value: u.id, selected: person?.id === u.id }, u.name)));
    const mgr = h('select.input', h('option', { value: '' }, '—'), users.map(u => h('option', { value: u.id, selected: person?.manager_id === u.id }, u.name)));
    const teamIn = h('input.input', { value: person?.team || '', placeholder: 'Es. ICT, Engineering, Impianti' });
    const roleSel = h('select.input', h('option', { value: '' }, 'Caricamento…'));
    get('/api/pm/admin/roles').then(roles => fill(roleSel, h('option', { value: '' }, '—'), roles.map(r => h('option', { value: r.id, selected: r.title === person?.role }, r.title))));
    const m = modal({
      title: person ? `Ruolo di ${person.name}` : 'Aggiungi una persona',
      body: h('div.pm-form', h('label.field', h('span', 'Persona'), who), h('label.field', h('span', 'Ruolo nel mansionario'), roleSel), h('label.field', h('span', 'Responsabile (approva la scheda, fa le revisioni)'), mgr), h('label.field', h('span', 'Team'), teamIn)),
      actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        await put(`/api/pm/admin/profiles/${person?.id || who.value}`, { role_id: roleSel.value || null, manager_id: mgr.value || null, team: teamIn.value });
        m.close(); reload();
      } } }, 'Salva')],
    });
  }

  function reviewPanel(p) {
    const rv = reviewOf(p, q);
    const closed = rv?.status === 'closed';
    const lock = closed || !p.can_review; // HR e i responsabili più in alto la vedono soltanto
    const vals = {};
    for (const o of p.objectives) {
      const saved = rv?.values?.[o.id];
      vals[o.id] = { value: saved?.value ?? (q === curQ ? o.last_value || '' : ''), achievement: saved?.achievement ?? (q === curQ ? achOf(o, hk) ?? null : null) };
    }
    const note = h('textarea.hk-in.pm-note-in', { rows: 3, disabled: lock, placeholder: 'Com’è andato il trimestre' }, rv?.note || '');
    const actions = h('textarea.hk-in.pm-note-in', { rows: 2, disabled: lock, placeholder: 'Cosa cambia nel trimestre dopo, chi fa cosa' }, rv?.actions || '');
    const payload = () => ({ values: vals, note: note.value, actions: actions.value });
    const sc = scoreOf(p, q);
    return h('section.hk-card.pm-qreview',
      h('div.row.spread', h('div', h('span.pm-lbl', `Revisione ${QUARTERS[q]} · ${p.team || 'senza team'}`), h('h2', { style: { margin: '2px 0' } }, p.name),
        h('span.muted.small', closed ? `chiusa il ${itDate(rv.closed_at)}` : `da chiudere entro il ${DEADLINES[q]}`, p.can_review ? '' : ' · la fa il responsabile diretto')),
        h('span.pm-qbig', { class: qColor(sc.v) }, sc.v === null ? '—' : `${sc.v}%`)),
      p.objectives.length ? h('div.pm-qobjs',
        h('div.pm-qrow.head', h('span', 'Obiettivo'), h('span', 'Target'), h('span', `Valore ${QUARTERS[q]}`), h('span', '%')),
        p.objectives.map(o => h('div.pm-qrow',
          h('span', o.objective, h('small', ` · peso ${o.weight}%`)), h('span.muted', o.target || '—'),
          h('input.hk-in', { value: vals[o.id].value, disabled: lock, 'aria-label': `Valore del trimestre: ${o.objective}`, on: { change: e => { vals[o.id].value = e.target.value; } } }),
          h('input.hk-in.center', { type: 'number', min: 0, max: 200, value: vals[o.id].achievement ?? '', disabled: lock, 'aria-label': `Raggiungimento: ${o.objective}`, on: { change: e => { vals[o.id].achievement = e.target.value === '' ? null : Number(e.target.value); } } })))) : h('p.muted', 'Nessun obiettivo per il 2026.'),
      h('label.pm-lbl2', 'Commento del responsabile', note),
      h('label.pm-lbl2', 'Azioni per il trimestre dopo', actions),
      h('div.row.pm-qactions',
        !p.can_review ? null : closed ? (d.admin ? h('button.btn', { type: 'button', on: { click: async () => { await post(`/api/pm/quarters/${p.id}/${q + 1}/reopen`); reload(); } } }, 'Riapri') : null) : [
          h('button.btn', { type: 'button', on: { click: async () => { await put(`/api/pm/quarters/${p.id}/${q + 1}`, payload()); toast('Bozza salvata'); reload(); } } }, 'Salva bozza'),
          h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
            if (!await confirmDialog(`Chiudere la revisione ${QUARTERS[q]} di ${p.name}? Dopo la può riaprire solo un amministratore.`, { ok: 'Chiudi la revisione' })) return;
            await put(`/api/pm/quarters/${p.id}/${q + 1}`, payload()); await post(`/api/pm/quarters/${p.id}/${q + 1}/close`); toast('Revisione chiusa'); reload();
          } } }, `Chiudi la revisione ${QUARTERS[q]}`)]));
  }

  function draw() {
    const people = d.people.filter(p => !team || (p.team || 'Senza team') === team);
    const scores = d.people.map(p => scoreOf(p, q).v).filter(x => x !== null);
    const closedN = d.people.filter(p => reviewOf(p, q)?.status === 'closed').length;
    const down = q ? d.people.filter(p => { const a = scoreOf(p, q).v, b = scoreOf(p, q - 1).v; return a !== null && b !== null && a < b; }).length : 0;
    const byTeam = {};
    for (const p of d.people) (byTeam[p.team || 'Senza team'] ||= []).push(p);
    const stat = (label, value, cls) => h('div.hk-stat', h('span', label), h('strong', { class: cls || '' }, value));
    const cell = (p, i) => {
      if (i > curQ) return h('span.pm-qcell.future', '—');
      const s = scoreOf(p, i);
      return h('span.pm-qcell', { class: `${qColor(s.v)} ${s.closed ? '' : 'open'}`, title: s.closed ? 'revisione chiusa' : s.live ? 'in corso, dai valori di oggi' : 'revisione non chiusa' }, s.v === null ? '—' : `${s.v}%`);
    };
    const selP = d.people.find(p => p.id === sel) || d.people[0];
    // Fase 5 di Alma HR: le revisioni trimestrali non ci sono più (Dante 22/11). Qui l'avanzamento di oggi degli
    // obiettivi; il check di metà anno e la valutazione si aprono in Alma HR.
    const today = d.people.map(p => scoreOf(p, curQ).v).filter(x => x !== null);
    void selP; void closedN; void down;
    fill(body,
      h('div.hk-stats.pm-tiles', stat('Raggiungimento medio oggi', today.length ? `${Math.round(today.reduce((a, b) => a + b, 0) / today.length)}%` : '—'), stat('Persone', String(d.people.length)),
        stat('Check di metà anno', 'uno solo, a luglio'), stat('Valutazione', 'fine anno, in Alma HR')),
      h('section.hk-card',
        h('div.pm-qhead', h('span', 'Team e persone'), h('span.c', 'Oggi'), h('span', 'In Alma HR'), d.admin ? h('span') : null),
        Object.entries(byTeam).map(([t, list]) => [
          h('button.pm-qteam', { type: 'button', class: team === t ? 'on' : '', on: { click: () => { team = team === t ? null : t; draw(); } } }, h('span', t), h('span.c'), h('span'), d.admin ? h('span') : null),
          (team && team !== t ? [] : list).map(p => h('div.pm-qperson',
            h('span.pm-qname', avatar(userById(p.id) || p, 26), h('span', h('strong', p.name), h('small', p.role || 'senza ruolo'))),
            h('span.c', cell(p, curQ)),
            h('span.row', h('a.btn.btn-sm', { href: `#/hr/semestre/${p.id}` }, 'Check di luglio'), h('a.btn.btn-sm', { href: `#/hr/valutazione/${p.id}` }, 'Valutazione')),
            d.admin ? h('button.hk-icon', { type: 'button', title: 'Ruolo, responsabile e team', 'aria-label': 'Modifica ruolo e responsabile', on: { click: () => assign(p) } }, icon('pencil', { size: 14 })) : null))]),
        h('p.muted.small', { style: { marginTop: '10px' } }, "Verde ≥ 90%, giallo 70–89%, rosso sotto il 70%: raggiungimento di oggi degli obiettivi. Le revisioni trimestrali non ci sono più: c'è un solo check, a luglio.")));
  }
  draw();
}

// ═══ Mansionario ═══════════════════════════════════════════════════════════════════════════════
async function mansionarioPage(container, roleId) {
  const roles = await get('/api/pm/admin/roles');
  let filter = 'all';
  const sel = roles.find(r => r.id === roleId) || roles.find(r => r.status === 'review') || roles[0];
  const listBox = h('section.hk-card.pm-roles');
  const detail = h('div');
  fill(container, head('Mansionario generale', h('div.row', h('span.muted.small', 'La persona propone, l’amministratore conferma o modifica, la scheda mostra la versione confermata.'),
    h('button.btn', { type: 'button', on: { click: async () => { const r = await post('/api/pm/admin/roles', {}); location.hash = `#/strategy/mansionario/${r.id}`; } } }, icon('plus', { size: 16 }), 'Nuovo ruolo'))),
  h('div.pm-mans', listBox, detail));

  function drawList() {
    const count = st => roles.filter(r => st === 'all' || r.status === st).length;
    fill(listBox,
      h('div.row.wrap.pm-filters', [['all', 'Tutti'], ['review', 'Da rivedere'], ['confirmed', 'Confermati'], ['missing', 'Da compilare']].map(([k, l]) =>
        h('button.hk-chip', { type: 'button', class: filter === k ? 'on' : '', on: { click: () => { filter = k; drawList(); } } }, `${l} · ${count(k)}`))),
      roles.filter(r => filter === 'all' || r.status === filter).map(r => h('a.pm-roleitem', { href: `#/strategy/mansionario/${r.id}`, class: r.id === sel?.id ? 'on' : '' },
        h('span', h('strong', r.title), h('small', [r.area, r.holders.map(x => x.name).join(', ')].filter(Boolean).join(' · ') || '—')),
        h('span.hk-status', { class: ROLE_ST[r.status][1] }, ROLE_ST[r.status][0]))));
  }
  function drawDetail() {
    if (!sel) return fill(detail, h('div.card.empty', 'Nessun ruolo.'));
    const pr = sel.proposal;
    const base = pr || sel;
    const input = (val, attrs = {}) => h('input.hk-in', { value: val ?? '', ...attrs });
    const f = {
      title: input(base.title, { class: 'strong' }), area: input(base.area), reports_to: input(base.reports_to), coordinates: input(base.coordinates ?? 0, { type: 'number', min: 0 }),
      interfaces: input((base.interfaces || []).join(', ')), description: h('textarea.hk-in', { rows: 7 }, base.description || ''),
      resp: [0, 1, 2, 3, 4].map(i => input((base.responsibilities || [])[i] || '', { placeholder: `Responsabilità ${i + 1}` })),
      hard: skillPicker({ selected: base.hard_skills || [], kind: 'hard', canAdd: true }), // ALM2-143: dal catalogo (l'amministratore può aggiungere)
    };
    const sideBySide = (label, proposed, current, editor) => h('div.pm-compare', h('span.pm-lbl', label),
      pr ? h('div.pm-old', h('small', 'Proposta'), h('div', proposed || '—')) : null,
      h('div.pm-new', h('small', pr ? 'Versione del mansionario (modificabile)' : 'Versione del mansionario'), editor),
      pr && current && current !== proposed ? h('div.pm-cur', h('small', 'In vigore oggi'), h('div', current)) : null);
    fill(detail, h('section.hk-card.pm-roledetail',
      h('div.row.spread',
        h('div', h('div.hk-eyebrow', sel.area || 'Ruolo'), h('h2', { style: { margin: '2px 0' } }, sel.title),
          h('span.muted.small', pr ? `${sel.proposed_at ? `Proposta di ${userById(sel.proposed_by)?.name || 'un collaboratore'} del ${itDate(sel.proposed_at)}` : 'Proposta in attesa di conferma'}${sel.confirmed_at ? ` · in vigore la versione del ${itDate(sel.confirmed_at)}` : ''}`
            : sel.confirmed_at ? `Confermato il ${itDate(sel.confirmed_at)}` : 'Ancora da compilare'),
          h('div.pm-chips', sel.holders.map(x => h('a.pm-chip', { href: `#/strategy/scheda/${x.id}` }, x.name)))),
        h('div.row',
          h('button.btn', { type: 'button', on: { click: async () => { if (await confirmDialog(`Eliminare il ruolo «${sel.title}»? Chi lo ha resta senza ruolo.`, { ok: 'Elimina', danger: true })) { await del(`/api/pm/admin/roles/${sel.id}`); location.hash = '#/strategy/mansionario'; } } } }, 'Elimina'),
          h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
            await post(`/api/pm/admin/roles/${sel.id}/confirm`, {
              title: f.title.value, area: f.area.value, reports_to: f.reports_to.value, coordinates: Number(f.coordinates.value || 0),
              interfaces: f.interfaces.value.split(',').map(s => s.trim()).filter(Boolean), description: f.description.value,
              responsibilities: f.resp.map(i => i.value.trim()).filter(Boolean), hard_skills: f.hard.selected,
            });
            toast('Ruolo confermato: ora è nella scheda di chi lo ha'); mansionarioPage(container, sel.id);
          } } }, 'Conferma e pubblica nel profilo'))),
      h('div.pm-grid4', h('label.hk-fact', h('span', 'Ruolo'), f.title), h('label.hk-fact', h('span', 'Area'), f.area), h('label.hk-fact', h('span', 'A chi risponde'), f.reports_to), h('label.hk-fact', h('span', 'Persone coordinate'), f.coordinates)),
      h('label.hk-fact', h('span', 'Con chi si interfaccia (separati da virgola)'), f.interfaces),
      sideBySide('Io sono responsabile di…', pr?.description, sel.description, f.description),
      h('div.pm-compare', h('span.pm-lbl', 'Le 5 responsabilità principali'),
        f.resp.map((inp, i) => h('div.pm-resprow', h('span.hk-num', String(i + 1)),
          pr ? h('span.pm-was', { class: (pr.responsibilities || [])[i] === (sel.responsibilities || [])[i] ? 'same' : 'diff' }, (sel.responsibilities || [])[i] ? `In vigore: ${(sel.responsibilities || [])[i]}` : 'Nuova') : null,
          inp))),
      h('div.hk-fact', h('span', 'Hard skills del ruolo · dal catalogo delle competenze'), f.hard)));
  }
  drawList();
  drawDetail();
}
