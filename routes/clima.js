// ALM2-201 · «Come stai oggi?» (canvas FRvcPgTBN35hCvA2CxUooN, approvato da Dante il 18/12/2026).
//   GET/PUT /api/clima/oggi   la mia faccina di oggi (tutti): una al giorno, si cambia fino a mezzanotte, nota facoltativa
//   GET     /api/hr/clima     le statistiche anonime per Alma HR › Clima (solo team HR, con l'ambito delle altre analisi)
// Anonimato: in tabella non c'è l'email ma un'impronta HMAC di email + giorno; nessuna risposta esce mai con un nome.
const crypto = require('node:crypto');
const { HttpError } = require('../lib/http');
const C = require('../lib/clima');

const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

function registerClima(app, { db, gov, config }) {
  const key = `alma-clima:${config?.sessionSecret || 'dev'}`;
  const chi = (email, giorno) => crypto.createHmac('sha256', key).update(`${String(email).toLowerCase()}|${giorno}`).digest('base64url');
  const hrMod = () => require('./hr');
  const isHr = req => gov.roleOf(req.user.email).key === 'hr';

  // l'area della persona oggi (incarico principale, altrimenti la BU di BOSS), per le medie per funzione e BU
  async function areaOf(email) {
    const people = await hrMod().loadPeople(db).catch(() => []);
    const me = people.find(p => String(p.email || '').toLowerCase() === String(email).toLowerCase());
    return me?.area || null;
  }

  app.get('/api/clima/oggi', async (req, res) => {
    const giorno = todayIso();
    const { rows } = await db.query('SELECT voto, nota FROM clima_risposte WHERE giorno = $1 AND chi = $2', [giorno, chi(req.user.email, giorno)]);
    res.json({ giorno, voto: rows[0]?.voto ?? null, nota: rows[0]?.nota ?? null, labels: C.LABELS });
  });

  app.put('/api/clima/oggi', async (req, res) => {
    const giorno = todayIso();
    const me = chi(req.user.email, giorno);
    const b = req.body || {};
    const voto = b.voto == null ? null : Number(b.voto);
    if (voto != null && !(Number.isInteger(voto) && voto >= 1 && voto <= 5)) throw new HttpError(400, 'Scegli una faccina');
    const nota = b.nota === undefined ? undefined : String(b.nota || '').trim().slice(0, 500) || null;
    const { rows: [had] } = await db.query('SELECT voto FROM clima_risposte WHERE giorno = $1 AND chi = $2', [giorno, me]);
    if (!had) {
      if (voto == null) throw new HttpError(400, 'Scegli prima una faccina');
      const area = await areaOf(req.user.email);
      await db.query(`INSERT INTO clima_risposte (giorno, chi, voto, area_id, area_tipo, nota) VALUES ($1, $2, $3, $4, $5, $6)
                      ON CONFLICT (giorno, chi) DO UPDATE SET voto = EXCLUDED.voto, aggiornato = now()`,
      [giorno, me, voto, area?.id ?? null, area?.tipo ?? null, nota ?? null]);
    } else {
      await db.query(`UPDATE clima_risposte SET voto = COALESCE($3, voto), nota = CASE WHEN $4::boolean THEN $5 ELSE nota END, aggiornato = now()
                      WHERE giorno = $1 AND chi = $2`, [giorno, me, voto, nota !== undefined, nota ?? null]);
    }
    const { rows } = await db.query('SELECT voto, nota FROM clima_risposte WHERE giorno = $1 AND chi = $2', [giorno, me]);
    res.json({ giorno, voto: rows[0].voto, nota: rows[0].nota });
  });

  app.get('/api/hr/clima', async (req, res) => {
    if (!isHr(req)) throw new HttpError(403, 'Riservato al team HR');
    const p = C.periodo(String(req.query.periodo || '3m'), todayIso());
    const ambito = hrMod().ambitoOf(req);
    const [cur, ly, aree, people] = await Promise.all([
      db.query('SELECT giorno::text AS giorno, voto, area_id, area_tipo, nota FROM clima_risposte WHERE giorno BETWEEN $1 AND $2', [p.prevFrom, p.to]),
      db.query('SELECT giorno::text AS giorno, voto, area_id, area_tipo FROM clima_risposte WHERE giorno BETWEEN $1 AND $2', [C.addDays(C.weekStart(p.from), -364), C.addDays(p.to, -358)]),
      db.query('SELECT id, nome, tipo FROM org_aree ORDER BY nome'),
      hrMod().loadPeople(db).catch(() => []),
    ]);
    res.json({ ambito, ...C.stats({ rows: cur.rows, lastYear: ly.rows, people: people.filter(x => !x.esclusione), aree: aree.rows, ambito, periodo: p }) });
  });
}

module.exports = { registerClima };
