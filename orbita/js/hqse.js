// HQSE · Qualifica fornitori (ALM2-98, fase 1 ALM2-100; canvas approvato da Dante il 26/11/2026, tavole 6 e 9).
// Pagine: Fornitori (aziende del CRM in qualifica), scheda del fornitore, Checklist e regole.
// Stili in css/hqse.css (classi hq-*), sopra il design v2 del CRM (cv-*).
import { h, fill, toast, fmtDate, fmtDateTime, loading } from './ui.js';
import { get, post, put, del, patch } from './api.js';
import { ic, dots, pill, pageTop, title, card, link, emptyState, cvModal, seg } from './crm-v2.js';
import { prorogaDialog } from './hqse-scadenze.js';

const dmy = v => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const STATE_TONE = { da_caricare: 'line', in_verifica: 'bl', respinto: 'rd', integrazione: 'rd', approvato: 'gr', in_scadenza: 'am', scaduto: 'rd' };
const STATUS_TONE = { registrato: 'line', in_qualifica: 'am', attivo: 'gr', sospeso: 'rd', terminato: 'line' };
const KIND_LABEL = { fornitore: 'Dell\'azienda', risorsa: 'Dei dipendenti', mezzo: 'Dei mezzi' };
let cfgCache = null;
const config = async () => (cfgCache ||= await get('/api/hqse/config'));
const go = hash => { location.hash = hash; };
const input = (attrs = {}) => h('input.input', attrs);
const fld = (label, control, hint) => h('label.cv-fld', h('span', label), control, hint ? h('span.cv-hint', hint) : null);
const ini = name => String(name || '?').replace(/\b(s\.?r\.?l\.?s?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?)\b/gi, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
const top = (light, bold, sub, actions) => pageTop({ eyebrow: 'HQSE · Qualifica fornitori', heading: title(light, bold), sub, actions });

export async function hqseView(container, parts = []) {
  const page = parts[1] || 'fornitori';
  const body = h('div.cv.hq', loading());
  fill(container, body);
  if (page === 'occhi') return (await import('./occhi-hqse.js')).occhiHqse(body, Number(parts[2]) || null); // ALM2-225: anche per chi in HQSE fa solo questo
  const cfg = await config();
  if (page === 'fornitore' && Number(parts[2])) return supplierPage(body, Number(parts[2]), cfg);
  if (page === 'verifica') return Number(parts[2]) ? reviewPage(body, Number(parts[2]), cfg) : queuePage(body);
  if (page === 'qualita') return qualityPage(body);
  if (page === 'import' || page === 'passaggio') { // fase 5 (ALM2-105)
    const M = await import('./hqse-import.js');
    return page === 'import' ? M.importPage(body) : M.passaggioPage(body);
  }
  if (['rinnovi', 'cantieri', 'reminder'].includes(page)) { // fase 4 (ALM2-104)
    const Z = await import('./hqse-scadenze.js');
    if (page === 'rinnovi') return Z.renewalsPage(body);
    if (page === 'reminder') return Z.remindersPage(body);
    return Number(parts[2]) ? Z.sitePage(body, Number(parts[2])) : Z.sitesPage(body);
  }
  if (page === 'dashboard') return (await import('./hqse-dashboard.js')).dashboardPage(body);
  if (page === 'widget') return widgetPage(body, cfg);
  if (page === 'regole') return rulesPage(body, cfg, { checklist: Number(parts[2]) || null, doc: Number(parts[3]) || null });
  return suppliersPage(body, cfg);
}

// ── Fornitori ───────────────────────────────────────────────────────────────────────────────────
async function suppliersPage(box, cfg) {
  let status = '';
  let q = '';
  const counts = await get('/api/hqse/fornitori/conteggi').catch(() => ({}));
  const list = h('section.cv-card.hq-list', loading());
  const load = async () => {
    const qs = new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) });
    const rows = await get(`/api/hqse/fornitori?${qs}`);
    fill(list, rows.length ? rows.map(r => supplierRow(r, cfg)) : emptyState('shield-check', q || status ? 'Nessun fornitore con questi filtri.' : 'Nessun fornitore in qualifica. Mettine uno dal CRM.',
      h('button.btn.btn-primary', { type: 'button', on: { click: () => addSupplier(cfg) } }, 'Metti in qualifica')));
  };
  const search = input({ type: 'search', placeholder: 'Cerca per nome o P.IVA', 'aria-label': 'Cerca fornitore', class: 'hq-search' });
  let t;
  search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { q = search.value.trim(); load(); }, 250); });
  fill(box,
    top('Fornitori', 'in qualifica', 'Le aziende del CRM che lavorano con noi: documenti, dipendenti e cantieri.',
      [h('div.hq-acts',
        h('button.btn.btn-primary', { type: 'button', on: { click: () => addSupplier(cfg) } }, ic('plus', 16), 'Metti in qualifica'),
        h('button.btn', { type: 'button', on: { click: () => uploadDialog() } }, ic('upload', 16), 'Carica'),
        h('button.btn', { type: 'button', on: { click: () => vittoriaDialog(() => suppliersPage(box, cfg)) } }, ic('refresh-cw', 16), 'Aggiorna da Vittoria'),
        // «Stampa vista corrente» (manuale Vittoria): Excel dei fornitori della vista, con una colonna colorata per ogni checklist
        h('button.btn', { type: 'button', title: 'Scarica un Excel dei fornitori che vedi ora, con una colonna per ogni checklist', on: { click: () => { location.href = `/api/hqse/fornitori.xlsx?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) })}`; } } }, ic('printer', 16), 'Stampa vista corrente'))]),
    h('div.hq-bar', search, seg([['', 'Tutti', counts.tutti], ...Object.entries(cfg.status).map(([k, l]) => [k, l, counts[k]])], status, k => { status = k; load(); }, { label: 'Stato' })),
    list);
  await load();
}

function supplierRow(r, cfg) {
  const d = r.docs || {};
  const pct = d.total ? Math.round((d.ok / d.total) * 100) : 0;
  return h('a.hq-row', { href: `#/hqse/fornitore/${r.id}` },
    h('span.hq-av', { 'aria-hidden': 'true' }, ini(r.name)),
    h('span.hq-row-main', h('b', r.name), h('span.hq-sub', dots([r.vat ? `P.IVA ${r.vat}` : '', r.city, cfg.tipi_appalto.find(t => t.key === r.tipo_appalto)?.label]))),
    h('span.hq-row-prog', h('span.hq-sub', `${d.ok || 0} su ${d.total || 0} documenti`), h('span.hq-bar-p', h('i', { style: { width: `${pct}%` } }))),
    h('span.hq-row-tags',
      d.respinti ? pill(`${d.respinti} respint${d.respinti === 1 ? 'o' : 'i'}`, 'rd') : null,
      d.scaduti ? pill(`${d.scaduti} scadut${d.scaduti === 1 ? 'o' : 'i'}`, 'rd') : null,
      pill(cfg.status[r.status], STATUS_TONE[r.status])));
}

// «Aggiorna da Vittoria»: il file «Anagrafica fornitori/clienti» oppure il file dei documenti («DocumentStatus», foglio Documenti Fornitori
// salvato come CSV). Si capisce dalle intestazioni. Prima l'anteprima (non scrive niente), poi «Applica».
// Anagrafica: scrive solo i campi vuoti; i terminati entrano come «Terminato» (filtro Terminato) e restano solo storico.
// Documenti: sola lettura, uno scatto che sostituisce il precedente (scheda del fornitore, riquadro «Documenti in Vittoria»).
function vittoriaDialog(reload) {
  let text = '';
  let docs = false;
  let xlsx = false; // il file Excel dei documenti, mandato così com'è (base64)
  const result = h('div');
  const file = h('input', { type: 'file', accept: '.csv,text/csv,.xlsx', 'aria-label': 'File di Vittoria (CSV o Excel)' });
  const ok = h('button.btn.btn-primary', { type: 'button', disabled: true, on: { click: () => run(true) } }, 'Applica');
  const run = async apply => {
    ok.disabled = true;
    try {
      if (docs) return runDocs(apply);
      const r = await post('/api/hqse/anagrafica/aggiorna', { csv: text, applica: apply });
      if (apply) { m.close(); toast(`Fatto: ${r.nuovi} nuovi (${r.terminati} terminati), ${r.aggiornati} aggiornati`); reload(); return; }
      const camp = Object.entries(r.campi);
      fill(result,
        h('div.hq-ana', ...[['Nuovi', r.nuovi], ['di cui terminati', r.terminati], ['Aggiornati', r.aggiornati], ['Invariati', r.invariati], ['Esclusi (solo clienti)', r.esclusi]].map(([l, n]) => h('div', h('b', String(n)), h('span.hq-sub', ` ${l}`)))),
        camp.length ? h('p.hq-sub', 'Campi che verranno riempiti: ', dots(camp.map(([k, n]) => `${k} ${n}`))) : h('p.hq-sub', 'Nessun campo vuoto da riempire.'),
        Object.keys(r.avvisi).length ? h('p.hq-sub', 'Da controllare a mano: ', dots(Object.entries(r.avvisi).map(([k, n]) => `${k} ${n}`))) : null,
        r.dubbi.length ? h('details', h('summary', `Righe dubbie (${r.dubbi.length}${r.dubbi.length === 60 ? '+' : ''})`), h('ul', r.dubbi.map(d => h('li', `${d.name}${d.vat ? ` · ${d.vat}` : ''} — ${d.warn}`)))) : null,
        h('p.hq-sub', 'Solo i campi vuoti vengono scritti: i dati già presenti non cambiano.'));
      ok.disabled = !(r.nuovi || r.aggiornati);
    } catch (e) { toast(e.message, 'err'); ok.disabled = !apply; }
  };
  const runDocs = async apply => {
    const r = await post('/api/hqse/vittoria-documenti/aggiorna', { ...(xlsx ? { xlsx: text } : { csv: text }), applica: apply });
    if (apply) { m.close(); toast(`Fatto: ${r.righe_abbinate} documenti di ${r.fornitori_trovati} fornitori`); reload(); return; }
    fill(result,
      h('div.hq-ana', ...[['Righe nel file', r.righe], ['Abbinate a un fornitore', r.righe_abbinate], ['Fornitori trovati', r.fornitori_trovati], ['Aziende senza fornitore', r.senza_fornitore_n]].map(([l, n]) => h('div', h('b', String(n)), h('span.hq-sub', ` ${l}`)))),
      Object.keys(r.stati).length ? h('p.hq-sub', 'Stati: ', dots(Object.entries(r.stati).map(([k, n]) => `${k} ${n}`))) : null,
      r.senza_fornitore_n ? h('details', h('summary', `Aziende del file che non sono fornitori in Alma (${r.senza_fornitore_n}${r.senza_fornitore_n > r.senza_fornitore.length ? `, prime ${r.senza_fornitore.length}` : ''})`), h('ul', r.senza_fornitore.map(n => h('li', n)))) : null,
      h('p.hq-sub', 'Sola lettura: sostituisce i documenti di Vittoria caricati prima e non cambia le checklist di Alma.'));
    ok.disabled = !r.righe_abbinate;
  };
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    xlsx = /\.xlsx$/i.test(f.name);
    if (xlsx) {
      text = await new Promise((ok2, no) => { const rd = new FileReader(); rd.onload = () => ok2(String(rd.result).split(',')[1] || ''); rd.onerror = () => no(rd.error); rd.readAsDataURL(f); });
      docs = true; // solo il file dei documenti (DocumentStatus) si manda in Excel
    } else {
      text = await f.text();
      docs = /nome documento/i.test(text.slice(0, text.indexOf('\n') > -1 ? text.indexOf('\n') : 2000));
    }
    fill(result, loading());
    run(false);
  });
  const m = cvModal({
    title: 'Aggiorna da Vittoria',
    body: h('div.hq-form', fld('File di Vittoria (CSV o Excel)', file, '«Anagrafica fornitori/clienti» (CSV), oppure «DocumentStatus» (il file Excel così com\'è, o il foglio Documenti Fornitori salvato come CSV). Prima vedi un\'anteprima: niente viene scritto finché non premi Applica.'), result),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

function addSupplier(cfg) {
  let chosen = null;
  let tipo = 'lavori';
  const q = input({ type: 'search', placeholder: 'Nome o partita IVA', autofocus: true, 'aria-label': 'Cerca l\'azienda nel CRM' });
  const results = h('div.hq-pick');
  const picked = h('div');
  const tipi = h('div.hq-tipi', { role: 'radiogroup', 'aria-label': 'Tipo di appalto' });
  const drawTipi = () => fill(tipi, cfg.tipi_appalto.map(t => h('button.hq-tipo', {
    type: 'button', role: 'radio', 'aria-checked': String(t.key === tipo), class: t.key === tipo ? 'on' : '',
    on: { click: () => { tipo = t.key; drawTipi(); } },
  }, h('b', t.label), h('span', t.hint), h('span.hq-sub', t.checklists.length ? `Checklist ${t.checklists.join(' + ')}` : 'Solo anagrafica'))));
  drawTipi();
  const pick = s => {
    chosen = s;
    fill(results);
    fill(picked, h('div.hq-chosen', h('span.hq-av', ini(s.name)), h('span', h('b', s.name), h('span.hq-sub', dots([s.vat && `P.IVA ${s.vat}`, s.city]))),
      link('Cambia', { on: { click: () => { chosen = null; fill(picked); q.focus(); } } })));
  };
  let t;
  q.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const rows = q.value.trim().length < 2 ? [] : await get(`/api/hqse/aziende?q=${encodeURIComponent(q.value.trim())}`);
      fill(results, rows.length ? rows.map(s => h('button.hq-pick-i', { type: 'button', on: { click: () => pick(s) } },
        h('b', s.name), h('span.hq-sub', dots([s.vat && `P.IVA ${s.vat}`, s.city, s.roles?.includes('fornitore') ? 'fornitore' : s.roles?.[0]]))))
        : q.value.trim().length >= 2 ? h('p.hq-sub', 'Non c\'è nel CRM. ', h('a', { href: '#/crm/fornitori' }, 'Crealo nel CRM'), ' e poi torna qui.') : null);
    }, 250);
  });
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    if (!chosen) return toast('Scegli l\'azienda dal CRM', 'err');
    ok.disabled = true;
    try {
      const s = await post('/api/hqse/fornitori', { subject_id: chosen.id, tipo_appalto: tipo });
      m.close();
      toast(`${chosen.name} è in qualifica`);
      go(`#/hqse/fornitore/${s.id}`);
    } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, 'Metti in qualifica');
  const m = cvModal({
    title: 'Metti un fornitore in qualifica',
    body: h('div.hq-form', fld('Azienda del CRM', q, 'Un\'anagrafica sola: il fornitore si prende dal CRM.'), results, picked,
      h('div.cv-fld', h('span', 'Tipo di appalto'), tipi)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// «Carica» (canvas approvato il 18/12/2026): un documento arrivato a HQSE via email o a mano, caricato al posto del fornitore.
// Entra in «Da verificare» come quelli del portale: l'AI lo legge, decide una persona.
const DATE_RULE = { firma: 'Data della firma', rilascio: 'Data del rilascio', attestato: 'Data dell\'attestato' };
const MAX_UPLOAD = 8 * 1024 * 1024;
const readBase64 = file => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => ko(new Error('File non leggibile')); r.readAsDataURL(file); });
// preset: da «Da caricare» nella checklist → fornitore, di chi è e documento già scelti (e bloccati); done: cosa fare dopo il caricamento
async function uploadDialog(presetId = null, preset = null, done = null) {
  const sups = await get('/api/hqse/fornitori');
  let opts = { workers: [], docs: [] };
  let file = null;
  const sup = h('select.input', { 'aria-label': 'Fornitore' }, h('option', { value: '' }, 'Scegli il fornitore…'), sups.map(x => h('option', { value: x.id, selected: x.id === presetId }, x.name)));
  const who = h('select.input', { 'aria-label': 'Di chi è' });
  const type = h('select.input', { 'aria-label': 'Documento' });
  const dateBox = h('div');
  const dateIn = input({ type: 'date' });
  const drop = h('label.hq-drop', h('input', { type: 'file', accept: '.pdf,.doc,.docx,image/png,image/jpeg,image/webp,image/heic', hidden: true,
    on: { change: e => pickFile(e.target.files[0]) } }));
  const avvisa = h('input', { type: 'checkbox', checked: true });
  const drawDrop = () => {
    [...drop.childNodes].filter(n => n.tagName !== 'INPUT').forEach(n => n.remove());
    drop.append(ic(file ? 'file-text' : 'upload', 22), h('b', file ? file.name : 'Trascina qui il file'),
      h('span.hq-sub', file ? `${Math.max(1, Math.round(file.size / 1024))} KB · clicca per cambiarlo` : 'oppure clicca per sceglierlo · PDF, Word o immagine, fino a 8 MB'));
  };
  const pickFile = f => { if (!f) return; if (f.size > MAX_UPLOAD) return toast('Il file supera 8 MB', 'err'); file = f; drawDrop(); };
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('on'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('on'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('on'); pickFile(e.dataTransfer.files[0]); });
  const drawTypes = () => {
    const wid = Number(who.value) || null;
    const list = opts.docs.filter(d => (d.worker_id || null) === wid);
    fill(type, list.length ? list.map(d => h('option', { value: d.type_id }, d.name)) : h('option', { value: '' }, 'Nessun documento richiesto'));
    drawDate();
  };
  const drawDate = () => {
    const t = opts.docs.find(d => d.type_id === Number(type.value));
    dateIn.value = '';
    fill(dateBox, !t || t.validity_rule === 'nessuna' ? null
      : fld(t.validity_rule === 'documento' ? 'Valido fino al' : DATE_RULE[t.validity_rule] || 'Data del documento', dateIn,
        t.validity_rule === 'documento' ? 'La data di scadenza scritta sul documento.' : `Vale ${t.validity}: la scadenza la calcoliamo noi.`));
  };
  const loadSupplier = async () => {
    opts = sup.value ? await get(`/api/hqse/fornitori/${sup.value}/caricabili`) : { workers: [], docs: [] };
    fill(who, h('option', { value: '' }, 'L\'azienda'), opts.workers.map(w => h('option', { value: w.id }, `${w.name} (dipendente)`)));
    drawTypes();
    if (preset) { // scelte già fatte: non si cambiano
      who.value = String(preset.workerId || '');
      drawTypes();
      if (![...type.options].some(o => Number(o.value) === preset.typeId)) return toast('Non trovo questo documento tra quelli da caricare: scegli tu quale', 'err'); // meglio sbloccare che caricare quello sbagliato
      type.value = String(preset.typeId);
      drawDate();
      sup.disabled = who.disabled = type.disabled = true;
    }
  };
  sup.addEventListener('change', loadSupplier);
  who.addEventListener('change', drawTypes);
  type.addEventListener('change', drawDate);
  drawDrop();
  await loadSupplier();
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const t = opts.docs.find(d => d.type_id === Number(type.value));
    if (!sup.value) return toast('Scegli il fornitore', 'err');
    if (!t) return toast('Scegli il documento', 'err');
    if (!file) return toast('Scegli il file', 'err');
    ok.disabled = true;
    try {
      const body = { worker_id: Number(who.value) || null, doc_type_id: t.type_id, avvisa: avvisa.checked,
        file: { nome: file.name, mime: file.type, base64: await readBase64(file) } };
      if (t.validity_rule === 'documento') body.valid_to = dateIn.value || null;
      else if (t.validity_rule !== 'nessuna') body.issued_on = dateIn.value || null;
      await post(`/api/hqse/fornitori/${sup.value}/documenti`, body);
      m.close();
      toast('Caricato: lo trovi in «Da verificare»');
      if (done) done();
    } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, 'Carica');
  const m = cvModal({
    title: 'Carica un documento',
    body: h('div.hq-form',
      h('p.hq-sub', 'Per un documento arrivato a HQSE via email o a mano. Entra in «Da verificare» come se l\'avesse caricato il fornitore: l\'AI lo legge e decide sempre una persona.'),
      fld('Fornitore', sup), fld('Di chi è', who),
      fld('Documento', type, 'Solo i documenti richiesti dalle sue checklist; se ce n\'è già uno approvato, questo diventa il rinnovo.'),
      dateBox, drop, h('label.hq-check', avvisa, 'Avvisa il fornitore che l\'abbiamo caricato noi')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// ── Scheda fornitore ────────────────────────────────────────────────────────────────────────────
async function supplierPage(box, id, cfg) {
  const s = await get(`/api/hqse/fornitori/${id}`);
  const d = s.docs || {};
  const tile = (label, big, sub, accent) => h('div.cv-card.hq-tile', { class: accent ? 'acc' : '' }, h('span.hq-lbl', label), h('span.hq-big', big), h('span.hq-sub', sub));
  const docsSub = dots([d.in_verifica && `${d.in_verifica} in verifica`, d.respinti && `${d.respinti} respint${d.respinti === 1 ? 'o' : 'i'}`, d.mancanti && `${d.mancanti} da caricare`, d.scaduti && `${d.scaduti} scadut${d.scaduti === 1 ? 'o' : 'i'}`]) || 'tutti in regola';
  const extra = s.checklists.filter(c => c.optional && c.ok).length;
  const reload = () => supplierPage(box, id, cfg);
  fill(box,
    h('a.cv-crumb', { href: '#/hqse/fornitori' }, ic('chevron-left', 14), 'Fornitori'),
    pageTop({
      eyebrow: dots(['Fornitori', s.tipo_label, s.vat && `P.IVA ${s.vat}`]),
      heading: title('', s.name),
      sub: h('span.hq-tags', pill(cfg.status[s.status], STATUS_TONE[s.status]), s.risk ? pill(`Rischio ${cfg.risks[s.risk].toLowerCase()}`, 'line') : null,
        s.whitelist === true ? pill('Whitelist: sì', 'line') : s.whitelist === false ? pill('Whitelist: no', 'line') : null,
        s.is_client ? pill('Anche cliente', 'line') : null,
        h('a.cv-pill.line', { href: `#/crm/scheda/${s.subject_id}` }, 'Scheda CRM')),
      actions: [h('button.btn', { type: 'button', on: { click: () => levelDialog(s, cfg, reload) } }, 'Livello proposto'), h('button.btn', { type: 'button', on: { click: () => invite(s, reload) } }, ic('send', 16), 'Invita al portale'), h('button.btn', { type: 'button', on: { click: () => editQualifica(s, cfg, reload) } }, 'Modifica qualifica')],
    }),
    h('section.hq-tiles',
      tile('Livello di qualifica', cfg.levels[s.level], extra ? `+ ${extra} ${extra === 1 ? 'certificazione' : 'certificazioni'} della CL6` : 'deciso da HQSE', true),
      tile('Documenti dell\'azienda', `${d.ok || 0} / ${d.total || 0}`, docsSub),
      tile('Dipendenti in regola', `${s.workers.ok} / ${s.workers.total}`, s.workers.total ? `${s.workers.total - s.workers.ok} con documenti mancanti` : 'arrivano dal portale (fase 2)'),
      tile('Cantieri', String(s.sites.length), s.sites.length ? s.sites.map(x => x.code).join(', ') : 'nessuno associato')),
    anagraficaCard(s, reload),
    checklistsCard(s, cfg, reload),
    vittoriaDocsCard(s.id),
    cantieriVittoriaCard(s.id),
    h('div.hq-two',
      h('div.hq-col', peopleCard(s)),
      h('div.hq-col',
        card({ title: 'Cantieri', icon: 'hard-hat', count: s.sites.length },
          s.sites.length ? s.sites.map(x => h('a.hq-ev', { href: `#/hqse/cantieri/${x.id}` }, h('span', h('b', x.code), ` · ${x.name}`))) : emptyState('hard-hat', 'Non è ancora associato a un cantiere: si fa dalla pagina Cantieri.', h('a.btn', { href: '#/hqse/cantieri' }, 'Vai ai cantieri'))),
        card({ title: 'Storico', icon: 'clock', count: s.history.length },
          s.history.length ? s.history.map(e => h('div.hq-ev', h('span', e.text), h('span.hq-sub', dots([e.actor ? `da ${e.actor}` : 'automatico', fmtDateTime(e.at)])))) : emptyState('clock', 'Niente ancora.')))));
}

// Riquadro «Anagrafica» (canvas approvato il 21/12/2026): tutti i dati dell'azienda; barra arancione = casella nata col file di Vittoria
function anagraficaCard(s, reload) {
  const f = (label, value, isNew) => h('div', { class: isNew ? 'hq-new' : '' }, h('span.hq-sub', label), h('div', value || h('span.hq-miss', 'manca')));
  const inAddr = s.city && (s.address || '').toLowerCase().includes(s.city.toLowerCase());
  const place = inAddr ? '' : [s.zip, s.city].filter(Boolean).join(' ');
  const prov = s.province && !(s.address || '').toUpperCase().includes(` ${s.province}`) ? `(${s.province})` : '';
  const mail = a => (a ? h('a', { href: `mailto:${a}` }, a) : '');
  const ext = u => (u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, u.replace(/^https?:\/\//, '')) : '');
  return h('section.cv-card.hq-anag',
    h('div.hq-anag-h', h('b', 'Anagrafica'), h('button.cv-lnk', { type: 'button', on: { click: () => anagraficaDialog(s, reload) } }, 'Modifica')),
    h('div.hq-ana',
      f('Denominazione', s.name), f('P.IVA', s.vat), f('Codice fiscale', s.tax_code),
      h('div.wide', f('Indirizzo', [[s.address, place].filter(Boolean).join(' — '), prov].filter(Boolean).join(' '))),
      f('Responsabile', s.manager, true), f('Telefono', s.phone), f('Attività', s.activity, true),
      f('Email', mail(s.email)), f('PEC', mail(s.pec)), f('Sito web', ext(s.website)),
      f('Codice Vittoria', s.vittoria_code, true), f('Creato in Vittoria il', dmy(s.vittoria_created_on), true), f('Anche cliente', s.is_client === true ? 'Sì' : s.is_client === false ? 'No' : '', true),
      h('div.wide', f('Note', s.notes))));
}

function anagraficaDialog(s, reload) {
  const t = (k, label, extra = {}) => { const i = input({ value: s[k] || '', ...extra }); i.dataset.k = k; return [k, fld(label, i)]; };
  const cl = h('select.input', { 'data-k': 'is_client' }, [['', 'Non indicato'], ['si', 'Sì'], ['no', 'No']].map(([k, l]) => h('option', { value: k, selected: k === (s.is_client === true ? 'si' : s.is_client === false ? 'no' : '') }, l)));
  const notes = h('textarea.input', { rows: 3, 'data-k': 'notes' }, s.notes || '');
  const fields = [t('name', 'Denominazione'), t('vat', 'P.IVA'), t('tax_code', 'Codice fiscale'), t('address', 'Indirizzo'), t('city', 'Città'), t('province', 'Provincia', { maxlength: 2 }), t('zip', 'CAP', { maxlength: 5 }),
    t('manager', 'Responsabile'), t('phone', 'Telefono'), t('activity', 'Attività'), t('email', 'Email', { type: 'email' }), t('pec', 'PEC', { type: 'email' }), t('website', 'Sito web'),
    t('vittoria_code', 'Codice Vittoria')];
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const body = { is_client: cl.value === '' ? null : cl.value === 'si', notes: notes.value };
    for (const [k, el] of fields) body[k] = el.querySelector('input').value.trim();
    ok.disabled = true;
    try { await patch(`/api/hqse/fornitori/${s.id}/anagrafica`, body); m.close(); toast('Anagrafica aggiornata'); reload(); } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, 'Salva');
  const m = cvModal({
    title: `Anagrafica di ${s.name}`,
    body: h('div.hq-form', h('div.hq-grid2', fields.map(([, el]) => el), fld('Anche cliente', cl)), fld('Note', notes), h('p.hq-sub', 'I dati dell\'azienda si salvano nel CRM (anagrafica unica), gli altri in HQSE.')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// «Checklist del fornitore» come in Vittoria RMS (guida riattivazione checklist, canvas del 23/12/2026)
const ORIGINE = { questionario: 'Questionario', vittoria: 'Vittoria', manuale: 'A mano', cantiere: 'Cantiere' };
const ORIGINE_IC = { questionario: 'file-text', vittoria: 'history', manuale: 'pointer', cantiere: 'folder' };
const FILTRI0 = { name: '', tipo: '', doc: '', docTipo: '', req: '', site: '', nonValid: false, daConv: false, validita: 'attuali' };

// menu a tre puntini / a tendina: un solo menu aperto alla volta
function opMenu(content, label, items, cls = 'hq-dots') {
  const panel = h('div.hq-menu-p', { hidden: true }, items.map(([icon, text, fn]) => h('button', { type: 'button', on: { click: () => { panel.hidden = true; fn(); } } }, ic(icon, 14), text)));
  const btn = h(`button.${cls}`, { type: 'button', 'aria-label': label, 'aria-haspopup': 'true', title: label, on: { click: e => { e.stopPropagation(); const open = panel.hidden; document.querySelectorAll('.hq-menu-p').forEach(x => { x.hidden = true; }); panel.hidden = !open; } } }, content);
  if (!window.__hqMenuClose) { window.__hqMenuClose = true; document.addEventListener('click', () => document.querySelectorAll('.hq-menu-p').forEach(x => { x.hidden = true; })); }
  return h('div.hq-menu', btn, panel);
}
const icBtn = (icon, label, fn, cls = '') => h(`button.hq-ic${cls}`, { type: 'button', 'aria-label': label, title: label, on: { click: fn } }, ic(icon, 15));

function checklistsCard(s, cfg, reload) {
  const closed = new Set(); // di base tutte aperte, come in Vittoria; si chiudono a mano
  const OK = ['approvato', 'in_scadenza'];
  const sel = (opts, val = '') => h('select.input', opts.map(([k, l]) => h('option', { value: k, selected: k === val }, l)));
  let F = { ...FILTRI0 };   // filtri applicati con «Cerca»
  let searchOpen = false;
  const body = h('div.hq-scroll');
  const panel = h('div.hq-srch', { hidden: true });
  const total = h('span');

  // ── la barra: tipo, checklist, Associa, cartella ──
  const have = () => new Set([...s.checklists, ...(s.inactive || [])].map(c => c.id));
  const tipoSel = sel([['privata', 'Privata'], ['commessa', 'Di commessa']], 'privata');
  const pickSel = h('select.input.hq-pickcl');
  const fillPick = () => {
    const hv = have();
    const list = cfg.checklists.filter(c => c.kind === 'fornitore' && !hv.has(c.id) && (tipoSel.value === 'commessa' ? c.commesse?.length : !c.commesse?.length));
    fill(pickSel, h('option', { value: '' }, 'Nessuna selezione'), list.map(c => h('option', { value: c.id }, `${c.code} ${c.name}`)));
  };
  tipoSel.addEventListener('change', fillPick);
  fillPick();
  const associa = h('button.btn', { type: 'button', on: { click: async () => {
    if (!pickSel.value) return toast('Scegli una checklist da associare', 'err');
    try { await post(`/api/hqse/fornitori/${s.id}/checklists`, { checklist_id: Number(pickSel.value) }); toast('Checklist associata'); reload(); } catch (e) { toast(e.message, 'err'); }
  } } }, 'Associa');
  const toggle = h('button.btn.btn-primary', { type: 'button', on: { click: () => { searchOpen = !searchOpen; panel.hidden = !searchOpen; toggle.lastChild.textContent = searchOpen ? 'Chiudi ricerca' : 'Apri ricerca'; } } }, ic('search', 14), h('span', 'Apri ricerca'));
  const bar = h('div.hq-clbar', toggle, h('span.hq-sub', 'Tipo di checklist:'), tipoSel, pickSel, associa,
    h('button.btn.hq-ic-w', { type: 'button', title: 'Tutte le checklist disponibili', 'aria-label': 'Tutte le checklist disponibili', on: { click: () => addChecklist(s, cfg, reload) } }, ic('folder', 15)));

  // ── il pannello «Ricerca documenti» ──
  const f = {
    name: input({ 'aria-label': 'Nome checklist' }),
    tipo: sel([['', 'Tutte'], ['obbl', 'Obbligatorie'], ['facolt', 'Facoltative']]),
    doc: input({ 'aria-label': 'Nome documento' }),
    docTipo: sel([['', 'Nessuna selezione'], ['bloccanti', 'Bloccanti per l\'accesso'], ['non_bloccanti', 'Non bloccanti'], ['con_modello', 'Con modello'], ['senza_modello', 'Senza modello']]),
    req: sel([['', 'Nessuna selezione'], ['si', 'Sì'], ['no', 'No']]),
    site: sel([['', 'Scegli un cantiere'], ...(s.sites || []).map(k => [k.code, `${k.code} ${k.name}`])]),
    nonValid: h('input', { type: 'checkbox' }),
    daConv: h('input', { type: 'checkbox' }),
    validita: sel([['attuali', 'Associazioni attuali'], ['tutte', 'Tutte le associazioni']]),
  };
  const read = () => ({ name: f.name.value, tipo: f.tipo.value, doc: f.doc.value, docTipo: f.docTipo.value, req: f.req.value, site: f.site.value, nonValid: f.nonValid.checked, daConv: f.daConv.checked, validita: f.validita.value });
  const cerca = h('button.btn.btn-primary', { type: 'button', on: { click: () => { F = read(); draw(); } } }, ic('filter', 14), 'Cerca');
  const pulisci = h('button.btn', { type: 'button', on: { click: () => {
    f.name.value = ''; f.doc.value = ''; for (const k of ['tipo', 'docTipo', 'req', 'site']) f[k].value = ''; f.validita.value = 'attuali'; f.nonValid.checked = false; f.daConv.checked = false;
    F = { ...FILTRI0 }; draw();
  } } }, 'Pulisci');
  [f.name, f.doc].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') cerca.click(); }));
  const cell = (l, n, hint) => h('label.hq-f', h('span', l), n);
  fill(panel, h('div.hq-srch-h', 'Ricerca documenti'), h('div.hq-srch-g',
    cell('Nome checklist', f.name), cell('Tipo', f.tipo), cell('Nome documento', f.doc), cell('Tipo documenti', f.docTipo), cell('Documenti obbligatori', f.req),
    cell('Cantiere', f.site), cell('Checklist non valide', f.nonValid), cell('Doc. da convalidare e rifiutati', f.daConv), cell('Validità cantiere', f.validita), h('div.hq-srch-b', cerca, pulisci)));

  // ── cosa mostrare ──
  const norm = t => String(t || '').toLowerCase();
  const docOk = x => (!F.doc || norm(x.name).includes(norm(F.doc)))
    && (!F.req || (F.req === 'si') === Boolean(x.required))
    && (!F.daConv || ['in_verifica', 'respinto', 'integrazione'].includes(x.state))
    && (!F.docTipo || (F.docTipo === 'bloccanti' ? x.blocking : F.docTipo === 'non_bloccanti' ? !x.blocking : F.docTipo === 'con_modello' ? x.has_template : !x.has_template));
  const view = () => {
    const filtriDoc = Boolean(F.doc || F.req || F.daConv || F.docTipo);
    const all = [...s.checklists, ...(F.nonValid || F.validita === 'tutte' ? s.inactive || [] : [])]; // le non valide stanno in fondo
    return all.filter(c => (!F.name || norm(`${c.code} ${c.name}`).includes(norm(F.name)))
      && (!F.tipo || (F.tipo === 'obbl' ? !c.optional : c.optional))
      && (!F.site || !c.commesse?.length || c.commesse.includes(F.site)))
      .map(c => ({ ...c, shown: c.docs.filter(docOk) })).filter(c => !filtriDoc || c.shown.length);
  };

  const prorogabile = x => x.document_id && ['approvato', 'in_scadenza', 'scaduto'].includes(x.state);
  const ops = (c, x) => h('div.hq-ops',
    s.status !== 'terminato' && !c.inactive ? icBtn('plus', 'Carica un documento', () => uploadDialog(s.id, { typeId: x.type_id, workerId: null }, reload)) : null,
    x.document_id ? opMenu(h('span', ic('file-text', 14), ic('chevron-down', 12)), 'Documento caricato', [
      ['eye', 'Apri', () => window.open(`/api/hqse/documenti/${x.document_id}/file`, '_blank', 'noopener')],
      ['download', 'Scarica', () => { const a = h('a', { href: `/api/hqse/documenti/${x.document_id}/file`, download: '' }); document.body.append(a); a.click(); a.remove(); }],
    ], 'hq-ic.pdf') : null,
    prorogabile(x) ? icBtn('clock', 'Proroga', () => prorogaDialog({ id: x.document_id, name: x.name, until: x.until }, reload)) : null,
    x.document_id ? icBtn('history', 'Storico del documento', () => storicoDialog(s, x)) : null,
    ['respinto', 'integrazione'].includes(x.state) ? h('span.hq-ic.warn', { title: x.reason || 'Documento da sistemare', role: 'img', 'aria-label': 'Documento da sistemare' }, ic('alert-triangle', 15)) : null);

  const docsTable = c => h('table.hq-ct',
    h('thead', h('tr', [['Documento'], ['Obbligatorio'], ['Cantiere'], ['Note allegato'], ['Valido dal'], ['Valido al'], ['Stato', 'Approvato, in verifica, da caricare, scaduto, respinto: lo stato del documento più recente'], ['Download modello'], ['Operazioni']].map(([t, i]) => h('th', i ? { title: i } : {}, t, i ? h('span.hq-i', ' ⓘ') : null)))),
    h('tbody', c.shown.map(x => h('tr', { class: OK.includes(x.state) ? 'ok' : x.required ? 'bad' : '' },
      h('td', h('div.hq-ct-n', h('span.hq-doc-n', x.blocking ? h('span.hq-lock', { title: 'Blocca il cantiere' }, ic('lock', 13), ' ') : null, x.name), x.validity || x.reason ? h('span.hq-sub', dots([x.validity, x.reason && `perché: ${x.reason}`])) : null)),
      h('td', x.required ? 'Sì' : 'No'),
      h('td', c.commesse?.length ? c.commesse.join(', ') : 'Tutti'),
      h('td', h('span.hq-note', x.note || ''), x.document_id ? h('button.cv-lnk.hq-note-b', { type: 'button', title: 'Scrivi una nota sul documento', on: { click: e => { e.stopPropagation(); noteDialog(x, reload); } } }, x.note ? 'Modifica' : 'Aggiungi') : null),
      h('td', x.issued_on ? fmtDate(x.issued_on) : ''),
      h('td', x.until ? fmtDate(x.until) : ''),
      h('td', x.state === 'da_caricare' && s.status !== 'terminato' && !c.inactive
        ? h('button.cv-pill.hq-go', { type: 'button', title: 'Carica il documento', on: { click: () => uploadDialog(s.id, { typeId: x.type_id, workerId: null }, reload) } }, ic('upload', 13), cfg.doc_states[x.state])
        : pill(cfg.doc_states[x.state], STATE_TONE[x.state])),
      h('td', x.has_template ? h('a.cv-pill.hq-dl', { href: `/api/hqse/doc-types/${x.type_id}/modello`, title: x.template || 'Scarica il modello', download: '' }, ic('download', 13), 'Scarica modello') : x.template ? h('span.hq-sub', x.template) : null),
      h('td', ops(c, x))))));

  const draw = () => {
    const list = view();
    total.textContent = `Totale: ${list.reduce((n, c) => n + c.shown.length, 0)}`;
    fill(body, list.length ? h('table.hq-clt',
      h('thead', h('tr', [['Checklist'], ['Azienda'], ['Assoc. cantieri'], ['Origine'], ['Operazioni']].map(([t]) => h('th', t)))),
      h('tbody', list.flatMap(c => {
        const shut = closed.has(c.id);
        const head = h('tr.hq-clh', { class: c.inactive ? 'off' : '' },
          h('td', h('button.hq-clb', { type: 'button', 'aria-expanded': String(!shut), on: { click: () => { shut ? closed.delete(c.id) : closed.add(c.id); draw(); } } },
            ic(shut ? 'chevron-right' : 'chevron-down', 16),
            h('span', h('b', `${c.code} ${c.name}`), h('span.hq-sub', dots([c.optional && 'facoltativa', c.inactive ? `Non valida dal ${dmy(c.valid_to)} · il fornitore non la vede` : `${c.ok} su ${c.total} in regola`]))))),
          h('td.hq-cc', { title: 'Checklist dell\'azienda' }, ic('house', 16), h('span.sr', 'Sì')),
          h('td.hq-cc', { title: c.commesse?.length ? c.commesse.join(', ') : 'Tutti i cantieri' }, ic('asterisk', 16), c.commesse?.length ? h('span.hq-sub', ` ${c.commesse.length}`) : h('span.sr', 'Tutti')),
          h('td.hq-cc', { title: ORIGINE[c.origin] || 'A mano' }, ic(ORIGINE_IC[c.origin] || 'pointer', 16), h('span.sr', ORIGINE[c.origin] || 'A mano')),
          h('td.hq-cc', h('div.hq-ops', icBtn('x', 'Togli la checklist dal fornitore', async () => { if (confirm(`Togliere «${c.name}» da ${s.name}?`)) { await del(`/api/hqse/fornitori/${s.id}/checklists/${c.id}`); reload(); } }),
            opMenu(ic('more', 16), `Operazioni su ${c.name}`, [['calendar', 'Scadenza', () => scadenzaDialog(s, c, reload)]]))));
        return shut ? [head] : [head, h('tr.hq-cld', h('td', { colspan: 5 }, h('div.hq-scroll', docsTable(c))))];
      }))) : emptyState('search', 'Nessuna checklist con questi filtri.'));
  };
  draw();
  const nonValide = (s.inactive || []).length;
  const printBtn = h('button.hq-ic.hq-pr', { type: 'button', title: 'Stampa', 'aria-label': 'Stampa', on: { click: () => { document.body.classList.add('hq-printing'); window.print(); document.body.classList.remove('hq-printing'); } } }, ic('printer', 15));
  return card({ title: 'Checklist', icon: 'list-checks', count: s.checklists.length },
    bar, panel,
    s.checklists.length || nonValide ? h('div.hq-clcard',
      h('div.hq-cl-t', h('b', 'Documenti'), h('span.hq-cl-r', total, printBtn)), body,
      nonValide && !F.nonValid && F.validita === 'attuali' ? h('p.hq-sub.hq-off-h', `${nonValide} checklist non valide: spunta «Checklist non valide» in «Apri ricerca» e premi Cerca per vederle in fondo.`) : null)
      : emptyState('list-checks', s.status === 'terminato' ? 'Fornitore terminato: solo storico, nessuna checklist. Se serve, associane una dalla barra qui sopra.' : 'Nessuna checklist: con «Materiali» o «Servizi» ne arrivano di base; puoi associarne altre dalla barra qui sopra.'),
    s.vehicle_list.length ? h('div.hq-veh', h('span.hq-lbl', 'Mezzi'), h('span', s.vehicle_list.map(m => dots([m.kind, m.plate])).join(' · '))) : null);
}

// storico di un documento: tutte le versioni caricate (icona «↺» di Vittoria)
async function storicoDialog(s, x) {
  const box = h('div.hq-scroll', loading());
  cvModal({ title: `Storico di «${x.name}»`, body: box, actions: [] });
  try {
    const { rows } = await get(`/api/hqse/fornitori/${s.id}/documenti-storico/${x.type_id}`);
    const ST = { in_verifica: 'In verifica', approvato: 'Approvato', respinto: 'Respinto', superato: 'Sostituito' };
    fill(box, rows.length ? h('table.hq-ct',
      h('thead', h('tr', ['Caricato il', 'Da', 'Stato', 'Valido dal', 'Valido al', 'Proroga', 'Motivo', ''].map(t => h('th', t)))),
      h('tbody', rows.map(r => h('tr',
        h('td', fmtDateTime(r.created_at)), h('td', r.uploaded_by || ''), h('td', ST[r.status] || r.status),
        h('td', r.issued_on ? fmtDate(r.issued_on) : ''), h('td', r.valid_to ? fmtDate(r.valid_to) : ''), h('td', r.extended_to ? fmtDate(r.extended_to) : ''),
        h('td', r.reason || ''), h('td', r.has_file ? h('a.cv-lnk', { href: `/api/hqse/documenti/${r.id}/file`, target: '_blank', rel: 'noopener' }, 'Apri') : null))))) : h('p.hq-sub', 'Nessun documento caricato.'));
  } catch (e) { fill(box, h('p.hq-sub', e.message)); }
}

// «Note allegato»: nota di HQSE su un documento caricato (la vedono solo gli utenti HQSE, non il fornitore)
function noteDialog(x, reload) {
  const t = h('textarea.input', { rows: 4, maxlength: 500 });
  t.value = x.note || '';
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    save.disabled = true;
    try { await put(`/api/hqse/documenti/${x.document_id}/nota`, { note: t.value.trim() }); m.close(); toast('Nota salvata'); reload(); } catch (e) { save.disabled = false; toast(e.message, 'err'); }
  } } }, 'Salva');
  const m = cvModal({ title: x.name, body: h('div.hq-form', fld('Nota sul documento', t, 'La vedono solo gli utenti HQSE, non il fornitore. Massimo 500 caratteri.')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), save] });
}

// «Documenti in Vittoria»: sola lettura, dal file DocumentStatus. Non conta nelle checklist di Alma. Senza dati, il riquadro non c'è.
const VD_TONE = { Approvato: 'gr', Scaduto: 'rd', Rifiutato: 'rd', 'In scadenza': 'am', 'In attesa di convalida': 'bl', 'Da inserire': 'line' };
// colori delle righe come in Vittoria: verde = approvato o in scadenza, rosa = scaduto o rifiutato, azzurro = in attesa di convalida.
// «Da inserire» resta bianco: il file non dice se il documento è obbligatorio.
const VD_ROW = { Approvato: 'vd-ok', 'In scadenza': 'vd-ok', Scaduto: 'vd-bad', Rifiutato: 'vd-bad', 'In attesa di convalida': 'vd-wait' };
function vittoriaDocsCard(supplierId) {
  const box = h('div');
  get(`/api/hqse/fornitori/${supplierId}/documenti-vittoria`).then(d => {
    if (!d.totale) return;
    let sel = '';
    let all = false;
    const body = h('div.hq-scroll');
    const day = v => dmy(v);
    const draw = () => {
      const list = d.righe.filter(r => !sel || r.state === sel);
      const shown = all ? list : list.slice(0, 60);
      fill(body, h('table.hq-ct.hq-vdt',
        h('thead', h('tr', ['Documento', 'Cantiere', 'Valido dal', 'Valido al', 'Stato'].map(t => h('th', t)))),
        h('tbody', shown.map(r => h('tr', { class: VD_ROW[r.state] || '' },
          h('td', h('div.hq-ct-n', h('span.hq-doc-n', r.doc_name))),
          h('td', r.site || ''),
          h('td', day(r.valid_from)),
          h('td', day(r.valid_to)),
          h('td', pill(r.state || 'Senza stato', VD_TONE[r.state] || 'line')))))),
      list.length > shown.length ? h('button.cv-lnk', { type: 'button', on: { click: () => { all = true; draw(); } } }, `Mostra tutti (${list.length})`) : null);
    };
    const filtri = seg([['', 'Tutti', d.totale], ...Object.entries(d.stati).map(([k, n]) => [k, k, n])], '', k => { sel = k; all = false; draw(); }, { label: 'Stato in Vittoria' });
    draw();
    fill(box, card({ title: 'Documenti in Vittoria', icon: 'file-text', count: d.totale },
      h('p.hq-sub', `Solo lettura: scatto del ${fmtDate(String(d.caricato_il).slice(0, 10))}. Non conta nelle checklist di Alma.`), filtri, body));
  }).catch(() => {});
  return box;
}

// Cantieri di Vittoria del fornitore (ALM2-233, sola lettura): dalla colonna «Cantiere» del file dei documenti; un cantiere per riga
function statiPills(stati) {
  return h('span.hq-tags', Object.entries(stati).map(([k, n]) => pill(`${n} ${k.toLowerCase()}`, VD_TONE[k] || 'line')));
}
function cantieriVittoriaCard(supplierId) {
  const box = h('div');
  get(`/api/hqse/fornitori/${supplierId}/cantieri-vittoria`).then(d => {
    if (!d.cantieri.length && !d.tutti) return;
    const body = h('div.hq-scroll', h('table.hq-ct.hq-vdt',
      h('thead', h('tr', ['Cantiere', 'In Alma Space', 'Documenti'].map(t => h('th', t)))),
      h('tbody',
        d.tutti ? h('tr', h('td', h('b', 'Tutti i cantieri')), h('td', h('span.hq-sub', 'vale per ogni cantiere')), h('td', statiPills(d.tutti.stati))) : null,
        d.cantieri.map(c => h('tr',
          h('td', h('b', c.site)),
          h('td', c.cantiere_id ? h('a.cv-lnk', { href: `#/hqse/cantieri/${c.cantiere_id}` }, c.cantiere) : h('span.hq-sub', 'nessun cantiere con questo codice')),
          h('td', statiPills(c.stati)))))));
    fill(box, card({ title: 'Cantieri in Vittoria', icon: 'hard-hat', count: d.cantieri.length },
      h('p.hq-sub', `Solo lettura: dal file dei documenti del ${fmtDate(String(d.caricato_il).slice(0, 10))}. Non cambia i cantieri associati in Alma Space.`), body));
  }).catch(() => {});
  return box;
}

// «Impostare la data di validità» (guida Vittoria): data vuota = riattiva; data passata = checklist non valida. Si scrive GG/MM/AAAA come in Vittoria.
function scadenzaDialog(s, c, reload) {
  const toIso = t => {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(t).trim());
    if (!m) return null;
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00Z`);
    return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) ? iso : null;
  };
  const d = input({ value: dmy(c.valid_to), placeholder: 'GG/MM/AAAA', inputmode: 'numeric', 'aria-label': 'Scadenza associazione', autofocus: true });
  const pick = h('input', { type: 'date', tabindex: '-1', 'aria-hidden': 'true', class: 'hq-datepick', on: { change: e => { d.value = dmy(e.target.value); } } });
  const cal = h('button.btn.hq-ic-w', { type: 'button', 'aria-label': 'Scegli dal calendario', on: { click: () => { pick.value = toIso(d.value) || ''; pick.showPicker?.(); } } }, ic('calendar', 15));
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    const txt = d.value.trim();
    const iso = txt ? toIso(txt) : null;
    if (txt && !iso) return toast('Scrivi la data come GG/MM/AAAA, per esempio 04/08/2025', 'err');
    ok.disabled = true;
    try {
      const r = await put(`/api/hqse/fornitori/${s.id}/checklists/${c.id}/scadenza`, { date_to: iso });
      m.close();
      toast(!iso ? 'Checklist riattivata' : r.valid ? 'Scadenza salvata' : 'Checklist non valida: il fornitore non la vede più');
      reload();
    } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, ic('check', 14), 'Conferma');
  const m = cvModal({
    title: 'Impostare la data di validità',
    body: h('div.hq-form', h('p.hq-sub', c.name), fld('Scadenza associazione', h('div.hq-datef', d, cal, pick), 'Lascia vuoto per riattivare la checklist: il fornitore la rivede e puoi scaricare i modelli. Con una data passata torna non valida.')),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, ic('x', 14), 'Annulla'), ok],
  });
}

function addChecklist(s, cfg, reload) {
  const have = new Set([...s.checklists, ...(s.inactive || [])].map(c => c.id));
  const options = cfg.checklists.filter(c => c.kind === 'fornitore' && !have.has(c.id));
  const m = cvModal({
    title: `Aggiungi una checklist a ${s.name}`,
    body: h('div.hq-pick', options.map(c => h('button.hq-pick-i', { type: 'button', on: { click: async () => {
      try { await post(`/api/hqse/fornitori/${s.id}/checklists`, { checklist_id: c.id }); m.close(); reload(); } catch (e) { toast(e.message, 'err'); }
    } } }, h('b', `${c.code} ${c.name}`), h('span.hq-sub', dots([`${c.docs} documenti`, c.optional && 'facoltativa', c.commesse?.length && `solo ${c.commesse.join(', ')}`]))))),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Chiudi')],
  });
}

function editQualifica(s, cfg, reload) {
  const sel = (obj, val) => h('select.input', Object.entries(obj).map(([k, l]) => h('option', { value: k, selected: k === val }, l)));
  const st = sel(cfg.status, s.status);
  const lv = sel(cfg.levels, s.level);
  const rk = sel({ ...cfg.risks, '': 'Non indicato' }, s.risk);
  const wl = h('select.input', [['', 'Non indicato'], ['si', 'Sì'], ['no', 'No']].map(([k, l]) => h('option', { value: k, selected: k === (s.whitelist === true ? 'si' : s.whitelist === false ? 'no' : '') }, l)));
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    try {
      await patch(`/api/hqse/fornitori/${s.id}`, { status: st.value, level: lv.value, risk: rk.value, whitelist: wl.value === '' ? null : wl.value === 'si' });
      m.close(); toast('Qualifica aggiornata'); reload();
    } catch (e) { toast(e.message, 'err'); }
  } } }, 'Salva');
  const m = cvModal({
    title: 'Modifica qualifica',
    body: h('div.hq-grid2', fld('Stato', st), fld('Livello di qualifica', lv), fld('Rischio', rk), fld('Iscritto alla whitelist', wl)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// ── Checklist e regole ──────────────────────────────────────────────────────────────────────────
async function rulesPage(box, cfg, sel) {
  const lists = cfg.checklists;
  const current = lists.find(c => c.id === sel.checklist) || lists.find(c => c.code === 'CL3') || lists[0];
  const cl = await get(`/api/hqse/checklists/${current.id}`);
  const docId = sel.doc && cl.docs.some(d => d.id === sel.doc) ? sel.doc : cl.docs[0]?.id;
  const groups = [
    ['Dell\'azienda', lists.filter(c => c.kind === 'fornitore' && !c.commesse.length)],
    ['Per commessa', lists.filter(c => c.kind === 'fornitore' && c.commesse.length)],
    ['Dei dipendenti', lists.filter(c => c.kind === 'risorsa')],
    ['Dei mezzi', lists.filter(c => c.kind === 'mezzo')],
  ];
  const nav = h('section.cv-card.hq-nav', { 'aria-label': 'Checklist' }, groups.map(([label, items]) => [
    h('span.hq-lbl.hq-nav-l', `${label} · ${items.length}`),
    items.map(c => h('a.hq-nav-i', { href: `#/hqse/regole/${c.id}`, class: c.id === current.id ? 'on' : '', 'aria-current': c.id === current.id ? 'page' : null },
      h('span', c.kind === 'fornitore' ? `${c.code} ${c.name}` : c.name), h('span.hq-sub', c.commesse.length > 1 ? `${c.commesse.length} cantieri` : c.commesse[0] || String(c.docs)))),
  ]));
  const tipi = cfg.tipi_appalto.filter(t => t.checklists.includes(cl.code)).map(t => `«${t.label}»`);
  const table = h('section.cv-card.hq-tab',
    h('div.hq-tab-h', h('b', cl.kind === 'fornitore' ? `${cl.code} ${cl.name}` : cl.name),
      h('span.hq-sub', cl.commesse.length ? `solo ${cl.commesse.join(', ')}` : tipi.length ? `da ${tipi.join(', ')} nel questionario` : KIND_LABEL[cl.kind])),
    h('div.hq-scroll', h('table.hq-t',
      h('thead', h('tr', h('th', 'Documento'), h('th', 'Vale'), h('th', 'Blocca'), h('th', { title: 'Un documento non obbligatorio, finché manca, non conta nei documenti in regola e non blocca' }, 'Obbligatorio'))),
      h('tbody', cl.docs.map(d => {
        const chk = h('input', { type: 'checkbox', checked: d.required !== false, 'aria-label': `${d.name}: obbligatorio`, on: {
          click: e => e.stopPropagation(),
          change: async e => { try { await put(`/api/hqse/checklists/${cl.id}/docs/${d.id}`, { required: e.target.checked }); toast(e.target.checked ? 'Obbligatorio' : 'Non obbligatorio'); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'err'); } } } });
        return h('tr', { class: d.id === docId ? 'on' : '', on: { click: () => go(`#/hqse/regole/${cl.id}/${d.id}`) } },
          h('td', h('a', { href: `#/hqse/regole/${cl.id}/${d.id}` }, d.name)), h('td.hq-sub', d.validity), h('td', d.blocking ? 'sì' : 'no'), h('td', chk));
      })))),
    h('div.hq-tab-f', link('Aggiungi un documento', { on: { click: () => addDoc(cl) } })));
  const editor = h('section.cv-card.hq-ed', loading());
  fill(box,
    top('Le regole le', 'scriviamo noi', 'Checklist e documenti: quanto vale ogni documento, quando avvisare, cosa blocca il cantiere e cosa controlla l\'AI.',
      [h('button.btn.btn-primary', { type: 'button', on: { click: () => newChecklist() } }, 'Nuova checklist')]),
    h('div.hq-rules', nav, table, editor));
  if (docId) docEditor(editor, docId, cfg, () => rulesPage(box, cfg, { checklist: cl.id, doc: docId }));
  else fill(editor, emptyState('file-text', 'Questa checklist non ha ancora documenti.'));
}

async function docEditor(box, id, cfg, reload) {
  const t = await get(`/api/hqse/doc-types/${id}`);
  const instr = h('textarea.input', { rows: 3 }, t.instructions);
  const rule = h('select.input', Object.entries(cfg.rules).map(([k, l]) => h('option', { value: k, selected: k === t.validity_rule }, l)));
  const months = input({ type: 'number', min: 1, max: 240, value: t.validity_months ?? '', 'aria-label': 'Mesi' });
  const monthsBox = fld('Mesi', months);
  const showMonths = () => { monthsBox.hidden = !['firma', 'rilascio', 'attestato'].includes(rule.value); };
  rule.addEventListener('change', showMonths);
  showMonths();
  const notice = input({ value: (t.notice_days || []).join(', '), 'aria-label': 'Reminder' });
  const grace = input({ type: 'number', min: 0, max: 365, value: t.grace_days });
  const tpl = input({ value: t.template_name, placeholder: 'nessuno' });
  // file del modello (canvas del 23/12/2026): si scarica dalla checklist del fornitore col pulsante verde
  const tplFile = h('div.hq-tpl');
  const drawTpl = f => {
    const pick = h('input', { type: 'file', accept: '.pdf,.doc,.docx,image/png,image/jpeg,image/webp', hidden: true, on: { change: async e => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) return toast('Il file supera 8 MB', 'err');
      try {
        await put(`/api/hqse/doc-types/${t.id}/modello`, { file: { nome: file.name, mime: file.type, base64: await readBase64(file) } });
        toast('Modello caricato'); cfgCache = null; reload();
      } catch (er) { toast(er.message, 'err'); }
    } } });
    fill(tplFile, pick, f ? h('span', ic('file-text', 16), ' ', h('b', f.name), h('span.hq-sub', ` · ${Math.max(1, Math.round(f.size / 1024))} KB`)) : h('span.hq-sub', 'Nessun file: il pulsante «Scarica modello» compare quando lo carichi.'),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => pick.click() } }, f ? 'Sostituisci' : 'Carica il file'),
      f ? h('button.btn.btn-sm', { type: 'button', on: { click: async () => { await del(`/api/hqse/doc-types/${t.id}/modello`); toast('Modello tolto'); cfgCache = null; reload(); } } }, 'Togli') : null);
  };
  drawTpl(t.template_file);
  const blocking = h('input', { type: 'checkbox', checked: t.blocking });
  const checks = [...(t.ai_checks || [])];
  const checksBox = h('div.hq-checks');
  const drawChecks = () => fill(checksBox, checks.map((c, i) => h('div.hq-rule',
    h('input.input', { value: c.text, 'aria-label': 'Controllo', on: { input: e => { checks[i].text = e.target.value; } } }),
    h('select.input.hq-onfail', { 'aria-label': 'Se non va', on: { change: e => { checks[i].on_fail = e.target.value; } } },
      h('option', { value: 'respingi', selected: c.on_fail !== 'chiedi' }, 'se no: respingi'), h('option', { value: 'chiedi', selected: c.on_fail === 'chiedi' }, 'se no: incerto')),
    h('button.btn.btn-ghost.btn-sm', { type: 'button', 'aria-label': 'Togli il controllo', on: { click: () => { checks.splice(i, 1); drawChecks(); } } }, ic('x', 14)))),
    checks.length ? null : h('p.hq-sub', 'Nessun controllo ancora: l\'AI guarderà solo date e intestatario.'));
  drawChecks();
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    save.disabled = true;
    try {
      await put(`/api/hqse/doc-types/${t.id}`, {
        instructions: instr.value, validity_rule: rule.value, validity_months: monthsBox.hidden ? null : Number(months.value),
        notice_days: notice.value.split(/[,;\s]+/).filter(Boolean).map(Number), grace_days: Number(grace.value) || 0,
        template_name: tpl.value, blocking: blocking.checked, ai_checks: checks,
      });
      toast('Regole salvate');
      cfgCache = null;
      reload();
    } catch (e) { save.disabled = false; toast(e.message, 'err'); }
  } } }, 'Salva');
  fill(box,
    h('span.hq-accent', { 'aria-hidden': 'true' }),
    h('b.hq-ed-t', t.name),
    h('span.hq-sub', dots([`in ${t.checklists.map(c => c.code.startsWith('R-') || c.code.startsWith('M-') ? c.name : c.code).join(', ')}`, t.uploaded_by_suppliers ? `caricato da ${t.uploaded_by_suppliers} fornitori` : null])),
    fld('Istruzioni per il fornitore', instr),
    h('div.hq-grid2', fld('Validità', rule), monthsBox, fld('Reminder (giorni prima)', notice, 'Es. 30, 15, 7'), fld('Proroga dopo la scadenza (giorni)', grace), fld('Modello da scaricare', tpl), h('div.cv-fld', h('span', 'Modello del documento (PDF o Word, fino a 8 MB)'), tplFile)),
    h('label.hq-check', blocking, 'Bloccante per il cantiere'),
    h('div.hq-ai-h', h('span.hq-lbl', 'Controlli dell\'AI'), link('Aggiungi un controllo', { on: { click: () => { checks.push({ text: '', on_fail: 'respingi' }); drawChecks(); checksBox.querySelector('.hq-rule:last-child input')?.focus(); } } })),
    checksBox,
    h('div.hq-ed-f', h('span.hq-sub', 'Cambiare una regola non tocca i documenti già approvati.'), save));
}

function addDoc(cl) {
  const name = input({ autofocus: true, placeholder: 'Es. Certificato antincendio del deposito' });
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    try { const r = await post(`/api/hqse/checklists/${cl.id}/docs`, { name: name.value }); m.close(); go(`#/hqse/regole/${cl.id}/${r.doc_type_id}`); } catch (e) { toast(e.message, 'err'); }
  } } }, 'Aggiungi');
  const m = cvModal({ title: `Nuovo documento in ${cl.name}`, body: fld('Nome del documento', name, 'Poi scegli validità, reminder e controlli.'), actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok] });
}

function newChecklist() {
  const name = input({ autofocus: true, placeholder: 'Es. Commessa Hera' });
  const kind = h('select.input', Object.entries(KIND_LABEL).map(([k, l]) => h('option', { value: k }, l)));
  const commesse = input({ placeholder: 'Es. AL 4005, AL 4006 (vuoto = tutti i cantieri)' });
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    try {
      const c = await post('/api/hqse/checklists', { name: name.value, kind: kind.value, commesse: commesse.value.split(',').map(x => x.trim()).filter(Boolean) });
      m.close(); cfgCache = null; go(`#/hqse/regole/${c.id}`);
    } catch (e) { toast(e.message, 'err'); }
  } } }, 'Crea');
  const m = cvModal({ title: 'Nuova checklist', body: h('div.hq-form', fld('Nome', name), fld('Di chi', kind), fld('Solo per queste commesse', commesse)), actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok] });
}

// ── portale: chi ci entra e invito (fase 2) ─────────────────────────────────────────────────────
function peopleCard(s) {
  const body = h('div', loading());
  get(`/api/hqse/fornitori/${s.id}/persone`).then(rows => fill(body, rows.length
    ? rows.map(p => h('div.hq-ev', h('span', h('b', p.name || p.email), ` · ${p.role === 'referente' ? 'referente' : p.can_upload ? 'collega' : 'solo vedere'}`),
      h('span.hq-sub', dots([p.email, p.last_login ? `ultimo accesso ${fmtDate(p.last_login)}` : 'non è ancora entrato']))))
    : emptyState('send', 'Nessuno entra ancora nel portale: invita il referente.'))).catch(() => fill(body));
  return card({ title: 'Portale del fornitore', icon: 'users' }, body);
}

function invite(s, reload) {
  const email = input({ type: 'email', autofocus: true, placeholder: 'nome@azienda.it' });
  const name = input({ placeholder: 'Nome e cognome' });
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    ok.disabled = true;
    try { await post(`/api/hqse/fornitori/${s.id}/invita`, { email: email.value, name: name.value }); m.close(); toast(`Invito mandato a ${email.value}`); reload(); } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, 'Manda l\'invito');
  const m = cvModal({
    title: `Invita ${s.name} al portale`,
    body: h('div.hq-form', fld('Email', email, 'Riceve un link per entrare: niente password. Poi, ogni 30 giorni, un codice via email.'), fld('Nome', name)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// ── Widget del sito (tavola 2) ─────────────────────────────────────────────────────────────────
async function widgetPage(box, cfg) {
  const w = await get('/api/hqse/widget');
  const st = w.settings;
  const titolo = input({ value: st.titolo });
  const testo = h('textarea.input', { rows: 3 }, st.testo);
  const grazie = input({ value: st.grazie });
  const privacy = input({ value: st.privacy_url, placeholder: 'https://www.almacis.it/privacy' });
  const avvisa = input({ value: st.avvisa, placeholder: 'qualifica@almacis.it', type: 'email' });
  const chosen = new Set(st.tipi);
  const tipi = w.tipi.map(t => {
    const ck = h('input', { type: 'checkbox', checked: chosen.has(t.key), on: { change: e => { if (e.target.checked) chosen.add(t.key); else chosen.delete(t.key); } } });
    const cl = cfg.tipi_appalto.find(x => x.key === t.key)?.checklists || [];
    return h('label.hq-wrow', ck, h('b', t.label), h('span.hq-sub', cl.length ? `Checklist ${cl.join(' + ')}` : 'Solo anagrafica'));
  });
  const cb = (...kids) => h('div.hq-cb', ...kids);
  const snippet = `<div id="alma-fornitori"></div>\n<script src="${location.origin}/fornitori/widget.js" async></script>`;
  const save = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    save.disabled = true;
    try {
      await put('/api/hqse/widget', { titolo: titolo.value, testo: testo.value, grazie: grazie.value, privacy_url: privacy.value, avvisa: avvisa.value, tipi: [...chosen] });
      toast('Widget aggiornato: sul sito si vede subito');
    } catch (e) { toast(e.message, 'err'); }
    save.disabled = false;
  } } }, 'Pubblica le modifiche');
  fill(box,
    top('Quello che i fornitori', 'vedono sul sito', 'Il widget di registrazione su almacis.it: i testi si cambiano da qui, senza toccare il sito.',
      [h('a.btn', { href: '/fornitori', target: '_blank', rel: 'noopener' }, 'Apri il portale'), save]),
    h('div.hq-two.hq-wpage',
      card({ title: 'Testi', icon: 'file-text' },
        cb(h('div.hq-form', fld('Titolo', titolo), fld('Testo di presentazione', testo), fld('Messaggio dopo l\'invio', grazie),
          h('div.cv-fld', h('span', 'Tipi di appalto nel modulo'), h('div.hq-wlist', tipi), h('span.cv-hint', 'Ognuno porta le sue checklist: si cambiano in Checklist e regole.')),
          fld('Link all\'informativa privacy', privacy)))),
      h('div.hq-col',
        card({ title: 'Codice da incollare sul sito', icon: 'globe' },
          cb(h('p.hq-sub', 'Una volta sola, in un blocco HTML della pagina Fornitori. Poi i testi si cambiano solo da qui.'),
            h('pre.hq-code', snippet),
            h('div', h('button.btn', { type: 'button', on: { click: () => navigator.clipboard.writeText(snippet).then(() => toast('Codice copiato')) } }, ic('copy', 16), 'Copia il codice')))),
        card({ title: 'Sicurezza e avvisi', icon: 'shield-check' },
          cb(h('div.hq-evs',
            h('div.hq-ev', h('span', 'Siti autorizzati'), h('span.hq-sub', w.origins.join(', '))),
            h('div.hq-ev', h('span', 'Contro i robot'), h('span.hq-sub', 'Campo esca nascosto e limite di invii per rete')),
            h('div.hq-ev', h('span', 'Partita IVA già registrata'), h('span.hq-sub', 'Manda il link solo se l\'email è di chi entra già nel portale'))),
            fld('Avvisa di ogni registrazione', avvisa, 'Un\'email per ogni fornitore nuovo (vuoto = nessuno)'))),
        h('section.hq-tiles2',
          h('div.cv-card.hq-tile', h('span.hq-lbl', 'Nuovi in 30 giorni'), h('span.hq-big', String(w.stats?.nuovi ?? 0))),
          h('div.cv-card.hq-tile', h('span.hq-lbl', 'Non sono mai entrati'), h('span.hq-big', String(w.stats?.mai ?? 0)))))));
}

// ── fase 3 (ALM2-103): coda «Da verificare», scrivania, esito, qualità dell'AI, livello ────────────
const PROP = { approvabile: ['Approvabile', 'gr'], respingere: ['Da respingere', 'rd'], incerto: ['Incerto', 'am'] };
const propPill = p => (p ? pill(PROP[p][0], PROP[p][1]) : pill('Da leggere', 'line'));
const ago = iso => { const d = Math.floor((Date.now() - new Date(iso)) / 864e5); return d <= 0 ? 'oggi' : d === 1 ? 'ieri' : `${d} giorni fa`; };
const whoOf = r => dots([r.worker, r.vehicle, r.supplier]);

async function queuePage(box) {
  let filtro = 'tutti';
  const list = h('section.cv-card.hq-q');
  const head = h('div');
  const load = async () => {
    const q = await get(`/api/hqse/verifica?filtro=${filtro}`);
    const c = q.counts;
    fill(head,
      top(`${c.tutti} documenti`, c.bloccanti ? `${c.bloccanti} bloccano un cantiere` : 'da verificare', 'L\'AI ha letto ogni documento e propone un esito; decidi tu.',
        [q.rows[0] ? h('a.btn.btn-primary', { href: `#/hqse/verifica/${q.rows[0].id}` }, 'Inizia dal più urgente') : null]),
      h('section.hq-tiles',
        h('div.cv-card.hq-tile.acc', h('span.hq-lbl', 'Bloccano un cantiere'), h('span.hq-big', String(c.bloccanti)), h('span.hq-sub', 'il fornitore è atteso in cantiere')),
        h('div.cv-card.hq-tile', h('span.hq-lbl', 'Proposta: approvabile'), h('span.hq-big', String(c.approvabili)), h('span.hq-sub', c.rapidi ? `${c.rapidi} con l'approvazione rapida` : 'tutti da confermare')),
        h('div.cv-card.hq-tile', h('span.hq-lbl', 'Da guardare bene'), h('span.hq-big', String(c.respingere + c.incerti)), h('span.hq-sub', `${c.respingere} da respingere · ${c.incerti} incerti`)),
        h('div.cv-card.hq-tile', h('span.hq-lbl', 'Il più vecchio'), h('span.hq-big', c.tutti ? `${q.oldest_days} ${q.oldest_days === 1 ? 'giorno' : 'giorni'}` : '—'), h('span.hq-sub', 'obiettivo: entro 2 giorni lavorativi'))),
      h('div.hq-bar', seg([['tutti', 'Tutti', c.tutti], ['bloccanti', 'Bloccano un cantiere', c.bloccanti], ['approvabili', 'Approvabili', c.approvabili], ['respingere', 'Da respingere', c.respingere], ['incerti', 'Incerti', c.incerti]], filtro, k => { filtro = k; load(); }, { label: 'Filtro' })));
    fill(list,
      c.rapidi ? h('div.hq-qbar', h('span', h('b', `${c.rapidi} approvabili`), ' di tipi con l\'approvazione rapida accesa'),
        h('button.btn.btn-primary', { type: 'button', on: { click: async () => { const r = await post('/api/hqse/verifica/rapida', {}); toast(`Approvati ${r.approvati} documenti`); load(); } } }, `Approva i ${c.rapidi}`)) : null,
      q.rows.length ? h('div.hq-scroll', h('table.hq-t.hq-tq',
        h('thead', h('tr', h('th', 'Documento'), h('th', 'Di chi'), h('th', 'Proposta dell\'AI'), h('th', 'Urgenza'), h('th', 'Caricato'))),
        h('tbody', q.rows.map(r => h('tr', { class: r.urgent ? 'urg' : '', on: { click: () => go(`#/hqse/verifica/${r.id}`) } },
          h('td', h('a', { href: `#/hqse/verifica/${r.id}` }, r.type), r.why ? h('div.hq-sub', r.why) : null),
          h('td', whoOf(r)),
          h('td', propPill(r.proposal)),
          h('td', r.urgent ? pill(`Cantiere ${r.sites}`, 'dark') : r.escalated ? pill('Parere QHSE chiesto', 'am') : pill('—', 'line')),
          h('td.hq-sub', ago(r.created_at)))))))
        : emptyState('shield-check', filtro === 'tutti' ? 'Niente da verificare: la coda è vuota.' : 'Nessun documento con questo filtro.'));
  };
  fill(box, head, list);
  await load();
}

async function reviewPage(box, id, cfg) {
  const d = await get(`/api/hqse/documenti/${id}`);
  const ai = d.ai || { checks: [] };
  const fileUrl = `/api/hqse/documenti/${d.id}/file`;
  const isPdf = /\.pdf$/i.test(d.file_name);
  const preview = /\.(png|jpe?g|webp)$/i.test(d.file_name) ? h('img.hq-prev', { src: fileUrl, alt: d.file_name }) : isPdf ? h('iframe.hq-prev', { src: fileUrl, title: d.file_name }) : h('div.hq-sub', 'Anteprima non disponibile: apri il file.');
  const decided = d.status !== 'in_verifica';
  const reload = () => reviewPage(box, id, cfg);
  const next = async () => {
    const q = await get('/api/hqse/verifica');
    const n = q.rows.find(r => r.id !== d.id);
    go(n ? `#/hqse/verifica/${n.id}` : '#/hqse/verifica');
  };
  // casi dubbi (criteri dell'Ufficio QHSE, 27/11/2026): si chiede il parere prima di approvare
  const askQhse = () => {
    const nota = h('textarea.input', { rows: 3, placeholder: 'Es. attestato di un ente che non conosciamo, idoneità con limitazioni…' }, ai.escalate_reason || '');
    const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
      ok.disabled = true;
      try { await post(`/api/hqse/documenti/${d.id}/segnala`, { nota: nota.value }); m.close(); toast('Chiesto il parere dell\'Ufficio QHSE'); reload(); } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
    } } }, 'Chiedi il parere');
    const m = cvModal({ title: 'Chiedi all\'Ufficio QHSE', body: h('div.hq-form', h('p.hq-sub', 'Il documento resta in verifica finché non c\'è il parere: per approvarlo andrà scritto.'), h('label.cv-fld', h('span', 'Il dubbio'), nota)), actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok] });
  };
  const approve = async () => {
    if (d.escalated) {
      const parere = h('textarea.input', { rows: 3, placeholder: 'Es. Aristide: ente accreditato in Regione, va bene' });
      const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        ok.disabled = true;
        try { await post(`/api/hqse/documenti/${d.id}/esito`, { esito: 'approvato', parere: parere.value }); m.close(); toast('Approvato'); next(); } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
      } } }, 'Approva');
      const m = cvModal({ title: `Approva «${d.type}»`, body: h('div.hq-form', h('label.cv-fld', h('span', 'Parere dell\'Ufficio QHSE'), parere, h('span.cv-hint', 'Resta nello storico del fornitore con il tuo nome.'))), actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok] });
      return;
    }
    try { await post(`/api/hqse/documenti/${d.id}/esito`, { esito: 'approvato' }); toast('Approvato'); next(); } catch (e) { toast(e.message, 'err'); }
  };
  fill(box,
    h('a.cv-crumb', { href: '#/hqse/verifica' }, ic('chevron-left', 14), 'Da verificare'),
    pageTop({
      eyebrow: dots(['Da verificare', d.worker ? `dipendente di ${d.supplier}` : d.supplier]),
      heading: title('', d.type, d.worker ? `di ${d.worker}` : d.vehicle ? `· ${d.vehicle}` : `di ${d.supplier}`),
      sub: h('span.hq-tags', d.blocking ? pill('Bloccante', 'rd') : null, d.urgent ? pill(`Cantiere ${d.sites}`, 'dark') : null, pill(dots([d.type_info.validity, `caricato ${ago(d.created_at)}`]), 'line'), d.previous ? pill('Rinnovo', 'bl') : null),
    }),
    h('div.hq-two.hq-rev',
      card({ title: d.file_name || 'Documento', icon: 'file-text', right: h('a.cv-lnk', { href: fileUrl, target: '_blank', rel: 'noopener' }, 'Apri a tutto schermo') }, preview),
      h('section.cv-card.hq-ed',
        h('span.hq-accent', { 'aria-hidden': 'true' }),
        h('div.hq-ai-h', h('span.hq-lbl', 'Proposta dell\'AI'), propPill(d.proposal)),
        d.ai_status === 'fatto' ? null : h('p.hq-sub', d.ai_status === 'attesa' ? 'L\'AI sta ancora leggendo il documento.' : (ai.notes || []).join(' ') || 'Senza lettura dell\'AI: guarda tu il documento.'),
        ai.checks.length ? h('div', ai.checks.map(c => h('div.hq-chk', h('span', { class: c.ok === true ? 'ok' : c.ok === false ? 'no' : 'nd', 'aria-label': c.ok === true ? 'superato' : c.ok === false ? 'non superato' : 'non verificato' }, c.ok === true ? '✓' : c.ok === false ? '✕' : '?'),
          h('span', h('span', { class: c.ok === false ? 'hq-strong' : '' }, c.text), c.nota ? h('span.hq-sub', ` · ${c.nota}`) : null)))) : null,
        d.declared?.ccnl || d.declared?.medico ? h('p.hq-sub', `Dichiarato dall'azienda: ${dots([d.declared.ccnl && `CCNL ${d.declared.ccnl}`, d.declared.medico && `medico ${d.declared.medico}`])}`) : null,
        ai.reason ? h('div.hq-why', h('b', 'Motivo proposto per il fornitore: '), ai.reason) : null,
        ai.escalate && !d.escalated ? h('div.hq-why.am', h('b', `Da sentire l'Ufficio QHSE: ${ai.escalate_reason || 'conflitto d\'interessi dichiarato'}. `), 'Chiedi il parere prima di decidere.',
          h('div', { style: { marginTop: '8px' } }, h('button.btn', { type: 'button', on: { click: askQhse } }, 'Chiedi all\'Ufficio QHSE'))) : null,
        d.escalated && !decided ? h('div.hq-why.am', h('b', 'Parere dell\'Ufficio QHSE chiesto. '), 'Per approvare scrivi il parere ricevuto.') : null,
        decided ? h('p.hq-sub', `Già deciso: ${cfg.doc_states[d.status] || d.status}.`) : h('div.hq-ed-f',
          h('span', h('button.cv-lnk', { type: 'button', on: { click: async () => { await post(`/api/hqse/documenti/${d.id}/rileggi`, {}); toast('Lettura rifatta'); reload(); } } }, 'Fai rileggere all\'AI'),
            d.escalated ? null : [' · ', h('button.cv-lnk', { type: 'button', on: { click: askQhse } }, 'Chiedi all\'Ufficio QHSE')]),
          h('div.pr-acts',
            h('button.btn', { type: 'button', on: { click: () => outcome(d, 'integrazione', next) } }, 'Chiedi un\'integrazione'),
            h('button.btn', { type: 'button', on: { click: () => outcome(d, 'respinto', next) } }, 'Respingi'),
            h('button.btn.btn-primary', { type: 'button', on: { click: approve } }, d.proposal === 'approvabile' ? 'Approva' : 'Approva comunque'))),
        h('p.hq-sub', 'L\'esito porta il tuo nome e l\'ora; il fornitore riceve subito l\'email.'))));
}

// respingere o chiedere un'integrazione (tavola 17)
function outcome(d, esito, next) {
  const chosen = new Set();
  const motivi = h('div.hq-chips', d.motivi.map(m => {
    const b = h('button.cv-chip', { type: 'button', 'aria-pressed': 'false', on: { click: () => { if (chosen.has(m)) chosen.delete(m); else chosen.add(m); b.classList.toggle('on', chosen.has(m)); b.setAttribute('aria-pressed', String(chosen.has(m))); } } }, m);
    return b;
  }));
  const reason = h('textarea.input', { rows: 4 }, d.ai?.reason || '');
  const cm = h('input', { type: 'checkbox', checked: Boolean(d.urgent) });
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    ok.disabled = true;
    try {
      await post(`/api/hqse/documenti/${d.id}/esito`, { esito, motivi: [...chosen], reason: reason.value, avvisa_capocommessa: cm.checked });
      m.close(); toast(esito === 'respinto' ? 'Respinto: il fornitore è avvisato' : 'Integrazione chiesta'); next();
    } catch (e) { ok.disabled = false; toast(e.message, 'err'); }
  } } }, esito === 'respinto' ? 'Respingi e avvisa' : 'Chiedi e avvisa');
  const m = cvModal({
    title: `${esito === 'respinto' ? 'Respingi' : 'Chiedi un\'integrazione per'} «${d.type}»`,
    body: h('div.hq-form',
      h('p.hq-sub', esito === 'respinto' ? 'Il documento non vale: il fornitore ne carica un altro.' : 'Il documento va bene ma manca un pezzo: il fornitore lo completa.'),
      h('div.cv-fld', h('span', 'Perché · uno o più motivi'), motivi),
      fld('Cosa leggerà il fornitore', reason, d.ai?.reason ? 'Scritto dall\'AI: puoi cambiarlo.' : null),
      d.sites ? h('label.hq-check', cm, `Avvisa anche il capocommessa (${d.sites})`) : null),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), ok],
  });
}

// qualità dell'AI (tavola 20)
async function qualityPage(box) {
  const q = await get('/api/hqse/qualita');
  const t = q.total;
  fill(box,
    top('HQSE conferma l\'AI', t.pct === null ? 'nei prossimi giorni' : `il ${t.pct}% delle volte`, 'Ultimi 90 giorni. Dove l\'AI sbaglia spesso, correggi i controlli in Checklist e regole.'),
    h('section.hq-tiles',
      h('div.cv-card.hq-tile.acc', h('span.hq-lbl', 'Documenti decisi'), h('span.hq-big', String(t.n)), h('span.hq-sub', 'con una proposta dell\'AI')),
      h('div.cv-card.hq-tile', h('span.hq-lbl', 'Tempo per l\'esito'), h('span.hq-big', t.giorni === null ? '—' : `${String(t.giorni).replace('.', ',')} gg`), h('span.hq-sub', 'dal caricamento alla decisione')),
      h('div.cv-card.hq-tile', h('span.hq-lbl', 'Costo dell\'AI'), h('span.hq-big', `${(q.cost_usd * 0.95).toLocaleString('it-IT', { maximumFractionDigits: 2 })} €`), h('span.hq-sub', 'nel budget AI di Alma')),
      h('div.cv-card.hq-tile', h('span.hq-lbl', 'Approvazione rapida'), h('span.hq-big', `${q.rapidi_accesi} ${q.rapidi_accesi === 1 ? 'tipo' : 'tipi'}`), h('span.hq-sub', `si accende sopra il ${q.soglia.pct}% e ${q.soglia.min} documenti`))),
    card({ title: 'Per tipo di documento', icon: 'list-checks', count: q.types.length },
      q.types.length ? h('div.hq-scroll', h('table.hq-t',
        h('thead', h('tr', h('th', 'Documento'), h('th', 'Decisi'), h('th', 'HQSE conferma l\'AI'), h('th', 'Quando sbaglia, di solito'), h('th', 'Approvazione rapida'))),
        h('tbody', q.types.map(r => {
          const sw = h('input', { type: 'checkbox', role: 'switch', checked: r.quick_approve, disabled: !r.eligible && !r.quick_approve, 'aria-label': `Approvazione rapida per ${r.name}`,
            on: { change: async e => { try { await put(`/api/hqse/doc-types/${r.id}/rapida`, { on: e.target.checked }); toast(e.target.checked ? 'Approvazione rapida accesa' : 'Spenta'); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'err'); } } } });
          return h('tr', h('td', h('b', r.name)), h('td', String(r.n)),
            h('td', r.pct === null ? '—' : h('span.hq-pct', h('span.hq-bar-p', { class: r.pct >= q.soglia.pct ? 'gr' : '' }, h('i', { style: { width: `${r.pct}%` } })), `${r.pct}%`)),
            h('td.hq-sub', r.errore || '—'),
            h('td', h('label.hq-check', sw, r.quick_approve ? 'accesa' : r.eligible ? 'si può accendere' : 'sotto la soglia')));
        })))) : emptyState('list-checks', 'Ancora nessun documento deciso: le statistiche arrivano con le prime verifiche.')));
}

// livello di qualifica proposto (tavola 19)
async function levelDialog(s, cfg, reload) {
  const l = await get(`/api/hqse/fornitori/${s.id}/livello`);
  const order = ['non_valutato', 'non_qualificabile', 'sufficiente', 'buono', 'certificato'];
  const ok = h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
    await patch(`/api/hqse/fornitori/${s.id}`, { level: l.proposed }); m.close(); toast(`Livello: ${l.label}`); reload();
  } } }, `Conferma ${l.label}`);
  const m = cvModal({
    title: `Livello di qualifica di ${s.name}`,
    body: h('div.hq-form',
      h('div.hq-steps', order.map((k, i) => h('div.hq-step', { class: k === l.proposed ? 'on' : k === l.current ? 'cur' : '' }, h('span', String(i + 1)), cfg.levels[k]))),
      h('p', 'Alma propone ', h('b', l.label), l.current !== l.proposed ? ` (oggi: ${cfg.levels[l.current]})` : ''),
      h('div', l.factors.map(f => h('div.hq-ev', h('span', pill(f.effect, f.tone), ' ', f.text)))),
      h('p.hq-sub', `Regole (proposta da confermare con HQSE): sufficiente = ${l.rules.sufficiente}; buono = ${l.rules.buono}; certificato = ${l.rules.certificato}; non qualificabile = ${l.rules.non_qualificabile}.`)),
    actions: [h('button.btn', { type: 'button', on: { click: () => { m.close(); editQualifica(s, cfg, reload); } } }, 'Scegli un altro livello'), ok],
  });
}
