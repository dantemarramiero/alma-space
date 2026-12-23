// ALM2-225 · Occhi aperti: chi lavora su HQSE, titolo di una segnalazione, foto in copertina e chi può vedere le foto.
const { hqseUsers } = require('./hqse');
const moduli = require('./moduli');

const lower = s => String(s || '').trim().toLowerCase();
const CATEGORIE = ['pericolo', 'mezzo', 'ambiente', 'altro'];
const PREMIO = 500;

// HQSE per Occhi aperti: ruolo QHSE dell'organigramma, amministratori e chi sta in HQSE_UTENTI
function gestisceEmail(email, gov) {
  const elenco = hqseUsers();
  return Boolean(gov?.isAdminEmail?.(email)) || gov?.roleOf(email).key === 'qhse' || Boolean(elenco && elenco.includes(lower(email)));
}
const gestisce = (req, { gov, isAdmin }) => Boolean(isAdmin?.(req)) || gestisceEmail(req.user.email, gov);
const acceso = (req, isAdmin) => moduli.visible('occhi', Boolean(isAdmin?.(req)));

// la prima frase, senza il punto; se è lunga si taglia a parola intera
function titolo(testo) {
  let t = String(testo || '').trim().split(/\n|(?<=[.!?])\s/)[0].trim().replace(/[.\s]+$/, '');
  if (t.length > 90) t = `${t.slice(0, 90).replace(/\s+\S*$/, '')}…`;
  return t;
}

// foto di più segnalazioni: Map id → { prima, aggiunta, dopo } di [{ id, video, messaggio_id }]
async function fotoDi(db, ids) {
  const out = new Map(ids.map(id => [id, { prima: [], aggiunta: [], dopo: [] }]));
  if (!ids.length) return out;
  const { rows } = await db.query(
    `SELECT o.segnalazione_id, o.media_id, o.momento, o.messaggio_id, m.mime LIKE 'video/%' AS video
       FROM occhi_media o JOIN media m ON m.id = o.media_id WHERE o.segnalazione_id = ANY($1::int[]) ORDER BY o.media_id`, [ids]);
  for (const r of rows) out.get(r.segnalazione_id)[r.momento].push({ id: r.media_id, video: r.video, messaggio_id: r.messaggio_id });
  return out;
}
// l'unica foto che vedono gli altri cantieri: quella del dopo, altrimenti quella di chi ha segnalato
const copertina = f => f.dopo[0] || f.prima[0] || null;

// una foto di Occhi aperti la vedono chi ha segnalato e HQSE; gli altri solo la copertina di un caso condiviso
async function puoVedereMedia(db, mediaId, req, deps) {
  const { rows } = await db.query(
    'SELECT s.id, s.author_id, s.stato, s.condivisa FROM occhi_media o JOIN occhi_segnalazioni s ON s.id = o.segnalazione_id WHERE o.media_id = $1', [mediaId]);
  if (!rows.length || rows.some(s => s.author_id === req.user.id) || gestisce(req, deps)) return true;
  const cond = rows.filter(s => s.condivisa && s.stato === 'sistemata').map(s => s.id);
  const foto = await fotoDi(db, cond);
  return cond.some(id => copertina(foto.get(id))?.id === mediaId);
}

module.exports = { CATEGORIE, PREMIO, gestisceEmail, gestisce, acceso, titolo, fotoDi, copertina, puoVedereMedia };
