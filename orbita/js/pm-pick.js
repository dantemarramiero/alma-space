// ALM2-143 · tendine di Alma Strategy (canvas «Tendine negli obiettivi», approvato da Dante l'08/12/2026):
// - pickMenu: un pulsante che apre l'elenco delle scelte (pallino colorato, nome, riga sotto); sul telefono è un
//   foglio dal basso. Usata per responsabilità e pilastro dell'obiettivo.
// - skillPicker: competenze scelte dal catalogo unico (chip con ✕ + ricerca); amministratori e HR possono aggiungere
//   una parola nuova al catalogo direttamente da qui.
import { h, fill } from './ui.js';
import { get } from './api.js';
import { icon } from './icons.js';

let openOne = null; // una tendina aperta alla volta
function closeOpen() { if (openOne) { const f = openOne; openOne = null; f(); } }
document.addEventListener('mousedown', e => { if (openOne && !e.target.closest?.('.pk-on')) closeOpen(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openOne) closeOpen(); });
addEventListener('hashchange', closeOpen);

const dot = color => (color ? h('i.pk-dot', { style: { background: color } }) : null);

// options: [{ value, label, sub, color }]; value: quella scelta (o null); warn: nessuna scelta ma qualcosa da fare
export function pickMenu({ label, options, value, placeholder = 'Scegli…', disabled = false, warn = false, header = '', footer = '', title = '', onPick }) {
  const cur = options.find(o => String(o.value) === String(value)) || null;
  const box = h('div.pk');
  const btn = h('button.pk-btn', { type: 'button', disabled, class: !cur && warn ? 'pk-warn' : '', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label,
    on: { click: () => (box.classList.contains('pk-on') ? closeOpen() : open()) } },
  cur ? dot(cur.color) : null, h('span.pk-val', { class: cur ? '' : 'pk-ph' }, cur ? cur.label : placeholder), icon('chevron-down', { size: 16 }));
  box.append(btn);
  function open() {
    closeOpen();
    const list = h('div.pk-list', { role: 'listbox', 'aria-label': label },
      h('div.pk-sheettitle', title || label),
      header ? h('div.pk-note', header) : null,
      options.map(o => h('button.pk-opt', { type: 'button', role: 'option', 'aria-selected': String(cur?.value === o.value), class: cur?.value === o.value ? 'on' : '',
        on: { click: async () => { closeOpen(); if (cur?.value !== o.value) await onPick(o.value); } } },
      dot(o.color), h('span.pk-otext', h('span.pk-olabel', o.label), o.sub ? h('small', o.sub) : null), cur?.value === o.value ? icon('check', { size: 16 }) : null)),
      footer ? h('div.pk-note.pk-foot', footer) : null);
    const back = h('div.pk-back', { on: { click: closeOpen } });
    box.classList.add('pk-on');
    btn.setAttribute('aria-expanded', 'true');
    box.append(back, list);
    (list.querySelector('.pk-opt.on') || list.querySelector('.pk-opt'))?.focus();
    openOne = () => { box.classList.remove('pk-on'); btn.setAttribute('aria-expanded', 'false'); back.remove(); list.remove(); };
  }
  return box;
}

// ── catalogo delle competenze ────────────────────────────────────────────────────────────────
let catalogP = null;
export const skillCatalog = (fresh = false) => { if (fresh || !catalogP) catalogP = get('/api/pm/skills', { quiet: true }).catch(() => { catalogP = null; return { skills: [] }; }); return catalogP; };
export const forgetCatalog = () => { catalogP = null; };

// selected: parole scelte; kind: 'hard' | 'soft'; canAdd: amministratori e HR (la parola nuova entra nel catalogo al salvataggio)
// Restituisce l'elemento; el.selected è sempre l'elenco aggiornato.
export function skillPicker({ selected = [], kind = 'hard', canAdd = false, onChange = () => {}, label = 'Cerca nel catalogo' }) {
  const chosen = [...selected];
  const el = h('div.pk-skills');
  el.selected = chosen;
  const chips = h('div.pk-chips');
  const results = h('div.pk-results', { role: 'listbox', 'aria-label': 'Competenze del catalogo' });
  const input = h('input.hk-in.pk-search', { type: 'search', placeholder: label, 'aria-label': label, on: { input: () => draw(), focus: () => draw(), keydown: e => {
    if (e.key === 'Enter') { e.preventDefault(); results.querySelector('.pk-opt')?.click(); }
  } } });
  const wrap = h('label.pk-searchrow', icon('search', { size: 15 }), input);
  el.append(chips, wrap, results);
  const changed = () => { el.selected = chosen; onChange([...chosen]); drawChips(); draw(); };
  const drawChips = () => fill(chips, chosen.length ? chosen.map(s => h('span.pm-chip.pk-chip', { class: kind === 'hard' ? 'pm-hs' : 'pm-ss' }, s,
    h('button.pk-x', { type: 'button', 'aria-label': `Togli ${s}`, on: { click: () => { chosen.splice(chosen.indexOf(s), 1); changed(); } } }, icon('x', { size: 12 })))) : h('span.muted.small', 'Nessuna competenza scelta'));
  async function draw() {
    const q = input.value.trim().toLowerCase();
    if (document.activeElement !== input && !q) return fill(results);
    const all = (await skillCatalog()).skills.filter(s => s.kind === kind && !s.archived_at);
    const taken = new Set(chosen.map(x => x.toLowerCase()));
    const hits = all.filter(s => !taken.has(s.name.toLowerCase()) && (!q || s.name.toLowerCase().includes(q))).slice(0, 8);
    const exact = all.some(s => s.name.toLowerCase() === q) || taken.has(q);
    const mark = name => { if (!q) return name; const i = name.toLowerCase().indexOf(q); return [name.slice(0, i), h('b', name.slice(i, i + q.length)), name.slice(i + q.length)]; };
    fill(results,
      hits.map(s => h('button.pk-opt', { type: 'button', role: 'option', on: { mousedown: e => e.preventDefault(), click: () => { chosen.push(s.name); input.value = ''; changed(); } } },
        h('span.pk-box'), h('span.pk-otext', h('span.pk-olabel', mark(s.name)), s.description ? h('small', s.description) : null))),
      q && !exact ? (canAdd
        ? h('button.pk-opt.pk-add', { type: 'button', on: { mousedown: e => e.preventDefault(), click: () => { chosen.push(input.value.trim()); input.value = ''; changed(); } } }, icon('plus', { size: 14 }), `Aggiungi «${input.value.trim()}» al catalogo`)
        : h('div.pk-note', 'Non la trovi? Chiedila al team HR: il catalogo lo curano loro.')) : null,
      !hits.length && !q ? h('div.pk-note', 'Tutte le competenze del catalogo sono già scelte.') : null);
  }
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) fill(results); }, 150));
  drawChips();
  return el;
}
