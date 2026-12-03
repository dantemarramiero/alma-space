// ALM2-135 · Riquadro «Certificazioni» della scheda azienda e finestra «Aggiungi una certificazione»
// (canvas 1ZCkJY9ZN7iwL7uXvXubk8, tavole C1 e C2, approvate da Dante il 03/12/2026).
// «verificata» = documento approvato nella qualifica HQSE (sola lettura); «dichiarata» = aggiunta a mano senza PDF;
// «con documento» = a mano con il PDF; «scaduta» in rosso con «Chiedi»; in arancio quelle che scadono entro 30 giorni.
import { h, fill, toast, confirmDialog } from './ui.js';
import { api, get, post, del } from './api.js';
import { ic, pill, cvModal } from './crm-v2.js';

const FILE_MAX = 20 * 1024 * 1024;
const day = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('it-IT') : '');
const STATE = { verificata: ['verificata', 'gr'], dichiarata: ['dichiarata', ''], con_documento: ['con documento', 'bl'], scaduta: ['scaduta', 'rd'] };
let catalog = null;
const loadCatalog = async () => (catalog ||= (await get('/api/crm/certificazioni/catalogo')).catalogo);

// pillole brevi per gli elenchi e la testata: [{ label, state, soon }]
export function certPills(certs, { max = 3 } = {}) {
  const ok = (certs || []).filter(c => c.state !== 'scaduta');
  if (!ok.length) return null;
  const one = c => pill(c.soon ? `${c.label} · scade presto` : c.state === 'dichiarata' ? `${c.label} · dichiarata` : c.label,
    c.soon ? 'or' : c.state === 'verificata' ? 'gr' : '', { title: c.source === 'hqse' ? 'Verificata nella qualifica HQSE' : 'Aggiunta da un collega' });
  return [...ok.slice(0, max).map(one), ok.length > max ? pill(`+${ok.length - max}`, '', { title: ok.slice(max).map(c => c.label).join(', ') }) : null];
}

// s = scheda; refresh = ridisegna la scheda (anche la testata)
export async function certCard(s, { refresh }) {
  const box = h('section.cv-card.pad.cert-card');
  const ref = (s.contacts || []).find(x => !x.date_to && x.email && x.is_primary) || (s.contacts || []).find(x => !x.date_to && x.email);
  const askTo = ref?.email || s.email || '';
  const askMail = c => `mailto:${askTo}?subject=${encodeURIComponent(`Rinnovo certificazione ${c.label}`)}&body=${encodeURIComponent(
    `Buongiorno,\n\nper il nostro albo fornitori ci servirebbe il certificato ${c.label} rinnovato${c.valid_until ? ` (quello che abbiamo ${c.state === 'scaduta' ? 'è scaduto' : 'scade'} il ${day(c.valid_until)})` : ''}.\nPotete mandarcelo in PDF?\n\nGrazie`)}`;
  const draw = async () => {
    const { certificazioni: list } = await get(`/api/crm/subjects/${s.id}/certificazioni`, { quiet: true }).catch(() => ({ certificazioni: [] }));
    const head = h('div.cv-row.cert-head', h('span.soa-ico', ic('badge-check', 16)), h('span.cv-t5.soa-title', 'Certificazioni'), h('span.cv-grow'),
      h('button.btn.btn-sm.cert-add', { type: 'button', on: { click: () => addDialog(s, () => { draw(); refresh?.(); }) } }, ic('plus', 14), 'Aggiungi'));
    const row = c => {
      const [label, tone] = STATE[c.state] || [c.state, ''];
      const when = c.valid_until ? (c.state === 'scaduta' ? `il ${day(c.valid_until)} · chiedi il rinnovo` : `fino al ${day(c.valid_until)}`) : 'senza scadenza';
      const meta = [when, c.issuer, c.source === 'manuale' && c.created_by_name ? `aggiunta da ${c.created_by_name}` : ''].filter(Boolean).join(' · ');
      const fileUrl = c.has_file ? (c.source === 'hqse' ? `/api/crm/certificazioni/hqse/${c.ref_id}/file` : `/api/crm/certificazioni/${c.ref_id}/file`) : null;
      return h('div.cert-row', { class: c.state === 'scaduta' ? 'off' : '' },
        h('b.cert-name', c.label),
        pill(c.soon ? `scade il ${day(c.valid_until)}` : label, c.soon ? 'or' : tone),
        h('span.cert-meta', meta),
        // tavola C1: «Chiedi» sulle scadute e su quelle in scadenza = email pronta al referente per il certificato rinnovato
        (c.state === 'scaduta' || c.soon) && askTo ? h('a.cv-small', { href: askMail(c), title: `Scrivi a ${askTo} per il certificato rinnovato` }, 'Chiedi') : null,
        fileUrl ? h('a.cv-small', { href: fileUrl, target: '_blank', rel: 'noopener' }, 'PDF')
          : c.source === 'manuale' && c.can_delete ? h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => pickFile(c.ref_id, draw) } }, 'Allega') : null,
        c.can_delete ? h('button.cv-lnk.cert-del', { type: 'button', 'aria-label': `Togli ${c.label}`, title: 'Togli', on: { click: async () => {
          if (!(await confirmDialog(`Togliere ${c.label} da «${s.name}»?`, { ok: 'Togli', danger: true }))) return;
          await del(`/api/crm/certificazioni/${c.ref_id}`); toast(`Tolta ${c.label}`); draw(); refresh?.();
        } } }, ic('x', 14)) : null);
    };
    fill(box, head,
      list.length ? h('div.cert-list', list.map(row)) : h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Nessuna certificazione: aggiungi ISO 9001, 14001, 45001 e le altre che ha.'),
      h('p.cv-small.cv-muted.cert-foot', '«Verificata» = documento approvato nella qualifica HQSE. 30 giorni prima della scadenza avvisiamo chi segue la scheda.'));
  };
  await draw();
  return box;
}

function pickFile(certId, done) {
  const input = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp', hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (f && await uploadFile(certId, f)) { toast('Documento allegato'); done(); }
  });
  document.body.append(input);
  input.click();
  setTimeout(() => input.remove(), 60000);
}
async function uploadFile(certId, file) {
  if (file.size > FILE_MAX) { toast(`«${file.name}» supera 20 MB`, 'err'); return false; }
  const r = await api('POST', `/api/crm/certificazioni/${certId}/file?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || '')}`, file,
    { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }).catch(() => null);
  return Boolean(r);
}

// ── C2 · Aggiungi una certificazione ────────────────────────────────────────────────────────────────────────────
export async function addDialog(s, onSaved) {
  const list = await loadCatalog();
  let code = '';
  let file = null;
  const other = h('input.input', { placeholder: 'Nome della certificazione', maxlength: 120, 'aria-label': 'Nome della certificazione', hidden: true });
  const chips = h('div.cert-chips', { role: 'group', 'aria-label': 'Quale certificazione' });
  const drawChips = () => fill(chips, [...list, { code: 'altra', label: 'Altra…' }].map(c => h('button.cert-chip', {
    type: 'button', class: [c.code === code ? 'on' : '', c.code === 'altra' ? 'other' : ''].join(' '), 'aria-pressed': String(c.code === code),
    on: { click: () => { code = c.code; other.hidden = code !== 'altra'; drawChips(); if (code === 'altra') other.focus(); } },
  }, c.label)));
  drawChips();
  const issuer = h('input.input', { placeholder: 'es. Bureau Veritas', maxlength: 120, 'aria-label': 'Ente certificatore' });
  const until = h('input.input', { type: 'date', 'aria-label': 'Valida fino al' });
  const number = h('input.input', { placeholder: 'es. IT-12345', maxlength: 80, 'aria-label': 'Numero del certificato' });
  const fileIn = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp', hidden: true });
  const fileBtn = h('button.cert-file', { type: 'button', on: { click: () => fileIn.click() } }, ic('paperclip', 15), 'Allega il PDF o trascinalo qui');
  const setFile = f => { if (!f) return; if (f.size > FILE_MAX) return toast(`«${f.name}» supera 20 MB`, 'err'); file = f; fill(fileBtn, ic('file-text', 15), f.name); };
  fileIn.addEventListener('change', () => setFile(fileIn.files[0]));
  const fld = (label, control) => h('label.cv-fld', h('span', label), control);
  const save = h('button.btn.btn-primary', { type: 'button' }, 'Salva la certificazione');
  const body = h('div.en-form.cert-form',
    h('div.cv-fld', h('span', 'Quale'), chips, other),
    h('div.cv-grid2', fld('Ente certificatore', issuer), fld('Valida fino al', until)),
    h('div.cv-grid2', fld('Numero del certificato · facoltativo', number), h('div.cv-fld', h('span', 'Documento · facoltativo'), fileBtn, fileIn)),
    h('p.cert-hint', 'Senza PDF resta ', h('b', '«dichiarata»'), '. Le certificazioni che il fornitore carica nella qualifica HQSE arrivano qui da sole come ', h('b', '«verificata»'), '.'));
  save.addEventListener('click', async () => {
    if (!code) return toast('Scegli la certificazione', 'err');
    if (code === 'altra' && !other.value.trim()) { other.focus(); return toast('Scrivi il nome della certificazione', 'err'); }
    save.disabled = true;
    let r;
    try {
      r = await post(`/api/crm/subjects/${s.id}/certificazioni`, { code, name: other.value.trim(), issuer: issuer.value.trim(), number: number.value.trim(), valid_until: until.value || null });
    } catch { save.disabled = false; return; }
    if (file && !(await uploadFile(r.id, file))) toast('Certificazione salvata, ma il documento non è stato caricato: riprova con «Allega»', 'err');
    else toast('Certificazione salvata');
    m.close();
    onSaved?.();
  });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', s.name), h('h2', 'Aggiungi una ', h('b', 'certificazione'))),
    body,
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save],
  });
  m.box.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  m.box.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setFile(e.dataTransfer.files[0]); } });
  return m;
}

// ── C3 · filtro «Certificazioni» negli elenchi: più scelte insieme (tutte devono esserci), valide oggi salvo «anche scadute»
export async function certFilterButton(state, onChange) {
  const list = await loadCatalog().catch(() => []);
  const wrap = h('span.cert-filter');
  const btn = h('button.cv-pill.line.big', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
  let menu = null;
  const label = () => {
    const names = state.certs.map(c => list.find(x => x.code === c)?.label || c);
    fill(btn, ic('badge-check', 13), names.length ? `Certificazioni: ${names.join(' + ')}` : 'Certificazioni');
    btn.classList.toggle('or', names.length > 0);
    btn.classList.toggle('line', !names.length);
  };
  const close = () => { menu?.remove(); menu = null; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside); };
  const outside = e => { if (!wrap.contains(e.target)) close(); };
  const box = (checked, text, onToggle) => {
    const i = h('input', { type: 'checkbox', checked });
    i.addEventListener('change', () => onToggle(i.checked));
    return h('label', i, text);
  };
  btn.addEventListener('click', () => {
    if (menu) return close();
    menu = h('div.cert-menu', { role: 'group', 'aria-label': 'Certificazioni' },
      list.map(c => box(state.certs.includes(c.code), c.label, on => {
        state.certs = on ? [...state.certs, c.code] : state.certs.filter(x => x !== c.code);
        label(); onChange();
      })),
      h('hr'),
      box(state.certAll, 'Anche quelle scadute', on => { state.certAll = on; if (state.certs.length) onChange(); }),
      state.certs.length ? h('button.cv-lnk.cv-small', { type: 'button', style: { justifySelf: 'start', padding: '6px 8px' }, on: { click: () => { state.certs = []; label(); close(); onChange(); } } }, 'Togli il filtro') : null);
    wrap.append(menu);
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', outside);
  });
  label();
  wrap.append(btn);
  return wrap;
}

// livello della qualifica HQSE negli elenchi (tavola C3)
const HQSE_LEVEL = { non_valutato: ['Qualifica: da valutare', ''], non_qualificabile: ['Non qualificabile', 'rd'], sufficiente: ['Qualifica: sufficiente', 'gr'], buono: ['Qualifica: buono', 'gr'], certificato: ['Qualifica: certificato', 'gr'] };
export const hqsePill = level => { const [t, tone] = HQSE_LEVEL[level] || [level, '']; return pill(t, tone, { title: 'Livello della qualifica HQSE' }); };
export const CERT_LEGEND = 'Verde = verificata nella qualifica HQSE · grigio = dichiarata da un collega · arancione = scade entro 30 giorni.';
