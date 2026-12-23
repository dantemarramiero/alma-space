// HQSE: salvataggio di un documento caricato, uguale per il portale del fornitore e per «Carica» di HQSE
// (documenti arrivati via email o a mano). Controlla che il documento sia richiesto a quel soggetto, il file e le date,
// segna «superati» i caricamenti respinti o ancora da guardare e lascia l'approvato finché il nuovo non è approvato.
// Poi parte la lettura dell'AI; decide sempre una persona HQSE da «Da verificare».
const crypto = require('crypto');
const { HttpError, v } = require('./http');
const H = require('./hqse');
const AI = require('./hqse-ai');

const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const MAX_FILE = 8 * 1024 * 1024;
const ACCEPT = /^(application\/pdf|image\/(png|jpeg|webp|heic)|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/;

// il tipo di documento, se è richiesto a quel soggetto (azienda, dipendente o mezzo) dalle sue checklist
async function requiredType(db, { supplierId, workerId, vehicleId, typeId }) {
  const { rows: [t] } = await db.query(`SELECT t.* FROM hqse_assignments a JOIN hqse_checklist_docs d ON d.checklist_id = a.checklist_id
     JOIN hqse_doc_types t ON t.id = d.doc_type_id WHERE a.supplier_id = $1 AND COALESCE(a.worker_id, 0) = $2 AND COALESCE(a.vehicle_id, 0) = $3 AND t.id = $4 AND (a.valid_to IS NULL OR a.valid_to >= (now() AT TIME ZONE 'Europe/Rome')::date) LIMIT 1`,
  [supplierId, workerId || 0, vehicleId || 0, typeId]);
  return t || null;
}

// b: { worker_id, vehicle_id, doc_type_id, issued_on, valid_to, file: { nome, mime, base64 } }
// who: { uploadedBy (email o nome nel registro), portalUserId, actorId (utente di Alma), eventText }
async function saveUpload(db, supplierId, b, who) {
  const workerId = Number(b.worker_id) || null;
  const vehicleId = Number(b.vehicle_id) || null;
  const typeId = Number(b.doc_type_id);
  const t = await requiredType(db, { supplierId, workerId, vehicleId, typeId });
  if (!t) throw new HttpError(400, 'Questo documento non è tra quelli richiesti');
  const f = b.file || {};
  const mime = String(f.mime || '').toLowerCase();
  if (!ACCEPT.test(mime)) throw new HttpError(400, 'Carica un PDF, una foto o un documento Word');
  const data = Buffer.from(String(f.base64 || ''), 'base64');
  if (!data.length || data.length > MAX_FILE) throw new HttpError(400, 'Il file è vuoto o supera 8 MB');
  const issued = v.date(b.issued_on, 'data del documento') ?? null;
  const readTo = v.date(b.valid_to, 'scadenza') ?? null;
  if (['firma', 'rilascio', 'attestato'].includes(t.validity_rule) && !issued) throw new HttpError(400, 'Scrivi la data del documento: la scadenza la calcoliamo noi');
  if (t.validity_rule === 'documento' && !readTo) throw new HttpError(400, 'Scrivi fino a quando vale il documento');
  const validTo = H.computeValidTo(t, { issued_on: issued, valid_to: readTo });
  if (validTo && validTo < todayRome()) throw new HttpError(400, `Questo documento è già scaduto (il ${validTo.split('-').reverse().join('/')}): carica quello nuovo`);
  const name = v.text(String(f.nome || 'documento'), 'nome del file', { max: 200 }) || 'documento';
  const doc = await db.tx(async q => {
    const { rows: [file] } = await q.query('INSERT INTO hqse_files (supplier_id, name, mime, size, sha256, data) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [supplierId, name, mime, data.length, crypto.createHash('sha256').update(data).digest('hex'), data]);
    await q.query(`UPDATE hqse_documents SET status = 'superato' WHERE supplier_id = $1 AND COALESCE(worker_id, 0) = $2 AND COALESCE(vehicle_id, 0) = $3
        AND doc_type_id = $4 AND status IN ('in_verifica', 'respinto', 'integrazione')`, [supplierId, workerId || 0, vehicleId || 0, typeId]);
    const { rows: [d] } = await q.query(`INSERT INTO hqse_documents (supplier_id, worker_id, vehicle_id, doc_type_id, status, file_name, file_id, issued_on, valid_to, uploaded_by, portal_user_id)
        VALUES ($1, $2, $3, $4, 'in_verifica', $5, $6, $7, $8, $9, $10) RETURNING id, status, valid_to`,
    [supplierId, workerId, vehicleId, typeId, name, file.id, issued, validTo, who.uploadedBy || '', who.portalUserId || null]);
    await q.query('INSERT INTO hqse_events (supplier_id, text, actor_id) VALUES ($1, $2, $3)', [supplierId, who.eventText(t), who.actorId || null]);
    return d;
  });
  // lettura dell'AI (quella fatta prima dell'invio dal portale, se c'è: niente seconda spesa)
  const ai = AI.analyze(db, doc.id, { cached: AI.recall(typeId, data) }).catch(e => console.warn('[hqse] lettura AI:', e.message));
  if (process.env.NODE_TEST_CONTEXT) await ai;
  return { ...doc, type: t };
}

module.exports = { saveUpload, requiredType, MAX_FILE, ACCEPT };
