// Copia identica di orbita/js/pm-calc.js per il server (ALM2-115): stessa logica nel browser e qui.
// Il test test/pm-obiettivi.test.js controlla che le due copie restino uguali.
// Verso: «su» più alto è meglio, «giu» più basso è meglio, «entro» entro la soglia in valore assoluto.

const VERSI = { su: '↑ più alto è meglio', giu: '↓ più basso è meglio', entro: '± entro la soglia' };

// «1.500» → 1500, «99,5» → 99.5, «3.5» → 3.5
function itNumber(s) {
  const t = String(s ?? '').trim();
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d+(,\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return null;
}

// «≥ 99,5%» → { direction: 'su', num: 99.5 } · «≤ 8 ore» → giu · «Entro ± 5%» → entro · «TBD» → null
function parseTarget(text) {
  const t = String(text ?? '').trim();
  const m = t.match(/-?\d[\d.,]*/);
  if (!m) return { direction: null, num: null };
  const num = itNumber(m[0].replace(/[.,]$/, ''));
  if (num === null) return { direction: null, num: null };
  let direction = 'su';
  if (/entro|±|\+\/-/i.test(t)) direction = 'entro';
  else if (/≤|<=|<|max|al massimo|meno di|sotto/i.test(t)) direction = 'giu';
  else if (/^(\d+)\s*\/\s*(\d+)$/.test(t)) { const [, a, b] = t.match(/^(\d+)\s*\/\s*(\d+)$/); return { direction: 'su', num: Number(b) ? Number(a) / Number(b) * 100 : null }; }
  return { direction, num };
}

// verso e target in vigore: quelli scritti sull'obiettivo, altrimenti letti dal target
function targetOf(o) {
  const p = parseTarget(o.target);
  const num = o.target_num === null || o.target_num === undefined || o.target_num === '' ? p.num : Number(o.target_num);
  return { direction: o.direction || p.direction, num, auto: !o.direction };
}

// raggiungimento calcolato dal consuntivo, 0–100 (null se manca qualcosa)
function computedAchievement(o) {
  if (o.actual === null || o.actual === undefined || o.actual === '') return null;
  const a = Number(o.actual);
  const { direction, num } = targetOf(o);
  if (!direction || num === null || !Number.isFinite(a)) return null;
  let r;
  if (direction === 'su') r = num > 0 ? a / num : (a >= num ? 1 : 0);
  else if (direction === 'giu') r = a <= num ? 1 : (a > 0 ? num / a : 0);
  else r = Math.abs(a) <= num ? 1 : num / Math.abs(a);
  return Math.max(0, Math.min(100, Math.round(r * 100)));
}

// raggiungimento in vigore: dai progetti Hoshin (se dato), poi quello scritto a mano, poi il calcolato
function achievementOf(o, hoshin = null) {
  if (hoshin !== null && hoshin !== undefined) return hoshin;
  if (o.achievement !== null && o.achievement !== undefined && o.achievement !== '') return Number(o.achievement);
  return computedAchievement(o);
}

// una riga per pilastro: peso, KPI, raggiungimento pesato sui misurati, contributo al totale (punti su 100)
function pillarSummary(objs, achOf = o => objectiveAchievement(o)) {
  const rows = [];
  for (const o of objs) {
    const key = (o.pillar || '').trim() || 'Senza pilastro';
    let p = rows.find(x => x.pillar === key);
    if (!p) rows.push(p = { pillar: key, weight: 0, objectives: [], mw: 0, ms: 0, missing: 0 });
    p.weight += Number(o.weight) || 0;
    p.objectives.push(o);
    const a = achOf(o);
    if (a === null || a === undefined) p.missing++;
    else { p.mw += Number(o.weight) || 0; p.ms += (Number(o.weight) || 0) * Math.min(100, a); }
  }
  for (const p of rows) {
    p.achievement = p.mw ? Math.round(p.ms / p.mw) : null;
    p.points = p.achievement === null ? null : Math.round(p.achievement * p.weight) / 100;
  }
  const mw = rows.reduce((s, p) => s + p.mw, 0), ms = rows.reduce((s, p) => s + p.ms, 0);
  return { rows, weight: rows.reduce((s, p) => s + p.weight, 0), achievement: mw ? Math.round(ms / mw) : null,
    points: Math.round(rows.reduce((s, p) => s + (p.points || 0), 0) * 10) / 10 };
}

// pesi riportati a 100 in proporzione (resti più grandi); tutti a zero → parti uguali
function rebalance(weights) {
  const n = weights.length;
  if (!n) return [];
  const tot = weights.reduce((s, w) => s + (Number(w) || 0), 0);
  const raw = weights.map(w => (tot ? (Number(w) || 0) * 100 / tot : 100 / n));
  const out = raw.map(Math.floor);
  let rest = 100 - out.reduce((s, w) => s + w, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (rest > 0) { out[i]++; rest--; } });
  return out;
}

// ALM2-142 · un obiettivo si misura con 1–3 KPI. La misura 1 sono i campi dell'obiettivo, le altre stanno in o.measures.
const MAX_MEASURES = 3;
function measuresOf(o) {
  const first = { id: null, position: 1, kpi: o.kpi, formula: o.formula, unit: o.unit, source: o.source, frequency: o.frequency, target: o.target,
    direction: o.direction, target_num: o.target_num, actual: o.actual, achievement: o.achievement, hk_kpi_id: o.hk_kpi_id,
    weight: o.measure_weight ?? null };
  return [first, ...[...(o.measures || [])].sort((a, b) => a.position - b.position)];
}

// target non scritto o rimandato («TBD», «da definire»…)
function missingTargetText(t) {
  const s = String(t ?? '').trim();
  return !s || /^(tbd|tbc|n\.?\s?d\.?|da definire|da decidere|[-—?.]+)$/i.test(s);
}

// pesi interni: tutti vuoti = parti uguali; se ne è scritto almeno uno, quelli vuoti valgono 0
function measureWeights(list) {
  const written = list.some(m => m.weight !== null && m.weight !== undefined && m.weight !== '');
  return { written, weights: list.map(m => (written ? Number(m.weight) || 0 : 1)),
    sum: written ? list.reduce((s, m) => s + (Number(m.weight) || 0), 0) : null };
}

// raggiungimento dell'obiettivo: media delle misure che hanno un raggiungimento, pesata con i pesi interni (massimo 100)
function objectiveDetail(o, hoshinOf = () => null) {
  const list = measuresOf(o);
  const { written, weights, sum } = measureWeights(list);
  let w = 0, s = 0, n = 0, plain = 0;
  const achs = list.map((m, i) => {
    const a = achievementOf(m, hoshinOf(m));
    if (a === null || a === undefined) return null;
    const v = Math.min(100, Number(a));
    n++; w += weights[i]; s += weights[i] * v; plain += v;
    return v;
  });
  const achievement = !n ? null : Math.round(w ? s / w : plain / n);
  return { measures: list, achievements: achs, weights, written, weightSum: sum, count: list.length, measured: n, achievement };
}
function objectiveAchievement(o, hoshinOf = () => null) {
  return objectiveDetail(o, hoshinOf).achievement;
}

module.exports = { VERSI, itNumber, parseTarget, targetOf, computedAchievement, achievementOf, pillarSummary, rebalance, MAX_MEASURES, measuresOf, missingTargetText, measureWeights, objectiveDetail, objectiveAchievement };
