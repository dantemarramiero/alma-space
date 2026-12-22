// HQSE · Anagrafica fornitori (canvas approvato il 21/12/2026).
// Legge il file «Anagrafica Clienti/Fornitori» (CSV ; o ,) e allinea il CRM e i fornitori HQSE:
//  - si abbina per P.IVA (poi per nome uguale se manca); non c'è → lo crea;
//  - su quelli che ci sono scrive SOLO i campi vuoti: quello che è già stato corretto a mano non si tocca.
const H = require('./hqse');
const S = require('./hqse-stato');

const norm = s => String(s ?? '').trim();
const plain = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const firmName = s => plain(s).replace(/\b(s r l s?|s p a|s n c|s a s|soc coop|unipersonale|ditta|impresa)\b/g, '').replace(/\s+/g, ' ').trim();

// intestazione del file → campo interno
const HEAD = {
  codice: 'codice', denominazione: 'name', p_iva: 'vat', codice_fiscale: 'tax_code', indirizzo: 'address', citta: 'city', prov: 'province', cap: 'zip',
  attivita: 'activity', responsabile: 'manager', telefono: 'phone', email: 'email', pec: 'pec', sito_web: 'website', note: 'notes',
  cliente: 'is_client', fornitore: 'is_supplier', stato: 'stato', data_creazione: 'created_on',
  // l'esportazione di Vittoria (22/12/2026) usa altri nomi: «Status» è il numero (1 attivo, 2 sospeso, 3 terminato, 4 in valutazione), si legge «StatusLabel»
  piva: 'vat', cf: 'tax_code', localita: 'city', website: 'website', emailpec: 'pec', customer: 'is_client', supplier: 'is_supplier', statuslabel: 'stato', creationtime: 'created_on',
};
const key = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function parseRows(text) {
  const src = String(text || '').replace(/^﻿/, '');
  if (!src.trim()) return [];
  const first = src.slice(0, src.indexOf('\n') > -1 ? src.indexOf('\n') : src.length);
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') { q = true; if (cell === '=') cell = ''; } // Excel scrive i codici come testo: ="02345678901"
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map(c => HEAD[key(c)] || null);
  if (!head.includes('name')) throw Object.assign(new Error('Nel file manca la colonna «Denominazione»'), { status: 400 });
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((k, i) => [k, norm(r[i])]).filter(([k]) => k)));
}

const yes = s => /^(s[iì]|si|true|1|y)/i.test(norm(s));
const day = s => {
  const t = norm(s);
  const ms = t.match(/^\/Date\((-?\d{9,14})\)\/$/); // data di Vittoria: /Date(1234567890123)/
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10);
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const site = s => { const t = norm(s); return t && !/^https?:\/\//i.test(t) ? `https://${t.toLowerCase()}` : t.toLowerCase(); };
const mail = s => (norm(s).toLowerCase().match(/[^\s;,]+@[^\s;,]+\.[a-z]{2,}/) || [''])[0];
const STATO = s => { const t = norm(s).toLowerCase(); return t.startsWith('termin') ? 'terminato' : t.startsWith('sospes') ? 'sospeso' : t.includes('valutazione') ? 'in_qualifica' : 'attivo'; };

// una riga del file → valori puliti, più gli avvisi (non scarta nulla)
function clean(r) {
  const warn = [];
  let vat = norm(r.vat).replace(/^IT/i, '').replace(/\D/g, '');
  if (/[a-wyz]/i.test(norm(r.vat).replace(/^IT/i, '')) || (norm(r.vat) && !vat)) { warn.push('P.IVA non valida'); vat = ''; }
  else if (vat && vat.length < 11 && vat.length >= 9) vat = vat.padStart(11, '0'); // Excel toglie lo zero iniziale
  else if (vat && vat.length !== 11) { warn.push('P.IVA non valida'); vat = ''; }
  if (!norm(r.vat)) warn.push('Manca la P.IVA');
  let zip = norm(r.zip).replace(/\D/g, '');
  if (zip && zip.length < 5) { zip = zip.padStart(5, '0'); warn.push('CAP completato con gli zeri'); }
  const tax = norm(r.tax_code).toUpperCase();
  return {
    warn,
    name: norm(r.name).replace(/\s+/g, ' ').slice(0, 200),
    vat,
    tax_code: tax && tax !== vat ? tax : '',
    address: norm(r.address), city: norm(r.city), province: norm(r.province).toUpperCase().slice(0, 2), zip: zip.slice(0, 5),
    phone: norm(r.phone), email: mail(r.email), pec: mail(r.pec), website: site(r.website),
    activity: norm(r.activity), manager: norm(r.manager), notes: norm(r.notes), codice: norm(r.codice),
    is_client: r.is_client === undefined || r.is_client === '' ? null : yes(r.is_client),
    is_supplier: r.is_supplier === undefined || r.is_supplier === '' ? true : yes(r.is_supplier),
    stato: STATO(r.stato), created_on: day(r.created_on),
  };
}

// campi del CRM e di HQSE che si riempiono se vuoti
const CRM_FIELDS = ['vat', 'tax_code', 'address', 'city', 'province', 'zip', 'phone', 'email', 'pec', 'website'];
const HQ_FIELDS = ['activity', 'manager', 'notes'];
const LABEL = { vat: 'P.IVA', tax_code: 'Codice fiscale', address: 'Indirizzo', city: 'Città', province: 'Provincia', zip: 'CAP', phone: 'Telefono', email: 'Email', pec: 'PEC', website: 'Sito web',
  activity: 'Attività', manager: 'Responsabile', notes: 'Note', vittoria_code: 'Codice Vittoria', is_client: 'Anche cliente', vittoria_created_on: 'Creato in Vittoria il' };

async function findSubject(q, c) {
  if (c.vat) {
    const { rows: [s] } = await q.query("SELECT id FROM crm_subjects WHERE regexp_replace(vat, '\\D', '', 'g') = $1 AND merged_into IS NULL ORDER BY id LIMIT 1", [c.vat]);
    if (s) return s.id;
  }
  const { rows } = await q.query("SELECT id, name FROM crm_subjects WHERE merged_into IS NULL AND ($1 = '' OR vat = '') AND lower(left(name, 3)) = lower(left($2, 3))", [c.vat, c.name]);
  const same = rows.filter(s => firmName(s.name) === firmName(c.name));
  return same.length === 1 ? same[0].id : null;
}

// apply = false: prova, non scrive niente (si fa tutto in una transazione che poi si annulla)
async function run(db, text, { apply = false, userId = null } = {}) {
  const rows = parseRows(text);
  if (!rows.length) throw Object.assign(new Error('Il file è vuoto'), { status: 400 });
  await H.ready(db);
  const out = { righe: rows.length, esclusi: 0, nuovi: 0, terminati: 0, aggiornati: 0, invariati: 0, campi: {}, avvisi: {}, dubbi: [] };
  const bump = (m, k) => { m[k] = (m[k] || 0) + 1; };
  const ROLLBACK = new Error('prova');
  try {
    await db.tx(async q => {
      for (const r of rows) {
        const c = clean(r);
        if (!c.name) { out.esclusi++; continue; }
        if (!c.is_supplier) { out.esclusi++; continue; } // solo clienti: qui non servono
        for (const w of c.warn) bump(out.avvisi, w);
        if (c.warn.length && out.dubbi.length < 60) out.dubbi.push({ name: c.name, vat: norm(r.vat), warn: c.warn.join(', ') });
        let subjectId = await findSubject(q, c);
        let created = false;
        if (!subjectId) {
          const { rows: [s] } = await q.query("INSERT INTO crm_subjects (name, roles) VALUES ($1, '{fornitore}') RETURNING id", [c.name]);
          subjectId = s.id; created = true;
        } else await q.query("UPDATE crm_subjects SET roles = array_append(roles, 'fornitore') WHERE id = $1 AND NOT ('fornitore' = ANY(roles))", [subjectId]);
        let { rows: [sup] } = await q.query('SELECT * FROM hqse_suppliers WHERE subject_id = $1', [subjectId]);
        let supCreated = false;
        if (!sup) {
          // fornitore nuovo in HQSE: senza categoria nel file va in «materiali» (nessuna checklist oltre alla whitelist); i terminati restano solo storico
          ({ rows: [sup] } = await q.query("INSERT INTO hqse_suppliers (subject_id, tipo_appalto, status, from_vittoria, created_by) VALUES ($1, 'materiali', $2, true, $3) RETURNING *", [subjectId, c.stato, userId]));
          if (c.stato !== 'terminato') {
            const { rows: cls } = await q.query("SELECT c.id FROM hqse_appalto_checklists a JOIN hqse_checklists c ON c.id = a.checklist_id WHERE a.tipo = 'materiali' UNION SELECT id FROM hqse_checklists WHERE code = 'WL'");
            await S.assign(q, { supplierId: sup.id, checklistIds: cls.map(x => x.id), origin: 'vittoria', userId });
          }
          supCreated = true;
        }
        const { rows: [cur] } = await q.query('SELECT * FROM crm_subjects WHERE id = $1', [subjectId]);
        const filled = [];
        const setCrm = {};
        for (const f of CRM_FIELDS) if (c[f] && !norm(cur[f])) { setCrm[f] = c[f]; filled.push(f); }
        if (Object.keys(setCrm).length) {
          const ks = Object.keys(setCrm);
          await q.query(`UPDATE crm_subjects SET ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [subjectId, ...ks.map(k => setCrm[k])]);
        }
        const setHq = {};
        for (const f of HQ_FIELDS) if (c[f] && !norm(sup[f])) { setHq[f] = c[f]; filled.push(f); }
        if (c.codice && !norm(sup.vittoria_code)) { setHq.vittoria_code = c.codice; filled.push('vittoria_code'); }
        if (c.is_client !== null && sup.is_client === null) { setHq.is_client = c.is_client; filled.push('is_client'); }
        if (c.created_on && !sup.vittoria_created_on) { setHq.vittoria_created_on = c.created_on; filled.push('vittoria_created_on'); }
        if (Object.keys(setHq).length) {
          const ks = Object.keys(setHq);
          await q.query(`UPDATE hqse_suppliers SET ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [sup.id, ...ks.map(k => setHq[k])]);
        }
        for (const f of filled) bump(out.campi, f);
        if (supCreated && c.stato === 'terminato') out.terminati++;
        if (created || supCreated) out.nuovi++; else if (filled.length) out.aggiornati++; else out.invariati++;
      }
      if (!apply) throw ROLLBACK;
    });
  } catch (err) { if (err !== ROLLBACK) throw err; }
  out.campi = Object.fromEntries(Object.entries(out.campi).map(([k, n]) => [LABEL[k] || k, n]).sort((a, b) => b[1] - a[1]));
  return { applicato: apply, ...out };
}

// elenco con tutte le informazioni (vista «Anagrafica»)
async function list(db) {
  const { rows } = await db.query(`SELECT q.id, q.status, q.tipo_appalto, q.vittoria_code, q.activity, q.manager, q.is_client, q.vittoria_created_on, q.notes,
      c.name, c.vat, c.tax_code, c.address, c.city, c.province, c.zip, c.phone, c.email, c.pec, c.website
      FROM hqse_suppliers q JOIN crm_subjects c ON c.id = q.subject_id ORDER BY lower(c.name) LIMIT 3000`);
  return rows;
}

module.exports = { parseRows, clean, run, list, LABEL };
