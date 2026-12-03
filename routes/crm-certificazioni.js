// ALM2-135 · Certificazioni nelle schede del CRM (canvas 1ZCkJY9ZN7iwL7uXvXubk8, approvato da Dante il 03/12/2026).
//   GET    /api/crm/certificazioni/catalogo
//   GET    /api/crm/subjects/:id/certificazioni           → { certificazioni, can_add }
//   POST   /api/crm/subjects/:id/certificazioni           { code, name?, issuer?, number?, valid_until? }
//   DELETE /api/crm/certificazioni/:id                    (solo a mano: chi l'ha aggiunta, l'owner della scheda, la direzione)
//   POST   /api/crm/certificazioni/:id/file               corpo = il PDF (o un'immagine), ?name=&type=
//   GET    /api/crm/certificazioni/:id/file               il PDF di una certificazione a mano
//   GET    /api/crm/certificazioni/hqse/:id/file          il documento approvato nella qualifica HQSE (solo certificazioni)
// Avvisi: una volta al giorno dalle 8, a chi segue la scheda (owner), 30 giorni prima della scadenza.
const express = require('express');
const { HttpError, v } = require('../lib/http');
const C = require('../lib/crm-certificazioni');

const FILE_MAX = 20 * 1024 * 1024;
const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const toBuffer = d => (Buffer.isBuffer(d) ? d : Buffer.from(d.buffer, d.byteOffset, d.byteLength));
const safeName = s => String(s || 'documento').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
const disposition = (name, inline) => `${inline ? 'inline' : 'attachment'}; filename="${safeName(name).replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName(name))}`;
const itDay = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('it-IT');

function registerCrmCertificazioni(app, { db, notifier, push }) {
  const subjectOf = async id => {
    const { rows: [s] } = await db.query('SELECT id, name, owner_id, merged_into FROM crm_subjects WHERE id = $1', [id]);
    if (!s) throw new HttpError(404, 'Anagrafica non trovata');
    return s;
  };
  const certOf = async id => {
    const { rows: [c] } = await db.query('SELECT c.*, s.owner_id FROM crm_certifications c JOIN crm_subjects s ON s.id = c.subject_id WHERE c.id = $1', [id]);
    if (!c) throw new HttpError(404, 'Certificazione non trovata');
    return c;
  };
  const canChange = (req, c) => Boolean(req.crm?.admin) || c.created_by === req.user.id || c.owner_id === req.user.id;

  app.get('/api/crm/certificazioni/catalogo', (req, res) => res.json({ catalogo: C.CATALOG.map(([code, label]) => ({ code, label })) }));

  app.get('/api/crm/subjects/:id/certificazioni', async (req, res) => {
    const s = await subjectOf(v.int(req.params.id, 'id', { min: 1 }));
    const list = (await C.certsOf(db, [s.id])).get(s.id) || [];
    res.json({ certificazioni: list.map(c => ({ ...c, can_delete: c.source === 'manuale' && canChange(req, { ...c, owner_id: s.owner_id }) })) });
  });

  app.post('/api/crm/subjects/:id/certificazioni', async (req, res) => {
    const s = await subjectOf(v.int(req.params.id, 'id', { min: 1 }));
    if (s.merged_into) throw new HttpError(409, 'Questa scheda è stata unita a un\'altra');
    const b = req.body || {};
    if (!b.code) throw new HttpError(400, 'Scegli la certificazione');
    const code = v.oneOf(b.code, 'Certificazione', [...C.CATALOG.map(([k]) => k), 'altra']);
    const name = code === 'altra' ? v.text(b.name, 'Nome della certificazione', { max: 120, required: true }) : C.LABEL[code];
    const issuer = v.text(b.issuer, 'Ente certificatore', { max: 120 }) || '';
    const number = v.text(b.number, 'Numero del certificato', { max: 80 }) || '';
    const validUntil = v.date(b.valid_until, 'Valida fino al') ?? null;
    const { rows: [c] } = await db.query(
      `INSERT INTO crm_certifications (subject_id, code, name, issuer, number, valid_until, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [s.id, code, name, issuer, number, validUntil, req.user.id]);
    res.status(201).json({ id: c.id });
  });

  app.delete('/api/crm/certificazioni/:id', async (req, res) => {
    const c = await certOf(v.int(req.params.id, 'id', { min: 1 }));
    if (!canChange(req, c)) throw new HttpError(403, 'La toglie chi l\'ha aggiunta o chi segue la scheda');
    await db.query('DELETE FROM crm_certifications WHERE id = $1', [c.id]);
    res.json({ ok: true });
  });

  app.post('/api/crm/certificazioni/:id/file', express.raw({ type: () => true, limit: FILE_MAX }), async (req, res) => {
    const c = await certOf(v.int(req.params.id, 'id', { min: 1 }));
    if (!canChange(req, c)) throw new HttpError(403, 'Il documento lo allega chi ha aggiunto la certificazione o chi segue la scheda');
    const name = v.text(String(req.query.name || ''), 'nome del file', { max: 200, required: true });
    const type = String(req.query.type || '').toLowerCase();
    if (!FILE_TYPES.includes(type)) throw new HttpError(400, 'Allega un PDF o una foto (PNG, JPG)');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'File vuoto');
    await db.query('UPDATE crm_certifications SET file_name = $2, file_type = $3, file_size = $4, file_data = $5, updated_at = now() WHERE id = $1',
      [c.id, name, type, req.body.length, req.body]);
    res.json({ ok: true });
  });

  app.get('/api/crm/certificazioni/:id/file', async (req, res) => {
    const { rows: [f] } = await db.query('SELECT file_name, file_type, file_data FROM crm_certifications WHERE id = $1 AND file_size > 0', [v.int(req.params.id, 'id', { min: 1 })]);
    if (!f) throw new HttpError(404, 'Documento non trovato');
    res.set({ 'Content-Type': f.file_type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': disposition(f.file_name, true) });
    res.send(toBuffer(f.file_data));
  });

  app.get('/api/crm/certificazioni/hqse/:id/file', async (req, res) => {
    const { rows: [f] } = await db.query(
      `SELECT f.name, f.mime, f.data FROM hqse_documents d JOIN hqse_files f ON f.id = d.file_id JOIN hqse_doc_types t ON t.id = d.doc_type_id
        WHERE d.id = $1 AND d.status = 'approvato' AND t.code = ANY($2::text[])`, [v.int(req.params.id, 'id', { min: 1 }), C.HQSE_CODES]);
    if (!f) throw new HttpError(404, 'Documento non trovato');
    const inline = FILE_TYPES.includes(String(f.mime).toLowerCase());
    res.set({ 'Content-Type': inline ? f.mime : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': disposition(f.name, inline) });
    res.send(toBuffer(f.data));
  });

  // ── avvisi di scadenza: 30 giorni prima, a chi segue la scheda ──────────────────────────────────────────────────
  async function alertTick({ today } = {}) {
    const due = await C.dueSoon(db, { today });
    let sent = 0;
    for (const d of due) {
      const { rows: [s] } = await db.query('SELECT id, name, owner_id FROM crm_subjects WHERE id = $1 AND merged_into IS NULL', [d.subject_id]);
      if (s?.owner_id) {
        const body = `La certificazione ${d.label} di «${s.name}» scade il ${itDay(d.valid_until)}: chiedi il rinnovo.`;
        const link = `/crm/scheda/${s.id}`;
        await notifier.notify({ userIds: [s.owner_id], actorId: null, kind: 'crm', body, link }).catch(err => console.warn('[certificazioni] avviso', err.message));
        if (push) await push.send([s.owner_id], { title: `Certificazione in scadenza · ${s.name}`, body, url: `/app#${link}`, tag: `cert-${d.source}-${d.ref_id}` }).catch(() => 0);
        sent++;
      }
      await db.query('INSERT INTO crm_certification_alerts (source, ref_id, valid_until) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [d.source, d.ref_id, d.valid_until]);
    }
    return { sent };
  }
  app.locals.crmCertAlerts = alertTick; // per i test
  if (!process.env.NODE_TEST_CONTEXT) {
    let lastDay = '';
    const t = setInterval(async () => {
      try {
        const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hour12: false }));
        if (hour < 8 || lastDay === C.romeDay()) return;
        lastDay = C.romeDay();
        await alertTick();
      } catch (err) { console.warn('[certificazioni] avvisi', err.message); }
    }, 15 * 60000);
    t.unref?.();
  }
}

module.exports = { registerCrmCertificazioni };
