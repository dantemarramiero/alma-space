// ALM2-160 Bacheca operai: chi vede la versione «operai» dell'Agorà sul telefono.
// Regola: la qualifica o il reparto dell'organigramma (da BOSS/Entra) contiene un mestiere di cantiere;
// gli amministratori possono correggere a mano persona per persona (setting «agora.operai»: { si: [...], no: [...] }).
const settings = require('./settings');

const KEY = 'agora.operai';
const MESTIERI = /\b(operai[oa]?|muratore|manovale|ferraiolo|carpentiere|palista|gruista|escavatorista|saldatore|autista|elettricista|idraulico|impiantista|montatore|manutentore|capo ?squadra|caposquadra|capo ?cantiere|magazziniere)\b/;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ALM2-206: dal 18/12 BOSS manda il codice qualifica (org_people.qualifica): O* operai (Oq, Os, Og, Oa, Oc) ·
// It, Ia impiegati · Q quadri · D dirigenti · Tf tirocinio (come in org-incarichi.js). Se c'è, decide il codice;
// per chi non ce l'ha restano i mestieri nella qualifica o nel reparto.
const CODICE = /^[A-Z][a-z]?$/;
const byRule = person => {
  if (!person) return false;
  const q = String(person.qualifica || '').trim();
  if (CODICE.test(q)) return q[0] === 'O';
  return MESTIERI.test(norm(person.job_title)) || MESTIERI.test(norm(person.department));
};

async function overrides(db) {
  const o = await settings.getSetting(db, KEY, null);
  return { si: (o?.si || []).map(norm), no: (o?.no || []).map(norm) };
}

// Una persona dell'organigramma è operaio? Le correzioni a mano (overrides) valgono più della regola.
const operaioDi = (o, person) => { const e = norm(person.email); return o.no.includes(e) ? false : o.si.includes(e) ? true : byRule(person); };

// gov: governance di impostazioni (organigramma in gov.state.people, per email in minuscolo)
async function isOperaio(db, gov, email) {
  const e = norm(email);
  const o = await overrides(db);
  if (o.no.includes(e)) return false;
  if (o.si.includes(e)) return true;
  return byRule(gov?.state?.people?.get(e));
}

async function setOverride(db, email, value, userId) {
  const e = norm(email);
  const o = await overrides(db);
  const si = o.si.filter(x => x !== e);
  const no = o.no.filter(x => x !== e);
  if (value === true) si.push(e);
  if (value === false) no.push(e);
  await settings.saveSetting(db, KEY, { si, no }, userId);
  return { si, no };
}

module.exports = { isOperaio, setOverride, overrides, byRule, operaioDi, MESTIERI };
