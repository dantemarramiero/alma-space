// HQSE · Anagrafica fornitori (canvas approvato il 21/12/2026): tutte le informazioni di ogni fornitore in una tabella,
// con scheda di dettaglio e aggiornamento dal file «Anagrafica Clienti/Fornitori» (solo campi vuoti, con anteprima).
import { h, fill, toast, loading } from './ui.js';
import { get, post } from './api.js';
import { ic, dots, pill, pageTop, title, emptyState, cvModal } from './crm-v2.js';

const STATUS = { registrato: ['Registrato', 'line'], in_qualifica: ['In qualifica', 'am'], attivo: ['Attivo', 'gr'], sospeso: ['Sospeso', 'rd'], terminato: ['Terminato', 'line'] };
const yn = v => (v === true ? 'Sì' : v === false ? 'No' : '');
const day = v => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const place = r => { const rest = [r.zip, r.city].filter(Boolean).join(' '); const a = r.address || ''; const part = !rest || a.toLowerCase().includes(String(r.city || '').toLowerCase()) && r.city ? '' : rest; return [a, part].filter(Boolean).join(' — ') + (r.province && !a.toUpperCase().includes(` ${r.province}`) ? ` (${r.province})` : ''); };
const link = (href, text) => (text ? h('a', { href, target: '_blank', rel: 'noopener' }, text) : '');
const COLS = [
  { k: 'vittoria_code', label: 'Codice', on: false }, { k: 'name', label: 'Denominazione', on: true, fixed: true }, { k: 'vat', label: 'P.IVA', on: true },
  { k: 'tax_code', label: 'Codice fiscale', on: false }, { k: 'address', label: 'Indirizzo', on: false }, { k: 'city', label: 'Città', on: true }, { k: 'province', label: 'Prov', on: true },
  { k: 'zip', label: 'CAP', on: false }, { k: 'manager', label: 'Responsabile', on: true }, { k: 'activity', label: 'Attività', on: false }, { k: 'phone', label: 'Telefono', on: true },
  { k: 'email', label: 'Email', on: true }, { k: 'pec', label: 'PEC', on: true }, { k: 'website', label: 'Sito web', on: false }, { k: 'is_client', label: 'Anche cliente', on: false, get: r => yn(r.is_client) },
  { k: 'vittoria_created_on', label: 'Creato il', on: false, get: r => day(r.vittoria_created_on) }, { k: 'status', label: 'Stato', on: true, get: r => (STATUS[r.status] || [r.status])[0] },
  { k: 'notes', label: 'Note', on: false },
];
const val = (c, r) => (c.get ? c.get(r) : r[c.k] || '');
const MISSING = { '': 'Dati mancanti…', vat: 'Senza P.IVA', pec: 'Senza PEC', phone: 'Senza telefono', email: 'Senza email', manager: 'Senza responsabile' };
const csvCell = s => `"${String(s ?? '').replace(/"/g, '""')}"`;

export async function anagraficaPage(box) {
  let rows = [], q = '', status = '', miss = '', sel = null;
  const cols = COLS.map(c => ({ ...c }));
  const tableBox = h('section.cv-card.hq-list', loading());
  const detail = h('div');
  const count = h('span.hq-sub');
  const visible = () => {
    const t = q.toLowerCase();
    return rows.filter(r => (!status || r.status === status) && (!miss || !String(r[miss] || '').trim())
      && (!t || [r.name, r.vat, r.tax_code, r.city, r.email, r.pec, r.manager, r.phone, r.vittoria_code].some(x => String(x || '').toLowerCase().includes(t))));
  };
  const draw = () => {
    const list = visible();
    const on = cols.filter(c => c.on);
    count.textContent = `${list.length} di ${rows.length} fornitori`;
    fill(tableBox, list.length ? h('div.hq-scroll', h('table.hq-t', { style: { minWidth: `${on.length * 130}px` } },
      h('thead', h('tr', on.map(c => h('th', c.label)))),
      h('tbody', list.map(r => h('tr', { class: sel === r.id ? 'on' : '', on: { click: () => { sel = r.id; draw(); drawDetail(r); } } },
        on.map(c => c.k === 'status' ? h('td', pill(...(STATUS[r.status] || [r.status, 'line']))) : h('td', c.k === 'name' ? h('b', r.name) : val(c, r) || h('span.hq-sub', '—')))))))
    ) : emptyState('contact', 'Nessun fornitore con questi filtri.'));
  };
  const field = (label, v) => h('div', h('span.hq-sub', label), h('div', v || h('span.hq-sub', '—')));
  const drawDetail = r => fill(detail, h('section.cv-card',
    h('div.hq-ana-h', h('b', r.name), pill(...(STATUS[r.status] || [r.status, 'line'])), r.is_client ? pill('Anche cliente', 'line') : null),
    h('div.hq-ana',
      field('P.IVA', r.vat), field('Codice fiscale', r.tax_code), field('Codice Vittoria', r.vittoria_code),
      h('div.wide', field('Indirizzo', place(r))),
      field('Responsabile', r.manager), field('Telefono', r.phone), field('Attività', r.activity),
      field('Email', r.email && link(`mailto:${r.email}`, r.email)), field('PEC', r.pec && link(`mailto:${r.pec}`, r.pec)), field('Sito web', link(r.website, r.website)),
      field('Creato in Vittoria il', day(r.vittoria_created_on)), h('div.wide', field('Note', r.notes))),
    h('div.hq-ana-f', h('a.btn', { href: `#/hqse/fornitore/${r.id}` }, 'Apri scheda qualifica'))));

  const search = h('input.input.hq-search', { type: 'search', placeholder: 'Cerca per nome, P.IVA, città, email…', 'aria-label': 'Cerca fornitore' });
  search.addEventListener('input', () => { q = search.value.trim(); draw(); });
  const select = (opts, on) => { const s = h('select.input', Object.entries(opts).map(([k, l]) => h('option', { value: k }, l))); s.addEventListener('change', () => on(s.value)); return s; };
  const colPick = h('details.hq-cols', h('summary.btn', 'Colonne'), h('div.hq-cols-b', cols.map(c => {
    const ck = h('input', { type: 'checkbox', checked: c.on, disabled: c.fixed });
    ck.addEventListener('change', () => { c.on = ck.checked; draw(); });
    return h('label', ck, c.label);
  })));
  const exportCsv = () => {
    const on = cols.filter(c => c.on);
    const text = [on.map(c => csvCell(c.label)).join(';'), ...visible().map(r => on.map(c => csvCell(val(c, r))).join(';'))].join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })), download: 'anagrafica-fornitori.csv' });
    a.click();
  };
  fill(box,
    pageTop({ eyebrow: 'HQSE · Qualifica fornitori', heading: title('Anagrafica', 'fornitori'), sub: 'Tutte le informazioni di ogni fornitore, dal CRM e dal file di Vittoria.',
      actions: [h('div.hq-acts',
        h('button.btn.btn-primary', { type: 'button', on: { click: () => updateDialog(load) } }, ic('upload', 16), 'Aggiorna dal file'),
        h('button.btn', { type: 'button', on: { click: exportCsv } }, ic('download', 16), 'Esporta CSV'))] }),
    h('div.hq-bar', search, select(Object.fromEntries([['', 'Stato: tutti'], ...Object.entries(STATUS).map(([k, v]) => [k, v[0]])]), v => { status = v; draw(); }),
      select(MISSING, v => { miss = v; draw(); }), colPick, count),
    tableBox, detail);
  async function load() {
    rows = await get('/api/hqse/anagrafica');
    draw();
  }
  await load();
}

// «Aggiorna dal file»: prima l'anteprima (non scrive niente), poi «Applica»
function updateDialog(reload) {
  let text = '';
  const result = h('div');
  const file = h('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'File CSV' });
  const ok = h('button.btn.btn-primary', { type: 'button', disabled: true, on: { click: () => run(true) } }, 'Applica');
  const run = async apply => {
    ok.disabled = true;
    try {
      const r = await post('/api/hqse/anagrafica/aggiorna', { csv: text, applica: apply });
      if (apply) { m.close(); toast(`Fatto: ${r.nuovi} nuovi, ${r.aggiornati} aggiornati`); reload(); return; }
      const camp = Object.entries(r.campi);
      fill(result,
        h('div.hq-ana', ...[['Nuovi', r.nuovi], ['Aggiornati', r.aggiornati], ['Invariati', r.invariati], ['Esclusi', r.esclusi]].map(([l, n]) => h('div', h('b', String(n)), h('span.hq-sub', ` ${l}`)))),
        camp.length ? h('p.hq-sub', 'Campi che verranno riempiti: ', dots(camp.map(([k, n]) => `${k} ${n}`))) : h('p.hq-sub', 'Nessun campo vuoto da riempire.'),
        Object.keys(r.avvisi).length ? h('p.hq-sub', 'Da controllare a mano: ', dots(Object.entries(r.avvisi).map(([k, n]) => `${k} ${n}`))) : null,
        r.dubbi.length ? h('details', h('summary', `Righe dubbie (${r.dubbi.length}${r.dubbi.length === 60 ? '+' : ''})`), h('ul', r.dubbi.map(d => h('li', `${d.name}${d.vat ? ` · ${d.vat}` : ''} — ${d.warn}`)))) : null,
        h('p.hq-sub', 'Solo i campi vuoti vengono scritti: i dati già presenti non cambiano.'));
      ok.disabled = !(r.nuovi || r.aggiornati);
    } catch (e) { toast(e.message, 'err'); ok.disabled = !apply; }
  };
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    text = await f.text();
    fill(result, loading());
    run(false);
  });
  const m = cvModal({
    title: 'Aggiorna dal file di Vittoria',
    body: h('div.hq-form', h('label.cv-fld', h('span', 'File «Anagrafica Clienti/Fornitori» (CSV)'), file, h('span.cv-hint', 'Prima vedi un\'anteprima: niente viene scritto finché non premi Applica.')), result),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}
