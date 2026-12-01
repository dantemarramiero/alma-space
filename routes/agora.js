// Alma Agorà v2 (ALM2-123, canvas approvato da Dante il 01/12/2026). Quello che arriva dalla vecchia intranet:
// - /api/agora/home: la Bacheca della Home divisa in «Dall'azienda» (comunicazioni e post in evidenza) e «Dai colleghi»,
//   le discussioni del Forum, i Documenti aziendali e Vision · Mission · Valori;
// - Documenti aziendali (manuali, certificazioni e politiche): un collegamento o un PDF, li gestiscono gli amministratori;
// - Vision, Mission e Valori: testi scritti dagli amministratori (impostazione agora.cultura).
const express = require('express');
const { HttpError, v } = require('../lib/http');
const { toBuffer } = require('../lib/media');
const settings = require('../lib/settings');

const PDF_MAX = 25 * 1024 * 1024;
const CATEGORIES = ['manuali', 'certificazioni'];
// testo di partenza dalla vecchia intranet (Cultura aziendale); gli amministratori lo completano
const CULTURA_DEFAULT = {
  vision: "Vogliamo essere leader nell'offrire soluzioni innovative e sostenibili per l'impiantistica energetica, le costruzioni e le infrastrutture.",
  mission: '',
  valori: '',
};

const DOC_SELECT = `SELECT d.id, d.category, d.title, d.owner, d.url, d.media_id IS NOT NULL AS has_file, d.file_name, d.position,
                           to_char(d.updated_at, 'YYYY-MM-DD') AS updated_on
                      FROM company_docs d`;

function cleanUrl(raw) {
  const url = v.text(raw, 'indirizzo', { max: 2000 }) || '';
  if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, "L'indirizzo deve iniziare con https://");
  return url;
}

function registerAgora(app, { db, isAdmin }) {
  const admin = req => Boolean(isAdmin(req));
  const mustAdmin = req => { if (!admin(req)) throw new HttpError(403, 'Lo possono fare solo gli amministratori'); };

  // ── la Home: bacheca divisa, forum, documenti, cultura ──
  app.get('/api/agora/home', async (req, res) => {
    const me = req.user.id;
    const counts = `(SELECT COUNT(*)::int FROM post_likes l WHERE l.post_id = p.id) AS likes,
                    (SELECT COUNT(*)::int FROM post_comments c WHERE c.post_id = p.id) AS comments,
                    EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked`;
    const [azienda, aziendaN, colleghi, forum, docs, cultura] = await Promise.all([
      // dall'azienda: i post in evidenza e le comunicazioni, prima quelli in evidenza
      db.query(`SELECT p.id, p.author_id, p.kind, p.title, left(p.body, 400) AS body, p.created_at, p.pinned_at,
                       (SELECT pm.media_id FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.position LIMIT 1) AS media_id, ${counts}
                  FROM posts p WHERE p.kind = 'comunicazione' OR p.pinned_at IS NOT NULL
                 ORDER BY p.pinned_at DESC NULLS LAST, p.id DESC LIMIT 3`, [me]).then(r => r.rows),
      db.query("SELECT COUNT(*)::int AS n FROM posts WHERE kind = 'comunicazione' OR pinned_at IS NOT NULL").then(r => r.rows[0].n),
      // dai colleghi: gli ultimi post (non comunicazioni, non forum), prima quelli con la foto degli ultimi 30 giorni
      db.query(`SELECT p.id, p.author_id, p.kind, p.title, left(p.body, 600) AS body, p.created_at, p.thanked_id,
                       (SELECT pm.media_id FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.position LIMIT 1) AS media_id,
                       (SELECT COUNT(*)::int FROM post_media pm WHERE pm.post_id = p.id) AS media_count, ${counts}
                  FROM posts p WHERE p.kind IN ('post', 'grazie', 'cantiere', 'mercatino') AND p.pinned_at IS NULL
                 ORDER BY p.id DESC LIMIT 2`, [me]).then(r => r.rows),
      db.query(`SELECT p.id, p.author_id, p.title, left(p.body, 200) AS body, p.created_at,
                       (SELECT COUNT(*)::int FROM post_comments c WHERE c.post_id = p.id) AS replies,
                       GREATEST(p.created_at, (SELECT MAX(c.created_at) FROM post_comments c WHERE c.post_id = p.id)) AS last_at
                  FROM posts p WHERE p.kind = 'forum' ORDER BY last_at DESC, p.id DESC LIMIT 4`).then(r => r.rows),
      db.query(`${DOC_SELECT} ORDER BY d.category, d.position, d.id`).then(r => r.rows),
      settings.getSetting(db, 'agora.cultura', CULTURA_DEFAULT),
    ]);
    res.json({ azienda, azienda_count: aziendaN, colleghi, forum, docs, cultura: { ...CULTURA_DEFAULT, ...cultura }, can_admin: admin(req) });
  });

  // ── Vision · Mission · Valori ──
  app.get('/api/agora/cultura', async (_req, res) => {
    res.json({ ...CULTURA_DEFAULT, ...(await settings.getSetting(db, 'agora.cultura', CULTURA_DEFAULT)) });
  });
  app.put('/api/agora/cultura', async (req, res) => {
    mustAdmin(req);
    const b = req.body || {};
    const value = {
      vision: v.text(b.vision, 'vision', { max: 2000 }) || '',
      mission: v.text(b.mission, 'mission', { max: 4000 }) || '',
      valori: v.text(b.valori, 'valori', { max: 4000 }) || '',
    };
    await settings.saveSetting(db, 'agora.cultura', value, req.user.id);
    res.json(value);
  });

  // ── documenti aziendali ──
  app.get('/api/agora/docs', async (_req, res) => {
    res.json((await db.query(`${DOC_SELECT} ORDER BY d.category, d.position, d.id`)).rows);
  });
  app.post('/api/agora/docs', async (req, res) => {
    mustAdmin(req);
    const b = req.body || {};
    const category = v.oneOf(b.category, 'sezione', CATEGORIES);
    if (!category) throw new HttpError(400, 'Scegli la sezione: manuali o certificazioni');
    const title = v.text(b.title, 'titolo', { max: 200, required: true });
    const owner = v.text(b.owner, 'chi lo cura', { max: 120 }) || '';
    const url = cleanUrl(b.url);
    const { rows: [{ n }] } = await db.query('SELECT COALESCE(MAX(position), 0)::int + 1 AS n FROM company_docs WHERE category = $1', [category]);
    const { rows: [d] } = await db.query(
      'INSERT INTO company_docs (category, title, owner, url, position, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [category, title, owner, url, n, req.user.id]);
    res.status(201).json((await db.query(`${DOC_SELECT} WHERE d.id = $1`, [d.id])).rows[0]);
  });
  app.patch('/api/agora/docs/:id', async (req, res) => {
    mustAdmin(req);
    const id = v.int(req.params.id, 'documento', { min: 1 });
    const b = req.body || {};
    const sets = [], vals = [];
    const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
    if (b.title !== undefined) set('title', v.text(b.title, 'titolo', { max: 200, required: true }));
    if (b.owner !== undefined) set('owner', v.text(b.owner, 'chi lo cura', { max: 120 }) || '');
    if (b.url !== undefined) set('url', cleanUrl(b.url));
    if (b.category !== undefined) set('category', v.oneOf(b.category, 'sezione', CATEGORIES));
    if (b.position !== undefined) set('position', v.int(b.position, 'posizione', { min: 0 }));
    if (!sets.length) throw new HttpError(400, 'Niente da cambiare');
    vals.push(id);
    const { rowCount } = await db.query(`UPDATE company_docs SET ${sets.join(', ')}, updated_at = now() WHERE id = $${vals.length}`, vals);
    if (!rowCount) throw new HttpError(404, 'Documento non trovato');
    res.json((await db.query(`${DOC_SELECT} WHERE d.id = $1`, [id])).rows[0]);
  });
  app.delete('/api/agora/docs/:id', async (req, res) => {
    mustAdmin(req);
    const id = v.int(req.params.id, 'documento', { min: 1 });
    const { rows: [d] } = await db.query('DELETE FROM company_docs WHERE id = $1 RETURNING media_id', [id]);
    if (!d) throw new HttpError(404, 'Documento non trovato');
    if (d.media_id) await db.query('DELETE FROM media WHERE id = $1', [d.media_id]).catch(() => {});
    res.json({ ok: true });
  });
  // il PDF del documento (al posto del collegamento o insieme)
  app.put('/api/agora/docs/:id/file', express.raw({ type: () => true, limit: PDF_MAX }), async (req, res) => {
    mustAdmin(req);
    const id = v.int(req.params.id, 'documento', { min: 1 });
    const data = req.body;
    if (!Buffer.isBuffer(data) || !data.length) throw new HttpError(400, 'File mancante');
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'Carica un file PDF');
    const name = (v.text(req.query.name, 'nome', { max: 200 }) || 'documento.pdf').replace(/[^\w .()\-àèéìòù]/gi, '_');
    const { rows: [before] } = await db.query('SELECT media_id FROM company_docs WHERE id = $1', [id]);
    if (!before) throw new HttpError(404, 'Documento non trovato');
    const { rows: [m] } = await db.query("INSERT INTO media (owner_id, mime, data) VALUES ($1, 'application/pdf', $2) RETURNING id", [req.user.id, data]);
    await db.query('UPDATE company_docs SET media_id = $2, file_name = $3, updated_at = now() WHERE id = $1', [id, m.id, name]);
    if (before.media_id) await db.query('DELETE FROM media WHERE id = $1', [before.media_id]).catch(() => {});
    res.json((await db.query(`${DOC_SELECT} WHERE d.id = $1`, [id])).rows[0]);
  });
  app.get('/api/agora/docs/:id/file', async (req, res) => {
    const id = v.int(req.params.id, 'documento', { min: 1 });
    const { rows: [d] } = await db.query(
      "SELECT d.file_name, m.data FROM company_docs d JOIN media m ON m.id = d.media_id AND m.mime = 'application/pdf' WHERE d.id = $1", [id]);
    if (!d) throw new HttpError(404, 'Questo documento non ha un PDF');
    const disp = req.query.download === '1' ? 'attachment' : 'inline';
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${disp}; filename="${(d.file_name || 'documento.pdf').replace(/"/g, '')}"`, 'Cache-Control': 'private, no-cache' });
    res.send(toBuffer(d.data));
  });
}

module.exports = { registerAgora, CULTURA_DEFAULT };
