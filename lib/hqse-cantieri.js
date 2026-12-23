// HQSE · creazione e modifica dei cantieri (canvas approvato il 23/12/2026).
// Obbligatori come in Vittoria: codice commessa, data inizio, data fine, lavori. Il codice è unico.
// Il Responsabile 1 è il capocommessa (cantieri.chief_email): riceve l'avviso delle 07:00.
const { HttpError, v } = require('./http');

const LINGUE = { it: 'Italiano', en: 'English', ro: 'Română', sq: 'Shqip', fr: 'Français' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const email = (value, label) => {
  const t = (v.text(value, label, { max: 200 }) ?? '').toLowerCase();
  if (t && !EMAIL.test(t)) throw new HttpError(400, `${label}: indirizzo email non valido`);
  return t;
};
const lang = (value, label) => v.oneOf(value ?? 'it', label, Object.keys(LINGUE));
const bool = (value, dflt = false) => (value === undefined || value === null ? dflt : value === true || value === 'si');

// corpo della richiesta → { core (tabella cantieri), dati (hqse_cantieri_dati), committenti }
function parse(b = {}) {
  const lavori = v.text(b.lavori, 'Lavori', { max: 4000, required: true });
  const code = v.text(b.code, 'Codice commessa', { max: 40, required: true });
  const starts = v.date(b.starts_on, 'Data inizio');
  const ends = v.date(b.ends_on, 'Data fine');
  if (!starts) throw new HttpError(400, 'La data di inizio è obbligatoria');
  if (!ends) throw new HttpError(400, 'La data di fine è obbligatoria');
  if (ends < starts) throw new HttpError(400, 'La data di fine viene prima di quella di inizio');
  const name = v.text(b.name, 'Denominazione lavori', { max: 200 }) || lavori.replace(/\s+/g, ' ').slice(0, 200);
  const dati = {
    destinazione: v.text(b.destinazione, 'Destinazione', { max: 100 }) ?? '',
    a_terra: bool(b.a_terra), rif_esterno: v.text(b.rif_esterno, 'Riferimento a prodotto esterno', { max: 200 }) ?? '',
    lettore_virtuale: v.text(b.lettore_virtuale, 'Lettore virtuale', { max: 200 }) ?? '',
    reminder_days: v.int(b.reminder_days === '' ? null : b.reminder_days, 'Reminder', { min: 0, max: 365, nullable: true }) ?? null,
    permessi_estesi: bool(b.permessi_estesi), uscita_automatica: bool(b.uscita_automatica), reg_visitatori: bool(b.reg_visitatori, true),
    lavori, cse_email: email(b.cse_email, 'CSE'), cse_lang: lang(b.cse_lang, 'Lingua CSE'),
    resp1_email: email(b.resp1_email, 'Responsabile 1'), resp1_lang: lang(b.resp1_lang, 'Lingua responsabile 1'),
    resp2_email: email(b.resp2_email, 'Responsabile 2'), resp2_lang: lang(b.resp2_lang, 'Lingua responsabile 2'),
    auth_azienda: bool(b.auth_azienda, true), auth_risorse_interne: bool(b.auth_risorse_interne),
  };
  const committenti = (Array.isArray(b.committenti) ? b.committenti : []).map(c => {
    const from = v.date(c?.date_from, 'Valido dal');
    const to = v.date(c?.date_to, 'Valido al');
    if (!from || !to) throw new HttpError(400, 'Per ogni committente servono «Valido dal» e «Valido al»');
    if (to < from) throw new HttpError(400, 'Per un committente «Valido al» viene prima di «Valido dal»');
    return { subject_id: v.int(c.subject_id, 'Committente', { min: 1 }), date_from: from, date_to: to };
  });
  if (new Set(committenti.map(c => c.subject_id)).size !== committenti.length) throw new HttpError(400, 'Un committente è stato associato due volte');
  const core = { code, name, address: v.text(b.address, 'Localizzazione', { max: 500 }) ?? '', starts_on: starts, ends_on: ends, chief_email: dati.resp1_email };
  return { core, dati, committenti };
}

const iso = d => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);

// id = null: nuovo cantiere. I cantieri che arrivano da BOSS non cambiano codice, nome, date e capocommessa (li comanda BOSS).
async function save(db, id, parsed) {
  const { core, dati, committenti } = parsed;
  try {
    return await db.tx(async q => {
      let cid = id;
      let client = '';
      if (committenti.length) {
        const { rows } = await q.query('SELECT id, name FROM crm_subjects WHERE id = ANY($1::int[]) AND merged_into IS NULL', [committenti.map(c => c.subject_id)]);
        if (rows.length !== committenti.length) throw new HttpError(400, 'Un committente non c\'è più nel CRM');
        client = rows.find(r => r.id === committenti[0].subject_id)?.name || '';
      }
      if (cid === null) {
        const { rows: [c] } = await q.query(`INSERT INTO cantieri (code, name, client, address, chief_email, starts_on, ends_on, source) VALUES ($1, $2, $3, $4, $5, $6, $7, 'manuale') RETURNING id`,
          [core.code, core.name, client, core.address, core.chief_email, core.starts_on, core.ends_on]);
        cid = c.id;
      } else {
        const { rows: [cur] } = await q.query('SELECT id, source FROM cantieri WHERE id = $1', [cid]);
        if (!cur) throw new HttpError(404, 'Cantiere non trovato');
        if (cur.source === 'boss') await q.query('UPDATE cantieri SET address = $2, updated_at = now() WHERE id = $1', [cid, core.address]);
        else await q.query('UPDATE cantieri SET code = $2, name = $3, client = $4, address = $5, chief_email = $6, starts_on = $7, ends_on = $8, updated_at = now() WHERE id = $1',
          [cid, core.code, core.name, client, core.address, core.chief_email, core.starts_on, core.ends_on]);
      }
      const ks = Object.keys(dati);
      await q.query(`INSERT INTO hqse_cantieri_dati (cantiere_id, ${ks.join(', ')}) VALUES ($1, ${ks.map((_, i) => `$${i + 2}`).join(', ')})
         ON CONFLICT (cantiere_id) DO UPDATE SET ${ks.map(k => `${k} = EXCLUDED.${k}`).join(', ')}, updated_at = now()`, [cid, ...ks.map(k => dati[k])]);
      await q.query('DELETE FROM hqse_cantiere_committenti WHERE cantiere_id = $1', [cid]);
      for (const c of committenti) await q.query('INSERT INTO hqse_cantiere_committenti (cantiere_id, subject_id, date_from, date_to) VALUES ($1, $2, $3, $4)', [cid, c.subject_id, c.date_from, c.date_to]);
      return cid;
    });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'C\'è già un cantiere con questo codice commessa');
    throw err;
  }
}

async function load(db, id) {
  const { rows: [c] } = await db.query('SELECT * FROM cantieri WHERE id = $1', [id]);
  if (!c) return null;
  const { rows: [d] } = await db.query('SELECT * FROM hqse_cantieri_dati WHERE cantiere_id = $1', [id]);
  const { rows: com } = await db.query(`SELECT m.subject_id, s.name, s.vat, m.date_from, m.date_to FROM hqse_cantiere_committenti m JOIN crm_subjects s ON s.id = m.subject_id WHERE m.cantiere_id = $1 ORDER BY m.id`, [id]);
  const { cantiere_id, updated_at, ...dati } = d || { lavori: '', reg_visitatori: true, auth_azienda: true, cse_lang: 'it', resp1_lang: 'it', resp2_lang: 'it' };
  return {
    id: c.id, code: c.code, name: c.name, address: c.address, starts_on: iso(c.starts_on), ends_on: iso(c.ends_on), source: c.source, status: c.status,
    resp1_email: c.chief_email, ...dati, committenti: com.map(m => ({ ...m, date_from: iso(m.date_from), date_to: iso(m.date_to) })),
  };
}

// committente: azienda del CRM (qualsiasi ruolo). «Nuovo committente»: la crea (o riprende quella con la stessa P.IVA) come cliente
async function findCommittenti(db, q) {
  const t = String(q || '').trim();
  const { rows } = await db.query(`SELECT id, name, vat, city FROM crm_subjects WHERE merged_into IS NULL ${t ? 'AND (name ILIKE $1 OR vat ILIKE $1)' : ''} ORDER BY ('cliente' = ANY(roles)) DESC, lower(name) LIMIT 15`, t ? [`%${t}%`] : []);
  return rows;
}
async function newCommittente(db, b = {}) {
  const name = v.text(b.name, 'Denominazione', { max: 200, required: true });
  const vat = (v.text(b.vat, 'P.IVA', { max: 20 }) ?? '').replace(/^IT/i, '').replace(/\D/g, '');
  if (vat && vat.length !== 11) throw new HttpError(400, 'La P.IVA deve avere 11 cifre');
  if (vat) {
    const { rows: [ex] } = await db.query("SELECT id, name, vat, city FROM crm_subjects WHERE regexp_replace(vat, '\\D', '', 'g') = $1 AND merged_into IS NULL ORDER BY id LIMIT 1", [vat]);
    if (ex) { await db.query("UPDATE crm_subjects SET roles = array_append(roles, 'cliente') WHERE id = $1 AND NOT ('cliente' = ANY(roles))", [ex.id]); return ex; }
  }
  const { rows: [c] } = await db.query("INSERT INTO crm_subjects (name, vat, roles) VALUES ($1, $2, '{cliente}') RETURNING id, name, vat, city", [name, vat]);
  return c;
}

module.exports = { parse, save, load, findCommittenti, newCommittente, LINGUE };
