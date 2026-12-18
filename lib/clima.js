// ALM2-201 · Clima: le statistiche delle faccine della Home per Alma HR › Clima.
// Regole di Dante (18/12/2026): anonimo, mai il voto di una persona; un gruppo (settimana, area, distribuzione, note)
// si mostra solo con almeno MIN risposte nel periodo; l'area di una nota si vede solo se quell'area ha almeno MIN risposte.
// Qui solo calcoli: le righe arrivano già lette dal database.

const MIN = 5;
const LABELS = ['Male', 'Così così', 'Normale', 'Bene', 'Benissimo'];
const PERIODI = { '4s': 28, '3m': 91, '12m': 364 };
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = iso => new Date(`${iso}T12:00:00Z`).getUTCDay();
const weekStart = iso => addDays(iso, -((weekday(iso) + 6) % 7)); // lunedì
const round1 = x => Math.round(x * 10) / 10;
const avg = rows => (rows.length ? rows.reduce((s, r) => s + r.voto, 0) / rows.length : null);
const shown = rows => rows.length >= MIN;

// ambito: '' (tutta l'azienda) · 'funzioni' · 'bu' · id di un'area (come nelle altre analisi di Alma HR)
function inScope(area, ambito) {
  if (!ambito) return true;
  if (ambito === 'funzioni') return area?.tipo === 'funzionale';
  if (ambito === 'bu') return area?.tipo === 'operativa';
  return String(area?.id ?? '') === String(ambito);
}
const areaOf = r => (r.area_id ? { id: r.area_id, tipo: r.area_tipo } : null);

// i giorni dal lunedì al venerdì tra from e to compresi
function workdays(from, to) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) % 6 !== 0) n++;
  return n;
}

function periodo(key, today) {
  const days = PERIODI[key] || PERIODI['3m'];
  const from = addDays(today, -(days - 1));
  return { key: PERIODI[key] ? key : '3m', days, from, to: today, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
}

// quota di persone che rispondono in media in un giorno lavorativo (0–100), null se non sappiamo quante persone ci sono
function partecipazione(rows, people, from, to) {
  if (!people) return null;
  const wd = workdays(from, to);
  if (!wd) return null;
  return Math.min(100, Math.round(rows.length * 100 / (wd * people)));
}

/**
 * rows: risposte del periodo e del periodo prima ({ giorno, voto, area_id, area_tipo, nota }); lastYear: stesse settimane dell'anno prima.
 * people: persone attive con { area: { id, tipo } }; aree: [{ id, nome, tipo }].
 */
function stats({ rows, lastYear = [], people = [], aree = [], ambito = '', periodo: p }) {
  const inAmb = r => inScope(areaOf(r), ambito);
  const cur = rows.filter(r => r.giorno >= p.from && r.giorno <= p.to && inAmb(r));
  const prev = rows.filter(r => r.giorno >= p.prevFrom && r.giorno <= p.prevTo && inAmb(r));
  const ly = lastYear.filter(inAmb);
  const peopleIn = people.filter(x => inScope(x.area, ambito)).length;
  const ok = shown(cur);
  const okPrev = ok && shown(prev);

  const media = ok ? round1(avg(cur)) : null;
  const mediaPrev = okPrev ? round1(avg(prev)) : null;
  const bassi = rs => Math.round(rs.filter(r => r.voto <= 2).length * 100 / rs.length);
  const part = ok ? partecipazione(cur, peopleIn, p.from, p.to) : null;
  const partPrev = okPrev ? partecipazione(prev, peopleIn, p.prevFrom, p.prevTo) : null;

  // settimane: dal lunedì della prima al lunedì dell'ultima; l'anno prima = 364 giorni indietro (stesso giorno della settimana)
  const settimane = [];
  if (ok) {
    for (let w = weekStart(p.from); w <= p.to; w = addDays(w, 7)) {
      const end = addDays(w, 6);
      const inW = cur.filter(r => r.giorno >= w && r.giorno <= end);
      const lyW = ly.filter(r => r.giorno >= addDays(w, -364) && r.giorno <= addDays(end, -364));
      settimane.push({ settimana: w, n: inW.length, media: shown(inW) ? round1(avg(inW)) : null, anno_prima: shown(lyW) ? round1(avg(lyW)) : null });
    }
  }

  const distribuzione = ok ? LABELS.map((label, i) => ({ voto: i + 1, label, pct: Math.round(cur.filter(r => r.voto === i + 1).length * 100 / cur.length) })) : null;

  // giorno della settimana migliore e peggiore (lunedì–venerdì, solo giorni con abbastanza risposte)
  let giorni = null;
  if (ok) {
    const byDay = [1, 2, 3, 4, 5].map(d => ({ giorno: GIORNI[d], rs: cur.filter(r => weekday(r.giorno) === d) })).filter(x => shown(x.rs))
      .map(x => ({ giorno: x.giorno, media: round1(avg(x.rs)) }));
    if (byDay.length >= 2) {
      const sorted = [...byDay].sort((a, b) => b.media - a.media);
      if (sorted[0].media !== sorted.at(-1).media) giorni = { migliore: sorted[0], peggiore: sorted.at(-1) };
    }
  }

  // per area: funzioni e BU dell'ambito, più «Senza area» per chi non ha incarico; nascoste sotto MIN
  const areaName = new Map(aree.map(a => [String(a.id), a]));
  const keys = new Map();
  for (const r of [...cur, ...prev]) keys.set(String(r.area_id ?? ''), true);
  const perArea = [...keys.keys()].map(k => {
    const a = k ? areaName.get(k) : null;
    const rs = cur.filter(r => String(r.area_id ?? '') === k);
    const ps = prev.filter(r => String(r.area_id ?? '') === k);
    const nPeople = people.filter(x => String(x.area?.id ?? '') === k).length;
    const vis = shown(rs);
    return {
      area_id: k ? Number(k) : null, nome: a?.nome || (k ? 'Area non più in organigramma' : 'Senza area'), tipo: a?.tipo || null,
      nascosta: !vis, risposte: vis ? rs.length : null,
      partecipazione: vis && k ? partecipazione(rs, nPeople, p.from, p.to) : null,
      media: vis ? round1(avg(rs)) : null,
      delta: vis && shown(ps) ? round1(avg(rs) - avg(ps)) : null,
    };
  }).filter(x => x.nascosta || x.risposte).sort((a, b) => (a.nascosta - b.nascosta) || (b.risposte - a.risposte) || a.nome.localeCompare(b.nome));
  const areaVisible = new Set(perArea.filter(x => !x.nascosta && x.area_id).map(x => x.area_id));

  // note: senza nome; mai se il gruppo dell'ambito è sotto MIN; l'area solo se visibile
  const note = ok ? cur.filter(r => r.nota && String(r.nota).trim()).sort((a, b) => b.giorno.localeCompare(a.giorno)).slice(0, 60)
    .map(r => ({ voto: r.voto, label: LABELS[r.voto - 1], settimana: weekStart(r.giorno), area: r.area_id && areaVisible.has(r.area_id) ? areaName.get(String(r.area_id))?.nome || null : null, testo: String(r.nota).trim() })) : [];

  return {
    periodo: p, min: MIN, mostrato: ok, risposte: cur.length >= MIN ? cur.length : null, persone: peopleIn || null,
    media, media_prima: mediaPrev, delta_media: media != null && mediaPrev != null ? round1(media - mediaPrev) : null,
    partecipazione: part, delta_partecipazione: part != null && partPrev != null ? part - partPrev : null,
    bassi: ok ? bassi(cur) : null, delta_bassi: okPrev ? bassi(cur) - bassi(prev) : null,
    note_totali: ok ? cur.filter(r => r.nota && String(r.nota).trim()).length : null,
    settimane, distribuzione, giorni, aree: perArea, note,
  };
}

module.exports = { MIN, LABELS, PERIODI, stats, periodo, weekStart, addDays, inScope, workdays };
