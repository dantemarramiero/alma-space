// Alma Strategy (ALM2-115, tavola AT): la scheda del CIO caricata dal file «Performance Management Nuovo.xlsx» è rimasta
// alla prima versione. Alma prepara UNA proposta di modifica, che chi approva la scheda accetta o rifiuta voce per voce:
// KPI e target della revisione del file, competenze per obiettivo, pesi, obiettivo nuovo sulla cultura digitale e la
// parte della descrizione del ruolo che mancava. Si propone solo ciò che è ancora diverso; una volta sola.
const { VERSI } = require('./pm-objectives');

const FILE_ORIGIN = 'file-pm-2026';
const CIO_EMAIL = 'dante.marramiero@almacis.it';
const KEY_LABEL = { kpi: 'KPI', formula: 'Formula', unit: 'Unità di misura', target: 'Target', notes: 'Note', weight: 'Peso', direction: 'Verso',
  target_num: 'Target numerico', hard_skills: 'Competenze del ruolo allenate', soft_skills: 'Soft skills allenate' };
const DESCRIPTION_MORE = 'Sono responsabile di costruire e promuovere una cultura digitale aziendale. Presidio infine la sicurezza informatica aziendale nel suo complesso: governance, gestione del rischio, protezione di dati e sistemi, conformità normativa e continuità operativa, promuovendo al contempo una cultura diffusa della sicurezza che coinvolga l’intera organizzazione.';

// KPI e target dopo la revisione del file (riconosciuti dal testo dell'obiettivo)
const REVISIONE = [
  { match: /strumenti di ia|adozione.*ia/i, set: { kpi: 'Tasso di adozione strumenti IA (ad oggi BOSS)', formula: 'Utenti attivi / utenti abilitati × 100', unit: '%', target: '≥ 80%', direction: 'su', target_num: 80,
    notes: 'Conta l’uso effettivo e quotidiano; può portare anche a eliminare i software doppi' } },
  { match: /phishing|fattore umano/i, set: { kpi: 'Tasso di click nelle simulazioni di phishing (più basso è meglio)', target: '≤ 5%', direction: 'giu', target_num: 5 } },
  { match: /competenze tecniche del team|formazione microsoft/i, set: { kpi: 'Percorsi Microsoft, Claude e AWS completati con attestato', formula: 'Percorsi completati con attestato / percorsi previsti × 100',
    unit: '%', target: '100%', direction: 'su', target_num: 100 } },
  { match: /spesa it|budget/i, set: { formula: '|Spesa effettiva − budget| / budget × 100 (valore assoluto)', target: '≤ 5%', direction: 'entro', target_num: 5 } },
  { match: /innovazioni all/i, set: { notes: 'Conta solo l’innovazione che supera il pilota e va in uso' } },
  { match: /fermi non pianificati|disponibilità dei sistemi/i, set: { weight: 8 }, only: o => o.weight === 10 },
  { match: /roadmap/i, set: { weight: 8 }, only: o => o.weight === 10 },
  { match: /piano operativo/i, set: { weight: 8 }, only: o => o.weight === 10 },
];

// competenze per pilastro (colonne M e N del foglio Obiettivi), da cercare tra quelle del ruolo
const HARD = { hardware: /hardware/i, software: /software/i, mercato: /mercato/i, procedure: /procedur/i, ai: /\b(ai|ia)\b|intelligenza artificiale/i };
const BY_PILLAR = [
  { match: /innovaz/i, hard: ['mercato', 'ai'], soft: ['Orientamento al cambiamento e all’innovazione', 'Comunicazione e capacità relazionale'] },
  { match: /continuit|sicurezza/i, hard: ['hardware', 'software'], soft: ['Gestione dello stress', 'Autonomia, integrità e rispetto delle regole'] },
  { match: /persone/i, hard: ['ai'], soft: ['Leadership (chi coordina) / team working', 'Comunicazione e capacità relazionale'] },
  { match: /efficienza/i, hard: ['procedure', 'software'], soft: ['Comunicazione e capacità relazionale', 'Determinazione e orientamento al risultato'] },
  { match: /strategia|governance/i, hard: ['mercato'], soft: ['Pianificazione e organizzazione', 'Determinazione e orientamento al risultato'] },
];

const CULTURA = {
  responsibility: 'Crescita e sviluppo del team IT', pillar: 'Persone', objective: 'Diffondere in azienda una cultura digitale condivisa',
  kpi: 'Persone che completano il percorso «Competenze digitali Almacis»', formula: 'Persone con il percorso completato / persone in organico × 100',
  unit: '%', source: 'Formazione di Alma HR (attestati del percorso)', frequency: 'Semestrale', target: '≥ 70%', direction: 'su', target_num: 70, weight: 6,
  notes: 'Il percorso: Microsoft 365 e Teams, uso sicuro dell’IA (BOSS, Claude), dati e privacy. Pochi moduli brevi, uguali per tutti.',
  obstacles: 'Tempo sottratto ai cantieri; persone poco abituate agli strumenti digitali',
};

const short = s => (String(s || '').length > 48 ? `${String(s).slice(0, 46)}…` : String(s || ''));
const show = (k, val) => (k === 'direction' ? VERSI[val] || '—' : Array.isArray(val) ? val : val === null || val === undefined ? '' : String(val));
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

function buildChanges({ role, objectives, softSkills, year }) {
  const changes = [];
  const add = (o, key, value) => {
    const before = key === 'target_num' && o[key] !== null && o[key] !== undefined ? Number(o[key]) : o[key];
    if (same(before, value)) return;
    changes.push({ field: 'obj', obj_id: o.id, key, value, label: `«${short(o.objective)}» · ${KEY_LABEL[key] || key}`,
      before: show(key, before), after: show(key, value), decision: null, reason: '' });
  };
  for (const rule of REVISIONE) {
    const o = objectives.find(x => rule.match.test(`${x.objective} ${x.kpi}`));
    if (!o || (rule.only && !rule.only(o))) continue;
    for (const [k, val] of Object.entries(rule.set)) add(o, k, val);
  }
  const roleHard = (role?.hard_skills || []).map(String);
  const soft = new Set(softSkills);
  const skillsFor = pillar => {
    const p = BY_PILLAR.find(x => x.match.test(pillar || ''));
    if (!p) return null;
    return { hard: p.hard.map(k => roleHard.find(h => HARD[k].test(h))).filter(Boolean), soft: p.soft.filter(s => soft.has(s)) };
  };
  for (const o of objectives) {
    const sk = skillsFor(o.pillar);
    if (!sk) continue;
    if (!(o.hard_skills || []).length && sk.hard.length) add(o, 'hard_skills', [...new Set(sk.hard)]);
    if (!(o.soft_skills || []).length && sk.soft.length) add(o, 'soft_skills', sk.soft);
  }
  if (!objectives.some(o => /cultura digitale/i.test(`${o.objective} ${o.kpi}`))) {
    const sk = skillsFor('Persone');
    const data = { ...CULTURA, hard_skills: sk.hard, soft_skills: sk.soft };
    changes.push({ field: 'obj_new', year, data, label: 'Nuovo obiettivo · Persone', before: '',
      after: `${data.objective} · KPI: ${data.kpi} · target ${data.target} · peso ${data.weight}`, decision: null, reason: '' });
  }
  if (role && !/cultura digitale aziendale/i.test(role.description || '')) {
    const after = [String(role.description || '').trim(), DESCRIPTION_MORE].filter(Boolean).join(' ');
    changes.push({ field: 'description', label: 'Io sono responsabile di…', before: role.description || '', after, decision: null, reason: '' });
  }
  return changes;
}

async function proposeFileAlignment(db, { softSkills, year, email = CIO_EMAIL }) {
  const { rows: [u] } = await db.query('SELECT id FROM users WHERE lower(email) = $1', [email]);
  if (!u) return null;
  const { rows: [done] } = await db.query("SELECT 1 FROM pm_change_requests WHERE user_id = $1 AND (origin = $2 OR status = 'pending') LIMIT 1", [u.id, FILE_ORIGIN]);
  if (done) return null;
  const { rows: objectives } = await db.query('SELECT * FROM pm_objectives WHERE user_id = $1 AND year = $2 ORDER BY position, id', [u.id, year]);
  if (!objectives.length) return null;
  const { rows: [p] } = await db.query('SELECT role_id, manager_id FROM pm_profiles WHERE user_id = $1', [u.id]);
  const role = p?.role_id ? (await db.query('SELECT * FROM pm_roles WHERE id = $1', [p.role_id])).rows[0] : null;
  const changes = buildChanges({ role, objectives, softSkills, year });
  if (!changes.length) return null;
  const { rows: [r] } = await db.query(
    `INSERT INTO pm_change_requests (user_id, role_id, changes, approver_id, origin)
     SELECT $1, $2, $3, $4, $5 WHERE NOT EXISTS (SELECT 1 FROM pm_change_requests WHERE user_id = $1 AND (origin = $5 OR status = 'pending')) RETURNING *`,
    [u.id, role?.id || null, JSON.stringify(changes), role?.hr_family ? null : (p?.manager_id || null), FILE_ORIGIN]);
  return r || null;
}

module.exports = { proposeFileAlignment, buildChanges, FILE_ORIGIN };
