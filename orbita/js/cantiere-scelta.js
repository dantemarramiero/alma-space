// ALM2-219 «Quale cantiere» (canvas operai, tavole 24–26, approvate da Dante il 21/12/2026).
// Da quando BOSS manda tutti i cantieri l'elenco a pillole non si usa più: in cima la barra «Cerca il cantiere»,
// sotto il cantiere scelto (di solito l'ultimo dove hai pubblicato). Cercando, i cantieri compaiono mentre scrivi.
// Lo usano Racconta, «Scegli il cantiere» dopo Pubblica, la foto veloce del diario e il Nuovo post.
import { h, fill } from './ui.js';
import { icon } from './icons.js';
import { sheet } from './app2.js';

const ic = (name, size = 20) => icon(name, { size });
const MAX = 20;

// nomi come arrivano da BOSS («AQ_beni_culturali_lotto2_Aquila_COD2885», «.0 aggregato_Brittoli_COD2735»):
// trattini bassi → spazi, il codice COD va sotto in piccolo
export function nomeCantiere(c) {
  let n = String(c?.name || '').trim();
  let cod = '';
  n = n.replace(/(?:[\s_-]+|^)COD\s*(\d+)(?:\.0)?\s*$/i, (_, d) => { cod = `COD${d}`; return ''; });
  n = n.replace(/^[.\d\s]+(?=[A-Za-z])/, '').replace(/\.0$/, '').replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return { title: n || String(c?.name || ''), code: cod || String(c?.code || '') };
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[_.\-]+/g, ' ').toLowerCase();
const giorno = iso => {
  const d = new Date(iso);
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
  const diff = Math.round((oggi - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  return diff <= 0 ? 'oggi' : diff === 1 ? 'ieri' : d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
};
const distanza = m => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
function sotto(c, { ultimo } = {}) {
  const { code } = nomeCantiere(c);
  const bits = [];
  if (c.id === ultimo) bits.push('Il tuo ultimo cantiere');
  if (c.my_last_at) bits.push(`${c.id === ultimo ? 'pubblicato' : 'Hai pubblicato'} ${giorno(c.my_last_at)}`);
  else if (c.distance != null) bits.push(c.distance <= 500 ? `Sei qui · ${distanza(c.distance)}` : distanza(c.distance));
  if (code && bits.length < 2) bits.push(code);
  return bits.join(' · ');
}

// il cantiere da proporre già scelto: quello del link, poi l'ultimo dove ho pubblicato, poi dove sono (GPS), poi la mia squadra
export function cantiereIniziale(cantieri, { fromLink = null, ultimo = null, here = null } = {}) {
  const has = id => id && cantieri.some(c => c.id === id);
  return [fromLink, ultimo, here, cantieri.find(c => c.mine)?.id].find(has) || null;
}

// la finestra di ricerca (tavole 25 e 26)
export function scegliCantiere({ cantieri, value = null, ultimo = null, nessuno = true, onPick }) {
  const inp = h('input.cs-in', { type: 'search', placeholder: 'Nome, paese o codice', 'aria-label': 'Cerca il cantiere', autocomplete: 'off', enterkeyhint: 'search' });
  const out = h('div.cs-out');
  let close = () => {};
  const pick = c => () => { close(); onPick(c); };
  // la parte scritta in grassetto arancione nel nome (tavola 26)
  const evidenzia = (title, q) => {
    const w = q.split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length)[0];
    const i = w ? norm(title).indexOf(w) : -1;
    return i < 0 ? title : [title.slice(0, i), h('mark.cs-hit', title.slice(i, i + w.length)), title.slice(i + w.length)];
  };
  const row = (c, ico, cls, q = '') => {
    const { title } = nomeCantiere(c);
    return h('button.cs-row', { type: 'button', on: { click: pick(c) } },
      h('span.cs-ico', { class: cls }, ic(ico, 20)),
      h('span.cs-t', h('strong', q ? evidenzia(title, q) : title), h('small', sotto(c, { ultimo }))),
      c.id === value ? h('span.cs-ok', ic('check', 16)) : null);
  };
  const box = (k, rows) => rows.length ? h('div.cs-sec', h('span.cs-k', k), h('div.cs-list', rows)) : null;
  const draw = () => {
    const q = norm(inp.value).trim();
    if (!q) {
      const miei = cantieri.filter(c => c.my_last_at).sort((a, b) => new Date(b.my_last_at) - new Date(a.my_last_at)).slice(0, 3);
      const vicini = cantieri.filter(c => c.distance != null && !miei.includes(c)).sort((a, b) => a.distance - b.distance).slice(0, 3);
      const squadra = miei.length + vicini.length ? [] : cantieri.filter(c => c.mine).slice(0, 3);
      fill(out,
        box('I TUOI ULTIMI CANTIERI', miei.map(c => row(c, 'clock', 'or'))),
        box('QUI VICINO', vicini.map(c => row(c, 'map-pin', 'bl'))),
        box('LA TUA SQUADRA', squadra.map(c => row(c, 'hard-hat', 'or'))),
        h('p.cs-note', cantieri.length ? 'Tutti gli altri cantieri si trovano scrivendo.' : 'Non ci sono ancora cantieri aperti: arrivano da BOSS.'),
        nessuno ? h('button.cs-none', { type: 'button', on: { click: pick(null) } }, value ? 'Nessun cantiere' : h('span', ic('check', 16), 'Nessun cantiere')) : null);
      return;
    }
    const words = q.split(/\s+/);
    const found = cantieri.filter(c => { const t = norm(`${c.name} ${c.code || ''} ${c.address || ''} ${c.client || ''}`); return words.every(w => t.includes(w)); })
      .sort((a, b) => (b.my_last_at ? 1 : 0) - (a.my_last_at ? 1 : 0) || Number(b.mine) - Number(a.mine) || (a.distance ?? 1e12) - (b.distance ?? 1e12));
    fill(out, found.length
      ? box(found.length === 1 ? '1 CANTIERE' : found.length > MAX ? `${found.length} CANTIERI · I PRIMI ${MAX}` : `${found.length} CANTIERI`, found.slice(0, MAX).map(c => row(c, 'hard-hat', 'gy', q)))
      : h('p.cs-note', 'Nessun cantiere con questo nome o codice.'));
  };
  inp.addEventListener('input', draw);
  draw();
  close = sheet(h('div.op-sheet.cs-sheet',
    h('div.a3-sheet-head', h('h2', 'Quale cantiere'), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))),
    h('label.cs-search', ic('search', 20), inp),
    out), { label: 'Quale cantiere', tall: true });
  setTimeout(() => inp.focus(), 60);
  return close;
}

// il campo nella pagina (tavola 24): barra Cerca + cantiere scelto
export function campoCantiere({ cantieri, value = null, ultimo = null, nessuno = true, onChange }) {
  const st = { value };
  const el = h('div.cs-field');
  const open = () => scegliCantiere({ cantieri, value: st.value, ultimo, nessuno, onPick: c => { st.value = c?.id || null; draw(); onChange?.(st.value, c); } });
  const draw = () => {
    const c = cantieri.find(x => x.id === st.value);
    fill(el,
      h('button.cs-bar', { type: 'button', on: { click: open } }, ic('search', 20), h('span', 'Cerca il cantiere (nome o codice)')),
      c ? h('button.cs-sel', { type: 'button', on: { click: open }, 'aria-label': `Cantiere scelto: ${nomeCantiere(c).title}. Tocca per cambiarlo` },
        h('span.cs-ico.or', ic('hard-hat', 22)),
        h('span.cs-t', h('strong', nomeCantiere(c).title), h('small', sotto(c, { ultimo }) || nomeCantiere(c).code)),
        h('span.cs-ok', ic('check', 16)))
        : h('p.cs-empty', cantieri.length ? 'Nessun cantiere scelto' : 'Non ci sono ancora cantieri aperti: arrivano da BOSS.'));
  };
  draw();
  return { el, get value() { return st.value; }, set(id) { st.value = id; draw(); } };
}
