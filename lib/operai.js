// ALM2-160 Bacheca operai: chi vede la versione «operai» dell'Agorà sul telefono.
// Regola: la qualifica o il reparto dell'organigramma (da BOSS/Entra) contiene un mestiere di cantiere;
// gli amministratori possono correggere a mano persona per persona (setting «agora.operai»: { si: [...], no: [...] }).
const settings = require('./settings');

const KEY = 'agora.operai';
const MESTIERI = /\b(operai[oa]?|muratore|manovale|ferraiolo|carpentiere|palista|gruista|escavatorista|saldatore|autista|elettricista|idraulico|impiantista|montatore|manutentore|capo ?squadra|caposquadra|capo ?cantiere|magazziniere)\b/;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const byRule = person => Boolean(person) && (MESTIERI.test(norm(person.job_title)) || MESTIERI.test(norm(person.department)));

async function overrides(db) {
  const o = await settings.getSetting(db, KEY, null);
  return { si: (o?.si || []).map(norm), no: (o?.no || []).map(norm) };
}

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

module.exports = { isOperaio, setOverride, overrides, byRule, MESTIERI };
