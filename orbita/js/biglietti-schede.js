// Foto del biglietto → scheda già compilata → «Salva nel CRM» (ALM2-111, canvas approvato da Dante il 29/11/2026).
// Senza chat: la foto va a POST /api/alma/biglietti/leggi, che torna una scheda per biglietto con cosa succede al
// salvataggio (persona già presente, azienda nel CRM o nuova). Si corregge toccando una riga; si salva con
// POST /api/biglietti/salva e per 10 minuti c'è «Annulla». La usano il telefono (app3.js) e Contatti › Biglietti.
import { h, fill, toast } from './ui.js';
import { post } from './api.js';
import { ic } from './crm-v2.js';

export const PLACES = ['Fiera', 'Cantiere', 'Riunione', 'Gara'];

// «Dove vi siete conosciuti» resta per i biglietti dopo (alla fiera si tocca una volta sola), fino a fine giornata
const DOVE_KEY = 'alma.biglietti.dove';
const today = () => new Date().toLocaleDateString('sv-SE');
export function savedDove() {
  try { const d = JSON.parse(localStorage.getItem(DOVE_KEY) || 'null'); return d && d.day === today() ? d.v : ''; } catch { return ''; }
}
export function saveDove(v) {
  try { localStorage.setItem(DOVE_KEY, JSON.stringify({ day: today(), v: v || '' })); } catch { /* niente memoria: pazienza */ }
}
// quanti biglietti salvati oggi (il contatore in alto nella fotocamera)
const COUNT_KEY = 'alma.biglietti.salvati';
export function savedToday() {
  try { const d = JSON.parse(localStorage.getItem(COUNT_KEY) || 'null'); return d && d.day === today() ? d.n : 0; } catch { return 0; }
}
function countSaved() {
  try { localStorage.setItem(COUNT_KEY, JSON.stringify({ day: today(), n: savedToday() + 1 })); } catch { /* idem */ }
}

// foto → data: JPEG al massimo 1600 px (la CSP della pagina non permette blob:)
export function shrink(src, w, hgt) {
  const k = Math.min(1, 1600 / Math.max(w, hgt));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * k); cv.height = Math.round(hgt * k);
  cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.85);
}
export const fileToData = f => new Promise((ok, ko) => {
  const fr = new FileReader();
  fr.onerror = ko;
  fr.onload = () => {
    const img = new Image();
    img.onload = () => ok(shrink(img, img.naturalWidth, img.naturalHeight));
    img.onerror = ko;
    img.src = fr.result;
  };
  fr.readAsDataURL(f);
});

export const leggi = (images, dove) => post('/api/alma/biglietti/leggi', { images, dove: dove || '' });

// lo scheletro mentre Alma legge (2-3 secondi)
export function skeleton() {
  return h('div.bq-card.bq-skel', { 'aria-busy': 'true', 'aria-label': 'Alma sta leggendo il biglietto' },
    h('div.bq-kick', ic('sparkles', 14), 'ALMA STA LEGGENDO'),
    h('span.bq-sk', { style: { width: '70%', height: '22px' } }),
    h('div.bq-rows', ['Ruolo', 'Azienda', 'Cellulare', 'Email'].map((l, n) => h('div.bq-row', h('small', l), h('span.bq-sk', { style: { width: `${[55, 65, 45, 70][n]}%` } })))));
}

// «Marco Ferri è nel CRM · Annulla» per 10 minuti
export function toastSalvato(r, { onUndone } = {}) {
  const undo = h('button.bq-toast-undo', { type: 'button', on: { click: async () => {
    undo.disabled = true;
    const ok = await post('/api/biglietti/annulla', { token: r.token }).then(() => true).catch(() => false);
    if (ok) { toast('Annullato: il contatto non è più nel CRM'); onUndone?.(); }
  } } }, 'Annulla');
  toast(h('span.bq-toast', h('span', r.message || 'Salvato nel CRM', r.richiamo ? ' · ti ricordo di richiamarlo tra 7 giorni' : ''), r.link ? h('a.bq-toast-link', { href: r.link }, 'Apri') : null, undo), 'ok', 10000);
  if (r.richiamo_mancato) toast('Il promemoria «richiamare» serve un\'azienda: aggiungilo dalla scheda.', 'err');
}

const ROWS = [['qualifica', 'Ruolo'], ['azienda', 'Azienda'], ['cellulare', 'Cellulare'], ['email', 'Email'], ['telefono', 'Telefono']];
const EDIT = [['titolo', 'Titolo', 'Ing.'], ['nome', 'Nome', ''], ['cognome', 'Cognome', ''], ['qualifica', 'Ruolo', 'es. Direttore tecnico'], ['azienda', 'Azienda', 'Nome dell\'azienda o ente'],
  ['cellulare', 'Cellulare', '333…', 'tel'], ['email', 'Email', 'nome@…', 'email'], ['telefono', 'Telefono ufficio', 'Non c\'era sul biglietto', 'tel']];
const KICK = { contatto: 'NUOVO CONTATTO', nuova: 'NUOVO CONTATTO E AZIENDA', aggiorna: 'GIÀ NEL CRM · AGGIORNO' };

// Una scheda. card = { dati, preview } dal server. opts: { thumb, dove: () => string, doveField, onSaved, onDiscard }
export function schedaBiglietto(card, opts = {}) {
  const st = { dati: { ...card.dati }, preview: card.preview || {}, scelta: null, editing: false, busy: false, richiama: false, dove: opts.doveField ? (opts.dove?.() || '') : null };
  const incerti = new Set(st.dati.incerti || []);
  const el = h('article.bq-card');
  const doveOf = () => (st.dove !== null ? st.dove : (opts.dove?.() || ''));

  async function refresh() {
    st.busy = true; draw();
    const p = await post('/api/biglietti/anteprima', { dati: st.dati, dove: doveOf(), scelta: st.scelta }, { quiet: true }).catch(e => ({ blocked: e.message }));
    st.preview = p; st.busy = false; draw();
    opts.onChange?.();
  }
  const ready = () => !st.busy && !st.preview.choices && !st.preview.blocked;
  async function save() {
    if (st.busy) return false;
    st.busy = true; draw();
    const r = await post('/api/biglietti/salva', { dati: st.dati, dove: doveOf(), scelta: st.scelta, richiama: st.richiama }).catch(() => null);
    st.busy = false;
    if (!r) { draw(); return false; }
    countSaved();
    el.classList.add('bq-gone');
    opts.onSaved?.(r, el);
    return true;
  }
  el.save = () => (ready() ? save() : Promise.resolve(false));
  el.isReady = ready;

  const name = () => {
    const first = [st.dati.titolo, st.dati.nome].filter(Boolean).join(' ');
    return h('h3.bq-name', first ? `${first} ` : '', h('b', st.dati.cognome || (first ? '' : st.dati.email || 'Senza nome')));
  };
  const companyPill = () => {
    const c = st.preview.company;
    if (!c) return null;
    if (c.stato === 'crm') return h('span.bq-pill.is-blue', 'già nel CRM');
    if (c.stato === 'nuova') return h('span.bq-pill.is-or', 'nuova · lead');
    return null;
  };
  const warnMark = () => h('span.bq-warn', h('i', { 'aria-hidden': 'true' }, '!'), 'Controlla');
  const startEdit = key => { st.editing = true; draw(); el.querySelector(`[data-k="${key}"]`)?.focus(); };

  function viewRows() {
    const p = st.preview;
    if (p.mode === 'aggiorna') {
      // persona già presente: solo cosa cambia (vecchio barrato, nuovo in grassetto)
      return h('div.bq-rows', (p.fields || []).filter(([k]) => k !== 'Persona').map(([k, v]) => {
        const [old, now] = String(v).split(' → ');
        return h('div.bq-row.bq-diff', h('small', now !== undefined ? `${k} · nuovo` : k),
          now !== undefined ? h('strong', h('s', old), ' ', h('b', now)) : h('strong', v));
      }));
    }
    return h('div.bq-rows', ROWS.map(([k, label]) => {
      const val = st.dati[k];
      const warn = val && incerti.has(k);
      return h('button.bq-row', { type: 'button', class: [warn ? 'is-warn' : '', val ? '' : 'is-empty'].join(' '), 'aria-label': `${label}: ${val || 'aggiungi'}. Tocca per correggere`, on: { click: () => startEdit(k) } },
        h('small', label), h('strong', val || 'Aggiungi'),
        k === 'azienda' && val ? companyPill() : warn ? warnMark() : h('span.bq-pen', ic(val ? 'pencil' : 'plus', 15)));
    }));
  }
  function editRows() {
    const input = ([k, label, ph, type]) => {
      const inp = h('input.input', { type: type || 'text', value: st.dati[k] || '', placeholder: ph, 'data-k': k, 'aria-label': label,
        class: incerti.has(k) ? 'is-warn' : '',
        on: { input: () => { st.dati[k] = inp.value.trim(); if (k === 'azienda') st.scelta = null; incerti.delete(k); } } });
      return h('label.bq-f', { class: `k-${k}` }, h('span', label, incerti.has(k) ? h('i.bq-warn-i', { 'aria-hidden': 'true' }, '!') : null), inp);
    };
    return h('div.bq-edit', h('div.bq-edit-name', EDIT.slice(0, 3).map(input)), EDIT.slice(3).map(input),
      h('button.btn.btn-sm.bq-done', { type: 'button', on: { click: () => { st.editing = false; refresh(); } } }, ic('check', 14), 'Fatto'));
  }
  function choiceBox() {
    const c = st.preview.choices;
    return h('div.bq-choice', h('p', c.question), h('div.bq-choice-b', c.options.map(o => h('button.btn.btn-sm', { type: 'button', on: { click: () => { st.scelta = o.input; refresh(); } } },
      o.label, o.sub ? h('small', ` · ${o.sub}`) : null))));
  }

  function draw() {
    const p = st.preview;
    const kick = p.blocked ? 'GIÀ NEL CRM' : KICK[p.mode] || 'NUOVO CONTATTO';
    const primary = p.mode === 'aggiorna' ? 'Aggiorna' : 'Salva nel CRM';
    fill(el,
      h('header.bq-head',
        opts.thumb ? h('img.bq-thumb', { src: opts.thumb, alt: 'Foto del biglietto' }) : h('span.bq-thumb.bq-thumb-blank', ic('id-card', 18)),
        h('div.bq-head-t', h('span.bq-kick', { class: p.mode === 'aggiorna' || p.blocked ? 'is-blue' : '' }, kick), name()),
        st.editing ? null : h('button.bq-round', { type: 'button', 'aria-label': 'Correggi i dati', on: { click: () => startEdit('nome') } }, ic('pencil', 16))),
      st.editing ? editRows() : viewRows(),
      !st.editing && p.choices ? choiceBox() : null,
      !st.editing && p.blocked ? h('p.bq-note', p.blocked) : null,
      !st.editing ? (p.warnings || []).map(w => h('p.bq-note', w)) : null,
      st.dove !== null ? h('label.bq-f', h('span', 'Dove vi siete conosciuti'), h('input.input', { type: 'text', value: st.dove, placeholder: 'es. Fiera SAIE Bologna', on: { input: e => { st.dove = e.target.value; } } })) : null,
      st.dove === null && opts.doveSlot ? opts.doveSlot() : null, // telefono: i bottoni Fiera/Cantiere… dentro la scheda, come nel canvas
      p.blocked ? null : h('label.bq-check', h('span', 'Ricordami di richiamarlo tra una settimana'),
        h('input', { type: 'checkbox', checked: st.richiama, on: { change: e => { st.richiama = e.target.checked; } } })),
      h('div.bq-acts',
        h('button.btn.bq-skip', { type: 'button', disabled: st.busy, on: { click: () => { el.classList.add('bq-gone'); opts.onDiscard?.(el); } } }, p.blocked ? 'Va bene, scarta' : p.mode === 'aggiorna' ? 'Lascia così' : 'Scarta'),
        p.blocked ? null : h('button.btn.btn-primary.bq-save', { type: 'button', disabled: st.busy || Boolean(p.choices), on: { click: save } },
          st.busy ? 'Un attimo…' : [ic('check', 16), primary])));
  }
  draw();
  return el;
}

// L'elenco delle schede di una foto, con «Salva i N pronti» quando sono più di una.
export function schedeList(cards, { thumbs = [], dove, doveField = false, doveSlot, onEmpty, onSaved } = {}) {
  const list = h('div.bq-list');
  const all = h('div.bq-all');
  const left = () => [...list.querySelectorAll('.bq-card:not(.bq-gone)')];
  const after = (r, el) => {
    if (r) { toastSalvato(r); onSaved?.(r); }
    el.remove();
    drawAll();
    if (!left().length) onEmpty?.();
  };
  function drawAll() {
    const ready = left().filter(c => c.isReady());
    fill(all, left().length > 1 && ready.length ? h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      for (const c of ready) await c.save(); // uno alla volta: i doppioni tra loro si vedono
    } } }, ic('check', 16), ready.length === left().length ? `Salva tutti e ${ready.length}` : `Salva i ${ready.length} pronti`) : null);
  }
  cards.forEach((c, n) => list.append(schedaBiglietto(c, { thumb: thumbs[Math.min(n, thumbs.length - 1)], dove, doveField, doveSlot, onSaved: after, onDiscard: el => after(null, el), onChange: () => drawAll() })));
  drawAll();
  return h('div.bq-wrap', cards.length > 1 ? h('div.bq-kick', `${cards.length} BIGLIETTI NELLA FOTO`) : null, list, all);
}
