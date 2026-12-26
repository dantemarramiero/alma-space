// ALM2-225 · Occhi aperti: segnalazioni e proposte su sicurezza e ambiente (canvas UTuozyADxfDq3xNxxuoDD8, approvato da Dante il 23/12/2026).
//   GET  /api/occhi-aperti                    tutti: le mie e le ultime dagli altri cantieri
//   POST /api/occhi-aperti                    tutti: nuova segnalazione o proposta (avviso a HQSE)
//   GET  /api/occhi-aperti/altri              tutti: i casi condivisi, senza il nome di chi ha segnalato
//   GET  /api/occhi-aperti/:id                chi l'ha mandata e HQSE
//   POST /api/occhi-aperti/:id/aggiungi       chi l'ha mandata: una foto o due parole in più
//   GET  /api/occhi-aperti/gestione           HQSE: elenco, contatori, chi può occuparsene (…/elenco.csv: esportazione)
//   PUT  /api/occhi-aperti/:id/presa          HQSE: chi se ne occupa, entro quando, risposta
//   PUT  /api/occhi-aperti/:id/chiusura       HQSE: sistemata, realizzata o «non si può fare» (con il motivo), condivisione
// I percorsi stanno fuori da /api/hqse, che è riservato a chi usa il modulo HQSE.
const { HttpError, v } = require('../lib/http');
const nomeCantiere = require('../lib/nome-cantiere');
const { checkOwnMedia } = require('../lib/media');
const O = require('../lib/occhi-aperti');

const BASE = '/api/occhi-aperti';
const oggiRoma = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const SELECT = `SELECT s.*, to_char(s.entro, 'YYYY-MM-DD') AS entro, u.name AS autore, a.name AS assegnata_nome, c.name AS cantiere, c.code AS cantiere_code
  FROM occhi_segnalazioni s LEFT JOIN users u ON u.id = s.author_id LEFT JOIN users a ON a.id = s.assegnata_a LEFT JOIN cantieri c ON c.id = s.cantiere_id`;

function registerOcchiAperti(app, { db, gov, isAdmin, notifier, push }) {
  const hqse = req => O.gestisce(req, { gov, isAdmin });
  const soloHqse = (req, _res, next) => next(hqse(req) ? undefined : new HttpError(403, 'Questa pagina è dell\'ufficio sicurezza'));

  const gestori = async () => (await db.query('SELECT id, name, email FROM users WHERE suspended_at IS NULL ORDER BY name')).rows
    .filter(u => O.gestisceEmail(u.email, gov)).map(u => ({ id: u.id, name: u.name, qhse: gov?.roleOf(u.email).key === 'qhse' }));

  const byId = async id => {
    const { rows: [s] } = await db.query(`${SELECT} WHERE s.id = $1`, [v.int(id, 'segnalazione', { min: 1 })]);
    if (!s) throw new HttpError(404, 'Segnalazione non trovata');
    return s;
  };
  const riga = (s, f) => ({
    id: s.id, tipo: s.tipo, categoria: s.categoria, titolo: O.titolo(s.testo), stato: s.stato, cantiere: s.cantiere, cantiere_code: s.cantiere_code,
    created_at: s.created_at, foto: f.prima[0] || null,
  });
  const conFoto = async (rows, fn) => { const f = await O.fotoDi(db, rows.map(r => r.id)); return rows.map(r => fn(r, f.get(r.id))); };

  // campanella e telefono; mai bloccante
  async function avvisa(ids, actorId, titolo, body, link) {
    const to = [...new Set(ids)].filter(id => id && id !== actorId);
    if (!to.length) return;
    await notifier?.notify({ userIds: to, actorId, kind: 'occhi_aperti', body, link }).catch(err => console.warn('[occhi aperti] avviso', err.message));
    const { rows: [a] } = await db.query('SELECT name FROM users WHERE id = $1', [actorId]);
    push?.send(to, { title: titolo, body: `${a?.name || 'Un collega'} ${body}`, url: `/app#${link}`, tag: `occhi-${link}` })?.catch(() => 0);
  }

  const condivise = async (limit, { categoria = null, tranne = null } = {}) => conFoto((await db.query(
    `${SELECT} WHERE s.condivisa AND s.stato = 'sistemata' AND ($1::text IS NULL OR s.categoria = $1) AND ($2::int IS NULL OR s.author_id IS DISTINCT FROM $2)
      ORDER BY s.chiusa_at DESC LIMIT ${limit}`, [categoria, tranne])).rows,
  // niente nome né dati di chi ha segnalato
  (s, f) => ({ ...riga(s, f), foto: O.copertina(f), chiusura: s.chiusura, chiusa_at: s.chiusa_at }));

  app.get(BASE, async (req, res) => {
    const [mie, altri] = await Promise.all([
      db.query(`${SELECT} WHERE s.author_id = $1 ORDER BY s.created_at DESC LIMIT 50`, [req.user.id]).then(r => conFoto(r.rows, riga)),
      condivise(2, { tranne: req.user.id }),
    ]);
    res.json({ mie, altri, premio: O.PREMIO });
  });

  app.get(`${BASE}/altri`, async (req, res) => {
    res.json({ casi: await condivise(100, { categoria: v.oneOf(req.query.categoria || undefined, 'tipo', O.CATEGORIE) || null }) });
  });

  app.post(BASE, async (req, res) => {
    const b = req.body || {};
    const tipo = v.oneOf(b.tipo, 'tipo', ['segnalazione', 'proposta']) || 'segnalazione';
    const testo = v.text(b.testo, tipo === 'proposta' ? 'La tua proposta' : 'Due parole', { required: true, max: 2000 });
    const soluzione = v.text(b.soluzione, tipo === 'proposta' ? 'A che cosa serve' : 'Hai già una soluzione?', { max: 2000 }) || '';
    const categoria = tipo === 'proposta' ? null : v.oneOf(b.categoria, 'Di che si tratta', O.CATEGORIE);
    if (tipo === 'segnalazione' && !categoria) throw new HttpError(400, 'Scegli di che si tratta');
    const cantiereId = v.int(b.cantiere_id, 'cantiere', { min: 1, nullable: true }) || null;
    let cantiere = null;
    if (cantiereId) {
      ({ rows: [cantiere] } = await db.query('SELECT id, name FROM cantieri WHERE id = $1', [cantiereId]));
      if (!cantiere) throw new HttpError(400, 'Cantiere non trovato');
    }
    const media = v.ids(b.media_ids, 'foto') || [];
    if (media.length > 6) throw new HttpError(400, 'Al massimo 6 foto o video');
    await checkOwnMedia(db, media, req.user.id, { video: true });
    const s = await db.tx(async q => {
      const { rows: [n] } = await q.query(
        'INSERT INTO occhi_segnalazioni (tipo, categoria, author_id, cantiere_id, testo, soluzione) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at',
        [tipo, categoria, req.user.id, cantiereId, testo, soluzione]);
      for (const m of media) await q.query("INSERT INTO occhi_media (segnalazione_id, media_id, momento) VALUES ($1, $2, 'prima')", [n.id, m]);
      return n;
    });
    // riceve HQSE; se nell'organigramma non c'è ancora nessuno con quel ruolo, gli amministratori
    const g = await gestori();
    const a = g.some(x => x.qhse) ? g.filter(x => x.qhse) : g;
    await avvisa(a.map(x => x.id), req.user.id, 'Occhi aperti', `${tipo === 'proposta' ? 'propone' : 'segnala'} «${O.titolo(testo)}»${cantiere ? ` · ${nomeCantiere(cantiere.name)}` : ''}`, `/hqse/occhi/${s.id}`);
    res.status(201).json({ id: s.id, tipo, created_at: s.created_at });
  });

  // ── HQSE ──
  app.use(`${BASE}/gestione`, soloHqse);
  const elenco = async () => conFoto((await db.query(`${SELECT} ORDER BY (s.stato = 'inviata') DESC, s.created_at DESC LIMIT 1000`)).rows,
    (s, f) => ({ ...riga(s, f), testo: s.testo, autore: s.autore, assegnata_nome: s.assegnata_nome, entro: s.entro, presa_at: s.presa_at, chiusa_at: s.chiusa_at, chiusura: s.chiusura, condivisa: s.condivisa }));

  app.get(`${BASE}/gestione`, async (_req, res) => {
    const casi = await elenco();
    const oggi = oggiRoma();
    const roma = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    const inviate = casi.filter(s => s.stato === 'inviata'), presa = casi.filter(s => s.stato === 'presa');
    const mese = casi.filter(s => s.stato === 'sistemata' && roma(s.chiusa_at).slice(0, 7) === oggi.slice(0, 7));
    const proposte = casi.filter(s => s.tipo === 'proposta' && roma(s.created_at).slice(0, 4) === oggi.slice(0, 4));
    res.json({
      casi, oggi,
      numeri: {
        inviate: inviate.length, piu_vecchia: inviate.map(s => s.created_at).sort((x, y) => new Date(x) - new Date(y))[0] || null,
        presa: presa.length, in_ritardo: presa.filter(s => s.entro && s.entro < oggi).length,
        mese: mese.length, giorni_medi: mese.length ? Math.round(mese.reduce((t, s) => t + (new Date(s.chiusa_at) - new Date(s.created_at)), 0) / mese.length / 86400000) : null,
        proposte: proposte.length, proposte_attesa: casi.filter(s => s.tipo === 'proposta' && s.stato === 'inviata').length,
      },
    });
  });

  app.get(`${BASE}/gestione/elenco.csv`, async (_req, res) => {
    // il testo lo scrivono le persone: se comincia come una formula, Excel deve leggerlo come testo
    const cell = x => { const t = String(x ?? '').replace(/\r?\n/g, ' '); return `"${(/^[=+\-@\t]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
    const g = d => (d ? new Date(d).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    const CAT = { pericolo: 'Pericolo', mezzo: 'Mezzo o attrezzo', ambiente: 'Ambiente', altro: 'Altro' };
    const stato = s => ({ inviata: 'Inviata', presa: 'Presa in carico', rifiutata: 'Non si può fare', sistemata: s.tipo === 'proposta' ? 'Realizzata' : 'Sistemata' }[s.stato]);
    const lines = [['Data', 'Tipo', 'Che cosa', 'Cantiere', 'Da chi', 'Stato', 'Se ne occupa', 'Entro', 'Chiusa il', 'Come è andata', 'Condivisa'].map(cell).join(';'),
      ...(await elenco()).map(s => [g(s.created_at), CAT[s.categoria] || 'Proposta', s.testo, s.cantiere || (s.tipo === 'proposta' ? 'Tutti i cantieri' : ''), s.autore, stato(s),
        s.assegnata_nome, g(s.entro), g(s.chiusa_at), s.chiusura, s.condivisa ? 'sì' : 'no'].map(cell).join(';'))];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="occhi-aperti.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
  });

  app.get(`${BASE}/:id`, async (req, res) => {
    const s = await byId(req.params.id);
    const g = hqse(req);
    if (!g && s.author_id !== req.user.id) throw new HttpError(404, 'Segnalazione non trovata');
    const [f, { rows: msg }] = await Promise.all([O.fotoDi(db, [s.id]).then(m => m.get(s.id)),
      db.query('SELECT m.id, m.user_id, m.hqse, m.testo, m.created_at, u.name AS nome FROM occhi_messaggi m LEFT JOIN users u ON u.id = m.user_id WHERE m.segnalazione_id = $1 ORDER BY m.id', [s.id])]);
    res.json({
      ...riga(s, f), testo: s.testo, soluzione: s.soluzione, autore: s.autore, mia: s.author_id === req.user.id,
      assegnata_a: s.assegnata_a, assegnata_nome: s.assegnata_nome, entro: s.entro, presa_at: s.presa_at, chiusa_at: s.chiusa_at, chiusura: s.chiusura, condivisa: s.condivisa,
      prima: f.prima, dopo: f.dopo, messaggi: msg.map(m => ({ ...m, foto: f.aggiunta.filter(x => x.messaggio_id === m.id) })),
      ...(g ? { gestori: await gestori() } : {}),
    });
  });

  app.post(`${BASE}/:id/aggiungi`, async (req, res) => {
    const s = await byId(req.params.id);
    if (s.author_id !== req.user.id) throw new HttpError(404, 'Segnalazione non trovata');
    const testo = v.text(req.body?.testo, 'Due parole', { max: 2000 }) || '';
    const media = v.ids(req.body?.media_ids, 'foto') || [];
    if (!testo && !media.length) throw new HttpError(400, 'Aggiungi una foto o scrivi due parole');
    if (media.length > 6) throw new HttpError(400, 'Al massimo 6 foto o video');
    await checkOwnMedia(db, media, req.user.id, { video: true });
    await db.tx(async q => {
      const { rows: [m] } = await q.query('INSERT INTO occhi_messaggi (segnalazione_id, user_id, testo) VALUES ($1, $2, $3) RETURNING id', [s.id, req.user.id, testo]);
      for (const id of media) await q.query("INSERT INTO occhi_media (segnalazione_id, media_id, momento, messaggio_id) VALUES ($1, $2, 'aggiunta', $3) ON CONFLICT DO NOTHING", [s.id, id, m.id]);
    });
    const g = s.assegnata_a ? [] : await gestori();
    await avvisa(s.assegnata_a ? [s.assegnata_a] : (g.some(x => x.qhse) ? g.filter(x => x.qhse) : g).map(x => x.id), req.user.id, 'Occhi aperti',
      `ha aggiunto ${media.length ? 'una foto' : 'due parole'} a «${O.titolo(s.testo)}»`, `/hqse/occhi/${s.id}`);
    res.status(201).json({ ok: true });
  });

  app.put(`${BASE}/:id/presa`, soloHqse, async (req, res) => {
    const s = await byId(req.params.id);
    if (!['inviata', 'presa'].includes(s.stato)) throw new HttpError(409, 'È già chiusa');
    const chi = v.int(req.body?.assegnata_a, 'Se ne occupa', { min: 1, nullable: false });
    const g = (await gestori()).find(x => x.id === chi);
    if (!g) throw new HttpError(400, 'Scegli chi se ne occupa');
    const entro = v.date(req.body?.entro, 'Entro') || null;
    const risposta = v.text(req.body?.risposta, 'Risposta', { max: 2000 }) || '';
    const nuova = s.stato === 'inviata';
    await db.tx(async q => {
      await q.query("UPDATE occhi_segnalazioni SET stato = 'presa', assegnata_a = $2, entro = $3, presa_at = COALESCE(presa_at, now()) WHERE id = $1", [s.id, chi, entro]);
      if (risposta) await q.query('INSERT INTO occhi_messaggi (segnalazione_id, user_id, hqse, testo) VALUES ($1, $2, true, $3)', [s.id, req.user.id, risposta]);
    });
    const t = O.titolo(s.testo);
    if (nuova) await avvisa([s.author_id], req.user.id, 'Presa in carico', `ha preso in carico «${t}»${chi !== req.user.id ? `: se ne occupa ${g.name}` : ''}`, `/occhi-aperti/${s.id}`);
    else if (risposta) await avvisa([s.author_id], req.user.id, 'Occhi aperti', `ti ha risposto su «${t}»`, `/occhi-aperti/${s.id}`);
    if (chi !== s.assegnata_a) await avvisa([chi], req.user.id, 'Occhi aperti', `ti ha affidato «${t}»`, `/hqse/occhi/${s.id}`);
    res.json({ ok: true });
  });

  // si può richiamare anche dopo: per correggere il testo, aggiungere la foto del dopo o togliere la condivisione
  app.put(`${BASE}/:id/chiusura`, soloHqse, async (req, res) => {
    const s = await byId(req.params.id);
    const b = req.body || {};
    const esito = v.oneOf(b.esito, 'esito', ['sistemata', 'rifiutata']) || 'sistemata';
    if (esito === 'rifiutata' && s.tipo !== 'proposta') throw new HttpError(400, '«Non si può fare» vale solo per le proposte');
    const chiusura = v.text(b.chiusura, esito === 'rifiutata' ? 'Perché non si può fare' : s.tipo === 'proposta' ? 'Come si fa adesso' : 'Come si è risolto', { required: true, max: 2000 });
    const condivisa = esito === 'sistemata' && b.condivisa === true;
    const dopo = v.ids(b.dopo_ids, 'foto del dopo');
    if (dopo?.length > 6) throw new HttpError(400, 'Al massimo 6 foto o video');
    const gia = (await O.fotoDi(db, [s.id])).get(s.id).dopo.map(x => x.id);
    if (dopo) await checkOwnMedia(db, dopo.filter(id => !gia.includes(id)), req.user.id, { video: true });
    await db.tx(async q => {
      await q.query(`UPDATE occhi_segnalazioni SET stato = $2, chiusura = $3, condivisa = $4, chiusa_at = COALESCE(chiusa_at, now()),
        presa_at = COALESCE(presa_at, now()), assegnata_a = COALESCE(assegnata_a, $5) WHERE id = $1`, [s.id, esito, chiusura, condivisa, req.user.id]);
      if (dopo) {
        await q.query("DELETE FROM occhi_media WHERE segnalazione_id = $1 AND momento = 'dopo' AND NOT (media_id = ANY($2::int[]))", [s.id, dopo]);
        for (const id of dopo) await q.query("INSERT INTO occhi_media (segnalazione_id, media_id, momento) VALUES ($1, $2, 'dopo') ON CONFLICT DO NOTHING", [s.id, id]);
      }
    });
    if (s.stato !== esito) {
      const t = O.titolo(s.testo);
      const [tit, txt] = esito === 'rifiutata' ? ['Risposta alla tua proposta', `ha risposto alla tua proposta «${t}»: non si può fare, leggi perché`]
        : s.tipo === 'proposta' ? ['Proposta realizzata', `ha realizzato la tua proposta «${t}»`] : ['Sistemata', `ha sistemato «${t}»: guarda come`];
      await avvisa([s.author_id], req.user.id, tit, txt, `/occhi-aperti/${s.id}`);
    }
    res.json({ ok: true });
  });
}

module.exports = { registerOcchiAperti };
