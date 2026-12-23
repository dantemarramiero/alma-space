// Moduli accesi e spenti (ALM2-171, canvas YJjPH8QWSaqAYCn6trxVvB approvato da Dante il 13/12/2026).
// Impostazioni › Moduli: ogni modulo è «on» (acceso), «adm» (solo amministratori) o «off» (spento, anche per gli
// amministratori). L'interruttore decide se il modulo esiste; chi lo vede quando è acceso resta deciso dalla privacy
// e dai permessi di sempre. Alma Agorà non si spegne: ci sono Home e Impostazioni.
// Lo stato sta nella tabella settings (chiave «planet.moduli»), in memoria qui: un solo processo, riletto a ogni cambio.
const { getSetting, saveSetting } = require('./settings');

const SETTING = 'planet.moduli';
const STATES = ['on', 'adm', 'off'];
// api: prefissi delle API (e pagine pubbliche) del modulo; il più lungo vince, così /api/crm/impianti è di Impianti
const MODULI = [
  { key: 'planet', name: 'Alma Space', fixed: true, api: [] },
  { key: 'project', name: 'Progetti', api: ['/api/tickets', '/api/projects', '/api/areas', '/api/rda', '/api/mezzi', '/api/project-emails'] },
  { key: 'strategy', name: 'Strategia', api: ['/api/strategy', '/api/pm'] },
  { key: 'it', name: 'IT', api: ['/api/it', '/api/software'] },
  { key: 'energy', name: 'Energy', api: ['/api/energy'] },
  { key: 'crm', name: 'CRM', api: ['/api/crm'] },
  { key: 'impianti', name: 'Impianti', needs: 'crm', api: ['/api/crm/impianti'] },
  { key: 'procurement', name: 'Acquisti', needs: 'crm', api: ['/api/crm/procurement'] },
  { key: 'hqse', name: 'HQSE', api: ['/api/hqse'] },
  // ALM2-225: si accende da Impostazioni › Moduli quando Dante decide la data di partenza
  { key: 'occhi', name: 'Occhi aperti', api: ['/api/occhi-aperti'] },
  { key: 'hr', name: 'HR', api: ['/api/hr', '/lavora-con-noi', '/lavora-con-noi.js'] },
];
const BY_KEY = Object.fromEntries(MODULI.map(m => [m.key, m]));
// prefisso → modulo, dal più lungo al più corto
const PREFIXES = MODULI.flatMap(m => m.api.map(p => [p, m.key])).sort((a, b) => b[0].length - a[0].length);

// Prima del primo cambio: tutto acceso, tranne Alma HR che segue la vecchia HR_ATTIVO (nei test acceso).
// Occhi aperti parte «solo amministratori»: gli operai non lo vedono finché non lo si accende.
const startState = () => ({ hr: process.env.HR_ATTIVO === '1' || process.env.NODE_TEST_CONTEXT ? 'on' : 'off', occhi: process.env.NODE_TEST_CONTEXT ? 'on' : 'adm' });
let saved = startState();

// Lo stato scelto per il modulo, senza la dipendenza dal CRM
const ownOf = key => (BY_KEY[key]?.fixed ? 'on' : STATES.includes(saved[key]) ? saved[key] : 'on');
const stateOf = key => {
  const m = BY_KEY[key];
  if (!m) return 'on';
  if (m.fixed) return 'on';
  const own = ownOf(key);
  if (!m.needs) return own;
  // Impianti e Procurement stanno sopra il CRM: con il CRM spento sono spenti anche loro
  const base = stateOf(m.needs);
  return STATES.indexOf(base) > STATES.indexOf(own) ? base : own;
};
// Il modulo c'è per questa persona? (i permessi del modulo si controllano dopo, come sempre)
const visible = (key, admin) => { const s = stateOf(key); return s === 'on' || (s === 'adm' && Boolean(admin)); };
// Per i giri automatici (promemoria, avvisi, scadenze): solo i moduli accesi per tutti.
const isOn = key => stateOf(key) === 'on';
const moduleOfPath = p => (PREFIXES.find(([pre]) => p === pre || p.startsWith(pre + '/')) || [])[1] || null;

async function load(db) {
  const v = await getSetting(db, SETTING, null);
  saved = { ...startState(), ...(v && typeof v === 'object' ? v : {}) };
  return saved;
}

async function setState(db, key, state, userId) {
  const m = BY_KEY[key];
  if (!m) throw Object.assign(new Error('Modulo sconosciuto'), { status: 404 });
  if (m.fixed) throw Object.assign(new Error(`${m.name} resta sempre acceso`), { status: 400 });
  if (!STATES.includes(state)) throw Object.assign(new Error('Stato non valido'), { status: 400 });
  const next = { ...saved, [key]: state };
  await saveSetting(db, SETTING, next, userId);
  const before = ownOf(key);
  saved = next;
  return { before, after: state };
}

// Mappa per /api/me: { chiave: 'on' | 'adm' | 'off' } già con le dipendenze dal CRM
const states = () => Object.fromEntries(MODULI.map(m => [m.key, stateOf(m.key)]));

// Guardia: le API e le pagine di un modulo spento rispondono 404, come se non esistessero.
function guard(isAdmin) {
  return (req, res, next) => {
    const key = moduleOfPath(req.baseUrl + req.path);
    if (!key || visible(key, req.user && isAdmin(req))) return next();
    res.status(404).json({ error: `${BY_KEY[key].name} è spento`, code: 'module_off', module: key });
  };
}

module.exports = { MODULI, STATES, SETTING, load, setState, ownOf, stateOf, states, visible, isOn, moduleOfPath, guard, _reset: () => { saved = startState(); } };
