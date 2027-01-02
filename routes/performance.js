// Alma Strategy: performance management.
// - Scheda: ognuno vede la sua (ruolo dal mansionario, valutazione, obiettivi); il responsabile vede e valuta i suoi;
//   l'amministratore vede tutti.
// - Mansionario: la persona propone ruolo e 5 responsabilità, l'amministratore conferma o modifica; la versione
//   confermata è quella che compare nella scheda.
// - Obiettivi: KPI di livello 1 con peso; con la fonte «Hoshin Kanri» il raggiungimento viene dai progetti del KPI di livello 0.
const { HttpError, v } = require('../lib/http');
const { seedStrategy } = require('../lib/strategy-seed');
const PO = require('../lib/pm-objectives');
const { proposeFileAlignment } = require('../lib/pm-file');
const { exportScheda } = require('../lib/pm-export');
const PS = require('../lib/pm-skills');

const YEAR = 2026;
// soft skills di partenza: dal 08/12 (ALM2-143) stanno nel catalogo pm_skills (migrazione 192); qui solo se il catalogo è vuoto
const SOFT_SKILLS = [
  'Gestione dello stress', 'Autonomia, integrità e rispetto delle regole', 'Orientamento al cambiamento e all’innovazione',
  'Leadership (chi coordina) / team working', 'Pianificazione e organizzazione', 'Comunicazione e capacità relazionale',
  'Determinazione e orientamento al risultato', 'Positività e proattività',
];

// ── dati di partenza, dal file «Performance Management Nuovo.xlsx» ────────────────────────────────────
const CIO = {
  title: 'CIO', area: 'IT', reports_to: 'CDA', coordinates: 3,
  interfaces: ['CDA', 'Responsabili di funzione', 'Responsabili di area', 'Fornitori strategici (Sistema azienda, Amazon, Microsoft, Anthropic)', 'Team IT'],
  description: 'Come IT Manager di Almacis sono responsabile della direzione strategica dell’informatica aziendale, con il compito di allineare la tecnologia agli obiettivi di business e trasformarla in una leva di crescita ed efficienza: definisco la roadmap tecnologica, guido le scelte architetturali e di investimento. Sono anche responsabile, nel confronto con i responsabili di area e funzione, dell’efficientamento delle procedure e della loro successiva digitalizzazione, con lo scopo di rendere il dato utilizzabile ed interpretabile. Sono responsabile della crescita e dello sviluppo di una struttura capace e sostenibile nel tempo, attraverso la definizione chiara di ruoli e responsabilità, lo sviluppo delle competenze e la continuità organizzativa.',
  responsibilities: [
    'Analisi di mercato e garante dell’avanguardia tecnologica dell’azienda',
    'Garantire la continuità operativa aziendale (manutenzione ordinaria e straordinaria, hardware e software, sicurezza informatica)',
    'Crescita del team IT',
    'Analisi ed efficientamento dei flussi informativi per la loro traduzione digitale',
    'Implementazione di un piano strategico IT e management del piano operativo annuale',
  ],
  hard_skills: ['Conoscenza dell’hardware infrastrutturale IT', 'Conoscenza delle infrastrutture e delle logiche software', 'Capacità di analisi di mercato IT',
    'Comprensione, efficientamento e traduzione digitale delle procedure aziendali', 'Capacità di usare i tool AI'],
};
const CIO_PROPOSAL_RESP = ['Analisi di mercato e garante dell’avanguardia tecnologica dell’azienda', 'Sicurezza informatica dell’azienda', 'Crescita del team IT',
  'Stilare una strategia aziendale IT', 'Management del piano operativo per l’implementazione del piano strategico'];
// [responsabilità, pilastro, obiettivo, KPI, formula, unità, fonte, frequenza, target, peso, note, ostacoli]
const CIO_OBJECTIVES = [
  ['Innovazione tecnologica', 'Innovazione', 'Portare in azienda almeno tre innovazioni all’anno con un ritorno dimostrato', 'Progetti di innovazione avviati con business case approvato', 'N. progetti con business case approvato dalla Direzione nell’anno', 'n. progetti', 'Hoshin Kanri', 'Trimestrale', '≥ 3 / anno', 10, 'Conta solo ciò che supera la fase di pilota', 'Resistenza al cambiamento; budget limitato per sperimentazioni; difficoltà a quantificare i benefici a priori'],
  ['Innovazione tecnologica', 'Innovazione', 'Far usare in modo diffuso e quotidiano gli strumenti di IA acquistati', 'Tasso di adozione strumenti IA (ad oggi BOSS)', 'Rapportini compilati in giornata; compiti del mese assegnati su BOSS', '%', 'Dashboard di export BOSS', 'Mensile', 'TBD', 10, 'Capire i KPI per l’effettivo utilizzo', 'Resistenza al cambiamento'],
  ['Continuità operativa e sicurezza', 'Continuità e sicurezza', 'Ridurre al minimo i fermi non pianificati dei sistemi critici', 'Disponibilità dei sistemi critici', '(Ore previste − ore di fermo non pianificato) / ore previste × 100', '%', 'Sistema di monitoraggio / registro incidenti', 'Mensile', '≥ 99,5%', 10, 'Definire l’elenco dei sistemi critici (es. BOSS, posta, file server)', 'Infrastruttura eterogenea tra le società del gruppo; dipendenza da fornitori esterni'],
  ['Continuità operativa e sicurezza', 'Continuità e sicurezza', 'Risolvere rapidamente i problemi che bloccano il lavoro degli utenti', 'Tempo medio di risoluzione ticket ad alta priorità (MTTR)', 'Somma dei tempi di risoluzione / n. ticket ad alta priorità', 'ore lavorative', 'Sistema di ticketing', 'Mensile', '≤ 8 ore', 5, 'Richiede un sistema di ticketing strutturato', ''],
  ['Continuità operativa e sicurezza', 'Continuità e sicurezza', 'Ridurre il rischio di attacchi informatici legati al fattore umano', 'Resilienza al phishing', 'Utenti che cliccano nelle simulazioni / utenti coinvolti × 100', '%', 'Piattaforma di simulazione phishing', 'Trimestrale', '≤ 5%', 10, 'Da affiancare a test di ripristino backup almeno semestrali', 'Fattore umano nella sicurezza'],
  ['Crescita e sviluppo del team IT', 'Persone', 'Aggiornare costantemente le competenze tecniche del team IT', 'Terminare formazione Microsoft, Claude e AWS', 'Corsi finiti / corsi totali', 'corsi', 'Registro formazione HR', 'Semestrale', '3 / 3', 8, 'Includere certificazioni e formazione IA', 'Convivenza con l’operatività'],
  ['Crescita e sviluppo del team IT', 'Persone', 'Eliminare la dipendenza da singole persone sulle attività critiche', 'Copertura delle competenze critiche', 'Competenze critiche coperte da almeno 2 persone / totali × 100', '%', 'Skill matrix del team IT', 'Semestrale', '≥ 80%', 7, 'Riduce il rischio di persona chiave', 'Mercato del lavoro IT competitivo'],
  ['Processi e flussi informativi digitali', 'Efficienza operativa', 'Digitalizzare i processi pianificati secondo la roadmap annuale', 'Avanzamento della roadmap di digitalizzazione', 'Processi reingegnerizzati e rilasciati / pianificati nell’anno × 100', '%', 'Roadmap processi', 'Trimestrale', '≥ 90%', 10, '', ''],
  ['Processi e flussi informativi digitali', 'Efficienza operativa', 'Restituire tempo al business eliminando attività manuali e ripetitive', 'Ore uomo risparmiate', 'Somma delle ore risparmiate stimate per processo', 'ore', 'Roadmap processi', 'Trimestrale', '≥ 1.500 ore / anno', 10, '', ''],
  ['Pianificazione strategica e budget IT', 'Strategia e governance', 'Realizzare le iniziative del piano operativo nei tempi previsti', 'Avanzamento del piano operativo annuale', 'Iniziative chiuse / pianificate × 100', '%', 'Piano operativo', 'Trimestrale', '≥ 85%', 10, '', ''],
  ['Pianificazione strategica e budget IT', 'Strategia e governance', 'Mantenere la spesa IT sotto controllo rispetto al budget approvato', 'Scostamento dal budget IT', '(Speso − budget) / budget × 100', '%', 'Controllo di gestione', 'Trimestrale', 'Entro ± 5%', 5, '', ''],
  ['Pianificazione strategica e budget IT', 'Strategia e governance', 'Offrire agli utenti interni un servizio IT percepito come utile ed efficace', 'Soddisfazione degli utenti interni', 'Media del sondaggio da 1 a 5', 'punteggio', 'Sondaggio', 'Semestrale', '≥ 4', 5, '', ''],
];
const CIO_SELF_HARD = [2, 3, 4, 5, 3];
const CIO_SOFT = [[3, 4], [5, 5], [5, 5], [4, 3], [4, 2], [4, 5], [4, 5], [5, 5]]; // [autovalutazione, responsabile]

async function seed(db) {
  await seedStrategy(db, YEAR); // prima l'Hoshin Kanri: i ruoli nascono dalle sue BU e funzioni, gli obiettivi dai suoi KPI
  await db.tx(async q => {
    const { rows: [any] } = await q.query('SELECT 1 FROM pm_roles LIMIT 1');
    if (any) return;
    const { rows: [cio] } = await q.query(
      `INSERT INTO pm_roles (title, area, reports_to, interfaces, coordinates, description, responsibilities, hard_skills, status, proposal, confirmed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'review',$9, now()) RETURNING id`,
      [CIO.title, CIO.area, CIO.reports_to, JSON.stringify(CIO.interfaces), CIO.coordinates, CIO.description, JSON.stringify(CIO.responsibilities), JSON.stringify(CIO.hard_skills),
        JSON.stringify({ ...CIO, responsibilities: CIO_PROPOSAL_RESP })]);
    // le sue hard skills entrano nel catalogo delle competenze (ALM2-143)
    for (const [i, s] of CIO.hard_skills.entries()) await q.query("INSERT INTO pm_skills (kind, name, position) VALUES ('hard', $1, $2) ON CONFLICT DO NOTHING", [s, i]);
    // un ruolo da compilare per ogni BU e funzione dell'Hoshin Kanri
    const { rows: funcs } = await q.query('SELECT name FROM hk_functions WHERE year = $1 ORDER BY position', [YEAR]).catch(() => ({ rows: [] }));
    for (const f of funcs) {
      if (f.name === 'ICT') continue;
      await q.query('INSERT INTO pm_roles (title, area) VALUES ($1, $2)', [`Responsabile ${f.name}`, f.name]);
    }
    const { rows: [dante] } = await q.query("SELECT id FROM users WHERE lower(email) = 'dante.marramiero@almacis.it'");
    if (!dante) return;
    await q.query('INSERT INTO pm_profiles (user_id, role_id, team) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING', [dante.id, cio.id, 'ICT']);
    const self = {}, mgr = {};
    CIO.hard_skills.forEach((s, i) => { self[s] = CIO_SELF_HARD[i]; });
    SOFT_SKILLS.forEach((s, i) => { self[s] = CIO_SOFT[i][0]; mgr[s] = CIO_SOFT[i][1]; });
    await q.query('INSERT INTO pm_reviews (user_id, year, status, self_scores, manager_scores) VALUES ($1,$2,\'manager\',$3,$4) ON CONFLICT DO NOTHING',
      [dante.id, YEAR, JSON.stringify(self), JSON.stringify(mgr)]);
    const { rows: [nKpi] } = await q.query("SELECT id FROM hk_kpis WHERE year = $1 AND letter = 'N'", [YEAR]).catch(() => ({ rows: [] }));
    for (const [i, o] of CIO_OBJECTIVES.entries()) {
      await q.query(
        `INSERT INTO pm_objectives (user_id, year, position, responsibility, pillar, objective, kpi, formula, unit, source, frequency, target, weight, notes, obstacles, hk_kpi_id, approved)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,true)`,
        [dante.id, YEAR, i, ...o, o[6] === 'Hoshin Kanri' ? nKpi?.id || null : null]);
    }
  });
}

const textArr = (val, field, { max = 20, len = 600 } = {}) => {
  if (!Array.isArray(val) || val.length > max) throw new HttpError(400, `Il campo «${field}» non è valido`);
  return val.map(s => v.text(String(s ?? ''), field, { max: len }) ?? '').filter(Boolean);
};
const scores = (val, field) => {
  if (!val || typeof val !== 'object' || Array.isArray(val)) throw new HttpError(400, `Il campo «${field}» non è valido`);
  const out = {};
  for (const [k, n] of Object.entries(val)) {
    if (k.length > 300) throw new HttpError(400, `Il campo «${field}» non è valido`);
    if (n === null) continue;
    const x = v.int(n, field, { min: 1, max: 5 });
    out[k] = x;
  }
  return out;
};
// ALM2-141 · ruoli che si scelgono nella scheda: quelli del mansionario (Alma HR) e i confermati, mai le schede vuote
const roleLabel = r => (r.hr_family ? (r.hr_level ? `${r.hr_name || r.title} · ${r.hr_level}` : (r.hr_name || r.title)) : r.title);
const PICKABLE = "merged_into IS NULL AND (hr_family IS NOT NULL OR (status = 'confirmed' AND title <> ''))";
// campi che la scheda non fa più scrivere (ALM2-141): vengono dall'organigramma o dal mansionario
const ORG_FIELDS = new Set(['title', 'area', 'reports_to']);

const ROLE_FIELDS = {
  title: (x, f) => v.text(x ?? '', f, { max: 120 }) ?? '', area: (x, f) => v.text(x ?? '', f, { max: 120 }) ?? '', reports_to: (x, f) => v.text(x ?? '', f, { max: 120 }) ?? '',
  interfaces: (x, f) => textArr(x, f, { max: 20, len: 200 }), coordinates: (x, f) => v.int(x, f, { min: 0, max: 999 }),
  description: (x, f) => v.text(x ?? '', f, { max: 4000 }) ?? '', responsibilities: (x, f) => textArr(x, f, { max: 5, len: 1000 }), hard_skills: (x, f) => textArr(x, f, { max: 12, len: 200 }),
};
const cleanRole = body => { const out = {}; for (const [k, fn] of Object.entries(ROLE_FIELDS)) if (body[k] !== undefined) out[k] = fn(body[k], k); return out; };
// ALM2-143: il pilastro non si scrive a mano (pillar_id tra i pilastri dell'Hoshin Kanri, il testo segue il nome)
const OBJ_FIELDS = ['responsibility', 'objective', 'kpi', 'formula', 'unit', 'source', 'frequency', 'target', 'notes', 'obstacles', 'last_value'];
// ALM2-142 · misure 2 e 3 di un obiettivo (la misura 1 sono i campi dell'obiettivo): le aggiunge a ogni obiettivo in o.measures
const MEASURE_TEXT = ['kpi', 'formula', 'unit', 'source', 'frequency', 'target'];
async function withMeasures(q, objectives) {
  const ids = objectives.map(o => o.id);
  if (!ids.length) return objectives;
  const { rows } = await q.query('SELECT * FROM pm_objective_measures WHERE objective_id = ANY($1) ORDER BY objective_id, position, id', [ids]);
  for (const o of objectives) o.measures = rows.filter(m => m.objective_id === o.id);
  return objectives;
}

function registerPerformance(app, { db, isAdmin, notifier, gov }) {
  const admin = req => Boolean(isAdmin(req));
  // Alma HR (tavola R): le schede del mansionario HR le cura il team HR; chi ha il ruolo «Team HR»
  const isHr = req => Boolean(gov && req?.user?.email && gov.roleOf(req.user.email).key === 'hr');
  const hrUserIds = async () => {
    if (!gov) return [];
    const { rows } = await db.query('SELECT id, email FROM users WHERE email IS NOT NULL AND suspended_at IS NULL');
    return rows.filter(u => gov.roleOf(u.email).key === 'hr').map(u => u.id);
  };
  // il team HR (team «HR» nel profilo) vede le schede di tutti, senza modificarle
  async function isHR(userId) {
    const { rows: [r] } = await db.query("SELECT lower(trim(team)) = 'hr' AS hr FROM pm_profiles WHERE user_id = $1", [userId]);
    return Boolean(r?.hr);
  }
  // le persone sotto a un responsabile, a ogni livello (collaboratori dei collaboratori compresi)
  const below = n => `WITH RECURSIVE below(id) AS (SELECT user_id FROM pm_profiles WHERE manager_id = $${n}
                   UNION SELECT pp.user_id FROM pm_profiles pp JOIN below b ON pp.manager_id = b.id) SELECT id FROM below`;
  async function rights(req, userId) {
    const self = req.user.id === userId;
    const { rows: [p] } = await db.query('SELECT manager_id FROM pm_profiles WHERE user_id = $1', [userId]);
    const manager = p?.manager_id === req.user.id; // il responsabile diretto: valuta e approva
    const under = !self && !manager && (await db.query(below(1), [req.user.id])).rows.some(r => r.id === userId);
    const hr = !self && await isHR(req.user.id);
    return { self, manager, below: under, hr, admin: admin(req), see: self || manager || under || hr || admin(req) };
  }
  const json = val => (val === undefined ? undefined : JSON.stringify(val));
  // ALM2-143 · catalogo unico delle competenze: lo curano amministratori e team HR
  const canManageSkills = req => admin(req) || isHr(req);
  const softNames = async () => { const n = await PS.names(db, 'soft'); return n.length ? n : SOFT_SKILLS; };
  // ALM2-120 · anno scelto: anno in corso se non detto; gli anni passati si modificano solo da amministratore
  const CURRENT = () => Math.max(YEAR, new Date().getFullYear());
  const yearOf = x => (x === undefined || x === null || x === '' ? CURRENT() : v.int(x, 'anno', { min: 2020, max: CURRENT() + 1 }));
  const checkOpen = (year, r) => { if (year < CURRENT() && !r.admin) throw new HttpError(403, `Il ${year} è chiuso: lo modifica solo un amministratore`); };
  async function yearsFor(userId) {
    const { rows } = await db.query(userId ? 'SELECT DISTINCT year FROM pm_objectives WHERE user_id = $1' : 'SELECT DISTINCT year FROM pm_objectives', userId ? [userId] : []);
    return [...new Set([...rows.map(x => x.year), CURRENT(), CURRENT() + 1])].sort((a, b) => b - a);
  }

  async function ensureOwnRole(userId) {
    await db.tx(async q => {
      const { rows: [p] } = await q.query('SELECT role_id FROM pm_profiles WHERE user_id = $1 FOR UPDATE', [userId]);
      if (p?.role_id) return;
      const { rows: [role] } = await q.query("INSERT INTO pm_roles (status) VALUES ('missing') RETURNING id");
      await q.query(`INSERT INTO pm_profiles (user_id, role_id) VALUES ($1, $2)
                     ON CONFLICT (user_id) DO UPDATE SET role_id = $2 WHERE pm_profiles.role_id IS NULL`, [userId, role.id]);
    });
  }

  // la scheda di una persona (la propria se non si dice chi)
  app.get('/api/pm/person', async (req, res) => {
    await seed(db);
    const userId = req.query.user ? v.int(req.query.user, 'persona', { min: 1 }) : req.user.id;
    const r = await rights(req, userId);
    if (!r.see) throw new HttpError(403, 'Puoi vedere solo la tua scheda e quella delle persone sotto di te');
    // chi apre la propria scheda senza un ruolo riceve una scheda vuota tutta sua, da compilare e mandare in approvazione
    // ALM2-141: ruolo e responsabile che l'organigramma conosce valgono subito, senza aspettare la sincronizzazione della notte
    const hrOrg = require('./hr-org');
    const derived = await hrOrg.derivedFor(db, userId);
    if (derived.role_id || derived.manager_id) {
      await db.query(`INSERT INTO pm_profiles (user_id, role_id, manager_id) VALUES ($1, $2, $3)
                      ON CONFLICT (user_id) DO UPDATE SET role_id = COALESCE($2, pm_profiles.role_id), manager_id = COALESCE($3, pm_profiles.manager_id)
                      WHERE pm_profiles.role_id IS DISTINCT FROM COALESCE($2, pm_profiles.role_id) OR pm_profiles.manager_id IS DISTINCT FROM COALESCE($3, pm_profiles.manager_id)`,
      [userId, derived.role_id || null, derived.manager_id || null]);
    }
    if (r.self) await ensureOwnRole(userId);
    const year = yearOf(req.query.year);
    const soft = await softNames();
    await proposeFileAlignment(db, { softSkills: soft, year: YEAR }).catch(() => {});
    const [{ rows: [user] }, { rows: [profile] }, { rows: objectives }, { rows: [review] }, { rows: kpis }, { rows: pillars }, hardCatalog] = await Promise.all([
      db.query('SELECT id, name, email FROM users WHERE id = $1', [userId]),
      db.query(`SELECT pp.*, m.name AS manager_name FROM pm_profiles pp LEFT JOIN users m ON m.id = pp.manager_id WHERE pp.user_id = $1`, [userId]),
      db.query('SELECT * FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id', [userId, year]),
      db.query('SELECT * FROM pm_reviews WHERE user_id = $1 AND year = $2', [userId, year]),
      db.query('SELECT id, letter, name, pillar_id FROM hk_kpis WHERE year = $1 ORDER BY position', [year]),
      db.query('SELECT id, name, description, color FROM hk_pillars WHERE year = $1 ORDER BY position, id', [year]),
      PS.names(db, 'hard'),
    ]);
    if (!user) throw new HttpError(404, 'Persona non trovata');
    await withMeasures(db, objectives);
    const role = profile?.role_id ? (await db.query('SELECT * FROM pm_roles WHERE id = $1', [profile.role_id])).rows[0] : null;
    if (role) role.label = roleLabel(role);
    // ALM2-141: area e responsabile dall'organigramma; il ruolo si sceglie dal mansionario (o viene dall'incarico)
    const org = await hrOrg.orgFactsFor(db, userId);
    const roleLocked = Boolean(derived.role_id);
    let roleOptions = [];
    if (r.self && !roleLocked) {
      const { rows } = await db.query(`SELECT r.id, r.title, r.hr_name, r.hr_level, r.hr_family,
          EXISTS (SELECT 1 FROM hr_incarico_roles x JOIN org_incarichi i ON i.id = x.incarico_id WHERE x.role_id = r.id AND i.attivo AND i.area_id = $1) AS my_area
        FROM pm_roles r WHERE ${PICKABLE}`, [org.area_id]);
      roleOptions = rows.map(x => ({ id: x.id, label: roleLabel(x), my_area: x.my_area })).sort((a, b) => (b.my_area - a.my_area) || a.label.localeCompare(b.label, 'it'));
    }
    // ultima richiesta di modifica della scheda (in attesa, o l'ultima decisa)
    const { rows: [request] } = await db.query(
      `SELECT cr.*, a.name AS approver_name, d.name AS decided_by_name FROM pm_change_requests cr
         LEFT JOIN users a ON a.id = cr.approver_id LEFT JOIN users d ON d.id = cr.decided_by
        WHERE cr.user_id = $1 AND cr.status <> 'withdrawn' ORDER BY cr.created_at DESC LIMIT 1`, [userId]);
    res.json({ year, current: CURRENT(), years: await yearsFor(userId), closed: year < CURRENT(), user, profile: profile || null, role, objectives, review: review || { status: 'self', self_scores: {}, manager_scores: {} },
      soft_skills: soft, hard_catalog: hardCatalog, can_manage_skills: canManageSkills(req), pillars, hk_kpis: kpis, rights: r, request: request || null, org, role_locked: roleLocked, role_options: roleOptions });
  });

  // ── modifiche della scheda, approvate dal responsabile ─────────────────────────────────────────
  // Campi del ruolo che la persona può cambiare: «resp» è una delle 5 responsabilità (index 0..4).
  const CHANGE_FIELDS = {
    role_id: { label: 'Ruolo', clean: (x, f) => v.int(x, f, { min: 1 }) }, // ALM2-141: un ruolo del mansionario, non un testo
    coordinates: { label: 'Persone che coordino', clean: (x, f) => v.int(x, f, { min: 0, max: 999 }) },
    interfaces: { label: 'Con chi mi interfaccio', clean: (x, f) => textArr(x, f, { max: 20, len: 200 }) },
    description: { label: 'Io sono responsabile di…', clean: (x, f) => v.text(String(x ?? ''), f, { max: 4000 }) ?? '' },
    resp: { label: 'Responsabilità', clean: (x, f) => v.text(String(x ?? ''), f, { max: 1000 }) ?? '' },
    hard_skills: { label: 'Hard skills del ruolo', clean: (x, f) => textArr(x, f, { max: 12, len: 200 }) },
  };
  // una modifica accettata a un obiettivo: un campo (obj) o un obiettivo nuovo (obj_new); solo obiettivi della persona
  const OBJ_CHANGE_KEYS = new Set(['objective', 'kpi', 'formula', 'unit', 'source', 'frequency', 'target', 'notes', 'obstacles', 'pillar', 'responsibility',
    'weight', 'direction', 'target_num', 'hard_skills', 'soft_skills']);
  const dbVal = (k, val) => (Array.isArray(val) ? JSON.stringify(val) : val);
  async function applyObjectiveChange(q, userId, c) {
    if (c.field === 'obj') {
      if (!OBJ_CHANGE_KEYS.has(c.key)) return;
      await q.query(`UPDATE pm_objectives SET ${c.key} = $3 WHERE id = $1 AND user_id = $2`, [c.obj_id, userId, dbVal(c.key, c.value ?? c.after)]);
    } else {
      const o = Object.fromEntries(Object.entries(c.data || {}).filter(([k]) => OBJ_CHANGE_KEYS.has(k)));
      const { rows: [m] } = await q.query('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM pm_objectives WHERE user_id = $1 AND year = $2', [userId, c.year || YEAR]);
      const keys = Object.keys(o);
      await q.query(`INSERT INTO pm_objectives (user_id, year, position${keys.map(k => `, ${k}`).join('')}) VALUES ($1, $2, $3${keys.map((_, i) => `, $${i + 4}`).join('')})`,
        [userId, c.year || YEAR, m.n, ...keys.map(k => dbVal(k, o[k]))]);
    }
  }
  const currentValue = (role, c) => (c.field === 'resp' ? (role.responsibilities || [])[c.index] || '' : c.field === 'role_id' ? role.id : role[c.field] ?? '');
  const notify = (userIds, actorId, body, link) => notifier?.notify({ userIds, actorId, kind: 'strategy', body, link }).catch(() => {});

  // la persona invia le sue modifiche (sostituiscono una richiesta ancora in attesa)
  app.post('/api/pm/requests', async (req, res) => {
    const { rows: [p] } = await db.query('SELECT pp.role_id, pp.manager_id FROM pm_profiles pp WHERE pp.user_id = $1', [req.user.id]);
    if (!p?.role_id) throw new HttpError(400, 'Non hai ancora un ruolo: lo assegna l’amministratore');
    const { rows: [role] } = await db.query('SELECT * FROM pm_roles WHERE id = $1', [p.role_id]);
    const list = Array.isArray(req.body?.changes) ? req.body.changes : [];
    if (!list.length || list.length > 30) throw new HttpError(400, 'Nessuna modifica da inviare');
    if (list.some(ch => ORG_FIELDS.has(ch?.field))) throw new HttpError(400, 'Ruolo, area e «a chi rispondo» vengono dall’organigramma: non si scrivono nella scheda');
    if (list.some(ch => ch?.field === 'role_id') && list.length > 1) throw new HttpError(400, 'Invia il cambio di ruolo da solo: le responsabilità del ruolo nuovo si vedono dopo l’approvazione');
    const changes = [];
    for (const ch of list) {
      const def = CHANGE_FIELDS[ch?.field];
      if (!def) throw new HttpError(400, 'Campo non modificabile');
      const c = { field: ch.field, label: def.label };
      if (ch.field === 'resp') { c.index = v.int(ch.index, 'responsabilità', { min: 0, max: 4 }); c.label = `Responsabilità ${c.index + 1}`; }
      c.after = def.clean(ch.after, def.label);
      c.before = currentValue(role, c);
      c.decision = null;
      c.reason = '';
      if (c.field === 'role_id' && c.after !== c.before) {
        if ((await require('./hr-org').derivedFor(db, req.user.id)).role_id) throw new HttpError(400, 'Il ruolo viene dal tuo incarico in BOSS: si cambia in HR');
        const { rows: [to] } = await db.query(`SELECT * FROM pm_roles WHERE id = $1 AND ${PICKABLE}`, [c.after]);
        if (!to) throw new HttpError(400, 'Scegli un ruolo del mansionario');
        c.before_label = role.title ? roleLabel(role) : '';
        c.after_label = roleLabel(to);
      }
      // ALM2-143: le hard skills proposte vengono dal catalogo (quelle già nel ruolo restano)
      if (c.field === 'hard_skills') c.after = await PS.resolve(db, 'hard', c.after, { keep: role.hard_skills || [], addMissing: canManageSkills(req), userId: req.user.id, label: 'hard skills' });
      if (JSON.stringify(c.after) !== JSON.stringify(c.before)) changes.push(c);
    }
    if (!changes.length) throw new HttpError(400, 'Le modifiche sono uguali alla versione in vigore');
    await db.query("UPDATE pm_change_requests SET status = 'withdrawn' WHERE user_id = $1 AND status = 'pending'", [req.user.id]);
    const { rows: [r] } = await db.query(
      'INSERT INTO pm_change_requests (user_id, role_id, changes, approver_id) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.user.id, role.id, JSON.stringify(changes), role.hr_family ? null : (p.manager_id || null)]);
    // ruolo del mansionario di Alma HR: decide il team HR (nasce la versione dopo, con la presa visione)
    if (role.hr_family) await notify(await hrUserIds(), req.user.id, `propone ${changes.length === 1 ? '1 modifica' : `${changes.length} modifiche`} alla scheda del ruolo «${role.title}».`, `/strategy/scheda/${req.user.id}`);
    else if (p.manager_id) await notify([p.manager_id], req.user.id, `ti chiede di approvare ${changes.length === 1 ? '1 modifica' : `${changes.length} modifiche`} alla sua scheda.`, `/strategy/scheda/${req.user.id}`);
    res.status(201).json(r);
  });

  app.post('/api/pm/requests/:id/withdraw', async (req, res) => {
    const id = v.int(req.params.id, 'richiesta', { min: 1 });
    const { rowCount } = await db.query("UPDATE pm_change_requests SET status = 'withdrawn' WHERE id = $1 AND user_id = $2 AND status = 'pending'", [id, req.user.id]);
    if (!rowCount) throw new HttpError(404, 'Richiesta non trovata o già decisa');
    res.json({ ok: true });
  });

  // richieste da approvare: quelle dei propri collaboratori; gli amministratori anche quelle senza responsabile
  app.get('/api/pm/requests', async (req, res) => {
    const { rows } = await db.query(
      `SELECT cr.id, cr.user_id, cr.created_at, cr.changes, u.name FROM pm_change_requests cr JOIN users u ON u.id = cr.user_id
        WHERE cr.status = 'pending' AND (cr.approver_id = $1 OR ($2 AND cr.approver_id IS NULL)
              OR ($3 AND cr.approver_id IS NULL AND EXISTS (SELECT 1 FROM pm_roles r WHERE r.id = cr.role_id AND r.hr_family IS NOT NULL)))
        ORDER BY cr.created_at`, [req.user.id, admin(req), isHr(req)]);
    res.json(rows);
  });

  // il responsabile (o l'amministratore) decide modifica per modifica; le accettate entrano nel ruolo del mansionario
  app.post('/api/pm/requests/:id/decide', async (req, res) => {
    const id = v.int(req.params.id, 'richiesta', { min: 1 });
    const { rows: [cr] } = await db.query("SELECT * FROM pm_change_requests WHERE id = $1 AND status = 'pending'", [id]);
    if (!cr) throw new HttpError(404, 'Richiesta non trovata o già decisa');
    const { rows: [crRole] } = await db.query('SELECT hr_family FROM pm_roles WHERE id = $1', [cr.role_id]);
    if (!(cr.approver_id === req.user.id || admin(req) || (crRole?.hr_family && isHr(req)))) throw new HttpError(403, 'Le modifiche le approva il responsabile della persona');
    const decisions = Array.isArray(req.body?.decisions) ? req.body.decisions : [];
    if (decisions.length !== cr.changes.length) throw new HttpError(400, 'Decidi ogni modifica: accetta o rifiuta');
    const changes = cr.changes.map((c, i) => {
      const d = decisions[i] || {};
      if (!['ok', 'no'].includes(d.decision)) throw new HttpError(400, 'Decidi ogni modifica: accetta o rifiuta');
      return { ...c, decision: d.decision, reason: d.decision === 'no' ? (v.text(String(d.reason ?? ''), 'motivo', { max: 500 }) ?? '') : '' };
    });
    // modifiche agli obiettivi (la proposta di Alma che allinea la scheda al file HR): vanno sugli obiettivi, non sul ruolo
    const isObj = c => c.field === 'obj' || c.field === 'obj_new';
    // ALM2-141: le righe scritte a mano su ruolo, area e «a chi rispondo» non si applicano più; il cambio di ruolo sposta la persona
    const roleChanges = changes.filter(c => !isObj(c) && !ORG_FIELDS.has(c.field) && c.field !== 'role_id');
    const roleMove = changes.find(c => c.field === 'role_id' && c.decision === 'ok');
    await db.tx(async q => {
      for (const c of changes.filter(x => x.decision === 'ok' && isObj(x))) await applyObjectiveChange(q, cr.user_id, c);
      if (roleMove) {
        const { rows: [to] } = await q.query(`SELECT id FROM pm_roles WHERE id = $1 AND ${PICKABLE}`, [roleMove.after]);
        if (!to) throw new HttpError(400, 'Il ruolo scelto non è più nel mansionario: rifiutalo');
        await q.query('UPDATE pm_profiles SET role_id = $2 WHERE user_id = $1', [cr.user_id, to.id]);
      }
      const { rows: [role] } = roleChanges.length ? await q.query('SELECT * FROM pm_roles WHERE id = $1 FOR UPDATE', [cr.role_id]) : { rows: [] };
      if (role) {
        const next = { responsibilities: [...(role.responsibilities || [])] };
        for (const c of roleChanges.filter(x => x.decision === 'ok')) {
          if (c.field === 'resp') { while (next.responsibilities.length <= c.index) next.responsibilities.push(''); next.responsibilities[c.index] = c.after; }
          else next[c.field] = c.after;
        }
        next.responsibilities = next.responsibilities.filter(Boolean).slice(0, 5);
        await PS.renameResponsibilities(q, role.id, role.responsibilities, next.responsibilities); // ALM2-143: gli obiettivi seguono il testo nuovo
        const keys = Object.keys(next);
        await q.query(`UPDATE pm_roles SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, status = 'confirmed', confirmed_by = $${keys.length + 2}, confirmed_at = now()${role.hr_family && roleChanges.some(x => x.decision === 'ok') ? ', version = version + 1, version_at = now()' : ''} WHERE id = $1`,
          [role.id, ...keys.map(k => (Array.isArray(next[k]) ? JSON.stringify(next[k]) : next[k])), req.user.id]);
      }
      await q.query("UPDATE pm_change_requests SET status = 'decided', changes = $2, decided_by = $3, decided_at = now() WHERE id = $1", [id, JSON.stringify(changes), req.user.id]);
    });
    const ok = changes.filter(c => c.decision === 'ok').length;
    await notify([cr.user_id], req.user.id, `ha deciso le modifiche alla tua scheda: ${ok} accettate, ${changes.length - ok} rifiutate.`, '/strategy/scheda');
    res.json({ ok: true });
  });

  // ── revisione trimestrale degli obiettivi ────────────────────────────────────────────────────
  app.get('/api/pm/flags', async (req, res) => {
    const { rows: [r] } = await db.query('SELECT EXISTS (SELECT 1 FROM pm_profiles WHERE manager_id = $1) AS manager', [req.user.id]);
    res.json({ manager: r.manager, hr: await isHR(req.user.id), admin: admin(req) });
  });

  // le persone che si vedono nella dashboard: tutte per l'amministratore e per HR, chi è sotto per il responsabile
  app.get('/api/pm/team', async (req, res) => {
    await seed(db);
    const year = yearOf(req.query.year);
    const isAdm = admin(req);
    const all = isAdm || await isHR(req.user.id);
    const { rows: people } = await db.query(
      `SELECT u.id, u.name, pp.team, pp.manager_id, r.title AS role, rv.status AS review_status, rv.manager_scores,
              COALESCE((SELECT json_agg(json_build_object('id', o.id, 'objective', o.objective, 'target', o.target, 'weight', o.weight, 'achievement', o.achievement, 'approved', o.approved,
                                                          'source', o.source, 'hk_kpi_id', o.hk_kpi_id, 'last_value', o.last_value,
                                                          'pillar', o.pillar, 'direction', o.direction, 'target_num', o.target_num, 'actual', o.actual,
                                                          'kpi', o.kpi, 'measure_weight', o.measure_weight,
                                                          'measures', COALESCE((SELECT json_agg(m ORDER BY m.position) FROM pm_objective_measures m WHERE m.objective_id = o.id), '[]')) ORDER BY o.position, o.id)
                          FROM pm_objectives o WHERE o.user_id = u.id AND o.year = $1), '[]') AS objectives,
              COALESCE((SELECT json_agg(json_build_object('quarter', q.quarter, 'status', q.status, 'values', q."values", 'note', q.note, 'actions', q.actions, 'closed_at', q.closed_at))
                          FROM pm_quarter_reviews q WHERE q.user_id = u.id AND q.year = $1), '[]') AS quarters,
              -- ALM2-170 «La mia squadra»: check di luglio (HR) e modifiche alla scheda in attesa
              (SELECT m.status FROM hr_midyear m WHERE m.user_id = u.id AND m.year = $1) AS midyear_status,
              (SELECT cr.changes FROM pm_change_requests cr WHERE cr.user_id = u.id AND cr.status = 'pending' ORDER BY cr.created_at DESC LIMIT 1) AS pending_changes
         FROM users u LEFT JOIN pm_profiles pp ON pp.user_id = u.id LEFT JOIN pm_roles r ON r.id = pp.role_id
         LEFT JOIN pm_reviews rv ON rv.user_id = u.id AND rv.year = $1
        WHERE ($2 AND (pp.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM pm_objectives o WHERE o.user_id = u.id AND o.year = $1)))
           OR u.id IN (${below(3)})
        ORDER BY pp.team NULLS LAST, u.name`, [year, all, req.user.id]);
    // la revisione la fa il responsabile diretto (o un amministratore); gli altri la vedono soltanto
    for (const p of people) p.can_review = isAdm || p.manager_id === req.user.id;
    res.json({ year, current: CURRENT(), years: await yearsFor(null), people, soft_skills: await softNames(), admin: isAdm });
  });

  async function quarterRights(req, userId) {
    const r = await rights(req, userId);
    if (!(r.manager || r.admin)) throw new HttpError(403, 'La revisione trimestrale la fa il responsabile');
    return r;
  }
  const quarterOf = x => v.int(x, 'trimestre', { min: 1, max: 4 });
  app.put('/api/pm/quarters/:userId/:q', async (req, res) => {
    const userId = v.int(req.params.userId, 'persona', { min: 1 });
    const quarter = quarterOf(req.params.q);
    const year = yearOf(req.query.year ?? req.body?.year);
    checkOpen(year, await quarterRights(req, userId));
    const { rows: [cur] } = await db.query('SELECT status FROM pm_quarter_reviews WHERE user_id = $1 AND year = $2 AND quarter = $3', [userId, year, quarter]);
    if (cur?.status === 'closed') throw new HttpError(400, 'La revisione è chiusa: un amministratore può riaprirla');
    const b = req.body || {};
    const values = {};
    for (const [oid, val] of Object.entries(b.values || {})) {
      v.int(oid, 'obiettivo', { min: 1 });
      values[oid] = { value: v.text(String(val?.value ?? ''), 'valore', { max: 100 }) ?? '',
        achievement: val?.achievement === null || val?.achievement === '' || val?.achievement === undefined ? null : v.int(val.achievement, 'raggiungimento', { min: 0, max: 200 }) };
    }
    const note = v.text(String(b.note ?? ''), 'commento', { max: 4000 }) ?? '';
    const actions = v.text(String(b.actions ?? ''), 'azioni', { max: 4000 }) ?? '';
    await db.query(`INSERT INTO pm_quarter_reviews (user_id, year, quarter, "values", note, actions, updated_at) VALUES ($1,$2,$3,$4,$5,$6, now())
                    ON CONFLICT (user_id, year, quarter) DO UPDATE SET "values" = $4, note = $5, actions = $6, updated_at = now()`,
      [userId, year, quarter, JSON.stringify(values), note, actions]);
    res.json({ ok: true });
  });
  app.post('/api/pm/quarters/:userId/:q/close', async (req, res) => {
    const userId = v.int(req.params.userId, 'persona', { min: 1 });
    const quarter = quarterOf(req.params.q);
    const year = yearOf(req.query.year ?? req.body?.year);
    checkOpen(year, await quarterRights(req, userId));
    await db.query(`INSERT INTO pm_quarter_reviews (user_id, year, quarter, status, closed_by, closed_at) VALUES ($1,$2,$3,'closed',$4, now())
                    ON CONFLICT (user_id, year, quarter) DO UPDATE SET status = 'closed', closed_by = $4, closed_at = now()`, [userId, year, quarter, req.user.id]);
    await notify([userId], req.user.id, `ha chiuso la revisione del Q${quarter} dei tuoi obiettivi.`, '/strategy/obiettivi');
    res.json({ ok: true });
  });
  app.post('/api/pm/quarters/:userId/:q/reopen', async (req, res) => {
    if (!admin(req)) throw new HttpError(403, 'La riapre un amministratore');
    await db.query("UPDATE pm_quarter_reviews SET status = 'draft', closed_by = NULL, closed_at = NULL WHERE user_id = $1 AND year = $2 AND quarter = $3",
      [v.int(req.params.userId, 'persona', { min: 1 }), yearOf(req.query.year ?? req.body?.year), quarterOf(req.params.q)]);
    res.json({ ok: true });
  });

  // ── valutazione ─────────────────────────────────────────────────────────────────────────────
  app.patch('/api/pm/reviews/:userId', async (req, res) => {
    const userId = v.int(req.params.userId, 'persona', { min: 1 });
    const r = await rights(req, userId);
    if (!r.see) throw new HttpError(403, 'Non puoi modificare questa valutazione');
    const year = yearOf(req.query.year ?? req.body?.year);
    checkOpen(year, r);
    const { rows: [cur] } = await db.query('SELECT * FROM pm_reviews WHERE user_id = $1 AND year = $2', [userId, year]);
    const status = cur?.status || 'self';
    const b = req.body || {};
    const next = { self_scores: cur?.self_scores || {}, manager_scores: cur?.manager_scores || {}, status };
    if (b.self_scores !== undefined) {
      if (!r.self || status !== 'self') throw new HttpError(403, status === 'self' ? 'L’autovalutazione la fa la persona' : 'L’autovalutazione è già stata inviata');
      next.self_scores = scores(b.self_scores, 'autovalutazione');
    }
    if (b.manager_scores !== undefined) {
      if (!(r.manager || r.admin) || status === 'closed') throw new HttpError(403, 'La valutazione la fa il responsabile, prima della chiusura');
      next.manager_scores = scores(b.manager_scores, 'valutazione');
    }
    if (b.status !== undefined) {
      const to = v.text(b.status, 'stato');
      const ok = (to === 'manager' && r.self && status === 'self') || (to === 'closed' && (r.manager || r.admin) && status === 'manager')
        || (to === 'self' && r.admin) || (to === 'manager' && r.admin && status === 'closed');
      if (!ok) throw new HttpError(403, 'Passaggio di stato non permesso');
      next.status = to;
    }
    await db.query(
      `INSERT INTO pm_reviews (user_id, year, status, self_scores, manager_scores, updated_at) VALUES ($1,$2,$3,$4,$5, now())
       ON CONFLICT (user_id, year) DO UPDATE SET status = $3, self_scores = $4, manager_scores = $5, updated_at = now()`,
      [userId, year, next.status, JSON.stringify(next.self_scores), JSON.stringify(next.manager_scores)]);
    res.json(next);
  });

  // ── obiettivi ───────────────────────────────────────────────────────────────────────────────
  const canEditObjectives = r => r.self || r.manager || r.admin;
  // ALM2-143: responsabilità tra le 5 del ruolo della persona, pilastro tra quelli dell'Hoshin Kanri dell'anno,
  // competenze dal catalogo. Un valore già salvato (scritto prima) resta valido finché non lo si cambia.
  async function cleanObjective(b, r, { userId, year, cur = null }) {
    const out = {};
    if (b.pillar_id !== undefined) {
      if (b.pillar_id === null || b.pillar_id === '') { out.pillar_id = null; out.pillar = ''; }
      else {
        const pid = v.int(b.pillar_id, 'pilastro', { min: 1 });
        const { rows: [p] } = await db.query('SELECT id, name FROM hk_pillars WHERE id = $1 AND year = $2', [pid, year]);
        if (!p) throw new HttpError(400, `Il pilastro non è tra quelli dell’Hoshin Kanri ${year}`);
        out.pillar_id = p.id; out.pillar = p.name;
      }
    }
    if (b.responsibility !== undefined && String(b.responsibility ?? '').trim() && String(b.responsibility).trim() !== (cur?.responsibility || '').trim()) {
      const { rows: [role] } = await db.query('SELECT r.responsibilities FROM pm_profiles pp JOIN pm_roles r ON r.id = pp.role_id WHERE pp.user_id = $1', [userId]);
      if (!(role?.responsibilities || []).includes(String(b.responsibility).trim())) throw new HttpError(400, 'Scegli una delle responsabilità del ruolo');
    }
    for (const k of OBJ_FIELDS) if (b[k] !== undefined) out[k] = v.text(b[k] ?? '', k, { max: 1000 }) ?? '';
    if (b.weight !== undefined) out.weight = v.int(b.weight, 'peso', { min: 0, max: 100 });
    if (b.position !== undefined) out.position = v.int(b.position, 'ordine', { min: 0 });
    if (b.hk_kpi_id !== undefined) out.hk_kpi_id = b.hk_kpi_id === null || b.hk_kpi_id === '' ? null : v.int(b.hk_kpi_id, 'KPI di livello 0', { min: 1 });
    if (b.direction !== undefined) {
      if (!(b.direction === null || b.direction === '' || ['su', 'giu', 'entro'].includes(b.direction))) throw new HttpError(400, 'Verso non valido');
      out.direction = b.direction || null;
    }
    for (const k of ['target_num', 'actual']) {
      if (b[k] === undefined) continue;
      if (b[k] === null || b[k] === '') { out[k] = null; continue; }
      const n = typeof b[k] === 'number' ? b[k] : PO.itNumber(b[k]);
      if (n === null || !Number.isFinite(n) || Math.abs(n) > 1e12) throw new HttpError(400, k === 'actual' ? 'Il consuntivo deve essere un numero' : 'Il target deve essere un numero');
      out[k] = n;
    }
    for (const k of ['hard_skills', 'soft_skills']) {
      if (b[k] === undefined) continue;
      const list = textArr(b[k], k === 'hard_skills' ? 'competenze del ruolo' : 'soft skills', { max: 3, len: 200 });
      out[k] = JSON.stringify(await PS.resolve(db, k === 'hard_skills' ? 'hard' : 'soft', list, { keep: cur?.[k] || [], label: k === 'hard_skills' ? 'hard skills' : 'soft skills' }));
    }
    if (b.achievement !== undefined) out.achievement = b.achievement === null || b.achievement === '' ? null : v.int(b.achievement, 'raggiungimento', { min: 0, max: 100 });
    if (b.measure_weight !== undefined) out.measure_weight = b.measure_weight === null || b.measure_weight === '' ? null : v.int(b.measure_weight, 'peso della misura', { min: 0, max: 100 });
    if (b.approved !== undefined) {
      if (!(r.manager || r.admin)) throw new HttpError(403, 'Gli obiettivi li approva il responsabile');
      out.approved = Boolean(b.approved);
    }
    return out;
  }
  app.post('/api/pm/objectives', async (req, res) => {
    const userId = req.body?.user_id ? v.int(req.body.user_id, 'persona', { min: 1 }) : req.user.id;
    const r = await rights(req, userId);
    if (!canEditObjectives(r)) throw new HttpError(403, 'Non puoi aggiungere obiettivi a questa persona');
    const year = yearOf(req.body?.year);
    checkOpen(year, r);
    const { position, ...row } = { objective: 'Nuovo obiettivo', ...await cleanObjective(req.body || {}, r, { userId, year }) };
    const { rows: [m] } = await db.query('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM pm_objectives WHERE user_id = $1 AND year = $2', [userId, year]);
    const keys = Object.keys(row);
    const { rows: [created] } = await db.query(
      `INSERT INTO pm_objectives (user_id, year, position, ${keys.join(', ')}) VALUES ($1, $2, $3, ${keys.map((_, i) => `$${i + 4}`).join(', ')}) RETURNING *`,
      [userId, year, position ?? m.n, ...keys.map(k => row[k])]);
    res.status(201).json(created);
  });
  app.patch('/api/pm/objectives/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    const { rows: [o] } = await db.query('SELECT user_id, year, responsibility, hard_skills, soft_skills FROM pm_objectives WHERE id = $1', [id]);
    if (!o) throw new HttpError(404, 'Obiettivo non trovato');
    const r = await rights(req, o.user_id);
    if (!canEditObjectives(r)) throw new HttpError(403, 'Non puoi modificare questo obiettivo');
    checkOpen(o.year, r);
    const row = await cleanObjective(req.body || {}, r, { userId: o.user_id, year: o.year, cur: o });
    const keys = Object.keys(row);
    if (!keys.length) throw new HttpError(400, 'Niente da salvare');
    if (row.approved) {
      await checkWeights(o.user_id, o.year, id, row.weight);
      // ALM2-117: senza target scritto («TBD», «da definire»…) non si approva
      const { rows: [cur] } = await db.query('SELECT * FROM pm_objectives WHERE id = $1', [id]);
      const [full] = await withMeasures(db, [{ ...cur, ...row }]);
      const list = PO.measuresOf(full);
      if (PO.missingTargetText(list[0].target)) throw new HttpError(400, 'Manca il target: scrivilo prima di approvare l’obiettivo');
      const miss = list.findIndex(m => PO.missingTargetText(m.target));
      if (miss > 0) throw new HttpError(400, `Manca il target della misura ${miss + 1}: scrivilo prima di approvare l’obiettivo`);
      const { written, sum } = PO.measureWeights(list);
      if (list.length > 1 && written && sum !== 100) throw new HttpError(400, `I pesi delle misure fanno ${sum}: portali a 100 prima di approvare`);
    }
    const { rows: [updated] } = await db.query(`UPDATE pm_objectives SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [id, ...keys.map(k => row[k])]);
    res.json((await withMeasures(db, [updated]))[0]);
  });
  // il responsabile non approva finché i pesi superano 100 (sotto 100 sì: obiettivi ancora da aggiungere)
  async function checkWeights(userId, year, id, newWeight) {
    const { rows: [t] } = await db.query('SELECT COALESCE(SUM(CASE WHEN id = $3 AND $4::int IS NOT NULL THEN $4::int ELSE weight END), 0)::int AS tot FROM pm_objectives WHERE user_id = $1 AND year = $2',
      [userId, year, id, newWeight ?? null]);
    if (t.tot > 100) throw new HttpError(400, `I pesi fanno ${t.tot}%: portali a 100 prima di approvare`);
  }
  // «Ripartisci»: pesi riportati a 100 in proporzione
  app.post('/api/pm/objectives/rebalance', async (req, res) => {
    const userId = req.body?.user_id ? v.int(req.body.user_id, 'persona', { min: 1 }) : req.user.id;
    const rr = await rights(req, userId);
    if (!canEditObjectives(rr)) throw new HttpError(403, 'Non puoi modificare gli obiettivi di questa persona');
    const year = yearOf(req.body?.year);
    checkOpen(year, rr);
    const objectives = await db.tx(async q => {
      const { rows } = await q.query('SELECT id, weight FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id FOR UPDATE', [userId, year]);
      const next = PO.rebalance(rows.map(o => o.weight));
      for (const [i, o] of rows.entries()) if (next[i] !== o.weight) await q.query('UPDATE pm_objectives SET weight = $2 WHERE id = $1', [o.id, next[i]]);
      return withMeasures(q, (await q.query('SELECT * FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id', [userId, year])).rows);
    });
    res.json(objectives);
  });
  // anno nuovo vuoto: si copiano obiettivi, KPI, pesi e competenze di un altro anno, senza consuntivi né approvazioni
  app.post('/api/pm/objectives/copy', async (req, res) => {
    const userId = req.body?.user_id ? v.int(req.body.user_id, 'persona', { min: 1 }) : req.user.id;
    const rr = await rights(req, userId);
    if (!canEditObjectives(rr)) throw new HttpError(403, 'Non puoi modificare gli obiettivi di questa persona');
    const to = yearOf(req.body?.to);
    const from = v.int(req.body?.from, 'anno da copiare', { min: 2020, max: CURRENT() + 1 });
    checkOpen(to, rr);
    if (from === to) throw new HttpError(400, 'Scegli un altro anno da copiare');
    const objectives = await db.tx(async q => {
      const { rows: [c] } = await q.query('SELECT count(*)::int AS n FROM pm_objectives WHERE user_id = $1 AND year = $2', [userId, to]);
      if (c.n) throw new HttpError(400, `Il ${to} ha già degli obiettivi`);
      const F = 'responsibility, pillar, objective, kpi, formula, unit, source, frequency, target, notes, obstacles, weight, position, direction, target_num, hard_skills, soft_skills, measure_weight';
      const hk = col => `(SELECT k2.id FROM hk_kpis k1 JOIN hk_kpis k2 ON k2.letter = k1.letter AND k2.year = $3 WHERE k1.id = ${col} LIMIT 1)`;
      const { rows: src } = await q.query('SELECT id FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id', [userId, from]);
      if (!src.length) throw new HttpError(400, `Il ${from} non ha obiettivi da copiare`);
      // il pilastro passa all'anno nuovo se l'Hoshin Kanri di quell'anno ha un pilastro con lo stesso nome (ALM2-143)
      // uno alla volta, per portare con l'obiettivo anche le sue misure 2 e 3 (senza consuntivi né raggiungimenti)
      for (const { id: oldId } of src) {
        const { rows: [made] } = await q.query(`INSERT INTO pm_objectives (user_id, year, ${F}, hk_kpi_id, pillar_id)
          SELECT o.user_id, $3, ${F.split(', ').map(k => `o.${k}`).join(', ')}, ${hk('o.hk_kpi_id')},
                 (SELECT p2.id FROM hk_pillars p1 JOIN hk_pillars p2 ON lower(btrim(p2.name)) = lower(btrim(p1.name)) AND p2.year = $3 WHERE p1.id = o.pillar_id ORDER BY p2.position LIMIT 1)
            FROM pm_objectives o WHERE o.id = $4 AND o.user_id = $1 AND o.year = $2 RETURNING id`, [userId, from, to, oldId]);
        await q.query(`INSERT INTO pm_objective_measures (objective_id, position, kpi, formula, unit, source, frequency, target, direction, target_num, weight, hk_kpi_id)
          SELECT $4, m.position, m.kpi, m.formula, m.unit, m.source, m.frequency, m.target, m.direction, m.target_num, m.weight, ${hk('m.hk_kpi_id')}
            FROM pm_objective_measures m JOIN pm_objectives o ON o.id = m.objective_id
           WHERE m.objective_id = $5 AND o.user_id = $1 AND o.year = $2 ORDER BY m.position`, [userId, from, to, made.id, oldId]);
      }
      return withMeasures(q, (await q.query('SELECT * FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id', [userId, to])).rows);
    });
    res.status(201).json(objectives);
  });
  // ── misure 2 e 3 dell'obiettivo (ALM2-142): chi modifica l'obiettivo modifica anche le sue misure ─────────
  function cleanMeasure(b) {
    const out = {};
    for (const k of MEASURE_TEXT) if (b[k] !== undefined) out[k] = v.text(b[k] ?? '', k, { max: 1000 }) ?? '';
    for (const [k, label] of [['achievement', 'raggiungimento'], ['weight', 'peso della misura']]) {
      if (b[k] !== undefined) out[k] = b[k] === null || b[k] === '' ? null : v.int(b[k], label, { min: 0, max: 100 });
    }
    if (b.hk_kpi_id !== undefined) out.hk_kpi_id = b.hk_kpi_id === null || b.hk_kpi_id === '' ? null : v.int(b.hk_kpi_id, 'KPI di livello 0', { min: 1 });
    if (b.direction !== undefined) {
      if (!(b.direction === null || b.direction === '' || ['su', 'giu', 'entro'].includes(b.direction))) throw new HttpError(400, 'Verso non valido');
      out.direction = b.direction || null;
    }
    for (const k of ['target_num', 'actual']) {
      if (b[k] === undefined) continue;
      if (b[k] === null || b[k] === '') { out[k] = null; continue; }
      const n = typeof b[k] === 'number' ? b[k] : PO.itNumber(b[k]);
      if (n === null || !Number.isFinite(n) || Math.abs(n) > 1e12) throw new HttpError(400, k === 'actual' ? 'Il consuntivo deve essere un numero' : 'Il target deve essere un numero');
      out[k] = n;
    }
    return out;
  }
  async function objectiveForEdit(req, objectiveId) {
    const { rows: [o] } = await db.query('SELECT * FROM pm_objectives WHERE id = $1', [objectiveId]);
    if (!o) throw new HttpError(404, 'Obiettivo non trovato');
    const r = await rights(req, o.user_id);
    if (!canEditObjectives(r)) throw new HttpError(403, 'Non puoi modificare questo obiettivo');
    checkOpen(o.year, r);
    return o;
  }
  const reloadObjective = async id => (await withMeasures(db, (await db.query('SELECT * FROM pm_objectives WHERE id = $1', [id])).rows))[0];
  app.post('/api/pm/objectives/:id/measures', async (req, res) => {
    const o = await objectiveForEdit(req, v.int(req.params.id, 'id', { min: 1 }));
    const row = cleanMeasure(req.body || {});
    await db.tx(async q => {
      await q.query('SELECT id FROM pm_objectives WHERE id = $1 FOR UPDATE', [o.id]);
      const { rows: [c] } = await q.query('SELECT count(*)::int AS n FROM pm_objective_measures WHERE objective_id = $1', [o.id]);
      if (c.n + 1 >= PO.MAX_MEASURES) throw new HttpError(400, `Al massimo ${PO.MAX_MEASURES} misure: per uno scopo diverso crea un altro obiettivo`);
      const keys = Object.keys(row);
      await q.query(`INSERT INTO pm_objective_measures (objective_id, position${keys.map(k => `, ${k}`).join('')}) VALUES ($1, $2${keys.map((_, i) => `, $${i + 3}`).join('')})`,
        [o.id, c.n + 2, ...keys.map(k => row[k])]);
      // una misura nuova cambia cosa si sta approvando
      await q.query('UPDATE pm_objectives SET approved = false WHERE id = $1', [o.id]);
    });
    res.status(201).json(await reloadObjective(o.id));
  });
  async function measureForEdit(req) {
    const id = v.int(req.params.id, 'id', { min: 1 });
    const { rows: [m] } = await db.query('SELECT id, objective_id FROM pm_objective_measures WHERE id = $1', [id]);
    if (!m) throw new HttpError(404, 'Misura non trovata');
    return { m, o: await objectiveForEdit(req, m.objective_id) };
  }
  app.patch('/api/pm/measures/:id', async (req, res) => {
    const { m, o } = await measureForEdit(req);
    const row = cleanMeasure(req.body || {});
    const keys = Object.keys(row);
    if (!keys.length) throw new HttpError(400, 'Niente da salvare');
    await db.query(`UPDATE pm_objective_measures SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [m.id, ...keys.map(k => row[k])]);
    res.json(await reloadObjective(o.id));
  });
  app.delete('/api/pm/measures/:id', async (req, res) => {
    const { m, o } = await measureForEdit(req);
    await db.tx(async q => {
      await q.query('DELETE FROM pm_objective_measures WHERE id = $1', [m.id]);
      // la misura 3 diventa la 2
      const { rows } = await q.query('SELECT id FROM pm_objective_measures WHERE objective_id = $1 ORDER BY position, id', [o.id]);
      for (const [i, x] of rows.entries()) await q.query('UPDATE pm_objective_measures SET position = $2 WHERE id = $1', [x.id, i + 2]);
      // con una misura sola il peso interno non serve più
      if (!rows.length) await q.query('UPDATE pm_objectives SET measure_weight = NULL WHERE id = $1', [o.id]);
    });
    res.json(await reloadObjective(o.id));
  });
  // la scheda nel formato del file HR «Performance Management» (3 fogli, riepilogo con formule)
  app.get('/api/pm/export.xlsx', async (req, res) => {
    const userId = req.query.user ? v.int(req.query.user, 'persona', { min: 1 }) : req.user.id;
    if (!(await rights(req, userId)).see) throw new HttpError(403, 'Puoi scaricare solo la tua scheda e quella delle persone sotto di te');
    const { buffer, filename } = await exportScheda(db, userId, yearOf(req.query.year), await softNames());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buffer);
  });
  app.delete('/api/pm/objectives/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    const { rows: [o] } = await db.query('SELECT user_id, year FROM pm_objectives WHERE id = $1', [id]);
    if (!o) return res.json({ ok: true });
    const rd = await rights(req, o.user_id);
    if (!canEditObjectives(rd)) throw new HttpError(403, 'Non puoi eliminare questo obiettivo');
    checkOpen(o.year, rd);
    await db.query('DELETE FROM pm_objectives WHERE id = $1', [id]);
    res.json({ ok: true });
  });

  // ── mansionario ─────────────────────────────────────────────────────────────────────────────
  // chi ha il ruolo propone una nuova versione (va in revisione)
  app.post('/api/pm/roles/:id/proposal', async (req, res) => {
    const id = v.int(req.params.id, 'ruolo', { min: 1 });
    const { rows: [mine] } = await db.query('SELECT 1 FROM pm_profiles WHERE user_id = $1 AND role_id = $2', [req.user.id, id]);
    if (!mine && !admin(req)) throw new HttpError(403, 'Puoi proporre modifiche solo al tuo ruolo');
    const proposal = cleanRole(req.body || {});
    if (proposal.hard_skills) {
      const { rows: [cur] } = await db.query('SELECT hard_skills FROM pm_roles WHERE id = $1', [id]);
      proposal.hard_skills = await PS.resolve(db, 'hard', proposal.hard_skills, { keep: cur?.hard_skills || [], addMissing: canManageSkills(req), userId: req.user.id, label: 'hard skills' });
    }
    await db.query("UPDATE pm_roles SET proposal = $2, proposed_by = $3, proposed_at = now(), status = 'review' WHERE id = $1", [id, JSON.stringify(proposal), req.user.id]);
    res.json({ ok: true });
  });

  app.use('/api/pm/admin', (req, _res, next) => next(admin(req) ? undefined : new HttpError(403, 'Riservato agli amministratori')));
  app.get('/api/pm/admin/roles', async (_req, res) => {
    await seed(db);
    const { rows } = await db.query(`SELECT r.*, COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name)) FILTER (WHERE u.id IS NOT NULL), '[]') AS holders
                                       FROM pm_roles r LEFT JOIN pm_profiles pp ON pp.role_id = r.id LEFT JOIN users u ON u.id = pp.user_id
                                      -- le schede vuote ancora da compilare non sono voci del mansionario
                                      WHERE NOT (r.status = 'missing' AND r.title = '' AND r.description = '' AND r.responsibilities = '[]'::jsonb)
                                        AND r.merged_into IS NULL -- i ruoli collegati al mansionario di HR (ALM2-52) non si mostrano più
                                      GROUP BY r.id ORDER BY (r.status = 'review') DESC, r.title`);
    res.json(rows);
  });
  app.post('/api/pm/admin/roles', async (req, res) => {
    const row = { title: 'Nuovo ruolo', ...cleanRole(req.body || {}) };
    if (row.hard_skills) row.hard_skills = await PS.resolve(db, 'hard', row.hard_skills, { addMissing: true, userId: req.user.id });
    const keys = Object.keys(row);
    const { rows: [r] } = await db.query(`INSERT INTO pm_roles (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      keys.map(k => (Array.isArray(row[k]) ? JSON.stringify(row[k]) : row[k])));
    res.status(201).json(r);
  });
  // conferma: la versione decisa dall'admin diventa quella in vigore e va nella scheda di chi ha il ruolo
  app.post('/api/pm/admin/roles/:id/confirm', async (req, res) => {
    const id = v.int(req.params.id, 'ruolo', { min: 1 });
    const row = cleanRole(req.body || {});
    if (row.hard_skills) row.hard_skills = await PS.resolve(db, 'hard', row.hard_skills, { addMissing: true, userId: req.user.id });
    const keys = Object.keys(row);
    const sets = keys.map((k, i) => `${k} = $${i + 3}`);
    await db.tx(async q => {
      const { rows: [before] } = await q.query('SELECT responsibilities FROM pm_roles WHERE id = $1 FOR UPDATE', [id]);
      await q.query(`UPDATE pm_roles SET ${[...sets, "status = 'confirmed'", 'proposal = NULL', 'confirmed_by = $2', 'confirmed_at = now()'].join(', ')} WHERE id = $1`,
        [id, req.user.id, ...keys.map(k => (Array.isArray(row[k]) ? JSON.stringify(row[k]) : row[k]))]);
      if (row.responsibilities && before) await PS.renameResponsibilities(q, id, before.responsibilities, row.responsibilities);
    });
    res.json({ ok: true });
  });
  app.delete('/api/pm/admin/roles/:id', async (req, res) => {
    await db.query('DELETE FROM pm_roles WHERE id = $1', [v.int(req.params.id, 'ruolo', { min: 1 })]);
    res.json({ ok: true });
  });
  // chi ha quale ruolo, chi è il responsabile, in che team
  app.put('/api/pm/admin/profiles/:userId', async (req, res) => {
    const userId = v.int(req.params.userId, 'persona', { min: 1 });
    const b = req.body || {};
    const roleId = b.role_id === null || b.role_id === '' ? null : v.int(b.role_id, 'ruolo', { min: 1 });
    const managerId = b.manager_id === null || b.manager_id === '' ? null : v.int(b.manager_id, 'responsabile', { min: 1 });
    if (managerId === userId) throw new HttpError(400, 'Una persona non può essere responsabile di se stessa');
    const team = v.text(b.team ?? '', 'team', { max: 120 }) ?? '';
    // Alma HR (tavola R): se ruolo e responsabile li sa Alma HR (incarico e riporto da BOSS), non si cambiano a mano
    const derived = await require('./hr-org').derivedFor(db, userId);
    if (derived.role_id && roleId !== derived.role_id) throw new HttpError(400, 'Il ruolo viene dall\'incarico in HR: si cambia in HR › Ruoli sugli incarichi');
    if (derived.manager_id && managerId !== derived.manager_id) throw new HttpError(400, 'Il responsabile viene dall\'organigramma di BOSS: si cambia su BOSS');
    await db.query(`INSERT INTO pm_profiles (user_id, role_id, manager_id, team) VALUES ($1,$2,$3,$4)
                    ON CONFLICT (user_id) DO UPDATE SET role_id = $2, manager_id = $3, team = $4`, [userId, roleId, managerId, team]);
    res.json({ ok: true });
  });

  // dashboard per team: chi ha un profilo o degli obiettivi, con il raggiungimento pesato
  app.get('/api/pm/admin/team', async (req, res) => {
    await seed(db);
    const year = yearOf(req.query.year);
    const { rows: people } = await db.query(
      `SELECT u.id, u.name, pp.team, pp.manager_id, r.title AS role, rv.status AS review_status, rv.self_scores, rv.manager_scores,
              COALESCE((SELECT json_agg(json_build_object('weight', o.weight, 'achievement', o.achievement, 'approved', o.approved, 'source', o.source, 'hk_kpi_id', o.hk_kpi_id,
                                                'target', o.target, 'direction', o.direction, 'target_num', o.target_num, 'actual', o.actual, 'measure_weight', o.measure_weight,
                                                'measures', COALESCE((SELECT json_agg(m ORDER BY m.position) FROM pm_objective_measures m WHERE m.objective_id = o.id), '[]')))
                          FROM pm_objectives o WHERE o.user_id = u.id AND o.year = $1), '[]') AS objectives
         FROM users u LEFT JOIN pm_profiles pp ON pp.user_id = u.id LEFT JOIN pm_roles r ON r.id = pp.role_id
         LEFT JOIN pm_reviews rv ON rv.user_id = u.id AND rv.year = $1
        WHERE pp.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM pm_objectives o WHERE o.user_id = u.id AND o.year = $1)
        ORDER BY pp.team NULLS LAST, u.name`, [year]);
    res.json({ year, people, soft_skills: await softNames() });
  });

  // ── catalogo delle competenze (ALM2-143) ─────────────────────────────────────────────────────
  // tutti leggono le voci attive (per scegliere); amministratori e HR vedono anche usi e archiviate, e le curano
  app.get('/api/pm/skills', async (req, res) => {
    const manage = canManageSkills(req);
    const list = await PS.catalog(db, { archived: manage });
    if (manage) { const u = await PS.usage(db); for (const s of list) Object.assign(s, u.get(s.id) || { roles: 0, objectives: 0 }); }
    res.json({ skills: list, can_manage: manage });
  });
  const skillGuard = req => { if (!canManageSkills(req)) throw new HttpError(403, 'Il catalogo delle competenze lo curano il team HR e gli amministratori'); };
  const skillName = x => { const n = v.text(String(x ?? ''), 'nome', { max: 200 })?.trim(); if (!n) throw new HttpError(400, 'Scrivi il nome della competenza'); return n; };
  const kindOf = x => { if (!['hard', 'soft'].includes(x)) throw new HttpError(400, 'Scegli hard o soft skill'); return x; };
  const sameName = async (kind, name, id = 0, q = db) => {
    const { rows: [d] } = await q.query('SELECT id, archived_at FROM pm_skills WHERE kind = $1 AND lower(btrim(name)) = lower(btrim($2)) AND id <> $3', [kind, name, id]);
    if (d) throw new HttpError(409, d.archived_at ? `«${name}» c’è già, tra le archiviate: riprendila da lì` : `«${name}» c’è già nel catalogo: usa «Unisci» se sono doppioni`);
  };
  app.post('/api/pm/skills', async (req, res) => {
    skillGuard(req);
    const kind = kindOf(req.body?.kind);
    const name = skillName(req.body?.name);
    await sameName(kind, name);
    const description = v.text(String(req.body?.description ?? ''), 'descrizione', { max: 500 }) ?? '';
    const { rows: [s] } = await db.query(
      `INSERT INTO pm_skills (kind, name, description, position, created_by) VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), -1) + 1 FROM pm_skills WHERE kind = $1), $4) RETURNING *`,
      [kind, name, description, req.user.id]);
    res.status(201).json(s);
  });
  app.patch('/api/pm/skills/:id', async (req, res) => {
    skillGuard(req);
    const id = v.int(req.params.id, 'competenza', { min: 1 });
    const b = req.body || {};
    const out = await db.tx(async q => {
      const { rows: [s] } = await q.query('SELECT * FROM pm_skills WHERE id = $1 FOR UPDATE', [id]);
      if (!s) throw new HttpError(404, 'Competenza non trovata');
      const next = {};
      if (b.name !== undefined) {
        const name = skillName(b.name);
        if (name !== s.name) { await sameName(s.kind, name, id, q); await PS.replaceWord(q, s.kind, s.name, name); next.name = name; }
      }
      if (b.description !== undefined) next.description = v.text(String(b.description ?? ''), 'descrizione', { max: 500 }) ?? '';
      if (b.archived !== undefined) next.archived_at = b.archived ? new Date() : null;
      const keys = Object.keys(next);
      if (!keys.length) return s;
      return (await q.query(`UPDATE pm_skills SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [id, ...keys.map(k => next[k])])).rows[0];
    });
    res.json(out);
  });
  // unisci: la voce sparisce e chi la usava ha quella che resta
  app.post('/api/pm/skills/:id/merge', async (req, res) => {
    skillGuard(req);
    const id = v.int(req.params.id, 'competenza', { min: 1 });
    const into = v.int(req.body?.into, 'competenza che resta', { min: 1 });
    if (id === into) throw new HttpError(400, 'Scegli un’altra competenza');
    await db.tx(async q => {
      const { rows } = await q.query('SELECT * FROM pm_skills WHERE id = ANY($1::int[]) FOR UPDATE', [[id, into]]);
      const from = rows.find(r => r.id === id), to = rows.find(r => r.id === into);
      if (!from || !to) throw new HttpError(404, 'Competenza non trovata');
      if (from.kind !== to.kind) throw new HttpError(400, 'Si uniscono solo due hard skill o due soft skill');
      await PS.replaceWord(q, from.kind, from.name, to.name);
      await q.query('DELETE FROM pm_skills WHERE id = $1', [id]);
    });
    res.json({ ok: true });
  });
  // elimina: solo se non la usa nessuno (altrimenti si archivia)
  app.delete('/api/pm/skills/:id', async (req, res) => {
    skillGuard(req);
    const id = v.int(req.params.id, 'competenza', { min: 1 });
    const u = (await PS.usage(db)).get(id);
    if (u && (u.roles || u.objectives)) throw new HttpError(400, 'È usata da ruoli o obiettivi: archiviala invece di eliminarla');
    await db.query('DELETE FROM pm_skills WHERE id = $1', [id]);
    res.json({ ok: true });
  });
}

module.exports = { registerPerformance, SOFT_SKILLS };
