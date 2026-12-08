// Alma Strategy (ALM2-115, tavola AQ): la scheda di una persona nel formato del file HR «Performance Management Nuovo.xlsx».
// Tre fogli come il file: Performance Management (job description, competenze), Obiettivi (le 14 colonne + verso,
// target, consuntivo e raggiungimento) e Obiettivi - Summary (una riga per pilastro). Raggiungimento e riepilogo sono
// FORMULE: chi cambia un consuntivo nel file vede ricalcolare tutto. Intestazioni arancioni #E97132, bianco grassetto.
// ALM2-142 (tavola D): nel foglio Obiettivi una riga per misura. Le colonne dell'obiettivo (A, B, I–K, M, N e U–W) stanno
// nella prima riga, unite in verticale; il pilastro (L) è scritto su ogni riga perché SOMMA.SE e CONTA.SE funzionino.
const { writeStyledXlsx } = require('./xlsx');
const { givenName } = require('./nome');
const PO = require('./pm-objectives');

const H = v => ({ v, s: 'head' });
const W = v => ({ v, s: 'wrap' });
const B = v => ({ v, s: 'bold' });

// raggiungimento dai progetti Hoshin Kanri (come nella pagina): media su progetti del KPI di livello 0, reale su atteso a oggi
async function hoshinMap(db, year, kpiIds) {
  const out = new Map();
  if (!kpiIds.length) return out;
  const today = new Date().toISOString().slice(0, 10);
  const { rows } = await db.query(
    `SELECT p.id, p.kpi_ids, COALESCE(json_agg(json_build_object('w', t.weight, 'due', t.due_date, 'closed', t.closed_date)) FILTER (WHERE t.id IS NOT NULL), '[]') AS tasks
       FROM hk_projects p LEFT JOIN hk_tasks t ON t.project_id = p.id WHERE p.year = $1 GROUP BY p.id`, [year]);
  const d = x => (x ? new Date(x).toISOString().slice(0, 10) : null);
  for (const k of kpiIds) {
    const ps = rows.filter(p => (p.kpi_ids || []).includes(k));
    if (!ps.length) continue;
    const vals = ps.map(p => {
      let act = 0, exp = 0;
      for (const t of p.tasks) { if (d(t.closed) && d(t.closed) <= today) act += t.w; if (d(t.due) && d(t.due) <= today) exp += t.w; }
      return exp ? Math.min(1, act / exp) : 1;
    });
    out.set(k, Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 100));
  }
  return out;
}

async function exportScheda(db, userId, year, softSkills) {
  const [{ rows: [user] }, { rows: [profile] }, { rows: objectives }, { rows: [review] }] = await Promise.all([
    db.query('SELECT id, name, email FROM users WHERE id = $1', [userId]),
    db.query('SELECT * FROM pm_profiles WHERE user_id = $1', [userId]),
    db.query(`SELECT o.*, COALESCE((SELECT json_agg(m ORDER BY m.position) FROM pm_objective_measures m WHERE m.objective_id = o.id), '[]') AS measures
                FROM pm_objectives o WHERE o.user_id = $1 AND o.year = $2 ORDER BY o.position, o.id`, [userId, year]),
    db.query('SELECT * FROM pm_reviews WHERE user_id = $1 AND year = $2', [userId, year]),
  ]);
  const role = profile?.role_id ? (await db.query('SELECT * FROM pm_roles WHERE id = $1', [profile.role_id])).rows[0] : null;
  const hkIds = objectives.flatMap(o => PO.measuresOf(o)).filter(m => /hoshin/i.test(m.source || '') && m.hk_kpi_id).map(m => m.hk_kpi_id);
  const hk = await hoshinMap(db, year, [...new Set(hkIds)]);
  const hoshinOf = m => (/hoshin/i.test(m.source || '') && m.hk_kpi_id ? hk.get(m.hk_kpi_id) ?? null : null);

  // ── foglio 1: la job description ──
  const nome = givenName(user.name, user.email);
  const cognome = String(user.name || '').split(/\s+/).filter(w => w !== nome).join(' ');
  const self = review?.self_scores || {}, mgr = review?.manager_scores || {};
  const scala = review?.scale ? `da 1 a ${review.scale}` : 'da 1 a 5';
  const resp = role?.responsibilities || [];
  const pm = [
    [{ v: 'JOB DESCRIPTION / CENTRO DI RESPONSABILITÀ', s: 'title' }], [],
    [H('SOCIETÀ'), W('Almacis')],
    [H('COGNOME'), W(cognome)], [H('NOME'), W(nome)],
    [H('RUOLO'), W(role?.title || '')], [H('AREA'), W(role?.area || '')],
    [H('A CHI RISPONDO'), W(role?.reports_to || '')],
    [H('CON CHI MI INTERFACCIO'), W((role?.interfaces || []).join('\n'))],
    [H('IO SONO RESPONSABILE DI…'), W(role?.description || '')],
    [H('5 RESPONSABILITÀ PRINCIPALI'), W(resp[0] || '')], ...[1, 2, 3, 4].map(i => [{ v: '', s: 'head' }, W(resp[i] || '')]),
    [H('COORDINO PERSONE'), W(role?.coordinates ? `Sì · ${role.coordinates}` : 'No')],
    [],
    [H('HARD SKILLS RICHIESTE PER IL RUOLO'), H(`Autovalutazione (${scala})`), H('Responsabile')],
    ...(role?.hard_skills || []).map(s => [W(s), self[s] ?? '', mgr[s] ?? '']),
    [],
    [H('SOFT SKILLS'), H(`Autovalutazione (${scala})`), H('Responsabile')],
    ...softSkills.map(s => [W(s), self[s] ?? '', mgr[s] ?? '']),
  ];

  // ── foglio 2: obiettivi, una riga per misura ──
  // A–N come il file HR; O misura, P verso, Q target (numero), R consuntivo, S raggiungimento della misura,
  // T peso della misura, U raggiungimento dell'obiettivo, V peso misurato, W raggiunto pesato (V–W solo nella prima riga)
  const head = ['Responsabilità Principali', 'Obiettivo', 'KPI', 'Formula KPI', 'Unità di misura', 'Fonte Dato', 'Frequenza misurazione', 'Target da raggiungere',
    'Peso', 'Note', 'Ostacoli principali', 'Pilastro', 'Hard Skills Principali', 'Soft Skills Principali',
    'Misura', 'Verso', 'Target (numero)', 'Consuntivo', 'Raggiungimento misura', 'Peso misura', 'Raggiungimento obiettivo', 'Peso misurato', 'Raggiunto pesato'].map(H);
  const obRows = [];
  const obMerges = [];
  for (const o of objectives) {
    const list = PO.measuresOf(o);
    const { written } = PO.measureWeights(list);
    const r0 = obRows.length + 2, r1 = r0 + list.length - 1;
    list.forEach((m, j) => {
      const r = r0 + j;
      const t = PO.targetOf(m);
      const hoshin = hoshinOf(m);
      const fixed = hoshin ?? (m.achievement === null || m.achievement === undefined ? null : Number(m.achievement));
      const ragg = fixed !== null
        ? { v: Math.min(100, fixed) / 100, s: 'pct' }
        : { f: `IF(OR(R${r}="",Q${r}="",P${r}=""),"",MAX(0,MIN(1,IF(LEFT(P${r},1)="↑",IF(Q${r}>0,R${r}/Q${r},IF(R${r}>=Q${r},1,0)),IF(LEFT(P${r},1)="↓",IF(R${r}<=Q${r},1,IF(R${r}>0,Q${r}/R${r},0)),IF(ABS(R${r})<=Q${r},1,Q${r}/ABS(R${r})))))))`, s: 'pct' };
      const first = j === 0;
      // peso della misura: vuoto = parti uguali (vale 1 nella formula dell'obiettivo)
      const pesoM = written ? { v: (Number(m.weight) || 0) / 100, s: 'pct' } : '';
      const S = `S${r0}:S${r1}`, T = `T${r0}:T${r1}`;
      const objAch = written
        ? `IFERROR(SUMPRODUCT(${S},${T})/SUMPRODUCT((${S}<>"")*${T}),"")`
        : `IF(COUNT(${S})=0,"",AVERAGE(${S}))`;
      obRows.push([first ? W(o.responsibility) : '', first ? W(o.objective) : '', W(m.kpi), W(m.formula), W(m.unit), W(m.source), W(m.frequency), W(m.target),
        first ? { v: (Number(o.weight) || 0) / 100, s: 'pct' } : '', first ? W(o.notes) : '', first ? W(o.obstacles) : '', W(o.pillar),
        first ? W((o.hard_skills || []).join('; ')) : '', first ? W((o.soft_skills || []).join('; ')) : '',
        `${j + 1} di ${list.length}`, W(t.direction ? PO.VERSI[t.direction] : ''), t.num ?? '', m.actual === null || m.actual === undefined ? '' : Number(m.actual), ragg, pesoM,
        first ? { f: objAch, s: 'pct' } : '',
        first ? { f: `IF(U${r}="",0,I${r})`, s: 'pct' } : '', first ? { f: `IF(U${r}="",0,U${r}*I${r})`, s: 'pct' } : '']);
    });
    if (list.length > 1) for (const c of ['A', 'B', 'I', 'J', 'K', 'M', 'N', 'U', 'V', 'W']) obMerges.push(`${c}${r0}:${c}${r1}`);
  }

  // ── foglio 3: riepilogo per pilastro, con formule sul foglio Obiettivi ──
  const S = PO.pillarSummary(objectives);
  const sumHead = ['Pilastro', 'Peso totale', 'N. KPI', 'KPI', 'Target', 'Consuntivo', 'Raggiungimento ponderato', 'Contributo al totale'].map(H);
  const sumRows = S.rows.map((p, i) => {
    const r = i + 2;
    const crit = `Obiettivi!$L:$L,$A${r}`;
    const ms = p.objectives.flatMap(o => PO.measuresOf(o));
    return [B(p.pillar), { f: `SUMIF(${crit},Obiettivi!$I:$I)`, s: 'pct' }, { f: `COUNTIF(${crit})` },
      W(ms.map(m => m.kpi).join('\n')), W(ms.map(m => m.target).join('\n')),
      W(ms.map(m => (m.actual === null || m.actual === undefined ? '—' : String(Number(m.actual)).replace('.', ','))).join('\n')),
      { f: `IF(SUMIF(${crit},Obiettivi!$V:$V)=0,"",SUMIF(${crit},Obiettivi!$W:$W)/SUMIF(${crit},Obiettivi!$V:$V))`, s: 'pct' },
      { f: `IF(G${r}="","",G${r}*B${r})`, s: 'pct' }];
  });
  const n = sumRows.length + 1;
  sumRows.push([B('Totale'), { f: `SUM(B2:B${n})`, s: 'boldpct' }, { f: `SUM(C2:C${n})`, s: 'bold' }, '', '', '',
    { f: 'IF(SUM(Obiettivi!$V:$V)=0,"",SUM(Obiettivi!$W:$W)/SUM(Obiettivi!$V:$V))', s: 'boldpct' }, { f: `SUM(H2:H${n})`, s: 'boldpct' }]);

  const buffer = writeStyledXlsx({
    'Performance Management': { rows: pm, cols: [34, 90, 22, 16], merges: ['A1:D1'] },
    Obiettivi: { rows: [head, ...obRows], merges: obMerges, cols: [30, 34, 30, 34, 12, 22, 14, 16, 8, 30, 30, 18, 30, 30, 9, 18, 10, 11, 14, 10, 14, 10, 10] },
    'Obiettivi - Summary': { rows: [sumHead, ...sumRows], cols: [26, 12, 8, 44, 20, 16, 16, 14] },
  });
  const safe = String(user.name || 'scheda').replace(/[^\p{L}\p{N} .-]/gu, '').trim();
  return { buffer, filename: `Performance Management ${safe} ${year}.xlsx` };
}

module.exports = { exportScheda };
