// ALM2-143 · catalogo unico di hard e soft skill (pm_skills). Ruoli (pm_roles.hard_skills) e obiettivi
// (pm_objectives.hard_skills / soft_skills) salvano le parole; qui si controlla che vengano dal catalogo e, quando una
// voce cambia nome o viene unita a un'altra, si cambia la parola ovunque: ruoli, proposte, obiettivi e punteggi delle
// valutazioni (pm_reviews, chiavi = nome della competenza), così Alma HR e l'Excel continuano a trovarle.
const { HttpError } = require('./http');

const norm = s => String(s ?? '').trim().toLowerCase();

async function catalog(db, { archived = false } = {}) {
  const { rows } = await db.query(
    `SELECT id, kind, name, description, position, archived_at FROM pm_skills ${archived ? '' : 'WHERE archived_at IS NULL'} ORDER BY kind, position, lower(name)`);
  return rows;
}
async function names(db, kind) {
  const { rows } = await db.query('SELECT name FROM pm_skills WHERE kind = $1 AND archived_at IS NULL ORDER BY position, lower(name)', [kind]);
  return rows.map(r => r.name);
}

// Le parole scelte devono essere voci del catalogo (nella grafia del catalogo). Una parola già presente prima
// (keep) resta anche se nel frattempo è stata archiviata. Con addMissing (amministratori e HR) le parole nuove
// entrano nel catalogo invece di essere rifiutate.
async function resolve(db, kind, list, { keep = [], addMissing = false, userId = null, label = 'competenze' } = {}) {
  const want = [...new Set((list || []).map(x => String(x).trim()).filter(Boolean))];
  if (!want.length) return [];
  const { rows } = await db.query('SELECT name, archived_at FROM pm_skills WHERE kind = $1', [kind]);
  const byKey = new Map(rows.map(r => [norm(r.name), r]));
  const kept = new Set(keep.map(norm));
  const out = [];
  for (const w of want) {
    const r = byKey.get(norm(w));
    if (r && (!r.archived_at || kept.has(norm(w)))) { out.push(r.name); continue; }
    if (!r && kept.has(norm(w))) { out.push(w); continue; } // scritta prima del catalogo: resta finché non la si toglie
    if (!r && addMissing) {
      const { rows: [n] } = await db.query(
        `INSERT INTO pm_skills (kind, name, position, created_by) VALUES ($1, $2, (SELECT COALESCE(MAX(position), -1) + 1 FROM pm_skills WHERE kind = $1), $3)
         ON CONFLICT (kind, lower(btrim(name))) DO UPDATE SET archived_at = NULL RETURNING name`, [kind, w, userId]);
      out.push(n.name);
      continue;
    }
    throw new HttpError(400, r ? `«${w}» è archiviata nel catalogo delle competenze` : `«${w}» non è nel catalogo delle ${label}: la aggiunge il team HR o un amministratore`);
  }
  return [...new Set(out)];
}

// dove è usata una voce: ruoli e obiettivi (conteggi per la pagina del catalogo)
async function usage(db) {
  const { rows } = await db.query(`
    SELECT s.id,
           (SELECT COUNT(*)::int FROM pm_roles r WHERE s.kind = 'hard' AND r.merged_into IS NULL
               AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(r.hard_skills) x WHERE lower(btrim(x)) = lower(btrim(s.name)))) AS roles,
           (SELECT COUNT(*)::int FROM pm_objectives o
             WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN s.kind = 'hard' THEN o.hard_skills ELSE o.soft_skills END) x
                            WHERE lower(btrim(x)) = lower(btrim(s.name)))) AS objectives
      FROM pm_skills s`);
  return new Map(rows.map(r => [r.id, { roles: r.roles, objectives: r.objectives }]));
}

// sostituisce la parola «from» con «to» in un array JSONB di testi, senza doppioni (SQL riusato)
const swapArr = col => `(SELECT COALESCE(jsonb_agg(v ORDER BY o), '[]'::jsonb) FROM (
    SELECT DISTINCT ON (lower(btrim(CASE WHEN lower(btrim(x)) = lower(btrim($1)) THEN $2 ELSE x END)))
           CASE WHEN lower(btrim(x)) = lower(btrim($1)) THEN $2 ELSE x END AS v, o
      FROM jsonb_array_elements_text(${col}) WITH ORDINALITY AS t(x, o)
     ORDER BY lower(btrim(CASE WHEN lower(btrim(x)) = lower(btrim($1)) THEN $2 ELSE x END)), o) d)`;
const hasWord = col => `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${col}) x WHERE lower(btrim(x)) = lower(btrim($1)))`;

// rinomina (o unione: «to» è il nome della voce che resta) in ruoli, proposte, obiettivi e punteggi
async function replaceWord(q, kind, from, to) {
  if (kind === 'hard') {
    await q.query(`UPDATE pm_roles SET hard_skills = ${swapArr('hard_skills')} WHERE ${hasWord('hard_skills')}`, [from, to]);
    await q.query(`UPDATE pm_roles SET proposal = jsonb_set(proposal, '{hard_skills}', ${swapArr("proposal -> 'hard_skills'")})
                    WHERE jsonb_typeof(proposal -> 'hard_skills') = 'array' AND ${hasWord("proposal -> 'hard_skills'")}`, [from, to]);
  }
  const col = kind === 'hard' ? 'hard_skills' : 'soft_skills';
  await q.query(`UPDATE pm_objectives SET ${col} = ${swapArr(col)} WHERE ${hasWord(col)}`, [from, to]);
  // punteggi dell'autovalutazione e del responsabile: la chiave è il nome della competenza
  for (const side of ['self_scores', 'manager_scores']) {
    await q.query(`UPDATE pm_reviews SET ${side} = (${side} - $1) || jsonb_build_object($2::text, COALESCE(${side} -> $2, ${side} -> $1))
                    WHERE ${side} ? $1 AND $1 <> $2`, [from, to]);
  }
}

// una responsabilità del ruolo riscritta (stessa posizione, testo nuovo): gli obiettivi di chi ha il ruolo che la
// usavano prendono il testo nuovo. Una tolta resta sull'obiettivo, segnata «non più nel ruolo».
async function renameResponsibilities(q, roleId, before = [], after = []) {
  for (const [i, old] of (before || []).entries()) {
    const now = (after || [])[i];
    if (!old || !now || old === now || (after || []).includes(old)) continue;
    await q.query(`UPDATE pm_objectives SET responsibility = $3
                    WHERE responsibility = $2 AND user_id IN (SELECT user_id FROM pm_profiles WHERE role_id = $1)`, [roleId, old, now]);
  }
}

module.exports = { catalog, names, resolve, usage, replaceWord, renameResponsibilities, norm };
