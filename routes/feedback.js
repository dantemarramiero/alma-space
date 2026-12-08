// Feedback su Alma Space (ALM2-56), per tutti: «Feedback su Alma Space» in fondo alla barra laterale (sul telefono
// da Io) manda un problema tecnico o un suggerimento sulla procedura, con fino a 3 foto dello schermo, a Linear.
// «I miei feedback» mostra l'esito che torna da Linear.
const { HttpError, v } = require('../lib/http');
const { rateLimit } = require('../lib/security');
const linear = require('../lib/linear');
const { sendToLinear, syncFeedback, pushAuthorChanges, deviceOf } = require('../lib/feedback');
const { toBuffer } = require('../lib/media');

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const REFRESH_MS = 2 * 60 * 1000; // «I miei feedback» rilegge Linear se l'ultimo giro è più vecchio di 2 minuti

// foto in arrivo come { name, mime, base64 } (scelte o incollate con Ctrl+V)
function readImages(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new HttpError(400, 'Le foto non sono valide');
  if (list.length > MAX_IMAGES) throw new HttpError(400, `Puoi aggiungere al massimo ${MAX_IMAGES} foto`);
  return list.map((img, i) => {
    const mime = String(img?.mime || '').toLowerCase();
    if (!IMAGE_MIME.includes(mime)) throw new HttpError(400, 'La foto dev\'essere un\'immagine PNG, JPG, WebP o GIF');
    if (typeof img.base64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(img.base64)) throw new HttpError(400, 'La foto non è valida');
    const data = Buffer.from(img.base64, 'base64');
    if (!data.length) throw new HttpError(400, 'La foto è vuota');
    if (data.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Ogni foto può essere al massimo di 5 MB');
    const base = String(img.name || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    return { name: base && /\.\w+$/.test(base) ? base : `foto-schermo-${i + 1}.${EXT[mime]}`, mime, data };
  });
}

function registerFeedback(app, { db, notifier }) {
  // pochi invii al minuto per persona (le foto pesano)
  const limit = rateLimit({ windowMs: 60 * 1000, max: 5, key: req => req.user?.id, message: 'Hai mandato molti feedback di fila: riprova tra un minuto' });
  let lastSync = 0;
  const sync = () => { lastSync = Date.now(); return syncFeedback(db, notifier); };

  app.post('/api/feedback', limit, async (req, res) => {
    const b = req.body || {};
    const kind = v.oneOf(b.kind, 'tipo', ['tecnico', 'procedura']);
    if (!kind) throw new HttpError(400, 'Scegli se è un problema tecnico o un suggerimento sulla procedura');
    const body = v.text(b.body, 'cosa succede', { max: 5000 }) || '';
    if (body.length < 5) throw new HttpError(400, 'Scrivi in qualche parola cosa succede');
    const page = (v.text(b.page, 'pagina', { max: 300 }) || '').replace(/\s+/g, ' ');
    const images = readImages(b.images);
    const userAgent = String(req.get('user-agent') || '').slice(0, 400);

    const f = await db.tx(async q => {
      const { rows: [row] } = await q.query(
        'INSERT INTO feedback (user_id, kind, body, page, user_agent) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [req.user.id, kind, body, page, userAgent]);
      for (const img of images) {
        await q.query('INSERT INTO feedback_images (feedback_id, name, mime, data) VALUES ($1, $2, $3, $4)', [row.id, img.name, img.mime, img.data]);
      }
      return row;
    });

    // subito su Linear; se non risponde (o non è collegato) il feedback resta salvato e parte al giro dopo
    let sent = null;
    if (linear.configured()) {
      try { sent = await sendToLinear(db, f.id); } catch (err) { console.warn(`[feedback] ${f.id} non mandato a Linear: ${err.message}`); }
    }
    res.status(201).json(sent?.linear_identifier
      ? { id: f.id, sent: true, identifier: sent.linear_identifier }
      : { id: f.id, sent: false, identifier: null, message: 'Feedback salvato: lo mandiamo a Linear appena possibile.' });
  });

  app.get('/api/feedback/mine', async (req, res) => {
    if (linear.configured() && Date.now() - lastSync > REFRESH_MS) {
      await sync().catch(err => console.warn('[feedback] Linear non aggiornato', err.message));
    }
    const { rows } = await db.query(
      `SELECT f.id, f.kind, f.body, f.page, f.outcome, f.outcome_reason, f.linear_identifier, f.linear_url, f.created_at, f.edited_at, f.withdrawn_at,
              f.photos_on_ticket, (SELECT count(*)::int FROM feedback_images i WHERE i.feedback_id = f.id) AS images
         FROM feedback f WHERE f.user_id = $1 ORDER BY f.created_at DESC, f.id DESC LIMIT 200`, [req.user.id]);
    res.json({ feedback: rows });
  });

  // ── scheda, modifica, ritiro e note (ALM2-144): solo i propri feedback ─────────
  const own = async (req, q = db) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Feedback non trovato');
    const { rows: [f] } = await q.query('SELECT * FROM feedback WHERE id = $1 AND user_id = $2', [id, req.user.id]);
    if (!f) throw new HttpError(404, 'Feedback non trovato');
    return f;
  };
  // prima di cambiare: rilegge Linear, così non si modifica un feedback che Dante ha appena valutato
  const fresh = async req => {
    if (linear.configured()) await sync().catch(err => console.warn('[feedback] Linear non aggiornato', err.message));
    const f = await own(req);
    if (f.outcome !== 'da_valutare') throw new HttpError(409, 'Questo feedback è già stato valutato: puoi solo aggiungere una nota');
    return f;
  };
  // porta subito su Linear quello che è cambiato; se non risponde ci pensa il giro dei 15 minuti
  const push = async id => {
    if (!linear.configured()) return false;
    try {
      await pushAuthorChanges(db, id);
      const { rows: [f] } = await db.query(
        `SELECT linear_id IS NOT NULL AND NOT linear_stale AND (outcome <> 'ritirato' OR withdraw_sent)
                AND NOT EXISTS (SELECT 1 FROM feedback_notes n WHERE n.feedback_id = feedback.id AND n.linear_comment_id IS NULL) AS ok
           FROM feedback WHERE id = $1`, [id]);
      return Boolean(f?.ok);
    } catch (err) {
      console.warn(`[feedback] ${id} modifiche non mandate a Linear: ${err.message}`);
      return false;
    }
  };

  app.get('/api/feedback/:id', async (req, res) => {
    const f = await own(req);
    const { rows: images } = await db.query('SELECT id, name FROM feedback_images WHERE feedback_id = $1 ORDER BY id', [f.id]);
    const { rows: notes } = await db.query('SELECT id, body, created_at FROM feedback_notes WHERE feedback_id = $1 ORDER BY id', [f.id]);
    res.json({ feedback: {
      id: f.id, kind: f.kind, body: f.body, page: f.page, device: deviceOf(f.user_agent), outcome: f.outcome, outcome_reason: f.outcome_reason,
      linear_identifier: f.linear_identifier, linear_url: f.linear_url, created_at: f.created_at, edited_at: f.edited_at, withdrawn_at: f.withdrawn_at,
      photos_on_ticket: f.photos_on_ticket, images, notes } });
  });

  app.get('/api/feedback/:id/images/:img', async (req, res) => {
    const f = await own(req);
    const imgId = Number(req.params.img);
    const { rows: [img] } = Number.isInteger(imgId) ? await db.query('SELECT name, mime, data FROM feedback_images WHERE id = $1 AND feedback_id = $2', [imgId, f.id]) : { rows: [] };
    if (!img) throw new HttpError(404, 'Foto non trovata');
    res.set({ 'Content-Type': img.mime, 'Content-Disposition': `inline; filename="${img.name.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff' });
    res.send(toBuffer(img.data));
  });

  // Modifica finché è «Da valutare»: tipo, testo e foto (keep = foto già salvate da tenere, images = nuove)
  app.patch('/api/feedback/:id', limit, async (req, res) => {
    const b = req.body || {};
    const kind = v.oneOf(b.kind, 'tipo', ['tecnico', 'procedura']);
    if (!kind) throw new HttpError(400, 'Scegli se è un problema tecnico o un suggerimento sulla procedura');
    const body = v.text(b.body, 'cosa succede', { max: 5000 }) || '';
    if (body.length < 5) throw new HttpError(400, 'Scrivi in qualche parola cosa succede');
    if (b.keep !== undefined && !Array.isArray(b.keep)) throw new HttpError(400, 'Le foto non sono valide');
    const keep = (b.keep || []).map(Number).filter(Number.isInteger);
    const images = readImages(b.images);
    const f = await fresh(req);
    await db.tx(async q => {
      const { rows: old } = await q.query('SELECT id FROM feedback_images WHERE feedback_id = $1', [f.id]);
      const kept = old.filter(i => keep.includes(i.id)).map(i => i.id);
      if (kept.length + images.length > MAX_IMAGES) throw new HttpError(400, `Puoi aggiungere al massimo ${MAX_IMAGES} foto`);
      await q.query('DELETE FROM feedback_images WHERE feedback_id = $1 AND NOT (id = ANY($2::int[]))', [f.id, kept]);
      for (const img of images) {
        await q.query('INSERT INTO feedback_images (feedback_id, name, mime, data) VALUES ($1, $2, $3, $4)', [f.id, img.name, img.mime, img.data]);
      }
      await q.query(`UPDATE feedback SET kind = $2, body = $3, edited_at = now(), updated_at = now(), linear_stale = (linear_id IS NOT NULL) WHERE id = $1`,
        [f.id, kind, body]);
    });
    const synced = await push(f.id);
    res.json({ ok: true, synced, identifier: f.linear_identifier });
  });

  // Ritira finché è «Da valutare»: esito «ritirato», su Linear commento «Motivo: ritirato dall'autore» e Canceled
  app.post('/api/feedback/:id/withdraw', async (req, res) => {
    const reason = (v.text(req.body?.reason, 'motivo', { max: 300 }) || '').replace(/\s+/g, ' ') || null;
    const f = await fresh(req);
    await db.query(`UPDATE feedback SET outcome = 'ritirato', outcome_reason = $2, withdrawn_at = now(), notified_outcome = 'ritirato', updated_at = now()
                     WHERE id = $1`, [f.id, reason]);
    const synced = await push(f.id);
    res.json({ ok: true, synced });
  });

  // Nota dopo la valutazione: commento sull'issue
  app.post('/api/feedback/:id/notes', async (req, res) => {
    const body = v.text(req.body?.body, 'nota', { max: 2000 }) || '';
    if (body.length < 2) throw new HttpError(400, 'Scrivi la nota');
    const f = await own(req);
    if (f.outcome === 'da_valutare') throw new HttpError(409, 'Finché non è valutato puoi modificare il feedback');
    if (f.outcome === 'ritirato' && !f.linear_id) throw new HttpError(409, 'L\'hai ritirato prima che arrivasse a Dante: non c\'è un ticket per la nota');
    const { rows: [n] } = await db.query('INSERT INTO feedback_notes (feedback_id, body) VALUES ($1, $2) RETURNING id, body, created_at', [f.id, body]);
    const synced = await push(f.id);
    res.status(201).json({ note: n, synced });
  });

  // esiti da Linear e invii rimandati: ogni 15 minuti (se Linear è collegato)
  setInterval(() => sync().catch(err => console.warn('[feedback] Linear non aggiornato', err.message)), 15 * 60 * 1000).unref();
}

module.exports = { registerFeedback, readImages, MAX_IMAGES };
