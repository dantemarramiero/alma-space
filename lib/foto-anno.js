// ALM2-202 · Concorso «Foto dell'anno» (canvas HcDs5yDWRUeQrefcZZ3tUQ, regole decise con Dante il 18/12/2026).
// - In gara: i post in bacheca (kind 'post') con almeno una foto e un cantiere, pubblicati dal 1/1 al 15/12 alle 23:59.
//   Le storie no. Parte nel 2027.
// - Autori: chi pubblica, più i colleghi che indica (post_autori).
// - Cuori: i «mi piace» del post, uno a testa; non contano quelli degli autori né quelli dopo la chiusura.
// - Vince la foto con più cuori alle 23:59 del 15/12; parità = premio diviso tra le foto pari, poi tra i loro autori.
// - Medaglia del cantiere: quando la commessa è chiusa in BOSS, la foto con più cuori di quel cantiere (pari = tutte).
// - Le foto escluse da HQSE o HR restano in bacheca ma non sono in gara.
// FOTO_ANNO_PROVA (solo in locale, per provare le pagine): «AAAA-MM-GG» = il concorso parte quell'anno e i cuori chiudono quel giorno
const PROVA = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/.test(process.env.FOTO_ANNO_PROVA || '') ? process.env.FOTO_ANNO_PROVA : null;
const PRIMO_ANNO = PROVA ? Number(PROVA.slice(0, 4)) : 2027;
const PREMIO = 500;
const CONSENSO_VERSIONE = 1;

let clock = () => new Date();
const setClock = fn => { clock = fn || (() => new Date()); }; // solo per le prove

const romeYear = d => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric' }).format(d));
// dicembre e gennaio sono sempre ora solare (UTC+1)
const finestra = anno => ({
  inizio: new Date(Date.UTC(anno - 1, 11, 31, 23, 0, 0)),
  chiusura: PROVA && anno === PRIMO_ANNO ? new Date(PROVA.length > 10 ? PROVA : `${PROVA}T22:59:59.999Z`) : new Date(Date.UTC(anno, 11, 15, 22, 59, 59, 999)),
  premiazione: `${anno}-12-23`,
});

function stato(now = clock()) {
  const y = romeYear(now);
  const anno = Math.max(y, PRIMO_ANNO);
  const f = finestra(anno);
  const fase = y < PRIMO_ANNO ? 'presto' : now <= f.chiusura ? 'aperto' : 'chiuso';
  const giorni = Math.max(0, Math.ceil(((fase === 'presto' ? f.inizio : f.chiusura) - now) / 86400000));
  return { anno, fase, inizio: f.inizio.toISOString(), chiusura: f.chiusura.toISOString(), premiazione: f.premiazione, giorni, premio: PREMIO };
}

// le foto in gara di un periodo, con autori e cuori contati fino a «fino»
const GARA_SQL = `
  SELECT p.id, p.author_id, p.body, p.created_at, p.cantiere_id, c.name AS cantiere_name, c.status AS cantiere_status,
         p.gara_esclusa_at, p.gara_motivo, p.gara_esclusa_by,
         (SELECT pm.media_id FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.position LIMIT 1) AS media_id,
         ARRAY(SELECT a.user_id FROM post_autori a WHERE a.post_id = p.id AND a.user_id <> p.author_id ORDER BY a.user_id) AS altri,
         (SELECT COUNT(*)::int FROM post_likes l
           WHERE l.post_id = p.id AND l.created_at <= $2 AND l.user_id <> p.author_id
             AND NOT EXISTS (SELECT 1 FROM post_autori a WHERE a.post_id = p.id AND a.user_id = l.user_id)) AS cuori
    FROM posts p JOIN cantieri c ON c.id = p.cantiere_id
   WHERE p.kind = 'post' AND p.created_at >= $1 AND p.created_at <= $2
     AND EXISTS (SELECT 1 FROM post_media pm WHERE pm.post_id = p.id)`;

const nomeCantiere = require('./nome-cantiere');
const titolo = p => {
  const l = String(p.body || '').split('\n').map(s => s.trim()).find(Boolean);
  if (!l) return `Foto da ${nomeCantiere(p.cantiere_name)}`;
  return l.length > 70 ? `${l.slice(0, 70)}…` : l;
};

function shape(r) {
  return { id: r.id, titolo: titolo(r), cantiere_id: r.cantiere_id, cantiere: r.cantiere_name, cantiere_chiuso: r.cantiere_status === 'chiuso',
    media_id: r.media_id, created_at: r.created_at, autori: [r.author_id, ...(r.altri || [])], pubblicata_da: r.author_id, cuori: r.cuori,
    esclusa: r.gara_esclusa_at ? { at: r.gara_esclusa_at, motivo: r.gara_motivo || '', da: r.gara_esclusa_by } : null };
}

// posizione con i pari alla stessa posizione (1, 1, 3…)
function conPosizioni(list) {
  let pos = 0, prev = null;
  return list.map((p, i) => { if (p.cuori !== prev) { pos = i + 1; prev = p.cuori; } return { ...p, posizione: pos }; });
}

// classifica dell'anno: foto in gara ordinate per cuori, poi le escluse in fondo
async function classifica(db, anno) {
  const f = finestra(anno);
  const fino = new Date(Math.min(clock().getTime(), f.chiusura.getTime()));
  const { rows } = await db.query(`${GARA_SQL} ORDER BY cuori DESC, p.id`, [f.inizio, fino]);
  const all = rows.map(shape);
  const inGara = conPosizioni(all.filter(p => !p.esclusa));
  const max = inGara[0]?.cuori || 0;
  const testa = max > 0 ? inGara.filter(p => p.cuori === max) : [];
  // 500 € diviso tra le foto pari, poi tra gli autori di ognuna
  const quota = p => (testa.includes(p) ? Math.round((PREMIO / testa.length / p.autori.length) * 100) / 100 : null);
  const foto = inGara.map(p => ({ ...p, in_testa: testa.includes(p), a_testa: quota(p) }));
  return { foto, escluse: all.filter(p => p.esclusa), cuori: inGara.reduce((s, p) => s + p.cuori, 0) };
}

// medaglie: per ogni cantiere con foto in gara (dal 2027), la foto con più cuori; la medaglia c'è quando la commessa è chiusa
async function medaglie(db) {
  const { rows } = await db.query(`${GARA_SQL} AND p.gara_esclusa_at IS NULL ORDER BY cuori DESC, p.id`, [finestra(PRIMO_ANNO).inizio, clock()]);
  const per = new Map();
  for (const r of rows.map(shape)) {
    const g = per.get(r.cantiere_id) || { cantiere_id: r.cantiere_id, cantiere: r.cantiere, chiuso: r.cantiere_chiuso, foto: [] };
    g.foto.push(r);
    per.set(r.cantiere_id, g);
  }
  return [...per.values()].map(g => {
    const max = g.foto[0].cuori;
    const top = max > 0 ? g.foto.filter(p => p.cuori === max) : [g.foto[0]];
    return { cantiere_id: g.cantiere_id, cantiere: g.cantiere, chiuso: g.chiuso, medaglia: g.chiuso && max > 0, foto: top, cuori: max };
  }).sort((a, b) => Number(b.chiuso) - Number(a.chiuso) || b.cuori - a.cuori || a.cantiere.localeCompare(b.cantiere));
}

// foto con la medaglia: post_id → { cantiere, autori } (solo cantieri chiusi in BOSS)
async function medagliePerPost(db) {
  const map = new Map();
  for (const m of await medaglie(db)) if (m.medaglia) for (const f of m.foto) map.set(f.id, { cantiere: m.cantiere, autori: f.autori });
  return map;
}

// segna p.medaglia (nome del cantiere) sui post che l'hanno vinta
async function segnaMedaglie(db, posts) {
  const list = posts.filter(Boolean);
  if (!list.length) return posts;
  const map = await medagliePerPost(db);
  for (const p of list) p.medaglia = map.get(p.id)?.cantiere || null;
  return posts;
}

// una foto è in gara (vale per il divieto di mettere il cuore sulle proprie)
async function inGara(db, postId) {
  const { rows } = await db.query(
    `SELECT p.author_id, ARRAY(SELECT a.user_id FROM post_autori a WHERE a.post_id = p.id) AS altri
       FROM posts p WHERE p.id = $1 AND p.kind = 'post' AND p.cantiere_id IS NOT NULL AND p.created_at >= $2
        AND EXISTS (SELECT 1 FROM post_media pm WHERE pm.post_id = p.id)`, [postId, finestra(PRIMO_ANNO).inizio]);
  return rows[0] ? { autori: [rows[0].author_id, ...(rows[0].altri || [])] } : null;
}

// ALM2-208: il bollino «Foto dell'anno» in bacheca. Stesse regole della classifica, su un post già letto
// (kind, cantiere_id, media, gara_esclusa, created_at): in bacheca, con foto e cantiere, nel periodo del suo anno, non esclusa.
// Restituisce l'anno di gara della foto, oppure null.
function annoDiGara(p) {
  if (!p || p.kind !== 'post' || !p.cantiere_id || !(p.media || []).length || p.gara_esclusa) return null;
  const at = new Date(p.created_at);
  const y = romeYear(at);
  if (y < PRIMO_ANNO) return null;
  const f = finestra(y);
  return at >= f.inizio && at <= f.chiusura ? y : null;
}
// in gara = bollino scuro, solo finché i cuori di quell'anno sono aperti
function postInGara(p, now = clock()) {
  const y = annoDiGara(p);
  return y !== null && now <= finestra(y).chiusura;
}
// Dante 20/12/2026 «lascia la medaglia»: a cuori chiusi il bollino sparisce e la foto in testa (pari = tutte)
// prende «Foto dell'anno <anno>» (tavola 11): p.foto_anno = anno, altrimenti null
async function segnaGara(db, posts) {
  const now = clock();
  const vincitrici = new Map(); // anno → Set(post id), una classifica per anno chiuso
  for (const p of posts.filter(Boolean)) {
    p.in_gara = postInGara(p, now);
    p.foto_anno = null;
    const y = annoDiGara(p);
    if (y === null || now <= finestra(y).chiusura) continue;
    if (!vincitrici.has(y)) vincitrici.set(y, new Set((await classifica(db, y)).foto.filter(f => f.in_testa).map(f => f.id)));
    if (vincitrici.get(y).has(p.id)) p.foto_anno = y;
  }
  return posts;
}
// filtro «Foto dell'anno» della bacheca (il periodo di ogni anno lo ricontrolla postInGara)
const GARA_WHERE = `p.kind = 'post' AND p.cantiere_id IS NOT NULL AND p.gara_esclusa_at IS NULL
  AND EXISTS (SELECT 1 FROM post_media pm WHERE pm.post_id = p.id)`;

// ALM2-229: le foto pubblicate con un cantiere, raccolte per cantiere (Foto dell'anno › Per cantiere e i tondini nelle storie).
// Tutte, non solo quelle in gara; le escluse (sicurezza, privacy, fuori tema) no. Dalla più recente.
async function perCantiere(db, { cantiere = null } = {}) {
  const { rows } = await db.query(
    `SELECT p.id AS post_id, p.body, p.kind, p.created_at, p.author_id, p.cantiere_id, c.name, c.code, pm.media_id,
            ARRAY(SELECT a.user_id FROM post_autori a WHERE a.post_id = p.id) AS altri,
            (SELECT COUNT(*)::int FROM post_likes l WHERE l.post_id = p.id) AS cuori
       FROM posts p JOIN cantieri c ON c.id = p.cantiere_id JOIN post_media pm ON pm.post_id = p.id
      WHERE p.kind = 'post' AND p.gara_esclusa_at IS NULL AND ($1::int IS NULL OR p.cantiere_id = $1)
      ORDER BY p.created_at DESC, p.id DESC, pm.position, pm.media_id`, [cantiere]);
  const per = new Map();
  for (const r of rows) {
    const g = per.get(r.cantiere_id) || { id: r.cantiere_id, name: r.name, code: r.code, ultima: r.created_at, foto: [] };
    const y = annoDiGara({ kind: r.kind, cantiere_id: r.cantiere_id, media: [r.media_id], created_at: r.created_at });
    g.foto.push({ post_id: r.post_id, media_id: r.media_id, testo: String(r.body || '').trim().slice(0, 200), created_at: r.created_at,
      autori: [r.author_id, ...(r.altri || [])], cuori: r.cuori, in_gara: y !== null && clock() <= finestra(y).chiusura });
    per.set(r.cantiere_id, g);
  }
  return [...per.values()].map(g => ({ ...g, totale: g.foto.length })); // già in ordine: prima il cantiere con la foto più recente
}

module.exports = { perCantiere, romeYear, PRIMO_ANNO, PREMIO, CONSENSO_VERSIONE, stato, finestra, classifica, medaglie, medagliePerPost, segnaMedaglie, inGara, postInGara, segnaGara, GARA_WHERE, setClock, now: () => clock() };
