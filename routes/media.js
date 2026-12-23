// Caricamento e lettura delle immagini dell'intranet.
const express = require('express');
const { HttpError, v } = require('../lib/http');
const { storeImage, storeVideo, toBuffer, MAX_BYTES, MAX_VIDEO_BYTES } = require('../lib/media');
const { puoVedereMedia } = require('../lib/occhi-aperti');

const PEZZO = 2 * 1024 * 1024; // un video si manda a pezzi: il telefono li chiede uno dopo l'altro

function registerMedia(app, { db, gov, isAdmin }) {
  app.post('/api/media', express.raw({ type: () => true, limit: MAX_BYTES }), async (req, res) => {
    const width = v.int(req.query.w, 'larghezza', { min: 1, max: 20000 });
    const height = v.int(req.query.h, 'altezza', { min: 1, max: 20000 });
    const m = await storeImage(db, { ownerId: req.user.id, data: req.body, width, height });
    res.status(201).json(m);
  });

  // ALM2-225: breve video di una segnalazione (circa mezzo minuto)
  const troppo = (err, _req, _res, next) => next(err.type === 'entity.too.large' ? new HttpError(413, 'Il video è troppo lungo: tienilo sotto il mezzo minuto') : err);
  app.post('/api/media/video', express.raw({ type: () => true, limit: MAX_VIDEO_BYTES }), troppo, async (req, res) => {
    res.status(201).json(await storeVideo(db, { ownerId: req.user.id, data: req.body }));
  });

  app.get('/api/media/:id', async (req, res) => {
    const id = v.int(req.params.id, 'immagine', { min: 1 });
    const { rows } = await db.query(
      "SELECT m.mime, octet_length(m.data) AS len, CASE WHEN m.mime LIKE 'video/%' THEN NULL ELSE m.data END AS data FROM media m WHERE m.id = $1", [id]);
    if (!rows[0] || !(await puoVedereMedia(db, id, req, { gov, isAdmin }))) throw new HttpError(404, 'Immagine non trovata');
    if (rows[0].mime.startsWith('video/')) {
      const { mime, len } = rows[0];
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.get('range') || '');
      let da = 0, a = len - 1;
      if (m && m[1]) { da = Number(m[1]); if (m[2]) a = Math.min(Number(m[2]), a); } else if (m && m[2]) da = Math.max(0, len - Number(m[2]));
      if (da > a) return res.status(416).set('Content-Range', `bytes */${len}`).end();
      if (m) a = Math.min(a, da + PEZZO - 1);
      const { rows: [p] } = await db.query('SELECT substring(data FROM $2::int FOR $3::int) AS data FROM media WHERE id = $1', [id, da + 1, a - da + 1]);
      res.status(m ? 206 : 200).set({ 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', ...(m ? { 'Content-Range': `bytes ${da}-${a}/${len}` } : {}) });
      return res.send(toBuffer(p.data));
    }
    // L'id non cambia mai contenuto: il browser può tenerla in cache a lungo.
    res.set({ 'Content-Type': rows[0].mime, 'Cache-Control': 'private, max-age=31536000, immutable' });
    res.send(toBuffer(rows[0].data));
  });
}

module.exports = { registerMedia };
