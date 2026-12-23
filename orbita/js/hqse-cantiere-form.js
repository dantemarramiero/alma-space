// HQSE · «Aggiungi un cantiere» / «Modifica» (canvas approvato il 23/12/2026): la scheda di Vittoria RMS, a sezioni.
// Obbligatori: codice commessa, data inizio, data fine, lavori. Responsabile 1 = capocommessa (avviso delle 07:00).
// Per ora si salvano soltanto (serviranno ai moduli presenze e permessi di lavoro): destinazione, a terra, lettore virtuale,
// reminder, uscita automatica, registrazione visitatori, permessi estesi, autorizzazioni.
import { h, fill, toast } from './ui.js';
import { get, post, put } from './api.js';
import { ic, cvModal } from './crm-v2.js';

const fld = (label, control, { req = false, hint } = {}) => h('label.cv-fld', h('span', label, req ? h('i.hq-req', ' *') : null), control, hint ? h('span.cv-hint', hint) : null);
const dmy = v => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const YN = [['no', 'No'], ['si', 'Sì']];

export async function cantiereDialog(id, onSaved) {
  const cur = id ? await get(`/api/hqse/cantieri/${id}/scheda`) : { lavori: '', reg_visitatori: true, auth_azienda: true, cse_lang: 'it', resp1_lang: 'it', resp2_lang: 'it', committenti: [] };
  const LINGUE = cur.lingue || { it: 'Italiano', en: 'English', ro: 'Română', sq: 'Shqip', fr: 'Français' };
  const boss = cur.source === 'boss';
  let editId = id;
  let committenti = (cur.committenti || []).map(c => ({ ...c }));
  const el = {};
  const text = (k, attrs = {}) => (el[k] = h('input.input', { value: cur[k] ?? '', ...attrs }));
  const area = (k, rows = 3) => (el[k] = h('textarea.input', { rows }, cur[k] ?? ''));
  const yn = (k) => (el[k] = h('select.input', YN.map(([v, l]) => h('option', { value: v, selected: v === (cur[k] ? 'si' : 'no') }, l))));
  const chk = (k, label, dflt) => { el[k] = h('input', { type: 'checkbox', checked: cur[k] ?? dflt }); return h('label.hq-check', el[k], label); };
  const lang = k => (el[k] = h('select.input', Object.entries(LINGUE).map(([v, l]) => h('option', { value: v, selected: v === (cur[k] || 'it') }, l))));
  const lock = boss ? { disabled: true, title: 'Arriva da BOSS: lo cambia BOSS' } : {};

  // committenti
  const table = h('div');
  const drawCom = () => fill(table, committenti.length ? h('table.hq-t', h('thead', h('tr', ['Codice', 'Denominazione', 'Valido dal *', 'Valido al *', ''].map(t => h('th', t)))),
    h('tbody', committenti.map((c, i) => {
      const from = h('input.input', { type: 'date', value: c.date_from || '', on: { change: e => { c.date_from = e.target.value; } } });
      const to = h('input.input', { type: 'date', value: c.date_to || '', on: { change: e => { c.date_to = e.target.value; } } });
      return h('tr', h('td', `CRM-${c.subject_id}`), h('td', h('b', c.name), c.vat ? h('span.hq-sub', ` · P.IVA ${c.vat}`) : null), h('td', from), h('td', to),
        h('td', h('button.cv-lnk', { type: 'button', on: { click: () => { committenti.splice(i, 1); drawCom(); } } }, 'Togli')));
    }))) : h('p.hq-sub', 'Nessun committente associato.'));
  const results = h('div.hq-pick');
  const search = h('input.input', { type: 'search', placeholder: 'Cerca il committente nel CRM per nome o P.IVA', 'aria-label': 'Cerca committente' });
  const add = c => {
    if (committenti.some(x => x.subject_id === c.id)) return toast('È già associato', 'err');
    committenti.push({ subject_id: c.id, name: c.name, vat: c.vat, date_from: el.starts_on.value || '', date_to: el.ends_on.value || '' });
    fill(results); search.value = ''; drawCom();
  };
  let t;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      if (search.value.trim().length < 2) return fill(results);
      const rows = await get(`/api/hqse/committenti?q=${encodeURIComponent(search.value.trim())}`);
      fill(results, rows.length ? rows.map(c => h('button.hq-pick-i', { type: 'button', on: { click: () => add(c) } }, h('b', c.name), h('span.hq-sub', [c.vat && `P.IVA ${c.vat}`, c.city].filter(Boolean).join(' · '))))
        : h('p.hq-sub', 'Non c\'è nel CRM: usa «Nuovo committente».'));
    }, 250);
  });
  const newBox = h('div');
  const newCom = () => {
    const n = h('input.input', { placeholder: 'Denominazione' }), v = h('input.input', { placeholder: 'P.IVA (facoltativa)' });
    const go = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      try { const c = await post('/api/hqse/committenti', { name: n.value, vat: v.value }); fill(newBox); add(c); } catch (e) { toast(e.message, 'err'); }
    } } }, 'Aggiungi');
    fill(newBox, h('div.hq-grid2', fld('Denominazione', n), fld('P.IVA', v)), h('div.hq-acts', go, h('button.btn', { type: 'button', on: { click: () => fill(newBox) } }, 'Annulla')));
  };

  const sec = (title, ...body) => h('section.hq-sec', h('div.hq-sec-h', title), h('div.hq-sec-b', ...body));
  const body = h('div.hq-form',
    boss ? h('p.hq-sub', 'Questo cantiere arriva da BOSS: codice, nome, date e capocommessa li cambia BOSS. Il resto si modifica qui.') : null,
    sec('Dati generali del cantiere', h('div.hq-grid4',
      fld('Destinazione', text('destinazione', { placeholder: 'Es. Residenziale' })),
      h('div.w2', fld('Codice commessa', text('code', lock), { req: true })),
      fld('A terra', yn('a_terra'), { req: true }),
      fld('Riferimento a prodotto esterno', text('rif_esterno')),
      fld('Lettore virtuale', text('lettore_virtuale')),
      fld('Data inizio', text('starts_on', { type: 'date', ...lock }), { req: true }),
      fld('Data fine', text('ends_on', { type: 'date', ...lock }), { req: true }),
      fld('Reminder (giorni prima)', text('reminder_days', { type: 'number', min: 0, max: 365 })),
      fld('Gestione permessi di lavoro estesi', yn('permessi_estesi'), { req: true }),
      chk('uscita_automatica', 'Cantiere con uscita automatica', false),
      h('div.w2', chk('reg_visitatori', 'Attiva registrazione automatica dei visitatori di altri cantieri', true)),
      h('div.w4', fld('Lavori', area('lavori', 3), { req: true })),
      h('div.w4', fld('Denominazione lavori', area('name', 2), { hint: 'Se la lasci vuota usiamo l\'inizio dei lavori.' })),
      h('div.w4', fld('Localizzazione', area('address', 2))))),
    sec('Responsabili', h('div.hq-grid3',
      fld('CSE (email)', text('cse_email', { type: 'email', placeholder: 'cse@…' })),
      fld('Responsabile 1 (email)', text('resp1_email', { type: 'email', placeholder: 'responsabile1@…', ...lock }), { hint: 'È il capocommessa: riceve l\'avviso delle 07:00.' }),
      fld('Responsabile 2 (email)', text('resp2_email', { type: 'email', placeholder: 'responsabile2@…' })),
      fld('Lingua CSE', lang('cse_lang')), fld('Lingua responsabile 1', lang('resp1_lang')), fld('Lingua responsabile 2', lang('resp2_lang')))),
    sec('Committenti', h('div.hq-acts', search, h('button.btn', { type: 'button', on: { click: newCom } }, ic('plus', 14), 'Nuovo committente')), results, newBox, table),
    sec('Autorizzazioni', h('div.hq-grid2', chk('auth_azienda', 'Associa all\'azienda', true), chk('auth_risorse_interne', 'Associa a tutte le risorse umane interne dell\'azienda', false))));
  drawCom();

  const collect = () => {
    const b = {};
    for (const k of ['destinazione', 'code', 'rif_esterno', 'lettore_virtuale', 'starts_on', 'ends_on', 'lavori', 'name', 'address', 'cse_email', 'resp1_email', 'resp2_email']) b[k] = el[k].value.trim();
    for (const k of ['a_terra', 'permessi_estesi']) b[k] = el[k].value === 'si';
    for (const k of ['uscita_automatica', 'reg_visitatori', 'auth_azienda', 'auth_risorse_interne']) b[k] = el[k].checked;
    for (const k of ['cse_lang', 'resp1_lang', 'resp2_lang']) b[k] = el[k].value;
    b.reminder_days = el.reminder_days.value === '' ? null : Number(el.reminder_days.value);
    b.committenti = committenti.map(c => ({ subject_id: c.subject_id, date_from: c.date_from, date_to: c.date_to }));
    return b;
  };
  const save = async close => {
    btns.forEach(b => { b.disabled = true; });
    try {
      const saved = editId ? await put(`/api/hqse/cantieri/${editId}`, collect()) : await post('/api/hqse/cantieri', collect());
      editId = saved.id;
      toast(`Cantiere ${saved.code} salvato`);
      if (close) m.close();
      onSaved?.(saved, close);
    } catch (e) { toast(e.message, 'err'); } finally { btns.forEach(b => { b.disabled = false; }); }
  };
  const bSave = h('button.btn', { type: 'button', on: { click: () => save(false) } }, ic('check', 14), 'Salva');
  const bClose = h('button.btn.btn-primary', { type: 'button', on: { click: () => save(true) } }, ic('check', 14), 'Salva e chiudi');
  const btns = [bSave, bClose];
  const m = cvModal({ title: id ? `Modifica il cantiere ${cur.code}` : 'Aggiungi un cantiere', body, actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), bSave, bClose] });
  m.box.classList.add('hq-cant');
}
