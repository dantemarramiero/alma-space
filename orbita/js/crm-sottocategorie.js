// ALM2-134 · Categorie merceologiche dei fornitori allineate a Target (tavola F1 del canvas U6MsMxiifbj2WDANpMCdXY,
// approvato da Dante il 03/12/2026). #/crm/categorie: a sinistra le categorie, a destra le sottocategorie col codice Target
// e quanti fornitori le usano; «+ Sottocategoria» e «Importa da Target (Excel)» con l'anteprima prima di confermare.
import { h, fill, toast, loading } from './ui.js';
import { api, get, post, patch } from './api.js';
import { ic, pill, pageTop, title, cvModal, emptyState } from './crm-v2.js';

export async function categorieTab(box) {
  let cur = null;
  const draw = async () => {
    fill(box, loading());
    const d = await get('/api/crm/sottocategorie');
    cur = cur || d.categories[0].key;
    const cat = d.categories.find(c => c.key === cur);
    const subs = cat.subs.filter(s => s.active);
    const off = cat.subs.filter(s => !s.active);
    const row = s => h('div.sc-row', { class: s.active ? '' : 'off' },
      h('span.sc-code', s.code || '—'),
      h('span.sc-name', s.name, s.gone ? pill('non più in Target', 'or', { title: 'Non c\'era nell\'ultimo export di Target: resta perché dei fornitori la usano' }) : null),
      h('span.sc-n', s.suppliers ? String(s.suppliers) : h('span.cv-muted', '0')),
      d.can_edit ? h('span.sc-acts',
        h('button.cv-lnk.cv-small', { type: 'button', on: { click: () => editDialog(s, draw) } }, 'Modifica'),
        h('button.cv-lnk.cv-small', { type: 'button', on: { click: async () => { await patch(`/api/crm/sottocategorie/${s.id}`, { active: !s.active }); toast(s.active ? `Nascosta «${s.name}»` : `Rimessa «${s.name}»`); draw(); } } }, s.active ? 'Nascondi' : 'Rimetti')) : h('span'));
    fill(box, h('div.cv.sc-page',
      pageTop({ eyebrow: 'Alma CRM · Fornitori', heading: title('Categorie', 'merceologiche'), sub: 'Le stesse di Target: un fornitore si cerca con le parole che usa l\'amministrazione.',
        actions: d.can_edit ? [h('button.btn', { type: 'button', on: { click: () => addDialog(d, cur, draw) } }, ic('plus', 15), 'Sottocategoria'),
          h('button.btn.btn-primary', { type: 'button', on: { click: () => importDialog(d, cur, draw) } }, ic('upload', 15), 'Importa da Target (Excel)')] : [] }),
      h('div.sc-grid',
        h('section.cv-card.pad.sc-cats', h('div.cv-t5', 'Categorie'),
          d.categories.map(c => h('button.sc-cat', { type: 'button', class: c.key === cur ? 'on' : '', 'aria-pressed': String(c.key === cur), on: { click: () => { cur = c.key; draw(); } } },
            h('span', c.label), h('small', `${c.subs.filter(s => s.active).length} sottocategorie`)))),
        h('section.cv-card.pad.sc-subs',
          h('div.cv-row', h('div.cv-t5.cv-grow', `${cat.label} · sottocategorie`), h('span.cv-small.cv-muted', subs.some(s => s.code) ? 'codici di Target' : 'ancora senza codici di Target')),
          h('div.sc-head', h('span', 'Codice Target'), h('span', 'Nome'), h('span', 'Fornitori'), h('span')),
          subs.length ? subs.map(row) : emptyState('list', 'Nessuna sottocategoria.'),
          off.length ? [h('div.cv-small.cv-muted.sc-off-l', 'Nascoste'), off.map(row)] : null,
          h('p.cert-hint', 'Importa da Target: carichi l\'Excel, vedi prima cosa è nuovo, cosa cambia nome e cosa non c\'è più, poi confermi. Quelle già usate dai fornitori non si cancellano: diventano «non più in Target».')))));
  };
  await draw();
}

function addDialog(d, cur, after) {
  const cat = h('select.select', { 'aria-label': 'Categoria' }, d.categories.map(c => h('option', { value: c.key, selected: c.key === cur }, c.label)));
  const name = h('input.input', { maxlength: 120, placeholder: 'es. Materiale elettrico', 'aria-label': 'Nome' });
  const code = h('input.input', { maxlength: 40, placeholder: 'facoltativo', 'aria-label': 'Codice Target' });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Categorie merceologiche'), h('h2', 'Nuova ', h('b', 'sottocategoria'))),
    body: h('div.en-form', h('label.cv-fld', h('span', 'Categoria'), cat), h('label.cv-fld', h('span', 'Nome'), name), h('label.cv-fld', h('span', 'Codice Target'), code)),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await post('/api/crm/sottocategorie', { category: cat.value, name: name.value, code: code.value }); m.close(); toast('Sottocategoria aggiunta'); after(); } } }, 'Aggiungi')],
  });
}

function editDialog(s, after) {
  const name = h('input.input', { value: s.name, maxlength: 120, 'aria-label': 'Nome' });
  const code = h('input.input', { value: s.code, maxlength: 40, 'aria-label': 'Codice Target' });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Sottocategoria'), h('h2', s.name)),
    body: h('div.en-form', h('label.cv-fld', h('span', 'Nome'), name), h('label.cv-fld', h('span', 'Codice Target'), code),
      s.suppliers ? h('p.cert-hint', `Il nome nuovo passa anche ai ${s.suppliers} fornitori che la usano.`) : null),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => { await patch(`/api/crm/sottocategorie/${s.id}`, { name: name.value, code: code.value }); m.close(); toast('Salvato'); after(); } } }, 'Salva')],
  });
}

// Importa da Target: file → anteprima (nuove, rinominate, sparite, senza categoria) → Conferma
function importDialog(d, cur, after) {
  let file = null;
  const cat = h('select.select', { 'aria-label': 'Categoria' }, h('option', { value: '' }, 'Dal file (colonna «categoria»)'), d.categories.map(c => h('option', { value: c.key, selected: c.key === cur }, c.label)));
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv', hidden: true });
  const fileBtn = h('button.cert-file', { type: 'button', on: { click: () => fileIn.click() } }, ic('paperclip', 15), 'Scegli l\'Excel o il CSV di Target');
  const preview = h('div.sc-prev');
  const go = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Applica');
  const send = apply => api('POST', `/api/crm/sottocategorie/target?apply=${apply ? 1 : 0}${cat.value ? `&category=${cat.value}` : ''}`, file, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
  const check = async () => {
    if (!file) return;
    fill(preview, loading());
    const r = await send(false).catch(() => null);
    if (!r) { fill(preview); go.disabled = true; return; }
    const list = (label, arr, fmt) => (arr.length ? h('div.sc-prev-b', h('b', `${label} · ${arr.length}`), h('div.cv-small', arr.slice(0, 12).map(fmt).join(' · ') + (arr.length > 12 ? ' …' : ''))) : null);
    fill(preview, h('p.cv-small', `${r.righe} righe lette dal file · ${r.uguali} già uguali`),
      list('Nuove', r.nuove, x => x.code ? `${x.code} ${x.name}` : x.name),
      list('Cambiano nome', r.rinominate, x => `${x.from} → ${x.to}`),
      list('Prendono il codice Target', r.codice, x => `${x.name} (${x.code})`),
      list('Non più in Target', r.sparite, x => x.name),
      list('Senza categoria: scegline una sopra', r.senza_categoria, x => x.name));
    go.disabled = !(r.nuove.length || r.rinominate.length || r.codice.length || r.sparite.length);
  };
  fileIn.addEventListener('change', () => { file = fileIn.files[0] || null; if (file) fill(fileBtn, ic('file-text', 15), file.name); check(); });
  cat.addEventListener('change', check);
  go.addEventListener('click', async () => {
    go.disabled = true;
    const r = await send(true).catch(() => null);
    if (!r) { go.disabled = false; return; }
    m.close();
    toast(`Categorie aggiornate da Target: ${r.nuove} nuove, ${r.rinominate} rinominate${r.sparite ? `, ${r.sparite} non più in Target` : ''}`);
    after();
  });
  const m = cvModal({
    title: h('div', h('div.cv-lbl.rs-eyebrow', 'Categorie merceologiche'), h('h2', 'Importa da ', h('b', 'Target'))),
    body: h('div.en-form', h('label.cv-fld', h('span', 'Categoria in cui vanno'), cat), h('div.cv-fld', h('span', 'File'), fileBtn, fileIn),
      h('p.cv-small.cv-muted', 'Colonne riconosciute: codice, descrizione e (se c\'è) categoria. Senza intestazione: A = codice, B = descrizione.'), preview),
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), go],
  });
}
