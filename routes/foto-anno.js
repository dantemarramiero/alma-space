// ALM2-202 · Concorso «Foto dell'anno» e consenso al primo accesso (canvas HcDs5yDWRUeQrefcZZ3tUQ, approvato da Dante il 18/12/2026).
//   GET    /api/foto-anno                 tutti: date, classifica, le mie foto, medaglie dei cantieri
//   PUT    /api/foto-anno/:id/autori      chi ha pubblicato (o un amministratore): correggere gli autori fino al 15/12
//   POST   /api/foto-anno/:id/escludi     HQSE, HR, amministratori: esclude una foto con il motivo (avviso agli autori)
//   DELETE /api/foto-anno/:id/escludi     … e la riammette
//   GET    /api/foto-anno/quote.csv       HR e amministratori: quote del premio per autore
//   POST   /api/consenso                  tutti: accetta termini d'uso e informativa privacy (compreso l'uso dell'immagine)
const { HttpError, v } = require('../lib/http');
const fa = require('../lib/foto-anno');

function registerFotoAnno(app, { db, gov, isAdmin, notifier }) {
  const ruolo = req => (gov ? gov.roleOf(req.user.email).key : null);
  const puoEscludere = req => Boolean(isAdmin(req)) || ['hr', 'qhse'].includes(ruolo(req));
  const puoPremi = req => Boolean(isAdmin(req)) || ruolo(req) === 'hr';

  const autoriDi = async postId => {
    const { rows } = await db.query(
      'SELECT author_id AS id FROM posts WHERE id = $1 UNION SELECT user_id FROM post_autori WHERE post_id = $1', [postId]);
    return rows.map(r => r.id);
  };

  app.get('/api/foto-anno', async (req, res) => {
    const st = fa.stato();
    const anno = v.int(req.query.anno, 'anno', { min: fa.PRIMO_ANNO, max: st.anno }) || st.anno;
    const [cl, med] = await Promise.all([fa.classifica(db, anno), fa.medaglie(db)]);
    const premi = puoPremi(req);
    const esclude = puoEscludere(req);
    // le cifre non sono in evidenza (Dante 18/12): l'importo per autore lo vedono solo HR e amministratori
    const pulisci = p => (premi ? p : { ...p, a_testa: undefined });
    const me = req.user.id;
    res.json({
      ...st,
      anno,
      fase: anno === st.anno ? st.fase : 'chiuso',
      foto: cl.foto.map(pulisci),
      escluse: esclude ? cl.escluse : [],
      mie: cl.foto.filter(p => p.autori.includes(me)).map(pulisci),
      mie_escluse: cl.escluse.filter(p => p.autori.includes(me)).map(p => ({ id: p.id, titolo: p.titolo, motivo: p.esclusa.motivo })),
      medaglie: med,
      numeri: {
        foto: cl.foto.length,
        cuori: cl.cuori,
        autori: new Set(cl.foto.flatMap(p => p.autori)).size,
        medaglie: med.filter(m => m.medaglia).length,
      },
      puo_escludere: esclude,
      puo_premi: premi,
    });
  });

  // ALM2-229: le foto per cantiere. L'elenco porta le 20 più recenti di ognuno (bastano a copertina e tondini), ?cantiere= le porta tutte
  app.get('/api/foto-cantieri', async (req, res) => {
    const cantiere = v.int(req.query.cantiere, 'cantiere', { min: 1 }) || null;
    const list = await fa.perCantiere(db, { cantiere });
    res.json({ cantieri: cantiere ? list : list.map(c => ({ ...c, foto: c.foto.slice(0, 20) })) });
  });

  app.put('/api/foto-anno/:id/autori', async (req, res) => {
    const id = v.int(req.params.id, 'foto', { min: 1 });
    const { rows: [p] } = await db.query('SELECT author_id, created_at FROM posts WHERE id = $1', [id]);
    if (!p) throw new HttpError(404, 'Foto non trovata');
    if (p.author_id !== req.user.id && !isAdmin(req)) throw new HttpError(403, 'Gli autori li corregge chi ha pubblicato la foto');
    if (fa.now() > fa.finestra(fa.romeYear(new Date(p.created_at))).chiusura) throw new HttpError(400, 'I cuori sono chiusi: gli autori non si cambiano più');
    const ids = (v.ids(req.body?.user_ids, 'autori') || []).filter(u => u !== p.author_id);
    if (ids.length > 9) throw new HttpError(400, 'Al massimo 10 autori per foto');
    if (ids.length) {
      const { rows } = await db.query('SELECT id FROM users WHERE id = ANY($1::int[])', [ids]);
      if (rows.length !== ids.length) throw new HttpError(400, 'Uno dei colleghi non c\'è in Alma Space');
    }
    await db.tx(async q => {
      await q.query('DELETE FROM post_autori WHERE post_id = $1', [id]);
      for (const u of ids) await q.query('INSERT INTO post_autori (post_id, user_id) VALUES ($1, $2)', [id, u]);
    });
    res.json({ autori: [p.author_id, ...ids] });
  });

  async function avvisa(req, id, body) {
    const ids = (await autoriDi(id)).filter(u => u !== req.user.id);
    if (ids.length && notifier) await notifier.notify({ userIds: ids, actorId: req.user.id, kind: 'foto_anno', postId: id, body, link: `/p/${id}` }).catch(() => {});
  }

  app.post('/api/foto-anno/:id/escludi', async (req, res) => {
    if (!puoEscludere(req)) throw new HttpError(403, 'Le foto le escludono HQSE e HR');
    const id = v.int(req.params.id, 'foto', { min: 1 });
    const motivo = v.text(req.body?.motivo, 'motivo', { required: true, max: 300 });
    const { rowCount } = await db.query('UPDATE posts SET gara_esclusa_at = now(), gara_esclusa_by = $2, gara_motivo = $3 WHERE id = $1', [id, req.user.id, motivo]);
    if (!rowCount) throw new HttpError(404, 'Foto non trovata');
    await avvisa(req, id, `La tua foto non è più in gara per la Foto dell'anno. Motivo: ${motivo}`);
    res.json({ ok: true });
  });

  app.delete('/api/foto-anno/:id/escludi', async (req, res) => {
    if (!puoEscludere(req)) throw new HttpError(403, 'Le foto le riammettono HQSE e HR');
    const id = v.int(req.params.id, 'foto', { min: 1 });
    const { rowCount } = await db.query('UPDATE posts SET gara_esclusa_at = NULL, gara_esclusa_by = NULL, gara_motivo = NULL WHERE id = $1 AND gara_esclusa_at IS NOT NULL', [id]);
    if (rowCount) await avvisa(req, id, 'La tua foto è di nuovo in gara per la Foto dell\'anno.');
    res.json({ ok: true });
  });

  app.get('/api/foto-anno/quote.csv', async (req, res) => {
    if (!puoPremi(req)) throw new HttpError(403, 'Le quote del premio le vedono HR e amministratori');
    const st = fa.stato();
    const anno = v.int(req.query.anno, 'anno', { min: fa.PRIMO_ANNO, max: st.anno }) || st.anno;
    const { foto } = await fa.classifica(db, anno);
    const vinc = foto.filter(p => p.in_testa);
    const ids = [...new Set(vinc.flatMap(p => p.autori))];
    const { rows: users } = ids.length ? await db.query('SELECT id, name, email FROM users WHERE id = ANY($1::int[])', [ids]) : { rows: [] };
    const byId = new Map(users.map(u => [u.id, u]));
    const quota = new Map();
    for (const p of vinc) for (const a of p.autori) quota.set(a, (quota.get(a) || 0) + p.a_testa);
    const cell = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [['Nome', 'Email', 'Foto', 'Cantiere', 'Cuori', 'Quota (euro)'].map(cell).join(';')];
    for (const a of ids) {
      const u = byId.get(a) || {};
      const mine = vinc.filter(p => p.autori.includes(a));
      lines.push([u.name, u.email, mine.map(p => p.titolo).join(' · '), mine.map(p => p.cantiere).join(' · '), mine.map(p => p.cuori).join(' · '),
        (Math.round(quota.get(a) * 100) / 100).toFixed(2).replace('.', ',')].map(cell).join(';'));
    }
    if (st.fase !== 'chiuso' && anno === st.anno) lines.push(cell('Classifica provvisoria: i cuori si chiudono il 15/12 alle 23:59'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="foto-dell-anno-${anno}-quote.csv"`);
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
  });

  app.post('/api/consenso', async (req, res) => {
    if (req.body?.accetto !== true) throw new HttpError(400, 'Per entrare serve la spunta');
    await db.query('INSERT INTO consensi_privacy (user_id, versione) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, fa.CONSENSO_VERSIONE]);
    res.json({ consenso: true, versione: fa.CONSENSO_VERSIONE });
  });
}

async function haConsenso(db, userId) {
  const { rows } = await db.query('SELECT 1 FROM consensi_privacy WHERE user_id = $1 AND versione = $2', [userId, fa.CONSENSO_VERSIONE]).catch(() => ({ rows: [] }));
  return rows.length > 0;
}

module.exports = { registerFotoAnno, haConsenso };
